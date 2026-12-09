import * as THREE from "three/webgpu";
import { corpseConfig, stepFlinchConfig } from "../const.npc";
import { corpseParts, toBody, upRamp } from "../service/corpse-body";
import { bodyPart } from "../service/phaser-beam";
import { corpseColliderKey } from "../service/physics-bijection";
import type { NpcAnimation } from "./npc-animation";
import { flinch } from "./npc-flinch";

/**
 * Over a corpse, each foot lifts whilst over their body, whilst `on` holds its npcKey.
 * See "Walking over a corpse" in `docs/deaths.md`.
 */
export const newOverBody = () => ({
  on: new Set<string>(),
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
  const on = o.on.size > 0 && anim.dead !== true && anim.posture === "stand";
  if (on === false && o.rise === 0) return;
  const { group } = anim.npc;
  if (group === null || findBones(o, anim, group) === false) return;
  o.root?.bone.updateWorldMatrix(true, false);
  for (const bone of o.chain) bone.updateWorldMatrix(false, false);
  const lifts = on ? [footLift(o, anim, 0), footLift(o, anim, 1)] : [0, 0];
  /** Fully crouched, they rise to the higher foot as running, since a squat's knee bends no further */
  const squat = anim.crouchLevel === 2;
  const goal = (squat || (anim.hurry === true && anim.moving === true) ? Math.max : Math.min)(lifts[0], lifts[1]);
  const [prev, step] = [o.rise, delta * corpseConfig.speed];
  const rise = (o.rise = THREE.MathUtils.clamp(goal, prev - step, prev + step));
  if (rise !== prev) anim.npc.syncLabelLift();
  if (rise === 0 && lifts[0] === 0 && lifts[1] === 0) return;
  if (rise > 0 && o.root !== null) {
    const { bone, base, wrote } = o.root;
    const scale = bone.parent === null ? 1 : tmpScale.setFromMatrixScale(bone.parent.matrixWorld).y;
    base.copy(bone.position);
    bone.position.y += rise / scale;
    wrote.copy(bone.position);
  }
  /** The way the thighs' parent faces, unlike the group, which is not turned with them */
  const pelvis = o.legs[0].bone.parent ?? group;
  const forward = tmpForward.setFromMatrixColumn(pelvis.matrixWorld, 2).setY(0).normalize().negate();
  // squatting, the lower foot reaches down
  for (const side of [0, 1]) legTurns(o, side, squat ? lifts[side] - rise : Math.max(0, lifts[side] - rise), forward);
  o.legs.forEach((leg, i) => {
    leg.base.copy(leg.bone.quaternion);
    leg.wrote.copy(leg.bone.quaternion.premultiply(tmpQuat.setFromAxisAngle(xAxis, tmpTurns[i])));
  });
  o.written = true;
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
  /** `1` if the knee is ahead of the line from hip to ankle, as posed. Nearly straight, ahead, as knees bend */
  const bend = f1 * d2 - d1 * f2 >= -kneeStraight * l1 * l2 ? 1 : -1;
  const atHip = Math.acos(THREE.MathUtils.clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1));
  const thighTo = Math.atan2(tf, td) + bend * atHip;
  const shinTo = Math.atan2(tf - l1 * Math.sin(thighTo), td - l1 * Math.cos(thighTo));
  const [thighBy, shinBy] = [turnOf(thighTo - Math.atan2(f1, d1)), turnOf(shinTo - Math.atan2(f2, d2))];
  tmpTurns[at] = thighBy;
  tmpTurns[at + 1] = shinBy - thighBy;
  tmpTurns[at + 2] = -shinBy;
}

/** An angle's difference as a turn, from `-π` to `π` */
const turnOf = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));

/**
 * Metres a foot lifts so its sole's heel, middle and toe clear the body parts under them by `clear`, up their ramps.
 * Planted there, as its pose has it, after not, the body is jolted
 */
function footLift(o: OverBody, anim: NpcAnimation, i: number) {
  const foot = o.legs[i * 3 + 2].bone;
  const sole = o.soles[i];
  const mid = sole.getCenter(tmpMid);
  const points = tmpSoles;
  points[0].set(mid.x, sole.min.y, sole.min.z).applyMatrix4(foot.matrixWorld);
  points[1].set(mid.x, sole.min.y, mid.z).applyMatrix4(foot.matrixWorld);
  points[2].set(mid.x, sole.min.y, sole.max.z).applyMatrix4(foot.matrixWorld);
  let [most, under] = [0, null as null | NpcAnimation];
  for (const p of points)
    for (const key of o.on) {
      const other = anim.w.npc.npc[key]?.anim;
      const body = other?.fall?.body;
      if (other === undefined || body?.parts === undefined) continue; // no `parts` on a body from before hmr
      const at = toBody(p.x - body.x, p.z - body.z, body.ry, tmpPoint);
      if (upRamp(body.hull, at) === 0) continue;
      for (const part of body.parts) {
        const up = upRamp(part.hull, at);
        if (up === 0) continue;
        under = other;
        most = Math.max(most, up * (part.top + corpseConfig.clear) - p.y);
      }
    }
  const planted = under !== null && Math.min(points[0].y, points[1].y, points[2].y) < plantedBelow;
  if (under !== null && planted && o.planted[i] === false) jolt(under, points[1], anim.npc.key);
  o.planted[i] = planted;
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
/** Sine of the backward bend a posed knee needs to be solved bent back: less, it counts as straight */
const kneeStraight = Math.sin((10 * Math.PI) / 180);

const tmpScale = new THREE.Vector3();
const tmpSeg = new THREE.Vector3();
/** Each leg bone's turn forward about `x`, as `legTurns` solves: their front is `-z` */
const tmpTurns = [0, 0, 0, 0, 0, 0];
/** A sole's heel, middle and toe */
const tmpSoles = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const xAxis = new THREE.Vector3(1, 0, 0);
