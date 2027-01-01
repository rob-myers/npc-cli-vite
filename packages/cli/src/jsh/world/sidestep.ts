/// <reference path="./worker/jsh-worker.d.ts" />

import { type ThemeName, themeApi } from "@npc-cli/theme";
import { lowerHead } from "@npc-cli/ui__world/actions";
import { strafeSpeed } from "@npc-cli/ui__world/const.npc";
import { listOf, warn } from "@npc-cli/util/legacy/generic";
import { createElement } from "react";
import { ansi } from "../../shell/const";
import { sharedFolder } from "../../shell/session";
import { npcQuery, requestDetached } from "./plan.main";
import { powerOption } from "./power";
import { sidestepRules } from "./pred";
import { addProtocol, removeProtocol } from "./protocols";
import { bendVia, bodyOf, cornerPast, crawls, leanOut, radiusOf } from "./redirect";
import { lengthOf, offPath } from "./route";
import { keepKnown, settingError } from "./settings";
import {
  type SidestepBack,
  type SidestepBend,
  type SidestepBrush,
  SidestepDebug,
  type SidestepDebugState,
  type SidestepElse,
  type SidestepRule,
  type SidestepRules,
} from "./sidestep-debug";
import { heading, headingOf, pathOf, pathOnTo, SidestepLookout, table } from "./sidestep-lookout";

/**
 * Npcs make way for a walker coming at them or held up by them
 * - idempotent since it attaches a keyed listener
 * - bare, it also prints its settings, which `on` leaves out
 * - chooses sidestep kind via its SkipNet pane
 * - `kind:` and `back:` set that item's picks, and a number tunes the kind, e.g. `reach:2`.
 * - `--debug` logs each choice and why to the tty, and moreover draws in-world lines, until killed.
 * - `--debug:rob,kate` restricts it to those npcs
 * - `for:rob,kate` sets their own rule on this map, `reset` drops it, and alone it prints theirs
 * - `--report` is `--debug`, then as it ends says whom the lookout tested and what it cost meanwhile — see `docs/sidestep.md`
 *
 * ```sh
 * sidestep
 * sidestep on
 * sidestep --debug
 * sidestep --debug:rob,kate
 * sidestep for:rob,kate kind:wall back:home
 * sidestep for:rob
 * sidestep for:rob reset
 * sidestep kind:turn back:home
 * sidestep kind:wall reach:2
 * sidestep kind:aside else:back
 * sidestep chain:false
 * sidestep leave:false
 * sidestep --report
 * sidestep off
 * ```
 */
export async function* sidestep(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  powerOption(ct, "sidestep", "enable sidestepping", sidestep, () => w.e.keyedTick.has("sidestep")); // the tick outlives a hot reload
  if (args[0] === "off") return off(w);
  if (args[0] === "config" || args[0] === "cfg") return yield* settings(w);
  const quiet = args[0] === "on";
  const {
    debug,
    report,
    for: npcKeys,
    reset,
    ...picks
  } = api.jsArg(quiet ? args.slice(1) : args, { "--debug": "debug", "--report": "report" }) as Record<string, unknown>;
  if (npcKeys !== undefined) return yield* forNpcs(w, listOf(npcKeys), picks, reset === true);
  if (reset !== undefined) throw Error("reset needs for:, e.g. sidestep for:rob reset");
  const choices = setChoices(picks);
  // afresh, so it runs this code: a running one's state is kept, so nothing it is doing is dropped
  watchWalkers(w, watcherOf(w)?.s, choices);
  w.hud?.update();
  // a report is a debug run's, told as it ends
  if (debug !== undefined || report !== undefined)
    yield* watchChoices(ct, debug === undefined || debug === true ? [] : listOf(debug), report === true);
}

/** Stops it, and any `--debug` */
function off(w: JshCli.WorldState) {
  w.e.keyedListener.delete("sidestep");
  w.e.keyedTick.delete("sidestep");
  removeProtocol(w, "sidestep");
  w.npc.fold = true;
  endDebug?.();
  w.hud?.update();
}

/** `for:` npcs' own rules: `reset` drops them, then picks set them. With neither, each one's choices */
function* forNpcs(
  w: JshCli.WorldState,
  npcKeys: string[],
  picks: Record<string, unknown>,
  reset: boolean,
): Generator<unknown> {
  if (npcKeys.length === 0) throw Error("for: takes npcKeys, e.g. for:rob,kate");
  const watcher = watcherOf(w);
  const rules = sidestepRules.get();
  const defaults = watcher?.s.choices ?? debugChoices();
  const setting = Object.keys(picks).length > 0;
  if (reset === false && setting === false) {
    for (const npcKey of npcKeys) {
      const { open: _, ...shown } = choicesOf(defaults, rules.get(npcKey));
      yield { npcKey, ...shown };
    }
    return;
  }
  for (const npcKey of npcKeys) {
    if (reset === true) rules.delete(npcKey);
    if (setting === false) continue;
    const rule = rules.get(npcKey) ?? {};
    mergeRule(rule, ruleOf(picks, rule.kind ?? defaults.kind));
    rules.set(npcKey, rule);
  }
  if (watcher !== null) notifyRules(watcher.s);
}

/** Redraws the pane's per-npc list */
function notifyRules(s: Sidestep) {
  for (const onChange of s.rulesChanged) onChange();
}

/** The defaults at `/shared/sidestep`, then any rules on this map as one object by npcKey */
function* settings(w: JshCli.WorldState): Generator<unknown> {
  yield watcherOf(w)?.s.choices ?? debugChoices();
  const rules = sidestepRules.get();
  if (rules.size > 0) yield Object.fromEntries(rules);
}

/** Why they cannot make way now, else `null`: stepping already, else `whyNot` */
function notFree(w: JshCli.WorldState, npc: JshCli.Npc, s: Sidestep, skipSettle = false) {
  return s.stepping.has(npc.key) ? "stepping" : whyNot(w, npc, s, skipSettle);
}

/** For other jsh, e.g. `separate`: an object, so no command */
export const sidestepApi = {
  /** Whether `npcKey` is stepping aside, from planning it on */
  isStepping: (w: JshCli.WorldState, npcKey: string) => watcherOf(w)?.s.stepping.has(npcKey) === true,
  /**
   * `npcKey` makes way for `walkerKey` now, as the lookout would: `null`, else why not, e.g. sidestep is off.
   * With `ownSide`, the step keeps to their side of their room's doors. With `only`, it is that kind, e.g. `turn`
   */
  makeWayNow(
    w: JshCli.WorldState,
    npcKey: string,
    walkerKey: string,
    cause: string,
    ownSide = false,
    only?: ReturnType<typeof choicesFor>["kind"],
  ): null | string {
    const [npc, walker] = [w.n[npcKey], w.n[walkerKey]];
    const watcher = watcherOf(w);
    if (watcher === null) return "sidestep is off";
    if (npc === undefined || walker === undefined) return "gone";
    const { look, s } = watcher;
    const why = notFree(w, npc, s);
    if (why !== null) return why;
    const by = look.asked.get(npcKey)?.walker;
    if (by !== undefined && w.n[by]?.via != null) return `${by} bends past`; // else they step into the bend
    look.noteAsked(npcKey, walkerKey, w.gameTime.now());
    makeWay(w, npc, walker, s, { cause, ownSide, only });
    return null;
  },
};

/** The running watcher's lookout and state */
type Watcher = { look: SidestepLookout; s: Sidestep };

