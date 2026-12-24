import { Mat, type Poly, Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import type { QueryFilter } from "navcat";
import { obstacleBottom } from "../service/spot-sight";
import type { NpcAnimation } from "./npc-animation";

/**
 * Metres of floor a lying body has along unit `way` from `at`, at most `length`: the navmesh's, then on past its edge
 * to a wall or obstacle in the same room. If `under`, on under chairs and tables too
 */
export function lieRoom(
  anim: NpcAnimation,
  at: Geom.VectJson,
  nodeRef: number,
  length: number,
  way: Geom.VectJson,
  filter: QueryFilter,
  under = false,
) {
  const room = anim.npc.roomAhead(at, nodeRef, length, way, way, filter).room;
  if (room >= length) return room;
  const start = anim.w.findRoomContaining(at, false);
  if (start === null) return room;
  for (let t = room + lieStep; t < length + lieStep; t += lieStep) {
    const p = { x: at.x + way.x * Math.min(t, length), y: at.y + way.y * Math.min(t, length) };
    if (onFloorOf(anim, start, p, under) === false) return Math.max(room, t - lieStep);
  }
  return length;
}

/** Whether a lying body may cover `p`: floor off `room`, clear of obstacles, or under a chair or table if `under` */
function onFloorOf(anim: NpcAnimation, room: Geomorph.GmRoomId, p: Geom.VectJson, under: boolean) {
  const gm = anim.w.gms[room.gmId];
  const local = gm.inverseMatrix.transformPoint({ x: p.x, y: p.y });
  if (reachable(anim, room, anim.w.gmsData.hitAt(gm, local)) === false) return false;
  return slabsOf(gm).every((s) => !s.rect.contains(local) || !s.poly.contains(local) || (under && s.over));
}

/** Whether a body in `room` may lie on what the room-hit canvas holds: that room, or an open door off it and the room beyond */
function reachable(
  anim: NpcAnimation,
  room: Geomorph.GmRoomId,
  hit: ReturnType<NpcAnimation["w"]["gmsData"]["hitAt"]>,
) {
  if (hit === null || hit.type === "window") return false;
  if (hit.type === "room" && hit.roomId === room.roomId) return true;
  const isOpen = (doorId: number) => doorPassable(anim, `g${room.gmId}d${doorId}`);
  const { doors } = anim.w.gms[room.gmId];
  if (hit.type === "door") return isOpen(hit.doorId) && doors[hit.doorId].roomIds.includes(room.roomId);
  return doors.some(
    ({ roomIds }, doorId) => roomIds.includes(room.roomId) && roomIds.includes(hit.roomId) && isOpen(doorId),
  );
}

/**
 * What a body lying within convex `hull` (world `x, y`) crosses that it may not lie over, else `null`, its middle on floor:
 * walls, windows, shut doors and obstacles, bar chairs and tables if `under`
 */
export function hullBlocker(anim: NpcAnimation, blockers: Blockers, hull: Geom.VectJson[], under: boolean) {
  const { room, segs, obstacles } = blockers;
  if (room === null) return "no room";
  const gm = anim.w.gms[room.gmId];
  const local = hull.map(({ x, y }) => gm.inverseMatrix.transformPoint({ x, y }));
  const box = Rect.fromPoints(...local);
  const seg = segs.find(({ rect, seg }) => rect.intersects(box) && crossesConvex(local, seg[0], seg[1]));
  if (seg !== undefined) return seg.kind;
  const crossed = (o: (typeof obstacles)[number]) =>
    o.rect.intersects(box) && o.poly.outline.some((p, i, ps) => crossesConvex(local, p, ps[(i + 1) % ps.length]));
  const obstacle = obstacles.findIndex((o) => !(under && o.over) && crossed(o));
  if (obstacle !== -1) return `obstacle ${obstacles[obstacle].poly.meta.symKey ?? obstacle}`;
  const [sx, sy] = local.reduce(([x, y], p) => [x + p.x, y + p.y], [0, 0]);
  const mid = anim.w.gmsData.hitAt(gm, { x: sx / local.length, y: sy / local.length });
  return reachable(anim, room, mid) ? null : `middle off floor (${mid?.type ?? "wall"})`;
}

/** Metres from where `anim`'s npc sits along world `way` to the edge of the obstacle they sit on, else 0 */
export function seatEdge(anim: NpcAnimation, way: Geom.VectJson) {
  const { w, npc } = anim;
  const meta = w.decor.byKey[w.npc.npcToDoable[npc.key] ?? ""]?.meta;
  if (typeof meta?.obstacleId !== "number" || typeof meta.gmId !== "number") return 0;
  const gm = w.gms[meta.gmId];
  const ps = slabsOf(gm)[meta.obstacleId]?.poly.outline ?? [];
  // cast across the seat, in its geomorph's frame, to its furthest edge
  const p = gm.inverseMatrix.transformPoint({ x: npc.point.x, y: npc.point.y });
  const q = gm.inverseMatrix.transformPoint({
    x: npc.point.x + way.x * seatAcross,
    y: npc.point.y + way.y * seatAcross,
  });
  const crossed = ps.map((u, i) => geomService.getLineSegsIntersection(p, q, u, ps[(i + 1) % ps.length], true) ?? 0);
  return seatAcross * Math.max(0, ...crossed);
}

/**
 * Whether a head's path (world `x, y`, height `h`), falling or getting up, never passes through a nearby chair or table's top:
 * never into its thickness, nor from above it to below
 */
export function headsClear(anim: NpcAnimation, blockers: Blockers, heads: { x: number; y: number; h: number }[]) {
  const { room, obstacles } = blockers;
  if (room === null) return false;
  const gm = anim.w.gms[room.gmId];
  const local = heads.map(({ x, y, h }) => ({ ...gm.inverseMatrix.transformPoint({ x, y }), h }));
  return obstacles.every((s) => {
    if (!s.over) return true;
    const over = local.filter((p) => s.rect.contains(p) && s.poly.contains(p));
    const into = over.some(({ h }) => h + headRadius > s.top - s.thick && h - headRadius < s.top);
    return !into && (!over.some(({ h }) => h >= s.top) || !over.some(({ h }) => h < s.top - s.thick));
  });
}

/** Whether segment `u, v` crosses convex polygon `poly`'s edges, or lies within it */
function crossesConvex(poly: Geom.VectJson[], u: Geom.VectJson, v: Geom.VectJson) {
  return insideConvex(poly, u) || poly.some((p, i) => segsCross(p, poly[(i + 1) % poly.length], u, v));
}

/** Whether `p` is inside convex polygon `poly`, wound either way */
function insideConvex(poly: Geom.VectJson[], p: Geom.VectJson) {
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
    const side = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
    if (side !== 0 && sign !== 0 && side !== sign) return false;
    sign ||= side;
  }
  return true;
}

