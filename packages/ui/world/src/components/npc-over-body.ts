import * as THREE from "three/webgpu";
import { corpseConfig, stepFlinchConfig } from "../const.npc";
import { bodyCrosses, type CorpseBody, corpseParts, toBody, upRamp } from "../service/corpse-body";
import { bodyPart } from "../service/gun-beam";
import { corpseColliderKey } from "../service/physics-bijection";
import type { NpcAnimation } from "./npc-animation";
import { flinch } from "./npc-flinch";

/**
 * Over a corpse, each foot lifts whilst over their body, whilst `on` holds its npcKey.
 * See "Walking over a corpse" in `docs/deaths.md`.
 */
export const newOverBody = () => ({
  on: new Set<string>(),
  /** The decorKeys of items on the floor they are over — see `Decor`'s `itemBodies` */
  items: new Set<string>(),
  /** The group its bones were found in, and what it writes */
  of: null as null | THREE.Object3D,
  /** Thigh, shin and foot, left then right */
  legs: [] as Written<THREE.Quaternion>[],
  /** The bones from below their root to each foot, parents first, brought up to date each tick */
  chain: [] as THREE.Object3D[],
  /** Each foot's box, left then right, in its own frame */
  soles: [] as THREE.Box3[],
  root: null as null | Written<THREE.Vector3>,
  /** Metres their root is raised, eased: with both feet on a body they stand on it */
  rise: 0,
  /** Metres each foot, left then right, is lifted, eased */
  lift: [0, 0],
  /** Radians each of thigh, shin and foot, left then right, is turned, eased towards its solve */
  turns: [0, 0, 0, 0, 0, 0],
  /** Each foot's last sampled lift, where its sole was and the bodies under it: stood still, it is reused */
  sampled: [newSampled(), newSampled()],
  /** Whether each foot, left then right, is planted on a body: one landing there jolts it */
  planted: [false, false],
  written: false,
});

export type OverBody = ReturnType<typeof newOverBody>;

/** Removes a corpse's sensor. Whoever was on it is let off here at once, before the worker's exits */
export function removeCorpseCollider(anim: NpcAnimation) {
  if (anim.fall?.body == null) return;
  anim.fall.body = null;
  const colliders = [{ type: "rect" as const, colliderKey: corpseColliderKey(anim.npc.key) }];
  anim.w.physics.worker.postMessage({ type: "remove-physics-colliders", colliders } satisfies WW.MsgToWorker);
  for (const other of Object.values(anim.w.npc.npc)) other.anim.overBody?.on.delete(anim.npc.key);
}

/** Their body as they lie still, a fall's or not, e.g. shoved into a portal */
function lyingOf(anim: NpcAnimation) {
  return anim.fall?.body ?? anim.lying ?? anim.crawl.body ?? undefined;
}

/** Lifts them onto the corpses under them at once, e.g. a sensor made round them, so they stand on it whilst paused */
export function liftOverBody(anim: NpcAnimation) {
  undoOverBody(anim.overBody);
  anim.overBody.planted.fill(true); // their feet were there first, so neither jolts it
  tickOverBody(anim.overBody, anim, Infinity);
  anim.w.r3f?.invalidate();
}

/**
 * Lifts each foot over a body by bending its knee. Their root rises towards the lower foot's lift, eased both
 * ways, so they stand on it. Running, towards the higher, so they rise over it
 */
