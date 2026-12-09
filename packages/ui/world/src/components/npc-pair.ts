import * as THREE from "three/webgpu";
import { crowdConfig, npcScale } from "../const.npc";
import type { PairAt } from "../service/victim-clips";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";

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
  by.anim.attack.pair = { with: victim, role: "attacker", mid: midOf(by, victim) };
  victim.anim.attack.pair = { with: by, role: "victim", twist };
  centreAgent(by);
}

/** A holder's agent from its feet: midway to whom it holds, so the crowd keeps off both. Else none */
export function agentShift(by: Npc): { readonly x: number; readonly z: number } {
  const mid = by.anim.attack.pair?.mid;
  if (mid === undefined) return noShift;
  const [s, c] = [Math.sin(by.rotation.y), Math.cos(by.rotation.y)];
  return tmpShift.set(mid.x * c + mid.y * s, 0, -mid.x * s + mid.y * c);
}

/** Halfway to the victim's body in `by`'s frame, as the hold rests them: its `pairAt` and their root's first frame */
function midOf(by: Npc, victim: Npc) {
  const half = by.clips[victimKeyOf("attack_grab_hold")];
  const at = pairAtOf(by, "attack_grab_hold");
  if (at === null) return undefined;
  const root = half.tracks.find((t) => t.name === "skeleton-root.position")?.values ?? [0, 0, 0];
  const [s, c, k] = [Math.sin(at.turn), Math.cos(at.turn), npcScale * victim.widthScale];
  return { x: (at.x + (root[0] * c + root[2] * s) * k) / 2, y: (at.z + (-root[0] * s + root[2] * c) * k) / 2 };
}

/** Its agent midway to whom it holds, wide enough for both, else back at its feet */
function centreAgent(by: Npc) {
  const { agent } = by;
  if (agent === null) return;
  const { x, z } = agentShift(by);
  const held = by.anim.attack.pair?.with;
  [agent.position[0], agent.position[2]] = [by.position.x + x, by.position.z + z];
  agent.radius =
    held === undefined
      ? by.agentRadius
      : Math.min(crowdConfig.collisionQueryRange / 2, Math.hypot(x, z) + Math.max(by.agentRadius, held.agentRadius));
}

/**
 * Let go before the end, e.g. killed: lowered onto their feet by `key`, they stand back in the crowd.
 * Not if hurt, as a hit plays its own clip
 */
