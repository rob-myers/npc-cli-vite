import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { type CorpseBody, toBody } from "../service/corpse-body";
import { helper } from "../service/helper";
import type { State as WorldState } from "./World";

/**
 * A navigable point of room `grKey` beside the doable at `at`, the nearest by `besideTurnCost` metres per radian off the way to `toward`.
 * One with no wall or other obstacle between first, then one in sight. Straight out of its front, if `decorKey`'s doable is `meta.front-only`.
 * Each way goes on to `besideClear` from others in the room, bar `exclude`, e.g. the npc going there
 */
export async function besideDoable(
  w: UseStateRef<WorldState>,
  at: Geom.VectJson,
  toward: Geom.VectJson,
  grKey?: Geomorph.GmRoomKey,
  decorKey: null | string = null,
  body: null | CorpseBody = null,
  exclude?: string | string[],
): Promise<null | Geom.VectJson> {
  const { doableLook } = w.npc.config.dist;
  const front = w.e.frontOf(decorKey);
  /** Straight out of a front-only doable, else the way to `toward` */
  const ahead = front !== null ? Math.atan2(front.y, front.x) : Math.atan2(toward.y - at.y, toward.x - at.x);
  const own = [w.e.obstacleKeyOf(decorKey)];
  /** Their body seen from above, along their side then ahead */
  const rect = body === null ? null : tmpBox2.setFromPoints(body.hull);
  /** How far `p` is from their body, else from `at` */
  const away = (p: Geom.VectJson) =>
    body === null || rect === null
      ? Math.hypot(p.x - at.x, p.y - at.y)
      : rect.distanceToPoint(toBody(p.x - body.x, p.y - body.z, body.ry, tmpVec2));
  /** Rays reach `doableLook` past their body, e.g. beyond their feet lying down */
  const reach = doableLook + Math.max(0, ...(body?.hull.map((v) => v.length()) ?? []));
  const skip = [exclude ?? []].flat();
  const others =
    grKey === undefined ? [] : w.npc.near.inRooms([helper.getGmRoomId(grKey)]).filter((o) => !skip.includes(o.key));
  /** Along each way, the first point in their room clear of others, else the first point in it */
  const tried: { p: Geom.VectJson; cost: number }[] = [];
  for (let k = 0; k < besideRays; k++) {
    const turn = (2 * Math.PI * Math.min(k, besideRays - k)) / besideRays;
    const angle = ahead + (2 * Math.PI * k) / besideRays;
    let best: null | { p: Geom.VectJson; cost: number } = null;
    for (let s = besideStep; s <= reach; s += besideStep) {
      const p = w.e.navNear({ x: at.x + Math.cos(angle) * s, y: at.y + Math.sin(angle) * s }, besideStep);
      const d = p === null ? Infinity : away(p);
      if (
        p !== null &&
        d <= doableLook &&
        (front === null || inFront(p, at, front)) &&
        w.findRoomContaining(p, true)?.grKey === grKey
      ) {
        const clear = others.every((o) => o.distanceTo(p) >= besideClear);
        const cost = d + besideTurnCost * turn + (clear ? 0 : besideCrowdCost);
        if (best === null || cost < best.cost) best = { p, cost };
        if (clear) break;
      }
    }
    if (best !== null) tried.push(best);
  }
  const casts = await w.e.raycasts(tried.map(({ p }) => ({ src: p, dst: at })));
  return leastBlocked(tried, casts, own);
}

/**
 * `p` moved back towards `from` until about `min` from `at`, e.g. off the navmesh's edge beside a doable.
 * It stays put rather than cross a wall or shut door, e.g. a partition between `from` and `at`
 */
export async function backOff(
  w: UseStateRef<WorldState>,
  p: Geom.VectJson,
  from: Geom.VectJson,
  at: Geom.VectJson,
  min: number,
): Promise<Geom.VectJson> {
  const t = (min - Math.hypot(p.x - at.x, p.y - at.y)) / Math.hypot(p.x - from.x, p.y - from.y);
  if (!(t > 0 && t < 1)) return p;
  const q = { x: p.x + (from.x - p.x) * t, y: p.y + (from.y - p.y) * t };
  const cast = await w.e.raycast(p, q).catch(() => null); // throws for `q` in no room, e.g. on a wall
  return cast?.hit === null && cast.hitDoor === null ? q : p;
}

/** Metres between the points `besideDoable` tries, the ways it tries round the doable, and metres a radian off costs */
const [besideStep, besideRays, besideTurnCost] = [0.1, 16, 0.3] as const;
/** Metres from others a landing beside a doable keeps. A way with none costs `besideCrowdCost` more */
const [besideClear, besideCrowdCost] = [0.65, 10] as const;
const [tmpBox2, tmpVec2] = [new THREE.Box2(), new THREE.Vector2()];
/**
 * The least blocked of `tried`, the cheapest of those, by its ray to the doable `casts[i]`. Blocked by another obstacle,
 * e.g. boxed in by desks, beats a wall or shut door, e.g. behind a cubicle's partition
 */
function leastBlocked(
  tried: { p: Geom.VectJson; cost: number }[],
  casts: (null | JshCli.RaycastResult)[],
  own: (null | string)[],
) {
  /** What stands between it and the doable: 0 nothing, 1 another obstacle e.g. a desk, 2 a wall or shut door */
  const blockOf = (cast: null | JshCli.RaycastResult) =>
    cast === null ? 0 : cast.hit !== null || cast.hitDoor !== null ? 2 : passesOther(cast, own) ? 1 : 0;
  let best = null as null | { p: Geom.VectJson; cost: number; block: number };
  tried.forEach(({ p, cost }, i) => {
    const block = blockOf(casts[i]);
    if (best === null || block < best.block || (block === best.block && cost < best.cost)) best = { p, cost, block };
  });
  return best?.p ?? null;
}

/** Whether a ray passed an obstacle besides those keyed `own`, e.g. a desk between a seat and the floor */
export function passesOther(cast: JshCli.RaycastResult, own: (null | string)[]) {
  return cast.obstacles.some((o) => own.includes(obstacleKey(o.gmId, o.obstacleId)) === false);
}

/** An obstacle's key across the map, e.g. `0:7` */
export const obstacleKey = (gmId: number, obstacleId: number) => `${gmId}:${obstacleId}`;

/** Whether `p` is in front of `of`, which faces `front` */
export const inFront = (p: Geom.VectJson, of: Geom.VectJson, front: Geom.VectJson) =>
  (p.x - of.x) * front.x + (p.y - of.y) * front.y > 0;
