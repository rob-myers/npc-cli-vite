import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import { getNodeByRef, moveAlongSurface } from "navcat";
import * as THREE from "three/webgpu";
import { deathConfig, flinchConfig, gaitStride, hitConfig, shoveConfig, statueFrames } from "../const.npc";
import { decodeDoorAreaId, isDoorAreaId } from "../worker/nav-util";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { endStatueHold, nextTickOr, whileActing } from "./npc-attack";
import { pushedBack, sinkClear } from "./npc-fall";
import { flinch } from "./npc-flinch";
import { fallIn, portalEdge } from "./npc-portal";
import type { State as WorldState } from "./World";

/**
 * `npcKey` walks into reach of `at` and shoves them. They stumble away, or with `down` are knocked over, alive, or with `kill` dead.
 * Done once the shove lands, else with `wait` once its effect is over. A statue warps in holding its frame till then.
 * Once `signal` aborts before the shove lands, e.g. its jsh paused, they stop and let go
 */
export async function shove(
  w: UseStateRef<WorldState>,
  {
    npcKey,
    at,
    down = false,
    kill = false,
    wait = false,
    by: far = shoveConfig.stumbleBy,
    into,
    signal,
  }: JshCli.ShoveOpts,
) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot shove themself");
  await by.anim.attack.acting; // e.g. a shove just landed, still following through
  if (!canBeShoved(victim)) throw Error("not shovable");

  // mid-attack from here, so its victim makes way for no one
  const opts = { npcKey, at, down, kill, wait, by: far, into };
  await whileActing(by.anim, shoveNow(w, by, victim, opts, signal), victim);
}

/** `shove` from walking up to them on, mid-attack. Resolves as it lands, unless to `wait`, with its effect still playing out */
export async function shoveNow(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  {
    npcKey,
    at,
    down,
    kill,
    wait,
    by: far,
    into,
    along,
  }: Required<Omit<JshCli.ShoveOpts, "signal" | "into">> & { into?: string; along?: Geom.VectJson },
  signal?: AbortSignal,
) {
  await approach(w, by, victim, by.agentRadius + victim.agentRadius + shoveConfig.reachGap);
  if (!canBeShoved(victim)) throw Error("not shovable"); // e.g. hit meanwhile

  const clip: AnimationClipKey = "attack_shove";
  const contact = shoveConfig.contactAt * by.widthScale;
  victim.rejectAll(Error("shoved")); // they stand still to be met
  // at rest before the shove: a walk stopped short ("stuck") still runs, and its run-out would end in their rest pose
  if (by.isMoving()) by.anim.startIdle({ force: true });
  by.anim.stopSecs = 0;
  if (by.isStatue) {
    by.rotation.y = Math.atan2(by.position.x - victim.position.x, by.position.z - victim.position.z);
    by.anim.attack.statue = { key: clip, secs: statueFrames[clip] ?? 0 };
    by.anim.setPose(clip, { force: true, fade: 0 });
    await glide(w, by, victim, contact, 0);
  } else {
    await by.look({ at });
    by.anim.setPose(clip, { force: true });
    await glide(w, by, victim, contact, shoveConfig.hitSecs, signal, along).catch((e) => {
      by.anim.setPose(by.anim.restKey, { force: true });
      throw e;
    });
  }
  /** Their push: the attacker's facing, whose ahead is `-z` */
  const dir = { x: -Math.sin(by.rotation.y), y: -Math.cos(by.rotation.y) };
  /** The portal they are pushed into, if given, and its edge: they go as far as it along their push */
  const portal = into === undefined || victim.isStatue ? null : { key: into, edge: portalEdge(w, into) };
  const edge = portal?.edge ?? null;
  /** Pushed at a portal, they stop short of whom they meet, or where they are once `signal` aborts */
  const atPortal = edge !== null;
  if (edge !== null) far = (edge.x - victim.point.x) * dir.x + (edge.y - victim.point.y) * dir.y;
  /** Slack, they fall limp */
  const limp = victim.clipsFrom === deathConfig.limpSet;
  const falls = down || kill;
  pushFlinch(victim, dir);
  const effect = victim.isStatue
    ? stumble(w, victim, dir, { by: shoveConfig.statueBy, byKey: npcKey }) // it never falls
    : stumble(w, victim, dir, {
        by: far,
        byKey: npcKey,
        knocks: !atPortal,
        need: atPortal ? 0 : Math.min(far, shoveConfig.leastBy),
        signal: atPortal ? signal : undefined,
        fallAt: atPortal ? shoveConfig.intoFallAt : falls ? shoveConfig.fallAt : undefined, // into a portal, they fall on through
      }).then(() => {
        if (portal === null) return falls ? knockDown(w, victim, dir, kill, limp) : undefined;
        if (victim.distanceTo(portal.edge) <= shoveConfig.intoSlack) return fallIn(w, at, portal.key, npcKey, dir);
        victim.anim.setPose(victim.anim.restKey, { fade: shoveConfig.recoverSecs, force: true }); // stopped short
      });
  const followThrough = (by.isStatue ? Promise.resolve() : w.e.wait(by.clips[clip].duration - shoveConfig.hitSecs))
    .then(() => !by.isStatue && by.anim.pose === clip && by.anim.setPose(by.anim.restKey))
    .finally(() => unpin(w, by));
  void whileActing(by.anim, followThrough); // its next attack waits for it
  const done = Promise.all([effect, followThrough]).finally(() => endStatueHold(by.anim, clip));
  if (wait) await done;
  else done.catch((e) => console.warn("[npc-shove]", e)); // it plays out on its own
  return { done };
}