export async function releasePair(by: Npc, victim: Npc, key: AnimationClipKey) {
  const { w } = victim;
  if (victim.anim.hurt === null) {
    by.anim.setPose(key, { force: true });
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

/** Let go at once, e.g. shot: they stand back in the crowd where they are, unless a hit of their own plays */
export function letGoAt(by: Npc, victim: Npc) {
  letGo(by, victim);
  if (victim.anim.hurt === null) victim.anim.setPose(victim.anim.restKey, { force: true });
  const near = victim.w.npc.getClosestPoly(victim.point, 0.5);
  if (near.success === true) victim.w.npc.placeNpcAt(victim, near);
  if (by.anim.hurt === null) by.anim.setPose(by.anim.restKey, { force: true });
}

/** Unpaired, the victim on `by`'s floor, their body where it was, its arms let go. Their hips as they were, else `null` */
function letGo(by: Npc, victim: Npc) {
  by.anim.attack.pair = victim.anim.attack.pair = null;
  centreAgent(by);
  dropHoldArms(by.anim);
  const before = victim.group?.getObjectByName("hips")?.getWorldPosition(new THREE.Vector3()) ?? null;
  const top = victim.group?.getObjectByName("skeleton-root")?.parent;
  if (top != null) {
    shiftBy(victim, top.position.x, top.position.z); // undoes `centreHeld`
    top.position.set(0, 0, 0);
  }
  victim.position.y = by.position.y;
  return before;
}

/** Clears a hold's arms laid over their gait, pulled in or not */
export function dropHoldArms(anim: NpcAnimation, fadeSecs?: number) {
  for (const side of ["right", "left"] as const)
    if (anim.upperOf(side).key?.startsWith("attack_grab_hold") === true) anim.setUpper(null, { side, fadeSecs });
}

/** Where `victim` rests in `by`'s frame by `clip`'s victim half, in world units */
export function pairAtOf(by: Npc, clip: AnimationClipKey) {
  const at = by.clips[victimKeyOf(clip)]?.userData.pairAt as undefined | PairAt;
  const scale = npcScale * by.widthScale;
  return at === undefined ? null : { x: at.x * scale, z: at.z * scale, turn: at.turn };
}

/**
 * Held: placed in their holder's frame by `pairAt`, their half of its clip in step with it. Before their mixer runs.
 * Its hold's half on their own clock whilst it walks or reels, its pose having none
 */
export function tickHeld(anim: NpcAnimation, delta: number) {
  const pair = anim.attack.pair;
  if (pair?.role !== "victim") return;
  const { npc } = anim;
  const by = pair.with;
  const key = heldKeyOf(by);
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
  if (anim.pose !== half) anim.setPose(half, { force: true });
  const theirs = by.anim.mixer.existingAction(by.clips[key]);
  const ours = anim.mixer.existingAction(npc.clips[half]);
  /** Their clock: its pose's, else its arms' whilst the hold is laid over a gait or idle */
  const upper = by.anim.upperOf("right");
  const clock = theirs?.isRunning() ? theirs.time : upper.key === key ? upper.time : null;
  if (ours !== null) [ours.time, ours.paused] = clock !== null ? [clock, true] : [ours.time, false];
  // falling, they slide clear of walls as they go down
  if (pair.lie !== undefined) npc.position.add(tmpRoot.set(pair.lie.x * fell, 0, pair.lie.y * fell));
}

/** How far up they are held, `0` to `1`: lifted by a seize (`_stand`), lowered by a drop (`fell`) or release */
function raised(anim: NpcAnimation, fell: number) {
  const { pose } = anim;
  if (pose === "attack_grab_turn_victim" || pose === "attack_grab_turn_mirror_victim") return 0;
  if (pose.endsWith("_stand_victim")) return easedThrough(anim, 0.3, 1);
  if (pose.endsWith("_drop_victim")) return 1 - fell;
  if (pose.endsWith("_release_victim")) return 1 - easedThrough(anim, 0.1, 0.45);
  return 1;
}

/** How far through their fall from its let-go they are: `0` before, `1` lain */
function fallen(anim: NpcAnimation) {
  return anim.pose === "attack_grab_drop_victim" ? easedThrough(anim, dropLetGo, 1) : 0;
}

/** Radians of `twist` still to go: yanked round in the middle of their turn clip, none after */
function twistLeft(anim: NpcAnimation, twist: number) {
  const turning = anim.pose === "attack_grab_turn_victim" || anim.pose === "attack_grab_turn_mirror_victim";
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
  if (pair?.role !== "victim" || pairAtOf(pair.with, heldKeyOf(pair.with)) === null) return; // not placed afresh
  const { npc } = anim;
  const root = npc.group?.getObjectByName("skeleton-root");
  if (root?.parent == null) return;
  root.parent.position.set(-root.position.x, 0, -root.position.z);
  shiftBy(npc, root.position.x, root.position.z);
}

/** Moves `npc` by `x, z` of their rig's own units, turned with them */
function shiftBy(npc: Npc, x: number, z: number) {
  const [s, c, k] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y), npcScale * npc.widthScale];
  npc.position.x += (x * c + z * s) * k;
  npc.position.z += (-x * s + z * c) * k;
}

/** The attacker's clip a victim is held by: its pose, else its hold whilst its pose has no half, e.g. walking */
function heldKeyOf(by: Npc) {
  const { pose, attack } = by.anim;
  return by.clips[victimKeyOf(pose)] === undefined && attack.pair?.hold !== undefined ? attack.pair.hold : pose;
}

/** The victim's half of an attacker's clip */
export function victimKeyOf(key: AnimationClipKey) {
  return `${key}_victim` as AnimationClipKey;
}

const tmpRoot = new THREE.Vector3();
const tmpShift = new THREE.Vector3();
const noShift = { x: 0, z: 0 } as const;

/** The share of a taller holder's lift they rise or sink by a second */
const liftRate = 3;

/** The share of `attack_grab_drop` at which its arms let go and the victim falls */
export const dropLetGo = 0.24;
