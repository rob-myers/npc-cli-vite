import { snapWallRest, wallRestOf } from "@npc-cli/ui__world/actions";
import {
  fieldUnit,
  isLockstepInput,
  latestName,
  lockstepHash,
  lockstepStepOf,
  lockstepStore,
  type LockstepRecording as Recording,
  lockstepStateFields as stateFields,
  unitsOf,
} from "@npc-cli/ui__world/lockstep-store";
import { Task } from "@npc-cli/util";
import { ansi } from "../../shell/const";
import { getUnknownNakeds } from "./core";
import { heading, table } from "./sidestep-lookout";

/**
 * Deterministic runs, for debugging and demos: game time in fixed steps, at most one per frame (`docs/lockstep.md`).
 * `record` keeps the stage, the moves asked for and the player's actions. `replay` sets the stage and asks them again
 * ```sh
 * lockstep
 * lockstep on
 * lockstep on hz:128
 * lockstep rec
 * lockstep rec demo-1
 * lockstep rec demo-1 --db
 * lockstep stop
 * lockstep play
 * lockstep play demo-1
 * lockstep save demo-1
 * lockstep saved
 * lockstep remove demo-1
 * lockstep off
 * ```
 */
export async function* lockstep(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  showToast(ct);
  const opts = api.jsArg(args, { "--db": "db" }) as { hz?: number; db?: boolean };
  const [cmd, name] = getUnknownNakeds(opts);
  const toDb = opts.db === true;
  switch (cmd) {
    case undefined:
      break;
    case "on": {
      const hz = Number(opts.hz ?? defaultHz);
      if (Number.isInteger(Math.log2(hz)) === false) throw Error(`lockstep: hz must be a power of two: ${hz}`);
      w.gameTime.setStep(1 / hz);
      w.hud?.update();
      break;
    }
    case "off":
      yield* await switchOff(w);
      break;
    case "record":
    case "rec":
      if (name === latestName) throw Error(`lockstep ${cmd}: ${latestName} is the last recording`);
      api.setPausable("world", false); // else it waits out a pause
      yield await killable(api, (killed) => record(w, killed, name === undefined ? null : { name, toDb }));
      return;
    case "stop": {
      const said = await stopAny(w);
      yield* said === null ? ["lockstep: not recording, nor playing"] : said;
      return;
    }
    case "replay":
    case "play":
      api.setPausable("world", false);
      yield* await killable(api, (killed) => replay(w, killed, name));
      return;
    case "save": {
      if (name === undefined) throw Error("usage: lockstep save {name} [--db]");
      if (name === latestName) throw Error(`lockstep save: ${latestName} is the last recording`);
      const said = await stopRecording(w);
      if (said !== null) yield* said;
      const rec = await lastRecording();
      if (rec === null) throw Error("lockstep save: nothing recorded");
      yield await saveAs(rec, name, toDb);
      return;
    }
    case "saved": {
      // short lines, for a narrow tty: each one's length, map, size and source
      const { Grey, Reset } = ansi;
      for (const { name, source, info } of await lockstepStore.list()) {
        const brief = `${Grey}${(info.steps / info.hz).toFixed(1)}s ${info.mapKey} ${Math.ceil(info.bytes / 1024)}K${Reset}`;
        yield source === "latest" ? `${name} ${brief}` : `${name} ${brief} ${Grey}(${source})${Reset}`;
      }
      return;
    }
    case "remove": {
      if (name === undefined) throw Error(`usage: lockstep remove {name}, else ${latestName}`);
      if (name === latestName) {
        await stopRecording(w);
        recorded = null; // forgotten in memory too
      }
      if ((await lockstepStore.remove(name)) === false && name !== latestName)
        throw Error(`lockstep remove: none saved as ${name}`);
      yield `lockstep: removed ${name === latestName ? "the last recording" : name}`;
      return;
    }
    default:
      throw Error(
        "usage: lockstep [on [hz:64]|off|rec [{name}] [--db]|stop|play [{name}]|save {name} [--db]|saved|remove {name}]",
      );
  }
  const { step } = w.gameTime;
  yield step === null ? "lockstep off" : `lockstep on, steps of 1/${1 / step}s game time`;
  if (recording !== null) yield `${ansi.Grey}recording ${recording.rec.steps.length} steps${ansi.Reset}`;
  const rec = await lastRecording();
  if (rec !== null) yield `${ansi.Grey}recorded: ${summaryOf(rec)}, on ${rec.mapKey}${ansi.Reset}`;
  if (step !== null) yield stallsOf(w.gameTime.stalls);
}