/** `npc` stumbles to `to`, pushed off by `byKey`, e.g. getting up under them */
/** Shot stood, they stagger back along the shot `by` metres: not if stumbling already, or unable */
export async function staggerFromShot(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dir: THREE.Vector3,
  by: number,
  byKey: string,
) {
  const going = npc.anim.attack.stumble;
  // a hit mid-stagger adds on, never restarting its clip, e.g. an smg's burst
  if (going !== null) return void (going.more = Math.min(staggerMost, (going.more ?? 0) + by));
  if (by <= 0 || !canBeShoved(npc)) return;
  await w.npc.untilLazyClips();
  const len = Math.hypot(dir.x, dir.z);
  if (len === 0 || !canBeShoved(npc)) return;
  const way = { x: dir.x / len, y: dir.z / len };
  for (let jolted = false; by > staggerLeast; jolted = true) {
    const stumbling = stumble(w, npc, way, { by, byKey, jolted });
    const st = npc.anim.attack.stumble;
    await stumbling;
    by = st?.more ?? 0;
    if (!canBeShoved(npc)) return;
  }
}

/** Metres a stagger's add-ons come to at most, and the least walked on */
const [staggerMost, staggerLeast] = [0.5, 0.05];

export async function stumbleOff(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, byKey: string) {
  const [dx, dy] = [to.x - npc.position.x, to.y - npc.position.z];
  const by = Math.hypot(dx, dy);
  if (by === 0 || !canBeShoved(npc)) return;
  await w.npc.untilLazyClips();
  await stumble(w, npc, { x: dx / by, y: dy / by }, { by, byKey });
}

/**
 * `by` glides straight at `victim` over `secs` of game time, eased, ending `contact` metres from them: the hands meet as authored.
 * Given unit `along`, it ends on that line through them, facing along it.
 * Hard pinned, so the crowd never pushes it off its line, nor shuffles it off them mid-shove: `unpin` lets go.
 * Once `signal` aborts it lets go, and rejects
 */
