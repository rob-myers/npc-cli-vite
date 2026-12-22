import { deltaAngle } from "maath/misc";
import { raycast } from "navcat";
import { crawlConfig } from "../const.npc";
import { bodyCrosses } from "../service/corpse-body";
import type { Npc } from "./npc";

/** Whether the navmesh is under their body: the lines the way they crawl, else all before going down */
function bodyClear(npc: Npc) {
  if (npc.anim.crawling === false) return bodyLines(npc, allLines).every((line) => line[1]?.clear === true);
  const lead = npc.anim.speed * crawlConfig.checkSecs;
  return bodyLines(npc, linesTowards(npc), lead).every((line) => line[1]?.clear === true);
}

/**
 * A line from their head, behind them if `length` is positive and `side` to their right, that their body must have
 * navmesh under: where it starts, where it aims, where the navmesh stops it, and whether that is near enough. `null` off the navmesh
 */
function bodyLine(npc: Npc, length: number, side = 0) {
  const { nodeRef } = npc;
  if (nodeRef === null) return null;
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { x, z } = npc.position;
  const [tx, tz] = [x + bx * length + bz * side, z + bz * length - bx * side];
  // stopped by the first edge, never sliding round a hole as `moveAlongSurface` does
  const t = Math.min(1, raycast(npc.w.nav.navMesh, nodeRef, [x, 0, z], [tx, 0, tz], npc.queryFilter).t);
  const [sx, sz] = [x + (tx - x) * t, z + (tz - z) * t];
  const clear = Math.hypot(sx - tx, sz - tz) <= crawlConfig.lineSlack;
  return { from: { x, y: z }, to: { x: tx, y: tz }, at: { x: sx, y: sz }, clear };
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
  return names.map((name) => [name, bodyLine(npc, ...spec[name])] as const);
}

/** The strip their body covers crawling, from their hands back, less `corpseGap` all round */
function corpseStrip(npc: Npc) {
  const [bx, bz] = [Math.sin(npc.rotation.y), Math.cos(npc.rotation.y)];
  const { corpseGap: gap, headAhead } = crawlConfig;
  const from = { x: npc.position.x - bx * (headAhead - gap), y: npc.position.z - bz * (headAhead - gap) };
  return { from, way: { x: bx, y: bz }, length: npc.crawlLength - 2 * gap, half: Math.max(0, npc.agentRadius - gap) };
}

/** Whether a corpse lies under their body crawling: they rise, or never go down */
function corpseUnder(npc: Npc) {
  const { from, way, length, half } = corpseStrip(npc);
  return npc.w.npc.near.inReach(npc.key, 0).some((other) => {
    const body = other.anim.fall?.body ?? other.anim.lying;
    return body != null && bodyCrosses(body, from, way, length, half);
  });
}

/** Whether the navmesh is under their body and no corpse: the lines the way they crawl, else all before going down */
export function hasRoom(npc: Npc) {
  return bodyClear(npc) && corpseUnder(npc) === false;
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

/**
 * Each tick, for anyone crawling or about to. Settled for `settleSecs` they go down. Turning, or short of the navmesh,
 * they rise into a full crouch, no longer pending
 */
export function tickCrawlMode(npc: Npc, delta: number) {
  const { anim } = npc;
  const { crawl } = anim;
  const transition = crawl.transition;
  if (transition !== null) {
    // stepped into early on, they come back up. Further down, they carry on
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

const allLines = ["back", "left", "right", "ahead"] as const;

/** Slower than this along a way, m/s, they are not crawling that way */
const movingAtLeast = 0.05;
