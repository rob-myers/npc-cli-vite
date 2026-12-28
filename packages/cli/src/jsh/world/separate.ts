import type { Polyline } from "@npc-cli/ui__world";
import { lowerHead, straighten } from "@npc-cli/ui__world/actions";
import { agentConfig } from "@npc-cli/ui__world/const.npc";
import { listOf } from "@npc-cli/util/legacy/generic";
import { createElement } from "react";
import { ansi } from "../../shell/const";
import { sharedFolder } from "../../shell/session";
import { npcQuery, requestDetached } from "./plan.main";
import { powerOption } from "./power";
import { addProtocol, removeProtocol } from "./protocols";
import { bendVia, bodyOf, cornerPast, crawls, lengthOf, radiusOf, unit } from "./redirect";
import {
  type HeadOnAct,
  type RedirectAct,
  type SeparateBack,
  SeparateDebug,
  type SeparateSettings,
  type TooCloseAct,
  type Yielder,
} from "./separate-debug";
import { keepKnown, settingError } from "./settings";
import { sidestepApi } from "./sidestep";
import { heading, pathOf, table } from "./sidestep-lookout";

/**
 * Watches walkers for head-ons, followers too close, jams and busy spots, responding as its SkipNet pane says.
 * A keyed tick. `separate --debug` draws and says what it sees until killed (`docs/separate.md`)
 */
export async function* separate(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  const [cmd] = args;
  powerOption(ct, separateKey, "enable separating walkers", separate, () => w.e.keyedTick.has(separateKey)); // the tick outlives a hot reload
  if (cmd === "off") {
    stop(w);
    return;
  }
  if (cmd === "log") return yield* log(w);
  const rest = cmd === "on" || cmd === "reset" ? args.slice(1) : args;
  const { debug, ...picks } = api.jsArg(rest, { "--debug": "debug" }) as Record<string, unknown>;
  setSettings(picks);

  // `reset` starts afresh, else a running one is kept
  const s = cmd === "reset" || watcher === null ? start(w) : watcher;
  w.hud?.update();
  if (debug) yield* watchDebug(api, w, s);
}

/** Its keyed tick and SkipNet pane, afresh */
function start(w: JshCli.WorldState) {
  stop(w);
  const s: Separate = {
    debug: false,
    since: w.gameTime.now(),
    nextLook: 0,
    now: [],
    seen: new Map(),
    paused: new Map(),
    slowed: new Map(),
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
  // a respawn starts afresh, e.g. each `lockstep` run
  w.e.addKeyedListener(separateKey, (e) => e.key === "spawned" && forget(w, s, e.npcKey));
  addProtocol(w, {
    key: "separate",
    title: "separate: how walkers respond to head-ons and followers too close",
    reset: () => {
      Object.assign(settings, settingsFrom({ open: settings.open }));
      w.view.focus();
    },
    Component: () =>
      createElement(SeparateDebug, {
        w,
        s: settings,
        counts: () => countsOf(s),
        acts: headOnActs,
        yielders,
        backs,
        slows: tooCloseActs,
        redirects: redirectPicks,
      }),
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
    const walkers = walkersOf(w);
    s.now = [...headOns(w, walkers), ...tooClose(walkers), ...jams(walkers), ...busySpots(walkers)];
    // a wounded walker in a sighting straightens, so not leaning into the other
    for (const x of s.now) for (const npc of x.npcs) straighten(npc, 2 * separateConfig.lookEverySecs);
    note(s);
    act(w, s, now, walkers);
    // idle, it looks again next tick, so its looks keep time with the first walk, e.g. in a `lockstep` replay
    const idle = walkers.length === 0 && s.paused.size === 0 && s.slowed.size === 0;
    s.nextLook = idle ? now : now + separateConfig.lookEverySecs;
  }
  if (s.debug) draw(w, s, now);
}

/** Those moving (`w.e.moving`), walking by intent */
function walkersOf(w: JshCli.WorldState) {
  const walkers: JshCli.Npc[] = [];
  for (const npcKey of w.e.moving) {
    const npc = w.n[npcKey];
    if (npc !== undefined && !npc.crowdless && isWalker(npc)) walkers.push(npc);
  }
  return walkers;
}

/** Walking by intent, a route ahead: a shove's stumbler is never moving */
const isWalker = (n: JshCli.Npc) => n.isMoving() && (n.agent?.corners.length ?? 0) > 0;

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
      acted: false,
      actedAt: seen?.actedAt ?? Number.NEGATIVE_INFINITY,
      bentTo: seen?.bentTo,
    });
    say(s, sayOf(x));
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

