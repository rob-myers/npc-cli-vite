import type { UseStateRef } from "@npc-cli/util";
import { Mat } from "@npc-cli/util/geom";
import { deltaAngle } from "maath/misc";
import { FindPathResultFlags, findPath } from "navcat";
import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import { deathConfig, gaitStride, graspConfig, pullConfig, shoulderConfig, shoveConfig } from "../const.npc";
import { bodyOf } from "../service/corpse-body";
import { eased } from "../service/fade";
import { bodyPart } from "../service/gun-beam";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { HitImpact, NpcAnimation } from "./npc-animation";
import { reachShoulders, type ShoulderHold, shoulderHoldOf, standForShoulders } from "./npc-pull";
import { approach, canBeShoved, glide, stumble, stumbleWay, unpin } from "./npc-shove";
import { pushSlump } from "./npc-slump";
import { planFade, planPull as planPullOff, planShove, throwOff } from "./npc-throw";
import type { State as WorldState } from "./World";

/** An npc's part in an attack, as either side: a shove's stumble or fall, or a statue's held pose */
export function newAttack(): Attack {
  return { acting: null, targetedBy: null, stumble: null, downed: null, statue: null, pair: null };
}

/** The next tick, else `signal`'s reason once it aborts, even whilst the World is paused: e.g. its jsh paused */
export function nextTickOr(w: UseStateRef<WorldState>, signal?: AbortSignal) {
  if (signal === undefined) return w.npc.nextTick();
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    void w.npc.nextTick().then(() => (signal.removeEventListener("abort", onAbort), resolve()));
  });
}

/**
 * `by` walks up to `victim` and strikes with `clip`, its hand landing `hitSecs` in: they flinch and clutch, and `onHit` runs.
 * Resolves once it follows through. Once `signal` aborts before it lands, it lets go
 */
export async function strikeNow(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  { clip, reachGap, contactAt, hitSecs, from, along, onHit }: Strike,
  signal?: AbortSignal,
) {
  await approach(w, by, victim, by.agentRadius + victim.agentRadius + reachGap, { from });
  if (!canBeShoved(victim)) throw Error("not strikable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  try {
    await by.look({ at: victim.key });
    by.anim.setPose(clip, { force: true });
    await glide(w, by, victim, contactAt * by.widthScale, hitSecs, signal, along).catch((e) => {
      by.anim.setPose(by.anim.restKey, { force: true });
      throw e;
    });
    const ahead = new THREE.Vector3(-Math.sin(by.rotation.y), 0, -Math.cos(by.rotation.y)); // their front is -z
    if (!inFront(by, victim, ahead, contactAt * by.widthScale + shoveConfig.reachSlack)) {
      await w.e.wait(by.clips[clip].duration - hitSecs); // swung through the air
      if (by.anim.pose === clip) by.anim.setPose(by.anim.restKey);
      throw Error(`${victim.key}: missed`); // e.g. they walked off as it swung
    }
    const chest = victim.position.clone().setY(victim.position.y + 1.1);
    void w.e.takeHit(victim.key, "chest", { at: chest, from: chest.clone().sub(ahead), outcome: "hit" });
    onHit?.();
    await w.e.wait(by.clips[clip].duration - hitSecs);
    if (by.anim.pose === clip) by.anim.setPose(by.anim.restKey);
  } finally {
    unpin(w, by);
  }
}

/**
 * `npcKey` pulls `at` a step its way, else off their seat, bed or doable onto the floor beside it: `act … pull:`.
 * Only the walk up may be paused or killed: the pull plays out
 */
export async function pull(w: UseStateRef<WorldState>, { npcKey, at, by: pullBy, smooth, signal }: JshCli.PullOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot pull themself");
  if (victim.anim.hurt !== null || victim.anim.dead) throw Error(`${at}: hurt or dead`);
  if (w.npc.npcToDoable[at] == null && !canBeShoved(victim)) throw Error(`${at}: not pullable now, e.g. stumbling`);
  await by.anim.attack.acting; // e.g. a shove still following through
  const pulled = await whileActing(by.anim, pullOff(w, by, victim, signal, { smooth, free: true, by: pullBy }), victim);
  if (!pulled) throw Error(`${at}: no longer where they were`);
}

/**
 * `by` pulls `victim` off their seat, bed or doable onto the floor beside it, e.g. to attack there.
 * Facing as they were, they stumble the way they are pulled, from the front, side or back. `free`, one at no doable is pulled a step too.
 * Else, or moved before it takes hold, nothing: it returns whether it pulled them. Once `signal` aborts as it walks up, it stops.
 * Lying, `smooth` gets them up without flailing, from a high bed sliding down feet first. Sat, it fades them off rather than tip them.
 * Standing, they are pulled `by` metres, `pullConfig.by` unless told. Sat or lying, `by` more once up.
 * `onStand` is told where they will stand as they get up. Unless `settle`, it ends as its hands let go, not after
 */
export async function pullOff(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  signal?: AbortSignal,
  {
    smooth = false,
    free = false,
    by: pullBy,
    onStand,
    settle = true,
  }: {
    smooth?: boolean;
    free?: boolean;
    by?: number;
    onStand?: (at: Geom.VectJson) => void;
    settle?: boolean;
  } = {},
) {
  const { anim } = victim;
  const doable = w.npc.npcToDoable[victim.key] ?? null;
  if (anim.hurt !== null || anim.dead || (doable === null && !(free && canBeShoved(victim)))) return false;
  /** Whether they are still at the doable it set out for, else still free to pull */
  const still = () => (doable === null ? canBeShoved(victim) : w.npc.npcToDoable[victim.key] === doable);
  const p = await planPull(w, by, victim, doable, { smooth, by: pullBy });
  if (p === null) {
    // sat with no hold proven clear of them, thrown off their seat. Else, and stood with no room, pulled and faded
    const to = (at: Geom.VectJson) => walkTo(w, by, victim, at);
    // smooth, never tipped onto the floor
    const thrown = (doable !== null && !smooth ? planPullOff(w, by, victim, to) : null) ?? planFade(by, victim, to);
    if (thrown === null) throw Error(`${by.key}: cannot pull ${victim.key} from here`);
    return throwOff(w, thrown, still, signal, onStand);
  }
  if (!(await takeHold(w, p, still, signal))) return false;
  // from here it plays out, a pause or kill held till they land
  if (doable !== null) {
    await haul(w, p, onStand === undefined); // else whoever it tells moves it on
    if (p.lying) await standFrom(w, victim, onStand);
    else onStand?.(victim.point);
    anim.bodyAt = null;
    if (p.lying) labelOver(victim, null);
    const landed = p.lying || p.shoulders !== null ? victim.point : p.land;
    w.npc.placeNpcAt(victim, w.npc.getClosestPoly(landed, 0.5)); // back in the crowd
    unpin(w, victim);
    // lying, eased into already. Dragged on, the stumble's loop takes over instead
    if (!p.lying && p.drag === 0) anim.setPose(anim.restKey, { force: true, fade: shoveConfig.recoverSecs });
  }
  if (p.drag > 0) await drag(w, p, doable !== null);
  letGo(p); // stood
  if (settle) await w.e.wait(graspConfig.secs);
  return true;
}

