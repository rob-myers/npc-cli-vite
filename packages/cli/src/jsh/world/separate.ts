import type { Polyline } from "@npc-cli/ui__world";
import { ansi } from "../../shell/const";
import { powerToast } from "./power-toast";
import { heading, table } from "./sidestep-lookout";

/**
 * Watches walkers for meetings head-on, followers too close behind, jams and busy spots. It only sees, as yet.
 * A keyed tick. `separate --debug` draws and says what it sees until killed (`docs/separate.md`)
 */
export async function* separate(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  const [cmd] = args;
  powerToast(ct, separateKey, separate, () => w.e.keyedTick.has(separateKey)); // the tick outlives a hot reload
  if (cmd === "off") {
    stop(w);
    yield "separate off";
    return;
  }
  if (cmd === "status") return yield* status(w);
  const debug = args.includes("--debug");
  if (cmd !== "on" && debug === false) throw Error("usage: separate on|off|status|--debug");

  // `on` counts afresh, `--debug` keeps one running
  const s = cmd === "on" || watcher === null ? start(w) : watcher;
  w.hud?.update();
  if (debug) yield* watchDebug(api, w, s);
  else yield "separate on";
}

/** Its keyed tick, afresh */
function start(w: JshCli.WorldState) {
  stop(w);
  const s: Separate = {
    debug: false,
    since: w.gameTime.now(),
    nextLook: 0,
    now: [],
    seen: new Map(),
    said: [],
    wake: () => {},
    drawn: new Set(),
    drawnAt: 0,
    meets: new Map(),
    perf: { ticks: 0, ms: 0, most: 0 },
  };
  watcher = s;
  w.e.addKeyedTick(separateKey, () => {
    const started = performance.now();
    look(w, s);
    const ms = performance.now() - started;
    s.perf.ticks++;
    s.perf.ms += ms;
    s.perf.most = Math.max(s.perf.most, ms);
  });
  return s;
}

/** Until killed, draws what it sees, and says each sighting as it begins and a jam as it ends */
async function* watchDebug(api: JshCli.RunArg["api"], w: JshCli.WorldState, s: Separate) {
  endDebug?.();
  const { promise: killed, resolve: kill } = Promise.withResolvers<void>();
  const handlers = api.handleStatus({ cleanup: () => kill() });
  endDebug = kill;
  s.debug = true;
  yield "separate on, drawing and saying what it sees until killed";
  try {
    while (true) {
      yield* s.said.splice(0);
      const woken = new Promise<boolean>((resolve) => void (s.wake = () => resolve(true)));
      if ((await Promise.race([woken, killed.then(() => false)])) === false) break;
    }
  } finally {
    handlers.dispose();
    if (endDebug === kill) endDebug = null;
    [s.debug, s.said.length] = [false, 0];
    undraw(w, s);
  }
  throw api.getKillError();
}

/** Every `lookEverySecs`, finds what the walkers are up to, and notes it. Draws it every tick */
function look(w: JshCli.WorldState, s: Separate) {
  const now = w.gameTime.now();
  if (now >= s.nextLook) {
    s.nextLook = now + separateConfig.lookEverySecs;
    const walkers = Object.values(w.n).filter(isWalker);
    s.now = [...headOns(w, walkers), ...tooClose(walkers), ...jams(walkers), ...busySpots(walkers)];
    note(s);
  }
  if (s.debug) draw(w, s, now);
}

const isWalker = (n: JshCli.Npc) => n.agent !== null && n.isMoving() && n.agent.corners.length > 0;

/** Counts each sighting once, from when it is first seen until it is gone */
function note(s: Separate) {
  const live = new Set(s.now.map((x) => x.key));
  for (const [key, seen] of s.seen) {
    if (seen.live === false || live.has(key)) continue;
    seen.live = false;
    if (s.debug && seen.kind === "jam")
      s.said.push(`${ansi.Red}jam${ansi.Reset} ${seen.npcs.join("/")} over, ${seen.secs.toFixed(1)}s`);
  }

  for (const x of s.now) {
    const seen = s.seen.get(x.key);
    if (seen?.live) {
      seen.secs += separateConfig.lookEverySecs;
      if (x.gap !== undefined) seen.least = Math.min(seen.least, x.gap);
      continue;
    }
    s.seen.set(x.key, {
      kind: x.kind,
      npcs: x.npcs.map((n) => n.key),
      live: true,
      times: (seen?.times ?? 0) + 1,
      /** Head-on: how far ahead it was first seen, the worst of each time */
      least: Math.min(seen?.least ?? Infinity, x.gap ?? x.inSecs ?? Infinity),
      secs: 0,
      at: x.at,
    });
    if (s.debug) s.said.push(sayOf(x));
  }
  if (s.said.length > 0) s.wake();
}

