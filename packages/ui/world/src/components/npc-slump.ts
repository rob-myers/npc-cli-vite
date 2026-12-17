import * as THREE from "three/webgpu";
import { deathConfig } from "../const.npc";
import type { NpcAnimation } from "./npc-animation";
import { moveBone, newMovedBone, type TurnedBone, turnBone, unmoveBone } from "./npc-wounded";

/**
 * Dead in a seat, once the killing jolt has been held they slump, eased in by `level`: forwards, else back if pushed back.
 * `right` is how far to their right they lean, `since` the seconds since the jolt
 */
export const newSlump = () => ({
  level: 0,
  right: 0,
  since: Number.POSITIVE_INFINITY,
  /** Slumped back into the seat, pushed back, else forwards */
  back: false,
  /** Slumped back, metres to the wall behind the seat, once cast: `null` for none near */
  wall: null as null | number,
  /** Slumped back, metres of seat behind them, once cast */
  seat: 0,
  bones: [] as TurnedBone[],
  hips: newMovedBone(),
  /** Their whole body, slid back against that wall, and how far it is, eased: at once as the shot lands */
  root: newMovedBone(),
  kick: 0,
  /** Each death's own scale on the back, the head, the lean, the legs, and how unevenly the knees part — see `slump.vary` */
  varied: [1, 1, 1, 1, 1],
});

export type Slump = ReturnType<typeof newSlump>;

/** Killed by a shot along `dir`: they will lean the way it pushed them, square on to one side at random */
export function pushSlump(anim: NpcAnimation, dir: THREE.Vector3) {
  const s = (anim.slump ??= newSlump());
  const ry = anim.npc.rotation.y;
  const random = (anim.w.gameTime.random() * 2 - 1) * deathConfig.slump.sideRandom;
  const right = THREE.MathUtils.clamp(dir.x * Math.cos(ry) - dir.z * Math.sin(ry) + random, -1, 1);
  s.right = Math.sign(right || random || 1) * Math.max(deathConfig.slump.sideMin, Math.abs(right));
  s.back = -dir.x * Math.sin(ry) - dir.z * Math.cos(ry) < deathConfig.slump.backCos * dir.length();
  s.since = 0;
  s.wall = null;
  s.seat = 0;
  s.varied = s.varied.map(() => 1 + deathConfig.slump.vary * (anim.w.gameTime.random() * 2 - 1));
  if (s.back === false) return;
  // the wall or window behind them, found as the jolt is held, before they slump
  const { x, y } = anim.npc.point;
  const to = { x: x + Math.sin(ry) * 1.5, y: y + Math.cos(ry) * 1.5 };
  void anim.w.e
    .raycast({ x, y }, to, { offMap: true })
    .then((cast) => {
      if (s.since >= deathConfig.slump.holdSecs) return;
      s.wall = cast.window ?? (cast.hit && Math.hypot(cast.hit.x - x, cast.hit.y - y));
      s.seat = cast.obstacles.find((o) => o.dist === 0)?.leave ?? 0; // the seat they sit on
    })
    .catch(() => {});
}

