import { isDoorAreaId } from "@npc-cli/ui__world/worker/nav-util";
import { ANY_QUERY_FILTER, createFindNearestPolyResult, findNearestPoly, getNodeByRef, type NavMesh } from "navcat";
import { dist, lengthOf } from "../route";
import { pathTo, slideTo } from "./plan.worker";
import { stagger } from "./stagger";

/**
 * A regular polygon with a corner for each npc, as near `to` as it fits: full size if it can be, else smaller,
 * else about the nearest of `spots` where it fits. With none, they stand in a line
 */
export function planSquad(query: WW.SquadQuery, spots: Geom.VectJson[], navMesh: null | NavMesh) {
  if (navMesh === null) throw Error("no navmesh");
  const { npcs, to } = query;
  const near = nearOffsets.map(({ x, y }) => ({ x: to.x + x, y: to.y + y })).filter((p) => isOpen(navMesh, p, to));
  const far = spots.toSorted((a, b) => dist(a, to) - dist(b, to));
  const tries = [
    ...sides.flatMap((side) => near.map((centre) => ({ centre, side }))),
    ...far.flatMap((centre) => sides.map((side) => ({ centre, side }))),
  ];
  for (const { centre, side } of tries) {
    const plan = planAbout(query, centre, side, navMesh);
    if (plan !== null) return plan;
  }
  const plan = planLine(isStandable(navMesh, to) ? query : { ...query, to: far[0] ?? to }, navMesh);
  if (plan === null) throw Error(`no room there for ${npcs.length}`);
  return plan;
}

/** Of the ways a polygon about `centre` may be turned, the one reached with the fewest clashes, then the least waiting */
function planAbout(query: WW.SquadQuery, centre: Geom.VectJson, side: number, navMesh: NavMesh) {
  const { npcs } = query;
  let best: null | Plan = null;
  for (let turn = 0; turn < turns; turn++) {
    const corners = polygonAbout(centre, npcs.length, side, turn / turns);
    if (corners.every((p) => isClear(p, query) && isOpen(navMesh, p, centre)) === false) continue;
    const plan = planTo(npcs, matchCorners(npcs, corners), navMesh);
    if (plan === null) continue;
    if (best === null || costOf(plan) < costOf(best)) best = { ...plan, corners, inLine: false };
    if (costOf(best) === 0) break; // all together
  }
  return best;
}

/** Each one's route to their own of `ends`, and their waits, or `null` if one cannot get there */
function planTo(npcs: WW.SquadWalker[], ends: Geom.VectJson[], navMesh: NavMesh) {
  const routes = ends.map((p, i) => routeTo(navMesh, npcs[i], p));
  if (routes.every((route) => route !== null) === false) return null;
  return { routes, ...stagger(npcs.map(({ speed, radius }, i) => ({ route: routes[i], speed, radius }))) };
}

/** In a line back from `to`, whoever has least far to walk at the front, so none must pass another. `null` with no room */
function planLine(query: WW.SquadQuery, navMesh: NavMesh): null | Plan {
  const { npcs, to } = query;
  const routes = npcs.map((npc) => routeTo(navMesh, npc, to));
  if (routes.every((route) => route !== null) === false) return null;
  /** Front to back */
  const order = [...npcs.keys()].sort((i, j) => lengthOf(routes[i]) - lengthOf(routes[j]));
  const last = order[order.length - 1];
  const corners = lineAlong(query, npcs[last], routes[last], navMesh);
  if (corners === null) return null;
  const ends = npcs.map((_, i) => corners[order.indexOf(i)]);
  const plan = planTo(npcs, ends, navMesh);
  return plan && { ...plan, corners, inLine: true };
}

/**
 * Places for them all back from the end of `npc`'s `route`, none in a doorway, else `null`.
 * A route too short goes on straight back from where it starts
 */
function lineAlong(query: WW.SquadQuery, npc: WW.SquadWalker, route: Geom.VectJson[], navMesh: NavMesh) {
  if (route.length < 2) return null;
  const count = query.npcs.length;
  const way = route.toReversed();
  const [p, q] = way.slice(-2);
  const [leg, more] = [dist(p, q), lineStep * (count + 2) - lengthOf(way)];
  if (leg > 0 && more > 0) way.push(slideTo(navMesh, asNpc(npc), lerp(p, q, 1 + more / leg)) ?? q);

  const places: Geom.VectJson[] = [];
  for (const point of way.slice(1).flatMap((b, i) => pointsFrom(way[i], b))) {
    if (places.some((place) => dist(place, point) < lineStep)) continue;
    if (isClear(point, query) && isStandable(navMesh, point) && places.push(point) === count) return places;
  }
  return null;
}

