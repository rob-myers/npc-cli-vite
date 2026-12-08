import * as THREE from "three/webgpu";
import type { AnimationClipKey } from "./NPCs";
import type { NpcAnimation } from "./npc-animation";
import { dieClips, hipsOffset, tickFall } from "./npc-fall";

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
