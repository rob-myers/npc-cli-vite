import { bodyPartPoint, type NpcMarkKey, npcMarkKeys } from "@npc-cli/ui__world/actions";
import { type EyesKey, eyeFrames, npcDims } from "@npc-cli/ui__world/const.both";
import {
  type AmmoKind,
  ammoAliases,
  ammoKinds,
  gunConfig,
  type ItemKind,
  inventoryConfig,
  wallOutset,
} from "@npc-cli/ui__world/const.env";
import {
  agentConfig,
  npcConfig,
  npcFxKinds,
  npcScale,
  type PoseEntry,
  type PoseKey,
  poseConfig,
  skinPartGroups,
  skinParts,
} from "@npc-cli/ui__world/const.npc";
import { mapGroupsOf } from "@npc-cli/ui__world/geomorph";
import { type GunKind, isGunKind, kindReach } from "@npc-cli/ui__world/gun-model";
import { Task } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { isStringInt, keys, listOf } from "@npc-cli/util/legacy/generic";
import { inSight } from "./in-sight";

/**
 * Raises their phaser and targets whoever its line crosses, as the player's raised phaser does.
 * `at` an npc tracks their `part` (default chest) until killed, lowered or replaced, or until either dies.
 * `at` a point turns them to it once. `with:hand` points instead, at an npc or a point, as they walk too.
 * One with no gun points `at` an npc.
 * `tilt` is down, level or up.
 * Several npcs aim alike, the player if none is named. `pose … as:aim` aims once.
 * Piped `{ npcKey, bodyPart? }` without `at`, each re-aims them, e.g. a pick of an npc. Themself is ignored.
 * In follow.aim, the player locks on to each, until a long press of `e` or `f`.
 * See `docs/combat.md`
 * ```sh
 * aim kate
 * pick meta.npc as:'({ meta: { npcKey, bodyPart } }) => ({ npcKey, bodyPart })' | aim $( playerKey )
 * aim at:rob kate &
 * aim at:rob kate part:head &
 * aim at:rob kate with:hand &
 * aim at:$( pick 1 ) kate with:hand &
 * aim at:$( pick 1 ) kate
 * aim kate tilt:down
 * aim at:rob guard-{0..2} &
 * ```
 */
export async function aim({ api, args, w }: JshCli.RunArg, opts?: AimOpts) {
  opts ??= api.jsArg(args, { npc: "npcKey" });
  if (opts.at === undefined) api.setPausable("world", false); // raises whilst paused
  if (opts.with !== undefined && opts.with !== "gun" && opts.with !== "phaser" && opts.with !== "hand")
    throw Error("with: expected gun or hand");
  const npcKeys = namedNpcs({ api, args, w }, opts, { orPlayer: true });
  if (opts.at === undefined && opts.with === undefined && api.isTtyAt(0) === false)
    return aimPiped({ api, w }, npcKeys, opts);
  if (opts.with === "hand" && typeof opts.at !== "string" && !w.helper.isPointAnyFormat(opts.at))
    throw Error("with:hand: expected at:npcKey or a point");
  for (const key of npcKeys) if (pointsAt(w, key, opts) === null) assertGun(w, key);
  await Promise.all(npcKeys.map((npcKey) => aimOrPoint({ api, w }, npcKey, opts)));
}

/** Tracks `opts.at` with their gun, else points at them by hand */
async function aimOrPoint({ api, w }: Pick<JshCli.RunArg, "api" | "w">, npcKey: string, opts: AimOpts) {
  const target = pointsAt(w, npcKey, opts);
  if (target === null) return aimOne({ api, w }, npcKey, opts, true);
  if (target === npcKey) throw Error(`${npcKey}: cannot aim at themself`);
  const npc = w.npc.get(npcKey);
  if (typeof target === "string") return poseUpper(api, w, npc, "point", w.npc.get(target), true, opts.part);
  const { x, y } = w.helper.parseGroundPoint(target);
  const height = w.helper.parse3dHeight(target) ?? npc.position.y + npc.anim.headHeight.y;
  await poseUpper(api, w, npc, "point", { point: { x, y }, y: height }, true);
}

/** Whom or where they point by hand: `with:hand`, or no gun, `at` an npc. Else `null` */
function pointsAt(w: JshCli.RunArg["w"], npcKey: string, opts: AimOpts) {
  if (typeof opts.at === "number" || opts.at === undefined) return null;
  if (typeof opts.at !== "string") return opts.with === "hand" ? opts.at : null;
  return opts.with === "hand" || w.e.gunOf(npcKey) === undefined ? opts.at : null;
}

/** Re-aims `npcKeys` at each `{ npcKey, bodyPart? }` read. An error is written, and reading goes on */
async function aimPiped({ api, w }: Pick<JshCli.RunArg, "api" | "w">, npcKeys: string[], opts: AimOpts) {
  const aiming = new Set<Promise<void>>();
  /** Lowered now: a kill puts their gun back down, though only the first aim raised it */
  const lowered = npcKeys.filter((npcKey) => w.guns.isArmed(npcKey) === false);
  let killed = false;
  const handlers = api.handleStatus({ cleanup: () => void (killed = true) });
  try {
    let datum: unknown;
    while ((datum = await api.read()) !== api.eof) {
      const { npcKey: at, bodyPart: part } = (datum ?? {}) as { npcKey?: unknown; bodyPart?: unknown };
      if (typeof at !== "string") {
        api.writeError("aim: expected { npcKey, bodyPart? }");
        continue;
      }
      for (const npcKey of npcKeys) {
        if (at === npcKey) continue; // e.g. a pick of themself
        const aimAt = { ...opts, at, part: typeof part === "string" ? part : undefined };
        const p = aimOrPoint({ api, w }, npcKey, aimAt)
          .catch((e) => void (killed || api.writeError(`aim: ${e instanceof Error ? e.message : e}`)))
          .finally(() => aiming.delete(p));
        aiming.add(p);
      }
    }
    await Promise.all(aiming);
  } finally {
    handlers.dispose();
    if (killed) for (const npcKey of lowered) if (w.guns.isArmed(npcKey)) w.guns.disarm(npcKey);
  }
}

type AimOpts = {
  npcKey?: string | string[];
  at?: number | string | JshCli.PointAnyFormat;
  part?: string;
  tilt?: number | string;
  with?: string;
};

/** Raises their phaser and targets with it, then aims as `aim` asks: tracking an npc, else once */
async function aimOne({ api, w }: Pick<JshCli.RunArg, "api" | "w">, npcKey: string, opts: AimOpts, track: boolean) {
  const { at } = opts;
  if (at === npcKey) throw Error(`${npcKey}: cannot aim at themself`);
  assertGun(w, npcKey);
  const raised = w.guns.isArmed(npcKey) === false;
  await untilDrawn({ api, w }, npcKey);
  w.npcFocus.target(npcKey);
  if (w.npcFocus.guns.has(npcKey) === false) throw Error(`${npcKey}: cannot aim`);
  if (opts.tilt !== undefined) w.guns.tilt(npcKey, tiltOf(opts.tilt));
  if (typeof at === "string" && w.guns.tooSteep(npcKey, w.npc.get(at).key, opts.part ?? "chest")) {
    const steep = `${npcKey}: too steep to aim at ${at}'s ${opts.part ?? "chest"}: step back`;
    if (track === false) throw Error(steep); // aimed once, e.g. to shoot: it would miss
    api.writeError(`aim: ${steep}`); // tracked anyway: turned to them, the arm drawn in until it can pitch there
  }
  if (typeof at === "string")
    return aimAtPart({ api, w }, npcKey, {
      npcKey: w.npc.get(at).key,
      part: opts.part ?? "chest",
      held: track,
      raised,
    });
  if (at !== undefined)
    await w.npc.get(npcKey).look({ at: typeof at === "number" ? at : w.helper.parseGroundPoint(at) });
}

/** Throws unless they carry a gun */
function assertGun(w: JshCli.RunArg["w"], npcKey: string) {
  if (w.e.gunOf(npcKey) === undefined) throw Error(`${npcKey} carries no gun: give phaser to:${npcKey}, or with:hand`);
}

/** Draws a stowed phaser from the hip, raised once there. A kill throws */
async function untilDrawn({ api, w }: Pick<JshCli.RunArg, "api" | "w">, npcKey: string) {
  if (w.guns.isStowed(npcKey) || w.guns.holstering.has(npcKey)) w.guns.arm(npcKey);
  await killable(api, (task) => task.until(() => w.guns.holstering.has(npcKey) === false));
}

/** A tilt by name, or as its detent: `-1`, `0` or `1` */
function tiltOf(tilt: number | string) {
  const detent =
    typeof tilt === "string" && tilt in tiltByName ? tiltByName[tilt as keyof typeof tiltByName] : Number(tilt);
  if (detent !== -1 && detent !== 0 && detent !== 1) throw Error("tilt: expected down, level or up");
  return detent;
}

const tiltByName = { down: -1, level: 0, up: 1 } as const;

/**
 * Get at most one decor containing a given point.
 * Accounts for height e.g. bunk beds.
 * - opts
 * ```sh
 * at [1.5,4.5]
 * at point:[1.5,4.5]
 * at point:[1.5,2,4.5]
 * at [1.5,4.5]
 * at $( pick 1 )
 * at $( pick 1 as:point )
 * ```
 */
export async function at(
  { api, args, w }: JshCli.RunArg<JshCli.PointAnyFormat>,
  // force so can `at $( pick 1 )` sans throw
  opts: { point?: JshCli.PointAnyFormat } = api.jsArg(args, undefined, { force: true }),
) {
  const point = opts.point ?? api.parseJsArg(args[0]);

  if (!w.helper.isPointAnyFormat(point)) {
    throw Error("expected point");
  }

  const groundPoint = w.helper.parseGroundPoint(point);

  const results = w.decor.queryPoint(groundPoint, {
    restrictByHeight: w.helper.parse3dHeight(point) ?? npcDims.height / 2,
    radius: 1.5 / 2,
  });

  return results[0];
}

export async function* awaitWorld({ api, home: { WORLD_KEY } }: JshCli.RunArg) {
  if (typeof WORLD_KEY !== "string") {
    throw Error("WORLD_KEY not a string");
  }

  yield `${api.ansi.Cyan}awaiting ${api.ansi.White}${WORLD_KEY}`;

  while (api.getCached(WORLD_KEY)?.isReady(api.meta.sessionKey) !== true) {
    await api.sleep(0.05);
  }

  // world commands pause with it and during map changes — see `docs/jsh-pause.md`
  api.setPausable("world", false);
  const w = api.getCached(WORLD_KEY);
  const group = api.pauseGroup("world");
  const listenerKey = `pause:${api.meta.sessionKey}`;
  /** From "map-changing" until the npcs are back */
  let changing = w.isMapChanging();
  const sync = () => (w.disabled === true || changing ? group.pause() : group.resume());

  w.e.addKeyedListener(listenerKey, (e) => {
    if (e.key === "map-changing") {
      changing = true;
    } else if (changing && (e.key === "npcs-restored" || (e.key === "map-settled" && w.client === true))) {
      changing = false;
      api.writeInfo(`loaded map ${api.ansi.White}${w.mapKey}`);
    } else if (e.key !== "disabled" && e.key !== "enabled") {
      return;
    }
    sync();
  });
  group.own(() => w.e.keyedListener.delete(listenerKey));
  sync();
}

/**
 * ```sh
 * close g0d29 g0d30
 * close door:g0d30
 * close doors:['g0d29','g0d30']
 * # held shut: no npc opens it until let go
 * close --hold g0d30
 * close --release g0d30
 * # as rob would, with his access
 * close g0d30 npc:rob
 * close g0d30 as:rob
 * ```
 */
export function close(ct: JshCli.RunArg, opts: DoorActionOpts = ct.api.jsArg(ct.args, doorActionAliases)) {
  doorAction(ct, "close", opts);
}

type DoorActionOpts = {
  all?: boolean;
  door?: Geomorph.GmDoorKey;
  doors?: Geomorph.GmDoorKey[];
  /** Then hold the door, else let it go — see `w.door.setHeld` */
  hold?: boolean;
  /** As this npc would, with their access */
  npcKey?: string;
};
const doorActionAliases = {
  npc: "npcKey",
  as: "npcKey",
  "--hold": "hold",
  "--held": "hold",
  "--release": "hold:false",
};
/** The options `doorAction` knows, so any other naked arg is a door */
const doorActionKeys = new Set(["all", "door", "doors", "hold", "npcKey"]);

function doorAction(
  ct: JshCli.RunArg,
  act: "open" | "close" | "lock" | "unlock",
  opts: DoorActionOpts = ct.api.jsArg(ct.args, doorActionAliases),
) {
  const { w } = ct;
  const { npcKey, hold: held } = opts;
  const unknown = keys(opts).find((key) => key.startsWith("-"));
  if (unknown !== undefined) {
    throw Error(`unknown option: ${unknown}`);
  }
  if (npcKey !== undefined && w.n[npcKey] === undefined) {
    throw Error(`no such npc: ${npcKey}`);
  }

  const inputs =
    opts.all === true
      ? keys(w.door.byKey)
      : [
          ...(opts.doors ?? []).concat(opts.door ?? []),
          ...keys(opts).filter((key) => opts[key] === true && !doorActionKeys.has(key)),
        ];

  const refused = [] as string[];
  for (const gdKey of inputs) {
    if (!w.helper.isGmDoorKey(gdKey)) {
      throw Error(`invalid gdKey: ${gdKey}`);
    }
    const keyless = npcKey === undefined;
    const done = w.e.act(npcKey ?? null, { type: "door", gdKey, op: act, held, keyless });
    if (done === false) refused.push(`${gdKey}: ${doorRefusal(w, gdKey, act, opts)}`);
  }

  w.view.forceUpdate();
  if (refused.length > 0) throw Error(refused.join("\n"));
}

/** Why `doorAction` could not `act` on a door */
function doorRefusal(w: JshCli.WorldState, gdKey: Geomorph.GmDoorKey, act: string, opts: DoorActionOpts) {
  const door = w.door.byKey[gdKey];
  if (door === undefined) return "no such door";
  if (door.sealed === true) return "sealed";
  if (door.held === true && opts.npcKey !== undefined && opts.hold === undefined) {
    return w.door.isHeadedOpen(door) ? "held open" : "held shut";
  }
  if (act === "open" && opts.npcKey !== undefined) return `locked: ${opts.npcKey} has no access`;
  if (act === "close") return "doorway not clear";
  return `cannot ${act}`;
}

/**
 * They put an item down, on a table in reach, else the floor before them, or `psi` is revoked — see `docs/inventory.md`.
 * Waits until it is down
 * ```sh
 * drop item:smg-1 kate
 * drop item:psi rob
 * ```
 */
export async function drop({ api, args, w }: JshCli.RunArg, opts: { item?: string } = api.jsArg(args)) {
  api.setPausable("world", false);
  const { item } = opts;
  const npcKeys = getUnknownNakeds(opts);
  if (typeof item !== "string" || npcKeys.length === 0 || npcKeys.some((key) => !(key in w.n)))
    throw Error("expected e.g. drop item:smg-1 kate");
  await killable(api, async (task) => {
    for (const npcKey of npcKeys) {
      if (w.e.act(npcKey, { type: "dropItem", name: item }) === false)
        throw Error(`${npcKey} has no ${item}, or nowhere to put it`);
      await task.until(() => w.e.handling.has(npcKey) === false);
    }
  });
}

/** Runs `steps` as a `Task` a kill cancels, then throws the kill's error */
async function killable(api: JshCli.RunArg["api"], steps: (task: Task) => Promise<unknown>) {
  const task = new Task();
  const handlers = api.handleStatus({ cleanup: () => task.cancel() });
  try {
    await task.run(() => steps(task));
  } finally {
    handlers.dispose();
  }
  if (task.isCancelled === true) throw api.getKillError();
}

/**
 * Examples:
 * ```sh
 * events
 * events | filter /picked/
 * events /picked/
 * events 'e => e.key === "picked"'
 * events where:'e => e.key === "picked"'
 * events /-collider/ | map meta
 * ```
 */
export async function* events<T extends JshCli.Event = JshCli.Event>(
  { api, args, w }: JshCli.RunArg,
  opts: { where?(e: JshCli.Event): e is T } = api.jsArg(args),
) {
  api.setPausable("world", false); // it reports the pause
  const filter = opts.where ?? (args[0] ? api.generateSelector(api.parseFnOrStr(args[0]), []) : undefined);
  const asyncIterable = api.observableToAsyncIterable(w.events);
  const handlers = api.handleStatus({
    cleanup() {
      asyncIterable.return?.();
    },
  });

  for await (const event of asyncIterable) {
    if (filter === undefined || filter(event)) {
      yield event as T;
    }
  }
  // get here via ctrl-c or `kill`
  handlers.dispose();
  throw api.getKillError();
}