export async function glide(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: { position: THREE.Vector3 },
  contact: number,
  secs: number,
  signal?: AbortSignal,
  along?: Geom.VectJson,
) {
  const [x0, z0] = [by.position.x, by.position.z];
  const [vx, vz] = [victim.position.x - x0, victim.position.z - z0];
  const dist = Math.hypot(vx, vz) || 1;
  /** Its way to them, unit */
  const [ax, az] = along === undefined ? [vx / dist, vz / dist] : [along.x, along.y];
  /** Its move: to `contact` short of them along that way */
  const [dx, dz] = [vx - ax * contact, vz - az * contact];
  by.setHardPin(true);
  /** Facing them, its ahead `-z`: turned to as it goes, so it needs no look first */
  const [ry0, turn] = [by.rotation.y, deltaAngle(by.rotation.y, Math.atan2(-ax, -az))];
  by.anim.face.target = ry0 + turn;
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    if (secs > 0) await nextTickOr(w, signal).catch((e) => (unpin(w, by), Promise.reject(e)));
    u = secs > 0 ? Math.min(1, (w.gameTime.now() - t0) / secs) : 1;
    const eased = u * u * (3 - 2 * u);
    [by.position.x, by.position.z] = [x0 + dx * eased, z0 + dz * eased];
    by.rotation.y = ry0 + turn * eased;
  }
}

/**
 * `by` walks within `reach` of `victim` with nothing between them: straight up, else round by the navmesh. Else `out of reach`.
 * Given `from`, on the navmesh, it comes at them from that side, never ending on their far side
 */
export async function approach(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  reach: number,
  { fast = false, from }: { fast?: boolean; from?: Geom.VectJson } = {},
) {
  const { x: vx, y: vy } = victim.point;
  /** The way it comes at them, unit: from `from`, else from where it stands */
  const side = from ?? by.point;
  const sideLen = Math.hypot(side.x - vx, side.y - vy) || 1;
  const [ux, uy] = [(side.x - vx) / sideLen, (side.y - vy) / sideLen];
  /** Within `cos` of `from`'s way from them: by default not on their far side */
  const onSide = (cos = 0) =>
    from === undefined || (by.point.x - vx) * ux + (by.point.y - vy) * uy >= cos * by.distanceTo(victim.point);
  /** Within reach, e.g. stopped short "stuck" against them, with nothing between them. Whilst walking, near `from`'s way */
  const ready = (cos = 0) =>
    by.distanceTo(victim.point) <= reach + shoveConfig.reachSlack && lineClear(by, victim) && onSide(cos);
  if (ready(fromCos)) return;
  let walking = true;
  let stopped: unknown = null;
  const goal = { x: vx + ux * reach, y: vy + uy * reach };
  void w.e
    .move({
      npcKey: by.key,
      to: lineClear(by, victim) || from !== undefined ? goal : victim.point,
      shuffle: false,
      fast,
    }) // never a shuffle
    .catch((e) => (stopped = e))
    .finally(() => (walking = false));
  while (walking && !ready(fromCos)) await w.npc.nextTick();
  if (isPausedError(stopped)) throw stopped; // e.g. its jsh paused: begun again once resumed
  if (!ready()) throw Error("out of reach");
}

/** Whether `e` stopped a move for a pause, e.g. of its jsh: the attack begins again once resumed */
function isPausedError(e: unknown): e is Error {
  return e instanceof Error && e.message === "paused";
}

/** Lets go of `glide`'s hard pin, pinned softly where it now stands: else the crowd pulls it back to where it stood */
export function unpin(w: UseStateRef<WorldState>, by: Npc) {
  by.setHardPin(false);
  by.pinTo(w.npc.getClosestPoly(by.point, 0.1));
}

/** Whether nothing is between `a` and `b` on the navmesh: no wall, nor a door shut or shutting */
export function lineClear(a: Npc, b: Npc) {
  const slide = a.getSlideResult({ x: b.position.x - a.position.x, y: b.position.z - a.position.z }, a.openDoorsFilter);
  return slide !== null && Math.hypot(slide.groundPoint.x - b.position.x, slide.groundPoint.y - b.position.z) < 0.05;
}

/** Whether `npc` can be shoved: stood, free, and with an agent to move */
export function canBeShoved(npc: Npc) {
  const { anim } = npc;
  return (
    npc.agent !== null &&
    npc.hardPinned !== true &&
    anim.posture === "stand" &&
    anim.hurt === null &&
    anim.dead === false &&
    anim.attack.stumble === null &&
    anim.attack.downed === null
  );
}

