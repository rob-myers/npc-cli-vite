import * as THREE from "three/webgpu";
import { npcScale } from "../const.npc";
import type { PairAt } from "../service/victim-clips";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { rootAt } from "./npc-fall";

/**
 * `victim` is held by `by`: off any seat and out of the crowd, set from `by` each tick — see `tickHeld`.
 * `twist` is radians they are turned from facing it, which a turn clip takes away
 */
export function attachPair(by: Npc, victim: Npc, twist = 0) {
  const { w } = victim;
  victim.rejectAll(Error("held"));
  if (w.npc.npcToDoable[victim.key] != null) w.npc.setNpcDo(victim.key, null);
  victim.setHardPin(false);
  w.npc.removeAgents([victim], { keepPhysics: true });
  by.anim.attack.pair = { with: victim, role: "attacker" };
  victim.anim.attack.pair = { with: by, role: "victim", twist };
}

/**
 * Let go before the end, e.g. killed: lowered onto their feet by `key`, they stand back in the crowd.
 * Not if hurt, as a hit plays its own clip
 */
export async function releasePair(by: Npc, victim: Npc, key: AnimationClipKey) {
  const { w } = victim;
  if (victim.anim.hurt === null) {
    if (by.isStatue) victim.anim.setPose(victimKeyOf(key), { force: true });
    else by.anim.setPose(key, { force: true });
    const until = w.gameTime.now() + by.clips[key].duration;
    while (w.gameTime.now() < until && victim.anim.attack.pair?.with === by) await w.npc.nextTick();
  }
  letGo(by, victim);
  victim.anim.setPose(victim.anim.restKey, { force: true });
  victim.anim.setEyes("open");
  const near = w.npc.getClosestPoly(victim.point, 0.5);
  if (near.success === true) w.npc.placeNpcAt(victim, near);
  by.anim.setPose(by.anim.restKey, { force: true });
}

/**
 * Let go lifeless: the victim lies where the drop left them, as a corpse, else with `faint` unconscious until revived.
 * The drop ends on `die_back`'s last frame, which `restoreDead` lays over where their hips are
 */
export function dropPair(by: Npc, victim: Npc, faint: boolean) {
  const before = letGo(by, victim);
  const { anim } = victim;
  anim.restoreDead("die_back");
  // exactly where they lay, whatever the corpse's own fit moved
  const after = victim.group?.getObjectByName("hips")?.getWorldPosition(tmpRoot);
  if (before !== null && after !== undefined) victim.position.add(before.sub(after).setY(0));
  if (faint) {
    anim.dead = false;
    anim.attack.downed = { until: Number.POSITIVE_INFINITY };
  }
  victim.w.events.next({ key: "npc-hurt", npcKey: victim.key, clip: "die_back", dead: !faint });
  by.anim.setPose(by.anim.restKey, { force: true });
}

/** Unpaired, the victim on `by`'s floor, their body where it was. Their hips as they were, else `null` */
function letGo(by: Npc, victim: Npc) {
  by.anim.attack.pair = victim.anim.attack.pair = null;
  const before = victim.group?.getObjectByName("hips")?.getWorldPosition(new THREE.Vector3()) ?? null;
  const top = victim.group?.getObjectByName("skeleton-root")?.parent;
  if (top != null) {
    shiftBy(victim, top.position.x, top.position.z); // undoes `centreHeld`
    top.position.set(0, 0, 0);
  }
  victim.position.y = by.position.y;
  return before;
}

/** Where `victim` rests in `by`'s frame by `clip`'s victim half, in world units */
export function pairAtOf(by: Npc, clip: AnimationClipKey) {
  const at = by.clips[victimKeyOf(clip)]?.userData.pairAt as undefined | PairAt;
  const scale = npcScale * by.widthScale;
  return at === undefined ? null : { x: at.x * scale, z: at.z * scale, turn: at.turn };
}

/**
 * Held: placed in their holder's frame by `pairAt`, their half of its clip in step with it. Before their mixer runs.
 * A statue holds one frame, so their own half plays as set
 */
export function tickHeld(anim: NpcAnimation, delta: number) {
  const pair = anim.attack.pair;
  if (pair?.role !== "victim") return;
  const { npc } = anim;
  const by = pair.with;
  const key = heldKeyOf(anim, by);
  const half = victimKeyOf(key);
  const at = pairAtOf(by, key);
  if (at === null) return; // e.g. their holder hit, in pain
  const ry = by.rotation.y;
  const [s, c] = [Math.sin(ry), Math.cos(ry)];
  const fell = fallen(anim);
  // a taller holder lifts them higher, so its arms close round them where authored. Eased, as far as it lifts them
  const [up, step] = [pair.up ?? 0, delta * liftRate];
  pair.up = up + Math.min(step, Math.max(-step, raised(anim, fell) - up));
  const hips = npc.group?.getObjectByName("hips");
  const lift =
    hips === undefined
      ? 0
      : (by.heightScale - 1) * Math.max(0, hips.matrixWorld.elements[13] - npc.position.y) * pair.up;
  npc.position.set(by.position.x + at.x * c + at.z * s, by.position.y + lift, by.position.z - at.x * s + at.z * c);
  npc.rotation.y = ry + at.turn + twistLeft(anim, pair.twist ?? 0);
  if (by.isStatue) holdToFrame(anim, by);
  else {
    if (anim.pose !== half) anim.setPose(half, { force: true });
    const theirs = by.anim.mixer.existingAction(by.clips[key]);
    const ours = anim.mixer.existingAction(npc.clips[half]);
    if (theirs !== null && ours !== null) [ours.time, ours.paused] = [theirs.time, true];
  }
  // falling, they slide clear of walls as they go down
  if (pair.lie !== undefined) npc.position.add(tmpRoot.set(pair.lie.x * fell, 0, pair.lie.y * fell));
}

