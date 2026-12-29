import { deltaAngle } from "maath/misc";
import { raycast } from "navcat";
import * as THREE from "three/webgpu";
import { crawlConfig, npcShadowRadius } from "../const.npc";
import { bodyCrosses, bodyOf, toBody } from "../service/corpse-body";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { markDoorways } from "./npc-over-body";

/** The navmesh `offSide` from their body's line beside `at`: its nearer side, else the other. `null` for neither */
function besideBody(npc: Npc, at: THREE.Vector3Like) {
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { x, z } = npc.position;
  const [dx, dz] = [at.x - x, at.z - z];
  const along = THREE.MathUtils.clamp(dx * bx + dz * bz, -crawlConfig.headAhead, npc.crawlLength);
  const nearer = Math.sign(dx * bz - dz * bx) || 1;
  for (const side of [nearer, -nearer]) {
    const off = side * crawlConfig.offSide;
    const near = npc.w.npc.getClosestPoly({ x: x + bx * along + bz * off, y: z + bz * along - bx * off }, 0.5);
    if (near.success === true) return { x: near.position[0], y: near.position[2] };
  }
  return null;
}

/**
 * Their body's capsule on the floor about `at`, their position: its middle, and half its straight length past the
 * shadow's radius. Stood it is a circle. Crawling it trails behind, growing with the crawl's blend
 */
export function bodyCapsule(npc: Npc, at: { x: number; z: number }, out: Capsule) {
  const transition = npc.anim.crawl.transition;
  out.ry = npc.rotation.y;
  // nearly everyone, every frame: a circle
  if (transition === null && npc.anim.crawling === false) {
    out.x = at.x;
    out.z = at.z;
    out.half = 0;
    return out;
  }
  // going down or up in place, by how far through
  const through = transition === null ? null : Math.min(1, transition.elapsed / npc.clips[transition.key].duration);
  const weight =
    through === null ? crawlWeight(npc) : transition?.key === "crawl_low_down" ? through : 1 - (through ?? 0);
  const length = npc.crawlLength;
  const back = (length / 2 - crawlConfig.headAhead) * weight;
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  out.x = at.x + bx * back;
  out.z = at.z + bz * back;
  out.half = Math.max(0, (length / 2) * weight - npcShadowRadius * npc.widthScale);
  return out;
}

/**
 * A line from their head, behind them if `length` is positive and `side` to their right, that their body must have
 * navmesh under: how far along it the navmesh goes, as `t`, and whether that is near enough
 */
function bodyLine(npc: Npc, length: number, side = 0) {
  const { nodeRef } = npc;
  if (nodeRef === null) return { length, side, t: 0, clear: false }; // off the navmesh
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { x, z } = npc.position;
  const [tx, tz] = [x + bx * length + bz * side, z + bz * length - bx * side];
  // stopped by the first edge, never sliding round a hole as `moveAlongSurface` does
  const t = Math.min(1, raycast(npc.w.nav.navMesh, nodeRef, [x, 0, z], [tx, 0, tz], npc.queryFilter).t);
  return { length, side, t, clear: (1 - t) * Math.hypot(length, side) <= crawlConfig.lineSlack };
}

/**
 * Their body's lines from their head, by name: to their feet, either side of them, and to their hands.
 * Each reaches on by `lead`, as far as they crawl before the next test
 */
function bodyLines(npc: Npc, names: readonly LineName[], lead = 0) {
  const back = npc.crawlLength - crawlConfig.headAhead;
  const { feetSide, headAhead } = crawlConfig;
  const spec: Record<LineName, [number, number]> = {
    back: [back + lead, 0],
    left: [back, -feetSide - lead],
    right: [back, feetSide + lead],
    ahead: [-headAhead - lead, 0],
  };
  return names.map((name): BodyLineTest => ({ name, ...bodyLine(npc, ...spec[name]) }));
}

