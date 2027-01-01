import { geomService } from "@npc-cli/util/geom-service";

// a route is where they stand then their corners. Imports nothing of the World, so workers may use it

/** Metres along `route` */
export const lengthOf = (route: Geom.VectJson[]) => route.slice(1).reduce((sum, p, i) => sum + dist(route[i], p), 0);

/** The point of `route` nearest `p`, the index and way of its leg, and metres to it and along to it. `null` with no leg */
export function nearestOnRoute(route: Geom.VectJson[], p: Geom.VectJson) {
  let best: null | { at: Geom.VectJson; i: number; dir: Geom.VectJson; d: number; arc: number } = null;
  let arc = 0;
  for (let i = 0; i < route.length - 1; i++) {
    const [a, b] = [route[i], route[i + 1]];
    const dir = unit(b.x - a.x, b.y - a.y);
    if (dir === null) continue;
    const { dst: d, x, y } = geomService.getClosestOnSeg(p, a, b);
    if (best === null || d < best.d) best = { at: { x, y }, i, dir, d, arc: arc + dist(a, { x, y }) };
    arc += dist(a, b);
  }
  return best;
}

/** Metres from `p` to the nearest leg of `route` */
export function offPath(p: Geom.VectJson, route: Geom.VectJson[]) {
  let least = Infinity;
  for (let i = 0; i < route.length; i++)
    least = Math.min(least, geomService.getDistanceToSeg(p, route[i], route[i + 1] ?? route[i]));
  return least;
}

/** `(x, y)` of length 1, else `null` if too short to say */
export function unit(x: number, y: number) {
  const len = Math.hypot(x, y);
  return len < 1e-6 ? null : { x: x / len, y: y / len };
}

/** Metres from `u` to `v` */
export const dist = (u: Geom.VectJson, v: Geom.VectJson) => Math.hypot(u.x - v.x, u.y - v.y);
