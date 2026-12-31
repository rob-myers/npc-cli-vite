import { wallHeight } from "@npc-cli/ui__world/const.env";
import { spotKindInk } from "@npc-cli/ui__world/spot.schema";
import { listOf } from "@npc-cli/util/legacy/generic";
import { sightConfig } from "./in-sight";
import { perceive, spotQuery, spotQueryDetached, unfaced } from "./perception.main";
import { getSpotsRev } from "./worker.main";

/**
 * The map's spots: in rooms, of kinds, or near an npc, nearest first. With `of`, every spot an npc is at.
 * Answered by the worker — see `docs/spots.md`. `show` (or `shown`) and `hide` the World's overlay of them.
 * `auto` shows it once it is turned on, e.g. by the `0` key
 *
 * ```sh
 * spots room:g0r16 kind:cover,corner
 * spots near:rob within:3
 * spots of:rob
 * spots show
 * spots hide
 * spots auto
 * ```
 */
export async function* spots(ct: JshCli.RunArg) {
  const [first] = ct.args;
  if (first === "show" || first === "shown" || first === "hide") return showSpots(ct.w, first !== "hide");
  if (first === "auto") return autoSpots(ct.w);
  const opts: { room?: string; kind?: string; near?: string; within?: number; of?: string } = ct.api.jsArg(ct.args);
  const [found] = await spotQuery(ct, [
    opts.of !== undefined
      ? { q: "of", npc: opts.of, all: true }
      : {
          q: "list",
          rooms: csv(opts.room),
          kinds: csv(opts.kind),
          near: opts.near === undefined ? undefined : { npc: opts.near, within: opts.within ?? 3 },
        },
  ]);
  yield* answered(found) as WW.SpotJson[];
}

/**
 * Npcs: those of the operands whom `by` sees, else of `by` who see a lone operand, else each pair `a b`. Exits 1 if none.
 * `by` is comma-separated. `--360` asks for line of sight alone, whatever their eyes and facing.
 * Spots: whether `by` sees one, doors shut, else the door it would through. Alone, every spot it sees
 *
 * ```sh
 * seen abe cal by:rob
 * seen cal by:abe,ben
 * seen abe ben cal by:abe,ben,cal
 * seen --360 abe by:ben
 * seen g0r4-7 by:g0r4-0
 * seen by:g0r4-0
 * ```
 */
export async function* seen(ct: JshCli.RunArg) {
  const { by, allRound } = ct.api.jsArg(ct.args, { "--360": "allRound" }) as {
    by?: string | string[];
    allRound?: boolean;
  };
  const [watchers, targets] = [listOf(by), operandsOf(ct.args)];
  if (watchers.length === 0) throw Error("usage: seen [--360] key… by:key,…");
  if (targets.length > 0 && [...watchers, ...targets].every((key) => ct.w.n[key] !== undefined)) {
    const found = await perceive(ct, pairsOf(watchers, targets), allRound === true);
    if (found.length === 0) throw ct.api.getShError("", 1);
    yield* found.map(([u, v]) => (watchers.length === 1 ? v : targets.length === 1 ? u : `${u} ${v}`));
    return;
  }
  if (watchers.length > 1 || targets.length > 1) throw Error("spots: expected one by: and at most one other");
  const [a, b] = [watchers[0], targets[0]];
  const [answer] = await spotQuery(ct, [b === undefined ? { q: "seenBy", a } : { q: "sees", a, b }]);
  const result = answered(answer);
  if (Array.isArray(result)) yield* result;
  else yield result;
}

/**
 * Until killed, whether each of `with` senses each operand yielded as `{ a, b, sees }`.
 * - `--debug` says why instead drawing the rays it needed, npcs or spots.
 * - `with` is a list.
 * - `--360` asks for line of sight alone, whatever their eyes and facing.
 * - By sight alone for now (`via:sight`), sound and psi to come.
 *
 * To turn them to face someone use `watch` instead.
 *
 * ```sh
 * sense abe cal with:rob
 * sense scp-173 with:d-0,d-1,d-2
 * # sense each other
 * sense abe cal
 * sense --debug kate with:rob
 * sense --360 abe with:ben
 * ```
 */