//#region act

/** Responds to what it sees as `settings` say, and ends each response once due */
function act(w: JshCli.WorldState, s: Separate, now: number, walkers: JshCli.Npc[]) {
  const going = walkers.map((npc): Going => ({ npc, legs: legsOf(npc) }));
  for (const [npcKey, pause] of s.paused) endPause(w, s, npcKey, pause, now, going);
  redirectPast(w, s); // before `slow` marks a follower acted
  slowFollowers(w, s);
  lowerCrawlers(s);
  const r = settings.headOn;
  if (r.act !== "yield") return;
  for (const x of s.now) {
    const seen = s.seen.get(x.key);
    if (x.kind !== "head-on" || x.yielder === undefined || seen === undefined || seen.acted) continue;
    if (x.npcs.some((n) => n.anim.crawl.lowered != null)) continue; // walked over, so no one yields
    if (seen.redirect === "asking") continue; // a redirect may yet take it
    if ((x.inSecs ?? 0) > r.within) continue; // seen coming, not yet near
    seen.acted = true; // once an episode
    // pausing ends the episode, as they are no walker: so once a meeting, not again within twice `maxSecs`
    if (now < seen.actedAt + 2 * r.maxSecs) continue;
    /** Whether `n` can stop before the meeting */
    const canStop = (n: JshCli.Npc) => n.anim.speed / agentConfig.maxAcceleration.idle <= (x.inSecs ?? 0);
    const [chosen, rest] = [x.yielder, x.npcs.find((n) => n !== x.yielder)];
    // the other yields in their place if only they can stop in time, unless attacking. Neither can, the one chosen still brakes
    const swap = rest !== undefined && canStop(chosen) === false && canStop(rest) && !attacking(rest) && !crawls(rest);
    const [yielder, other] = swap ? [rest, chosen] : [chosen, rest];
    if (other === undefined || s.paused.has(yielder.key)) continue;
    // one about to stop, or stepping aside, is passed, not yielded to: the crowd's avoidance suffices, else a redirect
    if (aboutToStop(other) || sidestepApi.isStepping(w, other.key) || byWasd(w, yielder)) continue;
    // their move's pace, as they walk on at it, not their agent's: just set off, it is still an idle one
    const [route, speed] = [routeOf(yielder), yielder.anim.maxSpeedFor() || walkSpeed];
    if (w.e.pauseMove(yielder.key) === false) continue;
    s.paused.set(yielder.key, {
      for: other.key,
      at: yielder.point,
      until: now + r.maxSecs,
      back: r.back,
      route,
      speed,
      dst: { x: yielder.last.dst.x, y: yielder.last.dst.y },
      stepNow: true,
      turn: canStop(yielder) === false,
    });
    seen.actedAt = now;
    say(s, `${ansi.Orange}${yielder.key} yields${ansi.Reset} to ${other.key}, meeting in ${x.inSecs?.toFixed(1)}s`);
  }
}

/** A crawler met head-on or in a jam lowers their head, so the other walks over them — see `lowerHead` */
function lowerCrawlers(s: Separate) {
  for (const x of s.now) {
    if (x.kind !== "head-on" && x.kind !== "jam") continue;
    for (const npc of x.npcs) {
      if (crawls(npc) === false) continue;
      const was = npc.anim.crawl.lowered;
      const for_ = x.npcs.filter((n) => n !== npc).map((n) => n.key);
      if (lowerHead(npc) && was == null)
        say(s, `${ansi.Orange}${npc.key} lowers their head${ansi.Reset} for ${for_.join("/")}`);
    }
  }
}

/**
 * Bends a head-on's walker round the other, about to stop, or a follower round a leader stopping in their way, via one corner.
 * Tried once a sighting, the corner checked on the worker. Refused, the head-on's act runs
 */
