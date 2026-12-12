import { ansi } from "../../shell/const";
import { powerToast } from "./power";
import { heading, table } from "./sidestep-lookout";

/**
 * Deterministic debug runs: game time in fixed steps, at most one per frame (`docs/lockstep.md`).
 * `record` keeps the moves asked for, step by step. `replay` asks them again, saying where it first differs
 * ```sh
 * lockstep
 * lockstep on
 * lockstep on hz:128
 * lockstep record
 * lockstep rec
 * lockstep stop
 * lockstep replay
 * lockstep play
 * lockstep save issue-1
 * lockstep play issue-1
 * lockstep saved
 * lockstep remove issue-1
 * lockstep remove latest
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
      const hz = Number(args.find((arg) => arg.startsWith("hz:"))?.slice(3) ?? defaultHz);
      if (Number.isInteger(Math.log2(hz)) === false) throw Error(`lockstep: hz must be a power of two: ${hz}`);
      w.gameTime.setStep(1 / hz);
      w.hud?.update();
      break;
    }
    case "off":
      switchOff(w);
      break;
    case "record":
    case "rec":
      api.setPausable("world", false); // else it waits out a pause
      yield await killable(api, (killed) => record(w, killed));
      return;
    case "stop": {
      const said = stopRecording();
      yield* said === null ? ["lockstep: not recording"] : [said, stallsOf(w)];
      return;
    }
    case "replay":
    case "play": {
      const name = args[1];
      if (name !== undefined) {
        const rec = load(`${savedPrefix}${name}`);
        if (rec === null) throw Error(`lockstep ${cmd}: none saved as ${name}`);
        stopRecording();
        recorded = rec; // the last recording now
        save(rec);
      }
      api.setPausable("world", false);
      yield* await killable(api, (killed) => replay(w, killed));
      return;
    }
    case "save": {
      const name = args[1];
      if (name === undefined) throw Error("usage: lockstep save {name}");
      if (name === latestName) throw Error(`lockstep save: ${latestName} is the last recording`);
      stopRecording();
      const rec = lastRecording();
      if (rec === null) throw Error("lockstep save: nothing recorded");
      yield `lockstep ${name}: ${summaryOf(rec)}, ${save(rec, `${savedPrefix}${name}`)}`;
      return;
    }
    case "saved":
      for (const name of savedNames()) {
        const rec = load(`${savedPrefix}${name}`);
        yield `${name}${rec === null ? "" : `${ansi.Grey} ${summaryOf(rec)}, on ${rec.mapKey}${ansi.Reset}`}`;
      }
      return;
    case "remove": {
      const name = args[1];
      if (name === undefined) throw Error(`usage: lockstep remove {name}, else ${latestName}`);
      const key = name === latestName ? storageKey : `${savedPrefix}${name}`;
      if (name === latestName) {
        stopRecording();
        recorded = null; // forgotten in memory too
      } else if (localStorage.getItem(key) === null) throw Error(`lockstep remove: none saved as ${name}`);
      localStorage.removeItem(key);
      yield `lockstep: removed ${name === latestName ? "the last recording" : name}`;
      return;
    }
    default:
      throw Error(
        "usage: lockstep [on [hz:64]|off|record|rec|stop|replay|play [{name}]|save {name}|saved|remove {name}|latest]",
      );
  }
  const { step } = w.gameTime;
  yield step === null ? "lockstep off" : `lockstep on, steps of 1/${1 / step}s game time`;
  const rec = lastRecording();
  if (rec !== null) yield `${ansi.Grey}recorded: ${summaryOf(rec)}, on ${rec.mapKey}${ansi.Reset}`;
  if (step !== null) yield stallsOf(w);
}

/** For other jsh, e.g. `debug_walks`: an object, so no command */
export const lockstepApi = {
  record,
  /** Ends the recording and keeps it as `name`, saying what it kept */
  saveAs(name: string) {
    stopRecording();
    const rec = lastRecording();
    if (rec === null) throw Error("lockstep: nothing recorded");
    return `lockstep ${name}: ${summaryOf(rec)}, ${save(rec, `${savedPrefix}${name}`)}`;
  },
};

