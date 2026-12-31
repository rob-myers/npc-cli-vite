import { geomService } from "@npc-cli/util/geom-service";
import * as THREE from "three/webgpu";
import { npcScale, wallRestConfig } from "../const.npc";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { ease, hold, smooth } from "./npc-lean";

/** Steps to the nearest flat wall, turns their back to it and leans (`lean_wall`). With none near, or no way there, they shake their head */
export async function restOnWall(npc: Npc) {
  const { anim, w } = npc;
  if (anim.posture !== "stand") return anim.shakeHead();
  try {
    const wall = await findWall(npc);
    if (wall === null) return anim.shakeHead();
    const { foot, out } = wall;
    const { stand } = wallRestConfig;
    const at = { x: foot.x + out.x * stand, y: foot.y + out.y * stand };
    // the navmesh may end a little short: aimed past its edge, they would step on the spot
    const nav = w.npc.getClosestPoly(at, 0.1);
    const to = nav.success ? { x: nav.position[0], y: nav.position[2] } : at;
    if (Math.hypot(to.x - npc.point.x, to.y - npc.point.y) > thereM)
      await w.e.move({ npcKey: npc.key, to, near: true, strafe: true, exact: true, auto: true });
    await npc.look({ at: geomService.getThreeRotationY(out.y, out.x) });
    if (w.n[npc.key] !== npc || anim.moving || anim.hurt !== null || anim.dead) return;
    anim.setPose("lean_wall", { fade: 0.6 });
    const { reach, slideMax } = wallRestConfig;
    const off = (npc.position.x - foot.x) * out.x + (npc.position.z - foot.y) * out.y;
    const by = THREE.MathUtils.clamp(off - reach * npc.heightScale, -slideMax, slideMax);
    pinRest(npc, by, 0);
  } catch {
    // walked off, or hurt, before they got there
  }
}

/** Leaning at once where they stand, their body `by` back, e.g. restored */
export function snapWallRest(npc: Npc, by: number) {
  npc.anim.setPose("lean_wall", { fade: 0, force: true });
  pinRest(npc, by, 1);
}

/** Their lean let go at once, their body back over their agent, e.g. respawned */
export function dropWallRest(anim: NpcAnimation) {
  leaveWall(anim.npc);
  anim.wallRest = null;
  hold(anim, slideClip, 0);
}

/** How far back their body is, whilst a lean holds them, to save it by */
export function wallRestOf({ anim: { wallRest } }: Npc) {
  return wallRest?.pinned === true ? wallRest.by : undefined;
}

function pinRest(npc: Npc, by: number, slid: number) {
  npc.setHardPin(true);
  npc.anim.wallRest = { by, slid, pinned: true }; // after the pin, which takes any lean's away
}

/** Lets go of the pin a lean holds them by, unless something else has pinned them since */
export function leaveWall(npc: Npc) {
  if (npc.anim.wallRest?.pinned !== true) return;
  npc.setHardPin(false);
  npc.pinTo(npc.w.npc.getClosestPoly(npc.point, 0.1));
}

/** Slides their body back onto the wall whilst they lean, their agent kept on the navmesh, then back as they leave */
export function tickWallRest(anim: NpcAnimation, delta: number) {
  const rest = anim.wallRest;
  if (rest == null) return;
  rest.slid = ease(rest.slid, anim.pose === "lean_wall" ? 1 : 0, delta / wallRestConfig.slideSecs);
  hold(anim, slideClip, (smooth(rest.slid) * rest.by) / (npcScale * anim.npc.heightScale));
  if (rest.slid === 0) anim.wallRest = null;
}

/** Additive: their body a model unit back, weighed by how far */
const slideClip = new THREE.AnimationClip(
  "wall_rest_slide",
  0,
  [new THREE.VectorKeyframeTrack("skeleton-root.position", [0], [0, 0, 1])],
  THREE.AdditiveAnimationBlendMode,
);

/** The nearest wall's nearest point to them, and the way out from it. Not a door, a window or a corner */
async function findWall({ point, w }: Npc) {
  const { flatM, within } = wallRestConfig;
  /** The rays 45 degrees either side of the nearest reach a wall that far off */
  const far = within * Math.SQRT2;
  const ways = Array.from({ length: rays }, (_, i) => (2 * Math.PI * i) / rays);
  const casts = await w.e.raycasts(
    ways.map((a) => ({
      src: { ...point },
      dst: { x: point.x + far * Math.cos(a), y: point.y + far * Math.sin(a) },
    })),
    { offMap: true },
  );
  const hits = casts.map((cast) =>
    cast?.hit == null || cast.hitDoor !== null || cast.window !== null ? null : cast.hit,
  );
  let best: null | { foot: Geom.VectJson; out: Geom.VectJson; dist: number } = null;
  for (const [i, mid] of hits.entries()) {
    /** Met 45 degrees either side: in line with it, the wall is flat there */
    const [a, b] = [hits[(i + rays - rays / 8) % rays], hits[(i + rays / 8) % rays]];
    if (mid === null || a === null || b === null) continue;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    const across = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
    if (Math.abs((mid.x - a.x) * across.x + (mid.y - a.y) * across.y) > flatM) continue;
    const off = (point.x - a.x) * across.x + (point.y - a.y) * across.y;
    const dist = Math.abs(off);
    if (dist < 0.01 || dist > within || (best !== null && best.dist <= dist)) continue;
    const out = { x: across.x * Math.sign(off), y: across.y * Math.sign(off) };
    best = { foot: { x: point.x - out.x * dist, y: point.y - out.y * dist }, out, dist };
  }
  return best;
}

const rays = 16;
/** This near its spot, they need not step */
const thereM = 0.05;
