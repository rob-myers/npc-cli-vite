import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { deathConfig, throwConfig } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { stepTo } from "./npc-attack";
import { seatTopple } from "./npc-fall";
import { glide, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * Sat with no proven hold, how `by` gets `victim` off their seat: thrown off its back or a side, nearest it first, where
 * they have room to fall. Else pulled off, fading to stand before it. `walkTo` gives its walk to a spot. Else `null`
 */
export function planThrow(
  by: Npc,
  victim: Npc,
  walkTo: (at: Geom.VectJson) => null | { walk: Geom.VectJson; length: number },
): null | ThrowPlan {
  const c = victim.point;
  const ry = victim.rotation.y;
  const toBy = unit({ x: by.position.x - c.x, y: by.position.z - c.y });
  /** Their back, then their sides: their right is `(cos, -sin)` of their turn */
  const ways = [
    { x: Math.sin(ry), y: Math.cos(ry) },
    { x: Math.cos(ry), y: -Math.sin(ry) },
    { x: -Math.cos(ry), y: Math.sin(ry) },
  ].sort((a, b) => b.x * toBy.x + b.y * toBy.y - (a.x * toBy.x + a.y * toBy.y));
  const { ahead, aside, pullReach, pullBody } = throwConfig;
  for (const [i, dir] of ways.entries()) {
    if (seatTopple(victim.anim, new THREE.Vector3(dir.x, 0, dir.y)) === null) continue; // no room to fall that way
    const back = i === ways.findIndex((d) => d.x === Math.sin(ry) && d.y === Math.cos(ry));
    let best = null as null | (ThrowPlan & { length: number });
    for (const side of [1, -1]) {
      const stand = { x: c.x + dir.x * ahead - dir.y * aside * side, y: c.y + dir.y * ahead + dir.x * aside * side };
      const reached = walkTo(stand);
      if (reached === null || (best !== null && reached.length >= best.length)) continue;
      const clip = back ? throwConfig.clips.back : throwConfig.clips.side;
      best = { kind: "throw", by, victim, dir, stand, walk: reached.walk, clip, length: reached.length };
    }
    if (best !== null) return best;
  }
  // no room to fall: pulled off from wherever it may stand, its hands on their near side, they fade to stand before it
  const right = { x: Math.cos(ry), y: -Math.sin(ry) };
  let best = null as null | (ThrowPlan & { length: number });
  for (let k = 0; k < pullTries; k++) {
    const a = (k / pullTries) * 2 * Math.PI;
    const dir = { x: Math.sin(a), y: Math.cos(a) };
    const sideOn = Math.abs(dir.x * right.x + dir.y * right.y);
    const gap = pullReach + pullBody.front + (pullBody.side - pullBody.front) * sideOn;
    const stand = { x: c.x + dir.x * gap, y: c.y + dir.y * gap };
    const reached = walkTo(stand);
    if (reached === null || (best !== null && reached.length >= best.length)) continue;
    const clip = throwConfig.clips.pull;
    best = { kind: "fade", by, victim, dir, stand, walk: reached.walk, clip, length: reached.length };
  }
  return best;
}

/**
 * `p.by` walks up beside `p.victim` and throws them off their seat, falling as a deck does, up again at once.
 * Else it pulls them off, and they fade to stand before it, facing it. Whether it did: else they got up first, `still` false.
 * `onStand` is told where they will stand as soon as it is known: as they start to get up, else as its pull ends
 */
export async function throwOff(
  w: UseStateRef<WorldState>,
  p: ThrowPlan,
  still: () => boolean,
  signal?: AbortSignal,
  onStand?: (at: Geom.VectJson) => void,
) {
  const { by, victim, walk, stand } = p;
  /** Where they appear, found first: no room fails before it takes hold */
  const fadeAt = p.kind === "fade" ? fadeSpotOf(w, by, stand, victim) : null;
  /** The pull sweeps towards where they appear: to its left, else its mirror to its right */
  const clip = fadeAt !== null && onRightOf(stand, victim, fadeAt) ? throwConfig.clips.pullRight : p.clip;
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
  /** Thrown, their fall from its shove on. Else their fade */
  let done = null as null | Promise<void>;
  try {
    const contact = Math.hypot(stand.x - victim.position.x, stand.y - victim.position.z);
    // it glides in whilst its clip leans in, so its hands land as it arrives
    by.anim.setPose(clip, { force: true });
    await glide(w, by, victim, contact, throwConfig.reachSecs[p.kind], signal, toThem);
    /** It faces them: an npc's ahead is `(-sin, -cos)` of its turn */
    [by.position.x, by.position.z, by.rotation.y] = [stand.x, stand.y, Math.atan2(-toThem.x, -toThem.y)];
    await untilClipAt(w, by, clip, p.kind === "throw" ? throwConfig.throwAt : throwConfig.pullAt, signal);
    done =
      fadeAt === null
        ? throwDown(w, victim, p.dir, onStand)
        : victim.fadeSpawn({ at: fadeAt, angle: Math.atan2(fadeAt.x - stand.x, fadeAt.y - stand.y) });
    // its hands follow them as they go, then it recovers
    await untilClipAt(w, by, clip, by.clips[clip].duration, signal).catch(() => {});
    by.anim.setPose(by.anim.restKey, { fade: 0.3 }); // let go
    if (fadeAt !== null) onStand?.(fadeAt); // whilst they fade in
    // back onto the navmesh it glided off, eased: let go off it, the crowd would snap it back
    await stepTo(w, by, walk, throwConfig.glideSecs);
  } finally {
    unpin(w, by); // the glide pins it
  }
  await done;
  return true;
}

/** Decked off their seat along `dir`, as a shot decks them, then straight up: done once up. `onStand` as they start to rise */
async function throwDown(
  w: UseStateRef<WorldState>,
  victim: Npc,
  dir: Geom.VectJson,
  onStand?: (at: Geom.VectJson) => void,
) {
  const push = new THREE.Vector3(dir.x, 0, dir.y);
  const at = victim.group?.getObjectByName("chest")?.getWorldPosition(new THREE.Vector3());
  victim.anim.setHurt("sit_die_side", {
    part: "chest",
    at: at ?? victim.position.clone(),
    dir: push,
    outcome: "decked",
  });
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
        const want = {
          x: from.x + ahead.x * along + right.x * aside * side,
          y: from.y + ahead.y * along + right.y * aside * side,
        };
        const near = w.npc.getClosestPoly(want, 0.1);
        if (!near.success) continue;
        const p = { x: near.position[0], y: near.position[2] };
        if (Math.hypot(p.x - want.x, p.y - want.y) < 0.05 && Math.hypot(p.x - from.x, p.y - from.y) >= clear) return p;
      }
  throw Error(`${by.key}: no room to pull ${victim.key} to`);
}