/** How `by` pulls `victim` off, worked out before it walks up — see `planPull` */
type PullPlan = {
  by: Npc;
  victim: Npc;
  lying: boolean;
  /** Off a bed's end, by their ankles */
  end: boolean;
  /** Their body: lying, their chest, off to one side of them */
  body: Geom.VectJson;
  /** Their way off, unit, where they land, and what leads them there: their chest, or hips off a bed's end */
  dir: Geom.VectJson;
  land: Geom.VectJson;
  from: Geom.VectJson;
  /** Where it stands to pull them, where on the navmesh it walks to first, and metres it steps back as it does */
  stand: Geom.VectJson;
  walk: Geom.VectJson;
  far: number;
  /** Its clip, theirs, and theirs's timings — see `pullConfig.ways` */
  yank: AnimationClipKey;
  clip: AnimationClipKey;
  way: (typeof pullConfig.ways)[keyof typeof pullConfig.ways];
  /** Lying, the arm its hands take, as the clip draws it out: pulled off their left, their left */
  part: null | "leftforearm" | "rightforearm" | "leftshin";
  /** Metres it then drags them, stood, walking backwards — see `drag` */
  drag: number;
  /** Sat, its hands on their shoulders, and the way it faces there. Else `null` */
  shoulders: null | ShoulderHold;
  /** The outline of what they sit on, in world space, e.g. a chair's seat. Else `null` */
  seat: null | Geom.VectJson[];
  face: null | Geom.VectJson;
};

/**
 * Whether something on the way from `from` to `to` hangs where `by`'s stoop would pass, e.g. a top bunk over theirs.
 * Its underside is over `above`, e.g. their bed, and it spans part of `pullConfig.lowSpan`
 */
export async function overhangs(
  w: UseStateRef<WorldState>,
  by: Npc,
  from: Geom.VectJson,
  to: Geom.VectJson,
  above: number,
) {
  const [lo, hi] = pullConfig.lowSpan.map((y) => y * by.heightScale);
  const cast = await w.e.raycast(from, to).catch(() => null);
  return cast?.obstacles.some((o) => o.bottom > above && o.bottom < hi && o.top > lo) ?? false;
}

/**
 * `by` shoves `victim` off `doable`, standing opposite the way they fall, where they have room: decked and up again at once,
 * else with `kill` dead. Whether it did: else they got up first. Where they have no room to fall, it throws
 */
export async function shoveOff(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  doable: string,
  { kill = false, signal }: { kill?: boolean; signal?: AbortSignal } = {},
) {
  const still = () => w.npc.npcToDoable[victim.key] === doable;
  const thrown = planShove(by, victim, (at) => walkTo(w, by, victim, at));
  if (thrown === null) throw Error(`${by.key}: cannot push ${victim.key} off their seat from here`);
  return throwOff(w, thrown, still, signal, undefined, kill ? "kill" : "decked");
}

/**
 * Where `victim`, on `doable`, goes off it, where `by` stands to pull them, and the clips they play.
 * Sat, `null` where no hold is proven clear of them from here. Else it throws
 */
async function planPull(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  doable: null | string,
  { smooth, by: pullBy }: { smooth: boolean; by?: number },
) {
  const chest = victim.group?.getObjectByName("chest")?.getWorldPosition(new THREE.Vector3());
  const body = chest === undefined ? victim.point : { x: chest.x, y: chest.z };
  const grKey = w.npc.npcToRoom.get(victim.key)?.grKey;
  const beside =
    doable === null
      ? by.point
      : await w.e.besideDoable(body, by.point, grKey, doable, bodyOf(victim), [victim.key, by.key]);
  if (beside == null) throw Error("not pullable");
  if (grKey !== undefined && !roomFor(w, grKey, [by, victim])) throw w.e.roomFull(by); // a full floor they would join
  const { backGap, highBed, sitReach, standReach } = pullConfig;
  const [lying, standing] = [victim.anim.posture === "lie", victim.anim.posture === "stand"];
  /** On a high bed, e.g. a top bunk, it reaches up for them, and they land deeper */
  const high = lying && victim.position.y > highBed;
  const off = standing
    ? stepTowards(
        victim,
        body,
        beside,
        doable !== null,
        (at, d) => roomAlong(w, at, d, pullConfig.by) >= pullConfig.by / 2,
      )
    : wayOff(w, victim, body, beside, high);
  if (off === null && standing) return null; // nowhere with room to pull them from: faded instead
  if (off === null) throw Error("not pullable: neither side of the bed is clear");
  const { dir, land, left, from, end } = off;
  /** Lying, the clip off its side, mirrored for their right */
  const side = `attack_pulled_off${high ? (smooth ? "_slip" : "_high") : smooth ? "_smooth" : ""}` as const;
  const way = pullConfig.ways[end ? "attack_pulled_off_end" : side];
  const reach = standing ? standReach : sitReach;
  /** Sat or standing, metres back from where they land it stands, then steps back as it pulls, clear of them once in the crowd */
  const standBack = lying ? 0 : Math.max(0, reach - Math.hypot(land.x - from.x, land.y - from.y));
  /** Metres clear of them it ends, so the crowd need not part them. A big attacker counts as usual, else its hands lose them */
  const clear = Math.min(by.agentRadius, npcDims.agentRadius) + victim.agentRadius + backGap;
  /** Lying, metres they are dragged towards it, to the edge: it backs off as far, so its hands keep theirs */
  const dragBy = lying ? Math.max(0, (land.x - from.x) * dir.x + (land.y - from.y) * dir.y - way.edgeIn) : 0;
  const far = lying ? dragBy : Math.max(0, clear - standBack);
  const ahead = w.npc.getClosestPoly({ x: land.x + dir.x * standBack, y: land.y + dir.y * standBack }, 0.5);
  const spot = ahead.success ? { x: ahead.position[0], y: ahead.position[2] } : land;
  /** Lying off a side, the sign of their held arm's side, as they end facing along `dir` */
  const held = lying && !end ? (left ? -1 : 1) : 0;
  const stand = standFor(w, spot, dir, { far, clear, back: standBack, held });
  // lying, chest first across the bed, then their legs swing down. Sat, they stumble up as they come down
  const clip: AnimationClipKey = end
    ? "attack_pulled_off_end_victim"
    : lying
      ? `${side}${left ? "" : "_right"}_victim`
      : `attack_stumble_${stumbleWay(victim, dir)}_victim`;
  const part = end ? "leftshin" : lying ? (left ? "leftforearm" : "rightforearm") : null;
  /** Under something low over them, e.g. a top bunk over theirs, it crouches to pull */
  const low = !standing && !high && (await overhangs(w, by, stand, from, victim.position.y));
  const yank = high ? yankUpClip : low ? yankLowClip : yankClip;
  /** Standing, the rest of `by` past where they land beside their doable, if any. Else as told */
  const drag = standing
    ? Math.max(0, (pullBy ?? pullConfig.by) - Math.hypot(land.x - from.x, land.y - from.y))
    : (pullBy ?? 0);
  /** Sat, it takes both shoulders, stepping in off the navmesh if need be: never from behind, nor where it cannot stand */
  const pull = victim.anim.posture === "sit" && !low && !high ? shoulderPullOf(w, by, victim, body, dir, land) : null;
  const [placed, hold] = [pull?.placed ?? null, pull?.hold ?? null];
  const [pullDir, pullLand] = pull === null ? [dir, land] : [pull.dir, pull.land];
  if (victim.anim.posture === "sit" && !low && !high && pull === null) return null; // no hold proven clear of them
  const walk = pull?.walk ?? stand;
  const at = placed === null ? stand : towards(walk, placed.at, shoulderConfig.offMesh);
  /** By their shoulders, it ends clear of where they land, from wherever it stood to hold them */
  const backBy = placed === null ? far : Math.max(0, clear - Math.hypot(at.x - pullLand.x, at.y - pullLand.y));
  const [pd, pl] = hold === null ? [dir, land] : [pullDir, pullLand];
  const theirs: AnimationClipKey = hold === null ? clip : `attack_stumble_${stumbleWay(victim, pd)}_victim`;
  return {
    ...{ by, victim, lying, end, body, dir: pd, land: pl, from, far: backBy, clip: theirs, way, drag },
    part,
    ...{ stand: at, walk, yank: hold?.clip ?? yank, shoulders: hold, face: placed?.face ?? null },
    seat: doable === null ? null : seatOutline(w, doable),
  } satisfies PullPlan;
}

