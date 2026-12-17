import * as THREE from "three/webgpu";
import { woundConfig } from "../const.npc";
import { bodyPart } from "../service/gun-beam";
import type { NpcAnimation, Side } from "./npc-animation";

/** Whilst wounded, the head hangs and the chest heaves: eased in by `level`, breathing at `phase` */
export const newWoundPose = () => ({
  level: 0,
  /** Radians round the breath's cycle */
  phase: 0,
  /** Seconds since the wound: they pant, then settle */
  since: 0,
  bones: [] as TurnedBone[],
  /** How far the wound's side bears their weight as they walk — see `limpOf` */
  limp: 0,
  /** How much of the sideways curl there is room for, eased — see `besideOf` */
  room: 1,
  /** The wound's side's arm, lowered at the shoulder this tick */
  shoulder: newMovedBone(),
  /** A wounded arm, held across their belly — see `cradle` */
  cradle: newCradle(),
  /** Whether this tick only `reapply`s the last */
  odd: false,
});

export type WoundPose = ReturnType<typeof newWoundPose>;

/** A wounded arm's two bones as the mixer left them, and as it left them, put back by `putBackArm` */
function newCradle() {
  const q = () => [new THREE.Quaternion(), new THREE.Quaternion()];
  return { side: null as null | Side, written: false, bones: [] as THREE.Object3D[], base: q(), wrote: q() };
}

type Cradle = ReturnType<typeof newCradle>;

/** Hangs the head and heaves the chest, after the mixer and the head's look. Eases out once healed, dead or down */
export function tickWounded(anim: NpcAnimation, delta: number) {
  let p = (anim.woundPose ??= newWoundPose());
  if (p.cradle === undefined) p = anim.woundPose = { ...newWoundPose(), ...p }; // made before a hot reload
  const on = anim.wounded && anim.dead !== true && anim.fall == null;
  if (on) recrouch(anim);
  p.level = THREE.MathUtils.clamp(p.level + (on ? delta : -delta) / woundConfig.easeSecs, 0, 1);
  if (p.level === 0 || anim.npc.group === null) return;
  breathe(p, delta);
  // worked out every other tick, the last turns kept in between: a breath is slow enough not to show it
  if ((p.odd = p.odd !== true)) return reapply(p);
  poseWounded(anim, p, anim.npc.group, delta);
  anim.w.r3f?.invalidate();
}

/** Round the breath's cycle, panting just after the wound, settling over `settleSecs` */
function breathe(p: WoundPose, delta: number) {
  const { breathHz, pantHz, settleSecs } = woundConfig;
  p.since += delta;
  const hz = breathHz + (pantHz - breathHz) * Math.exp(-p.since / settleSecs);
  p.phase = (p.phase + 2 * Math.PI * hz * delta) % (2 * Math.PI);
}

/** The head hung, the torso hunched and curled towards the wound as they breathe, the shoulder on its side slumped */
function poseWounded(anim: NpcAnimation, p: WoundPose, group: THREE.Object3D, delta: number) {
  const { droop, hunch, heave, bob, fold, shoulderDrop, stomachShare: share } = woundConfig;
  /** `1` breathing in, `0` out */
  const breath = 0.5 - 0.5 * Math.cos(p.phase);
  const level = p.level * p.level * (3 - 2 * p.level);
  const ry = anim.npc.rotation.y;
  const [right, ahead] = [tmpRight.set(Math.cos(ry), 0, -Math.sin(ry)), tmpAhead.set(-Math.sin(ry), 0, -Math.cos(ry))];
  /** `-1` the wound on their left, `1` their right, `0` their middle */
  const side = sideOf(anim, right);
  p.limp = anim.moving ? limpOf(anim, side) : 0;
  // forwards is positive: the chest straightens as they breathe in, the head bobbing
  const chest = level * (hunch + fold * Math.abs(side) - heave * breath);
  const roll = rollOf(anim, p, right, side, level, delta);
  // the stomach first, its share, then the chest the rest over it: the torso curves, rather than bending at one seam
  turnBone(p.bones, group.getObjectByName("stomach"), right, chest * share, ahead, roll * share);
  turnBone(p.bones, group.getObjectByName("chest"), right, chest * (1 - share), ahead, roll * (1 - share));
  turnBone(p.bones, group.getObjectByName("head"), right, level * (droop - bob * breath));
  const arm = side === 0 ? undefined : group.getObjectByName(side > 0 ? "rightarm" : "leftarm");
  if (arm !== undefined) moveBone(p.shoulder, arm, tmpBy.set(0, -level * shoulderDrop * Math.abs(side), 0));
  else p.shoulder.last = null;
  cradle(anim, p.cradle, level);
}

