import * as THREE from "three/webgpu";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { dieClips, hipsOffset, tickFall } from "./npc-fall";
import { removeCorpseCollider } from "./npc-over-body";

/**
 * Dead as restored, e.g. from a save: held at the end of `clip`. A fall lies over where the npc stands,
 * out of the crowd, its corpse's sensor put back
 */
export function restoreDead(anim: NpcAnimation, clip: AnimationClipKey) {
  const { npc } = anim;
  const { duration } = npc.clips[clip];
  anim.dead = true;
  anim.hurt = { key: clip, secs: duration, next: null };
  anim.setPose(clip, { force: true, fade: 0 });
  npc.setLabelYShift(npc.labelShift ?? npc.labelYShiftUniform.value); // lain already, so no glide
  const hips = npc.group?.getObjectByName("hips");
  const action = anim.mixer.existingAction(npc.clips[clip]);
  if (dieClips.has(clip) && hips !== undefined && action !== null) {
    anim.w.npc.removeAgents([npc], { keepPhysics: true });
    action.time = 0;
    anim.mixer.update(0);
    const from = hipsOffset(anim, hips, new THREE.Vector2());
    action.time = duration;
    anim.mixer.update(0);
    const travel = hipsOffset(anim, hips, new THREE.Vector2()).sub(from);
    const start = new THREE.Vector2(npc.position.x - travel.x, npc.position.z - travel.y);
    const [shift, wrote] = [new THREE.Vector2(), new THREE.Vector3(Number.NaN)];
    anim.fall = { start, from, shift, hips, ry: npc.rotation.y, turn: 0, wrote, landed: true };
    tickFall(anim);
  }
  anim.holdStill();
  anim.w.r3f?.invalidate();
}

/**
 * Laid down at the end of fall `clip`, turned `turn` more, their hips kept where they are, e.g. pounded into the floor.
 * Dead, else decked: they come round `rise` seconds later
 */
export function layDown(npc: Npc, clip: AnimationClipKey, { dead, rise, turn = 0 }: LayDownOpts) {
  const { anim } = npc;
  const hips = npc.group?.getObjectByName("hips");
  npc.group?.updateMatrixWorld(true);
  const was = hips?.getWorldPosition(new THREE.Vector3());
  npc.rotation.y += turn;
  restoreDead(anim, clip);
  if (!dead) {
    anim.dead = false;
    anim.attack.downed = { until: anim.w.gameTime.now() + rise, rise };
    anim.setEyes("shut");
  }
  if (hips === undefined || was === undefined || anim.fall == null) return;
  npc.group?.updateMatrixWorld(true);
  const now = hips.getWorldPosition(new THREE.Vector3());
  const [dx, dz] = [was.x - now.x, was.z - now.z];
  npc.position.x += dx;
  npc.position.z += dz;
  anim.fall.start.x += dx;
  anim.fall.start.y += dz; // the root, carried already, moves with them
  removeCorpseCollider(anim); // made where they lay before the shift
  anim.holdPose();
  anim.w.r3f?.invalidate();
}

type LayDownOpts = {
  dead: boolean;
  /** Seconds the decked lie before they come round */
  rise: number;
  /** Radians turned from their facing, to lie as their body already does */
  turn?: number;
};