export async function* sense(ct: JshCli.RunArg) {
  const flags = { "--360": "allRound", "--debug": "debug" };
  type Opts = { with?: string | string[]; via?: string; allRound?: boolean; debug?: boolean };
  const opts = ct.api.jsArg(ct.args, flags) as Opts;
  if (opts.via !== undefined && opts.via !== "sight") throw Error("via: must be sight for now");
  const [watchers, targets] = [listOf(opts.with), operandsOf(ct.args)];
  if (targets.length === 0) throw Error("usage: sense [--debug] [--360] key… [with:key,…]");
  if (watchers.length === 0) watchers.push(...targets);
  const pairs = pairsOf(watchers, targets);
  if (opts.debug === true) {
    yield* watchSeesDebug(ct, pairs, opts.allRound === true);
    return;
  }
  if ([...watchers, ...targets].some((key) => ct.w.n[key] === undefined)) throw Error("expected npcs");
  yield* watchSees(ct, pairs, opts.allRound === true);
}

/**
 * One spot: the one an npc is at (the nearest in their room), else by key
 *
 * ```sh
 * spot of:rob
 * spot g0r12-3
 * ```
 */
export async function spot(ct: JshCli.RunArg) {
  const opts: { of?: string } = ct.api.jsArg(ct.args);
  const [answer] = await spotQuery(ct, [
    opts.of === undefined ? { q: "get", key: ct.args[0] ?? "" } : { q: "of", npc: opts.of },
  ]);
  return answered(answer);
}

/** Each watcher with each target, never with themself */
function pairsOf(watchers: string[], targets: string[]): [string, string][] {
  return watchers.flatMap((u) => targets.flatMap((v): [string, string][] => (u === v ? [] : [[u, v]])));
}

/** Its args neither flags nor `key:value` */
function operandsOf(args: string[]) {
  return args.filter((arg) => arg.startsWith("-") === false && arg.includes(":") === false);
}

/**
 * Until killed, why each pair's first sees the second or not: said at first, then each time that changes.
 * The rays a verdict needed are drawn, to the centre then either side until one is clear, kept up each tick
 */
async function* watchSeesDebug(ct: JshCli.RunArg, pairs: [string, string][], allRound: boolean) {
  const { api, w } = ct;
  /** Those npcs at first: one removed is gone, not taken for a spot */
  const npcKeys = new Set(pairs.flat().filter((key) => w.n[key] !== undefined));
  /** By pair, what was last said */
  const said = new Map<string, string>();
  let drawn = new Set<string>();
  let killed = () => {};
  const stopped = new Promise<void>((resolve) => void (killed = resolve));
  const handlers = api.handleStatus({ cleanup: () => killed() });
  try {
    while (true) {
      const looks = await explainPairs(ct, pairs, allRound, npcKeys);
      const changed = looks.filter(({ pair, sees, reason }) => {
        const [key, now] = [pair.join(" "), `${sees} ${reason}`];
        if (said.get(key) === now) return false;
        said.set(key, now);
        return true;
      });
      for (const look of changed.sort((u, v) => Number(v.sees) - Number(u.sees))) yield sayLook(api.ansi, look);

      const rays = new Map(looks.flatMap(raysOf));
      const gone = [...drawn].filter((key) => rays.has(key) === false).map((key) => [key, null] as const);
      w.debug.setPolylines([...rays, ...gone]);
      drawn = new Set(rays.keys());
      w.r3f?.invalidate();
      // rays from their eyes follow every turn of the head
      const next = drawn.size > 0 ? w.npc.nextTick() : w.e.wait(sightConfig.secs);
      if ((await Promise.race([next.then(() => true), stopped.then(() => false)])) === false) {
        throw api.getKillError();
      }
    }
  } finally {
    handlers.dispose();
    w.debug.setPolylines([...drawn].map((key) => [key, null] as const));
    w.r3f?.invalidate();
  }
}