export function tickOverBody(o: OverBody, anim: NpcAnimation, delta: number) {
  o.items ??= new Set(); // none on one from before hmr
  // a crawler rises to step over
  const on = o.on.size + o.items.size > 0 && anim.dead !== true && anim.posture === "stand" && anim.crawling === false;
  o.lift ??= [0, 0];
  o.turns ??= [0, 0, 0, 0, 0, 0];
  o.sampled ??= [newSampled(), newSampled()];
  const turned = o.turns.some((t) => t !== 0);
  if (on === false && o.rise === 0 && o.lift[0] === 0 && o.lift[1] === 0 && !turned) return;
  if (on) fillUnder(o, anim);
  if (anim.npc.hidden === true) {
    if (on) overCuboids(o, anim);
    else {
      o.lift.fill(0);
      o.planted.fill(false);
    }
    if (o.rise !== o.lift[0]) {
      o.rise = o.lift[0];
      anim.npc.syncLabelLift();
    }
    return;
  }
  const { group } = anim.npc;
  if (group === null || findBones(o, anim, group) === false) return;
  o.root?.bone.updateWorldMatrix(true, false);
  for (const bone of o.chain) bone.updateWorldMatrix(false, false);
  /** The way the thighs' parent faces, unlike the group, which is not turned with them */
  const pelvis = o.legs[0].bone.parent ?? group;
  const forward = tmpForward.setFromMatrixColumn(pelvis.matrixWorld, 2).setY(0).normalize().negate();
  /** Walking, where each foot will soon be: it lifts before it gets there */
  const ahead = anim.moving === true ? tmpAhead.copy(forward).multiplyScalar(corpseConfig.lookAhead) : null;
  // the bodies under them, found once for both feet
  const now = on ? [footLift(o, anim, 0, forward, ahead), footLift(o, anim, 1, forward, ahead)] : [0, 0];
  const { lift: up, settle } = corpseConfig;
  const lifts = (o.lift = now.map((goal, i) => {
    const prev = o.lift[i];
    return goal > prev ? Math.min(goal, prev + delta * up) : Math.max(goal, prev - delta * settle);
  }));
  /** Fully crouched, they rise to the higher foot as running, since a squat's knee bends no further */
  const squat = anim.crouchLevel === 2;
  const [low, high] = [Math.min(lifts[0], lifts[1]), Math.max(lifts[0], lifts[1])];
  /** The lower foot's lift: walking, high enough the higher foot's knee can reach the rest */
  const walkGoal =
    anim.moving === true ? Math.max(low, high - corpseConfig.legReach, high * corpseConfig.stepRise) : low;
  const goal = squat || (anim.hurry === true && anim.moving === true) ? high : walkGoal;
  const prev = o.rise;
  const { riseEase, speed, stoodDrop } = corpseConfig;
  /** Stood with a foot still on it, they sink slowly: off it, at once */
  const rate = goal < prev && anim.moving !== true && high > 0 ? stoodDrop : speed;
  const rise = (o.rise = easeTo(prev, goal, delta, riseEase, rate));
  if (rise !== prev) anim.npc.syncLabelLift();
  if (rise === 0 && lifts[0] === 0 && lifts[1] === 0 && !turned) return;
  if (rise > 0 && o.root !== null) {
    const { bone, base, wrote } = o.root;
    const scale = bone.parent === null ? 1 : tmpScale.setFromMatrixScale(bone.parent.matrixWorld).y;
    base.copy(bone.position);
    bone.position.y += rise / scale;
    wrote.copy(bone.position);
  }
  // squatting, the lower foot reaches down
  for (const side of [0, 1]) legTurns(o, side, squat ? lifts[side] - rise : Math.max(0, lifts[side] - rise), forward);
  o.legs.forEach((leg, i) => {
    // a nearly straight leg needs a large turn for a small lift, so its solve leaps
    o.turns[i] = easeTo(o.turns[i], tmpTurns[i], delta, corpseConfig.legEase, corpseConfig.legTurnRate);
    leg.base.copy(leg.bone.quaternion);
    leg.wrote.copy(leg.bone.quaternion.premultiply(tmpQuat.setFromAxisAngle(xAxis, o.turns[i])));
  });
  o.written = true;
}

/**
 * Out of sight, each body under them is a uniform cuboid, its box at its highest part's height: no bones are read
 * or written. Seen again, their lift eases on from here. Stepping onto one still jolts it and is heard
 */
function overCuboids(o: OverBody, anim: NpcAnimation) {
  const { position, key } = anim.npc;
  let [up, under, corpse] = [0, false, null as null | NpcAnimation];
  for (const { body, corpse: of } of tmpUnder) {
    if (body.box === undefined) continue; // no `box` on a body from before hmr
    if (body.box.containsPoint(toBody(position.x - body.x, position.z - body.z, body.ry, tmpPoint)) === false) continue;
    const top = Math.max(0, (body.top ?? 0) - corpseConfig.sink) + corpseConfig.clear;
    if (top > up) [up, under, corpse] = [top, true, of];
  }
  if (corpse !== null && o.planted[0] === false) jolt(corpse, position, key);
  o.planted.fill(under);
  o.lift.fill(up);
  o.turns.fill(0);
}

/** Puts back what `tickOverBody` last wrote, unless something has written over it since */
export function undoOverBody(o: OverBody) {
  if (o.written === false) return;
  for (const { bone, base, wrote } of o.legs) if (bone.quaternion.equals(wrote)) bone.quaternion.copy(base);
  if (o.root?.bone.position.equals(o.root.wrote) === true) o.root.bone.position.copy(o.root.base);
  o.written = false;
}