/** A sighting as `--debug` says it, as it begins */
function sayOf(x: Sighting) {
  const who = x.npcs.map((n) => n.key);
  switch (x.kind) {
    case "head-on":
      return `${ansi.Orange}head-on${ansi.Reset} ${who.join("/")}, meeting in ${x.inSecs?.toFixed(1)}s, ${x.yielder?.key} yields`;
    case "too close":
      return `${ansi.Yellow}too close${ansi.Reset} ${who[0]} behind ${who[1]}, ${x.gap?.toFixed(2)}m`;
    case "jam":
      return `${ansi.Red}jam${ansi.Reset} ${who.join("/")}`;
    case "busy":
      return `${ansi.Purple}busy${ansi.Reset} ${who.join("/")}`;
  }
}

//#region head-on

/** Pairs about to meet head-on within `lookSecs`, each going on along their route */
function headOns(w: JshCli.WorldState, walkers: JshCli.Npc[]): Sighting[] {
  const legs = new Map(walkers.map((n) => [n, legsOf(n)]));
  const found: Sighting[] = [];
  for (const [a, b] of pairsOf(walkers)) {
    if (a.distanceTo(b.point) > separateConfig.range) continue;
    const meet = meetingOf(a, b, legs.get(a) ?? [], legs.get(b) ?? []);
    if (meet === null) continue;
    found.push({
      kind: "head-on",
      key: pairKey("head-on", a, b),
      npcs: [a, b],
      at: meet.at,
      inSecs: meet.t,
      yielder: whoYields(w, a, b),
    });
  }
  return found;
}

/** Where and when they come nearest, if later than now, near enough to touch, and coming at each other */
function meetingOf(a: JshCli.Npc, b: JshCli.Npc, la: Leg[], lb: Leg[]): null | { at: Geom.VectJson; t: number } {
  if (la.length === 0 || lb.length === 0) return null;
  const { d, t } = nearestOf(la, lb);
  // nearest now: they part from here on
  if (t === 0 || d >= radiusOf(a) + radiusOf(b) + separateConfig.margin) return null;
  const [qa, qb] = [stateAt(la, t), stateAt(lb, t)];
  if (comingAt(qa, qb) === false) return null;
  return { at: { x: (qa.x + qb.x) / 2, y: (qa.y + qb.y) / 2 }, t };
}

/** How near two walkers' legs come within `lookSecs`, and when. Exact, a span at a time, as each goes straight */
function nearestOf(la: Leg[], lb: Leg[]) {
  const { lookSecs } = separateConfig;
  const ts = [0, lookSecs, ...[...la, ...lb].map((l) => l.t1)].filter((t) => t <= lookSecs).sort((x, y) => x - y);
  let best = { d: Infinity, t: 0 };
  for (let i = 0; i < ts.length - 1; i++) {
    const [t0, t1] = [ts[i], ts[i + 1]];
    if (t1 - t0 < 1e-6) continue;
    const [pa, pb] = [stateAt(la, t0), stateAt(lb, t0)];
    // b as seen from a: where, and how fast it moves
    const [dx, dy, vx, vy] = [pb.x - pa.x, pb.y - pa.y, pb.vx - pa.vx, pb.vy - pa.vy];
    const vv = vx * vx + vy * vy;
    const t = vv < 1e-9 ? 0 : Math.max(0, Math.min(t1 - t0, -(dx * vx + dy * vy) / vv));
    const d = Math.hypot(dx + vx * t, dy + vy * t);
    if (d < best.d) best = { d, t: t0 + t };
  }
  return best;
}

/** Whether two velocities are over 120° apart (`facing`) */
function comingAt(u: { vx: number; vy: number }, v: { vx: number; vy: number }) {
  return u.vx * v.vx + u.vy * v.vy < separateConfig.facing * Math.hypot(u.vx, u.vy) * Math.hypot(v.vx, v.vy);
}