/**
 * Rising, whoever stands over their body walks off to its nearer side, fast, the player too: who, and seconds held,
 * else `null` — see `stillWalkingOff`
 */
export function clearOffBody(npc: Npc) {
  const npcKeys = [...npc.anim.crawl.over];
  for (const npcKey of npcKeys) {
    const other = npc.w.npc.npc[npcKey];
    const to = other === undefined ? null : besideBody(npc, other.position);
    if (to !== null) npc.w.e.move({ npcKey, to, fast: true, near: true, src: "clearOffBody" }).catch(() => {});
  }
  return npcKeys.length === 0 ? null : { npcKeys, secs: 0 };
}

/** The strip their body covers crawling, from their hands back, less `gap` all round */
function bodyStrip(npc: Npc, gap: number) {
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { headAhead } = crawlConfig;
  const from = { x: npc.position.x - bx * (headAhead - gap), y: npc.position.z - bz * (headAhead - gap) };
  return { from, way: { x: bx, y: bz }, length: npc.crawlLength - 2 * gap, half: Math.max(0, npc.agentRadius - gap) };
}

/** Whether a corpse lies under their body crawling: they rise, or never go down */
function corpseUnder(npc: Npc) {
  const { from, way, length, half } = bodyStrip(npc, crawlConfig.corpseGap);
  return npc.w.npc.near.inReach(npc.key, 0).some((other) => {
    const body = other.anim.fall?.body ?? other.anim.lying;
    return body != null && bodyCrosses(body, from, way, length, half);
  });
}

/** DEV: their body's lines as last tested, placed where they are now, and the corpse strip. Casts nothing */
export function crawlChecks(npc: Npc) {
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { x, z } = npc.position;
  const { tested } = npc.anim.crawl;
  const lines = (tested?.lines ?? []).map(({ name, length, side, t, clear }) => {
    const [tx, tz] = [x + bx * length + bz * side, z + bz * length - bx * side];
    return { name, from: { x, y: z }, to: { x: tx, y: tz }, t, clear };
  });
  return {
    lines,
    strip: { ...bodyStrip(npc, crawlConfig.corpseGap), crossed: tested?.corpse === true || tested?.item === true },
  };
}

/** How far into a crawl their pose is blended, `0..1` */
function crawlWeight(npc: Npc) {
  const { mixer } = npc.anim;
  const { clips } = npc;
  let weight = 0;
  for (const key of crawlClipKeys) {
    // a stopped action keeps the weight it last had
    const action = mixer.existingAction(clips[key]);
    if (action?.isRunning() === true) weight += action.getEffectiveWeight();
  }
  return Math.min(1, weight);
}

/** Pitches `q`, their head's, down by its dip, eased */
export function dipHead(anim: NpcAnimation, q: THREE.Quaternion) {
  const { dip } = anim.crawl;
  if (dip <= 0) return;
  q.multiply(tmpDip.setFromAxisAngle(xAxis, crawlConfig.lowered.dip * dip * dip * (3 - 2 * dip)));
  anim.w.r3f?.invalidate();
}

/** Eases their head's dip towards `lowered`, giving it as it was */
export function easeHeadDip(anim: NpcAnimation, delta: number) {
  const { crawl } = anim;
  const was = crawl.dip ?? 0; // none before hmr
  const goal = crawl.lowered == null ? 0 : 1;
  const step = delta / crawlConfig.lowered.dipSecs;
  crawl.dip = goal > was ? Math.min(goal, was + step) : Math.max(goal, was - step);
  return was;
}

/** Whether the navmesh is under their body, and no corpse or item: the lines the way they crawl, else all before going down */
export function hasRoom(npc: Npc) {
  const tested = testBody(npc);
  npc.anim.crawl.tested = tested; // kept for the low npcs overlay
  return tested.corpse === false && tested.item === false && tested.lines.every((line) => line.clear);
}