/** Whether segments `a, b` and `c, d` cross */
function segsCross(a: Geom.VectJson, b: Geom.VectJson, c: Geom.VectJson, d: Geom.VectJson) {
  const orient = (p: Geom.VectJson, q: Geom.VectJson, r: Geom.VectJson) =>
    Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return orient(a, b, c) !== orient(a, b, d) && orient(c, d, a) !== orient(c, d, b);
}

/**
 * What a lying body may not cross within `nearBy` of where `anim`'s npc stands, in its geomorph's frame: walls, windows,
 * shut doors and obstacles. Gathered once per fit, which tests many bodies against them
 */
export function nearBlockers(anim: NpcAnimation): Blockers {
  const { npc, w } = anim;
  const room = w.npc.npcToRoom.get(npc.key);
  if (room === undefined) return { room: null, segs: [], obstacles: [] };
  const { gmId } = room;
  const gm = w.gms[gmId];
  const c = gm.inverseMatrix.transformPoint({ x: npc.point.x, y: npc.point.y });
  const box = new Rect(c.x - nearBy, c.y - nearBy, 2 * nearBy, 2 * nearBy);
  const { segs, obstacles } = blockersOf(anim, gmId);
  const shut = gm.doors.flatMap(({ seg }, doorId) =>
    doorPassable(anim, `g${gmId}d${doorId}`)
      ? []
      : [{ seg, rect: Rect.fromPoints(...seg), kind: `shut door g${gmId}d${doorId}` }],
  );
  const within = <T extends { rect: Rect }>(list: T[]) => list.filter(({ rect }) => rect.intersects(box));
  return { room, segs: within([...segs, ...shut]), obstacles: within(obstacles) };
}

