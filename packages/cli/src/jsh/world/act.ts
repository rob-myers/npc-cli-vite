import { scare, standUp } from "@npc-cli/ui__world/actions";
import { npcFxKinds } from "@npc-cli/ui__world/const.npc";
import { type GraphEntry, GraphEntrySchema, type GraphNode } from "@npc-cli/ui__world/scenario.schema";
import { spotKeyRe } from "@npc-cli/ui__world/spot.schema";
import { Task } from "@npc-cli/util";
import { Vect } from "@npc-cli/util/geom";
import { listOf } from "@npc-cli/util/legacy/generic";
import { graphs } from "./graph";
import { isSpot, perceive, spotQuery } from "./perception.main";
import { isPaused, npcQuery, parkedNow, requestDetached, roomOthers } from "./plan.main";
import { padded, parked } from "./pred";
import * as scp017 from "./scp/scp-017";
import * as scp035 from "./scp/scp-035";
import * as scp049 from "./scp/scp-049";
import * as scp096 from "./scp/scp-096";
import * as scp106 from "./scp/scp-106";
import * as scp173 from "./scp/scp-173";
import * as scp457 from "./scp/scp-457";
import * as scp610 from "./scp/scp-610";
import * as scp650 from "./scp/scp-650";
import * as scp682 from "./scp/scp-682";
import * as scp1000 from "./scp/scp-1000";
import { drawSquad, planSquad } from "./squad";

/**
 * An npc acting on the spots about them, until done or killed — see `docs/acts.md`.
 * `from` names npcs, comma-separated. `rooms` limits the spots, else the whole map.
 * Npc first, a verb takes its main option as `<verb>:<value>`. `follow`, `park`, `pad` and `squad` take several npcs
 *
 * ```sh
 * act count rob to:10
 * act face rob wall
 * act hide cal from:rob away:6 prefer:cover,corner
 * act avoid cal from:rob
 * act cal avoid:rob away:3
 * act rob count:10
 * act park rob kate
 * act pad kate by:1
 * act pad kate rob walls:0.3 npcs:1
 * act kate nudge:rob
 * act kate follow:rob
 * act kate follow:rob fast gap:2
 * act kate will follow:rob to:$( pick 1 )
 * pick | act kate will follow:rob
 * act squad to:$( pick 3 ) mtf-{0..2}
 * pick meta.floor | act squad $( picked )
 * act kate enter:portal-0
 * act kate exit
 * act kate exit:portal-1
 * act link portal-{0..2}
 * act unlink portal-{0..1}
 * act kill vic clip:die_side
 * act revive vic
 * act stand kate
 * act scp-017 attack:kate
 * act d-0 attack:kate
 * act scp-049 attack:kate
 * act scp-049-2a attack:kate
 * act scp-096 attack:kate
 * act scp-106 attack:kate
 * act scp-173 attack:kate
 * act scp-457 attack:kate
 * act scp-610 attack:kate
 * act scp-650 attack:kate
 * act scp-1000 attack:kate
 * act scp-682 attack:kate
 * act mtf-0 mimic:mtf-2
 * act as:ghost scp-1471
 * act as:phantom scp-1471
 * act mtf-0 mimic:scp-1000 secs:0.5
 * act scp-682 push:d-0
 * act scp-682 push:d-0 wait
 * act scp-682 push:d-0 by:2
 * act scp-682 deck:d-0
 * act kate scare:rob
 * act scp-106 pull:kate
 * act scp-106 pull:kate smooth
 * act kate pull:rob carefully
 * act rob touch:kate
 * act patrol test-patrol npc:guard-0 watch:rob
 * act patrol cycle:$( pick 4 ) npcs:$( [] guard-{0..1} ) say:""
 * ```
 */
export async function act(ct: JshCli.RunArg) {
  const { verb, npcKey, args } = parseAct(ct.args);
  const found = verb === undefined ? undefined : verbs[verb];
  if (verb === undefined || found === undefined) {
    const names = Object.keys(verbs).join(",");
    throw Error(`usage: act {${names}} <npc> …, or act <npc> {${names}}:<value> …`);
  }
  if (ct.args.some((arg) => arg.endsWith(":") && verbOf(arg.slice(0, -1)) === verb))
    throw Error(`unexpected empty param for ${verb}`);
  if (npcKey === undefined && !npclessVerbs.has(verb)) {
    const usage = Object.hasOwn(shorthands, verb) ? `act ${verb}:<value> <npc>` : `act ${verb} <npc>`;
    throw Error(`${verb}: expected an npc to do it, i.e. \`${usage}\``);
  }
  // several, as `rob kate` or `rob,kate`: its options are `key:value`
  const several = severalVerbs.has(verb) ? args.filter(isBareWord) : [];
  const npcKeys = [...(npcKey === undefined ? [] : [npcKey]), ...several].flatMap(listOf);
  const opts = args.filter((arg) => several.includes(arg) === false);
  if (npcKeys.length > 1 && !severalVerbs.has(verb) && !npclessVerbs.has(verb)) throw Error(`${verb}: one npc only`);
  if (npclessVerbs.has(verb) === false) for (const key of npcKeys) ct.w.npc.get(key);
  ct.api.meta.stack.push(verb); // an error then names it, e.g. `act: hide: …`
  // its waits run down only whilst it runs
  const task = new Task(
    () => ct.api.isRunning() === false,
    () => 1000 * ct.w.gameTime.now(),
  );
  /** Aborted with a pause or kill, as World work it started stops, e.g. a mask passing */
  const stops = new Set<AbortController>();
  const rejectAll = (e: Error) => {
    npcKeys.forEach((key) => ct.w.n[key]?.rejectAll(e));
    stops.forEach((stop) => stop.abort(e));
  };
  const handlers = ct.api.handleStatus({
    cleanup: () => (task.cancel(), rejectAll(Error("killed"))),
    // paused by more than the World, which holds them itself, they stop, to go on once resumed
    onSuspend: () => (ct.api.isHeldOnlyBy("world") === false && rejectAll(Error("paused")), true),
  });
  try {
    await task.run(() =>
      found({ ct, npcKey: npcKeys[0] ?? "", npcKeys, task, stops }, ct.api.jsArg(opts) as Opts, opts),
    );
  } finally {
    handlers.dispose();
  }
}

/** `act <verb> <npc> …` or `act <verb>:<value> <npc> …`, else `act <npc> <verb>:<value> …`, as the args that verb takes */
function parseAct([first, ...rest]: string[]) {
  if (first !== undefined && npclessVerbs.has(first)) return { verb: first, npcKey: undefined, args: rest };
  // as `act as:ghost rob`: the verb with its value, then the doer
  if (first?.includes(":") === true) {
    const [verb, value] = [verbOf(first.slice(0, first.indexOf(":"))), first.slice(first.indexOf(":") + 1)];
    if (Object.hasOwn(shorthands, verb)) return { verb, ...withDoer(rest, shorthands[verb](value)) };
  }
  if (first !== undefined && Object.hasOwn(verbs, verbOf(first))) return { verb: verbOf(first), ...withDoer(rest) };
  // as `act scp-682 push d-0`: the doer, then the verb
  if (rest[0] !== undefined && Object.hasOwn(verbs, verbOf(rest[0])))
    return { verb: verbOf(rest[0]), npcKey: first, args: rest.slice(1) };
  for (const [i, arg] of rest.entries()) {
    const [verb, value] = [verbOf(arg.slice(0, arg.indexOf(":"))), arg.slice(arg.indexOf(":") + 1)];
    if (arg.includes(":") && Object.hasOwn(shorthands, verb)) {
      return { verb, npcKey: first, args: [...shorthands[verb](value), ...rest.toSpliced(i, 1)] };
    }
  }
  return { verb: undefined, npcKey: first, args: rest };
}

