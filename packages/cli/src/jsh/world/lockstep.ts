import { ansi } from "../../shell/const";
import { powerToast } from "./power-toast";
import { heading, table } from "./sidestep-lookout";

/**
 * Deterministic debug runs: game time in fixed steps, at most one per frame (`docs/lockstep.md`).
 * `record` keeps the moves asked for, step by step. `replay` asks them again, saying where it first differs
 * ```sh
 * lockstep
 * lockstep on
 * lockstep on hz:128
 * lockstep record
 * lockstep stop
 * lockstep replay
 * lockstep off
 * ```
 */
export async function* lockstep(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  powerToast(ct, lockstepKey, lockstep, () => w.gameTime.step !== null, true);
  const [cmd] = args;
  switch (cmd) {
    case undefined:
      break;
    case "on": {
      const hz = Number(args.find((arg) => arg.startsWith("hz:"))?.slice(3) ?? 64);
      if (Number.isInteger(Math.log2(hz)) === false) throw Error(`lockstep: hz must be a power of two: ${hz}`);
      w.gameTime.setStep(1 / hz);
      w.hud?.update();
      break;
    }
    case "off":
      switchOff(w);
      break;
    case "record":
      api.setPausable("world", false); // else it waits out a pause
      yield await killable(api, (killed) => record(w, killed));
      return;
    case "stop": {
      const said = stopRecording();
      yield* said === null ? ["lockstep: not recording"] : [said, stallsOf(w)];
      return;
    }
    case "replay":
      api.setPausable("world", false);
      yield* await killable(api, (killed) => replay(w, killed));
      return;
    default:
      throw Error("usage: lockstep [on [hz:64]|off|record|stop|replay]");
  }
  const { step } = w.gameTime;
  yield step === null ? "lockstep off" : `lockstep on, steps of 1/${1 / step}s game time`;
  if (recorded !== null) yield `${ansi.Grey}recorded: ${summaryOf(recorded)}${ansi.Reset}`;
  if (step !== null) yield stallsOf(w);
}

/** Respawns everyone in place, settled, then keeps each step's state and the moves asked for between steps */
async function record(w: JshCli.WorldState, killed: Promise<void>) {
  const { step } = w.gameTime;
  if (step === null) throw Error("lockstep record: lockstep on first");
  stopRecording();
  orphans(w);
  const start = Object.values(w.n)
    .filter((n) => n.agent !== null)
    .map((n) => ({ npcKey: n.key, x: n.position.x, y: n.position.z, angle: n.rotation.y }));
  const doors = Object.fromEntries(
    Object.values(w.door.byKey).map((d) => [d.gdKey, w.door.openRatioArray[d.instanceId]]),
  );
  if ((await restart(w, { start, doors }, killed)) === false) return null; // killed
  if (w.gameTime.step === null) throw Error("lockstep record: switched off whilst starting");

  const rec: Recording = { hz: 1 / step, start, doors, npcKeys: Object.keys(w.n), moves: [], steps: [] };
  w.gameTime.resetStalls();
  recorded = rec;
  const input = onInput(w, (opts) => rec.moves.push({ step: rec.steps.length, opts: copyOf(opts) }));
  w.e.addKeyedTick(lockstepKey, () => rec.steps.push(stateOf(w, rec.npcKeys)));
  recording = () => {
    input.unwrap();
    w.e.keyedTick.delete(lockstepKey);
  };
  return `lockstep recording ${start.length} npcs, until lockstep stop or replay`;
}

/** Ends a recording, saying what it kept, else `null` */
function stopRecording() {
  if (recording === null) return null;
  recording();
  recording = null;
  return recorded === null ? null : `lockstep recorded ${summaryOf(recorded)}`;
}

