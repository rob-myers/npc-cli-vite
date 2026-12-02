import { ansi } from "../../shell/const";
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
export async function* lockstep({ api, args, w }: JshCli.RunArg) {
  api.setPausable("world", false); // else it waits out a pause
  const [cmd] = args;
  switch (cmd) {
    case undefined:
      break;
    case "on": {
      const hz = Number(args.find((arg) => arg.startsWith("hz:"))?.slice(3) ?? 64);
      if (Number.isInteger(Math.log2(hz)) === false) throw Error(`lockstep: hz must be a power of two: ${hz}`);
      w.gameTime.setStep(1 / hz);
      break;
    }
    case "off":
      stopRecording();
      w.gameTime.setStep(null);
      break;
    case "record":
      yield await record(w);
      return;
    case "stop": {
      const said = stopRecording();
      yield* said === null ? ["lockstep: not recording"] : [said, stallsOf(w)];
      return;
    }
    case "replay":
      yield* replay(api, w);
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
async function record(w: JshCli.WorldState) {
  const { step } = w.gameTime;
  if (step === null) throw Error("lockstep record: lockstep on first");
  stopRecording();
  const start = Object.values(w.n)
    .filter((n) => n.agent !== null)
    .map((n) => ({ npcKey: n.key, x: n.position.x, y: n.position.z, angle: n.rotation.y }));
  const doors = Object.fromEntries(
    Object.values(w.door.byKey).map((d) => [d.gdKey, w.door.openRatioArray[d.instanceId]]),
  );
  await restart(w, { start, doors });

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

/** Ends any recording, respawns them as recorded, asks the same moves on the same steps, and compares each step with the recording */
async function* replay(api: JshCli.RunArg["api"], w: JshCli.WorldState) {
  const said = stopRecording(); // a recording under way ends first
  if (said !== null) yield* [said, stallsOf(w)];
  const rec = recorded;
  if (rec === null) throw Error("lockstep replay: nothing recorded");
  if (w.gameTime.step !== 1 / rec.hz) throw Error(`lockstep replay: recorded with lockstep on hz:${rec.hz}`);

  await restart(w, rec);
  let [steps, inputs, killed] = [0, 0, false];
  let diff: null | Divergence = null;
  const { promise: done, resolve } = Promise.withResolvers<void>();
  const handlers = api.handleStatus({ cleanup: () => ((killed = true), resolve()) });
  const input = onInput(w, () => inputs++);
  const byStep = new Map<number, MoveOpts[]>();
  for (const { step, opts } of rec.moves) byStep.set(step, [...(byStep.get(step) ?? []), opts]);
  /** The moves asked for after `step` steps, outside the tick as they were */
  const ask = (step: number) => {
    for (const opts of byStep.get(step) ?? []) void input.move(copyOf(opts)).catch(() => {});
  };

  w.gameTime.resetStalls();
  ask(0);
  w.e.addKeyedTick(lockstepKey, () => {
    steps++;
    diff = divergenceOf(rec, steps, stateOf(w, rec.npcKeys));
    if (diff !== null || steps >= rec.steps.length) return resolve();
    const step = steps;
    queueMicrotask(() => ask(step));
  });
  try {
    await done;
  } finally {
    input.unwrap();
    w.e.keyedTick.delete(lockstepKey);
  }
  handlers.dispose();
  if (killed) throw api.getKillError();

  yield stallsOf(w);
  if (inputs > 0) yield `${ansi.Yellow}${inputs} moves asked for during the replay: it may differ by them${ansi.Reset}`;
  if (diff === null) {
    yield `lockstep replay ${ansi.GreenBright}identical${ansi.Reset} over ${steps} steps, ${rec.moves.length} moves`;
    return;
  }
  const { step, npcKey, was, now } = diff;
  yield `lockstep replay ${ansi.Red}differs${ansi.Reset} at step ${step} (${(step / rec.hz).toFixed(2)}s): ${npcKey}`;
  yield heading(npcKey);
  yield* table(
    ["", ...stateFields],
    [
      ["recorded", ...Array.from(was, fixed)],
      ["replayed", ...Array.from(now, fixed)],
    ],
  );
}

/** Wraps `w.e.move` to see each move asked for outside a tick, the outermost only, and none a behaviour asks (`auto`) */
function onInput(w: JshCli.WorldState, seen: (opts: MoveOpts) => void) {
  const move = w.e.move;
  let depth = 0;
  w.e.move = (opts) => {
    if (depth === 0 && w.ticking === false && opts.auto !== true) seen(opts);
    depth++;
    try {
      return move(opts);
    } finally {
      depth--;
    }
  };
  return { move, unwrap: () => (w.e.move = move) };
}

/**
 * Puts everyone at their start, settled. Respawning one by one may push another, so once that plays out,
 * they are respawned again in place. Their moves are ended first, each time, and doors set as they were.
 * Random numbers start afresh
 */
async function restart(w: JshCli.WorldState, { start, doors }: Pick<Recording, "start" | "doors">) {
  for (const settle of [true, false]) {
    for (const { npcKey } of start) w.n[npcKey]?.rejectAll(new Error("lockstep"));
    for (const { npcKey, x, y, angle } of start) await w.npc.spawn({ npcKey, at: { x, y }, angle });
    w.door.setRatios(doors);
    if (settle) await w.e.wait(settleSecs);
  }
  w.gameTime.setSeed(lockstepSeed);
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

/** Game seconds for pushes from respawning to play out */
const settleSecs = 0.5;