/** Along their route at their current speed. They stand still after the last corner */
function legsOf(npc: JshCli.Npc): Leg[] {
  const speed = speedOf(npc);
  if (speed === null) return [];
  const route = routeOf(npc);
  const legs: Leg[] = [];
  let t0 = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const [p, q] = [route[i], route[i + 1]];
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    if (len < 1e-6) continue;
    const t1 = t0 + len / speed;
    legs.push({ t0, t1, x: p.x, y: p.y, vx: ((q.x - p.x) / len) * speed, vy: ((q.y - p.y) / len) * speed });
    t0 = t1;
  }
  return legs;
}

/** Where they are `t` on, and their velocity */
function stateAt(legs: Leg[], t: number) {
  const leg = legs.find((l) => t < l.t1);
  if (leg === undefined) {
    const last = legs[legs.length - 1];
    const dt = last.t1 - last.t0;
    return { x: last.x + last.vx * dt, y: last.y + last.vy * dt, vx: 0, vy: 0 };
  }
  const dt = t - leg.t0;
  return { x: leg.x + leg.vx * dt, y: leg.y + leg.vy * dt, vx: leg.vx, vy: leg.vy };
}

/** Their speed, else `null` when barely moving */
function speedOf(npc: JshCli.Npc) {
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const speed = Math.hypot(vx, vz);
  return speed < separateConfig.speedMin ? null : speed;
}

/** Never the player. Else whoever has further to go */
function whoYields(w: JshCli.WorldState, a: JshCli.Npc, b: JshCli.Npc) {
  if (a.key === w.player.key) return b;
  if (b.key === w.player.key) return a;
  return a.distanceTo(a.last.dst) >= b.distanceTo(b.last.dst) ? a : b;
}

//#endregion

//#region too close

/** Each walker with a leader too close ahead */
function tooClose(walkers: JshCli.Npc[]): Sighting[] {
  const routes = new Map(walkers.map((n) => [n, routeOf(n)]));
  const found: Sighting[] = [];
  for (const follower of walkers) {
    const nearest = leaderOf(follower, walkers, routes);
    if (nearest === null) continue;
    found.push({
      kind: "too close",
      key: `too close ${follower.key} behind ${nearest.leader.key}`,
      npcs: [follower, nearest.leader],
      gap: nearest.gap,
      at: follower.point,
    });
  }
  return found;
}

/** The nearest walker less than `closeGap` ahead of `follower`, on their route and going their way along it */
function leaderOf(follower: JshCli.Npc, walkers: JshCli.Npc[], routes: Map<JshCli.Npc, Geom.VectJson[]>) {
  const c = separateConfig;
  const route = routes.get(follower) ?? [];
  let nearest: null | { leader: JshCli.Npc; gap: number } = null;
  for (const leader of walkers) {
    if (leader === follower) continue;
    const touching = radiusOf(follower) + radiusOf(leader);
    const gap = follower.distanceTo(leader.point) - touching;
    if (gap >= c.closeGap || gap >= (nearest?.gap ?? Infinity)) continue;
    const on = alongRoute(route, leader.point);
    if (on === null || on.arc <= 0 || on.d > touching + c.margin) continue;
    const way = wayOf(routes.get(leader) ?? []);
    if (way === null || dot(on.dir, way) < c.sameWay) continue;
    nearest = { leader, gap };
  }
  return nearest;
}

/** The point of `route` nearest `p`: how far from it, how far along, and the route's direction there */
function alongRoute(route: Geom.VectJson[], p: Geom.VectJson) {
  let [arc, best] = [0, null as null | { d: number; arc: number; dir: Geom.VectJson }];
  for (let i = 0; i < route.length - 1; i++) {
    const [a, b] = [route[i], route[i + 1]];
    const [ux, uy] = [b.x - a.x, b.y - a.y];
    const len = Math.hypot(ux, uy);
    if (len < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / (len * len)));
    const d = Math.hypot(p.x - a.x - t * ux, p.y - a.y - t * uy);
    if (best === null || d < best.d) best = { d, arc: arc + t * len, dir: { x: ux / len, y: uy / len } };
    arc += len;
  }
  return best;
}

/** The way `route` heads from its start, else `null` */
function wayOf([a, b]: Geom.VectJson[]) {
  return b === undefined ? null : unit(b.x - a.x, b.y - a.y);
}