/**
 * `by` walks up and takes hold, stepping the rest of the way in as it reaches.
 * Whether it holds them: else it lets go, e.g. they got up, `still` false. Once `signal` aborts as it walks up, it stops
 */
async function takeHold(w: UseStateRef<WorldState>, p: PullPlan, still: () => boolean, signal?: AbortSignal) {
  const { by, victim, stand, walk } = p;
  clearSpot(w, walk, p.dir, [by, victim]);
  /** Within reach of its spot already, it walks nowhere: it steps in as it takes hold. Near it, it faces them and strafes there */
  const toStand = by.distanceTo(walk);
  const [there, strafe] = [toStand <= pullConfig.standSlack && slidesTo(by, walk), toStand < pullConfig.strafeWithin];
  if (strafe) await by.look({ at: p.body }).catch(() => {});
  if (!there)
    await w.e.move({ npcKey: by.key, to: walk, strafe }).catch((e) => {
      if (signal?.aborted === true) throw e; // else stopped short, near enough, or sent elsewhere
    });
  signal?.throwIfAborted(); // e.g. paused as it got there
  if (!still()) return false; // e.g. got up meanwhile
  if (by.distanceTo(walk) > pullConfig.standSlack || !slidesTo(by, walk))
    throw Error(`${by.key}: out of reach of ${victim.key}`); // e.g. kept out of a full room, a wall or shut door between
  if (by.isMoving()) by.anim.startIdle({ force: true });
  w.npc.clearMomentum(by); // a walk cut short keeps its target: else it walks on the spot once let go
  /** Off its end, their ankles. Sat, the arm nearer it */
  const part = p.part ?? nearerArm(victim, by);
  // by their shoulders, as planned. Lying, their chest, which their roll barely moves. Else the arm it takes
  const mid = p.part === null && p.face === null ? handOf(victim, part, tmpGrasp, 0.5) : null;
  const faceAt = p.face === null ? null : { x: stand.x + p.face.x * 2, y: stand.y + p.face.y * 2 };
  await by.look({ at: faceAt ?? (mid === null ? p.body : { x: mid.x, y: mid.z }) }).catch(() => {});
  w.guns?.stow(by.key); // both hands to them
  if (w.e.gunOf(victim.key) !== undefined) w.guns?.stow(victim.key); // holstered as they are hauled about
  if (w.e.isPsiRaised(by.key)) w.e.setPsi(false, by.key);
  by.anim.setPose(p.yank, { force: true });
  by.anim.grasp = { victim, part, other: p.end ? "rightshin" : undefined, on: true, weight: 0 };
  if (p.shoulders !== null) by.anim.grasp.shoulders = p.shoulders;
  // hard pinned, its hands meet them however short it stopped
  by.setHardPin(true);
  await stepTo(w, by, stand, pullConfig.grabSecs);
  if (still()) return true;
  letGo(p);
  unpin(w, by);
  return false;
}

/**
 * Its pull: `victim` plays their clip as their origin moves along their way off, and down from their bed, as `by` steps back.
 * Lying, they are dragged to its edge, sit on it, then land. Sat, they come down no faster than the fade stands them,
 * then it steps clear of them unless `stepAside` is false
 */
async function haul(w: UseStateRef<WorldState>, p: PullPlan, stepAside = true) {
  if (p.shoulders?.way.startsWith("side")) return haulSide(w, p);
  const { by, victim, lying, dir, land, from, way } = p;
  const { anim } = victim;
  const { bedHeight, pullSecs, rollSecs } = pullConfig;
  victim.rejectAll(Error("pulled"));
  w.npc.setNpcDo(victim.key, null);
  // in the crowd where they are, hard pinned: walkers give way to them as they are pulled, their agent following
  const [px, pz] = [victim.position.x, victim.position.z];
  w.npc.placeNpcAt(victim, w.npc.getClosestPoly(victim.point, 4), victim.point);
  victim.setHardPin(true);
  [victim.position.x, victim.position.z] = [px, pz]; // pinning puts them on the navmesh, beside the seat or bed
  const secs = lying ? victim.clips[p.clip].duration : pullSecs;
  // lying, rolled onto their side as it takes hold: the clip begins so, faded in from how they lie
  anim.setPose(p.clip, { force: true, fade: lying ? rollSecs : pullSecs });
  const [x0, y0, z0] = [victim.position.x, victim.position.y, victim.position.z];
  /** Where their origin ends: lying, as far as their chest (or hips) goes, from where it lies to over where they land */
  const [x1, z1] = lying ? [x0 + land.x - from.x, z0 + land.y - from.y] : [land.x, land.y];
  /** Lying, the bed's edge: dragged there, their chest (or hips) reaches it. Sat, where they land */
  const [xe, ze] = lying ? [x1 - dir.x * way.edgeIn, z1 - dir.y * way.edgeIn] : [x1, z1];
  /** Lying, the clip comes down from a bed `bedHeight` high. Sat, the floor */
  const y1 = lying ? bedHeight : 0;
  const [e, s, l] = [way.edgeSecs, way.sitSecs, way.landSecs].map((t) => Math.min(1, t / secs));
  /** How far `u` of the way through they are: to the edge, on from it, and down, falling as from rest unless they `slide` */
  const acrossAt = (u: number) => {
    if (!lying) return [eased(u), eased(u), u * u];
    if (u < e) return [eased(u / e), 0, 0];
    if (u < s) return [1, 0, 0];
    const fall = Math.min(1, (u - s) / (l - s));
    return [1, eased((u - s) / (1 - s)), way.slide ? eased(fall) : fall * fall];
  };
  /** Where it takes hold, and metres it steps back from there, on the navmesh, never into a wall */
  const [bx, bz, room] = [by.position.x, by.position.z, backRoom(w, p)];
  const yankAction = by.anim.mixer.existingAction(by.clips[p.yank]);
  if (lying) anim.bodyAt = new THREE.Vector3().copy(victim.position);
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    await w.npc.nextTick();
    if (anim.bodyAt !== null) labelOver(victim, bodyOver(victim, anim.bodyAt));
    if (yankAction !== null) yankAction.timeScale = pullSecs / secs; // else it is reset
    u = Math.min(1, (w.gameTime.now() - t0) / secs);
    const [toEdge, on, down] = acrossAt(u);
    if (p.end && u >= s) letGo(p); // their legs drop over its end
    victim.position.set(
      x0 + (xe - x0) * toEdge + (x1 - xe) * on,
      y0 + (y1 - y0) * down,
      z0 + (ze - z0) * toEdge + (z1 - ze) * on,
    );
    if (lying) {
      const back = room * toEdge;
      [by.position.x, by.position.z] = [bx + dir.x * back, bz + dir.y * back];
    } else {
      // sat, it moves as they do, so its hands keep their hold however short of the plan they come
      [by.position.x, by.position.z] = [bx + victim.position.x - x0, bz + victim.position.z - z0];
    }
  }
  if (yankAction !== null) yankAction.timeScale = 1;
  if (!lying && stepAside) await stepClear(w, p);
  unpin(w, by);
}