/** The doer is the first bare word, e.g. `mtf-0` in `act squad to:[1,2] mtf-0` */
function withDoer(words: string[], args: string[] = []) {
  const i = words.findIndex(isBareWord);
  return { npcKey: words[i], args: [...args, ...(i === -1 ? words : words.toSpliced(i, 1))] };
}

/** Neither `key:value` nor a flag, e.g. `--debug` */
const isBareWord = (word: string) => word.includes(":") === false && word.startsWith("--") === false;

/** A verb by any of its names: `oust` is `pull`, `shove` is `push` */
function verbOf(word: string) {
  return verbAliases[word] ?? word;
}

/** Old names of verbs, still taken */
const verbAliases: Record<string, string> = { oust: "pull", shove: "push" };

/** `act <npc> <verb>:<value>`: the args each verb takes `value` as */
const shorthands: Record<string, (value: string) => string[]> = {
  as: (value) => [`as:${value}`],
  attack: (value) => [`at:${value}`],
  avoid: (value) => [`from:${value}`],
  count: (value) => [`to:${value}`],
  deck: (value) => [`at:${value}`],
  scare: (value) => [`at:${value}`],
  enter: (value) => [`at:${value}`],
  exit: (value) => [`at:${value}`],
  face: (value) => [value],
  follow: (value) => [`at:${value}`],
  hide: (value) => [`from:${value}`],
  mimic: (value) => [`as:${value}`],
  nudge: (value) => [`from:${value}`],
  pull: (value) => [`at:${value}`],
  push: (value) => [`at:${value}`],
  touch: (value) => [`at:${value}`],
};

/** Verbs taking several npcs, planned together */
const severalVerbs = new Set(["follow", "park", "pad", "squad"]);
/** Verbs taking no npc first: their args are their own, and they add those they act with to `npcKeys` */
const npclessVerbs = new Set(["link", "patrol", "unlink"]);

/** What a verb runs with: its npc (the first of `npcKeys`), and a game-time task a kill cancels */
type Ctx = { ct: JshCli.RunArg; npcKey: string; npcKeys: string[]; task: Task; stops: Set<AbortController> };
type Opts = Record<string, undefined | string | number | boolean | unknown[]>;
type Verb = (ctx: Ctx, opts: Opts, args: string[]) => Promise<void>;