/** Whether an item on the floor, e.g. a box, lies under their body, or will by the next test as they crawl */
function itemUnder(npc: Npc) {
  const { from, way, length, half } = bodyStrip(npc, 0);
  if (npc.anim.crawling === true) {
    // where they steer: their velocity is still low as they set off
    const [vx, , vz] = npc.agent?.desiredVelocity ?? [0, 0, 0];
    from.x += vx * crawlConfig.checkSecs;
    from.y += vz * crawlConfig.checkSecs;
  }
  for (const body of npc.w.decor.itemBodies.values()) if (bodyCrosses(body, from, way, length, half)) return true;
  return false;
}

/** The lines on the side they crawl towards, by their velocity against their facing */
function linesTowards(npc: Npc): readonly LineName[] {
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const [back, right] = [vx * bx + vz * bz, vx * bz - vz * bx];
  const names: LineName[] = [];
  if (back > movingAtLeast) names.push("back", "left", "right");
  else if (back < -movingAtLeast) names.push("ahead");
  if (right > movingAtLeast && names.includes("right") === false) names.push("right");
  else if (right < -movingAtLeast && names.includes("left") === false) names.push("left");
  return names;
}

/**
 * Crawling, they lower their head flat and leave the crowd, so walkers step over all of them, e.g. blocking a way.
 * It comes up once no one is near it — see `syncCrawlBody`. `false` if not crawling
 */
export function lowerHead(npc: Npc) {
  const { anim } = npc;
  if (anim.crawling === false || anim.crawl.transition !== null) return false;
  const { lowered } = anim.crawl;
  if (lowered != null) {
    lowered.clearSecs = 0;
    return true;
  }
  anim.crawl.lowered = { clearSecs: 0, wasCrowdless: npc.crowdless };
  npc.setCrowdless(true);
  return true;
}

/**
 * Measures their crawling body again as their head starts down, and arrives fully down or up, as `tickHead` has just
 * left it. Lowering, the head is stood on as high as it is, as walkers already step over it
 */
export function measureDipped(anim: NpcAnimation, was: number) {
  const { crawl } = anim;
  const { dip } = crawl;
  const starting = was === 0 && dip > 0;
  if (dip === was || (starting === false && dip !== 0 && dip !== 1)) return;
  if (anim.crawling === false || crawl.transition !== null) return;
  const body = bodyOf(anim.npc, dip === 0);
  if (body !== null) crawl.body = body;
}

/** Their crawl ended at once, e.g. teleported: head raised, body let go, nothing pending */
export function endCrawl(npc: Npc) {
  raiseHead(npc);
  releaseCrawlBody(npc);
  const { crawl } = npc.anim;
  [crawl.pending, crawl.transition] = [false, null];
}

/** Their head up again, back in the crowd unless they were out of it already */
function raiseHead(npc: Npc) {
  const { lowered } = npc.anim.crawl;
  if (lowered == null) return;
  npc.anim.crawl.lowered = null;
  npc.setCrowdless(lowered.wasCrowdless);
}

/** Lets go of their crawling body: no one stands over it */
function releaseCrawlBody(npc: Npc) {
  const { crawl } = npc.anim;
  for (const key of crawl.over) npc.w.npc.npc[key]?.anim.overBody?.on.delete(npc.key);
  crawl.over.clear();
  if (crawl.body != null) markDoorways(npc.anim, null);
  crawl.body = null;
}

/** Whether anyone stands where their body lies, or would going down, from their hands back to their feet */
export function someoneOnBody(npc: Npc) {
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { x, z } = npc.position;
  const { headAhead } = crawlConfig;
  return npc.w.npc.near.inReach(npc.key, 0).some((other) => {
    const [dx, dz] = [other.position.x - x, other.position.z - z];
    const along = dx * bx + dz * bz;
    if (along < -headAhead || along > npc.crawlLength - headAhead) return false;
    return Math.abs(dx * bz - dz * bx) < npc.agentRadius + other.agentRadius;
  });
}