/** Sat, once they land, `p.by` lets go and steps back along `p.dir`, clear of them, so the crowd need not part them */
async function stepClear(w: UseStateRef<WorldState>, p: PullPlan) {
  const { by, victim, dir } = p;
  const clear = Math.min(by.agentRadius, npcDims.agentRadius) + victim.agentRadius + pullConfig.backGap;
  const short = clear - Math.hypot(by.position.x - victim.position.x, by.position.z - victim.position.z);
  if (short <= 0) return;
  if (by.anim.grasp?.victim === victim) by.anim.grasp.on = false;
  const back = roomFrom(w, by.point, dir, short);
  await stepTo(w, by, { x: by.position.x + dir.x * back, y: by.position.z + dir.y * back }, graspConfig.secs);
}

/**
 * Stood, `victim` stumbles `p.drag` towards `by`, as far as it has room behind, its hands still on them.
 * It walks backwards ahead of them, keeping its distance, paced to how fast they come. Off a seat or bed they are `jolted` already
 */
async function drag(w: UseStateRef<WorldState>, p: PullPlan, jolted: boolean) {
  const { by, victim, dir } = p;
  const room = roomAlong(w, by.point, dir, p.drag);
  if (room < 0.05) return;
  const [gx, gz] = [by.position.x - victim.position.x, by.position.z - victim.position.z];
  by.setHardPin(true);
  by.anim.setPose("backwards", { force: true });
  const action = by.anim.mixer.clipAction(by.clips.backwards);
  let ended = false;
  const stumbled = stumble(w, victim, dir, { by: room, byKey: by.key, leads: by, jolted }).finally(
    () => (ended = true),
  );
  let t = w.gameTime.now();
  while (!ended) {
    await w.npc.nextTick();
    const [x, z] = [victim.position.x + gx, victim.position.z + gz];
    const dt = Math.max(1e-3, w.gameTime.now() - t);
    const speed = Math.hypot(x - by.position.x, z - by.position.z) / dt;
    [by.position.x, by.position.z, t] = [x, z, w.gameTime.now()];
    action.timeScale = (speed * by.clips.backwards.duration) / gaitStride.backwards;
  }
  await stumbled;
  unpin(w, by);
  by.anim.setPose(by.anim.restKey, { force: true, fade: graspConfig.secs });
}

/** Its hands come off them as its rest fades in, so its arms blend straight there */
function letGo({ by, victim, yank }: PullPlan) {
  if (by.anim.grasp?.victim === victim) by.anim.grasp.on = false;
  if (by.anim.pose === yank) by.anim.setPose(by.anim.restKey, { force: true, fade: graspConfig.secs });
}

/**
 * Its hands along another's forearm `part`, eased in and out by `on` — see `tickGrasp`.
 * `wristRight` is whether its right hand holds their wrist, as it first took hold: hands never swap
 */
export type Grasp = {
  victim: Npc;
  part: string;
  other?: string;
  on: boolean;
  weight: number;
  wristRight?: boolean;
  /** Sat, its hands take their shoulders instead — see `npc-pull` */
  shoulders?: ShoulderHold;
};

/**
 * Its hands reach for the forearm it holds, each tick after its pose: its wrist and its elbow,
 * each hand to the one on its own side, elbows out, so neither crosses its body. Let go and eased out, it is gone
 */
export function tickGrasp(anim: NpcAnimation, delta: number) {
  const g = anim.grasp;
  if (g == null) return;
  g.weight = Math.min(1, Math.max(0, g.weight + (g.on ? delta : -delta) / graspConfig.secs));
  if (g.weight === 0 && !g.on) return void (anim.grasp = null);
  if (g.shoulders !== undefined) return void reachShoulders(anim, g.victim, g.shoulders, eased(g.weight));
  const wrist = handOf(g.victim, g.part, tmpGrasp);
  const upper = g.other === undefined ? handOf(g.victim, g.part, tmpHand, 1) : handOf(g.victim, g.other, tmpHand);
  if (wrist === null || upper === null) return;
  const { npc } = anim;
  /** Its right and ahead: its ahead is `-z` */
  const [rx, rz] = [Math.cos(npc.rotation.y), -Math.sin(npc.rotation.y)];
  const rightOf = (p: THREE.Vector3) => (p.x - npc.position.x) * rx + (p.z - npc.position.z) * rz;
  g.wristRight ??= rightOf(wrist) >= rightOf(upper);
  const [toRight, toLeft] = g.wristRight ? [wrist, upper] : [upper, wrist];
  const { elbowOut: o, elbowDown: dn, ahead: graspAhead, side: graspSide } = graspConfig;
  /** `p` kept before it and out on `side`, so the arm never folds into its body */
  const clear = (p: THREE.Vector3, side: 1 | -1) => {
    const [dx, dz] = [p.x - npc.position.x, p.z - npc.position.z];
    const right = side * Math.max(side * (dx * rx + dz * rz), graspSide);
    const ahead = Math.max(dx * rz - dz * rx, graspAhead); // `(rz, -rx)` is its ahead
    return p.set(npc.position.x + rx * right + rz * ahead, p.y, npc.position.z + rz * right - rx * ahead);
  };
  const weight = eased(g.weight);
  anim.reachTo("right", clear(toRight, 1), weight, tmpElbow.set(rx * o, -dn, rz * o));
  anim.reachTo("left", clear(toLeft, -1), weight, tmpElbow.set(-rx * o, -dn, -rz * o));
}

/** A point along `npc`'s arm `part`, in world space: its far end, else `up` of the way back along it. Else `null` */
function handOf(npc: Npc, part: string, out: THREE.Vector3, up = 0) {
  const found = bodyPart(npc, part);
  if (found === null) return null;
  const { bone, box } = found;
  bone.updateWorldMatrix(true, false);
  const y = box.min.y + (box.max.y - box.min.y) * up;
  return bone.localToWorld(out.set((box.min.x + box.max.x) / 2, y, (box.min.z + box.max.z) / 2));
}

/** `npc`'s label over their body `at`, at their head's height, as a clip carries it off their origin. `null` puts it back */
function labelOver(npc: Npc, at: THREE.Vector3 | null) {
  const xz = npc.labelXZUniform?.value; // undefined on an npc from before hmr
  if (at === null) {
    xz?.set(0, 0);
    return npc.setLabelYShift(npc.anim.labelShiftFor(npc.anim.pose));
  }
  const local = npc.skinnedMesh.worldToLocal(tmpLabel.copy(at));
  xz?.set(local.x, local.z);
  const head = npc.group?.getObjectByName("head")?.getWorldPosition(tmpLabel);
  if (head !== undefined) npc.setLabelYShift(npc.anim.labelShiftFor(npc.anim.restKey, head.y - npc.position.y));
}

/** Where `npc`'s body is over the floor: their hips, as low as their lower sole if below their origin */
export function bodyOver(npc: Npc, out: THREE.Vector3) {
  if (handOf(npc, "hips", out, 0.5) === null) return out.copy(npc.position);
  const feet = [handOf(npc, "leftfoot", tmpGrasp), handOf(npc, "rightfoot", tmpHand)];
  return out.setY(Math.min(npc.position.y, ...feet.map((f) => f?.y ?? Infinity)));
}

/**
 * Their way off, unit, where they land, the first of the navmesh along it in their room, and what leads them there. Sat, towards `beside`.
 * Lying, square across their bed by their chest, `beside`'s side first. Else off its `end`, hips first, unless `high`.
 * Else across by their legs, whose arms may meet what is beside them. Else `null`
 */