const verbs: Record<string, Verb> = {
  /**
   * `[from:<n>] [to:<n>] [every:<secs>] [down]`: says each number from `from` to `to`, `every` game seconds apart.
   * By default 1 to 10, a second apart. `from` alone counts down to 1, as does `down` from `to`
   */
  async count(ctx, opts) {
    const [from, to] =
      opts.from !== undefined
        ? [Number(opts.from), Number(opts.to ?? 1)]
        : opts.down === true
          ? [Number(opts.to ?? 10), 1]
          : [1, Number(opts.to ?? 10)];
    const step = from <= to ? 1 : -1;
    for (let i = from; i !== to + step; i += step) {
      ctx.ct.w.speech.say(ctx.npcKey, `${i}`);
      await waitSecs(ctx, Number(opts.every ?? 1));
    }
  },
  /** `wall`, towards their spot's nearest occluder; else an npc or a spot key */
  async face(ctx, _, [at]) {
    const point = at === undefined ? null : at === "wall" ? await wallPoint(ctx) : await facingPoint(ctx, at);
    if (point === null) throw Error(`${at ?? "nothing"}: not wall, npc or spot`);
    const npc = ctx.ct.w.npc.get(ctx.npcKey);
    await resumable(ctx, () => npc.look({ at: point }));
  },
  /**
   * `<graph> [npc:<key>] [npcs:<keys>] [watch:<keys>]`, else `path:` or `cycle:` points: they walk its closed walk, looking about at each node.
   * Those absent are spawned. A sighting emits `guard-spotted`, then they halt and say `say`, unless it is empty
   */
  async patrol(ctx, opts, args) {
    const { ct } = ctx;
    const [cycle, path] = [opts.cycle, opts.path];
    const points = Array.isArray(cycle) ? cycle : Array.isArray(path) ? path : undefined;
    const positional = args.filter((arg) => arg.includes(":") === false);
    const name = points === undefined ? positional.shift() : undefined;
    if (points === undefined && name === undefined)
      throw Error("expected a graph's name, else path:<points> or cycle:<points>");
    if (positional.length > 0) throw Error(`unexpected ${positional.join(" ")}: npc:<key> or npcs:<keys>`);
    const graph =
      points === undefined
        ? await settled(ctx, graphs.find(ct, name))
        : await settled(ctx, unsavedGraph(ct, points, Array.isArray(cycle)));
    ctx.npcKeys.push(...(keysOf(opts.npcs ?? opts.npc) ?? ["guard-0"]));
    const stop = {
      secs: Number(opts.secs ?? 2),
      lookSecs: Number(opts.lookSecs ?? 2),
      lookDeg: Number(opts.lookDeg ?? 60),
    };
    const route = await settled(ctx, routeOf(ct, graph, stop));
    const guards = startsOf(ct.w, route, ctx.npcKeys.length).map((start, i) => ({ key: ctx.npcKeys[i], ...start }));
    await settled(ctx, Promise.all(guards.map((g, i) => postGuard(ctx, g, i))));
    const say = typeof opts.say === "string" ? opts.say : "Halt!";
    await walkPatrol(ctx, { key: graph.key, watch: keysOf(opts.watch) ?? [], say }, route, guards);
  },
  /** As `avoid`, judged by every spot they will be at, their room's doors open: they open one going in, or stand by one */
  hide: (ctx, opts) => hideFrom(ctx, opts, true),
  /**
   * `from:<npcs> [prefer:<kinds>] [away:<m>]`: to a spot none of them sees, `away` metres from them if one is.
   * Spots others stand at or head for are skipped. Already unseen, they stay put, else they get up first.
   * Blocked, they try another. Seen on arrival, it fails saying why
   */
  avoid: (ctx, opts) => hideFrom(ctx, opts, false),
  /** `[from:<npc|point>] [by:<m>]`: `by` metres (0.5) away from `from`, else a random way, slid along the navmesh */
  async nudge(ctx, opts) {
    const { w } = ctx.ct;
    const npc = w.npc.get(ctx.npcKey);
    const by = Number(opts.by ?? 0.5);
    const delta = Vect.from(npc.point)
      .sub(nudgeFrom(ctx, opts.from, by))
      .normalize(by);
    const op = {
      key: "nudge",
      npc: npcQuery(w, npc),
      to: { x: npc.point.x + delta.x, y: npc.point.y + delta.y },
    } as const;
    const to = await settled(ctx, requestDetached(w, op));
    if (to === null || npc.distanceTo(to) < nudgeMinMove) return; // backed against something
    await goTo(ctx, to);
  },
  /**
   * `as:ghost` or `as:phantom`, e.g. `act as:ghost rob`: until killed, they look a ghost, which shots pass through.
   * A phantom is crowdless too: the crowd, `sidestep`, `separate` and `dodgem` ignore it, and it them
   */
  async as(ctx, opts) {
    const kind = String(opts.as ?? "");
    if (kind !== "ghost" && kind !== "phantom") throw Error("expected as:ghost or as:phantom");
    const { w } = ctx.ct;
    const npc = w.npc.get(ctx.npcKey);
    /** Their own look and crowd, given back once killed */
    const own = {
      fx: npcFxKinds[npc.fxKind?.value ?? 0] ?? "none",
      amount: npc.fxAmount.value,
      crowdless: npc.crowdless,
    };
    npc.setFx("ghost");
    npc.setCrowdless(own.crowdless || kind === "phantom");
    try {
      await ctx.task.until(() => false);
    } finally {
      if (w.n[npc.key] === npc) {
        npc.setFx(own.fx, own.amount);
        npc.setCrowdless(own.crowdless);
      }
    }
  },
  /**
   * `as:<npc or skin> [secs:<s>]`: a disguise. They take on its look over `secs` (1), and from halfway its clips.
   * Killed, they ease back. No npc need wear the skin
   */
  async mimic(ctx, opts) {
    const { w } = ctx.ct;
    const as = String(opts.as ?? "");
    const found = w.npc.findSkinKey(as); // the default skin if none matches
    const skinKey = w.n[as]?.skinKey ?? (as !== "" && found.startsWith(as) ? found : null);
    if (skinKey == null) throw Error(`${as}: no such npc or skin`);
    const npc = w.npc.get(ctx.npcKey);
    const rate = 1 / (typeof opts.secs === "number" && opts.secs > 0 ? opts.secs : 1);
    const form = w.e.formOf(skinKey, { remap: w.n[as]?.skinRemap }); // their remap too
    const tickKey = `mimic ${npc.key}`;
    /** How far mimicked, `0` to `1`, and which way it goes */
    const s = { u: 0, way: 1, at: w.gameTime.now() };
    const tick = () => {
      const now = w.gameTime.now();
      s.u = Math.min(1, Math.max(0, s.u + s.way * rate * (now - s.at)));
      s.at = now;
      if (w.n[npc.key] === npc && (s.way > 0 || s.u > 0)) return w.e.morph(npc.key, form, s.u * s.u * (3 - 2 * s.u));
      if (w.e.keyedTick.get(tickKey) === tick) w.e.keyedTick.delete(tickKey); // else a newer mimic's
      if (w.n[npc.key] === npc) w.e.morph(npc.key, null);
    };
    w.e.addKeyedTick(tickKey, tick);
    // killed, they ease back on the World's ticks, so it never waits on a pause
    await ctx.task.until(() => false).finally(() => (s.way = -1));
  },
  /** `at:<portalKey>`: walks into the portal and down the corridor beyond, where they wait */
  async enter(ctx, opts) {
    if (typeof opts.at !== "string") throw Error("expected at:<portalKey>");
    const at = opts.at;
    await resumable(ctx, (signal) => ctx.ct.w.e.enterPortal({ npcKey: ctx.npcKey, at, signal }));
  },
  /** `[at:<portalKey>]`: walks out of the pocket, by the portal they went in by, else one linked to it */
  async exit(ctx, opts) {
    const at = typeof opts.at === "string" ? opts.at : undefined;
    await resumable(ctx, (signal) => ctx.ct.w.e.exitPortal({ npcKey: ctx.npcKey, at, signal }));
  },
  /**
   * `at:<npcKey> [fast] [gap:<m>] [to:<point>]`: they walk after them in single file, each `gap` behind the one ahead, until killed.
   * With `to` the leader walks there, ending as they arrive or fail.
   * Piped, the leader walks to each point read, and they follow only till a walk ends with no newer point
   */
  async follow(ctx, opts) {
    const leaders = listOf(opts.at);
    if (leaders.length !== 1) throw Error("expected one npc to follow, e.g. `act follow:rob kate guard-0`");
    const gap = opts.gap === undefined ? undefined : Number(opts.gap);
    if (gap !== undefined && !(gap > 0)) throw Error("expected gap:<metres>");
    const { api, w } = ctx.ct;
    const at = w.npc.get(leaders[0]).key;
    const to = (Array.isArray(opts.to) ? opts.to.at(-1) : opts.to) as undefined | JshCli.PointAnyFormat;
    const [followers, fast] = [[...new Set(ctx.npcKeys)], opts.fast === true];
    if (followers.includes(at)) throw Error(`${at}: cannot follow themself`);
    /** Each follows the one ahead until `until()` */
    const followAll = (until: () => boolean) =>
      allOrThrow(
        followers.map((npcKey, i) =>
          resumable(ctx, (signal) => w.e.follow({ npcKey, at: followers[i - 1] ?? at, gap, fast, until, signal })),
        ),
      );
    if (to === undefined && api.isTtyAt(0)) return followAll(() => false);
    ctx.npcKeys.push(at); // a kill stops the leader too
    const lead = (point: JshCli.PointAnyFormat) => resumable(ctx, () => w.e.move({ npcKey: at, to: point }));
    if (to !== undefined) {
      let done = false;
      return allOrThrow([lead(to).finally(() => (done = true)), followAll(() => done)]);
    }
    /** The leader's latest walk, whilst under way */
    let walk: null | Promise<unknown> = null;
    /** The followers' latest run, stopped once its `until` holds */
    let run = { stopped: true };
    /** Every run so far, chained: one promise however many */
    let runs: Promise<void> = Promise.resolve();
    try {
      for (let next: JshCli.PointAnyFormat; (next = await settled(ctx, api.read())) !== api.eof; ) {
        // a newer point overrides it, and a failed walk stops them by the leader
        const own: Promise<unknown> = lead(next)
          .catch(() => {})
          .finally(() => walk === own && (walk = null));
        walk = own;
        if (run.stopped === false) continue;
        const current = { stopped: false };
        run = current;
        runs = allOrThrow([runs, followAll(() => (current.stopped ||= walk === null))]);
      }
    } finally {
      await runs;
    }
  },
  /** `<portalKey> …`: links each portal to every other, both ways */
  async link(ctx, _opts, args) {
    const keys = args.flatMap(listOf);
    if (keys.length < 2) throw Error("expected two or more portals");
    ctx.ct.w.portals.link(keys);
  },
  /** `[clip:<clip>]`: falls dead at once by `clip`, a death clip, e.g. `die_side`, else as if shot in the chest */
  async kill(ctx, opts) {
    const { w } = ctx.ct;
    const clip = opts.clip === undefined ? undefined : String(opts.clip);
    if (clip !== undefined && !(clip.startsWith("die_") && clip in w.npc.clips)) throw Error(`${clip}: no such death`);
    w.npc.get(ctx.npcKey).kill(clip as Parameters<JshCli.Npc["kill"]>[0]);
  },
  /** `<portalKey> …`: unlinks those named from each other, else one from all it is linked to */
  async unlink(ctx, _opts, args) {
    const keys = args.flatMap(listOf);
    if (keys.length === 0) throw Error("expected a portal");
    ctx.ct.w.portals.unlink(keys);
  },
  /** Dead or unconscious, they get up */
  async revive(ctx) {
    ctx.ct.w.npc.get(ctx.npcKey).revive();
  },
  /** Sat, they spring up off the seat, else get up as a fade does. Lain, they get up */
  async stand(ctx) {
    await standUp(ctx.ct.w, ctx.ct.w.npc.get(ctx.npcKey));
  },
  /**
   * `at:<npcKey>`: an SCP's own attack. The mask's wearer passes it on, else it goes by their skin.
   * - scp-017 leaps onto `at` and becomes them, then darkens, and they are gone.
   * - scp-035's mask passes to `at`, who shoves its old host dead.
   * - scp-049 touches `at`, who dies and rises a 049-2.
   * - scp-049-2 claws them.
   * - scp-096 screams, sprints at them and mauls them dead.
   * - scp-106 slashes them, shoves them into a portal and follows, then comes out of another.
   * - scp-173 is at once before them, their neck snapped: held up dead, they drop once it moves or `act` is killed.
   * - scp-457 seizes them by the arms, setting them alight: they run flailing, fall dead and are left charred.
   * - scp-610 holds them and breathes into their face: they break free, stagger clawing at themselves, then become as it is.
   * - scp-650 is at once behind them, frozen in the wind-up of an attack it never makes.
   * - scp-1000 and scp-682 grip them and lay a palm on their forehead: they shudder, then it shoves them off.
   *
   * Paused before it lands, they let go, and begin again once resumed. The engulf runs on
   */
  async attack(ctx, opts) {
    if (typeof opts.at !== "string") throw Error("expected at:<npcKey>");
    const { w } = ctx.ct;
    const at = w.npc.get(opts.at).key;
    if (scp035.wearsMask(w.npc.get(ctx.npcKey))) return passMask(ctx, at);
    const skinKey = w.npc.get(ctx.npcKey).skinKey ?? "";
    if (skinKey === "scp-017") {
      await settled(ctx, scp017.engulf(w, { npcKey: ctx.npcKey, at }));
      return;
    }
    const run = attacks[skinKey];
    if (run === undefined) throw Error(`${skinKey}: no attack`);
    ctx.npcKeys.push(at); // so a pause or kill stops them too
    await resumable(ctx, (signal) => run(w, { npcKey: ctx.npcKey, at, signal }));
  },
  /**
   * `at:<npcKey> [by:<m>] [smooth]`: walks up and pulls `at` its way, else off their seat, bed or doable onto the floor, stumbling.
   * Standing, `by` metres (0.7). Sat or lying, `by` more once up. `smooth` (alias `careful`, `carefully`) never pulls them onto the floor:
   * lying, it gets them up without flailing, and sat it fades them off rather than tip them.
   * Paused or killed as it walks up, it stops. The pull plays out
   */
  async pull(ctx, opts) {
    if (typeof opts.at !== "string") throw Error("expected at:<npcKey>");
    const { w } = ctx.ct;
    const at = w.npc.get(opts.at).key;
    ctx.npcKeys.push(at); // so a pause or kill stops them too
    const smooth = opts.smooth === true || opts.careful === true || opts.carefully === true;
    const by = opts.by === undefined ? undefined : Number(opts.by);
    if (by !== undefined && !(by > 0)) throw Error("expected by:<metres>");
    await resumable(ctx, (signal) => w.e.pull({ npcKey: ctx.npcKey, at, by, smooth, signal }));
  },
  /** `at:<npcKey> [by:<m>] [wait]`: walks up and pushes `at` away, `by` metres (1). Ends as it lands, else `wait` for its effect */
  async push(ctx, opts) {
    await shoveAt(ctx, opts, false);
  },
  /** `at:<npcKey> [by:<m>] [wait]`: as `push`, but knocks `at` over alive, decked */
  async deck(ctx, opts) {
    await shoveAt(ctx, opts, true);
  },
  /** `at:<npcKey>`: scares them. Sat or lying they fade to stand off it, then they face it and cower a while. Paused, it begins again once resumed */
  async scare(ctx, opts) {
    if (typeof opts.at !== "string") throw Error("expected at:<npcKey>");
    const { w } = ctx.ct;
    const victim = w.npc.get(opts.at);
    ctx.npcKeys.push(victim.key); // so a pause or kill stops them too
    const by = w.npc.get(ctx.npcKey);
    await resumable(ctx, (signal) => scare(w, by, victim, { signal }));
  },
  /** `at:<npcKey>`: walks up to `at`, or beside them sat or lying, and lays a palm on their face, harmlessly. scp-049's touch is its attack */
  async touch(ctx, opts, args) {
    if (typeof opts.at !== "string") throw Error("expected at:<npcKey>");
    const { w } = ctx.ct;
    if (w.npc.get(ctx.npcKey).skinKey === "scp-049") return verbs.attack(ctx, opts, args);
    const at = w.npc.get(opts.at).key;
    ctx.npcKeys.push(at); // so a pause or kill stops them too
    await resumable(ctx, (signal) => w.e.touchFace({ npcKey: ctx.npcKey, at, signal }));
  },
  /**
   * `[walls:<m>] [npcs:<m>]`: where there is room to walk right round them, from walls and doorways, and from others.
   * `by` is `npcs` — see `padBy`
   */
  async pad(ctx, opts) {
    const { w } = ctx.ct;
    const by = padBy(opts);
    // those padded with as much room already stay as they are
    const npcs = ctx.npcKeys
      .map((key) => w.npc.get(key))
      .filter((npc) => {
        const had = padded.get().get(npc.key);
        return had === undefined || had.walls < by.walls || had.npcs < by.npcs;
      });
    if (npcs.length === 0) return;
    const op = { key: "pad", npcs: npcs.map((npc) => npcQuery(w, npc)), others: roomOthers(w, npcs), by } as const;
    const plans = await settled(ctx, requestDetached(w, op));
    await placeAll(ctx, "padded", npcs, plans, async (npc, { at }) => {
      if ((await walkTo(ctx, npc, at)) === false) return false;
      padded.mark(npc.key, by);
      return true;
    });
  },
  /** Against a nearby wall, clear of its corners, the room's doorways and others parked — see `pred.ts`. They back in, strafing */
  async park(ctx) {
    const { w } = ctx.ct;
    // those parked already stay as they are
    const npcs = ctx.npcKeys.map((key) => w.npc.get(key)).filter((npc) => parked.get().has(npc.key) === false);
    if (npcs.length === 0) return;
    const op = { key: "park", npcs: npcs.map((npc) => npcQuery(w, npc)), parked: parkedNow(w) } as const;
    const plans = await settled(ctx, requestDetached(w, op));
    await placeAll(ctx, "parked", npcs, plans, async (npc, { at, facing, seg }) => {
      if ((await backInto(ctx, npc, at, facing)) === false) return false;
      // hurt, they cannot look: they stay facing the way they came
      if (npc.anim.hurt === null) await resumable(ctx, () => npc.look({ at: facing }));
      parked.mark(npc.key, seg);
      return true;
    });
  },
  /**
   * `to:<points>`: they walk to the corners of a regular polygon about each point, else a line to it, heading on together as they near it, to rest at the last.
   * They set off together unless some must wait so none touch. Piped, a newer point overrides the last. `--debug` draws the polygon and routes, and says who waits
   */
  async squad(ctx, opts) {
    const { api, w } = ctx.ct;
    const npcs = [...new Set(ctx.npcKeys)].map((key) => w.npc.get(key));
    /** The newest point's number: one still waiting to set off for an older never does */
    let latest = 0;
    /** Resolves once all are in place, or `passing`, as they near it */
    const moveTo = async (to: JshCli.PointAnyFormat, passing = false) => {
      const current = ++latest;
      const plan = await planSquad(ctx.ct, npcs, to);
      if (current !== latest) return;
      if (opts["--debug"] === true) {
        drawSquad(w, npcs[0].key, plan);
        const waits = npcs.flatMap(({ key }, i) => (plan.waits[i] > 0 ? `${key} waits ${plan.waits[i]}s` : []));
        const clashes = plan.clashes > 0 ? [`pairs that may touch: ${plan.clashes}`] : [];
        api.writeInfo(`squad: ${[...(waits.length > 0 ? waits : ["all together"]), ...clashes].join(", ")}`);
      }
      // all at rest, those who must turn round do so first, as that is no part of the plan
      if (npcs.every((npc) => npc.isMoving() === false)) {
        await settled(ctx, Promise.all(npcs.map((npc, i) => turnRound(ctx, npc, plan.routes[i][1]))));
        if (current !== latest) return;
      }
      const places = plan.routes.map((route, i) => ({ at: route[route.length - 1], wait: plan.waits[i] }));
      let ended = false;
      const placed = placeAll(ctx, "in place", npcs, places, async (npc, { at, wait }) => {
        if (wait > 0) {
          /** Walking already, they stop to wait */
          const paused = w.e.pauseMove(npc.key);
          await waitSecs(ctx, wait).finally(() => paused && w.e.abortPausedMove(npc.key));
        }
        return current !== latest || (await walkTo(ctx, npc, at)) || current !== latest;
      }).finally(() => void (ended = true));
      if (passing === false) return placed;
      /** Metres they have left, on average */
      const left = () => npcs.reduce((sum, npc, i) => sum + npc.distanceTo(places[i].at), 0) / npcs.length;
      await Promise.race([placed, ctx.task.until(() => ended || left() <= squadPassWithin)]);
    };
    const moves = new Set<Promise<void>>();
    try {
      if (opts.to !== undefined) {
        const points = Array.isArray(opts.to) && typeof opts.to[0] !== "number" ? opts.to : [opts.to];
        for (const [i, to] of points.entries()) await moveTo(to as JshCli.PointAnyFormat, i < points.length - 1);
        return;
      }
      if (api.isTtyAt(0)) throw Error("expected to:<points>, or points piped in");
      for (let next: JshCli.PointAnyFormat; (next = await settled(ctx, api.read())) !== api.eof; ) {
        const move: Promise<void> = moveTo(next)
          .catch((e) => void (ctx.task.isCancelled || api.writeError(`squad: ${e instanceof Error ? e.message : e}`)))
          .finally(() => moves.delete(move));
        moves.add(move);
      }
    } finally {
      await Promise.all(moves);
      drawSquad(w, npcs[0].key, null);
    }
  },
};