//#endregion

//#region jam

/** Pairs touching, each still steering into the other, however the crowd pushes them */
function jams(walkers: JshCli.Npc[]): Sighting[] {
  const found: Sighting[] = [];
  for (const [a, b] of pairsOf(walkers)) {
    if (a.distanceTo(b.point) > radiusOf(a) + radiusOf(b) + separateConfig.jamMargin) continue;
    const toB = unit(b.position.x - a.position.x, b.position.z - a.position.z);
    const [wa, wb] = [wantsOf(a), wantsOf(b)];
    if (toB === null || wa === null || wb === null) continue;
    if (dot(wa, toB) < separateConfig.into || -dot(wb, toB) < separateConfig.into) continue;
    found.push({ kind: "jam", key: pairKey("jam", a, b), npcs: [a, b], at: centreOf([a, b]) });
  }
  return found;
}

/** The way they are steered, before the crowd pushes them, else `null` */
function wantsOf(npc: JshCli.Npc) {
  const [vx, , vz] = npc.agent?.desiredVelocity ?? [0, 0, 0];
  return unit(vx, vz);
}

//#endregion

//#region busy

/** Clusters of `busyCount` or more walkers, each within `busyWithin` of another */
function busySpots(walkers: JshCli.Npc[]): Sighting[] {
  const c = separateConfig;
  const found: Sighting[] = [];
  const unclustered = new Set(walkers);
  for (const first of walkers) {
    if (unclustered.delete(first) === false) continue;
    const cluster = [first];
    for (let i = 0; i < cluster.length; i++)
      for (const n of [...unclustered])
        if (cluster[i].distanceTo(n.point) <= c.busyWithin) {
          cluster.push(n);
          unclustered.delete(n);
        }
    if (cluster.length < c.busyCount) continue;
    const keys = cluster.map((n) => n.key).sort();
    found.push({ kind: "busy", key: `busy ${keys.join("/")}`, npcs: cluster, at: centreOf(cluster) });
  }
  return found;
}

//#endregion

//#region draw

/** Lines for what the last look saw, where the npcs are now, replacing the last tick's */
function draw(w: JshCli.WorldState, s: Separate, now: number) {
  if (s.now.length === 0 && s.drawn.size === 0) return;
  const ease = 1 - Math.exp(-Math.max(0, now - s.drawnAt) / separateConfig.meetEaseSecs);
  const meets = new Map<string, Geom.VectJson>();
  for (const x of s.now) {
    const was = s.meets.get(x.key) ?? x.at;
    meets.set(x.key, { x: was.x + (x.at.x - was.x) * ease, y: was.y + (x.at.y - was.y) * ease });
  }
  [s.meets, s.drawnAt] = [meets, now];

  const entries = new Map<string, null | Polyline>();
  for (const x of s.now)
    for (const [key, line] of linesOf(x, meets.get(x.key) ?? x.at)) entries.set(`${separateKey}/${key}`, line);
  const drawn = new Set(entries.keys());
  for (const key of s.drawn) if (drawn.has(key) === false) entries.set(key, null);
  s.drawn = drawn;
  w.debug.setPolylines(entries);
  w.r3f?.invalidate(); // a frame alone: `forceUpdate` would run a tick
}

/** What `--debug` draws of one sighting, by key. A head-on's ring is at `meetAt` */
function linesOf(x: Sighting, meetAt: Geom.VectJson): [string, Polyline][] {
  const c = separateConfig;
  const [a, b] = x.npcs;
  /** Inside it, they would touch */
  const touching = (radiusOf(a) + radiusOf(b) + c.margin) / 2;
  switch (x.kind) {
    case "head-on":
      return [
        ...x.npcs.map((npc, i): [string, Polyline] => [
          `${x.key}/${npc.key}`,
          { points: routeOf(npc).map(lifted(c.routeLift)), color: c.colors.routes[i], width: 0.03, discRadius: 0 },
        ]),
        // above both routes, else they hide it
        [x.key, ringLine(meetAt, touching, c.meetLift, c.colors.meet, 0.04)],
      ];
    case "too close":
      return [
        [
          x.key,
          {
            points: [a.point, b.point].map(lifted(c.lineLift)),
            color: c.colors.tooClose,
            discRadius: 0,
            dash: 0.08,
            arrow: 0.15, // at the leader
          },
        ],
      ];
    case "jam":
      return [[x.key, ringLine(centreOf(x.npcs), touching, c.jamLift, c.colors.jam, 0.04)]];
    case "busy":
      return [[x.key, ringLine(centreOf(x.npcs), c.busyWithin, c.lineLift, c.colors.busy)]];
  }
}