/** Finds their legs, soles, root and chain once per group. `false` if any is missing */
function findBones(o: OverBody, anim: NpcAnimation, group: THREE.Object3D) {
  if (o.of === group && o.chain !== undefined) return o.root !== null; // no `chain` before hmr
  Object.assign(o, { of: group, legs: [], chain: [], soles: [], root: null });
  for (const side of ["left", "right"])
    for (const part of ["thigh", "shin", "foot"]) {
      const bone = group.getObjectByName(side + part);
      if (bone === undefined) return false;
      o.legs.push({ bone, base: new THREE.Quaternion(), wrote: new THREE.Quaternion(Number.NaN) });
    }
  for (const side of ["left", "right"]) {
    const sole = bodyPart(anim.npc, `${side}foot`)?.box;
    if (sole === undefined) return false;
    o.soles.push(sole);
  }
  const root = group.getObjectByName("hips")?.parent;
  if (root == null) return false;
  o.root = { bone: root, base: new THREE.Vector3(), wrote: new THREE.Vector3(Number.NaN) };
  const chain = new Set<THREE.Object3D>();
  for (const foot of [o.legs[2].bone, o.legs[5].bone]) {
    const path = [] as THREE.Object3D[];
    for (let bone: null | THREE.Object3D = foot; bone !== null && bone !== root; bone = bone.parent) path.unshift(bone);
    for (const bone of path) chain.add(bone);
  }
  o.chain = [...chain];
  return true;
}

/**
 * Turns `side`'s thigh, shin and foot into `tmpTurns`, so its ankle moves `h` metres straight up, the foot level.
 * Solved side on from the leg as posed, its knee bent the way it was. Its matrices are current, from `footLift`.
 */
function legTurns(o: OverBody, side: number, h: number, forward: THREE.Vector3) {
  const at = side * 3;
  tmpTurns.fill(0, at, at + 3);
  if (h === 0) return;
  const hip = tmpHip.setFromMatrixPosition(o.legs[at].bone.matrixWorld);
  const knee = tmpKnee.setFromMatrixPosition(o.legs[at + 1].bone.matrixWorld);
  const ankle = tmpAnkle.setFromMatrixPosition(o.legs[at + 2].bone.matrixWorld);
  // each segment side on, forward and down, its angle measured from straight down
  const [f1, d1] = [tmpSeg.subVectors(knee, hip).dot(forward), hip.y - knee.y];
  const [f2, d2] = [tmpSeg.subVectors(ankle, knee).dot(forward), knee.y - ankle.y];
  const [l1, l2] = [Math.hypot(f1, d1), Math.hypot(f2, d2)];
  /** Where the ankle goes, from the hip */
  const [tf, td] = [f1 + f2, d1 + d2 - h];
  const reach = THREE.MathUtils.clamp(Math.hypot(tf, td), Math.abs(l1 - l2) + 1e-4, l1 + l2);
  const atHip = Math.acos(THREE.MathUtils.clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1));
  // the knee ahead of the line from hip to ankle, as knees bend: a choice by the pose would flip mid-stride
  const thighTo = Math.atan2(tf, td) + atHip;
  const shinTo = Math.atan2(tf - l1 * Math.sin(thighTo), td - l1 * Math.cos(thighTo));
  const [thighBy, shinBy] = [turnOf(thighTo - Math.atan2(f1, d1)), turnOf(shinTo - Math.atan2(f2, d2))];
  tmpTurns[at] = thighBy;
  tmpTurns[at + 1] = shinBy - thighBy;
  tmpTurns[at + 2] = -shinBy;
}

/** `from` eased towards `to`, `ease` of the way a second, at most `rate` a second, `to` once close */
function easeTo(from: number, to: number, delta: number, ease: number, rate: number) {
  const step = delta * rate;
  const next = from + THREE.MathUtils.clamp((to - from) * (1 - Math.exp(-delta * ease)), -step, step);
  return Math.abs(to - next) < 1e-4 ? to : next;
}

/** An angle's difference as a turn, from `-π` to `π` */
const turnOf = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Metres a foot lifts so its sole's heel, middle and toe clear the body parts under them by `clear`, up their ramps,
 * and the toe `ahead` if given, and `fill` either side, bridging a narrow gap. Planted there, as its pose has it, after not,
 * the body is jolted
 */
