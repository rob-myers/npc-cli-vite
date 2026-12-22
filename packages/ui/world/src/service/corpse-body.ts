import * as THREE from "three/webgpu";
import type { Npc } from "../components/npc";
import { corpseConfig } from "../const.npc";
import { meshPart } from "./gun-beam";
import { corpseColliderKey } from "./physics-bijection";

/**
 * Where a corpse lies, along their side then ahead from `x, z` as they face `ry`.
 * `hull` is their whole footprint, and `parts` each part's, with its height.
 */
export type CorpseBody = {
  x: number;
  z: number;
  ry: number;
  hull: THREE.Vector2[];
  box: THREE.Box2;
  /** Its highest part's height: as a uniform cuboid, for whoever is out of sight */
  top: number;
  parts: CorpsePart[];
};

/**
 * Where a fall's body lies as it ends, along their side then ahead from where they stood, and their head's path down:
 * each point with its height. Scaled by the npc's size — see `footprintsOf`
 */
export type Footprint = { hull: THREE.Vector2[]; heads: { x: number; y: number; h: number }[]; lifts: number[] };

/** One part of a corpse's footprint, e.g. a shin, its height, and the box round it: a point outside skips its hull */
export type CorpsePart = { hull: THREE.Vector2[]; top: number; box: THREE.Box2 };

/**
 * Where `npc`'s body lies, fitted round their parts as posed, e.g. a corpse's. `null` if none is found.
 * `capHead`: a head no higher than the rest, so a big one never lifts walkers high
 */
export function bodyOf(npc: Npc, capHead = true): null | CorpseBody {
  npc.group?.updateWorldMatrix(true, true);
  return bodyOfMesh(npc.skinnedMesh, npc.position.x, npc.position.z, npc.rotation.y, capHead);
}

/** Metres the lowest corner of `mesh`'s parts is above its root, as posed, its world matrices up to date. A big head's goes unread */
export function lowestOfMesh(mesh: THREE.SkinnedMesh) {
  let low = Number.POSITIVE_INFINITY;
  for (const name of corpseParts) {
    const found = name === "head" ? null : meshPart(mesh, name);
    if (found === null) continue;
    const { min, max } = found.box;
    const e = found.bone.matrixWorld.elements;
    // a corner's height is linear in it: each axis takes whichever end is lower
    const y = e[13] + Math.min(e[1] * min.x, e[1] * max.x) + Math.min(e[5] * min.y, e[5] * max.y);
    low = Math.min(low, y + Math.min(e[9] * min.z, e[9] * max.z));
  }
  return low;
}

/** As `bodyOf`, round any copy of the rig as posed, from `x, z` facing `ry`, its world matrices up to date */
export function bodyOfMesh(
  mesh: THREE.SkinnedMesh,
  x: number,
  z: number,
  ry: number,
  capHead = true,
): null | CorpseBody {
  const [points, parts] = [[] as THREE.Vector2[], [] as CorpsePart[]];
  let head: null | CorpsePart = null;
  for (const name of corpseParts) {
    const found = meshPart(mesh, name);
    if (found === null) continue;
    const { min, max } = found.box;
    const [corners, part] = [[] as THREE.Vector2[], { hull: [] as THREE.Vector2[], top: 0, box: new THREE.Box2() }];
    for (let i = 0; i < 8; i++) {
      const p = tmpCorner.set(i & 1 ? max.x : min.x, i & 2 ? max.y : min.y, i & 4 ? max.z : min.z);
      p.applyMatrix4(found.bone.matrixWorld);
      corners.push(toBody(p.x - x, p.z - z, ry, new THREE.Vector2()));
      part.top = Math.max(part.top, p.y);
    }
    part.hull = convexHull(corners);
    part.box.setFromPoints(part.hull);
    points.push(...corners);
    parts.push(part);
    if (name === "head") head = part;
  }
  // a big head would have them stand high on it
  if (head !== null && capHead)
    head.top = Math.min(head.top, Math.max(...parts.filter((p) => p !== head).map((p) => p.top)));
  if (points.length === 0) return null;
  const hull = convexHull(points);
  const top = Math.max(...parts.map((p) => p.top));
  return { x, z, ry, hull, box: new THREE.Box2().setFromPoints(hull), top, parts };
}