function wayOff(w: UseStateRef<WorldState>, victim: Npc, body: Geom.VectJson, beside: Geom.VectJson, high: boolean) {
  const len = Math.hypot(beside.x - body.x, beside.y - body.y) || 1;
  const toBeside = { x: (beside.x - body.x) / len, y: (beside.y - body.y) / len };
  if (victim.anim.posture !== "lie") {
    return { dir: toBeside, land: edgeFrom(w, body, toBeside, len) ?? beside, left: false, from: body, end: false };
  }
  const grKey = w.npc.npcToRoom.get(victim.key)?.grKey;
  const inRoom = (p: Geom.VectJson | null): p is Geom.VectJson =>
    p !== null && w.findRoomContaining(p)?.grKey === grKey;
  const { reach } = pullConfig;
  /** Their right, along their bed: their ahead is `-z` */
  const [rx, rz] = [Math.cos(victim.rotation.y), -Math.sin(victim.rotation.y)];
  const first = toBeside.x * rx + toBeside.y * rz < 0 ? -1 : 1;
  /** Unit towards their feet */
  const feetLen = Math.hypot(body.x - victim.position.x, body.y - victim.position.z) || 1;
  const feet = { x: (body.x - victim.position.x) / feetLen, y: (body.y - victim.position.z) / feetLen };
  /** Square across from `t` towards their feet, else `null` */
  const across = (t: number) => {
    const from = { x: body.x + feet.x * t, y: body.y + feet.y * t };
    for (const s of [first, -first]) {
      const dir = { x: rx * s, y: rz * s };
      const land = edgeFrom(w, from, dir, reach.across);
      if (inRoom(land)) return { dir, land, left: s < 0, from: body, end: false };
    }
    return null;
  };
  /** Off its end, hips first, else `null` */
  const offEnd = () => {
    const hips = high ? undefined : victim.group?.getObjectByName("hips")?.getWorldPosition(tmpGrasp);
    if (hips === undefined) return null;
    const from = { x: hips.x, y: hips.z };
    const land = edgeFrom(w, from, feet, reach.end);
    return inRoom(land) ? { dir: feet, land, left: false, from, end: true } : null;
  };
  /** Square across by their legs, else `null` */
  const byLegs = () => {
    for (let t = alongStep; t <= reach.along; t += alongStep) {
      const off = across(t);
      if (off !== null) return off;
    }
    return null;
  };
  return across(0) ?? offEnd() ?? byLegs();
}

/**
 * Where it stands to pull them, from `spot`, stepping back along `dir` at most `far`. Short of room behind,
 * the nearest aside that lets it end `clear` of them, `freeArmGap` more off the side of `held`, else the clearest
 */
function standFor(
  w: UseStateRef<WorldState>,
  spot: Geom.VectJson,
  dir: Geom.VectJson,
  { far, clear, back, held }: { far: number; clear: number; back: number; held: -1 | 0 | 1 },
) {
  const { freeArmGap } = pullConfig;
  let [stand, short] = [spot, back + roomAlong(w, spot, dir, far) - clear];
  for (let k = asideStep; short < 0 && k <= clear + freeArmGap; k += asideStep) {
    for (const s of held < 0 ? [-1, 1] : [1, -1]) {
      const side = { x: -dir.y * s, y: dir.x * s };
      if (roomAlong(w, spot, side, k) < k) continue; // off the navmesh
      const at = { x: spot.x + side.x * k, y: spot.y + side.y * k };
      const want = clear + (held !== 0 && s !== held ? freeArmGap : 0);
      const shortAt = Math.hypot(k, back + roomAlong(w, at, dir, far)) - want;
      if (shortAt > short) [stand, short] = [at, shortAt];
      if (short >= 0) return stand;
    }
  }
  return stand;
}

/** `npc` steps to `to` over `secs` of game time, eased: hard pinned, else the crowd shuffles it */
export async function stepTo(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, secs: number) {
  const [x0, z0] = [npc.position.x, npc.position.z];
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    await w.npc.nextTick();
    u = Math.min(1, (w.gameTime.now() - t0) / secs);
    [npc.position.x, npc.position.z] = [x0 + (to.x - x0) * eased(u), z0 + (to.y - z0) * eased(u)];
  }
}

/** Whether `victim` is within `reach` of `by`, and before it, at most 60° off its unit `ahead` */
function inFront(by: Npc, victim: Npc, ahead: THREE.Vector3, reach: number) {
  const [dx, dz] = [victim.position.x - by.position.x, victim.position.z - by.position.z];
  const dist = Math.hypot(dx, dz);
  return dist <= reach && dx * ahead.x + dz * ahead.z >= 0.5 * dist;
}

/**
 * Standing, their way off is to `toward`, beside their doable `at` one. Free, they stay put till dragged towards it.
 * Free with no way that has room for it, bar behind them, `null`
 */
function stepTowards(
  victim: Npc,
  body: Geom.VectJson,
  toward: Geom.VectJson,
  at: boolean,
  backs: (stand: Geom.VectJson, dir: Geom.VectJson) => boolean,
) {
  const ry = Math.atan2(toward.y - body.y, toward.x - body.x);
  const [{ x, y }, reach] = [victim.point, pullConfig.standReach];
  /** Free, the way nearest `toward` with room for it to stand and back off as it pulls, never through a wall or shut door */
  const ways = Array.from({ length: at ? 1 : freeTurns + 1 }, (_, i) => {
    const turn = ry + (Math.ceil(i / 2) * (i % 2 === 0 ? 1 : -1) * Math.PI) / freeTurns;
    return { x: Math.cos(turn), y: Math.sin(turn) };
  });
  /** Their back: `(sin, cos)` of their turn */
  const back = { x: Math.sin(victim.rotation.y), y: Math.cos(victim.rotation.y) };
  const dir = ways.find((d) => {
    const stand = { x: x + d.x * reach, y: y + d.y * reach };
    // from their side or front alone: from behind, even aside, its arms would reach through them for theirs
    return at || (d.x * back.x + d.y * back.y <= 0 && slidesTo(victim, stand) && backs(stand, d));
  });
  if (dir === undefined) return null; // no way with room: faded instead
  return { dir, land: at ? toward : victim.point, left: false, from: victim.point, end: false };
}

/** Whether room `grKey`'s `maxWalkers` leaves space for each of `npcs` not yet counted on its floor */
function roomFor(w: UseStateRef<WorldState>, grKey: Geomorph.GmRoomKey, npcs: Npc[]) {
  const room = w.gmRoomGraph.getNode(grKey);
  if (room?.type !== "room" || room.maxWalkers === null) return true;
  const walkers = w.e.walkersIn(grKey);
  return walkers.size + npcs.filter((npc) => !walkers.has(npc.key)).length <= room.maxWalkers;
}

/** Whether `npc` could slide straight to `to` on the navmesh: no wall, nor a shut door, between */
function slidesTo(npc: Npc, to: Geom.VectJson) {
  const slide = npc.getSlideResult({ x: to.x - npc.position.x, y: to.y - npc.position.z }, npc.openDoorsFilter);
  return slide !== null && Math.hypot(slide.groundPoint.x - to.x, slide.groundPoint.y - to.y) < edgeStep;
}

/** Metres `p.by` may step back along `p.dir`, at most `p.far`: off the navmesh it stepped onto, then on it */
function backRoom(w: UseStateRef<WorldState>, p: PullPlan) {
  const { by, dir, far, walk } = p;
  const off =
    p.shoulders === null ? 0 : Math.max(0, (walk.x - by.position.x) * dir.x + (walk.y - by.position.z) * dir.y);
  return off === 0
    ? roomAlong(w, by.point, dir, far)
    : Math.min(far, off + roomAlong(w, walk, dir, Math.max(0, far - off)));
}