/** A graph from `path:` or `cycle:` points, unsaved */
async function unsavedGraph(ct: JshCli.RunArg, points: unknown[], cycle: boolean) {
  const { nodes, edges } = await graphs.through(ct, points, cycle);
  return GraphEntrySchema.parse({ key: "", kind: "graph", mapKey: ct.w.mapKey, undirected: true, nodes, edges });
}

type Stop = { secs: number; lookSecs: number; lookDeg: number };

/** The graph's closed walk: each step's node, point and stop, its node's meta over `stop` */
async function routeOf(ct: JshCli.RunArg, graph: GraphEntry, stop: Stop) {
  const at = await graphs.resolve(ct, graph);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const walk = graphs.closedWalk(graph);
  return walk.map((id, i) => {
    const { meta } = byId.get(id) as GraphNode;
    const num = (k: keyof Stop) => (typeof meta[k] === "number" ? (meta[k] as number) : stop[k]);
    return {
      at: at.get(id) as Geom.VectJson,
      stop: { secs: num("secs"), lookSecs: num("lookSecs"), lookDeg: num("lookDeg") },
      /** The walk turns straight back here, so they need not look either side */
      uTurn: walk[(i + walk.length - 1) % walk.length] === walk[(i + 1) % walk.length],
    };
  });
}