/** Ends any recording, respawns them as recorded, asks the same moves on the same steps, and says where it first differs */
async function replay(w: JshCli.WorldState, killed: Promise<void>) {
  const said = stopRecording(); // a recording under way ends first
  const out: unknown[] = said === null ? [] : [said, stallsOf(w)];
  const rec = recorded;
  if (rec === null) throw Error("lockstep replay: nothing recorded");
  if (w.gameTime.step !== 1 / rec.hz) throw Error(`lockstep replay: recorded with lockstep on hz:${rec.hz}`);

  let [steps, inputs] = [0, 0];
  let diff: null | Divergence = null;
  const finished = Promise.withResolvers<void>();
  const input = onInput(w, () => inputs++);
  const byStep = new Map<number, MoveOpts[]>();
  for (const { step, opts } of rec.moves) byStep.set(step, [...(byStep.get(step) ?? []), opts]);
  /** The moves asked for after `step` steps, outside the tick as they were */
  const ask = (step: number) => {
    for (const opts of byStep.get(step) ?? []) void input.move(copyOf(opts)).catch(() => {});
  };
  try {
    if ((await restart(w, rec, killed)) === false) return out; // killed
    w.gameTime.resetStalls();
    ask(0);
    w.e.addKeyedTick(lockstepKey, () => {
      steps++;
      if (w.gameTime.step === null) return finished.resolve(); // switched off, e.g. by its hud-toast
      diff = divergenceOf(rec, steps, stateOf(w, rec.npcKeys));
      if (diff !== null || steps >= rec.steps.length) return finished.resolve();
      const step = steps;
      queueMicrotask(() => ask(step));
    });
    await Promise.race([finished.promise, killed]);
  } finally {
    input.unwrap();
    w.e.keyedTick.delete(lockstepKey);
  }
  if (w.gameTime.step === null) return [...out, "lockstep replay: lockstep was switched off"];

  out.push(stallsOf(w));
  if (inputs > 0)
    out.push(`${ansi.Yellow}${inputs} moves asked for during the replay: it may differ by them${ansi.Reset}`);
  if (diff === null) {
    return [
      ...out,
      `lockstep replay ${ansi.GreenBright}identical${ansi.Reset} over ${steps} steps, ${rec.moves.length} moves`,
    ];
  }
  const { step, npcKey, was, now } = diff;
  out.push(
    `lockstep replay ${ansi.Red}differs${ansi.Reset} at step ${step} (${(step / rec.hz).toFixed(2)}s): ${npcKey}`,
  );
  out.push(heading(npcKey));
  const rows = [
    ["recorded", ...Array.from(was, fixed)],
    ["replayed", ...Array.from(now, fixed)],
  ];
  return [...out, ...table(["", ...stateFields], rows)];
}

/** Ends any recording, and game time runs as it would */
function switchOff(w: JshCli.WorldState) {
  stopRecording();
  orphans(w);
  w.gameTime.setStep(null);
  w.hud?.update();
}

/** Ends a recording a hot reload lost track of: its tick, and its wrapper round `w.e.move` */
function orphans(w: JshCli.WorldState) {
  w.e.keyedTick.delete(lockstepKey);
  w.e.move = baseMove(w);
}

/** `w.e.move` as the World made it, beneath any wrapper of ours */
const baseMove = (w: JshCli.WorldState): JshCli.WorldState["e"]["move"] => (w.e.move as Wrapped).base ?? w.e.move;

/** Wraps `w.e.move` to see each move asked for outside a tick, the outermost only, and none a behaviour asks (`auto`) */
function onInput(w: JshCli.WorldState, seen: (opts: MoveOpts) => void) {
  const move = baseMove(w);
  let depth = 0;
  const wrapped: Wrapped = (opts) => {
    if (depth === 0 && w.ticking === false && opts.auto !== true) seen(opts);
    depth++;
    try {
      return move(opts);
    } finally {
      depth--;
    }
  };
  w.e.move = Object.assign(wrapped, { base: move });
  return { move, unwrap: () => (w.e.move = move) };
}

/**
 * Puts everyone at their start, settled, and starts random numbers afresh: `false` if killed meanwhile.
 * Respawned one by one, they may push each other, so once that plays out they are respawned again in place
 */
async function restart(
  w: JshCli.WorldState,
  { start, doors }: Pick<Recording, "start" | "doors">,
  killed: Promise<void>,
) {
  let stopped = false;
  void killed.then(() => (stopped = true));
  for (const settle of [true, false]) {
    for (const { npcKey } of start) w.n[npcKey]?.rejectAll(new Error("lockstep"));
    for (const { npcKey, x, y, angle } of start) {
      await Promise.race([w.npc.spawn({ npcKey, at: { x, y }, angle }), killed]);
      if (stopped) return false;
    }
    w.door.setRatios(doors);
    if (settle) await Promise.race([w.e.wait(settleSecs), killed]);
    if (stopped) return false;
  }
  w.gameTime.setSeed(lockstepSeed);
  return true;
}