/**
 * Shoots their gun, raised and targeting first if need be: at whom its line crosses, else along it.
 * `at` aims first, as `aim` does, and fails unless a shot meets them. It stays raised after.
 * `burst` shots, `everySecs` apart: by default 3 for an automatic, a second's beam for a continuous gun, else 1.
 * See `docs/combat.md`
 * ```sh
 * shoot kate
 * shoot at:kate # the player shoots
 * shoot at:rob kate
 * shoot at:rob kate part:head
 * shoot kate burst:10
 * ```
 */
export async function shoot(
  { api, args, w }: JshCli.RunArg,
  opts: AimOpts & { burst?: number } = api.jsArg(args, { npc: "npcKey" }),
) {
  const npcKeys = namedNpcs({ api, args, w }, opts, { gun: true, orPlayer: true });
  let stop = () => {};
  const killed = new Promise<void>((resolve) => void (stop = resolve));
  const handlers = api.handleStatus({ cleanup: () => stop() });
  try {
    await Promise.all(
      npcKeys.map(async (npcKey) => {
        await aimOne({ api, w }, npcKey, opts, false);
        await untilRaised({ api, w }, npcKey);
        const gun = gunConfig[w.guns.lookOf(npcKey).kind];
        const shots = Number(opts.burst ?? burstOf[gun.fire] ?? 1);
        const target = typeof opts.at === "string" ? w.npc.get(opts.at).key : null;
        const landed = target === null ? null : watchShots(w, npcKey, target);
        try {
          for (let i = 0; i < shots; i++) {
            if (i > 0 && (await Promise.race([w.e.wait(gun.everySecs).then(() => false), killed.then(() => true)])))
              throw api.getKillError();
            if (w.e.act(npcKey, { type: "fire", once: true }) === true) continue;
            const why = w.guns.whyNoShot(npcKey);
            const by = why === "blocked" ? w.guns.blockedBy(npcKey) : null;
            throw Error(`${npcKey}: cannot shoot${why === null ? "" : `: ${why}`}${by === null ? "" : ` by ${by}`}`);
          }
          if (landed === null) return;
          // each shot met someone or something, else a while passed
          const until = w.gameTime.now() + shotLandSecs;
          await killable(api, (task) =>
            task.until(() => landed.hit || landed.count >= shots || w.gameTime.now() >= until),
          );
          if (landed.hit === false) throw Error(`${npcKey} missed ${target}: struck ${landed.last}`);
        } finally {
          landed?.stop();
        }
      }),
    );
  } finally {
    handlers.dispose();
  }
}

/** Shots a `shoot` gives by default, by fire mode: a continuous gun's about a second of beam */
const burstOf: Partial<Record<"single" | "auto" | "continuous", number>> = { auto: 3, continuous: 7 };

/** Game seconds `shoot` waits for its shots to land */
const shotLandSecs = 1;

/** Follows where `by`'s shots land, until `stop`: whether one met `target`, how many landed, and what last did */
function watchShots(w: JshCli.RunArg["w"], by: string, target: string) {
  const landed = { hit: false, count: 0, last: "nothing", stop: () => sub.unsubscribe() };
  const sub = w.events.subscribe({
    next(e) {
      if (e.key === "npc-shot" && e.by === by) {
        landed.count++;
        if (e.npcKey === target) landed.hit = true;
        else landed.last = e.npcKey;
      } else if (e.key === "gun-struck" && e.by === by) {
        landed.count++;
        landed.last = e.what === "nothing" ? "nothing" : `a ${e.what}`;
      }
    },
  });
  return landed;
}

/** Waits until their phaser is all the way up, or drawn in. A kill throws */
async function untilRaised({ api, w }: Pick<JshCli.RunArg, "api" | "w">, npcKey: string) {
  await killable(api, (task) =>
    task.until(() => w.guns.isRaised(npcKey) || w.guns.isDrawnIn(npcKey) || w.guns.isArmed(npcKey) === false),
  );
}

/**
 * Lists the npc effects, or shows one on an npc, from `0` to `1` of it — see `docs/skins.md`
 * ```sh
 * fx
 * fx rob static 0.5
 * fx rob noir
 * fx rob ghost
 * fx rob none
 * ```
 */
export async function* fx({ args, w }: JshCli.RunArg) {
  const [npcKey, kind = "none", amount = "1"] = args;
  if (npcKey === undefined) {
    yield* npcFxKinds;
    return;
  }
  if (!(npcFxKinds as readonly string[]).includes(kind)) {
    throw Error(`fx "${kind}" not found: try ${npcFxKinds.join(", ")}`);
  }
  w.npc.get(npcKey).setFx(kind, Number(amount));
  w.view.forceUpdate();
}

/**
 * `psi`, items out of nothing, or a `laser` sight for their gun. A gun takes the place of the one they carry.
 * `beam` and `color` restyle their phaser, and `--plain` restores its own look. A rifle has a scope `with:scope`, else none.
 * See `docs/inventory.md`
 * ```sh
 * give rob items:psi
 * give rob items:"psi phaser"
 * give npc:rob items:'["phaser","book","box"]'
 * give phaser to:rob
 * give phaser to:kate,rob
 * give phaser to:$( echo medic-{0..5} )
 * give phaser to:kate beam:lightning color:#4cf
 * give smg to:kate
 * give rifle to:rob with:scope
 * give ammo to:rob
 * give rob item:ammo
 * give ammo:9mm count:16 to:kate
 * give ammo:shotgun to:kate
 * give laser to:kate
 * give phaser to:kate --plain
 * ```
 */
export function give(
  { api, args, w }: JshCli.RunArg,
  opts: CarryOpts = api.jsArg(args, { npc: "npcKey", to: "npcKey", item: "items" }, { array: { items: true } }),
) {
  api.setPausable("world", false);
  const { npcKeys, items } = carryOf(w, opts);
  const look = {
    ...(opts.beam !== undefined && { style: opts.beam }),
    ...(opts.color !== undefined && { color: String(opts.color) }),
  } as NonNullable<Parameters<typeof w.guns.setLook>[1]>;
  const restyled = Object.keys(look).length > 0;

  /** Bare, `ammo` is an item instead */
  const named = opts.ammo === true ? undefined : opts.ammo;
  const ammo = named === undefined ? null : ammoOf(named);
  if (named !== undefined && ammo === null)
    throw Error(`ammo: expected one of ${ammoKinds.join(", ")}, or a gun, e.g. smg`);
  const fittings = listOf(opts.with);
  for (const fitting of fittings) if (fitting !== "scope") throw Error(`with: expected scope, not ${fitting}`);
  if (fittings.length > 0 && !items.includes("rifle")) throw Error("with:scope fits a rifle");
  const count = Number(opts.count ?? 10);
  for (const npcKey of npcKeys) {
    if (ammo !== null) w.e.act(npcKey, { type: "ammo", ammo, count });
    for (const name of items) {
      if (name === "laser" || name === "ammo") needGun(w, npcKey);
      if (name === "laser") w.npcFocus.setLaser(npcKey, true);
      else if (name === "ammo")
        w.e.act(npcKey, { type: "ammo", ammo: gunConfig[w.guns.lookOf(npcKey).kind].ammo, count });
      else if (isGunKind(name) && w.e.hasItem(npcKey, name))
        continue; // theirs is kept, maybe restyled
      else if (name !== "psi" && inventoryConfig.kinds.includes(name as ItemKind) === false)
        throw Error(`unknown item: ${name}`);
      else if (w.e.giveItem(npcKey, name as ItemKind) === false) throw Error(`${npcKey} has no room for ${name}`);
    }
    if (opts["--plain"] === true || restyled) needGun(w, npcKey);
    if (opts["--plain"] === true) w.guns.setLook(npcKey, null);
    if (restyled) w.guns.setLook(npcKey, look);
    if (items.includes("rifle")) fitScope(w, npcKey, fittings.includes("scope"));
  }
}

/** Their rifle has a scope, or not */
function fitScope(w: JshCli.WorldState, npcKey: string, scope: boolean) {
  const rifle = w.e.gunsOf(npcKey).find((def) => def.meta?.item === "rifle");
  if (rifle === undefined) return;
  rifle.meta = { ...rifle.meta, scope: scope || undefined };
  w.e.onCarriedChange(npcKey);
}

type CarryOpts = {
  npcKey?: string | string[];
  items?: string | string[];
  beam?: string;
  color?: string;
  "--plain"?: boolean;
  /** Spare rounds of this kind, or a gun's that takes it, `count` of them. Bare, for the gun in hand */
  ammo?: string | number | true;
  count?: number;
  /** Fittings, e.g. `scope` on a rifle */
  with?: string | string[];
};

/** An ammo kind by its name, or a gun's that takes it. `ammo:.45` is read as a number */
function ammoOf(name: string | number): null | AmmoKind {
  const word = typeof name === "number" ? String(name).replace(/^0(?=\.)/, "") : name;
  return ammoKinds.includes(word as AmmoKind) ? (word as AmmoKind) : (ammoAliases[word as GunKind] ?? null);
}

/** Throws unless they carry a gun */
function needGun(w: JshCli.WorldState, npcKey: string) {
  if (w.e.gunOf(npcKey) === undefined) throw Error(`${npcKey} carries no gun: give phaser to:${npcKey}`);
}

/** Whom and what: `to:` or `from:` lists npcs, as does any word naming one. Any other word is an item */
function carryOf(w: JshCli.WorldState, opts: CarryOpts) {
  const words = getUnknownNakeds(opts);
  const npcKeys = [...listOf(opts.npcKey), ...words.filter((word) => word in w.n)].map((key) => w.npc.get(key).key);
  if (npcKeys.length === 0) throw Error("expected an npc, e.g. to:kate");
  return { npcKeys, items: [...listOf(opts.items), ...words.filter((word) => !(word in w.n))] };
}

/**
 * Door keys, or shield frequencies for their phaser: a number is a frequency. `exactly` revokes the rest of each kind
 * given. See `docs/shields.md`
 * ```sh
 * grant rob g0d29
 * grant rob g0d{0..5}
 * grant npc:rob all
 * grant kate 1 2 3
 * grant kate exactly 1 2
 * grant kate exactly g0d3
 * ```
 */
export function grant({ api, args, w }: JshCli.RunArg, opts: AccessOpts = api.jsArg(args, { npc: "npcKey" })) {
  setAccess({ api, args, w }, opts, true);
}

type AccessOpts = { npcKey?: string; all?: boolean; exactly?: boolean; doors?: Geomorph.GmDoorKey[] };

/** `grant` or `revoke`: the words after the npc's are door keys and frequencies */
function setAccess({ api, args, w }: Pick<JshCli.RunArg, "api" | "args" | "w">, opts: AccessOpts, held: boolean) {
  const words = api.getJsOperands(args, opts).filter((word) => word !== "all" && word !== "exactly");
  const npcName = opts.npcKey ?? words.shift();
  if (npcName === undefined) throw Error("expected an npc, e.g. kate");
  const { key } = w.npc.get(npcName);
  const freqs = words.filter(isStringInt).map(Number);
  const gdKeys =
    opts.all === true ? keys(w.door.byKey) : [...(opts.doors ?? []), ...words.filter((x) => !isStringInt(x))];
  for (const gdKey of gdKeys) if (w.helper.isGmDoorKey(gdKey) === false) throw Error(`invalid gdKey: ${gdKey}`);
  const exactly = held === true && opts.exactly === true;

  if (exactly && gdKeys.length > 0) for (const gdKey of w.e.getHeldDoors(key) ?? []) w.e.setAccess(key, gdKey, false);
  for (const gdKey of gdKeys) w.e.setAccess(key, gdKey as Geomorph.GmDoorKey, held);
  if (freqs.length === 0) return;
  needGun(w, key);
  const known = new Set(exactly ? [] : w.shields.freqsOf(key));
  for (const freq of freqs) held ? known.add(freq) : known.delete(freq);
  w.shields.tune(key, [...known]);
}

/**
 * Succeeds if they carry everything named, else fails quietly, for `&&`. A fitting counts: a gun kind, or `laser`
 * ```sh
 * has kate phaser && shoot at:rob kate
 * has kate psi
 * has kate phaser shotgun
 * ```
 */
export function has({ api, args, w }: JshCli.RunArg) {
  api.setPausable("world", false);
  const [npcName, ...names] = args;
  const { key } = w.npc.get(npcName);
  if (names.every((name) => carries(w, key, name)) === false) throw api.getShError("", 1);
}

/** Whether they carry `name`: an item, `psi`, or their gun's `laser` sight */
function carries(w: JshCli.WorldState, npcKey: string, name: string) {
  if (name === "laser") return w.npcFocus.lasers.has(npcKey);
  return w.e.hasItem(npcKey, name as ItemKind);
}

/**
 * Given an npc, what they carry: items, door keys, spare ammo, and their gun's look, rounds, laser and frequencies.
 * Bare, what the player's presses do: an item is walked to and taken, a gun only if beside them. Whilst their phaser
 * is out an npc is its target. Idempotent — see `docs/inventory.md`
 * ```sh
 * inventory kate
 * inventory
 * inventory off
 * ```
 */
export function inventory({ args, w }: JshCli.RunArg) {
  if (args[0] === "off") w.e.keyedListener.delete("inventory");
  else if (args[0] !== undefined) return carriedBy(w, w.npc.get(args[0]).key);
  else w.e.addKeyedListener("inventory", onInventoryEvent);
}

/** What they carry, as `inventory kate` prints it */
function carriedBy(w: JshCli.WorldState, npcKey: string) {
  const items = (w.e.carried[npcKey]?.items ?? []).map((def) => def.meta?.item as string);
  const gun = w.e.gunOf(npcKey) !== undefined && {
    ...w.guns.lookOf(npcKey),
    carried: w.e.gunsOf(npcKey).map((def) => def.meta?.item as string),
    max: w.n[npcKey]?.maxWeapons ?? 1,
    rounds: w.guns.roundsOf(npcKey)?.rounds,
    laser: w.npcFocus.lasers.has(npcKey),
    freqs: [...w.shields.freqsOf(npcKey)],
    dead: [...w.shields.deadTo(w.shields.gunOf(npcKey)?.meta)],
  };
  return {
    items: w.e.hasItem(npcKey, "psi") ? ["psi", ...items] : items,
    doors: w.e.getHeldDoors(npcKey) ?? [],
    ammo: { ...w.e.carried[npcKey]?.ammo },
    ...(gun !== false && { gun }),
  };
}

/** The decor key of the nearest item of `kind` on the map, within `takeKindWithin` of them, if any */
function nearestItem(w: JshCli.WorldState, npcKey: string, kind: string) {
  const npc = w.npc.get(npcKey);
  let [best, bestDist] = [null as null | string, takeKindWithin];
  for (const d of Object.values(w.decor.runtime.byKey)) {
    if (d.meta.item !== kind) continue;
    const dist = npc.distanceTo(d.bounds.center);
    if (dist <= bestDist) [best, bestDist] = [d.key, dist];
  }
  return best;
}

/** Metres within which `take` finds an item by its kind */
const takeKindWithin = 1.5;

/** Metres past an item's reach it is still taken from: a walk up to it stops a little short */
const takeSlack = 0.2;

/** Ways round an item a spot is looked for, off the line to the player: that line first, then either side */
const takeTurns = [0, 1, -1, 2, -2, 3, -3, 4].map((n) => (n * Math.PI) / 4);

/** The latest press, which a walk to an item must still be to take it */
let takePress = 0;

function onInventoryEvent(e: JshCli.Event, w: JshCli.WorldState) {
  if (e.key !== "picked" || e.longDown === true || e.rightDown === true || e.clickId !== undefined || e.drifted) return;
  const press = ++takePress;
  const { key: playerKey } = w.player;
  if (w.client === true || w.player.exists() === false) return;
  const { meta } = e;
  if (meta.type === "decor" && typeof meta.item === "string") {
    void takeOnPress(w, playerKey, meta.decorKey, press);
  } else if (meta.type === "npc") {
    const own = meta.npcKey === playerKey;
    const psiOn = w.e.isPsiRaised();
    if (own === true && psiOn === true && (meta.bodyPart === "leftarm" || meta.bodyPart === "leftforearm")) {
      w.player.togglePsi(); // psi's own arm lowers it, phaser raised or not
    } else if (own === true) {
      // the arm that holds it lowers it, its target forgotten — elsewhere on themselves, nothing
      const rightArm = meta.bodyPart === "rightarm" || meta.bodyPart === "rightforearm";
      if (rightArm === true && w.guns?.isArmed(playerKey) === true) w.guns.disarm(playerKey);
    }
  }
}