/** The running watcher, else `null`: kept on its tick, which outlives a hot reload as this module's own state would not */
function watcherOf(w: JshCli.WorldState) {
  return (w.e.keyedTick.get("sidestep") as undefined | { watcher?: Watcher })?.watcher ?? null;
}

/** Ends the running `sidestep --debug`, which a new one replaces */
let endDebug: null | (() => void) = null;

/**
 * Keyed on the World: each tick, whom the lookout finds in a walker's way, and who steps back once a walker has gone.
 * `kept` is a running one's state, carried on by this code
 */
function watchWalkers(w: JshCli.WorldState, kept: undefined | Sidestep, choices: Sidestep["choices"]) {
  w.npc.fold = false; // it makes way itself: folding round whom they touch, walkers circle them
  const s: Sidestep = kept ?? {
    fell: new Map(),
    home: new Map(),
    ownIdle: new Map(),
    choices,
    skipped: new Map(),
    stepping: new Map(),
    brushing: new Set(),
    perf: newPerf(),
    rulesChanged: new Set(),
    autoExit: autoExitsOf(w),
  };
  s.choices = choices;
  const look = new SidestepLookout(w);
  const watcher: Watcher = { look, s };
  const rules: SidestepRules = {
    list: () =>
      [...sidestepRules.get()].map(([npcKey, rule]) => ({
        npcKey,
        text: ruleText(rule),
        spawned: w.n[npcKey] !== undefined,
      })),
    listen: (onChange) => {
      s.rulesChanged.add(onChange);
      return () => void s.rulesChanged.delete(onChange);
    },
    remove: (npcKey) => void sidestepRules.get().delete(npcKey),
  };
  addProtocol(w, {
    key: "sidestep",
    title: "idle npcs making way",
    reset: () => {
      Object.assign(s.choices, choicesFrom({ open: s.choices.open }));
      w.view.focus();
    },
    Component: () =>
      createElement(SidestepDebug, {
        w,
        s: s.choices,
        kinds: sidestepKinds,
        elses: sidestepElses,
        backs: sidestepBacks,
        brushes: sidestepBrushes,
        bends: sidestepBends,
        rules,
      }),
  });
  w.e.addKeyedListener("sidestep", (e, w) => {
    // after `pred` points at the new map's rules
    if (e.key === "map-settled") queueMicrotask(() => notifyRules(s));
    if (e.key === "map-settled") s.autoExit = autoExitsOf(w);
    if (w.client === true) return;
    if (e.key === "npc-hurt" && e.clip === "collapsed") s.fell.set(e.npcKey, w.gameTime.now());
    if (e.key === "spawned") forget(s, e.npcKey); // a respawn starts afresh, e.g. each `lockstep` run
    if (e.key === "stopped-moving" || e.key === "spawned") {
      const gdKey = w.e.insideDoorways.get(e.npcKey)?.gdKey;
      const grKey = gdKey ? s.autoExit.doors.get(gdKey) : w.npc.npcToRoom.get(e.npcKey)?.grKey;
      const secs = grKey && s.autoExit.rooms.get(grKey);
      if (grKey && secs) autoExit(w, s, e.npcKey, grKey, gdKey ? Math.min(secs, doorwaySecs) : secs);
    }
    look.onEvent(e, w);
  });
  w.e.addKeyedTick("sidestep", (w) => {
    if (w.client === true) return;
    const started = performance.now();
    // released or removed
    for (const npcKey of s.fell.keys()) if (w.n[npcKey]?.anim.hurt == null) s.fell.delete(npcKey);
    for (const npcKey of s.ownIdle.keys()) if (w.n[npcKey] === undefined) s.ownIdle.delete(npcKey);
    const now = w.gameTime.now();
    const isFree = (npc: JshCli.Npc, skipSettle = false) => notFree(w, npc, s, skipSettle);
    /** Free, and not paused: separate steps a yielder aside itself (`makeWayNow`) */
    const askable = (npc: JshCli.Npc, skipSettle = false) =>
      w.e.pausedMoves.has(npc.key) ? "paused" : isFree(npc, skipSettle);
    /** Not walkers to make way for: sidestep's own steps and returns, and a shove's stumbler */
    const ownMove = (key: string) =>
      w.n[key]?.anim.attack.stumble != null || (isOwnMover(s, key) && choicesFor(s, key).chain !== true);

    look.forget(w, now);
    // a bend moves the walker, never the npc, so one just stopped need not settle first, nor one leaning be unpinned
    for (const { walker, npc } of look.bendable(
      w,
      now,
      (npc) => (leanOut(npc) !== null ? null : isFree(npc, true)),
      ownMove,
      sidestepConfig.bend,
      (key, npc) => leanOut(npc) !== null || choicesFor(s, key).bend === "corner",
    ))
      bendPast(w, s, look, walker, npc, now);
    for (const { walker, npc, eta, passing, hemmed } of look.coming(w, now, askable, ownMove)) {
      // one slow to make way, e.g. brain dead, is gone round instead, if there is room and no bend round them failed
      const failed = look.bent.has(`${npc.key} ${walker.key}`);
      if (npc.anim.pace < 1 && passing === false && failed === false && bendPast(w, s, look, walker, npc, now))
        continue;
      look.noteAsked(npc.key, walker.key, now);
      makeWay(w, npc, walker, s, {
        cause: `coming ${eta.toFixed(1)}s${passing ? ", passing" : ""}`,
        skipSettle: hemmed,
        only: hemmed ? "turn" : undefined, // a half-step widens the gap enough
      });
    }
    const besides = look.besides(w, ownMove);
    const near = new Set<string>();
    for (const { walker, npc, why, seg } of look.heldUp(w, besides, now, (npc) =>
      leanOut(npc) !== null ? null : askable(npc, true),
    )) {
      near.add(npc.key);
      if (why === null && leanOut(npc) !== null) {
        look.noteAsked(npc.key, walker.key, now);
        if (walker.last.dst.meta?.wasd !== true) bendPast(w, s, look, walker, npc, now, true); // else dodgem's to turn
      } else if (why === null) {
        look.noteAsked(npc.key, walker.key, now);
        makeWay(w, npc, walker, s, { cause: "held up", skipSettle: true });
      } else {
        if (why === "crawling") lowerHead(npc); // walked over, head and all
        skip(w, s, npc, walker, why, seg);
      }
    }
    for (const npcKey of s.skipped.keys()) if (near.has(npcKey) === false) s.skipped.delete(npcKey);
    const debugging = w.e.keyedListener.has(debugKey);
    for (const { npcKey, walker, asked } of look.brushed(besides)) {
      if (debugging) emit(w, npcKey, walker, "brush", false, asked ? "though asked to make way" : "");
      // asked or not, as a step taken may still leave them in the way: `turnSideOn` skips one mid-step
      if (choicesFor(s, npcKey).brush === "turn") turnSideOn(w, s, npcKey, walker);
    }
    returnBack(w, s);
    notePerf(s.perf, "tick", performance.now() - started);
  });
  Object.assign(w.e.keyedTick.get("sidestep") ?? {}, { watcher }); // see `watcherOf`
}

/** `npcKey` stood still `secs`, in room `grKey` or its doorway, walks out of its nearest door */
function autoExit(w: JshCli.WorldState, s: Sidestep, npcKey: string, grKey: Geomorph.GmRoomKey, secs: number) {
  const npc = w.n[npcKey];
  if (!npc || npcKey === w.player.key || !choicesFor(s, npcKey).leave) return;
  const moveId = w.e.movesBegun.get(npc);
  w.e.after(secs, () => {
    const to = stayedPut(w, npc, moveId) ? w.e.closestExitFrom(grKey, npc) : null;
    if (to !== null) void w.e.move({ npcKey, to, auto: true }).catch(() => {});
  });
}

