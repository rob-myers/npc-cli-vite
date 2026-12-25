import { lockstepApi } from "./lockstep";

/**
 * Walking scenarios per map, from `debug-walks.{mapKey}.json`, each flagging stalls and weaves.
 * jsh `debug_walks`
 */
export async function* debugWalks(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  const opts = api.jsArg(args) as { from?: number; record?: string };
  const [verb, only] = [args[0], Number(args[1])];
  const scs = walksByMap[`./debug-walks.${w.mapKey}.json`];
  if (scs === undefined) throw Error(`no walks for map ${w.mapKey}`);
  if (verb !== "run") {
    for (const [i, sc] of scs.entries()) yield `${i + 1} ${sc.name}`;
    return;
  }

  if (opts.record !== undefined && !(only > 0)) throw Error("usage: debug_walks run {n} record:{name}");
  if (opts.record !== undefined) api.setPausable("world", false); // as `lockstep record`
  const s: Run = { killed: false, cur: null, tracks: {} };
  const killed = Promise.withResolvers<void>();
  const handlers = api.handleStatus({
    cleanup: () => {
      s.killed = true;
      killed.resolve();
    },
  });
  w.e.addKeyedTick(tickKey, () => watch(w, s));
  /** Following the player would pull the camera off each scenario */
  const followed = w.view.follow;
  w.view.setFollow(false);
  const [from, to] = only > 0 ? [only, only] : [opts.from ?? 1, scs.length];
  const flagged: string[] = [];
  try {
    for (let i = from; i <= to && !s.killed; i++) {
      mcpSay(`${i}/${scs.length} ${scs[i - 1].name}`);
      const r = await run(w, s, scs[i - 1], opts.record === undefined ? null : killed.promise);
      const bad = [...r.stalls, ...r.weaves, ...r.moves.filter((m) => m !== "ok" && m !== "idle")];
      if (bad.length > 0) flagged.push(`${i} ${scs[i - 1].name}: ${bad.join(", ")}`);
      yield `${i}/${scs.length} ${scs[i - 1].name}: ${bad.length > 0 ? bad.join(", ") : "ok"}`;
    }
    if (opts.record !== undefined && !s.killed) yield await lockstepApi.saveAs(opts.record);
    yield `flagged ${flagged.length} of ${to - from + 1}`;
    for (const line of flagged) yield `  ${line}`;
  } finally {
    w.e.keyedTick.delete(tickKey);
    if (followed) w.view.setFollow(true);
    mcpSay(null);
    const temps = walksConfig.keys.filter((k) => w.n[k]);
    if (temps.length > 0) w.e.removeNpcs(...temps);
    handlers.dispose();
  }
  if (s.killed) throw api.getKillError();
}

/** Spawns `sc`'s npcs, the camera on them, walks them to their goals, then reports. Given `killed`, a lockstep recording */
async function run(w: JshCli.WorldState, s: Run, sc: Scenario, killed: null | Promise<void>) {
  const keys = walksConfig.keys.slice(0, sc.starts.length);
  const extra = walksConfig.keys.filter((k) => !keys.includes(k) && w.n[k]);
  if (extra.length > 0) w.e.removeNpcs(...extra);
  [s.cur, s.tracks] = [null, {}];
  const pts = [...sc.starts, ...sc.goals.filter((g) => g !== null)];
  void w.view.lookAt({ x: mean(pts.map((p) => p.x)), y: mean(pts.map((p) => p.y)) });
  for (const [j, key] of keys.entries()) await w.npc.spawn({ npcKey: key, at: sc.starts[j] });
  await wait(w, s, 0.4);
  if (killed !== null && (await lockstepApi.record(w, killed)) === null) throw Error("killed");
  s.cur = { keys, t0: w.gameTime.now(), stalls: [], weaves: [] };
  const done = keys.map(async (k, j) => {
    const goal = sc.goals[j];
    if (goal === null) return "idle";
    await wait(w, s, sc.delays[j]);
    return w.e.move({ npcKey: k, to: goal, fast: sc.fast[j] }).then(
      () => "ok",
      (e) => String(e?.message ?? e).slice(0, 20),
    );
  });
  const moves = await Promise.race([Promise.all(done), wait(w, s, walksConfig.maxSecs).then(() => ["timeout"])]);
  await wait(w, s, 0.8); // stalls as they arrive
  for (const k of keys) closeStall(s, k);
  const result = { moves, stalls: s.cur.stalls, weaves: s.cur.weaves };
  s.cur = null;
  return result;
}