function redirectPast(w: JshCli.WorldState, s: Separate) {
  const r = settings.redirect;
  if (r.acts.length === 0) return;
  for (const x of s.now) {
    const seen = s.seen.get(x.key);
    const act = x.kind === "head-on" ? "head-on" : x.kind === "too close" ? "stopper" : null;
    if (act === null || r.acts.includes(act) === false) continue;
    if (seen === undefined || seen.acted || seen.redirect !== undefined) continue;
    // a head-on's one about to stop, else a too-close leader stopping in their follower's way
    const [a, b] = x.npcs;
    const stopping = act === "head-on" ? x.npcs.filter(aboutToStop) : stopsInWay(a, b) ? [b] : [];
    const [other, walker] = stopping.length === 1 ? [stopping[0], x.npcs.find((n) => n !== stopping[0])] : [];
    if (other === undefined || walker === undefined) continue;
    const { dst } = walker.last;
    if (seen.bentTo?.x === dst.x && seen.bentTo.y === dst.y) continue; // bent already, this move
    const refuse = (why: string) => {
      seen.redirect = "refused";
      say(s, `${ansi.Orange}${walker.key} not redirected${ansi.Reset} past ${other.key}: ${why}`);
    };
    if (byWasd(w, walker) || crawls(walker)) continue; // a crawler never bends
    if (x.inSecs !== undefined && x.inSecs < separateConfig.redirect.soonest) {
      refuse(`meeting in ${x.inSecs.toFixed(1)}s`);
      continue;
    }
    const stop = routeOf(other).at(-1);
    /** Where they stop: at rest all along their body, a crawler's */
    const body = other.isMoving() === false ? bodyOf(other) : stop && { a: stop, b: stop, radius: radiusOf(other) };
    const corner = body === undefined ? "no route" : cornerPast(walker, routeOf(walker), body, separateConfig.redirect);
    if (typeof corner === "string") {
      refuse(corner);
      continue;
    }
    seen.redirect = "asking";
    void bendVia(w, walker, corner)
      .then((why) => {
        if (why !== null) return refuse(why);
        [seen.redirect, seen.acted, seen.bentTo] = ["done", true, { x: dst.x, y: dst.y }];
        say(
          s,
          `${ansi.Orange}${walker.key} bends past ${other.key}${ansi.Reset}, ${corner.detour.toFixed(2)}m further`,
        );
      })
      .catch((e) => refuse(`${e}`));
  }
}

/**
 * Resumes `npcKey` once walking on would meet no walker coming at them, else at `until`.
 * Retried whilst refused, e.g. stepping aside. With `back: "home"`, back to where they paused first
 */
function endPause(w: JshCli.WorldState, s: Separate, npcKey: string, pause: Paused, now: number, going: Going[]) {
  const [npc, other] = [w.n[npcKey], w.n[pause.for]];
  if (npc === undefined || w.e.pausedMoves.has(npcKey) === false) return void s.paused.delete(npcKey); // ended elsewhere
  // sidestep steps them aside once the other's corners reach them, rather than once near: retried until it takes it
  if (pause.stepNow && other?.isMoving() === true && cornersReach(other, npc)) {
    const why = sidestepApi.makeWayNow(w, npcKey, pause.for, "yields", true, pause.turn ? "turn" : undefined);
    if (why === null) pause.stepNow = false;
    else if (why !== pause.stepWhy) say(s, `${ansi.Orange}${npcKey} not stepped aside yet${ansi.Reset}: ${why}`);
    pause.stepWhy = why;
  }
  const asking = refreshRoute(w, npc, pause);
  const mine = walkOnLegs(npc, pause);
  const soonest = Math.min(...going.map((o) => (o.npc === npc ? Infinity : meetsWalkingOn(npc, mine, o))));
  // after `maxSecs` they go anyway, but never into a meeting `within` seconds off
  if (now < pause.until ? asking || soonest < Infinity : soonest <= settings.headOn.within) return;
  if (pause.back === "home" && pause.homing !== true && npc.distanceTo(pause.at) > homeExact) {
    pause.homing = true; // a shove keeps the pause; `auto`, as it is not input
    void w.e.move({ npcKey, to: pause.at, shove: true, auto: true }).catch(() => {});
    return;
  }
  if (w.e.resumeMove(npcKey) === false) return;
  s.paused.delete(npcKey);
  going.push({ npc, legs: mine }); // others paused, checked after them this look, see them go
  say(s, `${ansi.Orange}${npcKey} walks on${ansi.Reset}, ${now < pause.until ? "clear" : "after maxSecs"}`);
}

/**
 * Whether it is asking the worker for their corners: once a step has moved them off where their route starts, and
 * they stand still. A step aside leaves the old route behind, so they wait for the new one
 */