type Route = Awaited<ReturnType<typeof routeOf>>;

/**
 * Each guard's start on the route, as far apart in a straight line as can be: the farthest pair of samples first, then
 * each sample farthest from those chosen. One guard starts at the route's start
 */
function startsOf(w: JshCli.WorldState, route: Route, count: number) {
  const pts = route.map((step) => step.at);
  const legs = pts.map((a, i) => ({ a, b: pts[(i + 1) % pts.length], next: (i + 1) % pts.length }));
  const total = legs.reduce((sum, { a, b }) => sum + Vect.distanceBetween(a, b), 0);
  const step = Math.max(guardStartStep, total / guardStartSamples);
  const samples = legs.flatMap(({ a, b, next }) => {
    const n = Math.max(1, Math.ceil(Vect.distanceBetween(a, b) / step));
    return Array.from({ length: n }, (_, j) => ({
      at: { x: a.x + (j / n) * (b.x - a.x), y: a.y + (j / n) * (b.y - a.y) },
      next,
      heading: Math.atan2(b.y - a.y, b.x - a.x),
    }));
  });
  const dist = (i: number, j: number) => Vect.distanceBetween(samples[i].at, samples[j].at);

  const chosen = [0];
  if (count > 1) {
    let far = -1;
    for (let i = 0; i < samples.length; i++)
      for (let j = i + 1; j < samples.length; j++) {
        const d = dist(i, j);
        if (d > far) [chosen[0], chosen[1], far] = [i, j, d];
      }
  }
  /** Each sample's distance to the nearest chosen */
  const nearest = samples.map((_, i) => Math.min(...chosen.map((c) => dist(i, c))));
  while (chosen.length < count) {
    const next = nearest.indexOf(Math.max(...nearest));
    chosen.push(next);
    for (let i = 0; i < samples.length; i++) nearest[i] = Math.min(nearest[i], dist(i, next));
  }

  return chosen.map((i) => {
    const { at, next, heading } = samples[i];
    const found = w.npc.getClosestPoly(at, 0.5);
    return { at: found.success ? { x: found.position[0], y: found.position[2] } : at, next, heading };
  });
}

type GuardStart = ReturnType<typeof startsOf>[number] & { key: string };

/** Spawned at their start in an `mtf` skin facing along the patrol, else walked there */
async function postGuard(ctx: Ctx, g: GuardStart, i: number) {
  const { w } = ctx.ct;
  if (w.n[g.key] === undefined) {
    return void (await w.npc.spawn({ npcKey: g.key, at: g.at, facing: along(g.at, g.heading), as: `mtf-${i % 3}` }));
  }
  if ((await goTo({ ...ctx, npcKey: g.key }, g.at)) === false) throw Error(`${g.key}: blocked from their start`);
}

/**
 * Until killed, each tick: every guard walks, stops, looks left, looks right, or is halted — see `docs/graphs.md`.
 * One loop for all, so a kill or a pause holds them at once
 */