/** Until `clip` has played `secs`, or `npc` plays another */
async function untilClipAt(
  w: UseStateRef<WorldState>,
  npc: Npc,
  clip: AnimationClipKey,
  secs: number,
  signal?: AbortSignal,
) {
  const action = npc.anim.mixer.existingAction(npc.clips[clip]);
  while (npc.anim.pose === clip && action !== null && action.time < secs) {
    signal?.throwIfAborted();
    await w.npc.nextTick();
  }
}

/** Whether `at` is to the right of one stood `from`, facing `victim`: its right is `(-z, x)` of its ahead */
function onRightOf(from: Geom.VectJson, victim: Npc, at: Geom.VectJson) {
  const [ax, az] = [victim.position.x - from.x, victim.position.z - from.y];
  return (at.x - from.x) * -az + (at.y - from.y) * ax > 0;
}

function unit(v: Geom.VectJson) {
  const d = Math.hypot(v.x, v.y) || 1;
  return { x: v.x / d, y: v.y / d };
}

export type ThrowPlan = {
  /** Thrown off, falling, else faded off */
  kind: "throw" | "fade";
  by: Npc;
  victim: Npc;
  /** Thrown, the way they fall. Faded, from them to where it stands */
  dir: Geom.VectJson;
  stand: Geom.VectJson;
  walk: Geom.VectJson;
  clip: AnimationClipKey;
};

/** Ways round them it tries to stand, to pull them off */
const pullTries = 12;