/** Each room whose label has `auto-exit` (bare, `autoExitSecs`), and its doors */
function autoExitsOf(w: JshCli.WorldState): Sidestep["autoExit"] {
  const autoExit: Sidestep["autoExit"] = { rooms: new Map(), doors: new Map() };
  for (const room of w.gmRoomGraph.nodesArray) {
    const exit =
      room.type === "room" ? w.gmsData.byKey[w.gms[room.gmId].key].roomMeta[room.roomId]?.["auto-exit"] : null;
    const secs = exit === true ? autoExitSecs : typeof exit === "number" ? exit : null;
    if (room.type !== "room" || secs === null) continue;
    autoExit.rooms.set(room.grKey, secs);
    for (const door of w.gmRoomGraph.getSuccs(room as Graph.GmRoomGraphNode))
      if (door.type === "door") autoExit.doors.set(door.gdKey, room.grKey);
  }
  return autoExit;
}

/** Whether `npc` is still about, `moveId` still their last move, and free to walk off: not mid-move, hurt nor at a doable */
function stayedPut(w: JshCli.WorldState, npc: JshCli.Npc, moveId: undefined | number) {
  return (
    w.n[npc.key] === npc &&
    w.e.movesBegun.get(npc) === moveId &&
    !w.e.hasPendingMove(npc) && // e.g. looking at a doable before fading onto it
    !npc.anim.hurt &&
    !w.npc.npcToDoable[npc.key]
  );
}

/** What the watcher keeps, by npcKey */
type Sidestep = {
  /** When they collapsed, in world seconds */
  fell: Map<string, number>;
  /** Its SkipNet pane's: how npcs make way next, and where they go back to — kept in `/shared/sidestep` */
  choices: SidestepDebugState;
  /** Where each stood before their first step aside, whilst they mean to go back — see `returnBack` */
  home: Map<string, Home>;
  /** When sidestep's own step or return ended, as their `last.idleTime`: they settle only `ownSettleSecs` after it */
  ownIdle: Map<string, number>;
  /** Why they last did not make way, as `--debug` was told */
  skipped: Map<string, string>;
  /** Npcs making way: where to once planned, and how far the step has got */
  stepping: Map<string, Stepping>;
  /** Npcs turning side-on, brushed: a turn a step aside overrides, so not busy */
  brushing: Set<string>;
  /** What it cost since the last report */
  perf: Perf;
  /** The pane's redraws, on a `for:` change */
  rulesChanged: Set<() => void>;
  /** Rooms with `auto-exit`: their seconds, by room, and the room, by its doors */
  autoExit: { rooms: Map<Geomorph.GmRoomKey, number>; doors: Map<Geomorph.GmDoorKey, Geomorph.GmRoomKey> };
};

/** A step under way: where to once planned, its stage and since when, and their `spawns` then, for `sidestep --report` */
type Stepping = { to: null | Geom.VectJson; stage: string; since: number; spawns: number };

/** Drops what it kept of `npcKey`: where to go back to, why skipped, a fall */
function forget(s: Sidestep, npcKey: string) {
  for (const kept of [s.home, s.ownIdle, s.skipped, s.fell]) kept.delete(npcKey);
}

/** Whether `key` is moving by sidestep's own step or return */
const isOwnMover = (s: Sidestep, key: string) => s.stepping.has(key) || s.home.get(key)?.returning === true;

/** Worker requests, each from asking to the plan's arrival, and ticks: counts and real milliseconds */
type Perf = { since: number; plan: Timed; tick: Timed };
type Timed = { count: number; ms: number; most: number };

const newPerf = (): Perf => ({ since: performance.now(), plan: newTimed(), tick: newTimed() });
const newTimed = (): Timed => ({ count: 0, ms: 0, most: 0 });

function notePerf(perf: Perf, what: "plan" | "tick", ms: number) {
  const timed = perf[what];
  Object.assign(timed, { count: timed.count + 1, ms: timed.ms + ms, most: Math.max(timed.most, ms) });
}

/** For the report: worker requests per second and how long each plan took, and each tick, then forgotten */
function* perfStatus(s: Sidestep): Generator<string> {
  const { since, plan, tick } = s.perf;
  const secs = (performance.now() - since) / 1000;
  const mean = ({ count, ms }: Timed) => (count === 0 ? 0 : ms / count).toFixed(2);
  yield `${heading("cost")} ${ansi.Grey}(real ms)${ansi.Reset}`;
  yield* table(
    ["", "count", "/s", "mean", "most"],
    [
      ["plans", plan.count, (plan.count / secs).toFixed(1), `${mean(plan)}ms`, `${plan.most.toFixed(2)}ms`],
      ["ticks", tick.count, (tick.count / secs).toFixed(1), `${mean(tick)}ms`, `${tick.most.toFixed(2)}ms`],
    ],
  );
  s.perf = newPerf();
}

/**
 * Where an npc stood before their first step aside (`at`). Later steps keep it, noting where the latest
 * began (`prev`) and ended (`last`), for whom, and how many there have been. `returning` whilst on their way back
 */
type Home = {
  at: Geom.VectJson;
  prev: Geom.VectJson;
  last: Geom.VectJson;
  walker: string;
  steps: number;
  returning: boolean;
  /** Returns broken off in a row since their last step: home is given up at `returnTries` */
  fails: number;
  /** Their latest step kept their facing, so the return strafes too */
  strafe: boolean;
};

/**
 * Why they cannot make way now, else `null`. Idle for `stillSecs`, stood or collapsed. The player once still `playerStillSecs`.
 * `skipSettle` for one holding a walker up, whose move would fail `stuck` first
 */
function whyNot(w: JshCli.WorldState, npc: JshCli.Npc, s: Sidestep, skipSettle = false) {
  const { hurt, dragged } = npc.anim;
  const returning = s.home.get(npc.key)?.returning === true;
  if (npc.agent === null) return "off the navmesh";
  if (npc.hardPinned === true) return "hard pinned";
  if (hurt !== null && hurt.key !== "pacified" && dragged === false) return "hurt";
  if (npc.isMoving() && returning === false) return "moving";
  if ((npc.isLooking() && s.brushing.has(npc.key) === false) || npc.isFading()) return "busy";
  if (crawls(npc)) return "crawling"; // walked over, so never asked to make way
  if (npc.isNotStanding()) return "not standing";
  if (npc.anim.attack.targetedBy != null) return "attacked"; // manners, not attacks
  // neither a return's moves nor the pause between them hold them, nor a paused move: they stopped to give way
  if (returning === true || skipSettle === true || w.e.pausedMoves.has(npc.key)) return null;
  const since = Math.max(npc.last.idleTime, s.fell.get(npc.key) ?? -Infinity);
  const own = s.ownIdle.get(npc.key) === npc.last.idleTime;
  const { ownSettleSecs, playerStillSecs, stillSecs } = sidestepConfig;
  const settle = own ? ownSettleSecs : npc.key === w.player.key ? playerStillSecs : stillSecs;
  return w.gameTime.now() - since < settle ? "settling" : null;
}