async function walkPatrol(
  ctx: Ctx,
  patrol: { key: string; watch: string[]; say: string },
  route: Route,
  starts: GuardStart[],
) {
  const { ct } = ctx;
  const { w } = ct;
  const pts = route.map((step) => step.at);
  const guards = starts.map((s) => ({
    ...s,
    phase: "walk" as GuardPhase,
    /** Game seconds the phase began */
    since: 0,
    move: null as null | GuardMove,
    /** Who they halted for */
    seen: null as null | string,
    /** By whom they saw, game seconds last seen */
    sightings: new Map<string, number>(),
  }));
  type Guard = (typeof guards)[number];

  const walk = (g: Guard, now: number) => {
    const npc = w.npc.get(g.key);
    const to = pts[g.next];
    g.heading = Math.atan2(to.y - npc.point.y, to.x - npc.point.x);
    const move: GuardMove = { result: undefined, from: { ...npc.point }, at: now };
    w.e.move({ npcKey: g.key, to }).then(
      () => void (move.result = true),
      (e) => void (move.result = e instanceof Error ? (walkEnds[e.message] ?? e) : Error(String(e))),
    );
    [g.phase, g.since, g.move] = ["walk", now, move];
  };
  const advance = (g: Guard) => void (g.next = (g.next + 1) % pts.length);
  const face = (g: Guard, angle: number) => w.n[g.key]?.look({ at: along(w.n[g.key].point, angle) }).catch(noop);

  for (const g of guards) walk(g, w.gameTime.now());
  while (true) {
    await waitSecs(ctx, guardTickSecs);
    const now = w.gameTime.now();
    for (const g of guards) {
      if (w.n[g.key] === undefined) throw Error(`${g.key}: gone`);
      const { stop, uTurn } = route[g.next];
      const look = (stop.lookDeg * Math.PI) / 180;
      switch (g.phase) {
        case "walk": {
          const move = g.move as GuardMove;
          const npc = w.npc.get(g.key);
          if (move.result === undefined) {
            if (now - move.at < stall.secs) break;
            if (npc.distanceTo(move.from) < stall.dist) npc.rejectAll(Error("blocked"));
            [move.from, move.at] = [{ ...npc.point }, now];
          } else if (move.result === "paused" || move.result === "again") {
            walk(g, now);
          } else if (move.result instanceof Error) {
            throw move.result;
          } else if (move.result === false) {
            ct.api.writeInfo(`${g.key}: blocked from point ${g.next}`);
            advance(g);
            walk(g, now);
          } else {
            [g.phase, g.since] = ["stop", now];
            face(g, g.heading);
          }
          break;
        }
        case "stop":
          if (now - g.since >= stop.secs) {
            if (uTurn) advance(g), walk(g, now);
            else ([g.phase, g.since] = ["left", now]), face(g, g.heading + look);
          }
          break;
        case "left":
          if (now - g.since >= stop.lookSecs) ([g.phase, g.since] = ["right", now]), face(g, g.heading - look);
          break;
        case "right":
          if (now - g.since >= stop.lookSecs) advance(g), walk(g, now);
          break;
        case "halt": {
          const seenAt = g.sightings.get(g.seen as string) ?? -Infinity;
          if (now - seenAt > guardLoseSecs) {
            const npc = w.npc.get(g.key);
            g.next = pts.reduce((best, p, i) => (npc.distanceTo(p) < npc.distanceTo(pts[best]) ? i : best), 0);
            g.seen = null;
            walk(g, now);
          }
          break;
        }
      }
    }

    const keys = guards.map((g) => g.key);
    const watched = (patrol.watch.length > 0 ? patrol.watch : [w.player.key]).filter(
      (key): key is string => key !== undefined && w.n[key] !== undefined && keys.includes(key) === false,
    );
    if (watched.length === 0) continue;
    const pairs = keys.flatMap((a) => watched.map((b): [string, string] => [a, b]));
    for (const [key, seen] of await settled(ctx, perceive(ct, pairs, false))) {
      const g = guards[keys.indexOf(key)];
      const fresh = now - (g.sightings.get(seen) ?? -Infinity) > guardLoseSecs;
      g.sightings.set(seen, now);
      if (fresh) w.events.next({ key: "guard-spotted", npcKey: key, seen, graph: patrol.key || null });
      if (patrol.say === "") continue;
      if (g.phase !== "halt") {
        [g.phase, g.since, g.seen] = ["halt", now, seen];
        g.move = null;
        w.npc.get(key).rejectAll(Error("halt"));
        w.speech.say(key, patrol.say, guardSaySecs);
      }
      if (g.seen === seen) w.n[key]?.look({ at: seen }).catch(noop);
    }
  }
}

type GuardPhase = "walk" | "stop" | "left" | "right" | "halt";
/** A move in flight, not awaited: `result` once it ends, and where and when they last made headway */
type GuardMove = { result: undefined | boolean | "paused" | "again" | Error; from: Geom.VectJson; at: number };

/** A metre from `p` at `angle` */
const along = (p: Geom.VectJson, angle: number) => ({ x: p.x + Math.cos(angle), y: p.y + Math.sin(angle) });

const noop = () => {};

/**
 * Each npc to their plan at once, `place` saying whether they got there. Those with none stay where they stand.
 * Once the rest are done, those with none or who fell short are named, e.g. `not parked: kate, rob blocked`
 */
async function placeAll<P>(
  ctx: Ctx,
  done: string,
  npcs: JshCli.Npc[],
  plans: (null | P)[],
  place: (npc: JshCli.Npc, plan: P) => Promise<boolean>,
) {
  const reached = await ctx.task.wait(
    Promise.all(npcs.map((npc, i) => (plans[i] === null ? false : place(npc, plans[i])))),
  );
  const missed = npcs.flatMap((npc, i) =>
    plans[i] === null ? [npc.key] : reached?.[i] === false ? [`${npc.key} blocked`] : [],
  );
  if (missed.length > 0) throw Error(`not ${done}: ${missed.join(", ")}`);
}

/** Walks them to `at` unless they are there already: whether they got there */
async function walkTo(ctx: Ctx, npc: JshCli.Npc, at: Geom.VectJson) {
  return npc.distanceTo(at) <= standConfig.parkMinMove || (await goTo({ ...ctx, npcKey: npc.key }, at));
}

/** Turns them to `at` if it is behind them, as a walk there would begin. Not if they would strafe there, or cannot turn */
async function turnRound(ctx: Ctx, npc: JshCli.Npc, at: undefined | Geom.VectJson) {
  const { w } = ctx.ct;
  const { aim } = npc.anim.face;
  if (at === undefined || aim !== null || npc.anim.strafe.always || npc.anim.hurt !== null) return;
  if (w.npc.npcToDoable[npc.key] != null) return;
  const off = npc.anim.bearingOf(at) - npc.rotation.y;
  if (Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) <= w.npc.config.angle.turnBeforeMove) return;
  await resumable(ctx, () => npc.look({ at }));
}

/** Walks them out in front of `at` unless near it already, turns them to `facing`, then strafes them back in: whether they got there */
async function backInto(ctx: Ctx, npc: JshCli.Npc, at: Geom.VectJson, facing: Geom.VectJson) {
  const { parkBackIn, parkBackInMin, parkMinMove } = standConfig;
  if (npc.distanceTo(at) <= parkMinMove) return true;
  const dir = Vect.from(facing).sub(at).normalize();
  const poly = ctx.ct.w.npc.getClosestPoly(at);
  const room = poly.success ? npc.roomAhead(at, poly.nodeRef, parkBackIn, dir, dir).room - 0.05 : 0;
  // hurt, they cannot turn. With no room in front, they walk straight in
  if (npc.anim.hurt !== null || room < parkBackInMin) return walkTo(ctx, npc, at);
  /** In front of the spot and near it, they turn where they stand */
  const near = dir.dot(Vect.from(npc.point).sub(at)) > 0 && npc.distanceTo(at) <= room + parkBackInMin;
  if (near === false && (await walkTo(ctx, npc, Vect.from(at).addScaled(dir, room))) === false) return false;
  /** Far along their facing, so its bearing holds as they back in */
  const aim = { at: Vect.from(at).addScaled(dir, 100), rate: 1, untilRest: true };
  await resumable(ctx, () => npc.look({ at: aim.at }));
  npc.anim.face.aim = aim;
  try {
    return await goTo({ ...ctx, npcKey: npc.key }, at, true);
  } finally {
    if (npc.anim.face.aim === aim) npc.anim.face.aim = null;
  }
}

