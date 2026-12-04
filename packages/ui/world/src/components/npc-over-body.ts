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
  legs: [] as (Written<THREE.Quaternion> & { turn: number })[],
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

/** Removes a corpse's sensor. That fires no exits, so whoever was on it is let off here */
export function removeCorpseCollider(anim: NpcAnimation) {
  if (anim.fall?.body == null) return;
  anim.fall.body = null;
  const colliders = [{ type: "rect" as const, colliderKey: corpseColliderKey(anim.npc.key) }];
  anim.w.physics.worker.postMessage({ type: "remove-physics-colliders", colliders } satisfies WW.MsgToWorker);
  for (const other of Object.values(anim.w.npc.npc)) other.anim.overBody?.on.delete(anim.npc.key);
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
  const lifts = on ? [0, 1].map((side) => footLift(o, anim, side)) : [0, 0];
  const goal = (anim.hurry === true && anim.moving === true ? Math.max : Math.min)(lifts[0], lifts[1]);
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
  const turns = [0, 1].map((side) => kneeTurn(o, side, Math.max(0, lifts[side] - rise)));
  o.legs.forEach((leg, i) => {
    leg.base.copy(leg.bone.quaternion);
    const turn = tmpQuat.setFromAxisAngle(xAxis, leg.turn * turns[i < 3 ? 0 : 1]);
    leg.wrote.copy(leg.bone.quaternion.premultiply(turn));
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

/** Finds their legs, soles and root once per group. `false` if any is missing */
function findBones(o: OverBody, anim: NpcAnimation, group: THREE.Object3D) {
  if (o.of === group) return o.root !== null;
  Object.assign(o, { of: group, legs: [], soles: [], root: null });
  for (const side of ["left", "right"])
    for (const [part, turn] of legTurns) {
      const bone = group.getObjectByName(side + part);
      if (bone === undefined) return false;
      o.legs.push({ bone, turn, base: new THREE.Quaternion(), wrote: new THREE.Quaternion(Number.NaN) });
    }
  for (const side of ["left", "right"]) {
    const sole = bodyPart(anim.npc, `${side}foot`)?.box;
    if (sole === undefined) return false;
    o.soles.push(sole);
  }
  const root = group.getObjectByName("hips")?.parent;
  if (root == null) return false;
  o.root = { bone: root, base: new THREE.Vector3(), wrote: new THREE.Vector3(Number.NaN) };
  return true;
}

/**
 * The thigh's turn forward lifting a `side`'s ankle `h` metres, the shin turning back twice as far.
 * Solved from the leg as posed, since a bent knee lifts faster. Its matrices are current, from `footLift`.
 */
function kneeTurn(o: OverBody, side: number, h: number) {
  if (h === 0) return 0;
  const [thigh, shin, foot] = [0, 1, 2].map((j) => o.legs[side * 3 + j].bone);
  const hip = tmpHip.setFromMatrixPosition(thigh.matrixWorld);
  const knee = tmpKnee.setFromMatrixPosition(shin.matrixWorld);
  const ankle = tmpAnkle.setFromMatrixPosition(foot.matrixWorld);
  /** The way their hips face, unlike the group, which is not turned with them */
  const forward = tmpForward
    .setFromMatrixColumn((thigh.parent ?? thigh).matrixWorld, 2)
    .setY(0)
    .normalize()
    .negate();
  // each segment side on, forward and down: the thigh's angle grows by `a`, the shin's shrinks by `a`
  const [f1, d1] = [tmpSeg.subVectors(knee, hip).dot(forward), hip.y - knee.y];
  const [f2, d2] = [tmpSeg.subVectors(ankle, knee).dot(forward), knee.y - ankle.y];
  /** The ankle's drop below the hip is `A cos a - B sin a` */
  const [A, B] = [d1 + d2, f1 - f2];
  const a = Math.acos(THREE.MathUtils.clamp((A - h) / Math.hypot(A, B), -1, 1)) - Math.atan2(B, A);
  return Math.max(0, a);
}

/**
 * Metres `foot` lifts so its sole's heel, middle and toe clear the body parts under them by `clear`, up their ramps.
 * Planted there, as its pose has it, after not, the body is jolted
 */
function footLift(o: OverBody, anim: NpcAnimation, i: number) {
  const foot = o.legs[i * 3 + 2].bone;
  foot.updateWorldMatrix(true, false); // its chain alone, from their root
  const sole = o.soles[i];
  const mid = sole.getCenter(tmpMid);
  const points = [sole.min.z, mid.z, sole.max.z].map((z, j) =>
    tmpSoles[j].set(mid.x, sole.min.y, z).applyMatrix4(foot.matrixWorld),
  );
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

/** Each leg bone's turn about `x`, in `a`. Their front is `-z`, so forward is positive */
const legTurns = [
  ["thigh", 1],
  ["shin", -2],
  ["foot", 1],
] as const;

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
/** A sole's heel, middle and toe */
const tmpSoles = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
const xAxis = new THREE.Vector3(1, 0, 0);
