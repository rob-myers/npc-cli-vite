import type * as THREE from "three/webgpu";
import { defaultFadeSecs, defaultIdleAnimationClipKey, duckConfig, poseConfig, uprightConfig } from "../const.npc";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";

/** Leans added over any pose, each a held frame of an additive clip, eased in or out — see `tickLean` */
export function newLean() {
  return {
    /** A stoop under a lintel: whether wanted, and how far in */
    duck: { on: false, weight: 0 },
    /** A leaning skin drawn up: how far, and by which clip (`uprightIdle.upright`) */
    upright: { weight: 0, clip: null as null | THREE.AnimationClip },
  };
}

/** Eases each lean towards what it wants, before the mixer runs. Only whilst stood */
export function tickLean(anim: NpcAnimation, delta: number) {
  const { duck, upright } = anim.lean;
  const stood = anim.posture === "stand" && anim.crouched === false;
  const duckTo = duck.on && stood ? 1 : 0;
  if (duckTo !== 0 || duck.weight !== 0) {
    duck.weight = ease(duck.weight, duckTo, delta / duckConfig.fadeSecs);
    const clip = anim.npc.clips.duck;
    hold(anim, clip, duck.weight * duck.weight * (3 - 2 * duck.weight), clip.duration); // at its deepest
  }

  const idle = anim.npc.uprightIdle;
  const clip = idle?.upright ?? null;
  if (clip !== upright.clip) {
    if (upright.clip !== null) anim.mixer.existingAction(upright.clip)?.stop();
    Object.assign(upright, { clip, weight: 0 });
  }
  if (idle === null || clip === null) return;
  syncUprightIdle(anim, idle);
  const uprightTo = stood ? uprightShare(anim, idle) : 0;
  if (uprightTo === 0 && upright.weight === 0) return;
  upright.weight = ease(upright.weight, uprightTo, delta / defaultFadeSecs);
  hold(anim, clip, upright.weight, 0);
}

/** Their skin's idle is the upright take whilst someone is close ahead (`idle.until`), else the calm one */
function syncUprightIdle(anim: NpcAnimation, idle: NonNullable<Npc["uprightIdle"]>) {
  const { skinClips } = anim.npc;
  if (skinClips === null) return;
  const next = idle.until > anim.w.gameTime.now() ? idle.drawn : idle.calm;
  const key = defaultIdleAnimationClipKey;
  const prev = skinClips[key];
  if (prev === next) return;
  skinClips[key] = next;
  if (anim.idleClip === idle.calm || anim.idleClip === idle.drawn) anim.idleClip = next;
  if (anim.pose !== key) return;
  anim.setPose(key, { fade: poseConfig.drawInSecs, force: true });
  // out of their clips now, so `setPose` would leave it playing
  anim.mixer.existingAction(prev)?.fadeOut(poseConfig.drawInSecs);
}

/**
 * The share of the lean back to add: all of it attacking, holding someone or with someone close ahead.
 * Else `uprightConfig.moving` whilst on a shared gait, its own hunched already. None whilst the upright idle plays
 */
function uprightShare(anim: NpcAnimation, idle: NonNullable<Npc["uprightIdle"]>) {
  if (anim.pose === defaultIdleAnimationClipKey && anim.idleClip === idle.drawn) return 0;
  if (anim.attack.acting !== null) return 1;
  if (idle.until > anim.w.gameTime.now()) return 1; // someone close ahead lately, e.g. stopping or turning: `syncWallAhead`, jsh `dodgem`
  const { npc, pose } = anim;
  return anim.moving === true && npc.clips[pose] === npc.w.npc.clips[pose] ? uprightConfig.moving : 0;
}

/** Plays `clip` held at `secs`, added at `weight`, else stops it at nought */
function hold(anim: NpcAnimation, clip: THREE.AnimationClip, weight: number, secs: number) {
  const action = anim.mixer.clipAction(clip);
  if (weight === 0) return void action.stop();
  if (action.isScheduled() === false) action.play();
  action.paused = true;
  action.time = secs;
  action.setEffectiveWeight(weight);
}

/** `from` moved towards `to` by `step` at most */
function ease(from: number, to: number, step: number) {
  return from < to ? Math.min(to, from + step) : Math.max(to, from - step);
}