/**
 * `npc` stumbles up to `by` metres along `dir`, jolted first. A wall shortens it, and whoever they meet ends it.
 * Driven by hand, hard pinned, braking to a stop. Whom they meet is knocked on — see `planStumble`
 */
export async function stumble(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dir: Geom.VectJson,
  { by, byKey, knocks = false, need = 0, depth = 0, fallAt, leads, jolted = false, signal }: StumbleOpts,
) {
  npc.rejectAll(Error("shoved"));
  const { anim } = npc;
  const way = stumbleWay(npc, dir);
  /** Crouched, they stay so: slower, in their crouch's gait */
  const level = anim.crouchLevel;
  const {
    length,
    met,
    way: pushed,
    knocksOn,
    metNeed,
    doors,
  } = planStumble(w, npc, dir, { by, knocks, need, depth, leads });
  w.events.next({ key: "npc-shoved", npcKey: npc.key, by: byKey, down: fallAt !== undefined, way });
  /** Stood with little room, they brace in place instead: a stumble's lean would take them through what stops them */
  const brace = level === 0 && length < shoveConfig.braceUnder;
  /** Their jolt, then its loop: none for a statue, which slides as it stands */
  const [jolt, loop]: (null | AnimationClipKey)[] = npc.isStatue
    ? [null, null]
    : level === 0
      ? [brace ? `attack_brace_${way}_victim` : `attack_stumble_${way}_victim`, `attack_stumble_${way}_loop_victim`]
      : [crouchGaits[level][way], crouchGaits[level][way]];
  /** Braking evenly, the distance goes as the square of the speed */
  const speed =
    (level === 0 ? shoveConfig.stumbleSpeed : shoveConfig.crouchedSpeed) * Math.sqrt(by / shoveConfig.stumbleBy);

  /** Whom they meet is knocked on as the bodies meet, else flinches */
  let knocked: null | Promise<void> = null;
  const knockOn = () => {
    if (met === null || knocked !== null) return;
    if (knocksOn) {
      knocked = stumble(w, met, dir, { by: shoveConfig.knockOnBy, byKey: npc.key, need: metNeed, depth: depth + 1 });
    } else {
      pushFlinch(met, dir);
      knocked = Promise.resolve();
    }
  };
  /** Hit, or sent on a move, mid-stumble: theirs takes over */
  const interrupted = () => anim.hurt !== null || anim.dead === true || npc.hardPinned === false;

  anim.attack.stumble = { way };
  npc.setHardPin(true);
  anim.stopSecs = 0;
  try {
    const t0 = w.gameTime.now();
    if (jolt !== null && !jolted && (brace || length > 0.05)) anim.setPose(jolt, { force: true });
    if (length > 0.05) {
      openDoors(w, npc, doors, { x: npc.point.x + pushed.x * length, y: npc.point.y + pushed.y * length });
      /** Set off at `speed`, keeping it up, then braking hard to rest `length` on: no long creep on stalled feet */
      const secs = (4 * length) / (3 * speed);
      /** Their poly, which the crowd stops tracking whilst they are pinned */
      let nodeRef = npc.nodeRef;
      let done = 0;
      for (let u = 0; u < 1 && nodeRef !== null; ) {
        await w.npc.nextTick();
        if (interrupted()) return;
        const t = w.gameTime.now() - t0;
        u = Math.min(1, t / secs);
        const along = (length * (4 * u - u ** 4)) / 3;
        // each step slid along the navmesh, so they follow a wall or table round, never cutting across it
        const { x, z } = npc.position;
        const [dx, dz] = [pushed.x * (along - done), pushed.y * (along - done)];
        const slid = moveAlongSurface(w.nav.navMesh, nodeRef, [x, 0, z], [x + dx, 0, z + dz], npc.queryFilter);
        [npc.position.x, npc.position.z, nodeRef, done] = [slid.position[0], slid.position[2], slid.nodeRef, along];
        if (loop !== null && !brace && (jolted || t >= shoveConfig.joltSecs) && u < 1 && anim.pose !== loop)
          anim.setPose(loop, { force: true });
        if (loop !== null && anim.pose === loop) {
          const pace = Math.max(speed * (1 - u ** 3), stumblePaceMin);
          const clip = npc.clips[loop];
          const stride = level === 0 ? shoveConfig.stumbleStride[way] : gaitStride[loop as keyof typeof gaitStride];
          anim.mixer.clipAction(clip).timeScale = (pace * (level === 0 ? clip.duration : 1)) / stride;
        }
        if (met !== null && touching(npc, met)) knockOn();
        if ((fallAt !== undefined && u >= fallAt) || signal?.aborted === true) break;
      }
    }
    knockOn();
    if (fallAt !== undefined) return; // they fall from here
    while (jolt !== null && brace && w.gameTime.now() - t0 < npc.clips[jolt].duration) {
      await w.npc.nextTick();
      if (interrupted()) return;
    }
    if (jolt !== null) anim.setPose(anim.restKey, { fade: shoveConfig.recoverSecs, force: true });
  } finally {
    anim.attack.stumble = null;
    if (npc.hardPinned === true) unpin(w, npc);
  }
  await knocked;
}

