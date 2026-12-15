import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import { pullConfig, touchFaceConfig } from "../const.npc";
import { bodyOf } from "../service/corpse-body";
import { bodyPart } from "../service/phaser-beam";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation, Side } from "./npc-animation";
import { nextTickOr, overhangs, whileActing } from "./npc-attack";
import { pairAtOf } from "./npc-pair";
import { approach, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/** `npcKey` lays a palm on the face of `at`, stood, sat or lying: harmless */
export async function touchFace(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.TouchOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot touch themself");
  await by.anim.attack.acting;
  await whileActing(by.anim, touchFaceNow(w, by, victim, { signal }), victim);
}

/**
 * `by` walks up to `victim`, or beside their seat or bed, turns to them and lays its nearer palm on their face, then lets go.
 * `onTouch` runs as the palm meets them. Resolves whether it did, else throws, e.g. they got up
 */
export async function touchFaceNow(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  { signal, onTouch }: { signal?: AbortSignal; onTouch?: () => void } = {},
) {
  const seat = seatOf(w, victim);
  if (seat === null) await walkUpTo(w, by, victim);
  else {
    /** Not on a top bunk, nor under one: it would lean into either */
    const high = victim.anim.posture === "lie" && victim.position.y > pullConfig.highBed;
    const reaches = async (at: Geom.VectJson) =>
      !high && canReach(by, victim, at) && !(await overhangs(w, by, at, victim.point, victim.position.y));
    await walkBeside(w, by, victim, seat, touchFaceConfig.besideSlack, facedBy(victim, by), reaches);
  }
  const posture = victim.anim.posture;
  const still = () => w.n[victim.key] === victim && seatOf(w, victim) === seat && victim.anim.posture === posture;
  if (!still()) throw Error("missed");
  if (!canReach(by, victim)) throw Error("out of reach");
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await turnTo(w, by, headOf(victim, tmpHead), signal);

  const side = nearerHand(by, victim);
  const clip = clipFor(by, victim, side);
  const { touchSecs, letGoSecs, palmOn } = touchFaceConfig;
  by.anim.setPose(clip, { force: true });
  const palm: Palm = { victim, side, on: false, weight: 0, ended: false };
  by.anim.palm = palm;
  let touched = false;
  const t0 = w.gameTime.now();
  const from = by.position.clone();
  try {
    for (let t = 0, last = 0; t < letGoSecs; last = t, t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null) throw Error("interrupted");
      if (!touched && !still()) throw Error("missed");
      palm.on = t >= palmOn[0] && t < palmOn[1];
      if (!touched) closeIn(by, palm, from, t - last);
      if (!touched && t >= touchSecs) {
        touched = true;
        onTouch?.();
      }
    }
  } catch (e) {
    if (!touched) throw e; // touched, it is done all the same
  } finally {
    [palm.on, palm.ended] = [false, true]; // eased off, then gone — see `tickPalm`
    if (by.hardPinned) void stepBack(w, by, from).finally(() => by.hardPinned && unpin(w, by));
    if (by.anim.pose === clip) by.anim.setPose(by.anim.restKey);
  }
  return touched;
}

/** Whether `by` can reach their cheek from `at`, by default where it stands, once slid in */
function canReach(by: Npc, victim: Npc, at: Geom.VectJson = by.point) {
  const cheek = cheekOf(victim, tmpChest.set(at.x, by.position.y, at.y), tmpHead, tmpElbow);
  if (cheek === null) return true;
  const { reach, closeIn } = touchFaceConfig;
  return Math.hypot(cheek.x - at.x, cheek.z - at.y) - closeIn.most <= reach * by.heightScale;
}