/** A wounded arm's hand drawn across their belly, for the other hand to clutch it there. Else it hangs into their legs */
function cradle(anim: NpcAnimation, c: Cradle, level: number) {
  const name = anim.clutch.wound?.bone.name ?? "";
  const side: null | Side = /^left(fore)?arm$/.test(name) ? "left" : /^right(fore)?arm$/.test(name) ? "right" : null;
  const [upper, fore] = side === null || anim.upperOf(side).key !== null ? [] : anim.upperOf(side).bones;
  const belly = bodyPart(anim.npc, "stomach");
  if (side === null || upper === undefined || fore === undefined || belly === null) return void (c.side = null);
  const { min, max } = belly.box;
  upper.bone.updateWorldMatrix(true, true);
  const shoulder = tmpAt.setFromMatrixPosition(upper.bone.matrixWorld);
  const own = Math.sign(belly.bone.worldToLocal(tmpFoot.copy(shoulder)).x) || 1;
  const { inset, ahead, elbowOut } = woundConfig.cradle;
  const hand = belly.bone.localToWorld(tmpHand.set(own * inset, max.y, min.z - ahead));
  /** The elbow out and a little forward, clear of the hip and a raised thigh */
  const elbow = belly.bone.localToWorld(tmpFoot.set(own * (max.x + elbowOut), min.y, min.z)).sub(shoulder);
  c.base[0].copy(upper.bone.quaternion);
  c.base[1].copy(fore.bone.quaternion);
  anim.reachTo(side, hand, level, elbow);
  c.wrote[0].copy(upper.bone.quaternion);
  c.wrote[1].copy(fore.bone.quaternion);
  [c.side, c.bones, c.written] = [side, [upper.bone, fore.bone], true];
}

/** Stood again, e.g. off a seat, once at rest or walking: back into their crouch */
function recrouch(anim: NpcAnimation) {
  if (anim.crouchLevel !== 0 || anim.posture !== "stand" || anim.hurt !== null) return;
  if ((anim.moving || anim.pose === anim.restKey) && anim.w.npc.npcToDoable[anim.npc.key] == null) anim.setCrouch(1);
}

/** How far they lean towards the wound's `side`: its curl, and the limp's lean whilst that foot is down. Eased out beside someone */
function rollOf(anim: NpcAnimation, p: WoundPose, right: THREE.Vector3, side: number, level: number, delta: number) {
  const { curl, limpLean, easeSecs } = woundConfig;
  const lean = Math.max(0, p.limp) * limpLean * Math.sign(side);
  // sat or lain beside someone, e.g. on a sofa, they curl only forwards: sideways they would lean into them
  const room = anim.posture === "stand" || besideOf(anim, right, side) === false ? 1 : 0;
  p.room += (room - p.room) * (1 - Math.exp(-delta / easeSecs));
  return level * p.room * (curl * side + lean);
}

/** Puts back what it last wrote, unless something has written over it since */
export function undoWounded(anim: NpcAnimation) {
  const p = anim.woundPose;
  if (p?.cradle?.side != null) anim.putBackArm(p.cradle.side, p.cradle); // even once eased out, else it sticks
  if (p === undefined || p.level === 0) return;
  for (const { bone, before, written } of p.bones) if (bone.quaternion.equals(written)) bone.quaternion.copy(before);
  if (p.shoulder !== undefined) unmoveBone(p.shoulder);
}

/** A bone moved after the mixer: its position as it was, and as left */
export const newMovedBone = () => ({
  bone: null as null | THREE.Object3D,
  from: new THREE.Vector3(),
  to: new THREE.Vector3(),
  /** Its last move, in its parent's frame */
  last: null as null | THREE.Object3D,
  by: new THREE.Vector3(),
});

/** Moves `bone` at its pivot by `by` in world terms, noting it in `slot` to put back */
export function moveBone(slot: ReturnType<typeof newMovedBone>, bone: THREE.Object3D, by: THREE.Vector3) {
  if (bone.parent === null) return;
  bone.parent.updateWorldMatrix(true, false);
  slot.from.copy(bone.position);
  bone.position.copy(bone.parent.worldToLocal(bone.parent.localToWorld(tmpAt.copy(bone.position)).add(by)));
  slot.to.copy(bone.position);
  slot.bone = slot.last = bone;
  (slot.by ??= new THREE.Vector3()).subVectors(slot.to, slot.from); // made before a hot reload
}

/** The last tick's turns and shoulder drop again, each in its bone's own frame */
function reapply(p: WoundPose) {
  for (const b of p.bones) {
    if (b.turn === undefined) continue; // from before a hot reload
    b.before.copy(b.bone.quaternion);
    b.written.copy(b.bone.quaternion.premultiply(b.turn));
  }
  const c = p.cradle;
  if (c.side !== null)
    c.bones.forEach(
      (bone, i) => (c.base[i].copy(bone.quaternion), bone.quaternion.copy(c.wrote[i]), (c.written = true)),
    );
  const { shoulder } = p;
  if (shoulder.last == null || shoulder.by === undefined) return;
  shoulder.from.copy(shoulder.last.position);
  shoulder.to.copy(shoulder.last.position.add(shoulder.by));
  shoulder.bone = shoulder.last;
}