function refreshRoute(w: JshCli.WorldState, npc: JshCli.Npc, pause: Paused) {
  if (pause.asking === true) return true;
  if (npc.isMoving() || npc.distanceTo(pause.route[0]) <= routeSlack) return false;
  const [from, { x, y }] = [{ ...npc.point }, pause.dst];
  pause.asking = true;
  void Promise.resolve()
    .then(() => requestDetached(w, { key: "corners", npc: npcQuery(w, npc), to: { x, y } }))
    .then((corners) => void (pause.route = [from, ...(corners ?? pause.route.slice(1))]))
    .catch(() => void (pause.route = [from, ...pause.route.slice(1)]))
    .finally(() => void (pause.asking = false));
  return true;
}

/**
 * Slows each follower too close behind a leader, as `settings.tooClose` says: to `least` at no gap, eased.
 * Eases them back once clear. Side by side, each is behind the other, so only the one `whoYields` slows
 */
function slowFollowers(w: JshCli.WorldState, s: Separate) {
  const r = settings.tooClose;
  const targets = new Map<string, number>();
  const behind = r.act === "slow" ? s.now.filter((x) => x.kind === "too close") : [];
  for (const x of behind) {
    const [follower, leader] = x.npcs;
    const mutual = behind.some((y) => y.npcs[0] === leader && y.npcs[1] === follower);
    if (byWasd(w, follower) || attacking(follower) || crawls(follower)) continue;
    if (mutual && whoYields(w, follower, leader) !== follower) continue;
    const share = Math.max(0, Math.min(1, (x.gap ?? 0) / separateConfig.watch.closeGap));
    targets.set(follower.key, r.least + (1 - r.least) * share);
    const seen = s.seen.get(x.key);
    if (seen !== undefined) seen.acted = true;
    if (s.slowed.has(follower.key) === false)
      say(s, `${ansi.Yellow}${follower.key} slows${ansi.Reset} behind ${leader.key}`);
  }

  const ease = 1 - Math.exp(-separateConfig.lookEverySecs / separateConfig.easeSecs);
  for (const npcKey of new Set([...s.slowed.keys(), ...targets.keys()])) {
    const [npc, to] = [w.n[npcKey], targets.get(npcKey) ?? 1];
    const was = s.slowed.get(npcKey) ?? 1;
    const next = was + (to - was) * ease;
    const done = to === 1 && next > 1 - slowDone;
    if (npc?.agent != null) npc.agent.speedScale = done ? 1 : next;
    if (npc === undefined || done) s.slowed.delete(npcKey);
    else s.slowed.set(npcKey, next);
  }
}

/** Drops what it kept of `npcKey`, and looks next tick, so its looks fall on the same steps each `lockstep` run */
function forget(w: JshCli.WorldState, s: Separate, npcKey: string) {
  s.nextLook = 0;
  s.paused.delete(npcKey);
  s.slowed.delete(npcKey);
  const agent = w.n[npcKey]?.agent;
  if (agent != null) agent.speedScale = 1;
  for (const [key, seen] of s.seen) if (seen.npcs.includes(npcKey)) s.seen.delete(key);
}

/** Adds `line` for `--debug` to say, if it runs */
function say(s: Separate, line: string) {
  if (s.debug) s.said.push(line);
}

/** Whether `leader` stops in `follower`'s way, as the follower gets there: else it passes one stood still */
function stopsInWay(follower: JshCli.Npc, leader: JshCli.Npc) {
  const route = routeOf(leader);
  const stop = route.at(-1);
  const on = stop === undefined ? null : alongRoute(routeOf(follower), stop);
  if (on === null || on.d > clearance(follower, leader)) return false;
  // at their move's pace: just set off, they are still slow
  const reach = on.arc / (follower.anim.maxSpeedFor() || walkSpeed);
  const stops = lengthOf(route) / (leader.anim.maxSpeedFor() || walkSpeed);
  return reach < stops + separateConfig.stoppedSecs;
}

/** Whether `walker`'s route through their corners passes within both bodies and `margin` of `npc` */
function cornersReach(walker: JshCli.Npc, npc: JshCli.Npc) {
  const on = alongRoute(routeOf(walker), npc.point);
  return on !== null && on.d <= clearance(walker, npc);
}

/**
 * In how many seconds `npc`, walking on along `mine`, would meet `other` going on along theirs, else `Infinity`.
 * Meeting is coming within both bodies, `margin` and `slack`, later than now, unless going their way, which `slow` handles
 */
function meetsWalkingOn(npc: JshCli.Npc, mine: Leg[], other: Going) {
  if (mine.length === 0 || other.legs.length === 0) return Infinity;
  const { d, t } = nearestOf(mine, other.legs);
  const clear = d >= clearance(npc, other.npc) + separateConfig.slack;
  return t === 0 || clear || goingAlong(stateAt(mine, t), stateAt(other.legs, t)) ? Infinity : t;
}