/** `pad`'s room from `walls` and from `npcs`, else `by`: each defaults to `standConfig.padClearance` */
function padBy(opts: Opts): { walls: number; npcs: number } {
  const { walls, npcs } = standConfig.padClearance;
  return { walls: Number(opts.walls ?? walls), npcs: Number(opts.npcs ?? opts.by ?? npcs) };
}

/** An npc's point, a point, else one `by` metres from them a random way */
function nudgeFrom(ctx: Ctx, from: unknown, by: number): Geom.VectJson {
  const { w } = ctx.ct;
  if (typeof from === "string") return w.npc.get(from).point;
  if (from !== undefined) return w.helper.parseGroundPoint(from as JshCli.PointAnyFormat);
  const { x, y } = w.npc.get(ctx.npcKey).point;
  const angle = Math.random() * 2 * Math.PI;
  return { x: x + by * Math.cos(angle), y: y + by * Math.sin(angle) };
}

/** Each SCP's own attack, by its skin — see `act attack` */
const attacks: Record<string, (w: JshCli.WorldState, opts: JshCli.TouchOpts) => Promise<void>> = {
  "scp-049": scp049.touch,
  "scp-049-2a": scp049.claw,
  "scp-049-2b": scp049.claw,
  "scp-096": scp096.maul,
  "scp-106": scp106.pocketAttack,
  "scp-173": scp173.snap,
  "scp-457": scp457.ignite,
  "scp-610": scp610.infect,
  "scp-650": scp650.loom,
  "scp-1000": scp1000.transmit,
  "scp-682": scp682.transmit,
};

/** `push` or `deck`: walks up and shoves `opts.at` away, with `deck` knocking them over alive */
async function shoveAt(ctx: Ctx, opts: Opts, deck: boolean) {
  if (typeof opts.at !== "string") throw Error("expected at:<npcKey>");
  const by = opts.by === undefined ? undefined : Number(opts.by);
  if (by !== undefined && !(by > 0)) throw Error("expected by:<metres>");
  const { w } = ctx.ct;
  const at = w.npc.get(opts.at).key;
  const wait = opts.wait === true;
  await resumable(ctx, (signal) => w.e.shove({ npcKey: ctx.npcKey, at, by, deck, wait, signal }));
}

/** Seconds the mask's old host stands brain dead before its new host shoves them dead */
const maskSlackSecs = 2.3;

/** Wearing scp-035's mask, they pass it to `at`, who shoves them dead once brain dead */
async function passMask(ctx: Ctx, at: string) {
  const { w } = ctx.ct;
  ctx.npcKeys.push(at); // so a pause or kill stops their shove too
  await resumable(ctx, (signal) => scp035.mask(w, { npcKey: ctx.npcKey, at, signal }));
  await waitSecs(ctx, maskSlackSecs);
  await resumable(ctx, (signal) => w.e.shove({ npcKey: at, at: ctx.npcKey, kill: true, wait: true, signal }));
}

/** What `promise` resolves, unless the task is cancelled: with no timeout it never gives `undefined` */
const settled = <T>(ctx: Ctx, promise: Promise<T>) => ctx.task.wait(promise) as Promise<T>;

/** What `start` resolves, started again once resumed whenever a pause rejects it. Its `signal` aborts on a pause or kill */
async function resumable<T>(ctx: Ctx, start: (signal: AbortSignal) => Promise<T>): Promise<T> {
  while (true) {
    // paused already, e.g. at once on spawning: too soon for `act`'s pause handler to stop it
    if (ctx.ct.api.isRunning() === false) await ctx.task.wait(ctx.ct.api.awaitResume());
    const stop = new AbortController();
    ctx.stops.add(stop);
    const ended = await settled(
      ctx,
      start(stop.signal).then(
        (value) => ({ value }),
        (e) => (isPaused(e) ? null : Promise.reject(e)),
      ),
    ).finally(() => ctx.stops.delete(stop));
    if (ended !== null) return ended.value;
    await ctx.task.wait(ctx.ct.api.awaitResume());
  }
}

/** `hide` or `avoid`: `strict` judges their whole region, their room's doors open, else the spot alone */
async function hideFrom(ctx: Ctx, opts: Opts, strict: boolean) {
  if ((await seenWhy(ctx, opts, strict)) === null) return;
  await getUp(ctx);
  /** Spots they were blocked from */
  const blocked: string[] = [];
  for (let i = 0; i < hideTries; i++) {
    const spot = await hidingSpot(ctx, opts, blocked, strict);
    if (spot === null) throw Error("no hiding spot");
    if ((await goTo(ctx, spot)) === false) {
      blocked.push(spot.key);
      continue;
    }
    const why = await seenWhy(ctx, opts, strict);
    if (why === null) return;
    throw Error(`seen at ${spot.key}: ${why}`);
  }
  throw Error(`blocked from ${blocked.join(",")}`);
}

/** A spot none of `from` sees, skipping those others nearby stand at or head for. `null` if there is none */
async function hidingSpot(ctx: Ctx, opts: Opts, skip: string[], strict: boolean) {
  const { w } = ctx.ct;
  /** Only those within two doors: hiding spots are tried nearest first */
  const others = w.npc.near.inReach(ctx.npcKey, 2);
  const headed = others.flatMap((npc) => (npc.isMoving() ? [npc.last.dst] : []));
  const taken = await spotQuery(ctx.ct, [
    ...others.map((npc): WW.SpotQuery => ({ q: "of", npc: npc.key })),
    ...headed.map((point): WW.SpotQuery => ({ q: "at", point: { x: point.x, y: point.y } })),
  ]);
  const exclude = taken.filter(isSpot).map((s) => s.key);
  const [spot] = await spotQuery(ctx.ct, [
    {
      q: "hide",
      npc: ctx.npcKey,
      from: fromKeys(ctx, opts),
      rooms: keysOf(opts.rooms),
      prefer: keysOf(opts.prefer),
      exclude: [...exclude, ...skip],
      away: opts.away === undefined ? undefined : Number(opts.away),
      ahead: aheadOf(ctx, opts),
      strict,
    },
  ]);
  return isSpot(spot) ? spot : null;
}

/**
 * Why `from` may see them, or they are within `away` metres, else `null`. By lines from their eyes, as `seen --360`.
 * `strict`, by the lists over every spot they are at, their rooms' doors open, also from where `from` are headed
 */