/** Metres along unit `dir` from `from`, at most `far`: back onto the navmesh if off it, then on it */
function roomFrom(w: UseStateRef<WorldState>, from: Geom.VectJson, dir: Geom.VectJson, far: number) {
  const near = w.npc.getClosestPoly(from, 0.5);
  if (!near.success) return 0;
  const [nx, ny] = [near.position[0], near.position[2]];
  const off = Math.max(0, (nx - from.x) * dir.x + (ny - from.y) * dir.y);
  return Math.min(far, off + roomAlong(w, { x: nx, y: ny }, dir, Math.max(0, far - off)));
}

/**
 * From the side, by their shoulders: `p.victim` slides off their seat still sat, forward if there is floor there, else
 * towards `p.by`, which steps with them. Then they stand as it steps back, drawn a little past where it stood
 */
async function haulSide(w: UseStateRef<WorldState>, p: PullPlan) {
  const { by, victim, dir } = p;
  const { anim } = victim;
  const { forward, slide, slideClear, past, secs } = shoulderConfig.side;
  victim.rejectAll(Error("pulled"));
  w.npc.setNpcDo(victim.key, null);
  // in the crowd where they are, hard pinned, as `haul` does
  const [px, pz, y0] = [victim.position.x, victim.position.z, victim.position.y];
  w.npc.placeNpcAt(victim, w.npc.getClosestPoly(victim.point, 4), victim.point);
  victim.setHardPin(true);
  [victim.position.x, victim.position.z] = [px, pz];
  const f = { x: -Math.sin(victim.rotation.y), y: -Math.cos(victim.rotation.y) };
  /** Metres along unit `u` till they are clear of their seat, else `fallback` */
  const clearOf = (u: Geom.VectJson, fallback: number) =>
    p.seat === null
      ? fallback
      : Math.max(0, ...p.seat.map((q) => (q.x - px) * u.x + (q.y - pz) * u.y)) + slideClear * victim.widthScale;
  /** Off their seat still sat: forward if there is floor there, else towards it, e.g. a desk ahead */
  const fwdBy = clearOf(f, forward);
  const ahead = w.npc.getClosestPoly({ x: px + f.x * fwdBy, y: pz + f.y * fwdBy }, 0.1);
  const [u, dist] = ahead.success ? [f, fwdBy] : [dir, clearOf(dir, slide)];
  const off = { x: u.x * dist, y: u.y * dist };
  const [v0, p0] = [{ x: px, y: pz }, by.point];
  const [v1, p1] = [v0, p0].map((q) => ({ x: q.x + off.x, y: q.y + off.y }));
  const clear = Math.min(by.agentRadius, npcDims.agentRadius) + victim.agentRadius + pullConfig.backGap;
  const room = roomFrom(w, p1, dir, Math.max(0, past + clear - (off.x * dir.x + off.y * dir.y)));
  const p2 = { x: p1.x + dir.x * room, y: p1.y + dir.y * room };
  // they keep their offset across `dir`, its far arm across their front, and come no nearer than `clear`
  const along = (v1.x - p1.x) * dir.x + (v1.y - p1.y) * dir.y;
  const across = { x: v1.x - p1.x - dir.x * along, y: v1.y - p1.y - dir.y * along };
  const back = Math.max(-along, Math.sqrt(Math.max(0, clear ** 2 - across.x ** 2 - across.y ** 2)));
  const v2 = { x: p2.x + across.x - dir.x * back, y: p2.y + across.y - dir.y * back };
  // they end on the navmesh, else they would snap onto it as they rejoin the crowd
  const onMesh = w.npc.getClosestPoly(v2, 0.5);
  if (onMesh.success) [v2.x, v2.y] = [onMesh.position[0], onMesh.position[2]];
  /** The slide takes longer the further it goes */
  const [s1, s2] = [secs[0] * Math.max(1, dist / slide), secs[1]];
  const sideways: AnimationClipKey = `attack_stumble_${stumbleWay(victim, dir)}_victim`;
  // still sat, they lean away from it, feet up, resisting: keyed with it at their right
  const resist = p.shoulders?.way === "side" ? "attack_pulled_resist_victim" : "attack_pulled_resist_mirror_victim";
  anim.setPose(resist, { force: true, fade: 0.15 });
  const t0 = w.gameTime.now();
  let drawn = false;
  for (let t = 0; t < s1 + s2; ) {
    await w.npc.nextTick();
    t = w.gameTime.now() - t0;
    const [a, b, from, to, u] = t < s1 ? [p0, p1, v0, v1, t / s1] : [p1, p2, v1, v2, Math.min(1, (t - s1) / s2)];
    if (t >= s1 && !drawn) {
      drawn = true;
      anim.setPose(sideways, { force: true, fade: 0.15 });
    }
    const e = eased(u);
    /** Sat at its height as they slide off, then down to the floor as they stand, as from rest */
    const y = t < s1 ? y0 : y0 * (1 - u * u);
    victim.position.set(from.x + (to.x - from.x) * e, y, from.y + (to.y - from.y) * e);
    [by.position.x, by.position.z] = [a.x + (b.x - a.x) * e, a.y + (b.y - a.y) * e];
  }
  unpin(w, by);
}

/**
 * Sat, the way `by` pulls `victim` by their shoulders, and where it stands and walks to: `dir` unless from behind,
 * else whichever of their sides and front it can stand at, its walk nearest it. Else `null`, e.g. no floor near enough
 */
function shoulderPullOf(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  body: Geom.VectJson,
  dir: Geom.VectJson,
  land: Geom.VectJson,
) {
  const ry = victim.rotation.y;
  /** Their facing turned by `deg`, either way gives a side */
  const turned = (deg: number) => {
    const a = ry + THREE.MathUtils.degToRad(deg);
    return { x: -Math.sin(a), y: -Math.cos(a) };
  };
  const tries = [dir, ...[90, -90, 0].map(turned)];
  const f = turned(0);
  const { frontDeg, sideDeg, offMesh } = shoulderConfig;
  let best = null as null | ({ cost: number; dir: Geom.VectJson; land: Geom.VectJson } & ShoulderPlaced);
  for (const [i, d] of tries.entries()) {
    const off = THREE.MathUtils.radToDeg(Math.acos(THREE.MathUtils.clamp(f.x * d.x + f.y * d.y, -1, 1)));
    if (off > frontDeg && (off > 90 || off < 90 - sideDeg)) continue; // only where its arms are seen to stay clear of them
    const hold = shoulderHoldOf(victim, d);
    if (hold.way === "back") continue;
    const at = i === 0 ? land : edgeFrom(w, body, d, pullConfig.reach.across);
    const placed = at === null ? null : standForShoulders(by, victim, hold, d);
    if (at === null || placed === null) continue;
    const walk = walkFor(w, placed.at, d, body);
    if (Math.hypot(walk.x - placed.at.x, walk.y - placed.at.y) > offMesh) continue; // it stands just where planned
    const length = walkLength(w, by, walk);
    if (length === null) continue; // e.g. past their seat from it
    /** The way it comes from first, else its shortest walk */
    const cost = (i === 0 ? 0 : 100) + length;
    if (best === null || cost < best.cost) best = { cost, dir: d, land: at, hold, placed, walk };
  }
  return best;
}

