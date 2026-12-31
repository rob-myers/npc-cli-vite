import type * as THREE from "three/webgpu";
import {
  defaultFadeSecs,
  defaultIdleAnimationClipKey,
  duckConfig,
  poseConfig,
  squeezeConfig,
  uprightConfig,
  wallLeanConfig,
} from "../const.npc";
import { uprightClip } from "../service/clips";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";

/** Leans added over any pose, each a held frame of an additive clip, eased in or out — see `tickLean` */
export function newLean() {
  return {
    /** A stoop under a lintel: whether wanted, and how far in */
    duck: { on: false, weight: 0 },
    /** A leaning skin drawn up: how far, and by which clip (`leans.upright`) */
    upright: { weight: 0, clip: null as null | THREE.AnimationClip },
    /** Leant from someone close beside them: `-1` for on their left, `1` their right */
    beside: 0,
    /** Drawn in by a wall ahead: whether wanted, and how far */
    wall: { on: false, weight: 0 },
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
    hold(anim, anim.npc.clips.duck, smooth(duck.weight));
  }

  if (anim.npc.hidden !== true) {
    tickBeside(anim, delta, stood);
    tickWall(anim, delta, stood);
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

/**
 * Draws in the shared walk, as much as it shows, by a wall square ahead which stops them (`setNearWall`).
 * Let go, it is kept until they are at rest. A leaning skin is drawn up instead
 */
function tickWall(anim: NpcAnimation, delta: number, stood: boolean) {
  const { wall } = anim.lean;
  const { near, room, stops } = anim.wall;
  if (room !== Infinity) wall.on = stops && near === "ahead" && room < wallLeanConfig.room;
  else if (anim.moving === false) wall.on = false;
  if (wall.on === false && wall.weight === 0) return; // nearly always
  const { leans, clips, w } = anim.npc;
  const { walk, breathe } = w.npc.clips;
  const wanted = wall.on && stood && leans === null && clips.walk === walk;
  wall.weight = ease(wall.weight, wanted ? 1 : 0, delta / wallLeanConfig.fadeSecs);
  const action = anim.mixer.clipAction(walk);
  const shown = action.isScheduled() ? action.getEffectiveWeight() : 0;
  hold(anim, uprightClip(walk, breathe, wallLeanConfig.back), smooth(wall.weight) * shown, action.time);
}

/** Leans them from anyone stood close on one side. Not between two, nor aiming */
function tickBeside(anim: NpcAnimation, delta: number, stood: boolean) {
  const { attack, lean, npc, upper } = anim;
  const aiming = upper.target === 1 && upper.key === poseConfig.poses.aim.upper;
  const free = stood && !aiming && attack.acting === null && attack.pair === null;
  const others = free ? npc.w.npc.near.beside(npc.key, npc.agentRadius + squeezeConfig.within) : [];
  let [left, right] = [0, 0];
  for (const { npc: other, dist } of others) {
    const [dx, dz] = [other.position.x - npc.position.x, other.position.z - npc.position.z];
    const across = dx * Math.cos(npc.rotation.y) - dz * Math.sin(npc.rotation.y);
    if (other.anim.posture !== "stand" || Math.abs(across) < dist * Math.SQRT1_2) continue; // ahead or behind
    if (across < 0) left = -1;
    else right = 1;
  }
  if (lean.beside === 0 && left + right === 0) return; // nearly always
  lean.beside = ease(lean.beside, left + right, delta / squeezeConfig.fadeSecs);
  hold(anim, npc.clips.squeeze_left, smooth(Math.max(0, -lean.beside)));
  hold(anim, npc.clips.squeeze_right, smooth(Math.max(0, lean.beside)));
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

/** Plays `clip` held at `secs`, else its end, added at `weight`, else stops it at nought */
export function hold(anim: NpcAnimation, clip: THREE.AnimationClip, weight: number, secs = clip.duration) {
  const action = anim.mixer.clipAction(clip);
  if (weight === 0) return void action.stop();
  if (action.isScheduled() === false) action.play();
  action.paused = true;
  action.time = secs;
  action.setEffectiveWeight(weight);
}

/** `from` moved towards `to` by `step` at most */
export function ease(from: number, to: number, step: number) {
  return from < to ? Math.min(to, from + step) : Math.max(to, from - step);
}

/** Smoothstep of `t` from `0` to `1` */
export const smooth = (t: number) => t * t * (3 - 2 * t);