/** Slides `by` towards their cheek whilst it is out of its arm's reach, at most `closeIn.most` metres from `from` */
function closeIn(by: Npc, palm: Palm, from: THREE.Vector3, delta: number) {
  const [upper, fore] = by.anim.upperOf(palm.side).bones;
  const cheek = cheekOf(palm.victim, by.position, tmpHead, tmpElbow);
  if (fore === undefined || cheek === null) return;
  const { share, speed, most } = touchFaceConfig.closeIn;
  const shoulder = upper.bone.getWorldPosition(tmpChest);
  const arm = 2 * shoulder.distanceTo(fore.bone.getWorldPosition(tmpElbow)); // the forearm is as long as the upper arm
  const short = shoulder.distanceTo(cheek) - share * arm;
  const [dx, dz] = [cheek.x - by.position.x, cheek.z - by.position.z];
  const flat = Math.hypot(dx, dz);
  if (short <= 0 || flat < 1e-3) return;
  if (!by.hardPinned) by.setHardPin(true);
  const step = Math.min(short, speed * delta);
  by.position.x += (dx / flat) * step;
  by.position.z += (dz / flat) * step;
  const [ox, oz] = [by.position.x - from.x, by.position.z - from.z];
  const out = Math.hypot(ox, oz);
  if (out > most) [by.position.x, by.position.z] = [from.x + (ox / out) * most, from.z + (oz / out) * most];
}

/** Eases `by` back to `from`, where it slid in from, whilst still hard pinned */
async function stepBack(w: UseStateRef<WorldState>, by: Npc, from: THREE.Vector3) {
  const [x0, z0] = [by.position.x, by.position.z];
  const secs = Math.hypot(from.x - x0, from.z - z0) / touchFaceConfig.closeIn.speed;
  if (secs < 1e-3) return;
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1 && by.hardPinned; ) {
    await w.npc.nextTick();
    u = Math.min(1, (w.gameTime.now() - t0) / secs);
    const eased = u * u * (3 - 2 * u);
    [by.position.x, by.position.z] = [x0 + (from.x - x0) * eased, z0 + (from.z - z0) * eased];
  }
}

/**
 * Walks beside their seat or bed, on the side nearest `toward`, as a pull would stand, to within `slack` metres.
 * Unless `reaches` that spot, it throws "out of reach" without walking
 */
export async function walkBeside(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  seat: string,
  slack: number,
  toward: Geom.VectJson = by.point,
  reaches: (at: Geom.VectJson) => boolean | Promise<boolean> = () => true,
) {
  const chest = victim.group?.getObjectByName("chest")?.getWorldPosition(tmpChest);
  const body = chest === undefined ? victim.point : { x: chest.x, y: chest.z };
  const grKey = w.npc.npcToRoom.get(victim.key)?.grKey;
  const beside = await w.e.besideDoable(body, toward, grKey, seat, bodyOf(victim), [victim.key, by.key]);
  if (beside == null) throw Error("no room beside them");
  if (!(await reaches(beside))) throw Error("out of reach");
  if (by.distanceTo(beside) <= slack) return; // already there: no walk on the spot
  await w.e.move({ npcKey: by.key, to: beside, shuffle: false }).catch((e) => {
    if (e instanceof Error && e.message === "paused") throw e; // begun again once resumed
  });
  if (by.distanceTo(beside) > slack) throw Error("out of reach");
}

/** Walks up to them stood, before their face if it can, as far off as `attack_touch` stands */
async function walkUpTo(w: UseStateRef<WorldState>, by: Npc, victim: Npc) {
  const at = pairAtOf(by, "attack_touch");
  if (at === null) throw Error("attack_touch: no victim half");
  const from = w.e.navNear(facedBy(victim, by), 4) ?? undefined;
  await approach(w, by, victim, Math.hypot(at.x, at.z), { from });
}

/** The palm on their face, each tick after the pose, eased in and out by `on`. Let go and eased out, it is gone */
export function tickPalm(anim: NpcAnimation, delta: number) {
  const p = anim.palm;
  if (p == null) return;
  p.weight = THREE.MathUtils.clamp(p.weight + (p.on ? delta : -delta) / touchFaceConfig.palmSecs, 0, 1);
  if (p.weight === 0 && p.ended) return void (anim.palm = null);
  if (p.weight === 0) return;
  const { npc } = anim;
  const head = cheekOf(p.victim, npc.position, tmpHead, tmpElbow);
  if (head === null) return;
  const { out, down } = touchFaceConfig.elbow;
  const w = p.weight * p.weight * (3 - 2 * p.weight);
  anim.reachTo(p.side, head, w, tmpElbow.multiplyScalar(out).setY(tmpElbow.y - down));
}

/** A palm on another's face — see `tickPalm`. `ended` once the touch is over */
export type Palm = { victim: Npc; side: Side; on: boolean; weight: number; ended: boolean };