function ringLine(at: Geom.VectJson, r: number, height: number, color: string, width?: number): Polyline {
  const points = Array.from({ length: 25 }, (_, i) => ({
    x: at.x + r * Math.cos((i * Math.PI) / 12),
    y: at.y + r * Math.sin((i * Math.PI) / 12),
  }));
  return { points: points.map(lifted(height)), color, width, discRadius: 0 };
}

const lifted =
  (height: number) =>
  ({ x, y }: Geom.VectJson): [number, number, number] => [x, y, height];

//#endregion

/** Ends its tick and any `--debug` */
function stop(w: JshCli.WorldState) {
  w.e.keyedTick.delete(separateKey);
  endDebug?.();
  if (watcher !== null) undraw(w, watcher);
  watcher = null;
  w.hud?.update();
}

/** Clears its lines */
function undraw(w: JshCli.WorldState, s: Separate) {
  w.debug.setPolylines([...s.drawn].map((key) => [key, null] as const));
  [s.drawn, s.meets] = [new Set(), new Map()];
  w.r3f?.invalidate();
}

function* status(w: JshCli.WorldState): Generator<string> {
  if (watcher === null) return yield "separate is off";
  const s = watcher;
  const seen = [...s.seen.values()];
  const ofKind = (kind: Sighting["kind"]) => seen.filter((x) => x.kind === kind);
  const at = (p: Geom.VectJson) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`;
  const secs = (t: number) => `${t.toFixed(1)}s`;
  const metres = (d: number) => `${d.toFixed(2)}m`;

  const over = secs(w.gameTime.now() - s.since);
  yield `${heading("seen")} ${ansi.Grey}over ${over} of game time, since the last status${ansi.Reset}`;
  yield heading("head-on");
  yield* table(
    ["pair", "times", "seen ahead"],
    ofKind("head-on").map((x) => [x.npcs.join("/"), x.times, secs(x.least)]),
  );
  yield heading("too close");
  yield* table(
    ["follower", "leader", "times", "least gap"],
    ofKind("too close").map((x) => [x.npcs[0], x.npcs[1], x.times, metres(x.least)]),
  );
  yield heading("jammed");
  yield* table(
    ["pair", "times", "longest"],
    ofKind("jam").map((x) => [x.npcs.join("/"), x.times, secs(x.secs)]),
  );
  yield heading("busy");
  yield* table(
    ["walkers", "at", "times", "longest"],
    ofKind("busy").map((x) => [x.npcs.join("/"), at(x.at), x.times, secs(x.secs)]),
  );

  yield heading("now");
  yield* table(
    ["kind", "who", "in / gap", "at", "yields"],
    s.now.map((x) => [
      x.kind,
      x.kind === "too close" ? `${x.npcs[0].key} behind ${x.npcs[1].key}` : x.npcs.map((n) => n.key).join("/"),
      x.inSecs !== undefined ? secs(x.inSecs) : x.gap !== undefined ? metres(x.gap) : "-",
      at(x.at),
      x.yielder?.key ?? "-",
    ]),
  );

  const { ticks, ms, most } = s.perf;
  yield `${heading("cost")} ${ansi.Grey}(real ms)${ansi.Reset}`;
  yield* table(
    ["", "count", "mean", "most"],
    [["ticks", ticks, (ms / Math.max(ticks, 1)).toFixed(3), most.toFixed(2)]],
  );

  // the next status counts from here
  [s.since, s.perf] = [w.gameTime.now(), { ticks: 0, ms: 0, most: 0 }];
  for (const [key, x] of s.seen) if (x.live === false) s.seen.delete(key);
  for (const x of s.seen.values()) [x.times, x.secs] = [1, 0];
}

/** Each pair of walkers, once */
function* pairsOf(walkers: JshCli.Npc[]) {
  for (let i = 0; i < walkers.length; i++)
    for (let j = i + 1; j < walkers.length; j++) yield [walkers[i], walkers[j]] as const;
}

const pairKey = (kind: Sighting["kind"], a: JshCli.Npc, b: JshCli.Npc) => `${kind} ${[a.key, b.key].sort().join("/")}`;
const radiusOf = (npc: JshCli.Npc) => npc.agent?.radius ?? npc.agentRadius;
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
/** Where they stand, on average */
const centreOf = (npcs: JshCli.Npc[]) => ({
  x: mean(npcs.map((n) => n.position.x)),
  y: mean(npcs.map((n) => n.position.z)),
});
const dot = (u: Geom.VectJson, v: Geom.VectJson) => u.x * v.x + u.y * v.y;
/** `(x, y)` of length 1, else `null` if too short to say */
function unit(x: number, y: number) {
  const len = Math.hypot(x, y);
  return len < 1e-6 ? null : { x: x / len, y: y / len };
}
/** Where they stand, then their corners */
const routeOf = (npc: JshCli.Npc) => [
  npc.point,
  ...(npc.agent?.corners ?? []).map(({ position: p }) => ({ x: p[0], y: p[2] })),
];

let watcher: null | Separate = null;
/** Ends the running `separate --debug`, which a new one replaces */
let endDebug: null | (() => void) = null;

type Separate = {
  debug: boolean;
  /** When the counts began, in game seconds: `separate on` or the last status */
  since: number;
  /** When walkers are next looked at, in game seconds */
  nextLook: number;
  /** What the last look saw */
  now: Sighting[];
  /** By sighting key */
  seen: Map<string, Seen>;
  /** `--debug`'s lines not yet said, and how to wake it to say them */
  said: string[];
  wake: () => void;
  /** Keys of the lines drawn */
  drawn: Set<string>;
  /** When last drawn, in game seconds */
  drawnAt: number;
  /** By sighting key, where a head-on's ring is drawn, easing towards where they would meet */
  meets: Map<string, Geom.VectJson>;
  /** Its tick's cost in real milliseconds since `since` */
  perf: { ticks: number; ms: number; most: number };
};

type Sighting = {
  kind: "head-on" | "too close" | "jam" | "busy";
  key: string;
  npcs: JshCli.Npc[];
  at: Geom.VectJson;
  /** Head-on: who would yield, and how soon they meet */
  yielder?: JshCli.Npc;
  inSecs?: number;
  /** Too close: the gap between their bodies */
  gap?: number;
};

/** A sighting since `since` */
type Seen = {
  kind: Sighting["kind"];
  npcs: string[];
  /** Whether the last look saw it */
  live: boolean;
  /** How often it began */
  times: number;
  /** Head-on: how far ahead it was first seen. Too close: the least gap */
  least: number;
  /** How long it lasted, this time */
  secs: number;
  at: Geom.VectJson;
};

/** A straight stretch: from `t0` to `t1` game seconds on, from `(x, y)` at velocity `(vx, vy)` */
type Leg = { t0: number; t1: number; x: number; y: number; vx: number; vy: number };

/** Its keyed tick, and the prefix of its lines */
const separateKey = "separate";

const separateConfig = {
  /** Game seconds between looks */
  lookEverySecs: 0.1,
  /** Walkers further apart are not paired */
  range: 2.5,
  /** Head-on: within both radii and this, within `lookSecs`, their directions' dot product below `facing` */
  margin: 0.3,
  lookSecs: 2,
  facing: -0.5,
  /** Too close: on the follower's route ahead, its way (directions' dot product above `sameWay`), bodies less than `closeGap` apart */
  sameWay: 0.5,
  closeGap: 1,
  /** Jam: within both radii and `jamMargin`, each steered into the other (dot product above `into`) */
  jamMargin: 0.1,
  into: 0.5,
  /** Busy: `busyCount` or more walkers, each within `busyWithin` of another */
  busyCount: 3,
  busyWithin: 1.5,
  /** Slower than this, they are not taken to be going anywhere */
  speedMin: 0.1,
  /** `--debug`: a head-on's ring eases to each new meeting with this time constant, in game seconds */
  meetEaseSecs: 0.1,
  /** `--debug`: each kind's colour, and how high its lines are drawn */
  colors: { routes: ["#39f", "#3c6"], meet: "#f90", jam: "#f33", tooClose: "#f90", busy: "#a5f" },
  lineLift: 0.05,
  routeLift: 0.04,
  meetLift: 0.12,
  jamLift: 0.14,
};