/** Asks the worker how `npc` makes way for `walker`, as their choices' `kind`, then has them make way after `reactSecs`, if still free to */
function makeWay(
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  walker: JshCli.Npc,
  s: Sidestep,
  {
    cause,
    skipSettle = false,
    ownSide = false,
    only,
  }: { cause: string; skipSettle?: boolean; ownSide?: boolean; only?: ReturnType<typeof choicesFor>["kind"] },
) {
  s.skipped.delete(npc.key);
  noteStage(w, s, npc, "planning");

  const asked = performance.now();
  const { kind: chosen, tune, back, orElse } = choicesFor(s, npc.key);
  /** `only`, e.g. a hemmed npc's `turn`, else their pane's */
  const kind = only ?? chosen;
  void Promise.resolve()
    .then(() =>
      requestDetached(w, {
        key: "sidestep",
        kind,
        orElse: orElse[kind] ?? null,
        tune,
        npc: { ...npcQuery(w, npc), ...restOf(npc), dragged: npc.anim.dragged },
        walker: { ...npcQuery(w, walker), path: pathOnTo(walker), heading: headingOf(walker) },
        others: othersNear(w, npc, walker, s.stepping),
        bodies: npc.agentRadius + walker.agentRadius,
        ownSide,
      }),
    )
    .then(async (choice) => {
      notePerf(s.perf, "plan", performance.now() - asked);
      const { kind, to, reason, draw } = choice;
      emit(w, npc.key, walker.key, kind, to !== null || kind === "stand", `${cause}, ${reason}`, draw);
      if (to === null) return; // stood, or no room
      noteStage(w, s, npc, "reacting", to);
      const [lo, hi] = sidestepConfig.reactSecs;
      await w.e.wait(lo + w.gameTime.random() * (hi - lo));
      if (whyNot(w, npc, s, skipSettle) === null) await perform(w, npc, walker, choice, s, back);
    })
    .catch((e) => warn(`sidestep: ${e}`))
    .finally(() => s.stepping.delete(npc.key));
}

/** Where a slowing `npc` comes to rest, its poly looked up afresh, else nothing. Easing to rest, they cover half their speed's way */
function restOf(npc: JshCli.Npc) {
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const t = npc.anim.stopSecs / 2;
  return t <= 0 ? {} : { point: { x: npc.point.x + vx * t, y: npc.point.y + vz * t }, nodeRef: -1 };
}

/** Notes how far `npc`'s step has got, keeping where to once planned */
function noteStage(
  w: JshCli.WorldState,
  s: Sidestep,
  npc: JshCli.Npc,
  stage: string,
  to = s.stepping.get(npc.key)?.to ?? null,
) {
  s.stepping.set(npc.key, { to, stage, since: w.gameTime.now(), spawns: npc.spawns });
}

/** Steps them as chosen, maybe saying something. Facing the walker only if free to: a player's aim is kept */
async function perform(
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  walker: JshCli.Npc,
  { kind, to, via, face, faceWalker, faceFirst, exact }: WW.SidestepPlan,
  s: Sidestep,
  back: SidestepBack,
) {
  const { lines, chance } = sidestepConfig.says;
  if (lines.length > 0 && w.gameTime.random() < chance)
    w.speech.say(npc.key, lines[Math.floor(w.gameTime.random() * lines.length)]);
  const kept = s.home.get(npc.key);
  /** Kept from their first step, else where they stand now: noted before the step, so one cut short still has it */
  const home: Home = {
    at: kept?.at ?? npc.point,
    steps: kept?.steps ?? 0,
    // a step interrupting a return keeps where the step before began
    prev: kept?.returning === true ? kept.prev : npc.point,
    last: npc.point,
    walker: walker.key,
    returning: false,
    fails: 0,
    strafe: exact,
  };
  // the player is never walked back: where they go is theirs
  if (to !== null && back !== "stay" && npc.key !== w.player.key) s.home.set(npc.key, home);
  const free = npc.anim.hurt === null && npc.anim.face.aim === null;
  /** Eased round whilst stepping, dropped at rest: to face the walker, else to `face` from the start */
  const aimAt = faceWalker === true ? walker.point : faceFirst === true ? face : null;
  const aim = { at: aimAt ?? walker.point, rate: 1, untilRest: true };
  if (aimAt !== null && free === true) npc.anim.face.aim = aim;
  if (npc.agent !== null && to !== null) npc.agent.speedScale = paceFor(npc, walker, to);
  try {
    for (const at of via === null ? [to] : [via, to]) {
      if (at === null) continue;
      noteStage(w, s, npc, at === via ? "moving via" : "moving");
      await w.e.moveOrThrow({
        npcKey: npc.key,
        to: at,
        strafe: true,
        shove: true,
        exact: exact || undefined,
        sneak: true, // half crouched, a sidestep sneaks
        auto: true,
      });
    }
    if (face !== null && free === true) {
      if (npc.anim.face.aim === aim) npc.anim.face.aim = null;
      noteStage(w, s, npc, "looking");
      await npc.look({ at: face });
    }
  } catch (e) {
    if (npc.anim.face.aim === aim) npc.anim.face.aim = null; // a new push or move may interrupt
    const message = e instanceof Error ? e.message : `${e}`;
    emit(w, npc.key, walker.key, kind, false, `step cut short: ${message}`);
    // another move taking them over leaves `last`, so home is forgotten. Stuck, say, it is still their step
    if (message === "move again") return;
  } finally {
    if (npc.agent !== null) npc.agent.speedScale = 1;
  }
  s.ownIdle.set(npc.key, npc.last.idleTime);
  // where the step ended is theirs to go back from, unless `stay` has since forgotten it
  if (s.home.get(npc.key) === home) Object.assign(home, { last: npc.point, steps: home.steps + 1 });
}

/** How much quicker than a walk they step to `to`, there before a runner reaches them. `1` for a walker */
function paceFor(npc: JshCli.Npc, walker: JshCli.Npc, to: Geom.VectJson) {
  if (walker.anim.hurry === false) return 1; // `running` waits on the run clip
  const gap = npc.distanceTo(walker.point) - npc.agentRadius - walker.agentRadius;
  const secs = Math.max(gap, 0) / Math.max(walker.anim.speed, 0.1);
  const pace = npc.distanceTo(to) / (secs * strafeSpeed.strafe_left);
  return Math.min(Math.max(pace, 1), sidestepConfig.maxPace);
}

/**
 * Sends each back, once their latest walker has gone (`walkerGone`): to where their latest step began (`last`), or
 * home (`home`) however many steps aside they took, through doorways too. They forget home once there, or once
 * moved off their last step by anything else
 */