async function takeOnPress(w: JshCli.WorldState, npcKey: string, decorKey: string, press: number) {
  await null; // out of the dispatch: a move pushes events
  if (isGunKind(w.decor.byKey[decorKey]?.meta.item)) {
    if (isBesideGun(w, npcKey, decorKey)) w.e.takeItem(npcKey, decorKey);
    else w.hud?.say("too far away");
    return;
  }
  const why = await walkUpAndTake(w, npcKey, decorKey, new Task(), () => press === takePress);
  if (why === "nowhere to reach it from") w.n[npcKey]?.anim.shakeHead(); // e.g. far up a bed
}

/** Whether a gun is within their reach, or they touch its collider on the floor, e.g. the end of a long one */
function isBesideGun(w: JshCli.WorldState, npcKey: string, decorKey: string) {
  const npc = w.npc.get(npcKey);
  const { bounds, meta } = w.decor.byKey[decorKey];
  if (canReach(w, npcKey, bounds.center, meta.y)) return true;
  return npc.posture === "stand" && npc.anim.overBody.items.has(decorKey);
}

/** Whether an item `y` up is within their reach. Sat or lain, one on the floor never is */
function canReach(w: JshCli.WorldState, npcKey: string, at: Geom.VectJson, y = 0) {
  const npc = w.n[npcKey];
  if (npc === undefined || (npc.posture !== "stand" && y < inventoryConfig.reach.lowFrom)) return false;
  return npc.distanceTo(at) <= takeReach(w, npcKey, y) + takeSlack;
}

/** They walk up to an item on the map and start taking it: why not, else `null`. `still` false gives up */
async function walkUpAndTake(
  w: JshCli.WorldState,
  npcKey: string,
  decorKey: string,
  task: Task,
  still = () => true,
): Promise<null | string> {
  const decor = w.decor.byKey[decorKey];
  if (decor === undefined || (decor.type !== "quad" && decor.type !== "point")) return "no such item";
  const at = decor.type === "quad" ? decor.center : { x: decor.x, y: decor.y };
  // no room for it: said now, by `takeItem`, not after a walk over
  // a gun in hand to swap for it walks up as any other
  const kind = decor.meta.item;
  if (w.e.hasRoomFor(npcKey, kind) === false && w.e.swapsFor(npcKey, kind) === undefined) {
    w.e.takeItem(npcKey, decorKey);
    return isGunKind(kind) && w.e.hasItem(npcKey, kind) ? `already has a ${kind}` : "no room for it";
  }
  const reach = takeReach(w, npcKey, decor.meta.y ?? 0);
  const inReach = () => canReach(w, npcKey, at, decor.meta.y);
  const from = w.n[npcKey]?.point;
  if (from === undefined) return "not here";
  // in reach and in its room, so never through a wall
  if (inReach() === false || w.findRoomContaining(from, true)?.grKey !== w.findRoomContaining(at, true)?.grKey) {
    const spot = findTakeSpot(w, at, from, reach);
    if (spot === undefined) return "nowhere to reach it from";
    await task.wait(w.e.move({ npcKey, to: spot.p }).catch(() => {}));
    // another's move may have taken ours over e.g. `pick | move`: wherever that leaves them
    await task.until(() => still() === false || w.n[npcKey]?.isMoving() !== true);
    if (still() === false) return "gave up";
    if (inReach() === false) return "out of reach";
  }
  return w.e.takeItem(npcKey, decorKey) ? null : "cannot take it";
}

/** Metres within which they can take an item `y` up: further for one raised e.g. on a desk, and again sat at it */
function takeReach(w: JshCli.WorldState, npcKey: string, y: number) {
  const { floor, raised, seated, raisedFrom } = inventoryConfig.reach;
  if (y <= raisedFrom) return floor;
  return w.n[npcKey]?.anim.pose === "sit" ? seated : raised;
}

/**
 * Where to stand to take an item `at`, and how far `d` from it: as near as the mesh allows, their own side first.
 * Only floor of the item's own room will do, as the nearest floor of all may be through a wall
 */
function findTakeSpot(w: JshCli.WorldState, at: Geom.VectJson, from: Geom.VectJson, reach: number) {
  const towards = Math.atan2(from.y - at.y, from.x - at.x);
  const room = w.findRoomContaining(at, true)?.grKey;
  for (let d: number = inventoryConfig.standOff; d < reach; d += 0.1) {
    for (const turn of takeTurns) {
      const p = { x: at.x + Math.cos(towards + turn) * d, y: at.y + Math.sin(towards + turn) * d };
      if (w.npc.getClosestPoly(p, 0.1).success === false) continue; // a table is not on the mesh
      if (w.findRoomContaining(p, true)?.grKey === room) return { d, p };
    }
  }
}

/**
 * The "name" of an instanceof Error is `e.message`.
 * A named error is either ignored (false) or handled, else rethrown.
 */
function handleNamedErrors(handlers: NamedErrorHandlers = {}) {
  return (e: any) => {
    const handler = e instanceof Error ? handlers[e.message] : undefined;
    if (handler === undefined) {
      throw e;
    }
    return handler === false ? undefined : handler();
  };
}

/**
 * ```sh
 * label npc:rob color:#33f
 * label npc:rob
 * ```
 */
export function label(
  { api, args, w }: JshCli.RunArg,
  opts: { npcKey: string } & Partial<JshCli.NpcLabelStyle> = api.jsArg(args, { npc: "npcKey" }),
) {
  const npc = w.npc.get(opts.npcKey);
  npc.labelStyle.color = opts.color ?? "#fff7";
  npc.labelStyle.speaking = opts.speaking ?? false;
  npc.drawLabel();
  w.view.forceUpdate();
}

/**
 * `load` changes the World's map, returning once it has settled, or loads a save of the current map. It may be left out.
 * `list` lists the maps, the current one marked.
 * `save` keeps the current map's state by name: its npcs, what they carry, doors and decor.
 * It is a public file in DEV, unless `--db`, else in IndexedDB.
 * ```sh
 * level list
 * level load 301-303
 * level 301-303
 * level foo
 * level save foo
 * level save foo --db
 * level load foo
 * level saved
 * level rm foo
 * ```
 */
export async function* level({ api, args, w }: JshCli.RunArg) {
  // else it waits out its own map change, which pauses world commands
  api.setPausable("world", false);
  const opts = api.jsArg(args, { "--db": "db" }) as { db?: boolean };
  const [first, second] = api.getJsOperands(args, opts);
  if (first === undefined)
    throw Error("usage: level [list|[load] {map}|[load] {name}|save {name} [--db]|saved|remove {name}]");
  const [cmd, name] = isLevelCmd(first) ? [first, second] : ["load" as const, first];
  if (cmd === "list") {
    const keys = mapGroupsOf(w.assets.map).flatMap((group) => group.keys);
    const keyWidth = Math.max(...keys.map((key) => key.length));
    for (const key of keys) {
      const { White, Grey, GreyDark, Reset } = api.ansi;
      const shade = key === w.mapKey ? White : Grey;
      const mark = key === w.mapKey ? "*" : " ";
      yield `${shade}${mark} ${key.padEnd(keyWidth)} ${GreyDark}with ${shade}${describeMap(w, key)}${Reset}`;
    }
    return;
  }

  const loads = cmd === "load" || cmd === "restore";
  if (loads === false || name === undefined || w.assets.map[name] === undefined)
    return yield* levelSaves({ api, w }, cmd, name, opts.db === true);

  const task = new Task();
  const handlers = api.handleStatus({ cleanup: () => task.cancel() });
  try {
    await task.run(async () => {
      await task.wait(w.changeMap(name));
      await task.until(() => w.settledMapKey === name);
    });
  } finally {
    handlers.dispose();
  }
  if (task.isCancelled === true) throw api.getKillError();
}

const levelCmds = ["list", "save", "load", "restore", "saved", "remove", "rm"] as const;

const isLevelCmd = (cmd?: string): cmd is (typeof levelCmds)[number] =>
  (levelCmds as readonly (undefined | string)[]).includes(cmd);

/** `level`'s named saves of the current map, which the World menu's state picker lists too */
async function* levelSaves(
  { api, w }: Pick<JshCli.RunArg, "api" | "w">,
  cmd: (typeof levelCmds)[number],
  name?: string,
  toDb?: boolean,
) {
  if (cmd === "saved") {
    const { Grey, Reset } = api.ansi;
    for (const { name, source, info } of await w.e.mapSaves())
      yield `${name} ${Grey}${info.npcs} npcs ${Math.ceil(info.bytes / 1024)}K (${source})${Reset}`;
    return;
  }
  if (name === undefined) throw Error(`usage: level ${cmd} {name}`);
  if (cmd === "save") {
    if (/^[\w-]+$/.test(name) === false) throw Error("save: a name has only letters, digits, _ and -");
    if (w.assets.map[name] !== undefined) throw Error(`save: ${name} is a map, which load would change to`);
    if (isLevelCmd(name)) throw Error(`save: ${name} is a command of level`);
    yield `level: saved ${name}, on ${w.mapKey}, to ${await w.e.saveMapState(name, toDb)}`;
    return;
  }
  const loads = cmd === "load" || cmd === "restore";
  let found = false;
  if (loads) await killable(api, async (task) => (found = (await task.wait(w.e.restoreMapState(name))) === true));
  else found = await w.e.removeMapState(name);
  if (found === false) throw Error(`${cmd}: ${loads ? "no map, and " : ""}none saved as ${name} on ${w.mapKey}`);
  yield `level: ${loads ? "loaded" : "removed"} ${name}`;
}

/** A map's geomorphs by number, e.g. `301 x2, 101` */
function describeMap(w: JshCli.RunArg["w"], mapKey: string) {
  const counts = new Map<string, number>();
  for (const { gmKey } of w.assets.map[mapKey]?.gms ?? []) counts.set(gmKey, (counts.get(gmKey) ?? 0) + 1);
  if (counts.size === 0) return "no geomorphs";
  return [...counts].map(([gmKey, n]) => `${gmKey.replace(/^g-(\d+).*/, "$1")}${n > 1 ? ` x${n}` : ""}`).join(", ");
}

/**
 * ```sh
 * lock g0d29 g0d30
 * lock $( pick 3 as:meta.gdKey )
 * lock door:g0d30
 * lock doors:'["g0d29","g0d30"]'
 * lock doors:$( pick 3 as:meta.gdKey | sponge )
 * ```
 *
 * NOTE `pick | lock` unsupported because lock/unlock would toggle under debug option "toggle doors"
 */
export function lock(
  ct: JshCli.RunArg,
  opts: { all?: boolean; door?: Geomorph.GmDoorKey; doors?: Geomorph.GmDoorKey[] } = ct.api.jsArg(ct.args),
) {
  doorAction(ct, "lock", opts);
}

/**
 * - Turn to face a point, npc or angle once, via args or read them from stdin. To keep facing an npc, `watch`.
 * ```sh
 * look npc:rob at:$( pick 1 )
 * look rob at:$( pick 1 )
 * pick | look npc:rob
 * look npc:rob at:kate
 * look rob at:1.57
 * wasd_delta rob | look rob
 * look at:kate rob with:head
 * look at:kate rob,sue with:head
 * look at:pointer kate
 * look rob
 * ```
 * Without `at:` or a pipe, any look they hold ends, a `watch` or a pose's too. Stood, they keep their facing.
 * `at:pointer` is where the pointer meets the floor now.
 * `with:head` turns their head alone, once, their body left as it is. To keep it on an npc, `watch … via:head`.
 */
export async function look(
  ct: JshCli.RunArg,
  opts: LookCmdOpts = ct.api.jsArg(ct.args, {
    npc: "npcKey",
    to: "at",
    face: "at",
    "--force": "force",
  }),
) {
  if (opts.at === undefined && ct.api.isTtyAt(0)) return resetLook(ct, opts);
  if (opts.with === "head") return lookWithHead(ct, opts);
  opts.npcKey ??= getFirstUnknownNaked(opts) as string;
  if (opts.at === "pointer") {
    // where it is now, so a recording keeps the point. To keep facing it, `watch`
    const at = ct.w.player.pointerPoint();
    if (at === null) throw Error("look: the pointer is not on the floor");
    opts.at = { x: at.x, y: at.z };
  }

  const { pendingLooks, processHandled, lookPausable } = lookHandling(ct, {
    npcKey: opts.npcKey,
    force: opts.force,
  });

  try {
    let next: undefined | (typeof pendingLooks)[number];
    const { api } = ct;

    if (api.isTtyAt(0)) {
      pendingLooks.push(opts.at as (typeof pendingLooks)[number]); // `lookPausable` rejects anything else

      while ((next = pendingLooks.shift()) !== undefined) {
        await lookPausable({ at: next, rate: opts.rate });
      }
    } else {
      let pendingRead = api.read();

      while ((next = pendingLooks.shift() ?? (await pendingRead)) !== api.eof && next !== undefined && next !== null) {
        const lookPromise = lookPausable({ at: next, rate: opts.rate });
        await Promise.race([lookPromise, (pendingRead = api.read())]);
      }
    }
  } finally {
    processHandled.dispose();
  }
}

type LookCmdOpts = {
  npcKey: string;
  at?: number | string | JshCli.PointAnyFormat;
  force?: boolean;
  rate?: number;
  with?: string;
};

/** `look` alone: each npc's looks end, held or tracked, and their head faces ahead */
function resetLook({ api, args, w }: JshCli.RunArg, opts: LookCmdOpts) {
  for (const npcKey of namedNpcs({ api, args, w }, opts)) {
    heads.get(npcKey)?.();
    for (const via of ["body", "head"]) watching.get(`${npcKey}:${via}`)?.();
    w.e.act(npcKey, { type: "look", at: null, hold: "over" });
    if (w.player.is(npcKey) && w.player.gaze) w.player.toggleGaze();
    else w.e.act(npcKey, { type: "look", at: null, hold: "on" });
    const { anim } = w.n[npcKey];
    anim.turnHeadTo(null);
    anim.lieLook.on = false; // lain, else held
    w.r3f?.invalidate();
  }
}

/** `look … with:head`: each npc's head alone, turned once to an npc or point */
async function lookWithHead({ api, args, w }: JshCli.RunArg, opts: LookCmdOpts) {
  const { at } = opts;
  if (at === undefined || typeof at === "number") throw Error("with:head: expected at:npcKey or a point");
  const head = typeof at === "string" ? w.npc.get(at).key : (at as Geom.VectJson);
  const npcKeys = namedNpcs({ api, args, w }, opts);
  await Promise.all(npcKeys.map((key) => poseHead(api, w, w.npc.get(key), head, false)));
}

function lookHandling({ api, w }: JshCli.RunArg, opts: { npcKey: string; force?: boolean }) {
  const getNpcOrUndefined = (): undefined | JshCli.Npc =>
    w.n[opts.npcKey in w.n ? opts.npcKey : api.get(opts.npcKey, true)];

  function getNpcOrThrow() {
    try {
      return w.npc.get(opts.npcKey in w.n ? opts.npcKey : api.get(opts.npcKey));
    } catch {
      throw Error(`npc not found: ${opts.npcKey}`);
    }
  }

  // npcKey, point or angle
  const pendingLooks: (string | number | JshCli.PointAnyFormat)[] = [];

  return {
    pendingLooks,
    getNpcOrUndefined,
    getNpcOrThrow,
    async lookPausable(lookOpts: JshCli.LookOpts, extra?: NamedErrorHandlers) {
      const { at } = lookOpts;
      if (!(typeof at === "string" || Number.isFinite(at) || w.helper.isPointAnyFormat(at))) {
        throw Error("lookOpts.at must be a string, point or angle");
      }

      const npc = getNpcOrThrow();
      const target = typeof at === "string" || typeof at === "number" ? at : w.helper.parseGroundPoint(at);
      // through `act`, so lockstep records it
      await Promise.resolve(w.e.act(npc.key, { type: "look", at: target, rate: lookOpts.rate }))
        .catch(handleNamedErrors({ paused: () => api.awaitResume(), ...extra }))
        .catch((e) => {
          if (opts.force && !(e instanceof Error && e.message === "killed")) return;
          throw e;
        });
    },
    processHandled: handleNpcStatus(api, {
      killed: () => getNpcOrUndefined()?.rejectAll(new Error("killed")),
      paused: () => {
        const npc = getNpcOrUndefined();
        if (!npc) return;
        const { look } = npc.last;
        pendingLooks.unshift(typeof look === "number" ? look : { ...look });
        npc.rejectAll(Error("paused"));
      },
    }),
  };
}

/**
 * Generic machinary for pause/resume move.
 * - `npcKey` is a literal string or a path to a literal string relative to CWD.
 */