/** Until killed, whether each pair's first sees the second: at first, then each time that changes. One absent sees and is seen by none */
async function* watchSees(ct: JshCli.RunArg, pairs: [string, string][], allRound: boolean) {
  const { api, w } = ct;
  /** By pair, whether last seen */
  const said = new Map<string, boolean>();
  let killed = () => {};
  const stopped = new Promise<void>((resolve) => void (killed = resolve));
  const handlers = api.handleStatus({ cleanup: () => killed() });
  try {
    while (true) {
      const present = pairs.filter((pair) => pair.every((key) => w.n[key] !== undefined));
      const found = new Set((await perceive(ct, present, allRound)).map((pair) => pair.join(" ")));
      for (const [a, b] of pairs) {
        const sees = found.has(`${a} ${b}`);
        if (said.get(`${a} ${b}`) === sees) continue;
        said.set(`${a} ${b}`, sees);
        yield { a, b, sees };
      }
      if ((await Promise.race([w.e.wait(sightConfig.secs).then(() => true), stopped.then(() => false)])) === false) {
        throw api.getKillError();
      }
    }
  } finally {
    handlers.dispose();
  }
}

/** Each pair's verdict and why: gone, or eyes and facing, on main, else the worker's `explain` */
async function explainPairs(ct: JshCli.RunArg, pairs: [string, string][], allRound: boolean, npcKeys: Set<string>) {
  const isNpc = (key: string) => ct.w.n[key] !== undefined;
  const why = pairs.map(([a, b]) => {
    if ([a, b].some((key) => npcKeys.has(key) && !isNpc(key))) return "gone";
    return allRound || !isNpc(a) || !isNpc(b) ? null : unfaced(ct.w, a, b);
  });
  const asked = pairs.filter((_, i) => why[i] === null);
  const answers =
    asked.length === 0
      ? []
      : await spotQuery(
          ct,
          asked.map(([a, b]) => ({ q: "explain", a, b })),
        );
  return pairs.map((pair, i): Look => {
    const answer = why[i] === null ? answered(answers[asked.indexOf(pair)]) : null;
    const x = answer != null && "lines" in answer ? answer : null;
    return { pair, sees: x?.sees === true, reason: why[i] ?? (x === null ? "?" : reasonOf(x, ct.api.ansi)), x };
  });
}

/** A verdict as said: the names white, the arrow green if seen else red, then why */
function sayLook(ansi: JshCli.RunArg["api"]["ansi"], { pair: [a, b], sees, reason }: Look) {
  const arrow = `${sees ? ansi.GreenBright : ansi.Red}→`; // `↛` renders too wide
  return `${ansi.White}${a} ${arrow}${ansi.Reset} ${ansi.White}${b} ${ansi.GreenBright}${reason}${ansi.Reset}`;
}

/** The rays a verdict needed by key, at the heights the worker tested */
function raysOf({ pair: [a, b], x }: Look): [string, Polyline][] {
  if (x?.settled !== "lines") return [];
  const needed = x.sees ? x.lines.slice(0, x.lines.findIndex((line) => line.hit === null) + 1) : x.lines;
  return needed.map(({ from, to, hit }, k) => {
    const key = `watch-debug/${a}>${b}/${k}`;
    const end = hit ?? to;
    // so a stopped ray ends on what stopped it
    const t =
      hit === null ? 1 : Math.hypot(end.x - from.x, end.y - from.y) / (Math.hypot(to.x - from.x, to.y - from.y) || 1);
    const polyline: Polyline = {
      points: [
        [from.x, from.y, x.eye],
        [end.x, end.y, x.eye + (x.top - x.eye) * t],
      ],
      // amber where low cover stopped one, yet another got over it
      color: hit === null ? "#40d080" : hit.kind === "low" && x.sees ? "#f0a030" : "#e04040",
      ...rayStyle,
    };
    return [key, polyline];
  });
}