function returnBack(w: JshCli.WorldState, s: Sidestep) {
  const { returnExact, returnSlack } = sidestepConfig;
  for (const [npcKey, home] of s.home) {
    const npc = w.n[npcKey];
    const back = backOf(s, npcKey);
    if (npc === undefined || back === "stay") {
      s.home.delete(npcKey);
      continue;
    }
    // a move of their own takes them on, paused or resumed, e.g. by `separate`
    if (home.returning === true || s.stepping.has(npcKey) || npc.isMoving() || w.e.hasPendingMove(npc)) continue;
    const to = backTo(back, home);
    const pushed = npc.distanceTo(home.last);
    const forgets = pushed > returnSlack ? `pushed ${pushed.toFixed(2)}m off` : null;
    if (forgets !== null || npc.distanceTo(to) <= returnExact) {
      s.home.delete(npcKey);
      if (forgets !== null) emit(w, npcKey, home.walker, "forget", false, forgets);
      continue;
    }
    const { off, stopped, gone } = walkerGone(w, home.walker, to);
    if (gone === false || whyNot(w, npc, s) !== null) continue;

    home.returning = true;
    const steps = `${home.steps} step${home.steps === 1 ? "" : "s"}`;
    const away = `${back} ${npc.distanceTo(to).toFixed(1)}m${back === "home" ? ` after ${steps}` : ""}`;
    const where = off === undefined ? "gone" : `${stopped ? "stopped " : ""}${off.toFixed(1)}m off`;
    emit(w, npcKey, home.walker, "return", true, `${away}, ${home.walker} ${where}`, [
      { points: [npc.point, to].map(drawPoint), role: "back" },
    ]);
    void returnTo(w, npc, to, home.strafe)
      .then(() => {
        s.ownIdle.set(npcKey, npc.last.idleTime);
        if (s.home.get(npcKey) === home) s.home.delete(npcKey);
      })
      .catch((e) => {
        emit(w, npcKey, home.walker, "return", false, `${e}`);
        if (s.home.get(npcKey) !== home) return; // a step aside took over, keeping home
        if (e instanceof Error && e.message === "move again") {
          s.home.delete(npcKey); // another move took them on: theirs, so not undone
          return void emit(w, npcKey, home.walker, "forget", false, "moved on");
        }
        // kept, to try again: where they stopped is theirs
        Object.assign(home, { returning: false, last: npc.point, fails: home.fails + 1 });
        if (home.fails < sidestepConfig.returnTries) return;
        s.home.delete(npcKey); // e.g. a step into place stuck against an edge, again and again
        emit(w, npcKey, home.walker, "forget", false, `gave up after ${home.fails} tries`);
      });
  }
}

/** Where `npcKey` goes back, their rule over the pane's */
const backOf = (s: Sidestep, npcKey: string) => sidestepRules.get().get(npcKey)?.back ?? s.choices.back;

/** Where `home` goes back to as `back` says: home itself, else where their latest step began */
const backTo = (back: SidestepBack, home: Home) => (back === "home" ? home.at : home.prev);

/** Whether `walker` has gone from `to`: `clear` of it, `idle` of it once stopped, or sat off the floor. Gone from the World counts */
function walkerGone(w: JshCli.WorldState, walker: string, to: Geom.VectJson) {
  const { clear, idle } = sidestepConfig.returns;
  const by = w.n[walker];
  const off = by?.distanceTo(to);
  const stopped = by !== undefined && by.isMoving() === false;
  const seated = by?.agentId === null && w.npc.npcToDoable[walker] != null;
  const gone = off === undefined || off >= clear || (stopped && off >= idle) || seated;
  return { off, stopped, gone };
}

/** For the report: who made way lately or is making way, and whether free to again */
function* askedStatus(w: JshCli.WorldState, look: SidestepLookout, s: Sidestep): Generator<string> {
  const now = w.gameTime.now();
  yield heading("asked");
  yield* table(
    ["npc", "walker", "ago", "now"],
    [...new Set([...look.asked.keys(), ...s.stepping.keys()])].map((npcKey) => {
      const [asked, npc, step] = [look.asked.get(npcKey), w.n[npcKey], s.stepping.get(npcKey)];
      const respawned = step !== undefined && npc !== undefined && npc.spawns !== step.spawns;
      const state =
        step !== undefined
          ? `${step.stage} ${(now - step.since).toFixed(1)}s${respawned ? " (respawned)" : ""}`
          : npc === undefined
            ? "gone"
            : (whyNot(w, npc, s) ?? "free");
      return [npcKey, asked?.walker ?? "-", asked === undefined ? "-" : `${(now - asked.at).toFixed(1)}s`, state];
    }),
  );
}

/** For the report: each home, how far off, and why they have not gone back yet */
function* homeStatus(w: JshCli.WorldState, s: Sidestep): Generator<string> {
  yield `${heading("homes")} ${ansi.Grey}back: ${s.choices.back}${ansi.Reset}`;
  const rows = [...s.home].flatMap(([npcKey, home]) => {
    const npc = w.n[npcKey];
    if (npc === undefined) return [];
    const back = backOf(s, npcKey);
    const to = backTo(back, home);
    const { off, gone } = walkerGone(w, home.walker, to);
    const why = home.returning
      ? "returning"
      : s.stepping.has(npcKey)
        ? "stepping"
        : (whyNot(w, npc, s) ?? (gone || off === undefined ? "due" : `${home.walker} ${off.toFixed(1)}m from it`));
    return [[npcKey, `${npc.distanceTo(to).toFixed(2)}m`, home.steps, home.fails, why]];
  });
  yield* table(["npc", "off", "steps", "fails", "why not back yet"], rows);
}

/** Its pane's choices at `/shared/sidestep`, so a hot reload or a page reload keeps them: else the defaults */
function debugChoices(): SidestepDebugState {
  const choices = choicesFrom(sharedFolder.sidestep as undefined | Partial<SidestepDebugState>);
  sharedFolder.sidestep = choices; // the pane writes to it as they are picked
  return choices;
}

/** Those `saved`, else the defaults */
function choicesFrom(saved?: Partial<SidestepDebugState>): SidestepDebugState {
  return {
    kind: saved?.kind ?? "aside",
    back: saved?.back ?? sidestepConfig.back,
    tune: tuneOf(saved?.tune),
    orElse: elsesOf(saved?.orElse),
    open: keepKnown<SidestepDebugState["open"]>({ tune: true, rules: true }, saved?.open),
    chain: saved?.chain ?? true,
    leave: saved?.leave ?? true,
    brush: saved?.brush ?? "turn",
    bend: saved?.bend ?? "none",
  };
}

/** Saved tuning over the defaults, kind by kind, so a limit added since gets its default, and one retired goes */
function tuneOf(saved?: Partial<WW.SidestepTune>) {
  const kinds = Object.keys(tuneDefaults) as WW.SidestepYield[];
  return Object.fromEntries(kinds.map((k) => [k, keepKnown<object>(tuneDefaults[k], saved?.[k])])) as WW.SidestepTune;
}

/** Sets the hud item's picks, e.g. from `kind:wall back:home reach:2`, which the next watcher reads */
function setChoices(picks: Record<string, unknown>) {
  const choices = debugChoices();
  mergeRule(choices, ruleOf(picks, choices.kind));
  choices.orElse = elsesOf(choices.orElse); // `else:none` left a null
  return choices;
}

/** Only the kinds with a fallback, else the defaults */
function elsesOf(saved?: SidestepRule["orElse"]): SidestepDebugState["orElse"] {
  if (saved === undefined) return { ...elseDefaults };
  const kept = Object.entries(saved).filter(([, k]) => sidestepElses.includes(k as SidestepElse));
  return Object.fromEntries(kept);
}

