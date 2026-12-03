import { npcQuery, requestDetached } from "./plan.main";

/**
 * A corner `walker` may bend via round `stop`, where one of `radius` stands or will, as one walk (`w.e.redirect`).
 * Their `route` is where they stand then their corners. Else why not, e.g. `detour 1.40m`
 */
export function cornerPast(
  walker: JshCli.Npc,
  route: Geom.VectJson[],
  stop: Geom.VectJson,
  radius: number,
  { pass, detour: most }: { pass: number; detour: number },
): string | Corner {
  const on = nearestOnRoute(route, stop);
  if (on === null) return "no route";
  const away = unit(on.at.x - stop.x, on.at.y - stop.y) ?? { x: -on.dir.y, y: on.dir.x };
  const [by, next, was] = [radiusOf(walker) + radius + pass, route[on.i + 1], lengthOf(route.slice(0, on.i + 2))];
  // pushed out until both straight lines through it keep `by` from `stop`, or the detour is too long
  let [via, detour] = [stop, Infinity];
  for (let k = by; k <= by + most; k += pushBy) {
    via = { x: stop.x + away.x * k, y: stop.y + away.y * k };
    detour = dist(walker.point, via) + dist(via, next) - was;
    if (detour > most || Math.min(segDist(stop, walker.point, via), segDist(stop, via, next)) >= by) break;
  }
  if (detour > most) return `detour ${detour.toFixed(2)}m`;
  const rest = route.slice(on.i + 1);
  const legs = [[walker.point, via], [via, next], ...rest.slice(1).map((p, i) => [rest[i], p])];
  const nearest = Math.min(...legs.map(([a, b]) => segDist(stop, a, b)));
  return nearest < by ? `their way on passes ${nearest.toFixed(2)}m off` : { via, next, detour, off: { at: stop, by } };
}

/** Checks `corner` on the fast worker, then bends `walker` via it: `null`, else why not */
export async function bendVia(w: JshCli.WorldState, walker: JshCli.Npc, { via, next, off }: Corner) {
  const at = await requestDetached(w, { key: "detour", npc: npcQuery(w, walker), via, on: next, off });
  if (typeof at === "string") return at;
  return w.e.redirect(walker.key, at, next, off) ? null : "not walking";
}

/** Metres along `route` */
export const lengthOf = (route: Geom.VectJson[]) => route.slice(1).reduce((sum, p, i) => sum + dist(route[i], p), 0);

/** The point of `route` nearest `p`, the index of its stretch, and that stretch's way, else `null` */
function nearestOnRoute(route: Geom.VectJson[], p: Geom.VectJson) {
  let best: null | { at: Geom.VectJson; i: number; dir: Geom.VectJson; d: number } = null;
  for (let i = 0; i < route.length - 1; i++) {
    const [a, b] = [route[i], route[i + 1]];
    const [ux, uy] = [b.x - a.x, b.y - a.y];
    const len = Math.hypot(ux, uy);
    if (len < 1e-6) continue;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / (len * len)));
    const at = { x: a.x + t * ux, y: a.y + t * uy };
    const d = dist(p, at);
    if (best === null || d < best.d) best = { at, i, dir: { x: ux / len, y: uy / len }, d };
  }
  return best;
}

/** Metres from `p` to the segment `a` to `b` */
function segDist(p: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson) {
  const [ux, uy] = [b.x - a.x, b.y - a.y];
  const lenSq = ux * ux + uy * uy;
  const t = lenSq < 1e-12 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * ux + (p.y - a.y) * uy) / lenSq));
  return Math.hypot(p.x - a.x - t * ux, p.y - a.y - t * uy);
}

const dist = (u: Geom.VectJson, v: Geom.VectJson) => Math.hypot(u.x - v.x, u.y - v.y);
/** Their body's radius: their agent's, else their skin's */
export function radiusOf(npc: JshCli.Npc) {
  return npc.agent?.radius ?? npc.agentRadius;
}
/** `(x, y)` of length 1, else `null` if too short to say */
export function unit(x: number, y: number) {
  const len = Math.hypot(x, y);
  return len < 1e-6 ? null : { x: x / len, y: y / len };
}

/** A corner to bend via, the walker's next corner past it, the metres it adds, and what it keeps them `by` from */
export type Corner = {
  via: Geom.VectJson;
  next: Geom.VectJson;
  detour: number;
  off: { at: Geom.VectJson; by: number };
};

/** A corner is pushed out this far at a time, in metres */
const pushBy = 0.05;