/** One pair's verdict: whether the first sees the second, why, and the worker's account if it was asked */
type Look = { pair: [string, string]; sees: boolean; reason: string; x: null | Explained };
/** A debug polyline */
type Polyline = Parameters<JshCli.WorldState["debug"]["setPolyline"]>[1];
/** The worker's `explain` answer */
type Explained = Extract<WW.SpotAnswer, { lines: unknown }>;

/** What settled a verdict, tersely */
function reasonOf(x: Explained, ansi: JshCli.RunArg["api"]["ansi"]) {
  const pair = (x.pair ?? ["?", "?"]).join(" ");
  switch (x.settled) {
    case "rooms":
      return "room out of view";
    case "never":
      return "spots never";
    case "always":
      return `always ${pair}`;
    case "may":
      return `may ${pair}`;
    case "lines": {
      const kind = x.lines[0]?.hit?.kind;
      if (x.sees === false) return kind === "low" ? "crouched behind cover" : `blocked by ${kind ?? "?"}`;
      // rays go to the centre, then right, then left
      const clear = x.lines.findIndex((line) => line.hit === null);
      const partial = x.lines.slice(0, clear).some((line) => line.hit?.kind === "low");
      return `ray ${["direct", "right", "left"][clear]}${partial ? ` ${ansi.Orange}partial${ansi.GreenBright}` : ""}`;
    }
  }
}

/** Game seconds between looks whilst no rays are drawn: as quick as anyone would notice */
/** Rays as `sense --debug` draws them: thin, faint, with small discs */
const rayStyle = { width: 0.008, opacity: 0.5, discRadius: 0.03 };

/**
 * `spots show`: draws the map's spots in the World whilst its overlay is on (debug menu, overlay, spots), an icon
 * per kind. Each is coloured by sight from the player, kept up as they move and doors change (idempotent)
 */
function showSpots(w: JshCli.WorldState, show: boolean) {
  if (show === false) {
    w.e.keyedListener.delete(overlayKey);
    w.e.keyedTick.delete(overlayKey);
    w.spots.draw([]);
    w.view.forceUpdate();
    return;
  }
  /** What was drawn: the spots, as of which map and files, then whose sight, from where */
  const drawn = { spots: "", from: "", at: null as null | Geom.VectJson, theme: "" };
  /** The spots as drawn: a remounted mesh, e.g. on its HMR, starts empty */
  const spotsKey = () => `${w.mapKey} ${w.gmsHash} ${getSpotsRev()} ${w.spots.iconsInst?.uuid}`;
  let [busy, again] = [false, false];

  /** Redraws what has changed, one query at a time */
  async function sync() {
    if (busy) return void (again = true);
    busy = true;
    try {
      // listed whilst hidden too, else the menu's toggle stays greyed out
      const key = spotsKey();
      if (drawn.spots !== key) {
        const [all] = await spotQueryDetached(w, [{ q: "list" }]);
        if (Array.isArray(all)) w.spots.draw(all.map((spot) => toDraw(w, spot)));
        drawn.spots = key;
      }
      if (w.spots.shown === false) return;
      const from = w.n[w.player.key] === undefined ? null : w.player.key;
      const [view] = from === null ? [null] : await spotQueryDetached(w, [{ q: "view", from }]);
      const ink = inkOf(w);
      const colors =
        view == null || !("view" in view)
          ? null
          : Object.fromEntries(Object.entries(view.view).map(([key, how]) => [key, ink[how]]));
      w.spots.colour(colors);
      drawn.from = from ?? "";
      drawn.theme = w.themeKey;
      drawn.at = from === null ? null : { ...w.n[from].point };
      w.view.forceUpdate();
    } finally {
      busy = false;
      if (again) (again = false), void sync();
    }
  }

  w.e.addKeyedListener(overlayKey, (e, w) => {
    // the rooms beyond fade out first, their spots in the colours they had
    if (e.key === "door-closed") return void setTimeout(() => void sync(), roomFadeOutMs);
    const player = (e.key === "enter-room" || e.key === "spawned") && e.npcKey === w.player.key;
    if (redrawOn.has(e.key) || player) void sync();
  });
  // moved far enough, the spot files remade, or the theme changed
  w.e.addKeyedTick(overlayKey, (w) => {
    if (busy) return;
    if (drawn.spots !== spotsKey()) return void sync();
    if (w.spots.shown === false) return;
    const at = drawn.at;
    const npc = drawn.from === "" ? undefined : w.n[drawn.from];
    if (drawn.theme !== w.themeKey) void sync();
    else if (at !== null && npc !== undefined && npc.distanceTo(at) >= overlayStep) void sync();
  });
  void sync();
}