/** Picks as a rule. A number tunes the picked kind, else `current`. `kind:none` is `stand` */
function ruleOf(
  { kind, back, brush, bend, else: orElse, ...rest }: Record<string, unknown>,
  current: WW.SidestepYield,
): SidestepRule {
  const rule: SidestepRule = {};
  const picked = kind === "none" ? "stand" : kind;
  const tuned = sidestepKinds.includes(picked as WW.SidestepYield) ? (picked as WW.SidestepYield) : current;
  const elses = ["none", ...sidestepElses.filter((k) => k !== tuned)];
  const flags = ["true", "false"];
  const refuse = (key: string, value: unknown) =>
    settingError({
      key,
      value,
      commands: ["on", "off", "config", "--debug", "--report"],
      takes: {
        kind: [...sidestepKinds, "none"],
        ...Object.fromEntries(Object.keys(tuneDefaults[tuned]).map((k) => [k, "<metres>"])),
        else: elses,
        back: sidestepBacks,
        brush: sidestepBrushes,
        bend: sidestepBends,
        chain: flags,
        leave: flags,
        for: "<npcKeys>",
      },
    });
  if (kind !== undefined) {
    if (sidestepKinds.includes(picked as WW.SidestepYield) === false) throw refuse("kind", kind);
    rule.kind = tuned;
  }
  if (back !== undefined) {
    if (sidestepBacks.includes(back as SidestepBack) === false) throw refuse("back", back);
    rule.back = back as SidestepBack;
  }
  if (brush !== undefined) {
    if (sidestepBrushes.includes(brush as SidestepBrush) === false) throw refuse("brush", brush);
    rule.brush = brush as SidestepBrush;
  }
  if (bend !== undefined) {
    if (sidestepBends.includes(bend as SidestepBend) === false) throw refuse("bend", bend);
    rule.bend = bend as SidestepBend;
  }
  if (orElse !== undefined) {
    if (elses.includes(`${orElse}`) === false) throw refuse("else", orElse);
    rule.orElse = { [tuned]: orElse === "none" ? null : (orElse as SidestepElse) };
  }
  for (const [key, value] of Object.entries(rest)) {
    if (key === "chain" && typeof value === "boolean") rule.chain = value;
    else if (key === "leave" && typeof value === "boolean") rule.leave = value;
    else if (typeof value === "number" && key in tuneDefaults[tuned])
      rule.tune = { ...rule.tune, [tuned]: { ...rule.tune?.[tuned], [key]: value } };
    else throw refuse(key, value);
  }
  return rule;
}

/** Writes `rule` over `into`, kind by kind */
function mergeRule(into: SidestepRule, rule: SidestepRule) {
  if (rule.kind !== undefined) into.kind = rule.kind;
  if (rule.back !== undefined) into.back = rule.back;
  if (rule.chain !== undefined) into.chain = rule.chain;
  if (rule.leave !== undefined) into.leave = rule.leave;
  if (rule.brush !== undefined) into.brush = rule.brush;
  if (rule.bend !== undefined) into.bend = rule.bend;
  if (rule.orElse !== undefined) into.orElse = { ...into.orElse, ...rule.orElse };
  for (const [kind, tune] of Object.entries(rule.tune ?? {}))
    into.tune = { ...into.tune, [kind]: { ...into.tune?.[kind as WW.SidestepYield], ...tune } };
}

/** The defaults with `rule` over them */
function choicesOf(defaults: SidestepDebugState, rule?: SidestepRule): SidestepDebugState {
  if (rule === undefined) return defaults;
  const choices = { ...defaults, tune: { ...defaults.tune }, orElse: { ...defaults.orElse } };
  mergeRule(choices, rule);
  return choices;
}

/** How `npcKey` makes way and goes back: their rule on this map over the pane's */
const choicesFor = (s: Sidestep, npcKey: string) => choicesOf(s.choices, sidestepRules.get().get(npcKey));

/** A rule as `for:` takes it, e.g. `kind:wall reach:2`. Another kind's tuning is prefixed, e.g. `aside.by:1` */
function ruleText({ kind, back, chain, leave, brush, bend, tune = {}, orElse = {} }: SidestepRule) {
  const pairs = (values: object, prefix = "") =>
    Object.entries(values).flatMap(([key, value]) => (value === undefined ? [] : `${prefix}${key}:${value}`));
  /** Another kind's own are prefixed */
  const of = (k: string) => (k === kind ? "" : `${k}.`);
  const tuned = Object.entries(tune).flatMap(([k, values]) => {
    const live = Object.entries(values).filter(([key]) => key in tuneDefaults[k as WW.SidestepYield]); // none since retired
    return pairs(Object.fromEntries(live), of(k));
  });
  const elses = Object.entries(orElse).map(([k, other]) => `${of(k)}else:${other ?? "none"}`);
  return [...pairs({ kind, back, chain, leave, brush, bend }), ...tuned, ...elses].join(" ");
}

/** The ways of making way, and where they go back to, as the hud's item and `kind:` / `back:` take them */
const sidestepKinds: WW.SidestepYield[] = ["aside", "turn", "shuffle", "back", "wall", "doorway", "stand"];
const sidestepBacks: SidestepBack[] = ["last", "home", "stay"];
const sidestepBrushes: SidestepBrush[] = ["none", "turn"];
const sidestepBends: SidestepBend[] = ["none", "corner"];
/** What a kind may fall back on: `stand` would only hide its failing */
const sidestepElses: SidestepElse[] = ["aside", "turn", "shuffle", "back", "wall", "doorway"];

/** What a kind tries when it finds no room, if any. `back` itself fails unless the way is narrow */
const elseDefaults: SidestepDebugState["orElse"] = { aside: "back" };

/** Each kind's limits until tuned, in metres: how far they step, or how far they look for room */
const tuneDefaults: WW.SidestepTune = {
  aside: { by: 0.8 },
  turn: { by: 0.2 },
  shuffle: { by: 0.3 },
  back: { max: 3 },
  wall: { reach: 1 },
  doorway: { reach: 2 },
  stand: {},
};

/** Walks them back onto `from`, exactly. `strafe` keeps their facing */
async function returnTo(w: JshCli.WorldState, npc: JshCli.Npc, from: Geom.VectJson, strafe: boolean) {
  await w.e.moveOrThrow({ npcKey: npc.key, to: from, auto: true, exact: true, strafe: strafe || undefined });
}

/** Where `npc`'s neighbours stand, bar `walker`, and where others are stepping to */
function othersNear(w: JshCli.WorldState, npc: JshCli.Npc, walker: JshCli.Npc, stepping: Map<string, Stepping>) {
  return [
    ...w.npc.near.beside(npc.key, Infinity).flatMap(({ npc: other }) => (other === walker ? [] : [other.point])),
    ...[...stepping.values()].flatMap(({ to }) => to ?? []),
  ];
}

/**
 * Turns `npcKey` towards side-on to `walkerKey`'s facing, the shorter way round, by at most `brushAngle`.
 * Not whilst making way or busy
 */
function turnSideOn(w: JshCli.WorldState, s: Sidestep, npcKey: string, walkerKey: string) {
  const [npc, walker] = [w.n[npcKey], w.n[walkerKey]];
  // still slowing to a stop, e.g. paused mid-stride, they run into the walker rather than are brushed
  if (npc === undefined || walker === undefined || npc.anim.stopSecs > 0) return;
  const why = notFree(w, npc, s, true);
  const [vx, , vz] = walker.agent?.velocity ?? [0, 0, 0];
  const way = Math.hypot(vx, vz) > 0.1 ? { x: vx, y: vz } : null;
  // a look under way, e.g. a step's last, gives way to this one
  const looking = why === "busy" && npc.isLooking() && npc.isFading() === false;
  /** A step still being planned, which may find no room: a step taken overrides the turn */
  const planning = why === "stepping" && npc.isMoving() === false;
  if ((why !== null && looking === false && planning === false) || way === null)
    return void emit(w, npcKey, walkerKey, "none", false, why ?? "path clear");
  const from = npc.rotation.y;
  /** Side-on to their facing, not their velocity, which folds round whom they touch: so heads are squared */
  const d = walker.rotation.y + Math.PI / 2 - from;
  const wrapped = Math.atan2(Math.sin(d), Math.cos(d));
  const turn = wrapped - Math.sign(wrapped) * (Math.abs(wrapped) > Math.PI / 2 ? Math.PI : 0);
  const angle = sidestepConfig.brushAngle;
  const by = Math.max(-angle, Math.min(angle, turn));
  emit(w, npcKey, walkerKey, "side-on", true, `brushed, turns ${((by * 180) / Math.PI).toFixed(0)}°`);
  s.brushing.add(npcKey);
  void npc
    .look({ at: from + by })
    .catch(() => {})
    .finally(() => s.brushing.delete(npcKey));
}

