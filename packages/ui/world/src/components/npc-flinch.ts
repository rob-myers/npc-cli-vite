import * as THREE from "three/webgpu";
import { deathConfig, type FlinchTune, flinchConfig, shudderFlinchConfig, shudderSecs } from "../const.npc";
import type { NpcAnimation } from "./npc-animation";

/** Springs jolted by shots, one per bone. A hit's hold leans them `level` of its `tune.hold` whilst they are hurt */
export type Flinch = { bones: FlinchBone[]; tune: FlinchTune; level: number };

/** A shot landing `at` along `dir` kicks `part`, and the bones it hangs from, away from it. A spring still moving is kicked on */
export function flinch(
  anim: NpcAnimation,
  part: null | string,
  at: THREE.Vector3,
  dir: THREE.Vector3,
  tune = flinchConfig,
) {
  const group = anim.npc.group;
  if (group === null) return;
  undoFlinch(anim); // the pose itself, to measure from
  const f: Flinch = anim.flinchAt ?? { bones: [], tune, level: 0 };
  f.tune = tune;
  const { rad, falloff } = tune;
  const kick = springOf(tune).kick;
  let bone = group.getObjectByName(part !== null && flinchBones.has(part) ? part : "stomach") ?? null;
  for (let weight = 1; bone !== null && flinchBones.has(bone.name); bone = bone.parent, weight *= falloff) {
    // an arm turns `arms` as far, and what it hangs from falls off from that
    if (armBones.has(bone.name)) weight = Math.min(weight, tune.arms ?? 1);
    if (weight === 0) break;
    bone.updateWorldMatrix(true, false);
    const axis = tmpAxis.crossVectors(tmpLever.subVectors(at, bone.getWorldPosition(tmpPivot)), dir);
    if (axis.lengthSq() < 1e-8) continue;
    const parent = bone.parent?.getWorldQuaternion(tmpParentQuat).invert() ?? tmpParentQuat.identity();
    axis
      .normalize()
      .applyQuaternion(parent)
      .multiplyScalar(rad * weight);
    const b = f.bones.find((b) => b.bone === bone) ?? newFlinchBone(f, bone);
    b.spin.addScaledVector(axis, kick);
    b.lean.copy(axis);
  }
  anim.flinchAt = f.bones.length === 0 ? null : f;
  anim.w.r3f?.invalidate();
}

/** They shudder, kicked at random about the head and chest every `shudderSecs` of game time, until the returned stop is called */
export function shudder(anim: NpcAnimation) {
  const { npc, w } = anim;
  let on = true;
  void (async () => {
    while (on && w.n[npc.key] === npc && anim.dead !== true) {
      const part = shudderParts[Math.floor(w.gameTime.random() * shudderParts.length)];
      const bone = npc.group?.getObjectByName(part);
      if (bone !== undefined) {
        const angle = w.gameTime.random() * 2 * Math.PI;
        bone.getWorldPosition(tmpShudderAt).y += 0.1;
        flinch(anim, part, tmpShudderAt, tmpShudderDir.set(Math.cos(angle), 0, Math.sin(angle)), shudderFlinchConfig);
      }
      await w.e.wait(shudderSecs);
    }
  })();
  return () => void (on = false);
}

