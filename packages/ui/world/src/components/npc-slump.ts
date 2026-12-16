import * as THREE from "three/webgpu";
import { deathConfig } from "../const.npc";
import type { NpcAnimation } from "./npc-animation";
import { moveBone, newMovedBone, type TurnedBone, turnBone, unmoveBone } from "./npc-wounded";

/**
 * Dead in a seat, once the killing jolt has been held they slump forwards, eased in by `level`.
 * `right` is how far to their right they lean, `since` the seconds since the jolt
 */
export const newSlump = () => ({
  level: 0,
  right: 0,
  since: Number.POSITIVE_INFINITY,
  bones: [] as TurnedBone[],
  hips: newMovedBone(),
});

export type Slump = ReturnType<typeof newSlump>;

/** Killed by a shot along `dir`: they will lean the way it pushed them, square on to one side at random */
export function pushSlump(anim: NpcAnimation, dir: THREE.Vector3) {
  const s = (anim.slump ??= newSlump());
  const ry = anim.npc.rotation.y;
  const random = (anim.w.gameTime.random() * 2 - 1) * deathConfig.slump.sideRandom;
  s.right = THREE.MathUtils.clamp(dir.x * Math.cos(ry) - dir.z * Math.sin(ry) + random, -1, 1);
  s.since = 0;
}

/** Slumps them forwards, after the mixer, their hips back into the seat, leaning to one side. Eases out once revived or out of it */
export function tickSlump(anim: NpcAnimation, delta: number) {
  let s = (anim.slump ??= newSlump());
  if (s.since === undefined) s = anim.slump = { ...newSlump(), ...s }; // made before a hot reload
  const { holdSecs, easeSecs, stomach, chest, head, hips, side, headSide } = deathConfig.slump;
  const dead = anim.dead === true && anim.posture === "sit";
  if (dead) s.since += delta;
  // the jolt held first, by the flinch — see `npc-flinch`
  const on = dead && s.since >= holdSecs;
  s.level = THREE.MathUtils.clamp(s.level + (on ? delta : -delta) / easeSecs, 0, 1);
  const group = anim.npc.group;
  if (s.level === 0 || group === null) return;
  const level = s.level * s.level * (3 - 2 * s.level);
  const ry = anim.npc.rotation.y;
  const [right, ahead] = [tmpRight.set(Math.cos(ry), 0, -Math.sin(ry)), tmpAhead.set(-Math.sin(ry), 0, -Math.cos(ry))];
  // back into the seat, so the fold takes up less room ahead
  const hipBone = group.getObjectByName("hips");
  if (hipBone !== undefined) moveBone(s.hips, hipBone, tmpBy.copy(ahead).multiplyScalar(-level * hips));
  turnBone(s.bones, group.getObjectByName("stomach"), right, level * stomach);
  turnBone(s.bones, group.getObjectByName("chest"), right, level * chest, ahead, level * side * s.right);
  turnBone(s.bones, group.getObjectByName("head"), right, level * head, ahead, level * headSide * s.right);
  anim.w.r3f?.invalidate();
}

/** Puts back what it last wrote, unless something has written over it since */
export function undoSlump(anim: NpcAnimation) {
  const s = anim.slump;
  if (s === undefined || s.level === 0) return;
  for (const { bone, before, written } of s.bones) if (bone.quaternion.equals(written)) bone.quaternion.copy(before);
  if (s.hips !== undefined) unmoveBone(s.hips);
}

const tmpAhead = new THREE.Vector3();
const tmpBy = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