function footLift(o: OverBody, anim: NpcAnimation, i: number, forward: THREE.Vector3, ahead: null | THREE.Vector3) {
  const foot = o.legs[i * 3 + 2].bone;
  const sole = o.soles[i];
  const mid = sole.getCenter(tmpMid);
  const points = tmpSoles;
  points[0].set(mid.x, sole.min.y, sole.min.z).applyMatrix4(foot.matrixWorld);
  points[1].set(mid.x, sole.min.y, mid.z).applyMatrix4(foot.matrixWorld);
  points[2].set(mid.x, sole.min.y, sole.max.z).applyMatrix4(foot.matrixWorld);
  let [most, under, corpse] = [0, false, null as null | NpcAnimation];
  // stood still, the same bodies under the same sole give the same lift: one test, rather than sampling
  const last = o.sampled[i];
  const bodies = tmpUnder[0]?.body ?? null;
  if (
    anim.moving !== true &&
    underMoves === false &&
    last.bodies === bodies &&
    last.count === tmpUnder.length &&
    last.at.distanceToSquared(points[1]) < stillWithin
  )
    return last.lift;
  /** Swinging, the toe where it will soon be: planted, it stays where it is */
  const looks = ahead !== null && Math.min(points[0].y, points[1].y, points[2].y) > corpseConfig.swingAbove;
  if (looks) points[3].copy(points[2]).add(ahead);
  for (let j = 0; j < (looks ? 4 : 3); j++)
    for (const [f, s] of around) {
      const p = points[j];
      // `f` along their facing, `s` across it
      const x = p.x + forward.x * f - forward.z * s;
      const z = p.z + forward.z * f + forward.x * s;
      for (const { body, corpse: of } of tmpUnder) {
        const at = toBody(x - body.x, z - body.z, body.ry, tmpPoint);
        if (body.box?.containsPoint(at) === false || upRamp(body.hull, at) === 0) continue; // no `box` before hmr
        for (const part of body.parts) {
          if (part.box?.containsPoint(at) === false) continue; // no `box` on a body from before hmr
          const up = upRamp(part.hull, at);
          if (up === 0) continue;
          // where the foot is, not ahead nor about
          if (j < 3 && f === 0 && s === 0) [under, corpse] = [true, of ?? corpse];
          most = Math.max(most, up * (Math.max(0, part.top - corpseConfig.sink) + corpseConfig.clear) - p.y);
        }
      }
    }
  const planted = under && Math.min(points[0].y, points[1].y, points[2].y) < plantedBelow;
  if (corpse !== null && planted && o.planted[i] === false) jolt(corpse, points[1], anim.npc.key); // an item never jolts
  o.planted[i] = planted;
  last.at.copy(points[1]);
  last.lift = most;
  last.bodies = bodies;
  last.count = tmpUnder.length;
  return most;
}

/** A foot of `by`'s landing `at` on a corpse jolts it, by the part nearest, and is heard (`corpse-stepped`) */
function jolt(corpse: NpcAnimation, at: THREE.Vector3, by: string) {
  let [part, nearest] = [null as null | string, Infinity];
  for (const name of corpseParts) {
    const bone = corpse.npc.group?.getObjectByName(name);
    const d = bone?.getWorldPosition(tmpPivot).distanceToSquared(at) ?? Infinity;
    if (d < nearest) [part, nearest] = [name, d];
  }
  flinch(corpse, part, at, down, stepFlinchConfig);
  corpse.w.events.next({ key: "corpse-stepped", npcKey: by });
}

type Written<T> = { bone: THREE.Object3D; base: T; wrote: T };

/** Metres up a sole may be, as its pose has it, and be planted */
const plantedBelow = 0.03;

const down = new THREE.Vector3(0, -1, 0);
const tmpAnkle = new THREE.Vector3();
const tmpForward = new THREE.Vector3();
const tmpHip = new THREE.Vector3();
const tmpKnee = new THREE.Vector3();
const tmpMid = new THREE.Vector3();
const tmpPivot = new THREE.Vector3();
const tmpPoint = new THREE.Vector2();
const tmpQuat = new THREE.Quaternion();

const tmpScale = new THREE.Vector3();
const tmpSeg = new THREE.Vector3();
/** Each leg bone's turn forward about `x`, as `legTurns` solves: their front is `-z` */
const tmpTurns = [0, 0, 0, 0, 0, 0];
/** A foot's last sample, none at first */
function newSampled() {
  return {
    at: new THREE.Vector3(Number.NaN),
    lift: 0,
    bodies: null as null | undefined | import("../service/corpse-body").CorpseBody,
    count: 0,
  };
}

/** Squared metres a still sole may move and keep its last sample */
const stillWithin = 0.01 ** 2;