/** Each bone's spring, towards its hold whilst hurt, else rest. Once all are still and the hold gone, it ends */
export function tickFlinch(anim: NpcAnimation, delta: number) {
  const f = anim.flinchAt;
  if (f == null) return;
  const { tune } = f;
  const { hold = 0 } = tune;
  // held whilst hurt, and dead in a seat until they slump: the hit that killed them stays in them a moment
  const slumped =
    anim.posture !== "sit" || (anim.slump?.since ?? Number.POSITIVE_INFINITY) >= deathConfig.slump.holdSecs;
  const holding = hold > 0 && anim.hurt !== null && (anim.dead !== true || slumped === false);
  f.level = THREE.MathUtils.clamp(f.level + (holding ? delta : -delta) / tune.secs, 0, 1);
  // exact for an underdamped spring: each turn's offset from the hold, and its spin, mix by these
  const { w0, wd, zw } = springOf(tune);
  const [e, c, s] = [Math.exp(-zw * delta), Math.cos(wd * delta), Math.sin(wd * delta)];
  const [yy, yv, vy, vv] = [e * (c + (zw * s) / wd), (e * s) / wd, (-e * w0 * w0 * s) / wd, e * (c - (zw * s) / wd)];
  let still = f.level === 0;
  for (const b of f.bones) {
    const goal = tmpGoal.copy(b.lean).multiplyScalar(hold * f.level);
    const off = tmpOff.subVectors(b.turn, goal);
    const spin = tmpSpin.copy(b.spin);
    b.turn.copy(goal).addScaledVector(off, yy).addScaledVector(spin, yv);
    b.spin.copy(off).multiplyScalar(vy).addScaledVector(spin, vv);
    still &&= b.turn.lengthSq() < 1e-8 && b.spin.lengthSq() < 1e-6;
  }
  // nothing written this tick, after `undoFlinch` put the pose back
  if (still) return void (anim.flinchAt = null);
  for (const b of f.bones) {
    const angle = b.turn.length();
    b.before.copy(b.bone.quaternion);
    if (angle < 1e-6) b.written.set(Number.NaN, 0, 0, 0);
    else
      b.written.copy(
        b.bone.quaternion.premultiply(tmpQuat.setFromAxisAngle(tmpAxis.copy(b.turn).divideScalar(angle), angle)),
      );
  }
  anim.w.r3f?.invalidate();
}

/** Puts back what the flinch last wrote, unless something has written over it since */
export function undoFlinch(anim: NpcAnimation) {
  const bones = anim.flinchAt?.bones;
  if (bones === undefined) return; // nearly always
  for (const { bone, before, written } of bones) if (bone.quaternion.equals(written)) bone.quaternion.copy(before);
}

/**
 * A bone a flinch turns: by `turn`, an axis scaled by radians in its parent's frame, at `spin` radians a second.
 * `lean` is its last kick's turn, which a hold leans towards. `before` and `written` as the bone was and was left
 */
type FlinchBone = {
  bone: THREE.Object3D;
  turn: THREE.Vector3;
  spin: THREE.Vector3;
  lean: THREE.Vector3;
  before: THREE.Quaternion;
  written: THREE.Quaternion;
};

function newFlinchBone(f: Flinch, bone: THREE.Object3D) {
  const b: FlinchBone = {
    bone,
    turn: new THREE.Vector3(),
    spin: new THREE.Vector3(),
    lean: new THREE.Vector3(),
    before: new THREE.Quaternion(),
    written: new THREE.Quaternion(Number.NaN),
  };
  f.bones.push(b);
  return b;
}

/**
 * A tune's spring: natural and damped frequencies, decay rate, and the spin per radian that peaks at `peakSecs`.
 * Its first peak is at `acos(damping) / wd`, so `w0` is chosen to put it at `peakSecs`
 */
function springOf({ damping, peakSecs }: FlinchTune) {
  const z = THREE.MathUtils.clamp(damping, 0.05, 0.95);
  const root = Math.sqrt(1 - z * z);
  const w0 = Math.acos(z) / (peakSecs * root);
  const [wd, zw] = [w0 * root, z * w0];
  return { w0, wd, zw, kick: wd / (Math.exp(-zw * peakSecs) * root) };
}

const armBones = new Set(["leftarm", "leftforearm", "rightarm", "rightforearm"]);

/** Bones a flinch turns: the hips and legs stay, so the feet do */
const flinchBones = new Set(["head", "chest", "stomach", "leftarm", "leftforearm", "rightarm", "rightforearm"]);

/** Bones a shudder kicks */
const shudderParts = ["head", "chest", "stomach"];

const tmpAxis = new THREE.Vector3();
const tmpGoal = new THREE.Vector3();
const tmpLever = new THREE.Vector3();
const tmpOff = new THREE.Vector3();
const tmpParentQuat = new THREE.Quaternion();
const tmpPivot = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpSpin = new THREE.Vector3();
const tmpShudderAt = new THREE.Vector3();
const tmpShudderDir = new THREE.Vector3();
