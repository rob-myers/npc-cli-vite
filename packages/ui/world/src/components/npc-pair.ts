import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import { npcScale } from "../const.npc";
import type { PairAt } from "../service/victim-clips";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { pullOff } from "./npc-attack";
import { canBeShoved } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * The attacker and their victim, once the attack clips have loaded and its last attack is done, else why not.
 * To `pull`, one sat or lying is pulled off onto the floor first — see `pullOff`
 */
export async function pairOf(
  w: UseStateRef<WorldState>,
  npcKey: string,
  at: string,
  verb: string,
  { pull = false, signal }: { pull?: boolean; signal?: AbortSignal } = {},
) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error(`cannot ${verb} themself`);
  await by.anim.attack.acting; // e.g. still letting go
  if (pull) await pullOff(w, by, victim, signal); // sat or lying, off onto the floor
  if (!canBeShoved(victim)) throw Error(`not ${verb}able`);
  return [by, victim] as const;
}

/**
 * `victim` is held by `by`: off any seat, hard pinned in the crowd, set from `by` each tick — see `tickHeld`.
 * `twist` is radians they are turned from facing it, which a turn clip takes away
 */
export function attachPair(by: Npc, victim: Npc, twist = 0) {
  const { w } = victim;
  victim.rejectAll(Error("held"));
  if (w.npc.npcToDoable[victim.key] != null) w.npc.setNpcDo(victim.key, null);
  // kept in the crowd, so others steer round them, and pinned where `tickHeld` puts them
  victim.setHardPin(true);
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

/**
 * Let go at once, e.g. shot: they stand back in the crowd where they are, unless a hit of their own plays.
 * Unless to `stand`, they are left in the pose they were held in, e.g. to fall from it
 */
export function letGoAt(by: Npc, victim: Npc, stand = true) {
  letGo(by, victim);
  if (stand && victim.anim.hurt === null) victim.anim.setPose(victim.anim.restKey, { force: true });
  const near = victim.w.npc.getClosestPoly(victim.point, 0.5);
  if (near.success === true) victim.w.npc.placeNpcAt(victim, near);
  if (by.anim.hurt === null) by.anim.setPose(by.anim.restKey, { force: true });
}

/** Unpaired, the victim on `by`'s floor, their body where it was. Their hips as they were, else `null` */
/**
 * `by` takes hold of `victim` lying there by `clip`, its first frame as they lie: they turn as authored,
 * and `by` is moved so their chest stays where it lies
 */
export function attachAsLying(by: Npc, victim: Npc, clip: AnimationClipKey) {
  const chest = victim.group?.getObjectByName("chest");
  const was = chest?.getWorldPosition(new THREE.Vector3());
  victim.rotation.y = by.rotation.y + (pairAtOf(by, clip)?.turn ?? Math.PI);
  attachPair(by, victim);
  by.anim.setPose(clip, { force: true, fade: 0.2 });
  victim.anim.setPose(victimKeyOf(clip), { force: true, fade: 0 });
  tickHeld(victim.anim, 0);
  victim.anim.poseNow();
  victim.group?.updateMatrixWorld(true);
  const now = chest?.getWorldPosition(tmpRoot);
  if (was !== undefined && now !== undefined) by.position.add(was.sub(now).setY(0));
  tickHeld(victim.anim, 0);
}

/** `by` lets go of `victim`, who stays as they are, e.g. hauled into a portal's dark. Returns where their hips were */
export function letGo(by: Npc, victim: Npc) {
  by.anim.attack.pair = victim.anim.attack.pair = null;
  victim.setHardPin(false);
  const before = victim.group?.getObjectByName("hips")?.getWorldPosition(new THREE.Vector3()) ?? null;
  const top = victim.group?.getObjectByName("skeleton-root")?.parent;
  if (top != null) {
    shiftBy(victim, top.position.x, top.position.z); // undoes `centreHeld`
    top.position.set(0, 0, 0);
  }
  victim.position.y = by.position.y;
  return before;
}

/**
 * `victim`, just held, eases into their place in `clip` over `secs` of game time, rather than at once.
 * Kept in `by`'s frame, so they follow it meanwhile. Unless `turns`, their facing is left to the clip
 */
export function settlePair(by: Npc, victim: Npc, clip: AnimationClipKey, secs: number, turns = true) {
  const pair = victim.anim.attack.pair;
  const at = pairAtOf(by, clip);
  if (pair?.with !== by || at === null) return;
  const ry = by.rotation.y;
  const [s, c] = [Math.sin(ry), Math.cos(ry)];
  const dx = victim.position.x - (by.position.x + at.x * c + at.z * s);
  const dz = victim.position.z - (by.position.z - at.x * s + at.z * c);
  const turn = turns ? deltaAngle(ry + at.turn, victim.rotation.y) : 0;
  pair.settle = { x: dx * c - dz * s, z: dx * s + dz * c, turn, from: victim.w.gameTime.now(), secs };
}

/** Where `victim` rests in `by`'s frame by `clip`'s victim half, in world units */
export function pairAtOf(by: Npc, clip: AnimationClipKey) {
  const at = by.clips[victimKeyOf(clip)]?.userData.pairAt as undefined | PairAt;
  const scale = npcScale * by.widthScale;
  return at === undefined ? null : { x: at.x * scale, z: at.z * scale, turn: at.turn };
}

/** Held: placed in their holder's frame by `pairAt`, their half of its clip in step with it. Before their mixer runs */
export function tickHeld(anim: NpcAnimation, delta: number) {
  const pair = anim.attack.pair;
  if (pair?.role !== "victim") return;
  const { npc } = anim;
  const by = pair.with;
  const key = by.anim.pose;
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
  if (pair.settle !== undefined) settleBy(npc, pair, c, s);
  if (anim.pose !== half) anim.setPose(half, { force: true });
  const theirs = by.anim.mixer.existingAction(by.clips[key]);
  const ours = anim.mixer.existingAction(npc.clips[half]);
  if (ours !== null) [ours.time, ours.paused] = theirs?.isRunning() ? [theirs.time, true] : [ours.time, false];
  // falling, they slide clear of walls as they go down
  if (pair.lie !== undefined) npc.position.add(tmpRoot.set(pair.lie.x * fell, 0, pair.lie.y * fell));
}

/** What is left of their settling into place, eased, in their holder's frame `c` and `s` */
function settleBy(npc: Npc, pair: NonNullable<NpcAnimation["attack"]["pair"]>, c: number, s: number) {
  const settle = pair.settle;
  if (settle === undefined) return;
  const u = Math.min(1, (npc.w.gameTime.now() - settle.from) / settle.secs);
  const left = 1 - u * u * (3 - 2 * u);
  npc.position.x += (settle.x * c + settle.z * s) * left;
  npc.position.z += (-settle.x * s + settle.z * c) * left;
  npc.rotation.y += settle.turn * left;
  if (u >= 1) delete pair.settle;
}

/** How far up they are held, `0` to `1`: lifted by a seize (`_stand`), lowered by a drop (`fell`) or release */
function raised(anim: NpcAnimation, fell: number) {
  const { pose } = anim;
  if (pose.endsWith("_turn_victim") || pose.endsWith("_turn_mirror_victim")) return 0;
  if (pose.endsWith("_stand_victim")) return easedThrough(anim, 0.3, 1);
  if (pose.endsWith("_drop_victim")) return 1 - fell;
  if (pose.endsWith("_release_victim")) return 1 - easedThrough(anim, 0.1, 0.45);
  return 1;
}

/** How far through their fall from its let-go they are: `0` before, `1` lain */
function fallen(anim: NpcAnimation) {
  return anim.pose.endsWith("_drop_victim") ? easedThrough(anim, dropLetGo, 1) : 0;
}

/** Radians of `twist` still to go: yanked round in the middle of their turn clip, none after */
function twistLeft(anim: NpcAnimation, twist: number) {
  const turning = anim.pose.endsWith("_turn_victim") || anim.pose.endsWith("_turn_mirror_victim");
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
  if (pair?.role !== "victim" || pairAtOf(pair.with, pair.with.anim.pose) === null) return; // not placed afresh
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

/** The victim's half of an attacker's clip */
export function victimKeyOf(key: AnimationClipKey) {
  return `${key}_victim` as AnimationClipKey;
}

const tmpRoot = new THREE.Vector3();

/** The share of a taller holder's lift they rise or sink by a second */
const liftRate = 3;

/** The share of a drop (`_drop`) at which its arms let go and the victim falls */
export const dropLetGo = 0.24;
