import * as THREE from "three/webgpu";
import { graspConfig, shoulderConfig } from "../const.npc";
import { bodyPart } from "../service/gun-beam";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";

/** Which way one sat is pulled off their seat by both shoulders: from in front, behind, or a side */
export type ShoulderWay = "front" | "back" | "side" | "side_mirror";

/** Its way, its clip, and the upper arm of theirs each of its hands takes */
export type ShoulderHold = { way: ShoulderWay; clip: AnimationClipKey; right: Arm; left: Arm };

/**
 * How `victim`, sat, is pulled off by shoulders from unit `dir`, the way from them to where it comes from.
 * From behind each hand takes the shoulder on its own side. Else its right hand takes their left
 */
export function shoulderHoldOf(victim: Npc, dir: Geom.VectJson): ShoulderHold {
  const f = facingOf(victim);
  const dot = f.x * dir.x + f.y * dir.y;
  const cos = Math.cos(THREE.MathUtils.degToRad(shoulderConfig.frontDeg));
  const way: ShoulderWay =
    dot >= cos ? "front" : dot <= -cos ? "back" : f.x * dir.y - f.y * dir.x > 0 ? "side" : "side_mirror";
  return way === "back"
    ? { way, clip: clipOf[way], right: "rightarm", left: "leftarm" }
    : { way, clip: clipOf[way], right: "leftarm", left: "rightarm" };
}

/** The top of `npc`'s upper arm `part`, `down` of it below its top, in world space. Else `null` */
export function shoulderPoint(npc: Npc, part: Arm, out: THREE.Vector3, down: number = shoulderConfig.downShare) {
  const found = bodyPart(npc, part);
  if (found === null) return null;
  const { bone, box } = found;
  bone.updateWorldMatrix(true, false);
  const y = box.max.y - (box.max.y - box.min.y) * down;
  return bone.localToWorld(out.set((box.min.x + box.max.x) / 2, y, (box.min.z + box.max.z) / 2));
}

/**
 * Where `by` stands to hold `victim`'s shoulders, coming from unit `dir`, and the way it faces there.
 * The furthest spot both are within its arm's reach, its head clear of theirs. Else `null`
 */
export function standForShoulders(by: Npc, victim: Npc, hold: ShoulderHold, dir: Geom.VectJson) {
  const [a, b] = [shoulderPoint(victim, hold.right, tmpA), shoulderPoint(victim, hold.left, tmpB)];
  const head = victim.group?.getObjectByName("head")?.getWorldPosition(tmpHead);
  if (a === null || b === null || head === undefined) return null;
  const { leanReach, sideFaceDeg, sideShift } = shoulderConfig;
  const side = hold.way === "side" || hold.way === "side_mirror";
  // it faces them, from the side turned past them, its clip turning its chest back
  const turn = hold.way === "side" ? -sideFaceDeg : hold.way === "side_mirror" ? sideFaceDeg : 0;
  const face = rotated({ x: -dir.x, y: -dir.y }, THREE.MathUtils.degToRad(turn));
  /** From the side, towards their front */
  const f = facingOf(victim);
  const ahead = side ? { x: f.x * sideShift, y: f.y * sideShift } : { x: 0, y: 0 };
  /** Its clip leans in, and from the side turns its chest, so its far hand reaches further */
  const extra: [number, number] = !side
    ? [leanReach.front, leanReach.front]
    : hold.way === "side"
      ? [leanReach.side, leanReach.front]
      : [leanReach.front, leanReach.side];
  return standToReach(by, a, b, head, dir, { face, ahead, extra });
}

/**
 * Where `by` stands coming from unit `dir`, facing `face`, so its right hand reaches `a` and its left `b`, each
 * `extra` metres further: the furthest such spot, `ahead` added. Its head no nearer `head` than `headGap`, else `null`
 */
export function standToReach(
  by: Npc,
  a: THREE.Vector3,
  b: THREE.Vector3,
  head: THREE.Vector3,
  dir: Geom.VectJson,
  {
    face,
    ahead = { x: 0, y: 0 },
    extra = [0, 0],
  }: { face: Geom.VectJson; ahead?: Geom.VectJson; extra?: [number, number] },
) {
  const rig = rigOf(by);
  if (rig === null) return null;
  const { headGap, reachSlack, standMax, standStep } = shoulderConfig;
  const mid = { x: (a.x + b.x) / 2, y: (a.z + b.z) / 2 };
  const right = { x: -face.y, y: face.x };
  const reach = rig.reach * (1 - reachSlack);
  const y0 = by.position.y;
  /** Its rig's point `p` (right, up, ahead) with it stood at `at`, in world space */
  const place = (at: Geom.VectJson, p: THREE.Vector3, out: THREE.Vector3) =>
    out.set(at.x + right.x * p.x + face.x * p.z, y0 + p.y, at.y + right.y * p.x + face.y * p.z);
  for (let d = standMax; d > 0; d -= standStep) {
    const at = { x: mid.x + dir.x * d + ahead.x, y: mid.y + dir.y * d + ahead.y };
    if (
      place(at, rig.right, tmpR).distanceTo(a) > reach + extra[0] ||
      place(at, rig.left, tmpL).distanceTo(b) > reach + extra[1]
    )
      continue;
    if (place(at, rig.head, tmpH).distanceTo(head) < headGap) return null; // too near before it reaches
    return { at, face };
  }
  return null;
}