/**
 * `npc` flinches at the chest, pushed along `dir`: a jolt, as `flinchConfig`'s.
 * Less with a wall close behind, to a twitch against it, as the lean would take them through it
 */
function pushFlinch(npc: Npc, dir: Geom.VectJson) {
  if (npc.isStatue) return; // never seen to move
  const { flinchRoom } = shoveConfig;
  const slide = npc.getSlideResult({ x: dir.x * flinchRoom, y: dir.y * flinchRoom }, npc.openDoorsFilter);
  const room = slide === null ? 0 : Math.hypot(slide.groundPoint.x - npc.point.x, slide.groundPoint.y - npc.point.y);
  const share = THREE.MathUtils.clamp(room / flinchRoom, 0.15, 1);
  const at = npc.position.clone().setY(npc.position.y + 1.1);
  flinch(npc.anim, "chest", at, new THREE.Vector3(dir.x, 0, dir.y), { ...flinchConfig, rad: flinchConfig.rad * share });
}

/** Whether `npc` touches `other`, give or take `contactGap` */
function touching(npc: Npc, other: Npc) {
  return npc.distanceTo(other.point) <= npc.agentRadius + other.agentRadius + shoveConfig.contactGap + 0.05;
}

/** The way `dir` pushes `npc` in their own frame, whose ahead is `-z` and right `+x` */
export function stumbleWay(npc: Npc, dir: Geom.VectJson): JshCli.StumbleWay {
  const ry = npc.rotation.y;
  const ahead = -dir.x * Math.sin(ry) - dir.y * Math.cos(ry);
  const right = dir.x * Math.cos(ry) - dir.y * Math.sin(ry);
  if (Math.abs(ahead) >= Math.abs(right)) return ahead > 0 ? "forward" : "back";
  return right > 0 ? "right" : "left";
}

/**
 * How far `npc` stumbles along `dir`, following whom they knock on to where that stumble ends.
 * They knock on whom they meet if `knocks`, or to go at least `need` metres: so a shove's victim always moves, walls allowing
 */
function planStumble(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dir: Geom.VectJson,
  { by, knocks = false, need = 0, depth = 0, leads }: Omit<StumbleOpts, "byKey">,
): Omit<ReturnType<typeof roomToStumble>, "room"> & { knocksOn: boolean; metNeed: number } {
  const { met, way, room, length: ahead, doors } = roomToStumble(w, npc, dir, Math.max(by, need), leads);
  const metNeed = Math.max(0, need - ahead);
  const knocksOn = met !== null && canBeShoved(met) && (knocks || metNeed > 0) && depth < maxKnockOns;
  if (met === null || knocksOn === false) return { length: ahead, met, way, knocksOn, metNeed, doors };
  const next = planStumble(w, met, dir, { by: shoveConfig.knockOnBy, need: metNeed, depth: depth + 1 });
  return { length: Math.min(room, ahead + next.length), met, way, knocksOn, metNeed, doors };
}