function moveHandling({ api, w }: JshCli.RunArg, opts: { npcKey: string; force?: boolean }) {
  const getNpcOrUndefined = (): undefined | JshCli.Npc =>
    w.n[opts.npcKey in w.n ? opts.npcKey : api.get(opts.npcKey, true)];

  /** Throws if none, unless `force`: then `undefined`, e.g. `$( lastPicked )` before a pick, and the point is skipped */
  function getNpc() {
    const npc = getNpcOrUndefined();
    if (npc === undefined && opts.force !== true) throw Error(`npc not found: ${opts.npcKey}`);
    return npc;
  }

  const pendingMoves: JshCli.PointAnyFormat[] = [];

  return {
    pendingMoves,
    getNpc,
    /** Move, handling named errors and any pause the move deferred */
    async movePausable(moveOpts: JshCli.MoveOpts, extra?: NamedErrorHandlers) {
      await w.e
        .move(moveOpts)
        .catch(handleNamedErrors({ paused: () => api.awaitResume(), ...extra }))
        .catch((e) => {
          if (opts.force && !(e instanceof Error && e.message === "killed")) return;
          throw e;
        });
      // needed in case we allowed fade to complete
      await api.awaitResume();
    },
    processHandled: handleNpcStatus(api, {
      killed: () => getNpcOrUndefined()?.rejectAll(new Error("killed")),
      paused: () => {
        const npc = getNpcOrUndefined();
        if (!npc || npc.isFading()) return; // fadeSpawn must complete

        if (npc.isMoving()) {
          pendingMoves.unshift({ ...npc.last.dst });
        } else if (npc.isLooking()) {
          // pendingLooks.unshift({ ...npc.last.look });
          pendingMoves.unshift({ ...npc.last.dst });
        }
        npc.rejectAll(Error("paused"));
      },
    }),
  };
}

/**
 * Status handling for a command driving an npc: a pause rejects its promise via `paused`, unless the
 * World's is the only hold — the paused World holds the npc itself, and undone and redone the walk would jump
 */
function handleNpcStatus(api: JshCli.RunArg["api"], on: { killed(): void; paused(): void }) {
  return api.handleStatus({
    cleanup: (killed) => void (killed && on.killed()),
    onSuspend: () => (api.isHeldOnlyBy("world") === false && on.paused(), true),
  });
}

type NamedErrorHandlers = Record<string, false | (() => void | Promise<void>)>;

/** The navpaths overlay's marks of our process group, e.g. picks, or a move's points to come — see `docs/navcat.md` */
function marksOf({ api, w }: Pick<JshCli.RunArg, "api" | "w">) {
  const group = `${api.meta.sessionKey}:${api.meta.pgid}`;
  return {
    add(point: JshCli.PointAnyFormat, text: string) {
      const { x, y } = w.helper.parseGroundPoint(point);
      w.debug?.navpaths?.addMark(group, { x, y, text });
    },
    clear() {
      w.debug?.navpaths?.clearMarks(group);
    },
    /**
     * An npc's points to come, numbered from `from` of `total` if more than one, but none of a wasd key's.
     * Returns a function clearing them, unless replaced since, e.g. once their move settles.
     */
    moves(npcKey: string, points: MaybeMeta<JshCli.PointAnyFormat>[], from = 1, total = points.length) {
      if (points.some((point) => point.meta?.wasd === true)) return () => {};
      const marks = points.map((point, i) => {
        const { x, y } = w.helper.parseGroundPoint(point);
        return { x, y, text: total > 1 ? `${npcKey} ${from + i}` : npcKey, npcKey };
      });
      const navpaths = w.debug?.navpaths;
      navpaths?.setMarks(group, marks);
      return () => void (navpaths?.marks.get(group) === marks && navpaths.clearMarks(group));
    },
  };
}

/**
 * Lowers their phaser, kept in hand. See `stow`
 * ```sh
 * lower kate
 * lower guard-{0..2}
 * ```
 */
export function lower({ api, args, w }: JshCli.RunArg, opts: { npcKey?: string } = api.jsArg(args, { npc: "npcKey" })) {
  api.setPausable("world", false);
  for (const npcKey of namedNpcs({ api, args, w }, opts, { orPlayer: true }))
    w.e.act(npcKey, { type: "arm", on: false });
}

/**
 * Usage
 * ```sh
 * move npc:rob to:$( pick 1 )
 * move npc:rob to:$( pick 3 )
 *
 * move rob to:$( pick 1 )
 * move rob --back to:$( pick 1 )
 * move rob --strafe to:$( pick 1 )
 * # back up to nearby targets
 * move rob --backstep to:$( pick 1 )
 *
 * # move immediately
 * pick | move npc:rob
 *
 * # move along picked path
 * pick | move npc:rob along
 *
 * # to the navigable point nearest a target which is neither doable nor navigable
 * move rob near to:$( pick 1 )
 *
 * move rob to:$( pick 1 ) facing:$( pick 1 )
 * move rob --fast to:$( pick 1 )
 * # fade onto or off a doable however far, rather than walking up to it
 * move rob --far to:$( pick 1 )
 * # walk onto the target rather than stopping short
 * move rob --exact to:$( pick 1 )
 * ```
 */
export async function move(
  ct: JshCli.RunArg,
  opts: Omit<JshCli.MoveOpts, "to"> & {
    to?: JshCli.PointAnyFormat | JshCli.PointAnyFormat[];
    along?: boolean;
    force?: boolean;
  } = ct.api.jsArg(ct.args, {
    npc: "npcKey",
    "--fast": "fast",
    "--walk": "fast:false",
    "--force": "force",
    "--backwards": "backwards",
    "--back": "backwards",
    "--strafe": "strafe",
    "--backstep": "backstep",
    "--far": "far",
    "--sneak": "sneak",
    "--exact": "exact",
  }),
) {
  if (!opts.to && ct.api.isTtyAt(0)) {
    throw Error("opts.to required when not piping");
  }
  // undefined will throw later
  opts.npcKey ??= getFirstUnknownNaked(opts) as string;

  if (opts.to) {
    await move_const(ct, { ...opts, to: opts.to });
  } else if (!opts.along) {
    await move_next(ct, opts);
  } else {
    await move_lazy(ct, opts);
  }
}

/**
 * move to point or smoothly along points
 * e.g. `move npc:rob to:$( pick 3 )`
 */
async function move_const(
  ct: JshCli.RunArg,
  opts: Omit<JshCli.MoveOpts, "to"> & {
    to: JshCli.PointAnyFormat | JshCli.PointAnyFormat[];
    force?: boolean;
  } = ct.api.jsArg(ct.args, { npc: "npcKey" }),
) {
  const fixedPoints = isArrayOfPoints(opts.to) ? opts.to : [opts.to];

  const { getNpc, pendingMoves, processHandled, movePausable } = moveHandling(ct, {
    npcKey: opts.npcKey,
    force: opts.force,
  });

  const marks = marksOf(ct);

  try {
    pendingMoves.push(...fixedPoints);
    let next: undefined | JshCli.PointAnyFormat;

    while ((next = pendingMoves.shift())) {
      const npc = getNpc();
      if (npc === undefined) break;
      marks.moves(npc.key, [next, ...pendingMoves], fixedPoints.length - pendingMoves.length, fixedPoints.length);
      await movePausable({
        ...moveFlags(opts),
        npcKey: npc.key,
        to: next,
        arrive: pendingMoves.length === 0,
      });
    }
  } finally {
    marks.clear();
    processHandled.dispose();
  }
}

/**
 * move smoothly along lazily supplied path
 * e.g. `pick | move npc:rob along`
 */
async function move_lazy(
  ct: JshCli.RunArg,
  opts: Omit<JshCli.MoveOpts, "to"> & {
    force?: boolean;
  } = ct.api.jsArg(ct.args, { npc: "npcKey" }),
) {
  const { api, w } = ct;

  const { getNpc, pendingMoves, processHandled, movePausable } = moveHandling(ct, {
    npcKey: opts.npcKey,
    force: opts.force,
  });

  let pendingRead = api.read();
  const marks = marksOf(ct);

  try {
    while (true) {
      const readNext = pendingMoves.length === 0;
      const dst = pendingMoves.shift() ?? (await pendingRead);
      if (dst === api.eof) break;
      if (readNext) pendingRead = api.read();

      const npc = getNpc();
      if (npc === undefined) continue;
      /** Stopped short, e.g. at a door: none of what follows can be reached */
      const stopped = () => {
        pendingMoves.length = 0;
        api.flush();
      };

      const unmark = marks.moves(npc.key, [dst, ...pendingMoves]);
      const movePromise = movePausable(
        { ...moveFlags(opts), npcKey: npc.key, to: dst },
        { "not navigable": false, stuck: stopped, locked: stopped, "room full": stopped },
      );
      movePromise.then(unmark, unmark);

      // glide through destination if next step is a navigation
      await Promise.race([
        movePromise,
        pendingRead.then((next) => next !== api.eof && !w.npc.hasDoMeta(next?.meta ?? {}) && npc.preventArrival()),
      ]);
      await movePromise;
    }
  } finally {
    marks.clear();
    processHandled.dispose();
  }
}

/**
 * move immediately to latest destination
 * e.g. `pick | move npc:rob`
 */
async function move_next(
  ct: JshCli.RunArg,
  opts: Omit<JshCli.MoveOpts, "to"> & {
    force?: boolean;
  } = ct.api.jsArg(ct.args, { npc: "npcKey" }),
) {
  const { api, w } = ct;

  const { getNpc, pendingMoves, processHandled, movePausable } = moveHandling(ct, {
    npcKey: opts.npcKey,
    force: opts.force,
  });

  const marks = marksOf(ct);

  try {
    let pendingRead = api.read();
    let next: undefined | MaybeMeta<JshCli.PointAnyFormat>;

    while ((next = pendingMoves.shift() ?? (await pendingRead)) !== api.eof && next) {
      const npc = getNpc();
      /** A step `wasd_delta --nav` blocked only turns them. Its point may be past the wall, so none walks to it */
      const turnOnly = next.meta?.look === true;
      /** A replay drives them: a key's move is still asked, and dropped, as it flashes the stop button */
      const driven = w.player.driven === true && next.meta?.wasd === true && w.player.is(npc?.key ?? "");
      // strafing, they keep their facing
      if (npc === undefined || (turnOnly && (driven || npc.isStrafing()))) {
        pendingRead = api.read();
        continue;
      }

      const step = driven ? next : heedWalls(w, npc, turnStep(w, npc, next));

      const unmark = marks.moves(npc.key, [step]);

      await Promise.race([
        (turnOnly
          ? npc.look({ at: step }).catch(() => {})
          : movePausable(
              { ...moveFlags(opts), npcKey: npc.key, to: step, arrive: next.meta?.preventArrive !== true },
              { "not navigable": false, occupied: false, stuck: false, locked: false, "room full": false },
            )
        ).then(unmark, unmark),
        (pendingRead = api.read()),
      ]);
    }
  } finally {
    marks.clear();
    processHandled.dispose();
  }
}

/** A step of `wasd_delta` as each of `w.e.keyedStep` turns it in turn, e.g. jsh `dodgem` past whom they heed */
function turnStep(w: JshCli.WorldState, npc: JshCli.Npc, next: MaybeMeta<JshCli.PointAnyFormat>) {
  if (next.meta?.wasd !== true || w.e.keyedStep.size === 0) return next;
  const from = w.helper.parseGroundPoint(next);
  let to: null | Geom.VectJson = null;
  for (const turn of w.e.keyedStep.values()) to = turn(w, npc, to ?? from) ?? to;
  return to === null ? next : { x: to.x, y: to.y, meta: next.meta };
}

/**
 * On a held step of `wasd_delta --nav`, `npc` heeds a wall near the way they go, by one ray: strafing, along their facing leant
 * the way they go, else along it leant right. Returns the step, or one dodging a doorway's frame. See `docs/npc-strafe.md`
 */
function heedWalls(w: JshCli.WorldState, npc: JshCli.Npc, next: MaybeMeta<JshCli.PointAnyFormat>) {
  if (next.meta?.preventArrive !== true || npc.nodeRef === null) {
    npc.anim.setNearWall(false);
    return next;
  }
  const { nodeRef, point } = npc; // a const stays narrowed inside `beside`
  const { armInNear, armInLean, armInSide, walkSquare } = npcConfig.dist;
  const near = armInNear[npc.anim.hurry === true ? "run" : "walk"];
  const to = w.helper.parseGroundPoint(next);
  const go = { x: to.x - npc.position.x, y: to.y - npc.position.z };
  const step = Math.hypot(go.x, go.y);
  const face = { x: -Math.sin(npc.rotation.y), y: -Math.cos(npc.rotation.y) };
  const strafing = npc.isStrafing();
  /** Their guard reaches past the navmesh's edge: at a walk they are upright */
  const guarded = strafing && npc.anim.hurry && !npc.anim.crouched;
  const dodge = guarded ? dodgeFrame(w, npc, go, face) : null;
  if (dodge !== null) {
    npc.anim.setNearWall("beside", dodge.room);
    return { ...dodge.to, meta: next.meta };
  }
  // not in a doorway, whose sides would read as a wall
  if ((w.e.npcToDoors[npc.key]?.inside ?? null) !== null) {
    npc.anim.setNearWall(false);
    return next;
  }
  const along = strafing ? face : go;
  /** The gun's side: a wall alongside, or one the arm turns towards */
  const right = { x: -along.y, y: along.x };
  const heading = strafing ? go : { x: go.x + armInLean * right.x, y: go.y + armInLean * right.y };
  /** Strafing, a closed door is a wall. Else they may be on their way through it */
  const filter = strafing ? npc.openDoorsFilter : npc.queryFilter;
  const { room, square, dir } = npc.roomAhead(point, nodeRef, near, along, heading, filter);
  /** Metres their step goes `along` */
  const onward = strafing ? go.x * face.x + go.y * face.y : step;
  /** Their step goes on past the wall, e.g. through a door just off their way */
  const past = onward > room + wasdConfig.minMove;
  /** Mostly alongside what is near, their fists clear it */
  const over = () => guarded && room < npc.anim.strafe.walkNear && onward <= step / 2 && guardClears(w, npc, dir);
  /** Strafing, they run on by a wall they slip past or reach over */
  const runsOn = () => strafing && ((past && room > wasdConfig.slipRoom) || over());
  /** Square on, and not a post, e.g. a thin wall between doors */
  const ahead = square >= walkSquare && !runsOn() && npc.clearBeside(point, nodeRef, dir, room, filter) === false;
  /** A wall by the gun: right of the way they go, else as they face now whilst it is in, e.g. mid-turn */
  const beside = () =>
    npc.roomAhead(point, nodeRef, armInSide, right, right).room < armInSide ||
    (npc.anim.wall.armIn !== null && npc.anim.isWallByArm());
  npc.anim.setNearWall(room < near ? (ahead ? "ahead" : "beside") : beside() ? "beside" : false, room, !past);
  return next;
}

/** Whether a strafing run's fists clear whatever is in their reach along unit `dir` */
function guardClears(w: JshCli.WorldState, npc: JshCli.Npc, dir: Geom.VectJson) {
  const { bottom, reach } = npcConfig.dist.strafeGuard;
  const { x, y } = npc.point;
  let clear = true;
  w.e.solidGrid.forEachOn({ x, y }, { x: x + dir.x * reach, y: y + dir.y * reach }, ({ top = Infinity }) => {
    clear = top <= bottom * npc.heightScale;
    return clear === false;
  });
  return clear;
}

/**
 * Strafing at a run through a doorway whose side they face, the step `to` which backs `npc` off its frame, on through it.
 * `room` is how far off the frame is. `null` if none is too near, in it or crossing it by their step `go`
 */
function dodgeFrame(w: JshCli.WorldState, npc: JshCli.Npc, go: Geom.VectJson, face: Geom.VectJson) {
  const { x, y } = npc.point;
  const doors = w.e.npcToDoors[npc.key];
  const { dodgeMin, dodgeOn } = wasdConfig;
  for (const gdKey of doors?.nearby ?? []) {
    const { normal, src, dst } = w.d[gdKey];
    if (Math.abs(face.x * normal.x + face.y * normal.y) > Math.SQRT1_2) continue; // they face through it
    const inside = doors.inside === gdKey;
    /** The share of their step at which they cross it */
    const t = inside ? 0 : ((src.x - x) * normal.x + (src.y - y) * normal.y) / (go.x * normal.x + go.y * normal.y);
    if (!(t >= 0 && t <= 1)) continue; // parallel, `t` may be `NaN`
    /** Metres to its ends the way they face, from where they cross it */
    const ends = [src, dst].map((end) => (end.x - x - t * go.x) * face.x + (end.y - y - t * go.y) * face.y);
    const [behind, ahead] = [Math.min(...ends), Math.max(...ends)];
    if (inside === false && (ahead < 0 || behind > 0)) continue; // past its ends
    const room = ahead - wallOutset;
    const back = npcConfig.dist.strafeGuard.reach - ahead;
    if (back < dodgeMin) return null;
    const step = Math.hypot(go.x, go.y);
    /** On at least as far as back, so at most 45 degrees off */
    const on = Math.max(back, dodgeOn);
    /** A whole step long: the crowd slows them near a target */
    const scale = step / Math.hypot(on, back);
    const [u, v] = [(on * scale) / step, back * scale];
    const slide = npc.getSlideResult({ x: go.x * u - face.x * v, y: go.y * u - face.y * v });
    return slide === null ? null : { room, to: slide.groundPoint };
  }
  return null;
}