/** `spots auto`: nothing until the overlay is turned on, then `spots show` (idempotent) */
function autoSpots(w: JshCli.WorldState) {
  w.e.addKeyedListener(autoKey, (e, w) => {
    if (e.key === "spots-overlay" && e.shown === true) showSpots(w, true);
  });
  if (w.spots.shown === true) showSpots(w, true); // left on
}

const overlayKey = "spot-overlay";
const autoKey = "spot-overlay-auto";
/** Events after which the overlay is coloured afresh. The load's last steps among them, else it waits on a move */
const redrawOn = new Set<string>(["spots-overlay", "set-player", "door-opening", "map-settled", "npcs-restored"]);
/** Milliseconds a room takes to fade out, on the wall clock: `ROOM_FADE_OUT_SECS` in `fade-rooms` */
const roomFadeOutMs = 600;
/** Metres the player walks before the overlay redraws */
const overlayStep = 0.5;

/** How each `view` answer is coloured, by theme: muted on a dark floor, mid tones on a light one */
const howInk: Record<"dark" | "light", Record<WW.SpotHow, string>> = {
  dark: { own: "#5b8cff", always: "#2f9a60", may: "#a89a30", shut: "#ffffff", never: "#666" },
  light: { own: "#1d4ed8", always: "#3cc870", may: "#f0b820", shut: "#ffffff", never: "#444" },
};
const inkOf = (w: JshCli.WorldState) => howInk[w.themeKey === "light-theme" ? "light" : "dark"];

/**
 * A spot as the overlay draws it: a doable's icon by its decor's `do`, raised to its height, e.g. on a seat.
 * A door spot's atop its door. A wall's is its arrow alone
 */
function toDraw(w: JshCli.WorldState, spot: WW.SpotJson) {
  const meta = spot.kind === "doable" ? w.decor.byKey[spot.decorKey ?? ""]?.meta : undefined;
  const icon = spot.kind !== "doable" ? spot.kind : meta?.do === "sit" || meta?.do === "lie" ? meta.do : "do";
  const lift = spot.kind === "door" ? wallHeight : (meta?.y ?? 0);
  /** Cover, seats and beds are drawn without an arrow */
  const facing = spot.kind === "cover" || icon === "sit" || icon === "lie" ? undefined : spot.facing;
  const img = `icon--spot-${icon}`;
  return { ...spot, facing, img, color: spotKindInk[spot.kind], lift, iconHidden: spot.kind === "wall" };
}

/** `a,b,c` as a list, e.g. `room:g0r1,g0r2`: see `listOf` */
const csv = (x: undefined | string) => (x === undefined ? undefined : listOf(x));

/** An answer, unless it is an error, which is thrown */
function answered(answer: undefined | WW.SpotAnswer) {
  if (answer !== null && answer !== undefined && "error" in answer) throw Error(answer.error);
  return answer;
}