/**
 * `walker` bends round idle `npc` via one corner, rather than `npc` stepping aside, which it is asked not to meanwhile.
 * `true` if it set off to. Refused, sidestep goes on as it would. `close`: already beside them, it may squeeze past
 */
function bendPast(
  w: JshCli.WorldState,
  s: Sidestep,
  look: SidestepLookout,
  walker: JshCli.Npc,
  npc: JshCli.Npc,
  now: number,
  close = false,
) {
  if (crawls(walker)) return false; // a crawler never bends round others
  const { pass, longer, squeeze } = sidestepConfig.bend;
  const beside = squeeze * walker.distanceTo(npc.point) - radiusOf(walker) - radiusOf(npc);
  const corner = cornerPast(walker, pathOf(walker), bodyOf(npc), {
    pass: close ? Math.min(pass, beside) : pass,
    detour: longer,
  });
  if (typeof corner === "string") return void emit(w, npc.key, walker.key, "bend", false, corner);
  // a corner into where another is stepping aside walks them into each other
  const legs = [walker.point, corner.via, corner.next];
  const into = [...s.stepping].find(
    ([key, { to }]) => key !== npc.key && to != null && offPath(to, legs) < corner.off.by,
  );
  if (into !== undefined) return void emit(w, npc.key, walker.key, "bend", false, `${into[0]} steps aside there`);
  // nor into a walker coming the other way, among those the legs could reach
  const [way, reach] = [headingOf(walker), lengthOf(legs)];
  let meets: string | undefined;
  for (const key of look.walkers.keys()) {
    const o = w.n[key];
    const bodies = walker.agentRadius + (o?.agentRadius ?? 0);
    if (way === null || key === walker.key || o === undefined || walker.distanceTo(o.point) > reach + bodies) continue;
    const h = headingOf(o);
    if (h !== null && h.x * way.x + h.y * way.y < 0 && offPath(o.point, legs) < bodies) {
      meets = key;
      break;
    }
  }
  if (meets !== undefined) return void emit(w, npc.key, walker.key, "bend", false, `${meets} walks there`);
  look.noteAsked(npc.key, walker.key, now);
  void bendVia(w, walker, corner)
    .then((why) => {
      if (why !== null) failedBend(look, npc, walker);
      emit(w, npc.key, walker.key, "bend", why === null, why ?? `${corner.detour.toFixed(2)}m further`);
    })
    .catch((e) => (failedBend(look, npc, walker), emit(w, npc.key, walker.key, "bend", false, `${e}`)));
  return true;
}

/** A bend round `npc` failed: they may be asked again, and are not bent round again this walk */
function failedBend(look: SidestepLookout, npc: JshCli.Npc, walker: JshCli.Npc) {
  look.asked.delete(npc.key);
  look.bent.set(`${npc.key} ${walker.key}`, walker.key);
}

/** Tells the World, and so `--debug`, what `npcKey` did for `walker` or didn't, and why */
function emit(
  w: JshCli.WorldState,
  npcKey: string,
  walker: string,
  kind: SidestepEvent["kind"],
  ok: boolean,
  reason: string,
  draw: SidestepEvent["draw"] = [],
) {
  w.events.next({ key: "sidestep", npcKey, walker, kind, ok, reason, draw });
}

type SidestepEvent = Extract<JshCli.Event, { key: "sidestep" }>;

/** Whilst `--debug` listens, why they did not make way, each time that changes. A `seg` is drawn, styled by `why` */
function skip(
  w: JshCli.WorldState,
  s: Sidestep,
  npc: JshCli.Npc,
  walker: JshCli.Npc,
  why: string,
  seg?: Geom.VectJson[],
) {
  if (w.e.keyedListener.has(debugKey) === false) return;
  // a `chain`'s own movers' skips go unsaid: in a crowd there are too many
  if (isOwnMover(s, walker.key)) return;
  const said = `${walker.key} ${why}`;
  if (s.skipped.get(npc.key) === said) return;
  s.skipped.set(npc.key, said);
  const style = skipStyles[why];
  const draw =
    seg === undefined || style === undefined
      ? []
      : [
          { points: pathOf(walker).map(drawPoint), role: "path" },
          { points: seg.map(drawPoint), ...style },
        ];
  emit(w, npc.key, walker.key, "none", false, why, draw);
}

/** A ground point as `--debug` draws it, a little off the floor */
const drawPoint = ({ x, y }: Geom.VectJson): [number, number, number] => [x, y, 0.05];
/** How `skip` draws a reason's `seg`: clear of the walker's path faint green, passed near them dashed amber */
const skipStyles: Record<string, { role: WW.SidestepRole; opacity?: number; dash?: number; discRadius?: number }> = {
  "path clear": { role: "clear", opacity: 0.6 },
  passed: { role: "passed", dash: 0.08, discRadius: 0 },
};

/** Until killed, each `sidestep` event said and its lines drawn, for `debugSecs` or until that npc's next */
async function* watchChoices({ api, w }: JshCli.RunArg, only: string[], report: boolean) {
  // from now, so the report covers this run alone
  if (report) startReport(w);
  const said: string[] = [];
  const drawn = new Map<string, { keys: string[]; cancel: () => void }>();
  type Draw = SidestepEvent["draw"];
  type Entry = Parameters<typeof w.debug.setPolylines>[0] extends Iterable<infer E> ? E : never;
  /** Each npc's lines to draw next, else `null` to clear theirs: drawn together, once a tick, by `flush` */
  const pending = new Map<string, null | Draw>();
  const flush = () => {
    const theme = themeApi.getName();
    const entries: Entry[] = [];
    for (const [npcKey, draw] of pending) {
      const prev = drawn.get(npcKey);
      prev?.cancel();
      const keys = (draw ?? []).map((_, i) => `${debugKey}/${npcKey}/${i}`);
      for (const key of prev?.keys ?? []) if (keys.includes(key) === false) entries.push([key, null]);
      // a line's own style first
      draw?.forEach(({ role, ...line }, i) =>
        entries.push([keys[i], { ...lineStyles[theme], ...line, color: colorOf(role, theme) }]),
      );
      if (draw === null) drawn.delete(npcKey);
      else drawn.set(npcKey, { keys, cancel: w.e.after(sidestepConfig.debugSecs, () => redraw(npcKey, null)) });
    }
    pending.clear();
    w.debug.setPolylines(entries);
    // a frame alone: `forceUpdate` would run a tick, whose events queue another `flush`, forever
    w.r3f?.invalidate();
  };
  const redraw = (npcKey: string, draw: null | Draw) => {
    if (pending.size === 0) queueMicrotask(flush);
    pending.set(npcKey, draw);
  };
  let wake = () => {};
  const listener: Parameters<typeof w.e.addKeyedListener>[1] = (e) => {
    if (e.key !== "sidestep") return;
    if (only.length > 0 && only.includes(e.npcKey) === false && only.includes(e.walker) === false) return;
    said.push(sayChoice(api.ansi, e));
    if (e.draw.length > 0) redraw(e.npcKey, e.draw); // their last lines replaced
    wake();
  };
  w.e.addKeyedListener(debugKey, listener);

  let killed = () => {};
  const stopped = new Promise<void>((resolve) => void (killed = resolve));
  const handlers = api.handleStatus({ cleanup: () => killed() });
  endDebug?.();
  endDebug = killed;
  try {
    while (true) {
      yield* said.splice(0);
      const woken = new Promise<boolean>((resolve) => void (wake = () => resolve(true)));
      if ((await Promise.race([woken, stopped.then(() => false)])) === false) throw api.getKillError();
    }
  } finally {
    handlers.dispose();
    if (w.e.keyedListener.get(debugKey) === listener) w.e.keyedListener.delete(debugKey);
    if (endDebug === killed) endDebug = null;
    for (const npcKey of drawn.keys()) pending.set(npcKey, null);
    flush();
    // written as it ends, which a killed process cannot yield
    if (report) for (const line of reportOf(w)) api.writeInfo(line);
  }
}