/** The corpses under them this tick */
/** The bodies under them this tick: a corpse's, with who lies there, or an item's — see `fillUnder` */
const tmpUnder: { body: CorpseBody; corpse: null | NpcAnimation }[] = [];
/** Whether a body under them this tick moves, a crawler's, so a still foot's last sample may not be reused */
let underMoves = false;

/** Fills `tmpUnder` with the bodies they are over: corpses, then items */
function fillUnder(o: OverBody, anim: NpcAnimation) {
  tmpUnder.length = 0;
  underMoves = false;
  for (const key of o.on) {
    const corpse = anim.w.npc.npc[key]?.anim;
    const body = corpse === undefined ? undefined : lyingOf(corpse);
    if (corpse === undefined || body?.parts === undefined) continue; // no `parts` on a body from before hmr
    // a crawler is never jolted, and may crawl on under a still foot
    const crawler = body === corpse.crawl.body;
    if (crawler) underMoves ||= corpse.moving;
    tmpUnder.push({ body, corpse: crawler ? null : corpse });
  }
  for (const key of o.items) {
    const body = anim.w.decor.itemBodies?.get(key);
    if (body !== undefined) tmpUnder.push({ body, corpse: null });
  }
}
/** A sole's heel, middle and toe, then the toe ahead */
const tmpSoles = Array.from({ length: 4 }, () => new THREE.Vector3());
const tmpAhead = new THREE.Vector3();
/**
 * Where about a sole point the body is sampled, along their facing and across it — see `corpseConfig.fill`.
 * Across alone: along it, the sole's own points and the toe ahead already sample it
 */
const around = [
  [0, 0],
  [0, corpseConfig.fill],
  [0, -corpseConfig.fill],
];
const xAxis = new THREE.Vector3(1, 0, 0);

/**
 * Marks the doorways `body` lies across, so none shuts on them and their sensors open those shut: their room's doors,
 * and those doors' partners. Without a body, unmarks them — see `toggleDoor`
 */
export function markDoorways(anim: NpcAnimation, body: null | BodyHull) {
  const { npc, w } = anim;
  const { doorToNpcs, npcToDoors } = w.e;
  const was = [...(npcToDoors[npc.key]?.lying ?? [])];
  for (const gdKey of was) doorToNpcs[gdKey]?.lying.delete(npc.key);
  npcToDoors[npc.key]?.lying.clear();
  for (const gdKey of body === null ? [] : doorwaysUnder(w, npc.key, body)) {
    (doorToNpcs[gdKey] ??= { inside: new Set(), nearby: new Set(), lying: new Set() }).lying.add(npc.key);
    (npcToDoors[npc.key] ??= { inside: null, nearby: new Set(), lying: new Set() }).lying.add(gdKey);
    // its sensor has them already, else it opens as they reach it — see `onEnterCollider`
    if (npcToDoors[npc.key]?.nearby.has(gdKey)) w.e.toggleDoor(gdKey, { open: true, npcKey: npc.key });
  }
  // a door they no longer hold open may shut, its close refused meanwhile
  for (const gdKey of was) if (npcToDoors[npc.key]?.lying.has(gdKey) !== true) w.e.tryCloseDoor(gdKey);
}

/** The doors of `npcKey`'s room whose doorway `body` lies across, and their partners */
function doorwaysUnder(w: NpcAnimation["w"], npcKey: string, body: BodyHull) {
  const room = w.npc.npcToRoom.get(npcKey);
  if (room === undefined) return [];
  return w.gms[room.gmId].doors.flatMap(({ roomIds }, doorId) => {
    const door = w.door.byKey[`g${room.gmId}d${doorId}`];
    if (door === undefined || roomIds.includes(room.roomId) === false) return [];
    return crossesDoorway(body, door) ? [door.gdKey, ...door.partners] : [];
  });
}

/** Whether `body` lies across `door`'s doorway, `half` either side of its line */
export function crossesDoorway(body: BodyHull, { src, dst }: Geomorph.DoorState, half = doorwayHalf) {
  const length = Math.hypot(dst.x - src.x, dst.y - src.y);
  const way = { x: (dst.x - src.x) / length, y: (dst.y - src.y) / length };
  return bodyCrosses(body, src, way, length, half);
}

/** Metres either side of a door's line a body must keep clear of for it to shut */
const doorwayHalf = 0.1;

/** A body's hull where it lies — see `CorpseBody` */
export type BodyHull = Pick<CorpseBody, "x" | "z" | "ry"> & { hull: Geom.VectJson[] };