/** The corners of a regular `n`-gon with sides of `side` metres, turned by `turn` of the angle between two */
function polygonAbout({ x, y }: Geom.VectJson, n: number, side: number, turn: number) {
  const reach = n === 1 ? 0 : side / (2 * Math.sin(Math.PI / n));
  return Array.from({ length: n }, (_, i) => {
    const angle = (2 * Math.PI * (i + turn)) / n;
    return { x: x + reach * Math.cos(angle), y: y + reach * Math.sin(angle) };
  });
}

/** The corner each npc takes. Two swap whilst that shortens their squared distances, after which no straight routes cross */
function matchCorners(npcs: WW.SquadWalker[], corners: Geom.VectJson[]) {
  const taken = [...corners];
  const cost = (i: number, p: Geom.VectJson) => dist(npcs[i].point, p) ** 2;
  for (let swapped = true; swapped; ) {
    swapped = false;
    for (let i = 0; i < taken.length; i++)
      for (let j = i + 1; j < taken.length; j++) {
        const [p, q] = [taken[i], taken[j]];
        if (cost(i, q) + cost(j, p) >= cost(i, p) + cost(j, q) - 1e-6) continue;
        [taken[i], taken[j], swapped] = [q, p, true];
      }
  }
  return taken;
}

/** Their route from where they stand to `to`, else `null` */
function routeTo(navMesh: NavMesh, npc: WW.SquadWalker, to: Geom.VectJson) {
  const route = pathTo(navMesh, asNpc(npc), to);
  // a partial path ends short of it
  return route !== null && route.length > 0 && dist(route[route.length - 1], to) < 0.1 ? route : null;
}

/** The straight line from `a` to `b` stays on the navmesh, and out of doorways */
const isOpen = (navMesh: NavMesh, a: Geom.VectJson, b: Geom.VectJson) =>
  pointsFrom(a, b).every((p) => isStandable(navMesh, p));

/** Points `sampleStep` apart from `a` to just short of `b` */
function pointsFrom(a: Geom.VectJson, b: Geom.VectJson) {
  const steps = Math.ceil(dist(a, b) / sampleStep) || 1;
  return Array.from({ length: steps }, (_, i) => lerp(a, b, i / steps));
}

const lerp = (a: Geom.VectJson, b: Geom.VectJson, t: number) => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

/** On the navmesh, and not in a doorway */
function isStandable(navMesh: NavMesh, { x, y }: Geom.VectJson) {
  const near = findNearestPoly(createFindNearestPolyResult(), navMesh, [x, 0, y], onMeshExtents, ANY_QUERY_FILTER);
  if (near.success === false || isDoorAreaId(getNodeByRef(navMesh, near.nodeRef).area)) return false;
  return Math.hypot(near.position[0] - x, near.position[2] - y) <= onMeshExtents[0];
}

const asNpc = (npc: WW.SquadWalker): WW.NpcQuery => ({ ...npc, key: "", nodeRef: -1, grKey: null });

/** Whether any of the squad would keep clear there of those not of it */
const isClear = (p: Geom.VectJson, { npcs, others }: WW.SquadQuery) =>
  others.every((o) => npcs.every((npc) => dist(p, o.point) >= o.radius + npc.radius + bodyGap));

/** Any clash costs more than any waiting */
const costOf = ({ clashes, waits }: Pick<Plan, "clashes" | "waits">) =>
  1000 * clashes + waits.reduce((sum, secs) => sum + secs, 0);

type Plan = Extract<WW.SpotAnswer, { corners: unknown }>;

/** Metres between neighbouring corners: the first that fits */
const sides = [1, 0.8, 0.65];
/** Centres tried about the point, 0.2m apart and within 0.6m, nearest first */
const nearOffsets = Array.from({ length: 49 }, (_, i) => ({ x: 0.2 * ((i % 7) - 3), y: 0.2 * (Math.floor(i / 7) - 3) }))
  .filter(({ x, y }) => Math.hypot(x, y) < 0.61)
  .sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y));
/** Metres between neighbours in a line */
const lineStep = 0.7;
/** How many ways it is turned, evenly up to the next corner */
const turns = 6;
/** Metres kept from the bodies of those not of the squad */
const bodyGap = 0.2;
/** Metres between the points tried along a line */
const sampleStep = 0.1;
const onMeshExtents: [number, number, number] = [0.02, 0.5, 0.02];