/** A rigid box's body, e.g. an item on the floor: its middle at `x, z` facing `ry`, `hw` across and `hd` ahead either way, and its top */
export function boxBody(x: number, z: number, ry: number, hw: number, hd: number, top: number): CorpseBody {
  const hull = convexHull([-1, 1].flatMap((u) => [-1, 1].map((v) => new THREE.Vector2(u * hw, v * hd))));
  const box = new THREE.Box2().setFromPoints(hull);
  /** A foot sinks into a body by `sink`, but into a box not at all */
  const height = top + corpseConfig.sink;
  return { x, z, ry, hull, box, top: height, parts: [{ hull, top: height, box: box.clone() }] };
}

/** The physics worker's message for a sensor round where `npcKey`'s corpse lies */
export function corpseCollider(npcKey: string, body: CorpseBody): WW.MsgToWorker {
  return bodyCollider(corpseColliderKey(npcKey), body, { corpse: npcKey });
}

/** The physics worker's message for a sensor round an item on the floor, telling who enters it its `decorKey` */
export function itemCollider(colliderKey: string, body: CorpseBody, decorKey: string): WW.MsgToWorker {
  return bodyCollider(colliderKey, body, { item: decorKey }, corpseConfig.itemMargin);
}

/** The physics worker's message for a sensor `margin` round a body, as `colliderKey`, telling who enters it `userData` */
export function bodyCollider(
  colliderKey: string,
  { x, z, ry, hull }: CorpseBody,
  userData: Record<string, string>,
  margin = corpseConfig.margin,
): WW.MsgToWorker {
  const [side, ahead] = [
    { x: Math.cos(ry), y: -Math.sin(ry) },
    { x: -Math.sin(ry), y: -Math.cos(ry) },
  ];
  const rect = new THREE.Box2().setFromPoints(hull).expandByScalar(margin);
  // a rect runs `width` along its angle from its corner, and `height` at right angles: here `side` and back
  return {
    type: "add-physics-colliders",
    colliders: [
      {
        type: "rect",
        colliderKey,
        x: x + rect.min.x * side.x + rect.max.y * ahead.x,
        y: z + rect.min.x * side.y + rect.max.y * ahead.y,
        width: rect.max.x - rect.min.x,
        height: rect.max.y - rect.min.y,
        angle: -ry,
        userData,
      },
    ],
  };
}

/** Whether a corpse's body crosses the strip `length` along `way` from `from`, `half` either side of it */
export function bodyCrosses(
  body: Pick<CorpseBody, "x" | "z" | "ry"> & { hull: Geom.VectJson[] },
  from: Geom.VectJson,
  way: Geom.VectJson,
  length: number,
  half: number,
) {
  const [c, s] = [Math.cos(body.ry), Math.sin(body.ry)];
  /** The hull along `way` then across it, from `from` */
  const hull = body.hull.map((v) => {
    const [dx, dz] = [body.x + v.x * c - v.y * s - from.x, body.z - v.x * s - v.y * c - from.y];
    return { a: dx * way.x + dz * way.y, b: dx * way.y - dz * way.x };
  });
  const strip = [
    { a: 0, b: -half },
    { a: 0, b: half },
    { a: length, b: half },
    { a: length, b: -half },
  ];
  // apart if either's edges separate them
  for (const [poly, other] of [
    [strip, hull],
    [hull, strip],
  ])
    for (let i = 0; i < poly.length; i++) {
      const [p, q] = [poly[i], poly[(i + 1) % poly.length]];
      const n = { a: q.b - p.b, b: p.a - q.a };
      const [lo, hi] = spanOf(poly, n);
      const [otherLo, otherHi] = spanOf(other, n);
      if (otherHi < lo || hi < otherLo) return false;
    }
  return true;
}