/** Slumps them, after the mixer: forwards, or back against what is behind, leaning to one side. Eases out once revived or out of it */
export function tickSlump(anim: NpcAnimation, delta: number) {
  let s = (anim.slump ??= newSlump());
  if (s.varied === undefined) s = anim.slump = { ...newSlump(), ...s }; // made before a hot reload
  const { holdSecs, easeSecs } = deathConfig.slump;
  /** Slouched back, a little to one side alone: beside someone, e.g. on a sofa, they would meet */
  const { pelvis, stomach, chest, head, hips, side, headSide } =
    s.back === true ? deathConfig.slump.back : deathConfig.slump;
  const dead = anim.dead === true && anim.posture === "sit";
  if (dead) s.since += delta;
  // the jolt held first, by the flinch — see `npc-flinch`
  const on = dead && s.since >= holdSecs;
  s.level = THREE.MathUtils.clamp(s.level + (on ? delta : -delta) / easeSecs, 0, 1);
  const kicked = dead && s.back === true;
  s.kick = THREE.MathUtils.clamp(s.kick + delta / (kicked ? deathConfig.slump.kick.secs : -easeSecs), 0, 1);
  const group = anim.npc.group;
  if ((s.level === 0 && s.kick === 0) || group === null) return;
  const level = s.level * s.level * (3 - 2 * s.level);
  const [back, hung, leant, legs, uneven] = s.varied;
  const ry = anim.npc.rotation.y;
  const [right, ahead] = [tmpRight.set(Math.cos(ry), 0, -Math.sin(ry)), tmpAhead.set(-Math.sin(ry), 0, -Math.cos(ry))];
  // back into the seat, so the fold takes up less room ahead
  const hipBone = group.getObjectByName("hips");
  if (hipBone !== undefined) moveBone(s.hips, hipBone, tmpBy.copy(ahead).multiplyScalar(-level * hips));
  /** Slouched back, the pelvis tips back and the back rounds over it: as far as the wall behind lets them */
  const [share, push] = s.back === true ? againstWall(s.wall, s.seat ?? 0) : [1, 0];
  if (pelvis !== 0) turnBone(s.bones, group.getObjectByName("hips"), right, level * share * back * pelvis);
  if (push > 0) {
    // slammed back against the wall at once, their legs coming up off the seat's front
    const kick = s.kick * (2 - s.kick);
    const { thighs, shins, settle, splay } = deathConfig.slump.kick;
    const root = group.getObjectByName("skeleton-root");
    if (root !== undefined) moveBone(s.root, root, tmpBy.copy(ahead).multiplyScalar(-kick * push));
    /** Lifted by the slam, the legs then go limp as they slump: lower, the knees apart */
    const up = ((kick * push) / deathConfig.slump.wall.pushMax) * (1 - level * (1 - settle)) * legs;
    const apart = level * splay;
    turnBone(s.bones, group.getObjectByName("leftthigh"), right, up * thighs, ahead, -apart * uneven);
    turnBone(s.bones, group.getObjectByName("rightthigh"), right, up * thighs, ahead, apart * (2 - uneven));
    for (const name of ["leftshin", "rightshin"]) turnBone(s.bones, group.getObjectByName(name), right, up * shins);
  }
  turnBone(s.bones, group.getObjectByName("stomach"), right, level * share * back * stomach);
  /** Leaning to one side: the chest so far, the head further */
  const lean = level * leant * s.right;
  turnBone(s.bones, group.getObjectByName("chest"), right, level * chest, ahead, lean * side);
  turnBone(s.bones, group.getObjectByName("head"), right, level * hung * head, ahead, lean * headSide);
  anim.w.r3f?.invalidate();
}

/** Puts back what it last wrote, unless something has written over it since */
export function undoSlump(anim: NpcAnimation) {
  const s = anim.slump;
  if (s === undefined || (s.level === 0 && (s.kick ?? 0) === 0)) return; // the kick writes during the hold too
  for (const { bone, before, written } of s.bones) if (bone.quaternion.equals(written)) bone.quaternion.copy(before);
  if (s.hips !== undefined) unmoveBone(s.hips);
  if (s.root?.last != null) unmoveBone(s.root);
}

/**
 * Slouched back against a wall `wall` metres behind the seat: the share of the recline, and the metres they slide back
 * towards it, never off the `seat` metres behind them. Nearer, they recline less instead. No wall near, as they are
 */
function againstWall(wall: null | number, seat: number): [number, number] {
  if (wall === null) return [1, 0];
  const { lean, depth, pushMax, onSeat } = deathConfig.slump.wall;
  if (wall - depth >= lean) return [1, Math.max(0, Math.min(pushMax, wall - depth - lean, seat - onSeat))];
  return [THREE.MathUtils.clamp((wall - depth) / lean, 0, 1), 0];
}

const tmpAhead = new THREE.Vector3();
const tmpBy = new THREE.Vector3();
const tmpRight = new THREE.Vector3();
