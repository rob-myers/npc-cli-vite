import type * as THREE from "three/webgpu";
import { defaultFadeSecs, defaultIdleAnimationClipKey, duckConfig, poseConfig, uprightConfig } from "../const.npc";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";

/** Leans added over any pose, each a held frame of an additive clip, eased in or out — see `tickLean` */
export function newLean() {
  return {
    /** A stoop under a lintel: whether wanted, and how far in */
    duck: { on: false, weight: 0 },
    /** A leaning skin drawn up: how far, and by which clip (`leans.upright`) */
    upright: { weight: 0, clip: null as null | THREE.AnimationClip },
    /** Whether a leaning skin keeps the lean its clip was keyed with, drawn up by none, e.g. attacking in a clip keyed for its body */
    keyed: false,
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

  const leans = anim.npc.leans;
  const clip = leans?.upright ?? null;
  if (clip !== upright.clip) {
    if (upright.clip !== null) anim.mixer.existingAction(upright.clip)?.stop();
    Object.assign(upright, { clip, weight: 0 });
  }
  if (leans === null || clip === null) return;
  syncUprightIdle(anim, leans);
  const uprightTo = stood ? uprightShare(anim, leans) : 0;
  if (uprightTo === 0 && upright.weight === 0) return;
  upright.weight = ease(upright.weight, uprightTo, delta / defaultFadeSecs);
  hold(anim, clip, upright.weight, 0);
}

/** Their skin's idle is the upright take whilst someone is close ahead (`leans.until`), else the calm one */
function syncUprightIdle(anim: NpcAnimation, leans: NonNullable<Npc["leans"]>) {
  const { skinClips } = anim.npc;
  if (skinClips === null) return;
  const next = leans.until > anim.w.gameTime.now() ? leans.drawn : leans.calm;
  const key = defaultIdleAnimationClipKey;
  const prev = skinClips[key];
  if (prev === next) return;
  skinClips[key] = next;
  if (anim.idleClip === leans.calm || anim.idleClip === leans.drawn) anim.idleClip = next;
  if (anim.pose !== key) return;
  anim.setPose(key, { fade: poseConfig.drawInSecs, force: true });
  // out of their clips now, so `setPose` would leave it playing
  anim.mixer.existingAction(prev)?.fadeOut(poseConfig.drawInSecs);
}

/**
 * The share of the lean back to add: all of it attacking, holding someone or with someone close ahead.
 * Else `uprightConfig.moving` whilst on a shared gait, its own hunched already. None whilst the upright idle plays
 */
function uprightShare(anim: NpcAnimation, leans: NonNullable<Npc["leans"]>) {
  if (anim.pose === defaultIdleAnimationClipKey && anim.idleClip === leans.drawn) return 0;
  if (anim.lean.keyed === true) return 0;
  if (anim.attack.acting !== null) return 1;
  if (leans.until > anim.w.gameTime.now()) return 1; // someone close ahead lately, e.g. stopping or turning: `syncWallAhead`, jsh `dodgem`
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