/** Whether their rise still waits on someone walking off them, at most `clearSecs` */
function stillWalkingOff(npc: Npc, delta: number) {
  const { transition } = npc.anim.crawl;
  const off = transition?.off;
  if (transition === null || off == null) return false;
  off.secs += delta;
  if (off.secs < crawlConfig.clearSecs)
    for (const npcKey of off.npcKeys) if (npc.w.npc.npc[npcKey]?.anim.moving === true) return true;
  transition.off = null;
  return false;
}

/**
 * Their body flat on the floor, placed where they are, who stands over it, and whether anyone is near their lowered
 * head. Else let go, head up — see `tickOverBody`
 */
function syncCrawlBody(npc: Npc, delta: number) {
  const { crawl } = npc.anim;
  crawl.over ??= new Set(); // none from before hmr
  if (npc.anim.crawling === false || crawl.transition !== null) {
    raiseHead(npc);
    return releaseCrawlBody(npc);
  }
  if (crawl.body == null) {
    // measured once settled flat, head up, as the mixer has just posed it. A lowered head's is `measureDipped`'s
    if (crawlWeight(npc) < 0.99 || (crawl.dip ?? 0) > 0) return;
    crawl.body = bodyOf(npc); // a raised head no higher than the rest, as a corpse's
    if (crawl.body === null) return;
    markDoorways(npc.anim, crawl.body); // a door never shuts on them, marked again as they crawl
  }
  const { body } = crawl;
  body.x = npc.position.x;
  body.z = npc.position.z;
  body.ry = npc.rotation.y;
  const { min, max } = body.box;
  const m = crawlConfig.overMargin;
  const { lowered } = crawl;
  let nearHead = false;
  tmpOver.clear();
  for (const other of npc.w.npc.near.inReach(npc.key, 0)) {
    const dx = other.position.x - body.x;
    const dz = other.position.z - body.z;
    if (lowered != null) nearHead ||= dx * dx + dz * dz < crawlConfig.lowered.clear ** 2;
    if (other.anim.crawling === true || other.anim.overBody == null) continue;
    const at = toBody(dx, dz, body.ry, tmpAt);
    if (at.x < min.x - m || at.x > max.x + m || at.y < min.y - m || at.y > max.y + m) continue;
    tmpOver.add(other.key);
    other.anim.overBody.on.add(npc.key);
  }
  for (const key of crawl.over) if (tmpOver.has(key) === false) npc.w.npc.npc[key]?.anim.overBody?.on.delete(npc.key);
  const last = crawl.over;
  crawl.over = tmpOver;
  tmpOver = last;
  // lowered, their head comes up once no one has been near it for `lowered.upSecs`
  if (lowered == null) return;
  lowered.clearSecs = nearHead ? 0 : lowered.clearSecs + delta;
  if (lowered.clearSecs >= crawlConfig.lowered.upSecs) raiseHead(npc);
}

/** Their body's lines the way they crawl, else all before going down, and whether a corpse or item lies under them */
function testBody(npc: Npc): BodyTest {
  const lines =
    npc.anim.crawling === true
      ? bodyLines(npc, linesTowards(npc), npc.anim.speed * crawlConfig.checkSecs)
      : bodyLines(npc, allLines);
  // the rest is looked for once the navmesh is clear
  const clear = lines.every((line) => line.clear);
  return { lines, corpse: clear && corpseUnder(npc), item: clear && itemUnder(npc) };
}

/**
 * Each tick, for anyone crawling or about to. Settled for `settleSecs` they go down. Turning, or short of the navmesh,
 * they rise into a full crouch, no longer pending
 */