async function seenWhy(ctx: Ctx, opts: Opts, strict: boolean) {
  const { w } = ctx.ct;
  const npc = w.npc.get(ctx.npcKey);
  const from = fromKeys(ctx, opts);
  const near = from.find((key) => npc.distanceTo(w.n[key].point) < Number(opts.away ?? 0));
  if (near !== undefined) return `within ${opts.away}m of ${near}`;
  if (strict === false) return seenBy(ctx, from);
  const [answer] = await spotQuery(ctx.ct, [{ q: "hidden", npc: ctx.npcKey, from, ahead: aheadOf(ctx, opts) }]);
  if (answer == null || !("hidden" in answer)) return "not answered";
  if (answer.hidden) return null;
  return answer.seen.map(({ spot, metres, by }) => `${by} may see ${spot}, ${metres.toFixed(1)}m off`).join("; ");
}

/** Which of `from` sees them now, and how, whichever way they face: `null` if none */
async function seenBy(ctx: Ctx, from: string[]) {
  const answers = await spotQuery(
    ctx.ct,
    from.map((a): WW.SpotQuery => ({ q: "explain", a, b: ctx.npcKey })),
  );
  for (const [i, x] of answers.entries()) {
    if (x == null || !("lines" in x) || x.sees === false) continue;
    const clear = x.lines.findIndex((line) => line.hit === null);
    return `${from[i]} sees them, ${x.settled === "lines" ? `ray ${["direct", "right", "left"][clear]}` : x.settled}`;
  }
  return null;
}

/** Where any of `from` are walking to */
function aheadOf(ctx: Ctx, opts: Opts) {
  const { w } = ctx.ct;
  return fromKeys(ctx, opts).flatMap((key) =>
    w.n[key].isMoving() ? [{ x: w.n[key].last.dst.x, y: w.n[key].last.dst.y }] : [],
  );
}

/** The npcs `from` names, but this one */
function fromKeys(ctx: Ctx, opts: Opts) {
  const from = keysOf(opts.from);
  if (from === undefined) throw Error("expected from:<npcs>");
  return from.filter((key) => key !== ctx.npcKey && ctx.ct.w.n[key] !== undefined);
}

/** Off a seat or bed as a move off it would (`w.e.stepOff`). A move from there would fade them all the way */
async function getUp(c: Ctx) {
  const { w } = c.ct;
  if (typeof w.npc.npcToDoable[c.npcKey] !== "string") return;
  const npc = w.npc.get(c.npcKey);
  await resumable(c, () => w.e.stepOff(npc, npc.point));
}

/**
 * Walks there, strafing if told, giving up once they stall or are stuck, e.g. blocked by the player. Resolves whether they arrived.
 * Stopped by a pause, they walk on once resumed
 */
async function goTo(ctx: Ctx, at: Geom.VectJson, strafe?: boolean) {
  const { api, w } = ctx.ct;
  const npc = w.npc.get(ctx.npcKey);
  const walk = () =>
    w.e.move({ npcKey: ctx.npcKey, to: { x: at.x, y: at.y }, strafe }).then(
      () => true as const,
      (e) => (e instanceof Error ? walkEnds[e.message] : undefined) ?? Promise.reject(e),
    );
  /** Paused to let someone by, e.g. by `separate`, which is no stall */
  const isHeld = () => w.e.pausedMoves.has(npc.key);
  let move = walk();
  for (let [from, held] = [npc.point, isHeld()]; ; [from, held] = [npc.point, isHeld()]) {
    const arrived = await ctx.task.wait(move, 1000 * stall.secs);
    if (arrived === "again") {
      move = walk();
    } else if (arrived === "paused") {
      await ctx.task.wait(api.awaitResume());
      move = walk();
    } else if (arrived !== undefined) {
      return arrived;
    } else if (held === false && isHeld() === false && npc.distanceTo(from) < stall.dist) {
      npc.rejectAll(Error("blocked"));
      return (await move) === true;
    }
  }
}

/** Waits for every one, then throws the first failure */
async function allOrThrow(promises: Promise<unknown>[]) {
  const failed = (await Promise.allSettled(promises)).find((x) => x.status === "rejected");
  if (failed !== undefined) throw failed.reason;
}

/** Waits game seconds, unless cancelled */
function waitSecs(ctx: Ctx, secs: number) {
  return ctx.task.wait(undefined, 1000 * secs);
}

/** A point a metre from them towards their spot's nearest occluder */
async function wallPoint(ctx: Ctx) {
  const [spot] = await spotQuery(ctx.ct, [{ q: "of", npc: ctx.npcKey }]);
  if (isSpot(spot) === false) return null;
  const { x, y } = ctx.ct.w.npc.get(ctx.npcKey).point;
  return { x: x + Math.cos(spot.wall), y: y + Math.sin(spot.wall) };
}

/** An npc's point, else a spot's: `null` if `at` is neither */
async function facingPoint(ctx: Ctx, at: string): Promise<null | Geom.VectJson> {
  const npc = ctx.ct.w.n[at];
  if (npc !== undefined) return npc.point;
  if (spotKeyRe.test(at) === false) return null;
  const [spot] = await spotQuery(ctx.ct, [{ q: "get", key: at }]);
  return isSpot(spot) ? { x: spot.x, y: spot.y } : null;
}

/** A list from an array or `a,b,c`, e.g. `rooms:g0r1,g0r2`, `npcs:$( [] guard-{0..1} )`: see `listOf` */
const keysOf = (x: Opts[string]) => (Array.isArray(x) || typeof x === "string" ? listOf(x) : undefined);

/** How a walk ends besides arriving, by its error: given up on, stopped by a pause, or cut short by a look and walked again */
const walkEnds: Partial<Record<string, false | "paused" | "again">> = {
  blocked: false,
  locked: false,
  "room full": false,
  stuck: false,
  paused: "paused",
  "look again": "again",
};
/** Below this, a nudge slid short against something is no move at all */
const nudgeMinMove = 0.05;
/** Metres a squad has left, on average, as it heads on to its next point. Any nearer, they would slow */
const squadPassWithin = 0.6;
/** Spots `hide` tries, each it is blocked from skipped, before failing */
const hideTries = 3;
/** Metres between the points along a route where a guard might start, at least */
const guardStartStep = 0.25;
/** At most this many points along a route where a guard might start */
const guardStartSamples = 400;
/** Game seconds between a patrol's ticks: their checks for whom they watch */
const guardTickSecs = 0.25;
/** Game seconds unseen before a halted guard walks on, and before a sighting is told again */
const guardLoseSecs = 3;
/** Seconds a halted guard's words stay over their head */
const guardSaySecs = 3;
/** Under `dist` metres walked in `secs` of game time is a stall */
const stall = { secs: 2, dist: 0.3 };

/**
 * Where `park` and `pad` stand npcs. `as const` is load-bearing: `plan.worker` keeps typed copies
 * of these, and only literal types make a drifted copy a compile error
 */
export const standConfig = {
  /** Below this much of a move, `park` turns them on the spot instead */
  parkMinMove: 0.02,
  /** How far out from the wall `park` turns them round, to back in */
  parkBackIn: 0.8,
  /** Below this much room in front of the spot, `park` walks them straight in */
  parkBackInMin: 0.3,
  /** How far out `park` looks for a wall to stand against */
  parkQueryRange: 2,
  /** How much room `pad` wants round them by default, from walls and doorways, and from others */
  padClearance: { walls: 0.3, npcs: 0.6 },
  /** How far from where they stand `pad` looks for such a spot */
  padQueryRange: 3,
  /** How far clear of a door somebody must stand to be out of the traffic through it */
  doorwayClearance: 0.6,
} as const;