/**
 * Its hud-toast from its first run on, green whilst on: stop whilst playing or recording, else play, then close.
 * Play replays from the start the one last played, else the latest. They print to that tty, its process since ended
 */
function showToast({ api, w }: JshCli.RunArg) {
  const say = (lines: unknown[]) => lines.forEach((line) => api.writeInfo(`${line}`));
  const run = (act: () => Promise<unknown[]>) =>
    void act()
      .then(say)
      .catch((e) => api.writeInfo(e instanceof Error ? e.message : `${e}`));
  const play = () => run(() => replay(w, new Promise(() => {}), lastPlayed));
  const stop = () => run(async () => (await stopAny(w)) ?? []);
  const close = () => {
    run(() => switchOff(w));
    w.hud?.removeToast(lockstepKey);
  };
  w.hud?.addToast(lockstepKey, () => ({
    label: lockstepKey,
    title: "see `lockstep`",
    on: w.gameTime.step !== null,
    buttons: [
      playing !== null || recording !== null
        ? { icon: "stop", title: "`lockstep stop`", active: true, run: stop }
        : { icon: "replay", title: `\`lockstep play${lastPlayed === undefined ? "" : ` ${lastPlayed}`}\``, run: play },
      { icon: "close", title: "`lockstep off`, and close", run: close },
    ],
  }));
}

/** For other jsh, e.g. `debug_walks`: an object, so no command */
export const lockstepApi = {
  record: (w: JshCli.WorldState, killed: Promise<void>) => record(w, killed, null),
  /** Ends the recording and keeps it as `name`, saying what it kept */
  async saveAs(name: string) {
    if (recording !== null) await stopRecording(recording.w);
    const rec = await lastRecording();
    if (rec === null) throw Error("lockstep: nothing recorded");
    return saveAs(rec, name, false);
  },
};

/**
 * Switches lockstep on if off, keeps the stage, respawns everyone in place, settled,
 * then keeps each step's state, the moves asked for and the player's actions. `as` saves it by name too, once stopped
 */
async function record(w: JshCli.WorldState, killed: Promise<void>, as: Recording_["as"]) {
  if (playing !== null) throw Error("lockstep record: playing, so `lockstep stop` first");
  const busy = w.disabled === true ? unsettled(w) : [];
  if (busy.length > 0) throw Error(`lockstep record: unpause first, not settled: ${busy.join(", ")}`);
  if (w.gameTime.step === null) {
    w.gameTime.setStep(1 / defaultHz);
    w.hud?.update();
  }
  const step = w.gameTime.step ?? 1 / defaultHz;
  await stopRecording(w);
  unhook(w);
  const doors = Object.fromEntries(
    Object.values(w.door.byKey).map((d) => [d.gdKey, w.door.openRatioArray[d.instanceId]]),
  );
  const stage = w.e.mapState();
  /** Asks what was asked whilst they are put at their start, which would undo it */
  const askDeferred = deferInput(w);
  try {
    // made afresh from the stage, as a replay makes them: else what they were doing lingers, e.g. a head turn
    await Promise.race([w.e.applyMapState(structuredClone(stage)), killed]);
    const start = Object.values(w.n)
      .filter((n) => n.agent !== null)
      .map((n) => ({ npcKey: n.key, x: n.position.x, y: n.position.z, angle: n.rotation.y, wallRest: wallRestOf(n) }));
    // paused, no game time passes for pushes to play out, so it records at once
    if ((await restart(w, { start, doors }, killed, w.disabled === false)) === false) return null; // killed
    if (w.gameTime.step === null) throw Error("lockstep record: switched off whilst starting");

    const rec: Recording = {
      mapKey: w.mapKey,
      hz: 1 / step,
      ...{ start, doors, stage, playerKey: w.player.exists() ? w.player.key : null },
      infiniteAmmo: w.debug.hudDebugShown.includes("ammo"),
      strafe: w.player.strafe,
      shotDebug: {
        shown: w.debug.hudDebugShown.includes("phaser"),
        ...{ forceShot: w.debug.forceShot, shotAuto: w.debug.shotAuto },
      },
      ...{ npcKeys: start.map((s) => s.npcKey), moves: [], acts: [], samples: [], stalls: null, steps: [] },
    };
    const cast = castOf(rec);
    w.gameTime.resetStalls();
    recorded = rec;
    /** Whilst paused, recorded moves set off on unpausing, as a replay asks them: a redraw would start them early */
    let unpaused: null | PromiseWithResolvers<void> = null;
    const release = () => {
      unpaused?.resolve();
      unpaused = null;
    };
    const pauses = w.events.subscribe({ next: (e) => e.key === "enabled" && release() });
    onPlayerChange(w, rec, () => void stopRecording(w));
    gateInput(
      w,
      (opts) => {
        if (cast.has(opts.npcKey) === false) return true;
        const move = { step: rec.steps.length, opts: copyOf(opts) };
        rec.moves.push(w.disabled === true ? { ...move, late: true } : move);
        return w.disabled === true ? (unpaused ??= Promise.withResolvers<void>()).promise : true;
      },
      (opts) => {
        if (cast.has(opts.npcKey)) rec.moves.push({ step: rec.steps.length, opts: copyOf(opts) });
      },
    );
    let lastSample = "";
    // input acts on a recorded npc, or on the World by no one: none a tick or a behaviour asks (`auto`)
    w.e.actHook = (npcKey, action) => {
      if (isInput(w, action) && (npcKey === null || cast.has(npcKey)))
        rec.acts.push({ step: rec.steps.length, npcKey, action: structuredClone(action) });
      return true;
    };
    w.player.inputHook = (live) => {
      const json = JSON.stringify(live);
      if (json !== lastSample) rec.samples.push({ step: rec.steps.length, sample: structuredClone(live) });
      lastSample = json;
      return live;
    };
    w.e.addKeyedTick(lockstepKey, () => {
      if (w.ticking === false) return; // a redraw whilst paused is no step
      rec.steps.push(lockstepStepOf(stateOf(w, rec.npcKeys)));
    });
    recording = {
      rec,
      as,
      w,
      stop() {
        unhook(w);
        pauses.unsubscribe();
        release();
      },
    };
    w.hud?.update();
  } finally {
    askDeferred(); // after `gateInput`, so recorded at step 0, where a replay asks them
  }
  const named = as === null ? "" : `, to save as ${as.name}`;
  return `lockstep recording ${recorded?.npcKeys.length ?? 0} npcs${named}, until lockstep stop or play`;
}