/** Whether a body may lie through door `gdKey`: open, else not held and theirs to open, which their fall does — see `markDoorways` */
export function doorPassable(anim: NpcAnimation, gdKey: Geomorph.GmDoorKey) {
  const door = anim.w.door.byKey[gdKey];
  return door !== undefined && (door.open || (door.held === false && anim.w.e.npcCanAccess(anim.npc.key, gdKey)));
}

/** What a lying body may not cross in `gmId`, in its own frame: its walls and windows, and its obstacles */
function blockersOf(anim: NpcAnimation, gmId: number) {
  const gm = anim.w.gms[gmId];
  let found = blockersByGm.get(gm);
  if (found === undefined) {
    const { wallSegs, windowSegs } = anim.w.gmsData.byKey[gm.key];
    const segs = [
      ...wallSegs.map(({ seg }) => ({ seg, rect: Rect.fromPoints(...seg), kind: "wall" })),
      ...windowSegs.map(({ seg }) => ({ seg, rect: Rect.fromPoints(...seg), kind: "window" })),
    ];
    found = { segs, obstacles: slabsOf(gm) };
    blockersByGm.set(gm, found);
  }
  return found;
}

/**
 * Each obstacle of `gm` in its own frame, its top and that top's thickness down to where its skirt ends, as drawn.
 * One may lie under a chair or table drawn open beneath it, at least `underClear` up
 */
function slabsOf(gm: Geomorph.LayoutInstance) {
  let slabs = slabsByGm.get(gm);
  if (slabs === undefined) {
    slabs = gm.obstacles.map(({ origPoly, transform, height, meta }) => {
      const poly = origPoly.clone().applyMatrix(new Mat(transform));
      const bottom = obstacleBottom(height, meta);
      const over = (meta.chair === true || meta.table === true) && bottom >= underClear;
      return { poly, rect: poly.rect, top: height, thick: height - bottom, over };
    });
    slabsByGm.set(gm, slabs);
  }
  return slabs;
}

/** Metres across a seat its far edge is looked for */
const seatAcross = 3;
/** Metres between the points tried past the navmesh's edge */
const lieStep = 0.1;
/** Metres up a chair or table must be open beneath, for a body to lie under it */
const underClear = 0.3;
/** Metres round a head's middle, which may not reach into a chair or table's top */
const headRadius = 0.1;
/** Metres round where they stand that a fall, its leeway or a stagger may reach */
const nearBy = 3.5;
const blockersByGm = new WeakMap<Geomorph.LayoutInstance, Omit<Blockers, "room">>();

/** What a lying body in `room` may not cross, in its geomorph's frame — see `nearBlockers` */
export type Blockers = {
  room: null | Geomorph.GmRoomId;
  segs: { seg: [Geom.VectJson, Geom.VectJson]; rect: Rect; kind: string }[];
  obstacles: ReturnType<typeof slabsOf>;
};
const slabsByGm = new WeakMap<
  Geomorph.LayoutInstance,
  { poly: Poly; rect: Rect; top: number; thick: number; over: boolean }[]
>();