/** Starts the tallies `reportOf` reads afresh */
function startReport(w: JshCli.WorldState) {
  const watcher = watcherOf(w);
  if (watcher === null) return;
  watcher.look.tally = { since: w.gameTime.now(), looks: new Map(), tested: new Map() };
  watcher.s.perf = newPerf();
}

/** Whom the lookout tested and who was asked since `startReport`, each home, and what it cost, then forgotten */
function* reportOf(w: JshCli.WorldState): Generator<string> {
  const watcher = watcherOf(w);
  if (watcher === null) return;
  yield* watcher.look.status(w);
  yield* askedStatus(w, watcher.look, watcher.s);
  yield* homeStatus(w, watcher.s);
  yield* perfStatus(watcher.s);
}

/** A choice as said: who avoided whom in green, else who didn't in red, then how and why */
function sayChoice(ansi: JshCli.RunArg["api"]["ansi"], e: SidestepEvent) {
  if (e.kind === "none") {
    // the names white, the rest faint
    const said = (skipSays[e.reason] ?? `{npc} ${e.reason} for {walker}`).split(/(\{npc\}|\{walker\})/);
    const names = { "{npc}": e.npcKey, "{walker}": e.walker } as Record<string, string>;
    return (
      said.map((part) => (part in names ? ansi.White + names[part] : ansi.YellowFaint + part)).join("") + ansi.Reset
    );
  }
  if (e.kind === "bend") {
    const bends = e.ok ? `${ansi.GreenBright}bends past` : `${ansi.Red}doesn't bend past`;
    return `${ansi.White}${e.walker} ${bends} ${ansi.White}${e.npcKey}${ansi.White}:${ansi.Reset} ${e.reason}`;
  }
  if (e.kind === "brush") {
    const why = e.reason === "" ? "" : `, ${e.reason}`;
    return `${ansi.White}${e.walker}${ansi.YellowFaint}'s arm brushed ${ansi.White}${e.npcKey}${ansi.YellowFaint}${why}${ansi.Reset}`;
  }
  if (e.kind === "forget") {
    return `${ansi.White}${e.npcKey} ${ansi.YellowFaint}forgets home${ansi.White}:${ansi.Reset} ${e.reason}`;
  }
  if (e.kind === "return") {
    const returns = e.ok ? `${ansi.GreenBright}returns` : `${ansi.Red}didn't return`;
    return `${ansi.White}${e.npcKey} ${returns}${ansi.White}:${ansi.Reset} ${e.reason}`;
  }
  const avoided = e.ok ? `${ansi.GreenBright}avoided` : `${ansi.Red}didn't avoid`;
  return `${ansi.White}${e.npcKey} ${avoided} ${ansi.White}${e.walker}:${ansi.Reset} ${e.kind}, ${e.reason}`;
}

/** Why none was made, as said, naming each where it reads best. Else the reason and "for", e.g. `kate busy for rob` */
const skipSays: Record<string, string> = {
  asked: "{npc} already tried for {walker}",
  busy: "{npc} too busy for {walker}",
  moving: "{npc} moves ignoring {walker}",
  hurt: "{npc} too hurt for {walker}",
  "off the navmesh": "{npc} off the navmesh, ignores {walker}",
  passed: "{walker} passed near {npc}",
  "path clear": "{npc} clear of {walker}",
  settling: "{npc} settling, ignores {walker}",
  stepping: "{npc} avoiding {walker}",
  still: "{npc} held still, ignores {walker}",
};

/** `--debug`'s colour for a line's role, in the theme shown now. Vivid on light, to stand out on the pale floor */
const colorOf = (role: string, theme: ThemeName) => debugPalette[theme][role as WW.SidestepRole] ?? "#808080";
const debugPalette: Record<ThemeName, Record<WW.SidestepRole, string>> = {
  dark: {
    path: "#4080f0",
    probe: "#a0a0a0",
    wall: "#e04040",
    step: "#40d080",
    face: "#c080f0",
    back: "#40c0d0",
    clear: "#4ec98a",
    passed: "#e0a030",
  },
  light: {
    path: "#0050ff",
    probe: "#505050",
    wall: "#e00000",
    step: "#00b040",
    face: "#a000e0",
    back: "#0098b8",
    clear: "#00c060",
    passed: "#ff8800",
  },
};

/** The keyed listener `--debug` adds, and its polylines' key prefix */
const debugKey = "sidestep-debug";
/** Lines as `--debug` draws them: thin, a little faint, with small discs. Wider and opaque on light, the floor being pale */
const lineStyles: Record<ThemeName, { width: number; opacity: number; discRadius: number }> = {
  dark: { width: 0.012, opacity: 0.8, discRadius: 0.04 },
  light: { width: 0.026, opacity: 1, discRadius: 0.055 },
};

/** Game seconds an npc stops in a room with a bare `auto-exit`, or in its doorway, before leaving it */
const [autoExitSecs, doorwaySecs] = [3, 0.5];

const sidestepConfig = {
  /** Game seconds before they react, at random between these. Kept short: a walker held up too long is stuck */
  reactSecs: [0.05, 0.15],
  /** The most a step aside for a runner is quickened */
  maxPace: 2,
  /** Where they go back to once the walker has gone, until its SkipNet pane says otherwise */
  back: "last" as SidestepBack,
  /** They go back once their walker is `clear` metres from the spot, or `idle` metres once stopped */
  returns: { clear: 1.5, idle: 1 },
  /** The most one brushed turns towards side-on, in radians */
  brushAngle: Math.PI / 4,
  /** A walker bends round idle npcs within `ahead` metres, clearing both bodies by `pass`, adding at most `longer`. Beside them, by `squeeze` of the gap */
  bend: { ahead: 3, pass: 0.15, longer: 1, squeeze: 0.7 },
  /** The chance they say something as they make way, and what */
  says: { chance: 0, lines: ["Sorry.", "Excuse me."] },
  /** Seconds after stopping or collapsing before they step aside, so an arrival settles first */
  stillSecs: 2,
  /** As `stillSecs`, for the player: their own walking always wins */
  playerStillSecs: 3,
  /** Seconds after sidestep's own step aside or return, before they may again */
  ownSettleSecs: 0.3,
  /** Returning: moved this far off their last step by anything else, they forget home */
  returnSlack: 0.3,
  /** Returning: within this of where they stood, they are home */
  returnExact: 0.03,
  /** Returning: broken off this many times in a row, they give home up */
  returnTries: 2,
  /** Game seconds `--debug` keeps a choice drawn */
  debugSecs: 4,
};