type ShoulderPlaced = {
  hold: ShoulderHold;
  placed: NonNullable<ReturnType<typeof standForShoulders>>;
  walk: Geom.VectJson;
};

/** Where `by` walks to stand at `at` beside `victim`, at most `offMesh` off the navmesh, and how far. Else `null` */
function walkTo(w: UseStateRef<WorldState>, by: Npc, victim: Npc, at: Geom.VectJson) {
  const c = victim.point;
  const d = Math.hypot(at.x - c.x, at.y - c.y) || 1;
  const walk = walkFor(w, at, { x: (at.x - c.x) / d, y: (at.y - c.y) / d }, c);
  if (Math.hypot(walk.x - at.x, walk.y - at.y) > shoulderConfig.offMesh) return null;
  // never through a wall: a spot in the next room is near on the floor, far on foot
  if (w.findRoomContaining(walk)?.grKey !== w.npc.npcToRoom.get(victim.key)?.grKey) return null;
  const length = walkLength(w, by, walk);
  return length === null ? null : { walk, length };
}

/** Metres `by` walks along the navmesh to `to`, else `null` where no path gets there */
function walkLength(w: UseStateRef<WorldState>, by: Npc, to: Geom.VectJson) {
  const [from, end] = [
    [by.position.x, 0, by.position.z],
    [to.x, 0, to.y],
  ] as [number, number, number][];
  const found = findPath(w.nav.navMesh, from, end, walkHalfExtents, by.queryFilter);
  if (!found.success || (found.flags & FindPathResultFlags.COMPLETE_PATH) === 0) return null;
  const last = found.path.at(-1)?.position;
  if (last === undefined || Math.hypot(last[0] - to.x, last[2] - to.y) > pullConfig.standSlack) return null;
  let length = 0;
  for (let i = 1; i < found.path.length; i++) {
    const [p, q] = [found.path[i - 1].position, found.path[i].position];
    length += Math.hypot(q[0] - p[0], q[2] - p[2]);
  }
  return length;
}

/** The navmesh nearest `at`, if it is on `dir`'s side of `body`, else the first of it out from `at` along `dir`, else `at` */
function walkFor(w: UseStateRef<WorldState>, at: Geom.VectJson, dir: Geom.VectJson, body: Geom.VectJson) {
  const near = w.npc.getClosestPoly(at, 0.5);
  const q = near.success ? { x: near.position[0], y: near.position[2] } : null;
  if (q !== null && (q.x - body.x) * dir.x + (q.y - body.y) * dir.y > 0) return q;
  return edgeFrom(w, at, dir, pullConfig.reach.across) ?? q ?? at;
}

/** The outline of the obstacle `doable` is on, e.g. a chair's seat, in world space. Else `null` */
function seatOutline(w: UseStateRef<WorldState>, doable: string) {
  const meta = w.decor.byKey[doable]?.meta;
  const gm = typeof meta?.gmId === "number" ? w.gms[meta.gmId] : undefined;
  const o = gm !== undefined && typeof meta?.obstacleId === "number" ? gm.obstacles[meta.obstacleId] : undefined;
  if (gm === undefined || o === undefined) return null;
  const local = new Mat(o.transform);
  return o.origPoly.outline.map((q) => gm.matrix.transformPoint(local.transformPoint({ x: q.x, y: q.y })));
}

/** `to`, else the point `most` metres from `from` towards it */
function towards(from: Geom.VectJson, to: Geom.VectJson, most: number) {
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  return d <= most ? to : { x: from.x + ((to.x - from.x) * most) / d, y: from.y + ((to.y - from.y) * most) / d };
}

/** Metres along unit `dir` from `from`, at most `far`, still on the navmesh */
function roomAlong(w: UseStateRef<WorldState>, from: Geom.VectJson, dir: Geom.VectJson, far: number) {
  let t = 0;
  for (; t < far; t += edgeStep) {
    const next = Math.min(far, t + edgeStep);
    const [x, y] = [from.x + dir.x * next, from.y + dir.y * next];
    const near = w.npc.getClosestPoly({ x, y }, 0.1);
    if (!near.success || Math.hypot(near.position[0] - x, near.position[2] - y) > 0.005) break;
  }
  return Math.min(t, far);
}

/** The first point of the navmesh from `from` along unit `dir`, at most `far` on, else `null` */
function edgeFrom(w: UseStateRef<WorldState>, from: Geom.VectJson, dir: Geom.VectJson, far: number) {
  for (let t = 0; t <= far; t += edgeStep) {
    const near = w.npc.getClosestPoly({ x: from.x + dir.x * t, y: from.y + dir.y * t }, 0.1);
    if (near.success) return { x: near.position[0], y: near.position[2] };
  }
  return null;
}

/** Those on `at` are asked to step aside, across `dir`, the way they already stand: `except` stay */
function clearSpot(w: UseStateRef<WorldState>, at: Geom.VectJson, dir: Geom.VectJson, except: Npc[]) {
  const room = w.findRoomContaining(at);
  if (room === null) return;
  for (const other of w.npc.near.inRooms([room], except[0].key)) {
    const by = other.agentRadius + Math.max(...except.map((e) => e.agentRadius)) + 0.1;
    if (except.includes(other) || other.distanceTo(at) >= by) continue;
    const side = (other.position.x - at.x) * -dir.y + (other.position.z - at.y) * dir.x >= 0 ? 1 : -1;
    const to = { x: at.x - dir.y * side * (by + 0.2), y: at.y + dir.x * side * (by + 0.2) };
    void w.e.move({ npcKey: other.key, to, near: true }).catch(() => {}); // else they stay put
  }
}

/** Which of `npc`'s forearms is nearer `by` */
function nearerArm(npc: Npc, by: Npc): "leftforearm" | "rightforearm" {
  const [l, r] = [handOf(npc, "leftforearm", tmpGrasp), handOf(npc, "rightforearm", tmpHand)];
  if (l === null || r === null) return "rightforearm";
  return l.distanceTo(by.position) < r.distanceTo(by.position) ? "leftforearm" : "rightforearm";
}

/**
 * Pulled off a bed, `victim` eases from the clip's end into standing at rest, on the floor.
 * The clip's root is off to one side, turned and raised: their origin and facing take it over as it fades, so their body stays put
 */
async function standFrom(w: UseStateRef<WorldState>, victim: Npc, onStand?: (at: Geom.VectJson) => void) {
  const { anim } = victim;
  const chest = victim.group?.getObjectByName("chest")?.getWorldPosition(new THREE.Vector3());
  const hips = victim.group?.getObjectByName("hips")?.getWorldQuaternion(new THREE.Quaternion());
  if (chest === undefined || hips === undefined) return;
  onStand?.({ x: chest.x, y: chest.z });
  /** Their facing as the clip leaves them: its ahead is `-z` */
  const ahead = new THREE.Vector3(0, 0, -1).applyQuaternion(hips);
  const [x0, y0, z0, ry0] = [victim.position.x, victim.position.y, victim.position.z, victim.rotation.y];
  const turn = deltaAngle(ry0, Math.atan2(-ahead.x, -ahead.z));
  const { standSecs } = pullConfig;
  anim.setPose(anim.restKey, { force: true, fade: standSecs });
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    await w.npc.nextTick();
    if (anim.bodyAt !== null) labelOver(victim, bodyOver(victim, anim.bodyAt));
    u = Math.min(1, (w.gameTime.now() - t0) / standSecs); // as the cross-fade weighs them
    victim.position.set(x0 + (chest.x - x0) * u, y0 * (1 - u), z0 + (chest.z - z0) * u);
    victim.rotation.y = anim.face.target = ry0 + turn * u;
  }
}