export function tickCrawlMode(npc: Npc, delta: number) {
  const { anim } = npc;
  const { crawl } = anim;
  syncCrawlBody(npc, delta);
  const transition = crawl.transition;
  if (transition !== null) {
    if (stillWalkingOff(npc, delta)) return; // rising, held on its first frame
    // stepped into early on, they come back up. Further down, walkers step over them once flat
    const early = transition.elapsed < npc.clips.crawl_low_down.duration * crawlConfig.abortBefore;
    if (transition.key === "crawl_low_down" && early && someoneOnBody(npc)) return anim.abortCrawlDown();
    transition.elapsed += delta * (transition.pace ?? 1);
    if (transition.elapsed >= npc.clips[transition.key].duration) anim.endCrawlTransition();
    return;
  }
  if (anim.hurt !== null) return; // hurt, e.g. pacified, they stay as they lie
  if (crawl.pending === false) return void (anim.crawling === true && anim.setCrawl(false));
  if (anim.crawling === false && anim.crouchLevel === 0) return anim.setCrawlPending(false); // stood up: crawl first crouches
  crawl.roomSecs = (crawl.roomSecs ?? Number.POSITIVE_INFINITY) + delta;
  const still = anim.crawling === true && anim.moving === false; // lying still, nothing new to test
  if (still === false && crawl.roomSecs >= crawlConfig.checkSecs) {
    [crawl.room, crawl.roomSecs] = [hasRoom(npc), 0];
    if (crawl.body != null) {
      // their limbs as they now crawl, unless their head is lowered: the mixer poses it undipped
      if ((crawl.dip ?? 0) === 0) crawl.body = bodyOf(npc) ?? crawl.body;
      markDoorways(anim, crawl.body); // a door never shuts on them
    }
  }
  const settled = turning(npc) === false && crawl.room !== false; // an aim, e.g. a strafe's, never turns a crawler
  const steady = crawl.steadySecs ?? 0;
  crawl.steadySecs = settled ? Math.max(0, steady) + delta : Math.min(0, steady) - delta;
  // short of the navmesh they rise at once, a moment's turning only after `riseSecs`
  if (anim.crawling === true && (crawl.room === false || crawl.steadySecs <= -crawlConfig.riseSecs))
    anim.setCrawl(false);
  else if (anim.crawling === false && crawl.steadySecs >= crawlConfig.settleSecs) {
    if (someoneOnBody(npc) === false) return anim.setCrawl(true);
    anim.shakeHead(); // someone stands where their body would lie
    anim.setCrawlPending(false);
  }
}

/** Whether they turn on the spot or steer round */
function turning(npc: Npc) {
  const { face } = npc.anim;
  if (face.turn !== null) return true;
  return face.rate > 0 && Math.abs(deltaAngle(npc.rotation.y, face.target)) > crawlConfig.steadyRad;
}

type LineName = "back" | "left" | "right" | "ahead";

/** One of their body's lines as tested: its aim from their head, and how far along it the navmesh went */
type BodyLineTest = { name: LineName; length: number; side: number; t: number; clear: boolean };

/** Their body's lines as last tested, and whether a corpse or item lay under them */
export type BodyTest = { lines: BodyLineTest[]; corpse: boolean; item: boolean };

/** A capsule on the floor: its middle, half its straight length, and the facing it lies along */
export type Capsule = { x: number; z: number; half: number; ry: number };

/** The crawl's clips, whose weights `crawlWeight` sums */
const crawlClipKeys = [
  "crawl_low",
  "crawl_low_walk",
  "crawl_low_strafe_right",
  "crawl_low_backwards",
  "crawl_low_strafe_left",
] as const;

const allLines = ["back", "left", "right", "ahead"] as const;

/** Slower than this along a way, m/s, they are not crawling that way */
const movingAtLeast = 0.05;

/** Who stood over a crawler's body this tick, swapped with their last */
let tmpOver = new Set<string>();
const tmpAt = new THREE.Vector2();

const tmpDip = new THREE.Quaternion();
const xAxis = new THREE.Vector3(1, 0, 0);