/**
 * ```sh
 * open g0d29 g0d30
 * open door:g0d29
 * open doors:['g0d29','g0d30']
 * # held open: it never closes of itself until let go
 * open --hold g0d29
 * open --release g0d29
 * # as rob would, with his access
 * open g0d29 npc:rob
 * ```
 */
export function open(ct: JshCli.RunArg, opts: DoorActionOpts = ct.api.jsArg(ct.args, doorActionAliases)) {
  doorAction(ct, "open", opts);
}

export function pause({ api, w }: JshCli.RunArg) {
  api.setPausable("world", false); // else it pauses itself
  w.setDisabled(true);
}

/**
 * ```sh
 * pick
 * pick 1
 * pick meta.floor
 * pick meta.ceiling
 * pick meta.wall # maybe `config pickWalls true` first
 * pick | map meta.type
 * pick '({ meta }, ct) => meta.type === "floor" && ct.home.foo == 42'
 * pick as:meta.type
 * pick as:point
 * w npc.spawn "{ npcKey: 'rob', at: $( pick 1 ) }"
 * spawn npc:rob at:$( pick 1 )
 *
 * # multiple filters act as OR
 * pick meta.{nav,do}
 *
 * pick --long
 * # the pointer may drift, e.g. a long press whilst dragging the camera
 * pick --long --drift meta.npc as:meta | aim $( playerKey )
 * pick --drift
 * ```
 *
 * Priority:
 * - given `pick m` and `pick n` execution order wins
 * - given two `pick`s execution order wins
 * - `pick m` always executes before `pick`
 * - on execute `pick m --fifo` it defers priority
 */
export async function* pick(ct: JshCli.RunArg) {
  const { args, api, w } = ct;
  api.setPausable("world", false); // picking whilst paused

  // e.g. `pick --long` not `pick long` (filter)
  const opts = ct.api.jsArg(args, {
    "--left": "left", // left clicks only
    "--right": "right", // right clicks only
    "--long": "long", // long press only
    "--any": "any", // left or right permitted
    "--fifo": "fifo", // default lifo: new picks take priority over old ones
    "--drift": "drift", // the pointer may drift between down and up, e.g. dragging the camera
  });
  const operands = ct.api.getJsOperands(args, opts);

  if (opts.right !== true && opts.any !== true) {
    opts.left = true; // default to left clicks only
  }
  opts.long ??= false;

  const lastNumericOperand = operands.findLast(isStringInt);
  const hasNumericOperand = lastNumericOperand !== undefined;
  const explicitNumPicks = hasNumericOperand ? parseInt(lastNumericOperand, 10) : undefined;
  const maxExplicitPicks = 1024;

  /** Number of picks remaining */
  let numPicks = explicitNumPicks ?? Number.MAX_SAFE_INTEGER;
  if (explicitNumPicks !== undefined && explicitNumPicks > maxExplicitPicks) {
    numPicks = maxExplicitPicks;
    api.writeError(`${api.ansi.Yellow}warn: max explicit picks is ${maxExplicitPicks}`);
  }

  const lifo = opts.fifo !== true;
  const clickId = hasNumericOperand ? api.getUid() : undefined;

  // support `pick meta.floor`
  // support `pick '({ meta }, ct) => meta.type === "floor"'`
  const filters = operands
    .filter((x) => !isStringInt(x) && !x.startsWith("as:"))
    .map((filterDef) => api.generateSelector(api.parseFnOrStr(filterDef), [ct]));

  // support jsArg as:foo.bar.baz (apply selector)
  // const jsOpts = api.jsArg(args) as { as?: string };
  const selector = opts.as ? api.generateSelector(api.parseFnOrStr(opts.as)) : undefined;

  let eventsSub: import("@npc-cli/util").BasicSubscription;
  let userClosedToast = false;
  const marks = marksOf(ct);
  /** How many it has yielded, each marked in the navpaths overlay until our process group ends */
  let picked = 0;

  // suspend/resume handled by `api.isRunning()` below
  const handlers = api.handleStatus({
    cleanup() {
      w.view.clickIds = w.view.clickIds.filter(({ id }) => id !== clickId);
      eventsSub?.unsubscribe();
    },
  });

  try {
    if (clickId !== undefined) {
      // a bounded pick's hud-toast, its "x" ending it
      w.hud?.addToast(`pick-${clickId}`, () => ({
        label: `pick ${numPicks}`,
        title: `\`${api.meta.sessionKey}\` pid \`${api.meta.pid}\``,
        end: () => ((userClosedToast = true), eventsSub?.unsubscribe()),
      }));
    }
    if (clickId !== undefined && lifo === false && numPicks <= maxExplicitPicks) {
      // e.g. `pick 2` but not `pick 2 --fifo`
      w.view.clickIds.push(...Array.from({ length: numPicks }, () => ({ id: clickId, blocking: false })));
    }

    while (numPicks > 0) {
      if (clickId !== undefined && lifo === true) {
        // `pick 5` but not `pick 5 --fifo`
        w.view.clickIds.unshift({ id: clickId, blocking: true });
      }
      const output = await new Promise<null | JshCli.PickEvent>((resolve, reject) => {
        eventsSub = w.events.subscribe({
          next(e) {
            if (e.key !== "picked") {
              return;
            } else if (api.isRunning() === false) {
              return;
            } else if (e.clickId !== undefined && clickId === undefined) {
              return; // `pick {n}` overrides `pick`
            } else if (e.clickId !== undefined && clickId !== e.clickId) {
              return; // ignore other picks (possibly started after this one)
            }

            resolve(e); // Must resolve before tear-down induced by unsubscribe
            eventsSub.unsubscribe();
          },
        });
        eventsSub.add(() => (userClosedToast ? resolve(null) : reject(api.getKillError())));
      });
      if (output === null) break;

      if (
        (opts.left === true && output.rightDown === true) ||
        (opts.right === true && output.rightDown === false) ||
        opts.long !== output.longDown ||
        (output.drifted === true && opts.drift !== true)
      ) {
        continue;
      }

      if (filters.length === 0 || filters.some((filter) => filter(output))) {
        numPicks--;
        w.hud?.update(); // its hud-toast's count
        if (picked++ === 0) api.onGroupEnd(marks.clear);
        marks.add(output, `pick ${picked}`);
        yield selector ? selector(output) : output;
      } else if (clickId !== undefined && lifo === false) {
        // - need to ignore this pick
        // - we'll put incoming blocking before current
        w.view.clickIds = w.view.clickIds
          .filter(({ blocking }) => blocking)
          .concat(
            { id: clickId, blocking: false },
            w.view.clickIds.filter(({ blocking }) => !blocking),
          );
      }
    }
  } finally {
    w.view.clickIds = w.view.clickIds.filter(({ id }) => id !== clickId); // e.g. one left by its "x"
    w.hud?.removeToast(`pick-${clickId}`);
    handlers.dispose();
  }
}

/**
 * Aims `npcKey` at a part (`w.guns.aimAt`) until let go of: once aimed, else by a tilt, a cancel or lowering.
 * Held, it follows whilst the target is in sight. Out of sight, it lets go and draws in, their facing held.
 * The target dying or going lets go. A kill lets go too, lowering the phaser if `raised` by this aim
 */
async function aimAtPart(
  { api, w }: Pick<JshCli.RunArg, "api" | "w">,
  npcKey: string,
  at: { npcKey: string; part: string; held: boolean; raised: boolean },
) {
  const set = () => {
    w.guns.aimAt(npcKey, at);
    return w.guns.arms.get(npcKey)?.aimAt ?? null;
  };
  /** Ours as set, `null` whilst out of sight */
  let aimed = set();
  const target = w.n[at.npcKey];
  const gone = () => w.n[at.npcKey] !== target || target.anim.dead === true;
  const followed = at.held === true ? inSight.follow(w, npcKey, at.npcKey) : null;
  /** Lowered, aimed elsewhere by another, or let go of whilst awaiting them, e.g. a level */
  const replaced = () => {
    const arm = w.guns.arms.get(npcKey);
    return arm?.armed !== true || arm.aimAt !== aimed || (aimed === null && arm.drawnIn !== true);
  };
  /** The player in follow.aim locks on: let go once out of it */
  const lockOn = npcKey === w.player.key && w.player.gaze;
  let lost = false;
  if (lockOn) w.hud?.update(); // the follow hud-toast shows the lock
  const task = new Task();
  const handlers = api.handleStatus({ cleanup: () => task.cancel() });
  try {
    await task.run(() =>
      task.until(() => {
        if (w.disabled === true) return false; // paused: nothing moves, so nothing to look at
        if (gone() || replaced()) return true;
        const sees = followed === null || followed.sight.sees;
        lost = lockOn && w.player.gaze === false;
        if (lost) return true;
        if (sees === (aimed !== null)) return false; // as it should be
        if (sees === false) w.guns.aimAt(npcKey, null);
        aimed = sees ? set() : null;
        w.guns.drawIn(npcKey, sees === false, followed?.sight.lastSeen); // faced till seen again
        return false;
      }),
    );
  } finally {
    handlers.dispose();
    followed?.stop();
    if (aimed === null) w.guns.drawIn(npcKey, false);
    if (lockOn) w.hud?.update();
  }
  const ours = w.guns.arms.get(npcKey)?.aimAt === aimed;
  if (ours && aimed !== null && (task.isCancelled || gone() || lost)) w.guns.aimAt(npcKey, null);
  if (task.isCancelled && ours && at.raised) w.guns.disarm(npcKey); // put back as found
  if (task.isCancelled) throw api.getKillError();
}

export function play({ api, w }: JshCli.RunArg) {
  api.setPausable("world", false); // else it starts paused
  w.setDisabled(false);
}

/**
 * Pose an npc `as` something, facing and pointing `at` where an npc stands now. A pose never tracks: see `aim` and `look`.
 * It is held until they move, are armed, something else takes that arm, they die, or it is killed.
 * A behaviour's move, e.g. a sidestep, keeps it. Drawn in whilst another npc or a wall is too close.
 * `aim` raises their phaser and aims once. `talk_left` gestures with the left arm, beside a right arm's pose.
 * `shake` is a one-off "no" of the head.
 * A clip's own name shows it whole, releasing one in pain or pacified. A crouch, `crouch_half` or `crouch_cover`, is
 * kept, moving too, until another clip is shown. `crawl` takes them down on their belly, another pose back up first.
 * `head` turns their head alone to an npc or point once, their body left as it is, until a bare `pose` lets it go.
 * Several npcs are posed alike, skipping any who do not exist
 * ```sh
 * pose rob as:point
 * pose rob as:point at:npc-0
 * pose rob as:aim at:npc-0
 * pose rob as:talk_left at:npc-0
 * pose rob as:shake
 * pose rob as:crouch_cover
 * pose rob as:crawl
 * pose npc-0 as:breathe
 * pose rob head:npc-0
 * pose rob head:[3,0,4]
 * pose rob
 * pose npc-{0..10} as:breathe
 * pose $( w n | keys | split ) as:breathe
 * ```
 */
export async function pose({ api, args, w }: JshCli.RunArg, opts: PoseOpts = api.jsArg(args)) {
  const npcKeys = api.getJsOperands(args, opts);
  if (npcKeys.length === 0)
    throw Error("usage: pose npcKey… [as:pose] [at:npcKey] [eyes:look] [blink:count] [head:npcKey|point]");
  const npcs = npcKeys.length === 1 ? [w.npc.get(npcKeys[0])] : npcKeys.flatMap((key) => w.n[key] ?? []);
  await Promise.all(npcs.map((npc) => poseOne(api, w, npc, opts)));
}

/** `pose` for one npc */
async function poseOne(api: JshCli.RunArg["api"], w: JshCli.WorldState, npc: JshCli.Npc, opts: PoseOpts) {
  // bare, their head is let go
  if ((opts.as ?? opts.eyes ?? opts.blink ?? opts.head) === undefined) return void poseHead(api, w, npc, null, false);
  if (opts.eyes !== undefined) poseEyes(npc, opts.eyes);
  if (opts.blink !== undefined) npc.anim.blink(opts.blink);
  await Promise.all([
    opts.head === undefined ? undefined : poseHead(api, w, npc, opts.head, false),
    opts.as === undefined ? undefined : poseAs(api, w, npc, opts.as, opts.at),
  ]);
}

type PoseOpts = {
  as?: string;
  at?: string;
  eyes?: EyesKey;
  blink?: number;
  head?: null | string | Geom.VectJson;
};

/** Their eyes, apart from any pose — see `docs/skin-slices.md` */
function poseEyes(npc: JshCli.Npc, eyes: EyesKey) {
  const looks: EyesKey[] = [...eyeFrames, "shifty"];
  if (looks.includes(eyes) === false) throw Error(`eyes: expected one of: ${looks}`);
  npc.anim.setEyes(eyes);
}

/** `pose … head:`: their head alone turns to an npc or point. `track`, from `look:`, follows the npc until killed or replaced */
async function poseHead(
  api: JshCli.RunArg["api"],
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  head: null | string | Geom.VectJson,
  track: boolean,
) {
  heads.get(npc.key)?.(); // a new one replaces any tracking
  const target = typeof head === "string" ? w.npc.get(head) : null;
  const point = target === null && head !== null ? w.helper.parseGroundPoint(head as Geom.VectJson) : null;
  const at = () => (target === null ? point : { x: target.position.x, y: target.position.z });
  if (track === true && target === null) throw Error("look: expected npcKey, else head: for a point");
  npc.anim.turnHeadTo(at());
  if (track === false || target === null) return;

  const task = new Task();
  let replaced = false;
  const replace = () => {
    replaced = true;
    task.cancel();
  };
  heads.set(npc.key, replace);
  const handlers = api.handleStatus({ cleanup: () => task.cancel() });
  try {
    await task.run(async () => {
      while (w.n[npc.key] === npc && w.n[target.key] === target) {
        await task.wait(w.npc.nextTick()); // none comes whilst the World is paused
        if (api.isRunning()) npc.anim.turnHeadTo(at()); // suspended, it stays where it is
      }
    });
  } finally {
    handlers.dispose();
    if (heads.get(npc.key) === replace) heads.delete(npc.key);
    if (replaced === false && w.n[npc.key] === npc) npc.anim.turnHeadTo(null);
  }
  if (task.isCancelled && replaced === false) throw api.getKillError();
}

/** By npcKey, how to end their head's tracking: a new `head` or `look` replaces it */
const heads = new Map<string, () => void>();

/** `pose … as:`: a shake, their phaser aimed once, a clip shown whole, else an upper-body pose held — see `poseUpper` */
async function poseAs(api: JshCli.RunArg["api"], w: JshCli.WorldState, npc: JshCli.Npc, as: string, at?: string) {
  if (as === "shake") return npc.anim.shakeHead(); // over any pose
  if (as === "crawl") return void w.e.act(npc.key, { type: "crawl", on: true }); // as a long `c`, else a shake of the head
  if (as === "aim") {
    needGun(w, npc.key);
    return aimOne({ api, w }, npc.key, { at }, false);
  }
  if (!(as in poseConfig.poses) && as in w.npc.clips)
    return w.e.act(npc.key, { type: "pose", clip: as as keyof typeof w.npc.clips });
  if (!(as in poseConfig.poses)) throw Error(`as: expected one of: ${[...keys(poseConfig.poses), "shake"]}, or a clip`);
  const target = at === undefined || at === npc.key ? undefined : w.npc.get(at);
  return poseUpper(api, w, npc, as as PoseKey, target, false);
}

/**
 * An upper-body pose of one arm, facing and pointing at `target`'s `part`, else head: where they stand now, or wherever they go if `track`.
 * Held until they are armed, die, or it is killed or replaced. Untracked, until they move. Tracked, until `target` dies.
 * `to` may be a spot instead, `y` metres up, which stays put.
 * Drawn in by a neighbour or a wall
 */