/** Switches lockstep on if off, respawns everyone in place, settled, then keeps each step's state and the moves asked for between steps */
async function record(w: JshCli.WorldState, killed: Promise<void>) {
  if (w.gameTime.step === null) {
    w.gameTime.setStep(1 / defaultHz);
    w.hud?.update();
  }
  const step = w.gameTime.step ?? 1 / defaultHz;
  stopRecording();
  orphans(w);
  const start = Object.values(w.n)
    .filter((n) => n.agent !== null)
    .map((n) => ({ npcKey: n.key, x: n.position.x, y: n.position.z, angle: n.rotation.y }));
  const doors = Object.fromEntries(
    Object.values(w.door.byKey).map((d) => [d.gdKey, w.door.openRatioArray[d.instanceId]]),
  );
  /** Asks the moves made whilst they are put at their start, e.g. clicks whilst paused, which its second pass would end */
  const askDeferred = deferInput(w);
  try {
    if ((await restart(w, { start, doors }, killed)) === false) return null; // killed
    if (w.gameTime.step === null) throw Error("lockstep record: switched off whilst starting");

    const rec: Recording = {
      mapKey: w.mapKey,
      hz: 1 / step,
      ...{ start, doors, npcKeys: Object.keys(w.n), moves: [], steps: [] },
    };
    w.gameTime.resetStalls();
    recorded = rec;
    const input = onInput(w, (opts) => rec.moves.push({ step: rec.steps.length, opts: copyOf(opts) }));
    w.e.addKeyedTick(lockstepKey, () => rec.steps.push(stateOf(w, rec.npcKeys)));
    recording = () => {
      input.unwrap();
      w.e.keyedTick.delete(lockstepKey);
    };
  } finally {
    askDeferred(); // after `onInput`, so recorded at step 0, where a replay asks them
  }
  return `lockstep recording ${start.length} npcs, until lockstep stop or replay`;
}

/** Ends a recording, trims and saves it, saying what it kept, else `null` */
function stopRecording() {
  if (recording === null) return null;
  recording();
  recording = null;
  if (recorded == null) return null;
  const [lead, tail] = trim(recorded);
  const cut =
    lead + tail === 0 ? "" : `, trimmed ${(lead / recorded.hz).toFixed(1)}s + ${(tail / recorded.hz).toFixed(1)}s idle`;
  return `lockstep recorded ${summaryOf(recorded)}${cut}, ${save(recorded)}`;
}

/**
 * Drops idle steps: those before `leadSecs` ahead of the first change, and after `tailSecs` past the last.
 * Returns how many went from each end
 */
function trim(rec: Recording) {
  const { steps, moves, hz } = rec;
  const same = (a: Float64Array, b: Float64Array) => a.every((x, i) => Object.is(x, b[i]));
  let first = Math.min(moves[0]?.step ?? steps.length, steps.length);
  for (let i = 1; i < first; i++) if (same(steps[i], steps[0]) === false) first = i;
  if (first === steps.length) return [0, 0]; // nothing changed, so all of it is kept
  let last = moves[moves.length - 1]?.step ?? 0;
  for (let i = steps.length - 1; i > last; i--) if (same(steps[i], steps[i - 1]) === false) last = i;
  const lead = Math.max(0, first - Math.round(leadSecs * hz));
  const kept = Math.min(steps.length, last + 1 + Math.round(tailSecs * hz));
  const tail = steps.length - kept;
  rec.steps = steps.slice(lead, kept);
  for (const move of moves) move.step -= lead;
  return [lead, tail];
}

/** Keeps `rec` in localStorage unless over `maxSavedChars`, saying which */
function save(rec: Recording, key = storageKey) {
  const bytes = new Uint8Array(rec.steps.length * (rec.steps[0]?.length ?? 0) * 8);
  rec.steps.forEach((step, i) =>
    bytes.set(new Uint8Array(step.buffer, step.byteOffset, step.byteLength), i * step.byteLength),
  );
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const json = JSON.stringify({ ...rec, steps: btoa(binary), width: rec.steps[0]?.length ?? 0 });
  const size = `${(json.length / 1e6).toFixed(2)}M chars`;
  try {
    localStorage.removeItem(key);
    if (json.length > maxSavedChars)
      return `${ansi.Yellow}not saved: ${size}, over ${maxSavedChars / 1e6}M${ansi.Reset}`;
    localStorage.setItem(key, json);
    return `saved, ${size}`;
  } catch (e) {
    return `${ansi.Yellow}not saved: ${e}${ansi.Reset}`;
  }
}

/** The last recording, from localStorage once a reload has lost it, else `null` */
function lastRecording() {
  if (recorded !== undefined) return recorded;
  return (recorded = load(storageKey));
}

