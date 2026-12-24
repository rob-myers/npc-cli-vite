import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { deathConfig, throwConfig } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { bodyOver, stepTo } from "./npc-attack";
import { type Fall, seatTopple } from "./npc-fall";
import { glide, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/** Where `by` walks to stand at a spot beside its victim, and how far. Else `null` */
type WalkTo = (at: Geom.VectJson) => null | { walk: Geom.VectJson; length: number };

/**
 * How `by` shoves sat `victim` off their seat: standing opposite the way they fall, off their back or a side, where they have room.
 * The way whose far side is nearest it first. Else `null`
 */
export function planShove(by: Npc, victim: Npc, walkTo: WalkTo): null | ThrowPlan {
  const c = victim.point;
  const ry = victim.rotation.y;
  const toBy = unit({ x: by.position.x - c.x, y: by.position.z - c.y });
  /** Their right is `(cos, -sin)` of their turn */
  const right = { x: Math.cos(ry), y: -Math.sin(ry) };
  const back = { x: Math.sin(ry), y: Math.cos(ry) };
  const near = (d: Geom.VectJson) => d.x * toBy.x + d.y * toBy.y;
  const { clips, throwGap } = throwConfig;
  for (const dir of [back, right, { x: -right.x, y: -right.y }].sort((a, b) => near(a) - near(b))) {
    const way = dir === back ? "back" : "side";
    const spot = fallFrom(victim, dir, -throwGap[way], walkTo);
    if (spot === null) continue;
    // its side clip takes their right shoulder, so they fall to their left
    const mirror = way === "side" && dir.x * right.x + dir.y * right.y >= 0;
    const clip = way === "back" ? clips.shove.back : mirror ? clips.shove.sideMirror : clips.shove.side;
    return { kind: "shove", by, victim, dir, clip, ...spot };
  }
  return null;
}

/**
 * How `by` pulls sat `victim` off their seat onto their back: standing behind them exactly as keyed, so its hands meet them,
 * with room to step clear onto the navmesh. Else `null`
 */
export function planPull(w: UseStateRef<WorldState>, by: Npc, victim: Npc, walkTo: WalkTo): null | ThrowPlan {
  const c = victim.point;
  const dir = { x: Math.sin(victim.rotation.y), y: Math.cos(victim.rotation.y) };
  const { pullGap, pullStep, pullSlack, clips } = throwConfig;
  const stand = { x: c.x + dir.x * pullGap, y: c.y + dir.y * pullGap };
  if (meshPoint(w, steppedTo(stand, { x: -dir.x, y: -dir.y }, pullStep)) === null) return null; // nowhere to step clear
  const spot = fallFrom(victim, dir, pullGap, walkTo);
  if (spot === null || Math.hypot(spot.walk.x - stand.x, spot.walk.y - stand.y) > pullSlack) return null; // its hands would miss
  return { kind: "pull", by, victim, dir, clip: clips.pull, ...spot };
}

/** How `by` pulls `victim` off, sat or stood, its hands on their near side, then fades them to stand before it. Else `null` */
export function planFade(by: Npc, victim: Npc, walkTo: WalkTo): null | ThrowPlan {
  const c = victim.point;
  const ry = victim.rotation.y;
  const right = { x: Math.cos(ry), y: -Math.sin(ry) };
  const { pullReach, pullBody } = throwConfig;
  let best = null as null | (ThrowPlan & { length: number });
  for (let k = 0; k < pullTries; k++) {
    const a = (k / pullTries) * 2 * Math.PI;
    const dir = { x: Math.sin(a), y: Math.cos(a) };
    const sideOn = Math.abs(dir.x * right.x + dir.y * right.y);
    const gap = pullReach + pullBody.front + (pullBody.side - pullBody.front) * sideOn;
    const stand = { x: c.x + dir.x * gap, y: c.y + dir.y * gap };
    const reached = walkTo(stand);
    if (reached === null || (best !== null && reached.length >= best.length)) continue;
    // its hands at a shoulder's height, sat or stood
    best = {
      kind: "fade",
      by,
      victim,
      dir,
      stand,
      walk: reached.walk,
      clip: throwConfig.clips.fade,
      fall: null,
      length: reached.length,
    };
  }
  return best;
}

/**
 * Their topple off their seat along `dir`, fitted now before it stands in their way, and where it stands `gap` along it, walked to.
 * Else `null` where they have no room to fall, or it cannot get there
 */
function fallFrom(victim: Npc, dir: Geom.VectJson, gap: number, walkTo: WalkTo) {
  const fall = seatTopple(victim.anim, new THREE.Vector3(dir.x, 0, dir.y));
  if (fall === null) return null;
  const stand = { x: victim.point.x + dir.x * gap, y: victim.point.y + dir.y * gap };
  const reached = walkTo(stand);
  return reached === null ? null : { stand, walk: reached.walk, fall };
}

/**
 * `p.by` walks up beside `p.victim` and shoves or pulls them off their seat, falling as a deck does (`outcome`), up again at once.
 * Else it pulls them off, and they fade to stand before it, facing it. Whether it did: else they got up first, `still` false.
 * `onStand` is told where they will stand once it has let go of `p.by`, which it may then move: as they start to get up, else as its pull ends
 */
export async function throwOff(
  w: UseStateRef<WorldState>,
  p: ThrowPlan,
  still: () => boolean,
  signal?: AbortSignal,
  onStand?: (at: Geom.VectJson) => void,
  outcome: "decked" | "kill" = "decked",
) {
  const { by, victim, walk, stand } = p;
  /** Where they appear, found first: no room fails before it takes hold */
  const fadeAt = p.kind === "fade" ? fadeSpotOf(w, by, stand, victim) : null;
  /** The pull sweeps towards where they appear: to its left, else its mirror to its right */
  const clip = fadeAt !== null && onRightOf(stand, victim, fadeAt) ? throwConfig.clips.fadeRight : p.clip;
  // within reach already, it walks nowhere: it glides the rest as it takes hold
  if (by.distanceTo(walk) > throwConfig.walkSlack)
    await w.e.move({ npcKey: by.key, to: walk }).catch((e) => {
      if (signal?.aborted === true) throw e; // else stopped short, near enough
    });
  signal?.throwIfAborted();
  if (!still()) return false;
  if (by.distanceTo(walk) > throwConfig.walkSlack) throw Error(`${by.key}: out of reach of ${victim.key}`);
  if (by.isMoving()) by.anim.startIdle({ force: true });
  w.npc.clearMomentum(by);
  w.guns?.stow(by.key); // both hands to them
  if (w.e.isPsiRaised(by.key)) w.e.setPsi(false, by.key);
  const toThem = unit({ x: victim.position.x - stand.x, y: victim.position.z - stand.y });
  const [faded, pulled] = [p.kind === "fade", p.kind === "pull"];
  /** Told once it has let go of `by`, so whatever `onStand` starts never moves `by` alongside it */
  let letGo = () => {};
  const free = new Promise<void>((resolve) => (letGo = resolve));
  const tell = onStand === undefined ? undefined : (at: Geom.VectJson) => void free.then(() => onStand(at));
  /** Thrown, their fall from its shove on. Else their fade */
  let done = null as null | Promise<void>;
  try {
    const contact = Math.hypot(stand.x - victim.position.x, stand.y - victim.position.z);
    // it glides in whilst its clip leans in, so its hands land as it arrives
    by.anim.setPose(clip, { force: true });
    await glide(w, by, victim, contact, throwConfig.reachSecs[faded ? "fade" : "throw"], signal, toThem);
    /** It faces them: an npc's ahead is `(-sin, -cos)` of its turn */
    [by.position.x, by.position.z, by.rotation.y] = [stand.x, stand.y, Math.atan2(-toThem.x, -toThem.y)];
    await untilClipAt(w, by, clip, faded ? throwConfig.pullAt : throwConfig.throwAt, signal);
    done =
      fadeAt !== null
        ? victim.fadeSpawn({ at: fadeAt, angle: Math.atan2(fadeAt.x - stand.x, fadeAt.y - stand.y) })
        : p.fall !== null
          ? throwDown(w, victim, p.dir, p.fall, outcome, tell)
          : null;
    // its hands follow them as they go, then it recovers. Stepping clear, its shadow and ring follow its body
    const follow = pulled ? () => bodyOver(by, (by.anim.bodyAt ??= new THREE.Vector3())) : undefined;
    await untilClipAt(w, by, clip, by.clips[clip].duration, signal, follow).catch(() => {});
    by.anim.bodyAt = null;
    if (fadeAt !== null) tell?.(fadeAt); // whilst they fade in
    if (pulled) {
      // where its clip stepped it, at once, from where it took hold facing them: so nothing moves as its rest takes over
      const at = steppedTo(stand, toThem, throwConfig.pullStep);
      by.anim.setPose(by.anim.restKey, { fade: 0 });
      by.anim.mixer.update(0); // its rest written now, else a frame shows its clip's step on top of its new place
      [by.position.x, by.position.z] = [at.x, at.y];
      by.rotation.y += throwConfig.pullStep.turn;
      by.anim.face.target = by.rotation.y; // else it would turn back
      // its agent too, as each pinned tick would: let go first, it would walk back to where it held them
      if (by.agent !== null) [by.agent.position[0], by.agent.position[2]] = [at.x, at.y];
    } else {
      by.anim.setPose(by.anim.restKey, { fade: 0.3 }); // let go
      // back onto the navmesh it glided off, eased: let go off it, the crowd would snap it back
      await stepTo(w, by, walk, throwConfig.glideSecs);
    }
  } finally {
    unpin(w, by); // the glide pins it
    letGo();
  }
  await done;
  return true;
}

/** Knocked off their seat along `dir` by `fall` as a shot does, decked else killed. Decked, straight up: done once up. `onStand` as they start to rise */
async function throwDown(
  w: UseStateRef<WorldState>,
  victim: Npc,
  dir: Geom.VectJson,
  fall: Fall,
  outcome: "decked" | "kill",
  onStand?: (at: Geom.VectJson) => void,
) {
  const at = victim.group?.getObjectByName("chest")?.getWorldPosition(new THREE.Vector3());
  victim.anim.setHurt(fall.key, {
    part: "chest",
    at: at ?? victim.position.clone(),
    dir: new THREE.Vector3(dir.x, 0, dir.y),
    outcome,
    death: { key: fall.key, fall }, // as planned, whoever stands there now
  });
  if (outcome === "kill") return;
  // up as they land, waking at once
  if (victim.anim.attack.downed !== null) victim.anim.attack.downed.rise = -deathConfig.wake.secs;
  while (victim.anim.attack.downed !== null) await w.npc.nextTick();
  onStand?.(victim.point);
  while (victim.anim.hurt !== null) await w.npc.nextTick();
}

/**
 * Where they appear, pulled off their seat by `by` stood `from`: where its pull ends, ahead of it and to a side,
 * on the navmesh. Never closer to it than the crowd keeps them
 */
function fadeSpotOf(w: UseStateRef<WorldState>, by: Npc, from: Geom.VectJson, victim: Npc) {
  const { fadeAhead, fadeAside } = throwConfig;
  const clear = by.agentRadius + victim.agentRadius;
  const ahead = unit({ x: victim.position.x - from.x, y: victim.position.z - from.y });
  /** Its right is `(-z, x)` of its ahead */
  const right = { x: -ahead.y, y: ahead.x };
  for (const along of fadeAhead)
    for (const aside of fadeAside)
      for (const side of [-1, 1]) {
        const p = meshPoint(w, {
          x: from.x + ahead.x * along + right.x * aside * side,
          y: from.y + ahead.y * along + right.y * aside * side,
        });
        if (p !== null && Math.hypot(p.x - from.x, p.y - from.y) >= clear) return p;
      }
  throw Error(`${by.key}: no room to pull ${victim.key} to`);
}

/** Until `clip` has played `secs`, or `npc` plays another. `each` runs after each tick */
async function untilClipAt(
  w: UseStateRef<WorldState>,
  npc: Npc,
  clip: AnimationClipKey,
  secs: number,
  signal?: AbortSignal,
  each?: () => void,
) {
  const action = npc.anim.mixer.existingAction(npc.clips[clip]);
  while (npc.anim.pose === clip && action !== null && action.time < secs) {
    signal?.throwIfAborted();
    await w.npc.nextTick();
    each?.();
  }
}

/** Whether `at` is to the right of one stood `from`, facing `victim`: its right is `(-z, x)` of its ahead */
function onRightOf(from: Geom.VectJson, victim: Npc, at: Geom.VectJson) {
  const [ax, az] = [victim.position.x - from.x, victim.position.z - from.y];
  return (at.x - from.x) * -az + (at.y - from.y) * ax > 0;
}

/** Where one stood `from`, facing unit `ahead`, steps by `step`: `x` to its right, `z` back. Its right is `(-z, x)` of its ahead */
function steppedTo(from: Geom.VectJson, ahead: Geom.VectJson, step: { x: number; z: number }) {
  return { x: from.x - ahead.y * step.x - ahead.x * step.z, y: from.y + ahead.x * step.x - ahead.y * step.z };
}

/** The navmesh's point at `at`, within `meshSlack` across the floor. Else `null` */
function meshPoint(w: UseStateRef<WorldState>, at: Geom.VectJson) {
  const near = w.npc.getClosestPoly(at, 0.1);
  if (!near.success) return null;
  const p = { x: near.position[0], y: near.position[2] };
  return Math.hypot(p.x - at.x, p.y - at.y) < meshSlack ? p : null;
}

function unit(v: Geom.VectJson) {
  const d = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / d, y: v.y / d };
}

export type ThrowPlan = {
  /** Shoved or pulled off, falling, else faded off */
  kind: "shove" | "pull" | "fade";
  by: Npc;
  victim: Npc;
  /** Shoved or pulled, the way they fall. Faded, from them to where it stands */
  dir: Geom.VectJson;
  stand: Geom.VectJson;
  walk: Geom.VectJson;
  clip: AnimationClipKey;
  /** Shoved or pulled, their topple as fitted when planned. Else `null` */
  fall: null | Fall;
};

/** Ways round them it tries to stand, to pull them off */
const pullTries = 12;

/** Metres across the floor a point may be from the navmesh's, and still be on it */
const meshSlack = 0.05;