async function poseUpper(
  api: JshCli.RunArg["api"],
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  as: PoseKey,
  to: undefined | JshCli.Npc | { point: Geom.VectJson; y: number },
  track: boolean,
  part?: string,
) {
  const target = to !== undefined && "key" in to ? to : undefined;
  const entry: PoseEntry = poseConfig.poses[as];
  const { side } = entry;
  const { face } = npc.anim;
  const upper = npc.anim.upperOf(side);
  /** Its clips in any posture */
  const clips = new Set(postures.flatMap((p) => Object.values(poseClipsOf(entry, p))));
  const mine = () => upper.target === 1 && clips.has(upper.key);
  /** Scratch for `pointOn` */
  const partAt = target?.position.clone();
  /** Where on `t` they point: the middle of `part`, else their head */
  const pointOn = (t: JshCli.Npc) => {
    if (part === undefined || partAt === undefined)
      return { point: { ...t.point }, y: t.position.y + t.anim.headHeight.y };
    bodyPartPoint(t, part, partAt);
    return { point: { x: partAt.x, y: partAt.z }, y: partAt.y };
  };
  /** Where they point, kept as it is now unless `target` is tracked */
  const fixed = to === undefined ? null : "key" in to ? pointOn(to) : to;
  /** Tracked, whether they see `target`: out of sight, they point where it was last seen, drawn in */
  const followed = track === true && target !== undefined ? inSight.follow(w, npc.key, target.key) : null;
  /** A gun held up whilst crouched, not raised, gives way */
  const tucked = upper.key === poseConfig.poses.aim.avoid && w.guns.isArmed(npc.key) === false;
  if (upper.target === 1 && mine() === false && tucked === false)
    throw Error(`${npc.key}: their ${side} arm is taken: ${upper.key}`);

  /** Each arm's pose is apart */
  const poseKey = `${npc.key}:${side}`;
  posing.get(poseKey)?.("replaced");
  let ended: undefined | "armed" | "died" | "killed" | "moved" | "replaced";
  let end = (_why: NonNullable<typeof ended>) => {};
  const done = new Promise<void>((resolve) => {
    end = (why) => {
      ended ??= why;
      resolve();
    };
  });
  posing.set(poseKey, end);
  const sub = w.events.subscribe({
    next(e) {
      if (e.key === "started-moving" && e.npcKey === npc.key && e.auto !== true && track === false) end("moved");
      if (e.key === "npc-hurt" && e.dead === true && (e.npcKey === npc.key || (track && e.npcKey === target?.key)))
        end("died");
      if (e.key === "door-opening" || e.key === "door-closed") {
        const doors = w.e.npcToDoors[npc.key]; // only a door they are by may be the wall
        if (doors?.inside === e.gdKey || doors?.nearby.has(e.gdKey) === true) wallX = Number.NaN;
      }
      if (e.key === "guns" && e.armed === true && e.npcKeys.includes(npc.key)) {
        if (mine()) npc.anim.setUpper(null, { side }); // at once, for theirs to take
        end("armed");
      }
    },
  });
  const handlers = api.handleStatus({ cleanup: () => end("killed") });

  /** Ours alone to clear: where their arm points, and the facing behind it. Taken over from a pose this replaces */
  const armAim =
    upper.aim !== null && poseAims.has(upper.aim)
      ? (upper.aim as { at: typeof npc.position; from: typeof npc.position; weight: number })
      : { at: npc.position.clone(), from: npc.position.clone().fromArray(poseConfig.aimFrom), weight: 0 };
  poseAims.add(armAim);
  let ownAim: typeof face.aim = face.aim !== null && poseAims.has(face.aim) ? face.aim : null;
  /** Where the arm is headed, which a raised arm eases to */
  const armGoal = npc.position.clone();
  let holdUntil = 0;
  let secs = w.gameTime.now();
  /** A wall along their arm: cast again only once they move, it turns, or a door changes, at most every `wallPollSecs` */
  let [byWall, wallPolled, wallX, wallZ, wallRy] = [false, -Infinity, Number.NaN, Number.NaN, Number.NaN];
  /** Someone in the arm's way, polled every `wallPollSecs`, as others move too */
  let [byNpc, npcPolled] = [false, -Infinity];
  /** Where the arm points: at whom they point, else ahead */
  const way = { x: 0, y: 0 };
  try {
    if (npc.isMoving() && track === false) end("moved");
    else npc.anim.setUpper(poseClipsOf(entry, npc.anim.posture).upper, { side });
    while (ended === undefined && w.n[npc.key] === npc && mine()) {
      if (track && target !== undefined && w.n[target.key] !== target) break; // gone
      const delta = w.gameTime.now() - secs;
      secs += delta;
      const { upper: clipKey, avoid } = poseClipsOf(entry, npc.anim.posture);
      const unseen = followed?.sight.sees === false;
      // a neighbour or a wall: drawn in, it is never walked through, nor through a wall
      if (avoid !== null) {
        const { x, z } = npc.position;
        const kind = w.guns.arms.get(npc.key)?.look.kind ?? "phaser";
        const gun = side === "right" && w.guns.holds(npc.key) ? poseConfig.gunNear + kindReach(kind) * npcScale : 0;
        way.x = fixed === null ? -Math.sin(npc.rotation.y) : fixed.point.x - x;
        way.y = fixed === null ? -Math.cos(npc.rotation.y) : fixed.point.y - z;
        const armRy = Math.atan2(way.x, way.y);
        /** Never looked, a door changed, or they moved or it turned since */
        const moved =
          Number.isNaN(wallX) ||
          Math.abs(x - wallX) > wallMovedM ||
          Math.abs(z - wallZ) > wallMovedM ||
          Math.abs(armRy - wallRy) > wallTurnedRad;
        if (moved && secs - wallPolled >= wallPollSecs) {
          byWall = isWallAlong(npc, way, poseConfig.wallNear + gun);
          [wallPolled, wallX, wallZ, wallRy] = [secs, x, z, armRy];
        }
        if (secs - npcPolled >= wallPollSecs) {
          const near = poseConfig.bodyNear + (byNpc ? poseConfig.clearM : 0);
          [byNpc, npcPolled] = [isNpcAlong(w, npc, side, way, poseConfig.reach + gun, near, fixed), secs];
        }
        if (unseen || byWall || byNpc) holdUntil = secs + poseConfig.holdSecs;
      }
      const next = avoid !== null && holdUntil > secs ? avoid : clipKey;
      if (upper.key !== next) {
        npc.anim.setUpper(next, { side, swapSecs: next === avoid ? poseConfig.drawInSecs : undefined });
      }

      if (track && target !== undefined && fixed !== null) {
        if (unseen && followed !== null) Object.assign(fixed.point, followed.sight.lastSeen);
        else {
          const on = pointOn(target);
          Object.assign(fixed.point, on.point);
          fixed.y = on.y;
        }
      }
      if (fixed !== null && (face.aim === null || face.aim === ownAim)) {
        face.aim = ownAim = { at: fixed.point, rate: 1, untilRest: false };
        poseAims.add(ownAim);
      }
      // the arm aims from the right forearm's frame
      if (fixed !== null && side === "right" && (upper.aim === null || upper.aim === armAim)) {
        armGoal.set(fixed.point.x, fixed.y, fixed.point.y);
        // raised, e.g. taken over, it eases onto a new part
        armAim.at.lerp(armGoal, armAim.weight > 0 ? 1 - Math.exp(-delta / poseConfig.aimSecs) : 1);
        const step = delta / poseConfig.aimSecs;
        armAim.weight = Math.max(0, Math.min(1, armAim.weight + (next === avoid ? -step : step)));
        upper.aim = armAim;
      }
      await Promise.race([w.npc.nextTick(), done]); // a tick never comes whilst paused
    }
  } finally {
    if (ended !== "replaced" && ended !== "armed" && mine()) npc.anim.setUpper(null, { side });
    // replaced, the next pose takes them over
    if (ended !== "replaced" && face.aim === ownAim) face.aim = null;
    if (ended !== "replaced" && upper.aim === armAim) upper.aim = null;
    if (posing.get(poseKey) === end) posing.delete(poseKey);
    followed?.stop();
    sub.unsubscribe();
    handlers.dispose();
  }
  if (ended === "killed") throw api.getKillError();
}

/** A wall within `reach` metres of navmesh from them, `way` along it */
function isWallAlong(npc: JshCli.Npc, way: Geom.VectJson, reach: number) {
  const { nodeRef, point } = npc;
  return nodeRef !== null && npc.roomAhead(point, nodeRef, reach, way, way).room < reach;
}

/** Someone's body or head within `near` of their arm: `reach` along `way` from its shoulder, towards `on` if given. Not one below it */
function isNpcAlong(
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  side: "left" | "right",
  way: Geom.VectJson,
  reach: number,
  near: number,
  on: null | { y: number },
) {
  const unit = Math.hypot(way.x, way.y) || 1;
  const [fx, fz] = [way.x / unit, way.y / unit];
  // the shoulder as drawn: a pose may turn or lean it well off their middle
  const shoulder = npc.anim.upperOf(side).bones[0]?.bone.matrixWorld.elements;
  armFrom.x = shoulder?.[12] ?? npc.position.x;
  armFrom.y = shoulder?.[14] ?? npc.position.z;
  armTo.x = armFrom.x + fx * reach;
  armTo.y = armFrom.y + fz * reach;
  const shoulderY = shoulder?.[13] ?? npc.position.y + npc.anim.headHeight.y;
  /** Up at the shoulder, or at arm's length if they point down */
  const armY = shoulderY + Math.min(0, (on?.y ?? shoulderY) - shoulderY) * Math.min(1, reach / unit);
  /** Further than this from the shoulder, their middle and head are out of reach */
  const far = reach + near + headLeanM;
  for (const other of w.npc.near.atDoors(npc.key, w.npc.near.inReach(npc.key, 0))) {
    const { x, z } = other.position;
    if (Math.hypot(x - armFrom.x, z - armFrom.y) > far + (other.anim.crawling ? other.crawlLength : 0)) continue;
    const over = other.bodyOver(armY - poseConfig.bodyUnder);
    if (over === null) continue;
    if (geomService.getDistanceBetweenSegs(over.a, over.b, armFrom, armTo) < near) return true;
    const head = other.anim.upperHead.entry?.bone.matrixWorld.elements;
    if (head !== undefined && geomService.getDistanceToSeg({ x: head[12], y: head[14] }, armFrom, armTo) < near)
      return true;
  }
  return false;
}

/** Metres a head may lean out from their middle, e.g. crouched */
const headLeanM = 0.3;

/** The arm `isNpcAlong` tests, on the ground */
const [armFrom, armTo] = [
  { x: 0, y: 0 },
  { x: 0, y: 0 },
];

/** By npcKey and arm, how to end their pose: a new one replaces it */
const posing = new Map<string, (why: "replaced") => void>();
/** The arm and face aims poses set, which a pose replacing one takes over */
const poseAims = new WeakSet<object>();

/** A pose's clips as they stand, sit or lie */
function poseClipsOf(entry: PoseEntry, posture: (typeof postures)[number]) {
  const { upper, avoid } = posture === "stand" ? entry : (entry[posture] ?? entry);
  return { upper, avoid };
}

const postures = ["stand", "sit", "lie"] as const;

/** A held arm looks for a wall again at most every `wallPollSecs`, once moved `wallMovedM` or turned `wallTurnedRad` */
const [wallPollSecs, wallMovedM, wallTurnedRad] = [0.1, 0.02, 0.02];

/**
 * Psi on, or `off`: their hand goes to their temple. The player's, unless npcs are named. See `w.e.setPsi`, `docs/psi.md`.
 * It is theirs, not a process's, so like `aim` it returns at once
 * ```sh
 * psi
 * psi off
 * psi npc-0 npc-1
 * psi off npc-0
 * ```
 */
export function psi({ api, args, w }: JshCli.RunArg) {
  api.setPausable("world", false); // switches it whilst paused
  const on = args[0] !== "off";
  const npcKeys = on === true ? args : args.slice(1);
  if (npcKeys.length === 0) return w.player.psi(on);
  for (const npcKey of npcKeys) w.e.act(w.npc.get(npcKey).key, { type: "psi", on });
}

/**
 * Test if ray hits walls or closed doors.
 * ```sh
 * ray from:$( pick 1 ) to:$( pick 1 )
 * ray src:$( pick 1 ) dst:$( pick 1 )
 * ray ends:$( pick 2 ) as:cast
 * ray from:kate to:will
 * ray from:kate to:will as:point
 * ray from:kate to:will as:detail
 * ```
 */
export async function ray(
  { api, args, w }: JshCli.RunArg,
  opts: {
    src: JshCli.PointAnyFormat | string;
    dst: JshCli.PointAnyFormat | string;
    /** Both at once, e.g. `$( pick 2 )` */
    ends?: [JshCli.PointAnyFormat | string, JshCli.PointAnyFormat | string];
    /** Output boolean (default), point or detailed raycast. */
    as?: "bool" | "cast" | "point";
  } = api.jsArg(args, { from: "src", to: "dst" }),
) {
  const [src, dst] = (opts.ends ?? [opts.src, opts.dst]).map((p) => (typeof p === "string" ? w.e.getPoint(p) : p));
  const result = await w.e.raycast(src, dst);
  if (opts.as === "point") {
    return result.hit;
  } else if (opts.as === "cast") {
    return result;
  } else {
    return result.hit === null;
  }
}

/**
 * Paint marks at the feet of npc(s), or take them away: `circle` or `compass`, white unless coloured
 * ```sh
 * mark rob circle:red
 * mark npc:rob circle:red
 * mark rob kate circle:#4f4 compass
 * mark rob circle:none
 * mark rob
 * ```
 */
export function mark(
  { api, args, w }: JshCli.RunArg,
  { npcKey, ...opts }: { npcKey?: string } & Record<string, unknown> = api.jsArg(args, { npc: "npcKey" }),
) {
  const isMark = (key: string): key is NpcMarkKey => (npcMarkKeys as readonly string[]).includes(key);
  const words = getUnknownNakeds(opts).filter((key) => !isMark(key));
  const npcs = [...listOf(npcKey), ...words].map((key) => w.npc.get(key));
  if (npcs.length === 0) throw Error("expected an npc, e.g. `mark rob circle:red`");
  const given = Object.keys(opts).filter((key) => !words.includes(key));
  const unknown = given.find((key) => !isMark(key));
  if (unknown !== undefined) throw Error(`mark "${unknown}" not found: try ${npcMarkKeys.join(", ")}`);
  const marks = given.filter(isMark);
  for (const npc of npcs) {
    if (marks.length === 0) for (const key of npcMarkKeys) npc.setMark({ key, color: null });
    for (const key of marks) {
      const color = opts[key] === true ? undefined : `${opts[key]}`;
      npc.setMark({ key, color: color === "none" ? null : color });
    }
  }
}

/**
 * Put a coloured ring round an npc, or take it away
 * ```sh
 * ring npc:rob color:#33f
 * ring npc:rob
 * ```
 */
export function ring(
  { api, args, w }: JshCli.RunArg,
  opts: { npcKey: string; color?: string } = api.jsArg(args, { npc: "npcKey" }),
) {
  w.npc.get(opts.npcKey ?? args[0]).setRing(opts.color);
}

/**
 * remove npc(s) or runtime decor, assuming no name collisions
 *
 * This is an example of a function we wouldn't invoke via JS.
 * Instead we would use `w.e.removeNpcs` or `w.decor.remove`.
 *
 * Implicitly we're assuming npcKeys and runtime decorKeys
 * are disjoint, as are the literals "npcs" and "decor".
 *
 * ```sh
 * # remove all npcs but the player
 * remove npcs
 * # remove all runtime decor
 * remove decor
 * # remove specified npcs
 * remove rob kate
 * # remove runtime decor and an npc
 * remove test-decor-point will
 *
 * remove npc:rob
 * remove npcs:'["rob","kate"]'
 * # remove npcs and runtime decor whose keys match, never the player
 * remove /hazmat/
 * remove /^scp-0\d\d$/
 * ```
 */
export async function remove(
  { w, api, args }: JshCli.RunArg,
  opts: { npc?: string; npcs?: string[] | true } = api.jsArg(args),
) {
  const named = new Set([...args, opts.npc ?? "", ...(Array.isArray(opts.npcs) ? opts.npcs : [])]);
  /** Each `/…/` arg as a regex, its `g` flag dropped since it makes `test` stateful */
  const patterns = args.flatMap((arg) => {
    const [, source, flags = ""] = arg.match(/^\/(.+)\/([a-z]*)$/) ?? [];
    return source ? [new RegExp(source, flags.replace("g", ""))] : [];
  });
  const matches = (key: string) => patterns.some((pattern) => pattern.test(key));
  const npcKeys = Object.keys(w.n).filter(
    (key) => named.has(key) || (key !== w.player.key && (opts.npcs === true || matches(key))),
  );
  const decorKeys = Object.keys(w.decor.runtime.byKey).filter(
    (key) => named.has(key) || named.has("decor") || matches(key),
  );
  if (npcKeys.length > 0) w.e.removeNpcs(...npcKeys);
  if (decorKeys.length > 0) w.decor.remove(...decorKeys);
  setTimeout(() => w.view.forceUpdate(0.001), 30);
}

/**
 * The inverse of `grant`: door keys, or shield frequencies of their phaser
 * ```sh
 * revoke rob g0d29
 * revoke rob g0d{0..5}
 * revoke npc:rob all
 * revoke kate 3
 * ```
 */
