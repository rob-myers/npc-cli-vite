import * as THREE from "three/webgpu";
import { defaultIdleAnimationClipKey, idleConfig } from "../const.npc";
import { addedClip } from "../service/clips";
import type { NpcAnimation } from "./npc-animation";
import { ease, hold, smooth } from "./npc-lean";

/** What a stood idle adds to `breathe`: glances, weight onto one hip, and deep breaths, by chance or after a run. See `idleConfig` */
export const newIdle = () => ({
  /** `secs` till the next change. The head's `yaw` and `pitch` go to `toYaw` and `toPitch`, at `speed` and `pitchSpeed` */
  glance: { on: false, away: false, secs: 2, yaw: 0, pitch: 0, toYaw: 0, toPitch: 0, speed: 0, pitchSpeed: 0 },
  /** The hip their weight is on, `1` their right, eased in by `weight` */
  shift: { side: 1, on: false, secs: 5, weight: 0 },
  /** Growing winded by chance, `secs` till the next change */
  deepen: { on: false, secs: 15 },
  /** How out of breath they are, and how far it shows, `0` to `1` */
  winded: 0,
  deep: 0,
});

/** Afresh, all it adds gone at once, e.g. respawned: so a lockstep replay draws its chances on the same steps */
export function resetIdle(anim: NpcAnimation) {
  const { breathe_deep, breathe_shift, breathe_shift_left } = anim.npc.w.npc.clips;
  for (const clip of [breathe_deep, breathe_shift, breathe_shift_left]) hold(anim, overBreathe(anim, clip), 0);
  anim.idle = newIdle();
}

/** Before the mixer runs. Its chances are drawn whether or not they are seen, so lockstep's agree */
export function tickIdle(anim: NpcAnimation, delta: number) {
  if (anim.idle?.deepen === undefined) resetIdle(anim); // from before a hot reload
  const { idle, npc } = anim;
  const { shift, deepen } = idle;
  const { breathe } = npc.w.npc.clips;
  /** Stood at rest in the shared idle, not a skin's own */
  const calm =
    anim.pose === defaultIdleAnimationClipKey &&
    npc.clips[anim.pose] === breathe &&
    anim.moving === false &&
    anim.dead === false &&
    anim.hurt === null &&
    anim.attack.acting === null &&
    anim.attack.pair === null;

  /** Unseen, the clips wait, though not under an arm's pose: they would move a raised gun */
  const shown = npc.hidden !== true || anim.upper.key !== null;

  tickGlance(anim, delta, calm); // seen or not: sight is taken from the head

  const { winded, endSecs } = idleConfig;
  if (calm) tickChance(anim, deepen, idleConfig.deepen, delta);
  const tiring = anim.running || (calm && deepen.on);
  idle.winded = ease(idle.winded, tiring ? 1 : 0, delta / (tiring ? winded.runSecs : winded.restSecs));
  const deepTo = calm ? smooth(idle.winded) : 0;
  if (deepTo !== 0 || idle.deep !== 0) {
    idle.deep = ease(idle.deep, deepTo, delta / endSecs);
    const action = anim.mixer.clipAction(overBreathe(anim, npc.w.npc.clips.breathe_deep));
    if (idle.deep === 0 || shown === false) action.stop();
    else {
      if (action.isScheduled() === false) action.play();
      action.timeScale = 1 + winded.faster * idle.winded;
      action.setEffectiveWeight(idle.deep);
    }
  }

  if (calm && tickChance(anim, shift, idleConfig.shift, delta) && shift.weight === 0)
    shift.side = anim.w.gameTime.random() < 0.5 ? 1 : -1;
  const shiftTo = calm && shift.on ? 1 : 0;
  if (shiftTo === 0 && shift.weight === 0) return;
  shift.weight = ease(shift.weight, shiftTo, delta / (calm ? idleConfig.shift.easeSecs : endSecs));
  const { breathe_shift, breathe_shift_left } = npc.w.npc.clips;
  const clip = overBreathe(anim, shift.side === 1 ? breathe_shift : breathe_shift_left);
  hold(anim, clip, shown ? smooth(shift.weight) : 0, idleConfig.shift.at);
}