/** How far up they are held, `0` to `1`: lifted by a seize (`_stand`), lowered by a drop (`fell`) or release */
function raised(anim: NpcAnimation, fell: number) {
  const { pose } = anim;
  if (pose === "attack_crush_turn_victim" || pose === "attack_crush_turn_mirror_victim") return 0;
  if (pose.endsWith("_stand_victim")) return easedThrough(anim, 0.3, 1);
  if (pose.endsWith("_drop_victim")) return 1 - fell;
  if (pose.endsWith("_release_victim")) return 1 - easedThrough(anim, 0.1, 0.45);
  return 1;
}

/** How far through their fall from its let-go they are: `0` before, `1` lain */
function fallen(anim: NpcAnimation) {
  const letGo = dropLetGo[anim.pose.replace(/_victim$/, "") as AnimationClipKey];
  return letGo === undefined ? 0 : easedThrough(anim, letGo, 1);
}

/** Radians of `twist` still to go: yanked round in the middle of their turn clip, none after */
function twistLeft(anim: NpcAnimation, twist: number) {
  const turning = anim.pose === "attack_crush_turn_victim" || anim.pose === "attack_crush_turn_mirror_victim";
  return turning ? twist * (1 - easedThrough(anim, 0.15, 0.7)) : 0;
}

/** How far their pose has played from share `from` to share `to` of its clip, eased */
function easedThrough(anim: NpcAnimation, from: number, to: number) {
  const action = anim.mixer.existingAction(anim.npc.clips[anim.pose]);
  if (action === null) return 0;
  const u = Math.min(1, Math.max(0, (action.time / action.getClip().duration - from) / (to - from)));
  return u * u * (3 - 2 * u);
}

/**
 * Held, after their mixer: the npc goes where their body is, so their shadow and selector follow it.
 * The node above their root goes back by as much, so their body stays
 */
export function centreHeld(anim: NpcAnimation) {
  const pair = anim.attack.pair;
  if (pair?.role !== "victim" || pairAtOf(pair.with, heldKeyOf(anim, pair.with)) === null) return; // not placed afresh
  const { npc } = anim;
  const root = npc.group?.getObjectByName("skeleton-root");
  if (root?.parent == null) return;
  root.parent.position.set(-root.position.x, 0, -root.position.z);
  shiftBy(npc, root.position.x, root.position.z);
}

/** Held by a statue, their root stays where its held frame has it, so its arms stay round them as they struggle */
function holdToFrame(anim: NpcAnimation, by: Npc) {
  const held = by.anim.attack.statue;
  if (held === null || (anim.pose !== victimKeyOf(held.key) && !anim.pose.endsWith("_hold_victim"))) return; // e.g. paused
  const { npc } = anim;
  const clip = npc.clips[anim.pose];
  const action = anim.mixer.existingAction(clip);
  if (action === null) return;
  const then = rootAt(npc.clips[victimKeyOf(held.key)], held.secs, tmpRoot);
  const now = rootAt(clip, action.time, tmpNow);
  if (then === null || now === null) return;
  const d = then.sub(now);
  shiftBy(npc, d.x, d.z);
  npc.position.y += d.y * npcScale * npc.heightScale;
}

/** Moves `npc` by `x, z` of their rig's own units, turned with them */
function shiftBy(npc: Npc, x: number, z: number) {
  const [s, c, k] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y), npcScale * npc.widthScale];
  npc.position.x += (x * c + z * s) * k;
  npc.position.z += (-x * s + z * c) * k;
}

/** The attacker's clip a victim is held by: a statue's never moves, so their own half's */
function heldKeyOf(anim: NpcAnimation, by: Npc) {
  return by.isStatue ? (anim.pose.replace(/_victim$/, "") as AnimationClipKey) : by.anim.pose;
}

/** The victim's half of an attacker's clip */
export function victimKeyOf(key: AnimationClipKey) {
  return `${key}_victim` as AnimationClipKey;
}

const tmpRoot = new THREE.Vector3();
const tmpNow = new THREE.Vector3();

/** The share of a taller holder's lift they rise or sink by a second */
const liftRate = 3;

/** The share of each drop at which its hands let go and the victim falls */
export const dropLetGo: Partial<Record<AnimationClipKey, number>> = {
  attack_crush_drop: 0.24,
  attack_choke_drop: 0.26,
};