export function revoke({ api, args, w }: JshCli.RunArg, opts: AccessOpts = api.jsArg(args, { npc: "npcKey" })) {
  setAccess({ api, args, w }, opts, false);
}

/**
 * The player says something, or `with:` does (`npc:` too). It ends once every word is said, in game time.
 * Suspended, they pause mid-line. A kill cuts them off. Another line from them ends it early
 * ```sh
 * say hi
 * say hi with:rob
 * say with:rob hi
 * say hi npc:rob secs:5
 * say hi with:rob for:10
 * say hi with:rob for:Infinity
 * say hi with:kate &  # carries on without waiting
 * say "Lights out in five" with:abe via:pa  # through every speaker on channel pa
 * ```
 */
export async function say(
  { api, args, w }: JshCli.RunArg<JshCli.PointAnyFormat>,
  opts: { with?: string; words?: string; secs?: number; via?: string } = api.jsArg(args, {
    as: "with",
    npc: "with",
    for: "secs",
  }),
) {
  const npcKey = opts.with ?? w.player?.key;
  if (npcKey === undefined) throw Error("no player");
  const npc = w.npc.get(`${npcKey}`);
  const words = opts.words ?? api.getJsOperands(args, opts).join(" ");
  if (!words) return;

  // `via:room` is their own room's
  const speakers = opts.via === undefined ? undefined : w.speech.speakersOf(`${opts.via}`, npc.key);
  const id = w.speech.say(npc.key, words, opts.secs, { speakers });
  /** Whether this line is still being said */
  const saying = () => w.speech.uttering.get(npc.key)?.id === id;
  let suspended = api.isRunning() === false;
  const task = new Task();
  /** Suspended, they stop mid-line, and pick up where they left off */
  const hold = (paused: boolean) => {
    suspended = paused;
    if (saying()) w.speech.setPaused(npc.key, paused);
    return true;
  };
  const handlers = api.handleStatus({
    onSuspend: () => hold(true),
    onResume: () => hold(false),
    cleanup: () => task.cancel(),
  });
  try {
    await task.run(() => task.until(() => suspended === false && saying() === false));
  } finally {
    handlers.dispose();
  }
  if (task.isCancelled === true) {
    w.speech.cutOff(npc.key, id);
    throw api.getKillError();
  }
}

/**
 * Switch shields on/off, define their frequency, or just list them all.
 * A shield is a decor rect with `meta.shield`, see `w.shields` and `grant`.
 * ```sh
 * shield
 * shield shield-1 --off
 * shield shield-1 --on
 * shield shield-1 shield-2 freq:3
 * shield shield-1 freq:null     # stops every phaser, kills none
 * ```
 */
export function shield(
  { api, args, w }: JshCli.RunArg,
  opts: { keys: string[]; freq?: null | number; enabled?: boolean } = api.jsArg(args, {
    "--on": "enabled",
    "--off": "enabled:false",
  }),
) {
  const keys = opts.keys ?? api.getJsOperands(args, opts);
  if (keys.length === 0 || (opts.enabled === undefined && opts.freq === undefined)) {
    if (keys.length > 0) throw Error("usage: shield [decorKey... [--on|--off] [freq:n]]");
    return [...w.shields.segs].map(([key, seg]) => `${key} freq:${seg.freq} (${seg.on ? "on" : "off"})`);
  }
  for (const key of keys) {
    w.shields.configure(key, {
      ...(opts.enabled !== undefined && { on: opts.enabled }),
      ...(opts.freq !== undefined && { freq: opts.freq }),
    });
  }
}

/**
 * Change an npc's skin. With no npc, lists the skins, those worn marked, with who wears them and their meta.
 * ```sh
 * skin
 * skin npc:rob medic-0
 * skin npc:rob as:medic-0
 * skin rob postdoc-0
 * skin rob as:r
 * skin rob head:medic-1
 * skin rob mask:scp-035 arms:d-0
 * skin rob head-:medic-1 body+:d-0
 * skin rob rightArm:d-0@leftArm
 * skin rob head:own
 * skin rob reset
 * skin rob clips:scp-035
 * skin rob clips:own
 * skin rob clips:brain_dead
 * ```
 * A part, e.g. `head:medic-1`, shows another skin's there alone (`npc.remapSkin`): `head-` its base, `head+` its overlay.
 * `mask` is `face+`. `own` takes it back, `reset` all. `clips` plays another skin's clips, e.g. scp-035's walk, or a set by its prefix, e.g. `brain_dead`. `own` its own.
 */
export async function* skin({ api, args, w }: JshCli.RunArg, opts: SkinOpts = api.jsArg(args, { npc: "npcKey" })) {
  opts.npcKey ??= getFirstUnknownNaked(opts) as string;
  if (opts.npcKey === undefined) {
    const keys = w.npc.skin.entries.map((entry) => entry.key);
    const keyWidth = Math.max(...keys.map((key) => key.length));
    const { White, Grey, GreyDark, Reset } = api.ansi;
    for (const key of keys) {
      const wearers = Object.values(w.n).flatMap((npc) => (npc.skinKey === key ? [npc.key] : []));
      const shade = wearers.length > 0 ? White : Grey;
      const mark = wearers.length > 0 ? "*" : " ";
      const worn = wearers.length > 0 ? ` ${GreyDark}worn by ${shade}${wearers.join(", ")}` : "";
      const meta = describeSkinMeta(key, w.npc.getSkinMeta(key));
      const tail = `${worn}${meta ? ` ${GreyDark}meta ${shade}${meta}` : ""}`;
      yield `${shade}${mark} ${tail ? key.padEnd(keyWidth) : key}${tail}${Reset}`;
    }
    return;
  }
  const npc = w.npc.get(opts.npcKey);
  const isPart = (key: string) => {
    const name = key.replace(/(-|\+|Base|Overlay)$/, "");
    return name === "mask" || name in skinParts || name in skinPartGroups;
  };
  const tokens = keys(opts).flatMap((key) => (isPart(key) ? [`${key}:${opts[key]}`] : []));
  if (opts.reset === true) tokens.unshift("reset");
  if (tokens.length > 0) npc.remapSkin(tokens.join(" "));
  if (typeof opts.clips === "string")
    npc.setClipsOf(
      opts.clips === "own" ? null : `${opts.clips}_breathe` in w.npc.clips ? opts.clips : skinKeyOf(w, opts.clips),
    );
  if (tokens.length > 0 || opts.clips !== undefined) return void w.view.forceUpdate();
  npc.setSkin(skinKeyOf(w, `${(opts.as ??= getLastUnknownNaked(opts) ?? "robot-0")}`));
  w.view.forceUpdate();
}

/** `skin`'s options: besides these, a part's remap, e.g. `head: "medic-1"` */
type SkinOpts = { npcKey: string; as?: string; reset?: boolean; clips?: string } & Record<string, unknown>;

/** The skin key `prefix` begins, else an error: no match gives the default, which is not what was asked for */
function skinKeyOf(w: JshCli.RunArg["w"], prefix: string) {
  const skinKey = w.npc.findSkinKey(prefix);
  if (skinKey.startsWith(prefix) === false) throw Error(`skin "${prefix}" not found`);
  return skinKey;
}

/** A skin's meta as its svg title gives it, e.g. `noEyes limbs=0.5`: `eyes` if found, `prefix` only if not its key's */
function describeSkinMeta(skinKey: string, meta: Meta) {
  return Object.entries(meta)
    .filter(([name, value]) => name !== "skinKey" && !(name === "prefix" && skinKey.startsWith(`${value}-`)))
    .map(([name, value]) => (value === true || name === "eyes" ? name : `${name}=${value}`))
    .join(" ");
}

/**
 * ```sh
 * spawn npc:foo at:[7,0,7]
 * spawn npc:rob at:$( pick 1 )
 * spawn rob at:$( pick 1 )
 *
 * # skinKey inherited from npcKey
 * spawn mtf-0 scp-1000 at:$( pick 2 )
 *
 * # spawn multiple
 * spawn mtf-2 scp-106 at:$( pick 2 )
 * spawn test-{1,2} at:$( pick 2 ) facing:$( pick 2 ) as:mtf
 * pick | spawn npc:rob-
 *
 * spawn npc:rob at:$( pick 1 ) angle:3.14
 * spawn npc:rob at:$( pick 1 ) facing:$( pick 1 )
 *
 * # alternating (at, facing)
 * pick | spawn npc:rob- facing
 *
 * pick | spawn npc:rob-
 *
 * # skins in turn: those starting d, else those listed
 * pick 3 | spawn npc:d- as:d
 * pick 3 | spawn npc:d- as:d-0,medic-1,ra-2
 *
 * # ignore errors when not reading from stdin: non placable or doable
 * pick | spawn force npc:rob-
 *
 * # dead, off the navmesh too: fallen, or by clip
 * spawn rob at:$( pick 1 ) dead
 * spawn rob at:$( pick 1 ) dead:die_back
 * ```
 */
export async function spawn(
  { api, args, w, datum }: JshCli.RunArg<JshCli.PointAnyFormat>,
  opts: JshCli.SpawnOpts & { force?: boolean } = api.jsArg(args, {
    npc: "npcKey",
    to: "at",
    skin: "as",
    towards: "facing",
    "--facing": "facing",
    "--towards": "facing",
  }),
) {
  api.setPausable("world", false); // can spawn while paused

  // support e.g. `spawn rob at:$( pick 1 )`
  opts.npcKey ??= getFirstUnknownNaked(opts) ?? (api.isTtyAt(0) ? "npc" : "npc-");
  if (booleanJsOptSomewhere.has(opts.npcKey)) throw Error(`${opts.npcKey}: an option's name, never an npc's`);

  /** prevent spawns into rooms where max-walkers is reached i.e. confined spaces */
  const spawnUnderMax = async (o: JshCli.SpawnOpts) => (
    throwOnMaxWalkers(w, o), w.npc.spawn({ ...o, as: o.as ?? ownSkinOf(w, o.npcKey) })
  );
  const skins = skinsOf(w, opts.as);
  /** The nth spawn's skin, cycling through `skins` */
  const nthSkin = (n: number) => skins?.[n % skins.length] ?? opts.as;

  const npcKeys = getUnknownNakeds(opts);
  if (api.isTtyAt(0) && npcKeys.length > 1) {
    // several, each at its own point, e.g. `spawn mtf-2 scp-106 at:$( pick 2 )`
    const ats = isArrayOfPoints(opts.at) ? opts.at : [];
    if (ats.length !== npcKeys.length) throw Error(`expected at: ${npcKeys.length} points, one per npc`);
    const facings = isArrayOfPoints(opts.facing) ? opts.facing : undefined;
    for (const [i, npcKey] of npcKeys.entries()) {
      await spawnUnderMax({ ...opts, npcKey, at: ats[i], facing: facings?.[i] ?? opts.facing, as: nthSkin(i) });
    }
    return;
  }
  if (api.isTtyAt(0)) {
    return await spawnUnderMax({ ...opts, as: nthSkin(0) });
  }

  function ignoreSpawnErrors(e: unknown) {
    const ignored = ["not placable", "not doable", "room full"];
    if (opts.force && e instanceof Error && ignored.includes(e.message)) {
      numSpawns--;
      return;
    }
    throw e;
  }

  let numSpawns = 0;
  if (!opts.facing) {
    while ((datum = await api.read()) !== api.eof) {
      await spawnUnderMax({ ...opts, npcKey: `${opts.npcKey}${numSpawns}`, as: nthSkin(numSpawns++), at: datum }).catch(
        ignoreSpawnErrors,
      );
    }
    return;
  }

  while (true) {
    await spawnUnderMax({
      ...opts,
      npcKey: `${opts.npcKey}${numSpawns}`,
      as: nthSkin(numSpawns++),
      at: await api.read(),
      facing: await api.read(),
    }).catch(ignoreSpawnErrors);
  }
}

/**
 * Puts their phaser away, lowered and out of hand, until `aim` draws it again
 * ```sh
 * stow kate
 * ```
 */
export function stow({ api, args, w }: JshCli.RunArg, opts: { npcKey?: string } = api.jsArg(args, { npc: "npcKey" })) {
  api.setPausable("world", false);
  for (const npcKey of namedNpcs({ api, args, w }, opts, { orPlayer: true })) w.e.act(npcKey, { type: "stow" });
}

/**
 * The inverse of `give`: `psi`, items taken away outright, not put down, or fittings off their phaser.
 * An item they lack but which lies on the map, by its decor key or the nearest of a kind, they walk up to and pick up
 * ```sh
 * take rob item:phaser
 * take rob items:"psi phaser"
 * take phaser from:rob
 * take phaser from:kate,rob
 * take laser from:kate
 * take item:smg-1 kate
 * take item:rifle kate
 * ```
 */
export async function take(
  { api, args, w }: JshCli.RunArg,
  opts: CarryOpts = api.jsArg(args, { npc: "npcKey", from: "npcKey", item: "items" }, { array: { items: true } }),
) {
  api.setPausable("world", false);
  const { npcKeys, items } = carryOf(w, opts);
  await killable(api, async (task) => {
    for (const npcKey of npcKeys)
      for (const name of items) {
        if (carries(w, npcKey, name) === true) {
          if (name === "laser") w.npcFocus.setLaser(npcKey, false);
          else w.e.revokeItem(npcKey, name as ItemKind);
          continue;
        }
        // lying on the map: by its key, else the nearest of that kind
        const decorKey = typeof w.decor.byKey[name]?.meta.item === "string" ? name : nearestItem(w, npcKey, name);
        if (decorKey === null) throw Error(`${npcKey} has no ${name}, nor is one within ${takeKindWithin}m`);
        const why = await walkUpAndTake(w, npcKey, decorKey, task);
        if (why === null) await task.until(() => w.e.handling.has(npcKey) === false);
        if (why !== null || decorKey in w.decor.byKey) throw Error(`${npcKey}: ${decorKey}: ${why ?? "not taken"}`);
      }
  });
}

/**
 * Fills their gun from their spares, taking its `reloadSecs`. Fails if it is full or none are spare
 * ```sh
 * reload rob
 * reload kate rob
 * ```
 */
export function reload({ api, args, w }: JshCli.RunArg, opts = api.jsArg(args, { npc: "npcKey" })) {
  api.setPausable("world", false);
  for (const npcKey of namedNpcs({ api, args, w }, opts, { gun: true, orPlayer: true })) {
    if (w.e.act(npcKey, { type: "reload" }) === false) throw Error(`${npcKey}: cannot reload`);
  }
}

/**
 * Draws another gun of theirs, by kind or by slot from 1, holstering the one in hand. Raised if it was
 * ```sh
 * wield rob smg
 * wield rob 2
 * ```
 */
export function wield({ api, args, w }: JshCli.RunArg, opts: { npcKey?: string } = api.jsArg(args, { npc: "npcKey" })) {
  api.setPausable("world", false);
  const words = api.getJsOperands(args, opts).map(String);
  const { key } = w.npc.get(opts.npcKey ?? words.shift() ?? "");
  const [which] = words;
  const guns = w.e.gunsOf(key);
  const def = isStringInt(which)
    ? guns[Number(which) - 1]
    : guns.find((def) => def.key === which || def.meta?.item === which);
  if (def === undefined) {
    const kinds = guns.map((def) => def.meta?.item).join(", ") || "none";
    throw Error(`${key} carries no ${which ?? "gun named"}: ${kinds}`);
  }
  w.e.act(key, { type: "draw", gunKey: def.key });
}

/**
 * Their gun's rounds and spares. `infinite` makes firing spend nothing, as the debug gun toast's ∞, and `finite` ends it
 * ```sh
 * ammo rob
 * ammo infinite
 * ammo finite
 * ```
 */
export function ammo({ args, w }: JshCli.RunArg): undefined | Record<string, string | number> {
  if (args[0] === "infinite" || args[0] === "finite")
    return void w.e.act(null, { type: "infiniteAmmo", on: args[0] === "infinite" });
  const npcKey = w.npc.get(args[0] ?? w.player.key).key;
  const had = w.guns.roundsOf(npcKey);
  if (had === null) throw Error(`${npcKey} carries no gun`);
  return had;
}

/**
 * The player thinks something, or `as:` does: shown over their head and in the speech history, and heard by no one.
 * Without `as:`, a last word naming an npc is who thinks the rest. Else the player thinks it all
 * ```sh
 * think "Where did I put my keys"
 * think "Hmmm that looks dangerous" rob
 * think Hmm that\'s dangerous rob  # rob thinks it, if an npc
 * think as:kate I trust rob  # kate thinks "I trust rob"
 * think as:rob "Hmmm that looks dangerous"
 * think as:rob "Not one of ours" secs:10
 * ```
 */