/**
 * How far `npc` may stumble along `dir`, up to `by` (less crouched), and which way: slid along walls, and short of whom they meet first.
 * `room` is how far the walls alone allow. A shut door they may open is passed, and listed in `doors`
 */
function roomToStumble(w: UseStateRef<WorldState>, npc: Npc, dir: Geom.VectJson, by: number, leads?: Npc) {
  if (npc.anim.crouchLevel !== 0) by *= shoveConfig.crouchedKeep;
  const { point } = npc;
  // slid along the navmesh, so a push grazing a wall runs along it: a door they may open passes, else stops them
  const { wallLean } = shoveConfig;
  const slide = npc.getSlideResult({ x: dir.x * (by + wallLean), y: dir.y * (by + wallLean) }, npc.queryFilter);
  const doors = doorsOn(w, slide?.visited ?? []);
  const end = slide?.groundPoint ?? point;
  const slid = Math.hypot(end.x - point.x, end.y - point.y);
  const way = slid > 0.01 ? { x: (end.x - point.x) / slid, y: (end.y - point.y) / slid } : dir;
  // they lean the way they are pushed, so a wall is stopped short of by as much: never through it
  const room = slid < by + wallLean - 0.01 ? Math.max(0, slid - wallLean) : by;
  let length = room;
  let met: null | Npc = null;
  for (const other of w.npc.near.inReach(npc.key, 0)) {
    if (other.anim.dead === true || other.anim.fall != null) continue; // a body is stepped over
    if (other === leads) continue;
    const [dx, dz] = [other.position.x - point.x, other.position.z - point.y];
    const along = dx * way.x + dz * way.y;
    const gap = npc.agentRadius + other.agentRadius;
    const off = Math.abs(dx * way.y - dz * way.x);
    if (along <= 0 || off > gap * Math.sin(shoveConfig.meetRad)) continue; // grazed, the crowd nudges them aside
    // where the bodies first touch: later the further off the line they stand
    const contact = Math.max(0, along - Math.sqrt(gap ** 2 - off ** 2) - shoveConfig.contactGap);
    if (contact < length) [length, met] = [contact, other];
  }
  return { length, met, way, room, doors };
}

/**
 * `npc` is knocked over by a push along `dir`: the death fall's fit and clip, alive unless `kill`.
 * Alive, they get up after `downSecs`, done once up (see `npc-attack`). Killed, done once landed
 */
async function knockDown(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dir: Geom.VectJson,
  kill: boolean,
  limp: boolean,
  sitUp = false,
) {
  if (npc.anim.hurt !== null || npc.anim.dead) return; // e.g. shot mid-stumble
  npc.rejectAll(Error("shoved"));
  // a door they may open is opened first, so the fall fits through it
  const lie = Math.max(deathConfig.lieLength.back, deathConfig.lieLength.forward);
  const slide = npc.getSlideResult({ x: dir.x * lie, y: dir.y * lie }, npc.queryFilter);
  if (slide !== null) openDoors(w, npc, doorsOn(w, slide.visited), slide.groundPoint);
  const push = new THREE.Vector3(dir.x, 0, dir.y);
  const clip = deathConfig.die[pushedBack(push, npc.rotation.y) ? "back" : "forward"];
  const at = npc.position.clone().setY(npc.position.y + 1.1);
  if (w.guns?.isArmed(npc.key)) w.guns.disarm(npc.key); // as a shot down does
  npc.anim.setHurt(clip, { part: "chest", at, dir: push, outcome: kill ? "kill" : "hit", limp });
  if (!kill) npc.anim.attack.downed = { until: w.gameTime.now() + shoveConfig.downSecs, sitUp };
  if (sitUp) npc.anim.setEyes("shut"); // out cold
  w.e.makeWayFor(npc);
  // its effect is over once they are back up, or sat up, or killed, once landed
  if (kill) while (npc.anim.dead && npc.anim.fall?.landed !== true) await w.npc.nextTick();
  else while (npc.anim.attack.downed !== null || (!sitUp && npc.anim.hurt !== null)) await w.npc.nextTick();
}

/**
 * `npc`, put down stood on a corpse, is knocked off it as a shove `down` would along `dir`, the shot's way:
 * they stumble, fall over out cold, then sit up into `collapsed`. `false` if they are not, e.g. not on one
 */