/** The doable they sit or lie at, else `null` */
function seatOf(w: UseStateRef<WorldState>, npc: Npc) {
  return npc.anim.posture === "stand" ? null : (w.npc.npcToDoable[npc.key] ?? null);
}

/** Their face: just before the middle of their head's front, which is `-z` */
function headOf(npc: Npc, out: THREE.Vector3) {
  const found = bodyPart(npc, "head");
  if (found === null) return null;
  const { bone, box } = found;
  bone.updateWorldMatrix(true, false);
  const front = box.min.z - touchFaceConfig.palmGap;
  return bone.localToWorld(out.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, front));
}

/** Their cheek nearer `from`, forward and low of its middle. `side` becomes the way out of that side of their head */
function cheekOf(npc: Npc, from: THREE.Vector3, out: THREE.Vector3, side: THREE.Vector3) {
  const found = bodyPart(npc, "head");
  if (found === null) return null;
  const { bone, box } = found;
  const { palmGap, cheek } = touchFaceConfig;
  bone.updateWorldMatrix(true, false);
  const right = bone.worldToLocal(out.copy(from)).x >= (box.min.x + box.max.x) / 2;
  const x = right ? box.max.x + palmGap : box.min.x - palmGap;
  side
    .setFromMatrixColumn(bone.matrixWorld, 0)
    .normalize()
    .multiplyScalar(right ? 1 : -1);
  const y = THREE.MathUtils.lerp(box.min.y, box.max.y, cheek.up);
  const z = THREE.MathUtils.lerp((box.min.z + box.max.z) / 2, box.min.z, cheek.forward); // their front is `-z`
  return bone.localToWorld(out.set(x, y, z));
}

/** A floor point before their face, else under it, e.g. they lie face up */
function facedBy(victim: Npc, by: Npc): Geom.VectJson {
  const face = headOf(victim, tmpHead);
  const found = bodyPart(victim, "head");
  if (face === null || found === null) return by.point;
  const ahead = tmpChest.setFromMatrixColumn(found.bone.matrixWorld, 2).negate().setY(0); // their front is `-z`
  if (ahead.lengthSq() < 0.25 * found.bone.matrixWorld.getMaxScaleOnAxis() ** 2) return { x: face.x, y: face.z };
  ahead.normalize();
  return { x: face.x + ahead.x, y: face.z + ahead.z };
}

/** Its stoop, by how high their face is over its feet: low, mid, else stood. A left hand's is mirrored */
function clipFor(by: Npc, victim: Npc, side: Side): AnimationClipKey {
  const head = headOf(victim, tmpHead);
  const { lowBelow, midBelow } = touchFaceConfig;
  const high = head === null ? midBelow : (head.y - by.position.y) / by.heightScale;
  const stoop = high < lowBelow ? "attack_touch_low" : high < midBelow ? "attack_touch_mid" : "attack_touch";
  return side === "left" ? `${stoop}_left` : stoop;
}

/** The hand whose shoulder is nearer the cheek it will touch */
function nearerHand(by: Npc, victim: Npc): Side {
  const cheek = cheekOf(victim, by.position, tmpHead, tmpElbow);
  const [left, right] = [by.anim.upperOf("left").bones[0]?.bone, by.anim.upperOf("right").bones[0]?.bone];
  if (cheek === null || left === undefined || right === undefined) return "right";
  const l = left.getWorldPosition(tmpChest).distanceToSquared(cheek);
  return l < right.getWorldPosition(tmpChest).distanceToSquared(cheek) ? "left" : "right";
}

/** Turns `by` to face `at` over `turnSecs` */
async function turnTo(w: UseStateRef<WorldState>, by: Npc, at: null | THREE.Vector3, signal?: AbortSignal) {
  if (at === null) return;
  const [from, t0] = [by.rotation.y, w.gameTime.now()];
  const to = from + deltaAngle(from, by.anim.bearingOf({ x: at.x, y: at.z }));
  for (let u = 0; u < 1; ) {
    await nextTickOr(w, signal);
    u = Math.min(1, (w.gameTime.now() - t0) / touchFaceConfig.turnSecs);
    by.rotation.y = by.anim.face.target = from + (to - from) * u * u * (3 - 2 * u);
  }
}

const tmpChest = new THREE.Vector3();
const tmpElbow = new THREE.Vector3();
const tmpHead = new THREE.Vector3();