/** Puts back what `moveBone` last did, unless something has moved it since */
export function unmoveBone(slot: ReturnType<typeof newMovedBone>) {
  if (slot.bone?.position.equals(slot.to) === true) slot.bone.position.copy(slot.from);
  slot.bone = null;
}

/** How much faster their gait runs this tick: faster whilst the wound's side bears their weight */
export function limpScale(anim: NpcAnimation) {
  const p = anim.woundPose;
  return p === undefined || anim.wounded === false ? 1 : 1 + woundConfig.limp * p.level * p.limp;
}

/**
 * How far the wound's side's foot bears their weight, `1` down, `-1` the other's: by the share a wound there limps.
 * A leg wound limps on its own side, any other on its side of them
 */
function limpOf(anim: NpcAnimation, side: number) {
  const wound = anim.clutch.wound?.bone.name ?? "";
  const leg = /thigh|shin|foot/.test(wound);
  const left = leg ? wound.startsWith("left") : side < 0;
  if (leg === false && side === 0) return 0;
  const [bad, good] = left ? ["leftfoot", "rightfoot"] : ["rightfoot", "leftfoot"];
  const group = anim.npc.group;
  const [b, g] = [group?.getObjectByName(bad), group?.getObjectByName(good)];
  if (b === undefined || g === undefined) return 0;
  const down = (g.getWorldPosition(tmpAt).y - b.getWorldPosition(tmpFoot).y) / woundConfig.limpFoot;
  return THREE.MathUtils.clamp(down, -1, 1) * (leg ? 1 : woundConfig.armLimp);
}

/** Whether another npc in their room is within `besideMetres` on the wound's side */
function besideOf(anim: NpcAnimation, right: THREE.Vector3, side: number) {
  const room = side === 0 ? undefined : anim.w.npc.npcToRoom.get(anim.npc.key);
  if (room === undefined) return false;
  const { x, z } = anim.npc.position;
  return anim.w.npc.near.inRooms([room], anim.npc.key, tmpNear).some((other) => {
    const [dx, dz] = [other.position.x - x, other.position.z - z];
    return Math.hypot(dx, dz) < woundConfig.besideMetres && (dx * right.x + dz * right.z) * side > 0;
  });
}

/** How far to one side of their middle the wound is, from `-1` (left) to `1` (right) */
function sideOf(anim: NpcAnimation, right: THREE.Vector3) {
  const wound = anim.clutch.wound;
  if (wound === null) return 0;
  wound.bone.updateWorldMatrix(true, false);
  const off = wound.bone.localToWorld(tmpAt.copy(wound.local)).sub(anim.npc.position).dot(right);
  return THREE.MathUtils.clamp(off / woundConfig.curlFrom, -1, 1);
}

/**
 * Turns `bone` forwards by `rad` about their `right`, then towards their right by `roll` about their `ahead`, in world terms.
 * Noted in `bones`, to put back
 */
export function turnBone(
  bones: TurnedBone[],
  bone: undefined | THREE.Object3D,
  right: THREE.Vector3,
  rad: number,
  ahead?: THREE.Vector3,
  roll = 0,
) {
  if (bone === undefined) return;
  const world = tmpQuat.setFromAxisAngle(right, -rad);
  if (ahead !== undefined && roll !== 0) world.premultiply(tmpRoll.setFromAxisAngle(ahead, roll));
  const parent = bone.parent?.getWorldQuaternion(tmpParentQuat) ?? tmpParentQuat.identity();
  /** The world turn in its parent's frame */
  const local = world.premultiply(tmpInverse.copy(parent).invert()).multiply(parent);
  let b = bones.find((b) => b.bone === bone);
  if (b === undefined) {
    const [before, written, turn] = [new THREE.Quaternion(), new THREE.Quaternion(), new THREE.Quaternion()];
    bones.push((b = { bone, before, written, turn }));
  }
  (b.turn ??= new THREE.Quaternion()).copy(local); // from before a hot reload
  b.before.copy(bone.quaternion);
  b.written.copy(bone.quaternion.premultiply(local));
}

/** A bone turned after the mixer: as it was, as it was left, and its last turn in its parent's frame */
export type TurnedBone = {
  bone: THREE.Object3D;
  before: THREE.Quaternion;
  written: THREE.Quaternion;
  turn: THREE.Quaternion;
};

const tmpAhead = new THREE.Vector3();
const tmpAt = new THREE.Vector3();
const tmpBy = new THREE.Vector3();
const tmpFoot = new THREE.Vector3();
const tmpHand = new THREE.Vector3();
const tmpNear: NpcAnimation["npc"][] = [];
const tmpInverse = new THREE.Quaternion();
const tmpParentQuat = new THREE.Quaternion();
const tmpQuat = new THREE.Quaternion();
const tmpRight = new THREE.Vector3();
const tmpRoll = new THREE.Quaternion();