/** Whose moves and actions are recorded: those compared, and the rest of its stage, e.g. seated */
const castOf = ({ npcKeys, stage }: Recording) =>
  new Set([...npcKeys, ...(stage?.npcs?.npcs ?? []).map(({ key }) => key)]);

/** What is mid-way, so a recording begun whilst paused would not replay the same */
function unsettled(w: JshCli.WorldState) {
  const out: string[] = [];
  for (const npc of Object.values(w.n)) {
    const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
    const touched = w.npc.near
      .beside(npc.key, 2 * npc.agentRadius)
      .find((x) => npc.distanceTo(x.npc.point) < npc.agentRadius + x.npc.agentRadius);
    if (npc.isMoving() || Math.hypot(vx, vz) > stillSpeed) out.push(`${npc.key} moving`);
    else if (npc.isLooking()) out.push(`${npc.key} turning`);
    else if (npc.isFading()) out.push(`${npc.key} fading`);
    else if (touched !== undefined) out.push(`${npc.key} touching ${touched.npc.key}`);
  }
  if (w.door.animTargets.size > 0) out.push("a door moving");
  return out;
}

/** `end`s a run once someone else is the player, as it assumes one throughout. Till `unhook` */
function onPlayerChange(w: JshCli.WorldState, { playerKey }: Recording, end: () => void) {
  w.e.addKeyedListener(lockstepKey, (e) => {
    if (e.key !== "set-player" || e.playerKey === playerKey) return;
    w.hud?.say("lockstep ended: player changed", "#f87171");
    end();
  });
}

/** Ends a replay, else a recording, saying so, else `null` */
async function stopAny(w: JshCli.WorldState) {
  if (playing === null) return stopRecording(w);
  playing.stop();
  return ["lockstep: stopped playing"];
}

/** Ends a recording, trims and saves it, saying what it kept, else `null` */
async function stopRecording(w: JshCli.WorldState) {
  if (recording === null) return null;
  const { rec, as } = recording;
  recording.stop();
  [recording, lastPlayed] = [null, undefined]; // play gives this one next
  w.hud?.update();
  rec.stalls = { ...w.gameTime.stalls };
  const [lead, tail] = trim(rec);
  const cut = lead + tail === 0 ? "" : `, trimmed ${(lead / rec.hz).toFixed(1)}s + ${(tail / rec.hz).toFixed(1)}s idle`;
  const out = [`lockstep recorded ${summaryOf(rec)}${cut}, ${await saveLatest(rec)}`, stallsOf(rec.stalls)];
  if (as !== null) out.push(await saveAs(rec, as.name, as.toDb));
  return out;
}

