import { Poly } from "@npc-cli/util/geom"; // 🔔 @npc-cli/util breaks worker via react-refresh window undefined
import { geomService } from "@npc-cli/util/geom-service";
import {
  ANY_QUERY_FILTER,
  createFindNearestPolyResult,
  createGetClosestPointOnPolyResult,
  findNearestPoly,
  getClosestPointOnPoly,
  type NavMesh,
  queryPolygons,
} from "navcat";
import { SegGrid } from "../service/seg-grid";
import { contains, isClearTo, isWallBetween, outlineOf } from "./ray-cast";

/**
 * Where each doable may be got onto from, by its key. One boxed in all round borrows the nearest one's.
 * Failing that, its own past other obstacles, e.g. a desk. It needs the ray statics set first
 */
export function computeDoableSides(navMesh: NavMesh, doables: WW.NavDoable[], gmGeoms: WW.GmGeomForNav[]) {
  const doorways = new SegGrid(1);
  for (const { polygon } of gmGeoms.flatMap((gm) => gm.doorways))
    for (const seg of Poly.from(polygon).lineSegs) doorways.add(seg, "door", -1);
  /** Whether a wall or doorway stands between, so they may be in two rooms */
  const isApart = (p: Geom.VectJson, q: Geom.VectJson) => {
    let crosses = false;
    doorways.forEachOn(p, q, () => (crosses = true));
    return crosses || isWallBetween(p, q);
  };

  const sides: WW.DoableSides = {};
  for (const d of doables) {
    const own = sidesOf(navMesh, d, (p) => isApart(p, d) === false && isClearTo(p, d, d.gmId, d.obstacleId));
    if (own !== null) sides[d.key] = own;
  }

  const open = doables.filter(({ key }) => key in sides);
  for (const d of doables) {
    if (d.key in sides) continue;
    const found = borrowSides(d, open, sides, isApart) ?? sidesOf(navMesh, d, (p) => isApart(p, d) === false);
    if (found !== null) sides[d.key] = found;
  }
  return sides;
}

/** The sides of `d` that `isSide` allows, in front if they must be, within the least of `reaches` with any, else `null` */
function sidesOf(navMesh: NavMesh, d: WW.NavDoable, isSide: (p: Geom.VectJson) => boolean): null | WW.DoableSide {
  const { x, y, front } = d;
  const allows = (p: Geom.VectJson) =>
    (front === null || (p.x - x) * front.x + (p.y - y) * front.y > 0) && isSide(p) === true;
  const bed = d.lying === true ? outlineOf(d.gmId, d.obstacleId) : null;
  /** Metres from the bed's edge, so its foot is as near as its sides, else from the doable's point */
  const away = (p: Geom.VectJson) => (bed === null ? Math.hypot(p.x - x, p.y - y) : distToOutline(p, bed));
  const { reaches, dists } = bed === null ? pointTuning : bedTuning;

  for (const reach of reaches) {
    const stands = Array.from({ length: sideCount }, (_, k) => {
      const angle = (2 * Math.PI * k) / sideCount;
      const along = (by: number) => ({ x: x + Math.cos(angle) * by, y: y + Math.sin(angle) * by });
      for (const by of dists) {
        if (away(along(by)) > reach) continue;
        const p = navPointNear(navMesh, along(by));
        if (p === null) continue;
        return allows(p) ? { ...p, reach: Math.max(...dists.filter((o) => away(along(o)) <= reach)) } : null;
      }
      return null;
    });
    const furthest = Math.max(...stands.map((p) => p?.reach ?? 0));
    if (furthest === 0) continue;

    const box = furthest + standSnap;
    const refs = queryPolygons(navMesh, [x - box, -1, y - box, x + box, 1, y + box], ANY_QUERY_FILTER);
    return {
      at: { x, y },
      stands,
      refs: new Set(
        refs.filter((ref) => {
          const { position } = getClosestPointOnPoly(tmpClosest, navMesh, ref, [x, 0, y]);
          const p = { x: position[0], y: position[2] };
          return away(p) <= reach && allows(p);
        }),
      ),
    };
  }
  return null;
}

/** The sides of the doable of `open` nearest `d` with a stand near enough to `d`, else `null` */
function borrowSides(
  d: WW.NavDoable,
  open: WW.NavDoable[],
  sides: WW.DoableSides,
  isApart: (p: Geom.VectJson, q: Geom.VectJson) => boolean,
): null | WW.DoableSide {
  if (d.front !== null) return null;
  const distTo = (p: Geom.VectJson) => Math.hypot(p.x - d.x, p.y - d.y);
  const near = open.filter((o) => distTo(o) <= borrowWithin && isApart(o, d) === false);
  for (const { key } of near.sort((a, b) => distTo(a) - distTo(b))) {
    const stands = sides[key].stands.map((p) => (p !== null && distTo(p) <= maxStand ? p : null));
    if (stands.some((p) => p !== null)) return { ...sides[key], stands };
  }
  return null;
}

/** The navmesh's point within `standSnap` of `at`, else `null` */
function navPointNear(navMesh: NavMesh, at: Geom.VectJson): null | Geom.VectJson {
  const extents: [number, number, number] = [standSnap, standSnap, standSnap];
  const { success, position } = findNearestPoly(tmpNearest, navMesh, [at.x, 0, at.y], extents, ANY_QUERY_FILTER);
  const p = { x: position[0], y: position[2] };
  return success === true && Math.hypot(p.x - at.x, p.y - at.y) <= standSnap ? p : null;
}

/** Metres from `p` to the edge of `outline`: `0` within it */
function distToOutline(p: Geom.VectJson, outline: Geom.VectJson[]) {
  if (contains(outline, p)) return 0;
  return Math.min(
    ...outline.map((a, i) => geomService.getDistanceToSeg(p.x, p.y, a, outline[(i + 1) % outline.length])),
  );
}

/** Ways round a doable, evenly from +x */
const sideCount = 16;
/**
 * `reaches`: metres away within which a walker stops, the later ones for a doable with no side nearer.
 * `dists`: metres out along each way a stand is looked for, best first, `dist.doableFade` for a point
 */
const pointTuning = {
  reaches: [0.9, 1.2, 1.6, 2],
  dists: [0.8, 0.7, 0.6, 0.5, 0.4, 0.3, 0.2, 0.9, 1, 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2],
};
/** From a bed's edge, which the navmesh stops short of. A bed's foot may be 2m from the point lain on */
const bedTuning = {
  reaches: [0.5, 1, 1.5],
  dists: Array.from({ length: 34 }, (_, i) => (i + 2) / 10),
};
/** Metres from a doable a borrowed stand may be, as `dist.doableLook` */
const maxStand = 1.5;
/** Metres from a boxed-in doable to one whose sides it may borrow */
const borrowWithin = 1;
/** Metres a stand may move onto the navmesh */
const standSnap = 0.1;
const tmpNearest = createFindNearestPolyResult();
const tmpClosest = createGetClosestPointOnPolyResult();