/** How far up a body's ramp `at` is: `0` off it, `1` from `ramp` inside its edge */
export function upRamp(hull: THREE.Vector2[], at: THREE.Vector2) {
  let depth = Infinity;
  for (let i = 0, n = hull.length; i < n; i++) {
    const a = hull[i];
    const b = hull[i + 1 === n ? 0 : i + 1];
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    // anticlockwise, so its inside is on each edge's left
    const cross = ex * (at.y - a.y) - ey * (at.x - a.x);
    if (cross <= 0) return 0; // outside, as most points are
    const d = cross / Math.sqrt(ex * ex + ey * ey);
    if (d < depth) depth = d;
  }
  const u = THREE.MathUtils.clamp(depth / corpseConfig.ramp, 0, 1);
  return u * u * (3 - 2 * u);
}

/** A world offset `dx, dz` along one facing `ry`'s side then ahead */
export function toBody(dx: number, dz: number, ry: number, out: THREE.Vector2) {
  const [c, s] = [Math.cos(ry), Math.sin(ry)];
  return out.set(dx * c - dz * s, -dx * s - dz * c);
}

/** The parts a corpse's body is fitted round */
export const corpseParts = [
  ...["head", "chest", "stomach", "hips"],
  ...["leftarm", "rightarm", "leftforearm", "rightforearm"],
  ...["leftthigh", "rightthigh", "leftshin", "rightshin"],
];

/**
 * Convex `hull` with at most `n` points, never smaller: each step drops the edge whose neighbours, extended to meet,
 * add the least area
 */
export function simplifyHull(hull: THREE.Vector2[], n: number) {
  const out = hull.map((v) => v.clone());
  while (out.length > n) {
    const m = out.length;
    let [best, area, meet] = [-1, Number.POSITIVE_INFINITY, null as null | THREE.Vector2];
    for (let i = 0; i < m; i++) {
      const [a, b, c, d] = [out[(i + m - 1) % m], out[i], out[(i + 1) % m], out[(i + 2) % m]];
      const p = lineMeet(a, b, d, c);
      if (p === null || p.clone().sub(b).dot(b.clone().sub(a)) < 0 || p.clone().sub(c).dot(c.clone().sub(d)) < 0)
        continue;
      const added = Math.abs((c.x - b.x) * (p.y - b.y) - (c.y - b.y) * (p.x - b.x)) / 2;
      if (added < area) [best, area, meet] = [i, added, p];
    }
    if (meet === null) break;
    out[best] = meet;
    out.splice((best + 1) % m, 1);
  }
  return out;
}

/** Where the line through `a, b` meets the one through `c, d`, else `null` if parallel */
function lineMeet(a: THREE.Vector2, b: THREE.Vector2, c: THREE.Vector2, d: THREE.Vector2) {
  const [rx, ry, sx, sy] = [b.x - a.x, b.y - a.y, d.x - c.x, d.y - c.y];
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  return new THREE.Vector2(a.x + t * rx, a.y + t * ry);
}

/** The anticlockwise convex hull of `points` (Andrew's monotone chain) */
function convexHull(points: THREE.Vector2[]) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: THREE.Vector2, a: THREE.Vector2, b: THREE.Vector2) =>
    (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: THREE.Vector2[]) => {
    const out: THREE.Vector2[] = [];
    for (const p of list) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= 0) out.pop();
      out.push(p);
    }
    out.pop(); // the other half starts with it
    return out;
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

/** The least and most of `points` along `n` */
function spanOf(points: { a: number; b: number }[], n: { a: number; b: number }) {
  const dots = points.map((p) => p.a * n.a + p.b * n.b);
  return [Math.min(...dots), Math.max(...dots)];
}

const tmpCorner = new THREE.Vector3();