/**
 * Drops idle steps: those before `leadSecs` ahead of the first change, and after `tailSecs` past the last.
 * Returns how many went from each end
 */
function trim(rec: Recording) {
  const { steps, moves, acts, hz } = rec;
  const same = (a: Recording["steps"][number], b: Recording["steps"][number]) =>
    a.hash === b.hash && a.values.every((x, i) => Object.is(x, b.values[i]));
  const asked = [...moves, ...acts].map((x) => x.step);
  let first = Math.min(...asked, steps.length);
  for (let i = 1; i < first; i++) if (same(steps[i], steps[0]) === false) first = i;
  if (first === steps.length) return [0, 0]; // nothing changed, so all of it is kept
  let last = Math.max(0, ...asked);
  for (let i = steps.length - 1; i > last; i--) if (same(steps[i], steps[i - 1]) === false) last = i;
  const lead = Math.max(0, first - Math.round(leadSecs * hz));
  const kept = Math.min(steps.length, last + 1 + Math.round(tailSecs * hz));
  rec.steps = steps.slice(lead, kept);
  for (const x of [...moves, ...acts]) x.step -= lead;
  // the input in force as it starts, then any after
  const before = rec.samples.filter((x) => x.step <= lead).pop();
  rec.samples = [...(before ? [before] : []), ...rec.samples.filter((x) => x.step > lead)];
  for (const x of rec.samples) x.step = Math.max(0, x.step - lead);
  return [lead, steps.length - kept];
}

/** Keeps `rec` as the latest, saying so */
async function saveLatest(rec: Recording) {
  try {
    return `saved, ${kb((await lockstepStore.save(rec)).bytes)}`;
  } catch (e) {
    return `${ansi.Yellow}not saved: ${e instanceof Error ? e.message : e}${ansi.Reset}`;
  }
}

/** Keeps `rec` as `name`, saying where */
async function saveAs(rec: Recording, name: string, toDb: boolean) {
  const { bytes, where } = await lockstepStore.save(rec, name, toDb);
  return `lockstep ${name}: ${summaryOf(rec)}, saved to ${where}, ${kb(bytes)}`;
}

/** The last recording, from IndexedDB once a reload has lost it, else `null` */
async function lastRecording() {
  if (recorded !== undefined) return recorded;
  return (recorded = (await lockstepStore.load())?.rec ?? null);
}

/**
 * Ends any recording, sets the stage, respawns them as recorded, asks the same moves and actions on the same steps,
 * and says where it first differs. `name` is a saved one, else the latest
 */
async function replay(w: JshCli.WorldState, killed: Promise<void>, name?: string) {
  playing?.stop(); // e.g. from another tty: it would never finish
  const stopped = Promise.withResolvers<void>();
  const ours = { stop: stopped.resolve };
  const ended = Promise.race([killed, stopped.promise]);
  const release = () => {
    if (playing === ours) playing = null;
    w.hud?.update();
  };
  playing = ours;
  w.hud?.update();
  void ended.then(release); // killed mid-stage whilst paused, it never reaches the finally
  try {
    return await playTill(w, ended, name);
  } finally {
    release();
  }
}