/** Each tick, notes who walks on the spot (stalls) or swings either side of their goal (weaves) */
function watch(w: JshCli.WorldState, s: Run) {
  if (s.cur === null) return;
  const t = w.gameTime.now();
  const at = (t - (s.cur?.t0 ?? t)).toFixed(1);
  for (const k of s.cur.keys) {
    const n = w.n[k];
    if (n === undefined) continue;
    const T = (s.tracks[k] ??= { hist: [], stall: null, offs: [], weaved: -Infinity });
    // a stall: the walk clip on, under `stallSpeed` over the last `stallSpan`
    const walking = n.anim.moving === true && n.anim.shuffling !== true;
    T.hist.push([t, n.position.x, n.position.z, walking]);
    while (T.hist.length > 2 && t - T.hist[0][0] > walksConfig.stallSpan) T.hist.shift();
    const [t0, x0, z0] = T.hist[0];
    const speed = t > t0 ? Math.hypot(n.position.x - x0, n.position.z - z0) / (t - t0) : 1;
    if (walking && T.hist.every((h) => h[3]) && t - t0 > 0.45 && speed < walksConfig.stallSpeed) {
      T.stall ??= { from: t0 - s.cur.t0, to: 0 };
      T.stall.to = t - s.cur.t0;
    } else closeStall(s, k);
    // a weave: heading over `weaveDeg` either side of their goal within `weaveSecs`
    if (n.agent === null || n.anim.moving !== true) continue;
    const [vx, , vz] = n.agent.velocity;
    const [gx, gz] = [n.last.dst.x - n.position.x, n.last.dst.y - n.position.z];
    if (Math.hypot(vx, vz) < 0.5 || Math.hypot(gx, gz) < 0.6) continue;
    const off =
      (Math.atan2(
        Math.sin(Math.atan2(vx, vz) - Math.atan2(gx, gz)),
        Math.cos(Math.atan2(vx, vz) - Math.atan2(gx, gz)),
      ) *
        180) /
      Math.PI;
    T.offs.push([t, off]);
    while (T.offs.length > 0 && t - T.offs[0][0] > walksConfig.weaveSecs) T.offs.shift();
    const [hi, lo] = [Math.max(...T.offs.map((o) => o[1])), Math.min(...T.offs.map((o) => o[1]))];
    if (hi > walksConfig.weaveDeg && lo < -walksConfig.weaveDeg && t - T.weaved > walksConfig.weaveSecs) {
      T.weaved = t;
      s.cur.weaves.push(`${k} weaves ${Math.round(hi)}°/${Math.round(lo)}° at ${at}s`);
    }
  }
}

function closeStall(s: Run, k: string) {
  const T = s.tracks[k];
  if (T?.stall == null || s.cur === null) return;
  if (T.stall.to - T.stall.from >= walksConfig.stallSecs) {
    s.cur.stalls.push(`${k} stalls ${T.stall.from.toFixed(1)}-${T.stall.to.toFixed(1)}s`);
  }
  T.stall = null;
}

/** Waits `secs` of game time, ending early once killed */
async function wait(w: JshCli.WorldState, s: Run, secs: number) {
  const t0 = w.gameTime.now();
  while (w.gameTime.now() - t0 < secs) {
    if (s.killed) throw Error("killed");
    await new Promise((resolve) => setTimeout(resolve, 30));
  }
}

/** Shows `text` on the DEV "mcp testing" banner, whilst Claude drives the page */
function mcpSay(text: null | string) {
  (window as { __devMcp?: { getState(): { say(text: null | string): void } } }).__devMcp?.getState().say(text);
}

function mean(xs: number[]) {
  return xs.reduce((sum, x) => sum + x, 0) / xs.length;
}

const tickKey = "walks";

/** Each map's scenarios: an npc's start, goal (`null` stays idle), delay and whether it runs */
const walksByMap = import.meta.glob<Scenario[]>("./debug-walks.*.json", { eager: true, import: "default" });

const walksConfig = {
  /** Their temporary npcs */
  keys: ["t0", "t1", "t2", "t3", "t4"],
  /** Game seconds a scenario may take */
  maxSecs: 16,
  /** A stall: walking under this many metres a second over `stallSpan`, for `stallSecs` */
  stallSpeed: 0.15,
  stallSpan: 0.6,
  stallSecs: 0.5,
  /** A weave: heading over this many degrees either side of their goal within `weaveSecs` */
  weaveDeg: 25,
  weaveSecs: 2,
};

type Scenario = {
  name: string;
  starts: Geom.VectJson[];
  goals: (Geom.VectJson | null)[];
  fast: boolean[];
  delays: number[];
};
type Track = {
  hist: [number, number, number, boolean][];
  stall: null | { from: number; to: number };
  offs: [number, number][];
  weaved: number;
};
type Run = {
  killed: boolean;
  cur: null | { keys: string[]; t0: number; stalls: string[]; weaves: string[] };
  tracks: Record<string, Track>;
};