/**
 * Its hands on `victim`'s shoulders by `weight`, each tick after its pose. Its elbows go out and down,
 * but from the side its far elbow goes out level, so that arm passes in front of their chest
 */
export function reachShoulders(anim: NpcAnimation, victim: Npc, hold: ShoulderHold, weight: number) {
  const { npc } = anim;
  const [rx, rz] = [Math.cos(npc.rotation.y), -Math.sin(npc.rotation.y)];
  const { elbowOut: o, elbowDown: dn } = graspConfig;
  const { out, ahead, up } = shoulderConfig.farElbow;
  /** Out on `side` and ahead, nearly level: its ahead is `(rz, -rx)` */
  const over = (side: 1 | -1) => tmpElbow.set(side * rx * out + rz * ahead, up, side * rz * out - rx * ahead);
  const { farDown } = shoulderConfig;
  const a = shoulderPoint(victim, hold.right, tmpA, hold.way === "side" ? farDown : undefined);
  const b = shoulderPoint(victim, hold.left, tmpB, hold.way === "side_mirror" ? farDown : undefined);
  // from the side, the far hand on the front of their far shoulder, so that forearm lies along their front
  const front = shoulderConfig.farFront * victim.widthScale;
  const f = facingOf(victim);
  if (hold.way === "side") a?.add(tmpFront.set(f.x * front, 0, f.y * front));
  if (hold.way === "side_mirror") b?.add(tmpFront.set(f.x * front, 0, f.y * front));
  if (a !== null) anim.reachTo("right", a, weight, hold.way === "side" ? over(1) : tmpElbow.set(rx * o, -dn, rz * o));
  if (b !== null)
    anim.reachTo("left", b, weight, hold.way === "side_mirror" ? over(-1) : tmpElbow.set(-rx * o, -dn, -rz * o));
  if (hold.way === "side" || hold.way === "side_mirror") victim.anim.headTilt = shoulderConfig.headTilt * weight;
}

/** Its shoulders and head in its own frame (right, up, ahead), and its arm's length, as posed now. Else `null` */
function rigOf(npc: Npc) {
  const [arm, fore, head] = ["rightarm", "rightforearm", "head"].map((n) => npc.group?.getObjectByName(n));
  const left = npc.group?.getObjectByName("leftarm");
  if (arm === undefined || fore === undefined || head === undefined || left === undefined) return null;
  arm.updateWorldMatrix(true, true);
  const shoulder = new THREE.Vector3().setFromMatrixPosition(arm.matrixWorld);
  const elbow = new THREE.Vector3().setFromMatrixPosition(fore.matrixWorld);
  const tip = fore.localToWorld(new THREE.Vector3().copy(fore.position));
  const [rx, rz] = [Math.cos(npc.rotation.y), -Math.sin(npc.rotation.y)];
  /** World `p` in its frame */
  const local = (p: THREE.Vector3) => {
    const [dx, dz] = [p.x - npc.position.x, p.z - npc.position.z];
    return new THREE.Vector3(dx * rx + dz * rz, p.y - npc.position.y, dx * rz - dz * rx);
  };
  return {
    right: local(shoulder),
    left: local(new THREE.Vector3().setFromMatrixPosition(left.matrixWorld)),
    head: local(head.getWorldPosition(new THREE.Vector3())),
    reach: shoulder.distanceTo(elbow) + elbow.distanceTo(tip),
  };
}

/** `npc`'s facing on the floor, unit: its ahead is `-z` */
function facingOf(npc: Npc) {
  return { x: -Math.sin(npc.rotation.y), y: -Math.cos(npc.rotation.y) };
}

/** `v` turned by `rad` on the floor: negative turns a facing to its right */
function rotated(v: Geom.VectJson, rad: number) {
  const [c, s] = [Math.cos(rad), Math.sin(rad)];
  return { x: v.x * c + v.y * s, y: -v.x * s + v.y * c };
}

type Arm = "leftarm" | "rightarm";

const clipOf: Record<ShoulderWay, AnimationClipKey> = {
  front: "attack_yank_shoulders",
  back: "attack_yank_shoulders",
  side: "attack_yank_shoulders_side",
  side_mirror: "attack_yank_shoulders_side_mirror",
};

const tmpA = new THREE.Vector3();
const tmpB = new THREE.Vector3();
const tmpElbow = new THREE.Vector3();
const tmpFront = new THREE.Vector3();
const tmpH = new THREE.Vector3();
const tmpHead = new THREE.Vector3();
const tmpL = new THREE.Vector3();
const tmpR = new THREE.Vector3();