/** As `replay`, until `ended`: killed, or stopped */
async function playTill(w: JshCli.WorldState, ended: Promise<void>, name?: string) {
  const out: unknown[] = (await stopRecording(w)) ?? []; // a recording under way ends first
  const rec = name === undefined ? await lastRecording() : ((await lockstepStore.load(name))?.rec ?? null);
  if (rec === null) throw Error(name === undefined ? "lockstep play: nothing recorded" : `lockstep play: no ${name}`);
  lastPlayed = name;

  /** Ended whilst setting up, e.g. its hud-toast closed: then no stage is set, nor lockstep switched on */
  let over = false;
  void ended.then(() => (over = true));
  const lift = await veilWhilst(w, name ?? latestName);
  let staged = false;
  const abandon = () => {
    unhook(w);
    void lift(); // the World shown again
  };
  void ended.then(abandon); // a kill mid-stage leaves its wait hanging, e.g. paused, so never reaching a finally
  dropInput(w); // else a move key pressed now has the player set off, their pose carried into the run
  try {
    staged = over === false && (await stageOf(w, rec, ended));
  } finally {
    if (staged === false) abandon(); // ended or failed
  }
  if (staged === false || over) return out;
  if (w.gameTime.step !== 1 / rec.hz) {
    w.gameTime.setStep(1 / rec.hz); // on at the recording's hz, as `record` switches it on
    w.hud?.update();
  }

  const s = {
    steps: 0,
    /** The first step whose hash differs */
    diffAt: null as null | number,
    /** The first difference large enough to show, then or after */
    diff: null as null | Divergence,
    /** Live input: dropped for the recorded, else let through */
    dropped: { moves: 0, acts: 0 },
    others: 0,
    sample: null as null | JshCli.PlayerSample,
  };
  const { playerKey } = rec;
  const cast = castOf(rec);
  const finished = Promise.withResolvers<void>();
  const moveNow = gateInput(w, (opts) => {
    if (cast.has(opts.npcKey) === false) {
      s.others++;
      return true;
    }
    s.dropped.moves++;
    if (opts.npcKey === playerKey) w.hud?.flashToast(lockstepKey);
    return false;
  });
  w.e.actHook = (npcKey, action) => {
    if (isInput(w, action) === false) return true;
    if (npcKey !== null && cast.has(npcKey) === false) {
      s.others++;
      return true;
    }
    s.dropped.acts++;
    if (npcKey === playerKey) w.hud?.flashToast(lockstepKey);
    return false;
  };
  w.player.inputHook = () => s.sample ?? restSample;
  /** What was asked after each step */
  const due = { samples: byStep(rec.samples), moves: byStep(rec.moves), acts: byStep(rec.acts) };
  /** Asks what was asked after `step` steps, outside the tick as it was */
  const ask = (step: number) => {
    for (const sample of due.samples.get(step) ?? []) s.sample = sample.sample;
    const moves = (due.moves.get(step) ?? []).filter(({ opts }) => isLockstepInput(opts));
    const move = ({ opts }: (typeof moves)[number]) => void moveNow(copyOf(opts)).catch(() => {});
    moves.filter((m) => m.late !== true).forEach(move);
    for (const { npcKey, action } of due.acts.get(step) ?? []) w.e.applyAct(npcKey, structuredClone(action));
    moves.filter((m) => m.late === true).forEach(move);
  };
  onPlayerChange(w, rec, finished.resolve);
  try {
    const restarted = await restart(w, rec, ended);
    void lift(); // not awaited: the replay's first step is due now
    if (restarted === false) return out; // ended
    w.gameTime.resetStalls();
    ask(0);
    w.e.addKeyedTick(lockstepKey, () => {
      if (w.gameTime.step === null) return finished.resolve(); // switched off, e.g. by its hud-toast
      if (w.ticking === false) return; // a redraw whilst paused is no step
      s.steps++;
      // the first, played on to the end
      const now = stateOf(w, rec.npcKeys);
      if (s.diffAt === null && lockstepHash(now) !== rec.steps[s.steps - 1].hash) s.diffAt = s.steps;
      if (s.diffAt !== null) s.diff ??= divergenceOf(rec, s.steps, now);
      const step = s.steps;
      queueMicrotask(() => ask(step)); // the last step's too: asked as it stopped, e.g. a door shut
      if (s.steps >= rec.steps.length) return finished.resolve();
    });
    // ended, those moving stop where they are
    await Promise.race([
      finished.promise,
      ended.then(() => rec.npcKeys.forEach((key) => w.n[key]?.isMoving() && w.n[key].rejectAll(Error("ended")))),
    ]);
  } finally {
    void lift(); // lifted already, unless the restart threw
    unhook(w);
  }
  if (w.gameTime.step === null) return [...out, "lockstep play: lockstep was switched off"];

  out.push(stallsOf(w.gameTime.stalls));
  const { moves, acts } = s.dropped;
  if (moves + acts > 0) out.push(`${ansi.Yellow}dropped live input: ${moves} moves, ${acts} actions${ansi.Reset}`);
  if (s.others > 0) out.push(`${ansi.Yellow}${s.others} live moves for npcs not recorded${ansi.Reset}`);
  const when = (step: number) => `step ${step} (${(step / rec.hz).toFixed(2)}s)`;
  if (s.steps < rec.steps.length) out.push(`${ansi.Yellow}ended at ${when(s.steps)}${ansi.Reset}`);
  const played = (x: { step: number }) => x.step <= s.steps;
  const asked = `${inputMoves(rec.moves.filter(played))} moves, ${rec.acts.filter(played).length} actions`;
  const { diffAt } = s;
  if (diffAt === null)
    return [...out, `lockstep play ${ansi.GreenBright}identical${ansi.Reset} over ${s.steps} steps, ${asked}`];
  const differs = `lockstep play ${ansi.Red}differs${ansi.Reset} at ${when(diffAt)}`;
  if (s.diff === null) return [...out, `${differs}, never by more than ${fieldUnit}`];
  const { step, npcKey, was, now } = s.diff;
  out.push(step === diffAt ? `${differs}: ${npcKey}` : `${differs}, by over ${fieldUnit} at ${when(step)}: ${npcKey}`);
  out.push(heading(npcKey));
  const rows = [
    ["recorded", ...Array.from(was, fixed)],
    ["replayed", ...Array.from(now, fixed)],
  ];
  const differing = stateFields.filter((_, i) => unitsOf(was[i]) !== unitsOf(now[i]));
  return [...out, ...table(["", ...stateFields], rows), `${ansi.Grey}differ: ${differing.join(", ")}${ansi.Reset}`];
}