/**
 * Runs `run` till done, or until the command is killed, e.g. by ctrl-c: then the kill error.
 * `run` races `killed` against any wait a kill cannot end, e.g. game time whilst paused
 */
async function killable<T>(api: JshCli.RunArg["api"], run: (killed: Promise<void>) => Promise<T>) {
  const { promise: killed, resolve } = Promise.withResolvers<void>();
  const handlers = api.handleStatus({ cleanup: () => resolve() });
  try {
    const out = await Promise.race([run(killed), killed.then(() => killedOut)]);
    if (out === killedOut) throw api.getKillError();
    return out as T;
  } finally {
    handlers.dispose();
  }
}

/** Each npc's `stateFields`, in `npcKeys` order. `NaN` for one gone */
function stateOf(w: JshCli.WorldState, npcKeys: string[]) {
  const out = new Float64Array(npcKeys.length * stateFields.length);
  npcKeys.forEach((key, i) => {
    const n = w.n[key];
    const [vx, , vz] = n?.agent?.velocity ?? [Number.NaN, 0, Number.NaN];
    const [dx, , dz] = n?.agent?.desiredVelocity ?? [Number.NaN, 0, Number.NaN];
    const fields =
      n === undefined ? stateFields.map(() => Number.NaN) : [n.position.x, n.position.z, n.rotation.y, vx, vz, dx, dz];
    out.set(fields, i * stateFields.length);
  });
  return out;
}

/** The first npc whose state at `step` is not as recorded, else `null` */
function divergenceOf(rec: Recording, step: number, now: Float64Array): null | Divergence {
  const was = rec.steps[step - 1];
  if (was === undefined) return null;
  const i = now.findIndex((x, j) => Object.is(x, was[j]) === false);
  if (i === -1) return null;
  const at = Math.floor(i / stateFields.length) * stateFields.length;
  const end = at + stateFields.length;
  return { step, npcKey: rec.npcKeys[at / stateFields.length], was: was.slice(at, end), now: now.slice(at, end) };
}

/** A copy whose `to` keeps its class, e.g. a `Vector3`, as a later change to it must not change the recording */
function copyOf(opts: MoveOpts): MoveOpts {
  const { to } = opts;
  return { ...opts, to: typeof to === "object" ? Object.assign(Object.create(Object.getPrototypeOf(to)), to) : to };
}

/** How long game time waited on worker requests, since the run began */
function stallsOf(w: JshCli.WorldState) {
  const { requests, frames, ms, most } = w.gameTime.stalls;
  const detail = `${frames} frames, ${ms.toFixed(0)}ms real, longest ${most.toFixed(0)}ms`;
  return `${ansi.Grey}stalls: ${requests} worker requests held game time for ${detail}${ansi.Reset}`;
}

const summaryOf = (rec: Recording) =>
  `${rec.steps.length} steps (${(rec.steps.length / rec.hz).toFixed(1)}s), ${rec.moves.length} moves, ${rec.start.length} npcs`;
const fixed = (x: number) => (Number.isNaN(x) ? "-" : x.toFixed(6));

/** Ends the recording running, else `null` */
let recording: null | (() => void) = null;
/** The last recording */
let recorded: null | Recording = null;

type MoveOpts = Parameters<JshCli.WorldState["e"]["move"]>[0];
/** Our wrapper round `w.e.move`, keeping the one it wraps */
type Wrapped = JshCli.WorldState["e"]["move"] & { base?: JshCli.WorldState["e"]["move"] };

type Recording = {
  hz: number;
  /** Where each npc on the navmesh stood and faced */
  start: { npcKey: string; x: number; y: number; angle: number }[];
  /** Each door's open ratio, by gdKey */
  doors: { [gdKey: string]: number };
  npcKeys: string[];
  /** Each move asked for, after how many steps */
  moves: { step: number; opts: MoveOpts }[];
  /** Each step's `stateOf` */
  steps: Float64Array[];
};

type Divergence = { step: number; npcKey: string; was: Float64Array; now: Float64Array };

/** Per npc per step: where, facing, velocity, and the velocity they want */
const stateFields = ["x", "z", "angle", "vx", "vz", "want x", "want z"];

const lockstepKey = "lockstep";

/** Where `w.gameTime.random()` starts, each run */
const lockstepSeed = 1;

/** What `killable`'s race gives on a kill */
const killedOut = Symbol("killed");

/** Game seconds for pushes from respawning to play out */
const settleSecs = 0.5;