/** Their legs walking on from where they stand, along their route as it was when paused, at their move's pace */
function walkOnLegs(npc: JshCli.Npc, pause: Paused) {
  return legsAlong([npc.point, ...pause.route.slice(1)], pause.speed);
}

/** Each kind seen and acted on, for the pane */
function countsOf(s: Separate) {
  const kinds: Sighting["kind"][] = ["head-on", "too close", "jam", "busy"];
  const seen = [...s.seen.values()];
  return kinds.map((kind) => {
    const of = seen.filter((x) => x.kind === kind);
    return { kind, seen: of.reduce((sum, x) => sum + x.times, 0), acted: of.filter((x) => x.acted).length };
  });
}

//#endregion

//#region head-on

/** Pairs about to meet head-on within `lookSecs`, each going on along their route */
function headOns(w: JshCli.WorldState, walkers: JshCli.Npc[]): Sighting[] {
  const legs = new Map(walkers.map((n) => [n, legsOf(n)]));
  const found: Sighting[] = [];
  for (const [a, b] of pairsOf(walkers)) {
    // further for a pair closing fast, so a yield is seen in time: 0.85s ahead
    const range = Math.max(separateConfig.watch.range, (a.anim.speed + b.anim.speed) * 0.85);
    if (a.distanceTo(b.point) > range) continue;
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
  // nearest now: they part from here on. Only bodies meeting: nearer than `clearance` they just brush past
  if (t === 0 || d >= radiusOf(a) + radiusOf(b)) return null;
  const [qa, qb] = [stateAt(la, t), stateAt(lb, t)];
  if (comingAt(wayAt(la, t), wayAt(lb, t)) === false) return null;
  return { at: { x: (qa.x + qb.x) / 2, y: (qa.y + qb.y) / 2 }, t };
}

/** How near two walkers' legs come within `lookSecs`, and when. Exact, a span at a time, as each goes straight */
function nearestOf(la: Leg[], lb: Leg[]) {
  const { lookSecs } = separateConfig.watch;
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
  return u.vx * v.vx + u.vy * v.vy < separateConfig.watch.facing * Math.hypot(u.vx, u.vy) * Math.hypot(v.vx, v.vy);
}

/** Whether two velocities go one way, their dot product over `sameWay` */
function goingAlong(u: { vx: number; vy: number }, v: { vx: number; vy: number }) {
  return u.vx * v.vx + u.vy * v.vy > separateConfig.watch.sameWay * Math.hypot(u.vx, u.vy) * Math.hypot(v.vx, v.vy);
}

/** Along their route at their current speed. They stand still after the last corner */
function legsOf(npc: JshCli.Npc): Leg[] {
  const speed = speedOf(npc);
  return speed === null ? [] : legsAlong(routeOf(npc), speed);
}

/** Along `route` at `speed` */
function legsAlong(route: Geom.VectJson[], speed: number): Leg[] {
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

/** The way they go at `t`, else, stood past their last corner, the way they came: their route goes on beyond it */
function wayAt(legs: Leg[], t: number) {
  const leg = legs.find((l) => t < l.t1) ?? legs[legs.length - 1];
  return { vx: leg.vx, vy: leg.vy };
}

/** Their speed, else `null` when barely moving */
function speedOf(npc: JshCli.Npc) {
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const speed = Math.hypot(vx, vz);
  return speed < separateConfig.watch.speedMin ? null : speed;
}

/** As `settings.headOn.who` says, but never a player walking by wasd, whose walks never arrive so cannot pause, nor an attacker */
function whoYields(w: JshCli.WorldState, a: JshCli.Npc, b: JshCli.Npc) {
  if (crawls(a)) return b; // a crawler never yields
  if (crawls(b)) return a;
  if (byWasd(w, a) || attacking(a)) return b;
  if (byWasd(w, b) || attacking(b)) return a;
  const [da, db] = [a.distanceTo(a.last.dst), b.distanceTo(b.last.dst)];
  switch (settings.headOn.who) {
    case "further":
      return da >= db ? a : b;
    case "closer":
      return da < db ? a : b;
    case "key":
      return a.key > b.key ? a : b;
  }
}

const byWasd = (w: JshCli.WorldState, npc: JshCli.Npc) => npc.key === w.player.key && npc.last.dst?.meta?.wasd === true;

/** Mid-attack, e.g. walking up to its victim: it never gives way */
const attacking = (npc: JshCli.Npc) => npc.anim.attack.acting != null;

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
  const c = separateConfig.watch;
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
    if (a.distanceTo(b.point) > radiusOf(a) + radiusOf(b) + separateConfig.watch.jamMargin) continue;
    const toB = unit(b.position.x - a.position.x, b.position.z - a.position.z);
    const [wa, wb] = [wantsOf(a), wantsOf(b)];
    if (toB === null || wa === null || wb === null) continue;
    if (dot(wa, toB) < separateConfig.watch.into || -dot(wb, toB) < separateConfig.watch.into) continue;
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
  const c = separateConfig.watch;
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
  const touching = clearance(a, b) / 2;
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
      return [[x.key, ringLine(centreOf(x.npcs), separateConfig.watch.busyWithin, c.lineLift, c.colors.busy)]];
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

/** Ends its tick, its pane and any `--debug`, walks on whoever it paused, and lets everyone walk at speed */
function stop(w: JshCli.WorldState) {
  w.e.keyedTick.delete(separateKey);
  w.e.keyedListener.delete(separateKey);
  removeProtocol(w, "separate");
  endDebug?.();
  // everyone, as a hot reload loses whom it slowed
  for (const { agent } of Object.values(w.n)) if (agent !== null) agent.speedScale = 1;
  if (watcher !== null) {
    undraw(w, watcher);
    release(w, [...watcher.paused.keys()]);
  }
  watcher = null;
  w.hud?.update();
}

/** Resumes each of `npcKeys`, retrying a while those refused, e.g. mid-step: else they would stand paused for good */
function release(w: JshCli.WorldState, npcKeys: string[], tries = releaseTries) {
  const left = npcKeys.filter((key) => w.e.pausedMoves.has(key) && w.e.resumeMove(key) === false);
  if (left.length > 0 && tries > 1) w.e.after(releaseSecs, () => release(w, left, tries - 1));
}

/** Clears its lines */
function undraw(w: JshCli.WorldState, s: Separate) {
  w.debug.setPolylines([...s.drawn].map((key) => [key, null] as const));
  [s.drawn, s.meets] = [new Set(), new Map()];
  w.r3f?.invalidate();
}

/** Tables what it saw since the last reset, and what it is doing now */
function* log(w: JshCli.WorldState): Generator<string> {
  if (watcher === null) return yield "separate is off";
  const s = watcher;
  const seen = [...s.seen.values()];
  const ofKind = (kind: Sighting["kind"]) => seen.filter((x) => x.kind === kind);
  const at = (p: Geom.VectJson) => `(${p.x.toFixed(1)}, ${p.y.toFixed(1)})`;
  const secs = (t: number) => `${t.toFixed(1)}s`;
  const metres = (d: number) => `${d.toFixed(2)}m`;

  const over = secs(w.gameTime.now() - s.since);
  yield `${heading("seen")} ${ansi.Grey}over ${over} of game time, since the last reset${ansi.Reset}`;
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

  yield heading("paused");
  yield* table(
    ["npc", "for", "left", "back"],
    [...s.paused].map(([npcKey, p]) => [npcKey, p.for, secs(Math.max(0, p.until - w.gameTime.now())), p.back]),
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
}

/** Each pair of walkers, once */
function* pairsOf(walkers: JshCli.Npc[]) {
  for (let i = 0; i < walkers.length; i++)
    for (let j = i + 1; j < walkers.length; j++) yield [walkers[i], walkers[j]] as const;
}

const pairKey = (kind: Sighting["kind"], a: JshCli.Npc, b: JshCli.Npc) => `${kind} ${[a.key, b.key].sort().join("/")}`;
/** Both bodies and `margin`: nearer, two would touch */
const clearance = (a: JshCli.Npc, b: JshCli.Npc) => radiusOf(a) + radiusOf(b) + separateConfig.watch.margin;
const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;
/** Where they stand, on average */
const centreOf = (npcs: JshCli.Npc[]) => ({
  x: mean(npcs.map((n) => n.position.x)),
  y: mean(npcs.map((n) => n.position.z)),
});
const dot = (u: Geom.VectJson, v: Geom.VectJson) => u.x * v.x + u.y * v.y;
/** Whether their route left is under the redirect's `stillWithin`: about to stop */
const aboutToStop = (npc: JshCli.Npc) => lengthOf(routeOf(npc)) < separateConfig.redirect.stillWithin;
/** Where they stand, then their corners, past any bend. */
const routeOf = pathOf;

let watcher: null | Separate = null;
/** Ends the running `separate --debug`, which a new one replaces */
let endDebug: null | (() => void) = null;

type Separate = {
  debug: boolean;
  /** When the counts began, in game seconds: its start, or the last `separate reset` */
  since: number;
  /** When walkers are next looked at, in game seconds */
  nextLook: number;
  /** What the last look saw */
  now: Sighting[];
  /** By sighting key */
  seen: Map<string, Seen>;
  /** Whom it paused, by npcKey: a paused npc is no walker, so it keeps them itself */
  paused: Map<string, Paused>;
  /** Whom it slowed, by npcKey: their speed factor now */
  slowed: Map<string, number>;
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
  /** Whether it was responded to, this time, and when it last was, kept from one time to the next */
  acted: boolean;
  actedAt: number;
  /** Head-on: whether a redirect is being checked, was made, or was refused, this time */
  redirect?: "asking" | "done" | "refused";
  /** Where the walker's move went when last bent, kept from one time to the next: once a move */
  bentTo?: Geom.VectJson;
};

/** A pause it made: for whom, where, until when in game seconds, and whether back there first */
type Paused = {
  for: string;
  at: Geom.VectJson;
  /** Where their paused move goes: a step aside is a move too, so `last.dst` becomes the step's */
  dst: Geom.VectJson;
  until: number;
  back: SeparateSettings["headOn"]["back"];
  homing?: boolean;
  /** Their route as they paused, and their move's top speed: a paused npc's corners lead nowhere */
  route: Geom.VectJson[];
  speed: number;
  /** Still to ask sidestep to step them aside, and why it last would not */
  stepNow: boolean;
  stepWhy?: null | string;
  /** Neither could stop before the meeting, so their step is a `turn`, side-on */
  turn: boolean;
  /** Whilst the worker finds their corners afresh — see `refreshRoute` */
  asking?: boolean;
};

/** A walker, or one walking on this look, and their legs ahead */
type Going = { npc: JshCli.Npc; legs: Leg[] };

/** A straight stretch: from `t0` to `t1` game seconds on, from `(x, y)` at velocity `(vx, vy)` */
type Leg = { t0: number; t1: number; x: number; y: number; vx: number; vy: number };

/** Its keyed tick, and the prefix of its lines */
const separateKey = "separate";

/** Its pane's settings at `/shared/separate`, so a hot reload or a page reload keeps them: else the defaults */
function settingsOf(): SeparateSettings {
  const out = settingsFrom(sharedFolder.separate as undefined | Partial<SeparateSettings>);
  sharedFolder.separate = out; // the pane writes to it in place
  return out;
}

/** Those `saved`, else the defaults */
function settingsFrom(saved?: Partial<SeparateSettings>) {
  const out: SeparateSettings = {
    headOn: keepKnown(settingsDefaults.headOn, saved?.headOn),
    redirect: keepKnown(settingsDefaults.redirect, saved?.redirect),
    tooClose: keepKnown(settingsDefaults.tooClose, saved?.tooClose),
    open: keepKnown(settingsDefaults.open, saved?.open),
  };
  if (headOnActs.includes(out.headOn.act) === false) out.headOn.act = settingsDefaults.headOn.act; // e.g. saved before a rename
  if (tooCloseActs.includes(out.tooClose.act) === false) out.tooClose.act = "none";
  out.redirect.acts = redirectsOf(out.redirect.acts) ?? [...settingsDefaults.redirect.acts]; // e.g. saved as one `act`
  return out;
}

/** Sets settings from jsh's `key:value`s, e.g. `head-on:yield who:key too-close:slow least:0.5`. Only its own keys */
function setSettings(picks: Record<string, unknown>) {
  const [h, c, r] = [settings.headOn, settings.tooClose, settings.redirect];
  for (const [key, value] of Object.entries(picks)) {
    if (key === "head-on" && headOnActs.includes(value as never)) h.act = value as typeof h.act;
    else if (key === "too-close" && tooCloseActs.includes(value as never)) c.act = value as typeof c.act;
    else if (key === "redirect" && redirectsOf(value) !== null) r.acts = redirectsOf(value) ?? [];
    else if (key === "least" && typeof value === "number") c.least = value;
    else if (key === "who" && yielders.includes(value as never)) h.who = value as typeof h.who;
    else if (key === "back" && backs.includes(value as never)) h.back = value as typeof h.back;
    else if ((key === "within" || key === "maxSecs") && typeof value === "number") h[key] = value;
    else {
      throw settingError({
        key,
        value,
        commands: ["on", "off", "log", "reset", "--debug"],
        takes: {
          "head-on": headOnActs,
          who: yielders,
          back: backs,
          within: "<seconds>",
          maxSecs: "<seconds>",
          redirect: redirectPicks,
          "too-close": tooCloseActs,
          least: "<share of top speed>",
        },
      });
    }
  }
}

const headOnActs: HeadOnAct[] = ["none", "yield"];
const yielders: Yielder[] = ["further", "closer", "key"];
const backs: SeparateBack[] = ["stay", "home"];
const tooCloseActs: TooCloseAct[] = ["none", "slow"];
const redirectActs: RedirectAct[] = ["head-on", "stopper"];
/** The pane's redirect choices */
const redirectPicks = ["none", ...redirectActs, redirectActs.join(",")];

/** `redirect:head-on,stopper` as its acts, `none` as none, else `null` */
function redirectsOf(value: unknown) {
  const acts = value === "none" ? [] : listOf(value);
  return acts.every((act) => redirectActs.includes(act as RedirectAct)) ? (acts as RedirectAct[]) : null;
}

const settingsDefaults: SeparateSettings = {
  headOn: { act: "yield", who: "further", back: "stay", within: 1, maxSecs: 3 },
  redirect: { acts: ["head-on", "stopper"] },
  tooClose: { act: "none", least: 0.4 },
  open: { headOn: true, tooClose: true },
};

/** The pane's settings, read live by the tick */
const settings = settingsOf();

/** A walker's top speed, for one paused whose speed was unknown, in m/s */
const walkSpeed = 1.5;
/** How near where they paused counts as back there, in metres */
const homeExact = 0.15;
/** Resuming those paused when it stops: how many tries, how far apart in game seconds */
const releaseTries = 10;
const releaseSecs = 0.2;
/** A paused npc moved further than this from where their route starts asks for it afresh, in metres */
const routeSlack = 0.1;
/** A slowed walker this near full speed, and clear, is let go */
const slowDone = 0.01;

const separateConfig = {
  /** The limits it watches walkers by: see `docs/separate.md` */
  watch: {
    /** Metres apart beyond which walkers are not paired */
    range: 2.5,
    /** Metres between bodies: a head-on under it, or a leader this near their follower's route */
    margin: 0.3,
    /** Game seconds ahead a head-on is looked for */
    lookSecs: 2,
    /** Head-on: their ways' dot product is below this, over 120° apart */
    facing: -0.5,
    /** Too close: the leader's way's dot product with the route is above this */
    sameWay: 0.5,
    /** Too close: metres between their bodies */
    closeGap: 1,
    /** Jam: metres between their bodies */
    jamMargin: 0.1,
    /** Jam: each steers into the other, their dot product above this */
    into: 0.5,
    /** Busy: this many walkers, each within `busyWithin` metres of another */
    busyCount: 3,
    busyWithin: 1.5,
    /** Slower, in m/s, a walker is not going anywhere */
    speedMin: 0.1,
  },
  redirect: {
    /** Metres of route left under which someone is about to stop */
    stillWithin: 0.3,
    /** Metres the corner clears their bodies by */
    pass: 0.15,
    /** Metres the corner may add to the walker's way */
    detour: 1,
    /** Not redirected if meeting sooner than this, in game seconds */
    soonest: 0.3,
  },
  /** Metres more than `margin` a yielder needs to walk on, so a borderline gap keeps them waiting */
  slack: 0.2,
  /** A slowed walker's speed eases to its target with this time constant, in game seconds */
  easeSecs: 0.3,
  /** Game seconds between looks */
  lookEverySecs: 0.1,
  /** A leader stopped this long before a follower gets there is stood still, so not bent round */
  stoppedSecs: 0.5,
  /** `--debug`: a head-on's ring eases to each new meeting with this time constant, in game seconds */
  meetEaseSecs: 0.1,
  /** `--debug`: each kind's colour, and how high its lines are drawn */
  colors: { routes: ["#39f", "#3c6"], meet: "#f90", jam: "#f33", tooClose: "#f90", busy: "#a5f" },
  lineLift: 0.05,
  routeLift: 0.04,
  meetLift: 0.12,
  jamLift: 0.14,
};