/**
 * Takes the World to `rec`'s map and puts its stage there, if it has one, returning `false` if killed.
 * What it replaces is lost, unless saved by jsh `level save`
 */
async function stageOf(w: JshCli.WorldState, rec: Recording, killed: Promise<void>) {
  if (rec.mapKey !== w.mapKey) {
    if (w.assets.map[rec.mapKey] === undefined) throw Error(`lockstep play: no map ${rec.mapKey}`);
    const task = new Task();
    void killed.then(() => task.cancel());
    await task.run(async () => {
      await task.wait(w.changeMap(rec.mapKey));
      // its arrival played out: else the stage would remove npcs from under it
      await task.until(() => w.e.bootstrappedMapKey === rec.mapKey);
    });
    if (task.isCancelled === true) return false;
    void w.view.veilCanvas(true, 0); // kept up as the arrival lifts it, till the stage is set
  }
  // a World setting the stage lacks, so firing spends as it did
  if (rec.infiniteAmmo !== undefined && rec.infiniteAmmo !== w.debug.hudDebugShown.includes("ammo"))
    w.guns.setInfiniteAmmo(rec.infiniteAmmo);
  if (rec.shotDebug !== undefined) {
    const { shown, ...shot } = rec.shotDebug;
    w.debug.toggleHudDebug("phaser", shown);
    w.debug.setShot(shot); // after, as hiding it resets its outcome
  }
  if (rec.stage !== null) await w.e.applyMapState(structuredClone(rec.stage));
  // once the player is staged, as only one stood may strafe
  if (rec.strafe !== undefined && rec.strafe !== w.player.strafe) w.player.flipStrafe(rec.strafe);
  return true;
}

/**
 * Fades the World out whilst a replay sets its stage, a hud-toast saying so, as its npcs jump to their start.
 * Returns what fades it back in, the camera snapped onto the player first
 */
async function veilWhilst(w: JshCli.WorldState, name: string) {
  w.hud?.addToast(stagingKey, () => ({
    label: w.disabled ? `staging ${name}: unpause` : `staging ${name}`,
    title: "lockstep: setting the recording's stage, which waits whilst the World is paused",
    buttons: [],
    on: true,
  }));
  await w.view.veilCanvas(true, stageVeilMs);
  let lifted = false;
  return async () => {
    if (lifted) return;
    lifted = true;
    w.hud?.removeToast(stagingKey);
    await w.player.panTo({ animate: false }).catch(() => {});
    await w.view.veilCanvas(false, stageVeilMs);
  };
}

/** Ends any recording, and game time runs as it would */
async function switchOff(w: JshCli.WorldState) {
  const said = (await stopRecording(w)) ?? [];
  unhook(w);
  w.gameTime.setStep(null);
  playing?.stop(); // after, so it says it was switched off
  w.hud?.update();
  return said;
}

/** Undoes our tick, listener, wrapper round `w.e.move` and hooks, even those a hot reload lost track of */
function unhook(w: JshCli.WorldState) {
  w.e.keyedTick.delete(lockstepKey);
  w.e.keyedListener.delete(lockstepKey);
  w.e.move = baseMove(w);
  [w.e.actHook, w.player.inputHook, w.player.driven] = [null, null, false];
}