/** Picks where they glance and when, and eases the head there: not whilst anything else has the head */
function tickGlance(anim: NpcAnimation, delta: number, calm: boolean) {
  const { glance } = anim.idle;
  const { every, holdSecs, yaw, pitch, again, rate } = idleConfig.glance;
  const free =
    calm &&
    anim.upper.key === null &&
    anim.upperLeft.key === null &&
    anim.turn.target === 0 &&
    anim.face.turn === null &&
    anim.talking.secs === 0 &&
    anim.npc.looking?.inForce !== true;
  if (free === false) {
    if (glance.away) Object.assign(glance, { away: false, toYaw: 0, toPitch: 0, secs: between(anim, every) });
  } else if ((glance.secs -= delta) <= 0) {
    glance.away = glance.away === false || anim.w.gameTime.random() < again;
    /** Another glance goes to the other side */
    const side = glance.toYaw !== 0 ? -Math.sign(glance.toYaw) : anim.w.gameTime.random() < 0.5 ? 1 : -1;
    glance.toYaw = glance.away ? side * between(anim, yaw) : 0;
    glance.toPitch = glance.away ? between(anim, pitch) : 0;
    glance.secs = between(anim, glance.away ? holdSecs : every);
  }
  if (glance.away) glance.on = true;
  if (glance.on === false) return;
  // critically damped, so it starts and lands softly
  const step = Math.min(delta, 0.05);
  glance.speed += (rate * rate * (glance.toYaw - glance.yaw) - 2 * rate * glance.speed) * step;
  glance.pitchSpeed += (rate * rate * (glance.toPitch - glance.pitch) - 2 * rate * glance.pitchSpeed) * step;
  glance.yaw += glance.speed * step;
  glance.pitch += glance.pitchSpeed * step;
  const rested = Math.abs(glance.yaw) + Math.abs(glance.pitch) + Math.abs(glance.speed) < 1e-3;
  if (glance.away === false && rested) Object.assign(glance, { on: false, yaw: 0, pitch: 0, speed: 0, pitchSpeed: 0 });
}

/** Adds their glance to the head's `q`, over its pose */
export function turnHeadGlance({ idle: { glance } }: NpcAnimation, q: THREE.Quaternion) {
  q.premultiply(tmpQuat.setFromAxisAngle(yAxis, glance.yaw));
  q.multiply(tmpQuat.setFromAxisAngle(xAxis, glance.pitch));
}

/** `clip` as added over `breathe` */
function overBreathe({ npc: { w } }: NpcAnimation, clip: THREE.AnimationClip) {
  const { breathe, breathe_deep, breathe_shift_left } = w.npc.clips;
  if (w.npc.gltf === null) return clip;
  const as = clip === breathe_deep ? "upper" : clip === breathe_shift_left ? "mirrored" : undefined;
  return addedClip(clip, breathe, w.npc.gltf.scene, as);
}

/** Turns `chance` on or off once its time is up. Returns whether it just came on */
function tickChance(
  anim: NpcAnimation,
  chance: { on: boolean; secs: number },
  { every, holdSecs }: Record<"every" | "holdSecs", readonly [number, number]>,
  delta: number,
) {
  if ((chance.secs -= delta) > 0) return false;
  chance.on = !chance.on;
  chance.secs = between(anim, chance.on ? holdSecs : every);
  return chance.on;
}

/** By chance between `least` and `most`, seeded in lockstep */
const between = (anim: NpcAnimation, [least, most]: readonly [number, number]) =>
  least + (most - least) * anim.w.gameTime.random();

const tmpQuat = new THREE.Quaternion();
const xAxis = new THREE.Vector3(1, 0, 0);
const yAxis = new THREE.Vector3(0, 1, 0);