export function knockOff(w: UseStateRef<WorldState>, npc: Npc, part: string, dir?: THREE.Vector3) {
  const clip = npc.anim.hitClipFor(part, "pacified", dir);
  if (dir === undefined || clip !== hitConfig.sink || sinkClear(npc.anim, npc.point) || !canBeShoved(npc)) return false;
  const len = Math.hypot(dir.x, dir.z) || 1;
  const push = { x: dir.x / len, y: dir.z / len };
  const { clearBy, leastBy, fallAt } = shoveConfig;
  /** Far enough along the push that where they lie and sit up is off it, else as far as it may */
  const clear =
    clearBy.find((d) => sinkClear(npc.anim, { x: npc.point.x + d * push.x, y: npc.point.y + d * push.y })) ??
    clearBy[clearBy.length - 1];
  /** A stumble's length, so it has gone `clear` as it falls, `fallAt` of its time in: it eases, as `stumble` does */
  const by = clear / ((4 * fallAt - fallAt ** 4) / 3);
  const limp = npc.clipsFrom === deathConfig.limpSet;
  w.events.next({ key: "npc-hit", npcKey: npc.key, part, clip });
  void w.npc
    .untilLazyClips()
    .then(() => stumble(w, npc, push, { by, byKey: npc.key, knocks: true, need: Math.min(by, leastBy), fallAt }))
    .then(() => knockDown(w, npc, push, false, limp, true))
    .catch((e) => console.warn("[npc-shove]", e));
  return true;
}

/** The doors on the navmesh polys `refs`, e.g. those a slide crossed */
function doorsOn(w: UseStateRef<WorldState>, refs: number[]) {
  return refs.flatMap((ref) => {
    const { area } = getNodeByRef(w.nav.navMesh, ref);
    return isDoorAreaId(area) ? [decodeDoorAreaId(area).gdKey] : [];
  });
}

/** Opens `doors` for `npc` pushed through them to `to`, as walking into one would: those they may open */
function openDoors(w: UseStateRef<WorldState>, npc: Npc, doors: Geomorph.GmDoorKey[], to: Geom.VectJson) {
  for (const gdKey of doors) w.e.toggleDoor(gdKey, { open: true, npcKey: npc.key, npcIntention: [npc.point, to] });
}

/** The gait a crouched victim stumbles in, by their crouch and the way they are pushed */
const crouchGaits = {
  1: {
    back: "crouch_half_backwards",
    forward: "crouch_half_walk",
    left: "crouch_half_strafe_left",
    right: "crouch_half_strafe_right",
  },
  2: { back: "crouch_backwards", forward: "crouch_walk", left: "crouch_strafe_left", right: "crouch_strafe_right" },
} as const satisfies Record<1 | 2, Record<JshCli.StumbleWay, AnimationClipKey>>;

/** The most npcs a shove knocks on in a row, going at least `leastBy` */
const maxKnockOns = 4;

type StumbleOpts = {
  /** Metres they stumble, unless stopped sooner */
  by: number;
  /** Who shoved them */
  byKey: string;
  /** Whether whom they meet is knocked on anyway */
  knocks?: boolean;
  /** Metres they go at least, walls allowing, knocking on whom they meet as far as it takes */
  need?: number;
  /** How many were knocked on before them */
  depth?: number;
  /** How far through the stumble they stop to fall, `0` to `1`, if knocked down */
  fallAt?: number;
  /** Who walks ahead of them as they stumble, e.g. pulling them: never met */
  leads?: Npc;
  /** Already lurching, e.g. pulled off a seat: straight into the loop */
  jolted?: boolean;
  /** Once it aborts they stop where they are, e.g. pushed at a portal and paused */
  signal?: AbortSignal;
};

/** A stumble loop's least pace as they come to rest: its feet never freeze mid-step */
const stumblePaceMin = 0.3;

/** How near `approach` comes to `from`'s way before stopping early: `cos` of 20° */
const fromCos = Math.cos(Math.PI / 9);