/** An action or move that is input: asked outside a tick, not by a behaviour (`auto`), nor by the World (`src`) */
const isInput = (w: JshCli.WorldState, asked: { auto?: boolean; src?: JshCli.MoveOpts["src"] }) =>
  w.ticking === false && asked.auto !== true && isLockstepInput(asked);

/** Drops each input move and action (`isInput`), and the player's keys, till replaced or `unhook` */
function dropInput(w: JshCli.WorldState) {
  gateInput(w, () => false);
  w.e.actHook = (_, action) => isInput(w, action) === false;
  w.player.inputHook = () => restSample;
  w.player.driven = true;
}

/**
 * Defers each input move and action (`isInput`).
 * Returns what asks them, through `w.e.move` and `w.e.act` as they then are
 */
function deferInput(w: JshCli.WorldState) {
  const move = baseMove(w);
  const deferred: (() => void)[] = [];
  const wrapped: Wrapped = (opts) =>
    isInput(w, opts) === false
      ? move(opts)
      : new Promise<void>((resolve, reject) => void deferred.push(() => void w.e.move(opts).then(resolve, reject)));
  w.e.move = Object.assign(wrapped, { base: move });
  const actHook: JshCli.WorldState["e"]["actHook"] = (npcKey, action) => {
    if (isInput(w, action) === false) return true;
    deferred.push(() => void w.e.act(npcKey, action));
    return false;
  };
  w.e.actHook = actHook;
  return () => {
    if (w.e.move === wrapped) w.e.move = move;
    if (w.e.actHook === actHook) w.e.actHook = null;
    for (const ask of deferred.splice(0)) ask();
  };
}

/** `w.e.move` as the World made it, beneath any wrapper of ours */
const baseMove = (w: JshCli.WorldState): JshCli.WorldState["e"]["move"] => (w.e.move as Wrapped).base ?? w.e.move;

/**
 * Wraps `w.e.move` to pass each input move (`isInput`) to `allow`, the outermost only.
 * One it refuses resolves at once, unmoved. One given a promise sets off once that resolves.
 * `onOwn` hears of each the World asks itself (`src`), even within another. Returns the unwrapped move, for our own
 */
function gateInput(
  w: JshCli.WorldState,
  allow: (opts: JshCli.MoveOpts) => boolean | Promise<void>,
  onOwn?: (opts: JshCli.MoveOpts) => void,
) {
  const move = baseMove(w);
  let depth = 0;
  const run: Wrapped = (opts) => {
    depth++;
    try {
      return move(opts);
    } finally {
      depth--;
    }
  };
  const wrapped: Wrapped = (opts) => {
    if (isLockstepInput(opts) === false) onOwn?.(opts);
    const allowed = depth > 0 || isInput(w, opts) === false || allow(opts);
    if (allowed === false) return Promise.resolve();
    return allowed === true ? run(opts) : allowed.then(() => run(opts));
  };
  w.e.move = Object.assign(wrapped, { base: move });
  return move;
}

/**
 * Puts everyone at their start, settled, and starts random numbers afresh: `false` if killed meanwhile.
 * Respawned one by one, they may push each other, so if `settle` that plays out, then they are respawned again in place
 */