export function think(
  { api, args, w }: JshCli.RunArg,
  opts: { npcKey?: string; words?: string; secs?: number } = api.jsArg(args, {
    as: "npcKey",
    npc: "npcKey",
    for: "secs",
  }),
) {
  const operands = api.getJsOperands(args, opts);
  /** Who thinks it, if the last word names an npc */
  const named =
    opts.npcKey === undefined && operands.length > 1 && operands[operands.length - 1] in w.n
      ? operands.pop()
      : undefined;
  const npcKey = opts.npcKey ?? named ?? w.player?.key;
  if (npcKey === undefined) throw Error("no player");
  const words = opts.words ?? operands.join(" ");
  if (!words) throw Error("think: words required");
  w.speech.think(w.npc.get(`${npcKey}`).key, words, opts.secs);
}

/**
 * Game time per real second, `0` to `2`. Prints it, after setting it if given
 * ```sh
 * timescale
 * timescale 0.25
 * ```
 */
export function timescale({ api, args, w }: JshCli.RunArg) {
  api.setPausable("world", false); // else it waits out a pause
  const scale = Number(args[0] ?? w.gameTime.scale);
  if (Number.isNaN(scale)) throw Error(`timescale: not a number: ${args[0]}`);
  w.gameTime.setScale(scale);
  return w.gameTime.scale;
}

/**
 * ```sh
 * unlock g0d29 g0d30
 * unlock door:g0d29
 * unlock doors:['g0d29','g0d30']
 * ```
 */
export function unlock(
  ct: JshCli.RunArg,
  opts: { all?: boolean; door?: Geomorph.GmDoorKey; doors?: Geomorph.GmDoorKey[] } = ct.api.jsArg(ct.args),
) {
  doorAction(ct, "unlock", opts);
}

/**
 * Usage:
 * ```sh
 * w
 * w key
 * w mapKey
 * w | keys
 * w npc.spawn '{ npcKey: "foo", at: [6, 0, 7.5] }'
 * w npc.spawn "{ npcKey: 'foo-bar-baz', at: $( pick 1 | map point ) }"
 * w npc.spawn "{ npcKey: 'foo-bar-baz', at: $( pick 1 ) }"
 * w door.setOpen 0 21 true
 * w n.scp-096 | w npc.whoStandsInBox - upright
 * ```
 *
 * - can always `ctrl-c`, even without cleaning up ongoing computations
 * - can read stdin via hyphen arg
 */
export async function* w(ct: JshCli.RunArg) {
  const { api, args, w } = ct;

  // support piped inputs via hyphen args -
  // e.g. `pick 1 | w findRoomContaining -`
  const stdinInputChar = "-";
  const readStdin = !ct.api.isTtyAt(0) && args.slice(1).some((arg) => arg === stdinInputChar);

  let reject = (_e: any) => {};
  const handlers = api.handleStatus({
    cleanup() {
      reject(new Error("potential ongoing computation"));
    },
  });
  async function awaitOrIgnore(value: any) {
    // handle non-promise or promise
    return Promise.race([value, new Promise((_, rej) => (reject = rej))]).finally(() => {
      reject(null);
      handlers.dispose();
    });
  }

  if (readStdin !== true) {
    const func = api.generateSelector(api.parseFnOrStr(args[0]), args.slice(1).map(api.parseJsArg), true);
    yield await awaitOrIgnore(func(w, ct));
    return;
  }

  let datum: any;
  while ((datum = await api.read()) !== api.eof) {
    const func = api.generateSelector(
      api.parseFnOrStr(args[0]),
      args.slice(1).map((x) => (x === stdinInputChar ? datum : api.parseJsArg(x))),
      true,
    );
    try {
      yield awaitOrIgnore(func(w, ct));
    } catch (e) {
      yield `${api.ansi.Cyan}${e}${api.ansi.Reset}`;
    }
  }
}

/** Skins to cycle through: those listed, else one by its exact key, else those starting with it, else `undefined` */
/** The skin keyed `npcKey`, for an npc not yet spawned. A respawn keeps what they wear */
function ownSkinOf(w: JshCli.WorldState, npcKey: string) {
  return w.n[npcKey] === undefined && w.npc.skin.entries.some((e) => e.key === npcKey) ? npcKey : undefined;
}

function skinsOf(w: JshCli.WorldState, as: undefined | string | string[]): undefined | string[] {
  if (as === undefined) return undefined;
  if (Array.isArray(as) || /[\s,]/.test(as)) return listOf(as);
  const keys = w.npc.skin.entries.map((e) => e.key);
  if (keys.includes(as)) return [as];
  const matched = keys.filter((key) => key.startsWith(as));
  return matched.length > 0 ? matched : undefined; // none: `w.npc.spawn` falls back
}

/** Admits them onto the floor of a room with `maxWalkers`, else throws `room full`. A doable is off its floor */
function throwOnMaxWalkers(
  w: JshCli.WorldState,
  { npcKey, at }: { npcKey: string; at?: MaybeMeta<JshCli.PointAnyFormat> },
) {
  if (at === undefined) return; // nowhere to check: `w.npc.spawn` throws
  const point = w.helper.parseGroundPoint(at);
  const grKey = w.findRoomContaining(point)?.grKey;
  if (grKey === undefined || w.npc.findFreeDoMeta(at.meta ?? {}, npcKey, point).type !== "none") return;
  if (w.e.admitWalker(grKey, npcKey) === false) throw w.e.roomFull(w.n[npcKey]);
}

/**
 * Fades them straight there, as a skin's `move=warp` moves, stopping at a door they can't pass.
 * `--force` ignores doors and a full room.
 * ```sh
 * warp npc:rob to:$( pick 1 )
 * warp rob to:$( pick 1 )
 * warp rob to:$( pick 1 ) --force
 * ```
 */
export async function warp(
  { w, api, args }: JshCli.RunArg,
  opts: { npcKey: string; to: MaybeMeta<JshCli.PointAnyFormat>; force?: boolean } = api.jsArg(args, {
    npc: "npcKey",
    "--force": "force",
  }),
) {
  opts.npcKey ??= getFirstUnknownNaked(opts) as string;
  const npc = w.npc.get(opts.npcKey);
  if (opts.force === true) return void (await npc.fadeSpawn({ at: opts.to, facingTarget: true }));
  throwOnMaxWalkers(w, { npcKey: npc.key, at: opts.to });
  await w.e.warpTo(npc, w.helper.parseGroundPoint(opts.to));
}

/**
 * - On hold w/a/s/d over World, emits a target just ahead of the npc: up, left, down or right (XZ camera)
 * - --nav ensures target is navigable, so is not emitted where the mesh ends.
 *   Outputs have `meta.preventArrive` honoured by `move` via move_next.
 *   Blocked from rest, it outputs a point that way with `meta.look`, which `move` turns to face.
 * - Every output has `meta.wasd`, so the navpaths overlay neither marks it nor draws its path.
 * ```sh
 * wasd_delta --nav rob | move rob
 * wasd_delta rob | look rob
 * ```
 */
export async function* wasd_delta(
  ct: JshCli.RunArg,
  opts: { npcKey: string; nav?: boolean; force?: boolean } = ct.api.jsArg(ct.args, {
    "--nav": "nav",
    "--force": "force",
    npc: "npcKey",
  }),
) {
  const { api, w } = ct;
  opts.npcKey ??= getFirstUnknownNaked(opts) as string;

  /** Sent again on release without `meta.preventArrive` so we arrive */
  let lastTarget: null | Geom.VectJson = null;
  /** The blocked direction last looked along, so a held key looks once */
  let lastLook: null | Geom.VectJson = null;

  while (true) {
    await api.sleep(wasdConfig.intervalSecs); // a kill rejects it

    const direction = w.view.getWasdDirection();
    if (direction.length === 0 && lastTarget === null) {
      continue;
    }

    const npc = w.n[opts.npcKey in w.n ? opts.npcKey : api.get(opts.npcKey)];
    if (npc === undefined) {
      if (opts.force === true) continue; // e.g. during player change
      throw Error(`npc not found: ${opts.npcKey}`);
    }
    // mid-fade they are not yet where a step would start
    if (npc.fading != null) continue;

    const length = agentConfig.maxSpeed[npc.anim.hurry === true ? "run" : "walk"] * wasdConfig.stepSecs;

    if (opts.nav === true) {
      // none held, or opposites, or the mesh's edge
      const slide = direction.length === 0 ? null : npc.getSlideResult(direction.normalize(length));
      if (slide?.success === true && npc.distanceTo(slide.groundPoint) >= wasdConfig.minMove) {
        lastLook = null;
        // passed through, not arrived at: a move slows as it arrives, and this near they would never run
        yield {
          ...(lastTarget = slide.groundPoint),
          meta: { floor: true, nav: true, preventArrive: true, wasd: true },
        };
      } else if (lastTarget !== null) {
        yield { ...lastTarget, meta: { floor: true, nav: true, wasd: true } }; // let go, or blocked: there they stop
        lastTarget = null;
      } else if (direction.length === 0) {
        lastLook = null;
      } else if (lastLook === null || lastLook.x !== direction.x || lastLook.y !== direction.y) {
        // blocked from rest, e.g. a wall right beside them: they turn that way instead
        lastLook = { x: direction.x, y: direction.y };
        const { x, y } = direction.normalize(wasdConfig.lookDist);
        yield { x: npc.position.x + x, y: npc.position.z + y, meta: { look: true, wasd: true } };
      }
    } else if (direction.length > 0) {
      const { x, y } = direction.normalize(wasdConfig.lookDist);
      yield { x: npc.position.x + x, y: npc.position.z + y, meta: { wasd: true } };
    }
  }
}

/**
 * `with` keep facing an npc, following them whilst in sight, else holding on where they were last seen.
 * `via:head` (or `using:head`) turns the head alone. Until killed, either dies, the npc goes, or another `watch` replaces it.
 * One npc at a time, for now. `look` turns once
 * ```sh
 * watch kate with:rob
 * watch kate with:rob,sue via:head
 * watch scp-173 with:$( echo d-{0..2} ) using:head &
 * ```
 */
export async function watch({ api, args, w }: JshCli.RunArg, opts: WatchOpts = api.jsArg(args, { using: "via" })) {
  const targets = api.getJsOperands(args, opts).flatMap(listOf);
  if (targets.length !== 1) throw Error("usage: watch npcKey with:npcKey,… [via:body|head]: one at a time, for now");
  const via = opts.via ?? "body";
  if (via !== "body" && via !== "head") throw Error("via: expected body or head");
  const watchers = listOf(opts.with).map((key) => w.npc.get(key));
  if (watchers.length === 0) throw Error("with: expected npcs, e.g. with:rob");
  const target = w.npc.get(targets[0]);
  await Promise.all(watchers.map((npc) => watchOne(api, w, npc, target, via)));
}

type WatchOpts = { with?: string | string[]; via?: string };

/** One watcher: their body's aim, or their head, on `target` whilst in sight, else where last seen */
async function watchOne(
  api: JshCli.RunArg["api"],
  w: JshCli.WorldState,
  npc: JshCli.Npc,
  target: JshCli.Npc,
  via: "body" | "head",
) {
  if (npc === target) throw Error(`${npc.key}: cannot watch themself`);
  const watchKey = `${npc.key}:${via}`;
  watching.get(watchKey)?.();
  let why: null | "killed" | "replaced" = null;
  let end = () => {};
  const ended = new Promise<void>((resolve) => void (end = resolve));
  const replace = () => ((why ??= "replaced"), end());
  watching.set(watchKey, replace);
  const handlers = api.handleStatus({ cleanup: () => ((why ??= "killed"), end()) });
  const { sight, stop } = inSight.follow(w, npc.key, target.key);
  const { face } = npc.anim;
  /** Ours alone to clear */
  const aim = { at: { ...target.point }, rate: 1, untilRest: false };
  const alive = (x: JshCli.Npc) => w.n[x.key] === x && x.anim.dead !== true;
  try {
    while (why === null && alive(npc) && alive(target)) {
      Object.assign(aim.at, sight.sees ? target.point : sight.lastSeen);
      if (via === "head") npc.anim.turnHeadTo(aim.at);
      else if (face.aim === null || face.aim === aim) face.aim = aim;
      await Promise.race([w.npc.nextTick(), ended]); // a tick never comes whilst paused
    }
  } finally {
    handlers.dispose();
    stop();
    if (watching.get(watchKey) === replace) watching.delete(watchKey);
    if (face.aim === aim) face.aim = null;
    if (via === "head" && why !== "replaced" && w.n[npc.key] === npc) npc.anim.turnHeadTo(null);
  }
  if (why === "killed") throw api.getKillError();
}

/** By npcKey and `via`, how to end their `watch`: a new one replaces it */
const watching = new Map<string, () => void>();

/**
 * Sleeps `secs` of game time, counted only whilst this process runs. A kill rejects it
 * ```sh
 * wSleep 2
 * ```
 */
export async function wSleep({ api, args, w }: JshCli.RunArg, secs = Number(args[0])) {
  let suspended = api.isRunning() === false;
  const task = new Task(
    () => suspended,
    () => 1000 * w.gameTime.now(),
  );
  const handlers = api.handleStatus({
    onSuspend: () => ((suspended = true), true),
    onResume: () => ((suspended = false), true),
    cleanup: () => task.cancel(),
  });
  try {
    await task.wait(undefined, 1000 * secs);
  } finally {
    handlers.dispose();
  }
  if (task.isCancelled === true) throw api.getKillError();
}

const wasdConfig = {
  /** Seconds between reads of the held keys */
  intervalSecs: 0.1,
  /** Seconds of travel the target sits ahead — past the next read, so they never arrive */
  stepSecs: 0.4,
  /** Metres: a clamped step shorter than this is the mesh's edge, and nothing is emitted */
  minMove: 0.05,
  /** Metres from a wall within which a strafing run slows, even slipping past it: its guard would reach the wall */
  slipRoom: 0.25,
  /** Metres too near a doorway's frame, under which none dodges it */
  dodgeMin: 0.03,
  /** Metres on their way per dodge, at least: a slight one is no sharp turn */
  dodgeOn: 0.2,
  /** Metres ahead a `--look` point sits: far enough that its bearing holds whilst they shuffle round */
  lookDist: 1,
} as const;

/** How each move is made, as the command line gave it */
function moveFlags({ fast, backwards, backstep, strafe, near, far, sneak, exact }: Omit<JshCli.MoveOpts, "to">) {
  return { fast, backwards, backstep, strafe, near, far, sneak, exact };
}

function isArrayOfPoints(x: unknown): x is JshCli.PointAnyFormat[] {
  return Array.isArray(x) && typeof x[0] !== "number";
}

/**
 * The npcs named, by `npc:` or as words, each a list, e.g. `kate,rob`. With `gun`, each must carry one.
 * With `orPlayer`, naming none means the player, as the gun commands do
 */
function namedNpcs(
  { api, args, w }: Pick<JshCli.RunArg, "api" | "args" | "w">,
  opts: { npcKey?: string | string[] },
  { gun = false, orPlayer = false } = {},
) {
  const named = [...listOf(opts.npcKey), ...api.getJsOperands(args, opts).flatMap(listOf)];
  if (named.length === 0 && orPlayer) named.push(w.player.key);
  if (named.length === 0) throw Error("expected an npc, e.g. kate");
  const keys = named.map((name) => {
    const { key } = w.npc.get(name);
    if (gun === true) needGun(w, key);
    return key;
  });
  return [...new Set(keys)]; // one named twice, e.g. by `npc:` and a bare word, acts once
}

/**
 * Get first naked arg (no colon, no hyphen prefix) not in `booleanJsOptSomewhere`
 * @see {booleanJsOptSomewhere}
 * @param opts Parsed from command line
 */
export function getFirstUnknownNaked(opts: Record<string, any>) {
  return keys(opts).find(
    (key) => typeof opts[key] === "boolean" && !booleanJsOptSomewhere.has(key) && !key.startsWith("-"),
  );
}

/**
 * Get last naked arg (no colon, no hyphen prefix) not in `booleanJsOptSomewhere`
 * @see {booleanJsOptSomewhere}
 * @param opts Parsed from command line
 */
function getLastUnknownNaked(opts: Record<string, any>) {
  return keys(opts).findLast(
    (key) => typeof opts[key] === "boolean" && !booleanJsOptSomewhere.has(key) && !key.startsWith("-"),
  );
}

/** Naked args (no colon, no hyphen prefix) not in `booleanJsOptSomewhere`, in order */
export function getUnknownNakeds(opts: Record<string, any>) {
  return keys(opts).filter(
    (key) => typeof opts[key] === "boolean" && !booleanJsOptSomewhere.has(key) && !key.startsWith("-"),
  );
}

/** Forbid certain npcKeys as bare specifiers (over approximation) */
const booleanJsOptSomewhere = new Set([
  "all",
  "along",
  "backstep",
  "backwards",
  "cancel",
  "dead",
  "detail",
  "exact",
  "facing",
  "faint",
  "far",
  "fast",
  "force",
  "held",
  "nav",
  "near",
  "point",
  "strafe",
]);