/**
 * Shot whilst knocked down: killed, they die where they lie. Koed, they stay down until revived.
 * Any other shot only jolts them, as `setHurt` flinches them first
 */
export function hitDowned(anim: NpcAnimation, impact?: HitImpact) {
  if (anim.hurt === null || anim.attack.downed === null) return;
  if (impact?.outcome === "koed") koDowned(anim);
  else if (impact?.outcome === "kill") killDowned(anim, impact.dir);
}

/** Out cold until revived, e.g. decked then koed */
function koDowned(anim: NpcAnimation) {
  anim.attack.downed = { until: Number.POSITIVE_INFINITY };
  anim.setEyes("shut");
  anim.w.events.next({ key: "npc-hurt", npcKey: anim.npc.key, clip: anim.hurt?.key ?? null, dead: false });
}

/** Dead where they lie, held still, sat slumping along the shot. A fall under way holds them as it ends */
function killDowned(anim: NpcAnimation, dir: THREE.Vector3) {
  const { hurt, fall } = anim;
  anim.attack.downed = null;
  anim.dead = true;
  const falling = fall != null && hurt !== null && hurt.secs < anim.npc.clips[hurt.key].duration;
  if (!falling) anim.holdStill();
  if (fall == null && anim.posture === "sit") pushSlump(anim, dir);
  anim.w.events.next({ key: "npc-hurt", npcKey: anim.npc.key, clip: hurt?.key ?? null, dead: true });
}

/** Knocked down: the fall plays out and is held, alive. Once `downed.until` passes they come round */
export function tickDowned(anim: NpcAnimation, delta: number) {
  const { hurt } = anim;
  const { downed } = anim.attack;
  if (hurt === null || downed === null) return;
  const { duration } = anim.npc.clips[hurt.key];
  const now = anim.w.gameTime.now();
  if (hurt.secs < duration) {
    hurt.secs += delta * (hurt.rate ?? 1);
    if (hurt.secs >= duration) landDowned(anim);
  } else if (now >= downed.until) comeRound(anim, now - downed.until);
}

/** Held still as their pose ends. The decked's `rise` counts from now */
export function landDowned(anim: NpcAnimation) {
  anim.holdPose();
  const { downed } = anim.attack;
  if (downed?.rise !== undefined) downed.until = anim.w.gameTime.now() + downed.rise;
}

/** `secs` into coming round: eyes flutter half open, then open, then they get up — see `deathConfig.wake` */
function comeRound(anim: NpcAnimation, secs: number) {
  const { wake } = deathConfig;
  if (secs >= wake.secs) {
    anim.setHurt(null);
    const rising = anim.fall?.rising;
    if (rising !== undefined) rising.waking = true;
    else anim.w.events.next({ key: "npc-woke", npcKey: anim.npc.key }); // no get-up, e.g. in a seat
    return;
  }
  const look = secs < wake.openSecs ? "half" : "open";
  if (anim.eyes.look === look) return;
  anim.setEyes(look);
  anim.blink(look === "half" ? wake.blinks : 1);
}

/** Getting up after being decked, `npc-woke` once `deathConfig.wake.wokeAt` of the way */
export function tickWoke(anim: NpcAnimation) {
  const { hurt, fall, npc } = anim;
  const rising = fall?.rising;
  if (rising?.waking !== true || hurt === null) return;
  if (hurt.secs < npc.clips[rising.key].duration * deathConfig.wake.wokeAt) return;
  rising.waking = false;
  anim.w.events.next({ key: "npc-woke", npcKey: npc.key });
}

/**
 * Mid-attack whilst `run` runs: its next attack waits for it.
 * Its `victim` makes way for no one meanwhile — see `sidestep`.
 */
export function whileActing<T>(anim: NpcAnimation, run: Promise<T>, victim?: Npc): Promise<T> {
  const by = anim.npc.key;
  anim.attack.acting = run;
  if (victim !== undefined) victim.anim.attack.targetedBy = by;
  return run.finally(() => {
    if (anim.attack.acting === run) anim.attack.acting = null;
    if (victim?.anim.attack.targetedBy === by) victim.anim.attack.targetedBy = null;
  });
}

/** A statue lets go of `key`'s held frame once its attack is over, back in its rest pose at once: never left reaching out */
export function endStatueHold(anim: NpcAnimation, key: AnimationClipKey) {
  if (anim.attack.statue?.key !== key) return; // e.g. moved on meanwhile
  anim.attack.statue = null;
  anim.setPose(anim.restKey, { force: true, fade: 0 });
}

/** A statue's held frame: set before the mixer runs, so its pose never moves */
export function tickStatueHold(anim: NpcAnimation) {
  const held = anim.attack.statue;
  if (held === null || anim.pose !== held.key) return;
  const action = anim.mixer.existingAction(anim.npc.clips[held.key]);
  if (action !== null) [action.time, action.paused] = [held.secs, true];
}

/** A strike's clip, how near it comes, when its hand lands, and from which side — see `strikeNow` */
type Strike = {
  clip: AnimationClipKey;
  reachGap: number;
  contactAt: number;
  hitSecs: number;
  from?: Geom.VectJson;
  /** Unit: it ends on this line through them, facing along it — see `glide` */
  along?: Geom.VectJson;
  onHit?: () => void;
};

export type Attack = {
  /** An attack of theirs still playing out, e.g. a shove's follow-through: their next waits for it */
  acting: null | Promise<unknown>;
  /** By whom an attack under way is against them: they make way for no one meanwhile — see `whileActing` */
  targetedBy: null | string;
  /** Stumbling from a shove, driven by hand: the crowd's walkers ignore them — see `npc-shove` */
  /** Under way. `more` is metres a hit meanwhile adds, walked on once it ends — see `staggerFromShot` */
  stumble: null | { way: JshCli.StumbleWay; more?: number };
  /** Knocked down alive, held on the fall's last frame until `until` in game seconds, then they come round — see `tickDowned` */
  downed: null | {
    until: number;
    /** Decked: game seconds down, counted from when they land */
    rise?: number;
  };
  /** A statue's held frame of an attacker's clip: its rest until it next moves — see `statueFrames` */
  statue: null | { key: AnimationClipKey; secs: number };
  /** Holding someone, or held by them — see `npc-pair` */
  pair: null | {
    with: Npc;
    role: "attacker" | "victim";
    twist?: number;
    /** Held on the floor whoever holds them, never lifted by a taller holder, e.g. in a clip keyed at its size */
    grounded?: boolean;
    lie?: Geom.VectJson;
    up?: number;
    /** How far they were from their place and facing in their holder's frame as held, eased away — see `settlePair` */
    settle?: { x: number; z: number; turn: number; from: number; secs: number };
  };
};

/** Metres a step, looking for the navmesh's edge */
const edgeStep = 0.05;

/** Ways tried either side of its own, pulling one standing free, over a half turn */
const freeTurns = 8;

/** Metres a step aside, looking for room behind, and along a bed, looking for a clear side */
const [asideStep, alongStep] = [0.1, 0.25];

/** An attacker pulls with one clip, reaching up for a high bed */
const [yankClip, yankUpClip, yankLowClip]: AnimationClipKey[] = ["attack_yank", "attack_yank_up", "attack_yank_low"];

/** How far from a point `walkLength` looks for the navmesh */
const walkHalfExtents: [number, number, number] = [0.5, 0.5, 0.5];

const [tmpGrasp, tmpHand, tmpElbow, tmpLabel] = [
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
  new THREE.Vector3(),
];