async function restart(
  w: JshCli.WorldState,
  { start, doors }: Pick<Recording, "start" | "doors">,
  killed: Promise<void>,
  settle = true,
) {
  let stopped = false;
  void killed.then(() => (stopped = true));
  for (const settling of settle ? [true, false] : [false]) {
    for (const { npcKey } of start) w.n[npcKey]?.rejectAll(new Error("lockstep"));
    for (const { npcKey, x, y, angle } of start) {
      await Promise.race([w.npc.spawn({ npcKey, at: { x, y }, angle }), killed]);
      if (stopped) return false;
    }
    // staged whilst paused, each respawn ticked them all a little, off the steps
    for (const { key, agent, anim } of Object.values(w.n))
      if (anim.dead === false && (agent !== null || w.npc.npcToDoable[key] != null)) anim.rewind();
    // their respawn let go of the wall
    for (const { npcKey, wallRest } of start)
      if (wallRest !== undefined && w.n[npcKey] !== undefined) snapWallRest(w.n[npcKey], wallRest);
    w.door.setRatios(doors);
    if (settling) await Promise.race([w.e.wait(settleSecs), killed]);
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

/** The first npc at `step` whose fields differ from the recording's once rounded, else `null` */
function divergenceOf(rec: Recording, step: number, now: Float64Array): null | Divergence {
  const { values } = rec.steps[step - 1];
  const width = stateFields.length;
  const at = values.findIndex((x, k) => unitsOf(x) !== unitsOf(now[k]));
  if (at === -1) return null;
  const i = Math.floor(at / width);
  const [from, to] = [i * width, (i + 1) * width];
  return { step, npcKey: rec.npcKeys[i], was: values.slice(from, to), now: now.slice(from, to) };
}

/** `xs` by the step they were asked after, so a replay's tick looks up its own alone */
function byStep<T extends { step: number }>(xs: T[]) {
  const out = new Map<number, T[]>();
  for (const x of xs) {
    const at = out.get(x.step);
    if (at === undefined) out.set(x.step, [x]);
    else at.push(x);
  }
  return out;
}

/** A copy whose `to` keeps its class, e.g. a `Vector3`, as a later change to it must not change the recording */
function copyOf(opts: JshCli.MoveOpts): JshCli.MoveOpts {
  const { to } = opts;
  if (Array.isArray(to)) return { ...opts, to: structuredClone(to) };
  return { ...opts, to: typeof to === "object" ? Object.assign(Object.create(Object.getPrototypeOf(to)), to) : to };
}

/** How long game time waited on worker requests */
function stallsOf(stalls: null | NonNullable<Recording["stalls"]>) {
  if (stalls === null) return `${ansi.Grey}stalls: none recorded${ansi.Reset}`;
  const { requests, frames, ms, most } = stalls;
  const detail = `${frames} frames, ${ms.toFixed(0)}ms real, longest ${most.toFixed(0)}ms`;
  return `${ansi.Grey}stalls: ${requests} worker requests held game time for ${detail}${ansi.Reset}`;
}

function summaryOf(rec: {
  hz: number;
  steps: number | unknown[];
  moves: number | Recording["moves"];
  acts: number | unknown[];
}) {
  const count = (x: number | unknown[]) => (typeof x === "number" ? x : x.length);
  const steps = count(rec.steps);
  const moves = typeof rec.moves === "number" ? rec.moves : inputMoves(rec.moves);
  return `${steps} steps (${(steps / rec.hz).toFixed(1)}s), ${moves} moves, ${count(rec.acts)} actions`;
}
/** How many of `moves` a replay asks */
const inputMoves = (moves: Recording["moves"]) => moves.filter(({ opts }) => isLockstepInput(opts)).length;
const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;
/** To `fieldUnit`, never `-0` */
const fixed = (x: number) => (Number.isNaN(x) ? "-" : ((unitsOf(x) ?? 0) * fieldUnit).toFixed(4));

/** The recording running, else `null` */
let recording: null | Recording_ = null;
/** What stops the replay playing, its stage being set included, else `null` */
let playing: null | { stop(): void } = null;
/** The name last played, `undefined` for the latest */
let lastPlayed: undefined | string;
/** The last recording, `undefined` until read back from IndexedDB */
let recorded: undefined | null | Recording;

/** A recording under way: what ends it, and the name it is to be saved as */
type Recording_ = {
  rec: Recording;
  as: null | { name: string; toDb: boolean };
  w: JshCli.WorldState;
  stop(): void;
};

/** Our wrapper round `w.e.move`, keeping the one it wraps */
type Wrapped = JshCli.WorldState["e"]["move"] & { base?: JshCli.WorldState["e"]["move"] };

/** `was` as kept, rounded; `now` exact */
type Divergence = { step: number; npcKey: string; was: Float32Array; now: Float64Array };

const lockstepKey = "lockstep";
/** The hud-toast of its stage being set */
const stagingKey = "lockstep-staging";
/** Real ms the World fades out and in over, whilst a replay sets its stage */
const stageVeilMs = 400;

/** Steps per second of game time, unless `hz:` says otherwise */
const defaultHz = 64;

/** Kept before the first change */
const leadSecs = 0.25;
/** How long ago a restart has each have stopped, in game seconds: longer than any settling, e.g. sidestep's 3s */
const stoodSecs = 10;
/** Slower than this, in m/s, an npc is still */
const stillSpeed = 0.05;
/** The player's input with nothing pressed */
const restSample: JshCli.PlayerSample = { keys: "", moving: false, pointer: null };
/** Kept after the last change */
const tailSecs = 0.5;

/** Where `w.gameTime.random()` starts, each run */
const lockstepSeed = 1;

/** What `killable`'s race gives on a kill */
const killedOut = Symbol("killed");

/** Game seconds for pushes from respawning to play out */
const settleSecs = 0.5;