/** A recording kept in localStorage under `key`, else `null` */
function load(key: string): null | Recording {
  try {
    const json = localStorage.getItem(key);
    if (json === null) return null;
    const { steps, width, ...rec } = JSON.parse(json) as Omit<Recording, "steps"> & { steps: string; width: number };
    const binary = atob(steps);
    const all = new Float64Array(Uint8Array.from(binary, (c) => c.charCodeAt(0)).buffer);
    const split = Array.from({ length: width === 0 ? 0 : all.length / width }, (_, i) =>
      all.slice(i * width, (i + 1) * width),
    );
    return { ...rec, steps: split };
  } catch {
    return null;
  }
}

/** The names `lockstep save` kept recordings under */
function savedNames() {
  return Object.keys(localStorage)
    .filter((key) => key.startsWith(savedPrefix))
    .map((key) => key.slice(savedPrefix.length))
    .sort();
}

/** Ends any recording, respawns them as recorded, asks the same moves on the same steps, and says where it first differs */
async function replay(w: JshCli.WorldState, killed: Promise<void>) {
  const said = stopRecording(); // a recording under way ends first
  const out: unknown[] = said === null ? [] : [said, stallsOf(w)];
  const rec = lastRecording();
  if (rec === null) throw Error("lockstep replay: nothing recorded");
  if (rec.mapKey !== w.mapKey) throw Error(`lockstep replay: recorded on ${rec.mapKey}`);
  if (w.gameTime.step !== 1 / rec.hz) {
    w.gameTime.setStep(1 / rec.hz); // on at the recording's hz, as `record` switches it on
    w.hud?.update();
  }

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
      diff ??= divergenceOf(rec, steps, stateOf(w, rec.npcKeys)); // the first, played on to the end
      if (steps >= rec.steps.length) return finished.resolve();
      const step = steps;
      queueMicrotask(() => ask(step));
    });
    // killed, those moving stop where they are
    await Promise.race([
      finished.promise,
      killed.then(() => rec.npcKeys.forEach((key) => w.n[key]?.isMoving() && w.n[key].rejectAll(Error("killed")))),
    ]);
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

/**
 * Defers each input move, asked outside a tick and not by a behaviour (`auto`).
 * Returns what asks them, through `w.e.move` as it then is
 */
function deferInput(w: JshCli.WorldState) {
  const move = baseMove(w);
  const deferred: (() => void)[] = [];
  const wrapped: Wrapped = (opts) =>
    w.ticking === true || opts.auto === true
      ? move(opts)
      : new Promise<void>((resolve, reject) => void deferred.push(() => void w.e.move(opts).then(resolve, reject)));
  w.e.move = Object.assign(wrapped, { base: move });
  return () => {
    if (w.e.move === wrapped) w.e.move = move;
    for (const ask of deferred.splice(0)) ask();
  };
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
  // as if long stood, as idle npcs mostly are: no behaviour waits out their settling, so idle steps can be trimmed
  for (const { npcKey } of start)
    if (w.n[npcKey] !== undefined) w.n[npcKey].last.idleTime = w.gameTime.now() - stoodSecs;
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
/** The last recording, `undefined` until read back from localStorage */
let recorded: undefined | null | Recording;

type MoveOpts = Parameters<JshCli.WorldState["e"]["move"]>[0];
/** Our wrapper round `w.e.move`, keeping the one it wraps */
type Wrapped = JshCli.WorldState["e"]["move"] & { base?: JshCli.WorldState["e"]["move"] };

type Recording = {
  mapKey: string;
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

/** Steps per second of game time, unless `hz:` says otherwise */
const defaultHz = 64;

/** Kept before the first change */
const leadSecs = 0.25;
/** How long ago a restart has each have stopped, in game seconds: longer than any settling, e.g. sidestep's 3s */
const stoodSecs = 10;
/** Kept after the last change */
const tailSecs = 0.5;

/** The last recording's localStorage key */
const storageKey = "lockstep:last";
/** The name `lockstep remove` knows the last recording by */
const latestName = "latest";
/** A named recording's localStorage key, before its name */
const savedPrefix = "lockstep:saved:";
/** A recording longer than this, as JSON, is kept in memory alone */
const maxSavedChars = 2e6;

/** Where `w.gameTime.random()` starts, each run */
const lockstepSeed = 1;

/** What `killable`'s race gives on a kill */
const killedOut = Symbol("killed");

/** Game seconds for pushes from respawning to play out */
const settleSecs = 0.5;
