import svgPathParser from "svg-path-parser";
import { Mat } from "./mat.js";
import { Poly } from "./poly.js";
import { Rect } from "./rect.js";
import { Vect } from "./vect.js";

class GeomService {
  /** Metres `p` is from `from` along unit `way`, then across it: positive to its left where `y` is down the page */
  alongAcross(p: Geom.VectJson, from: Geom.VectJson, way: Geom.VectJson) {
    const [dx, dy] = [p.x - from.x, p.y - from.y];
    return { along: dx * way.x + dy * way.y, across: dx * way.y - dy * way.x };
  }

  /**
   * Angled rects are rotated about `(rect.x, rect.y)`
   */
  angledRectToPoly(input: Geom.AngledRect<Geom.Rect>): Geom.Poly {
    const poly = Poly.fromRect(input.baseRect);
    poly.translate(-input.baseRect.x, -input.baseRect.y);
    poly.applyMatrix(new Mat().setRotation(input.angle));
    poly.translate(input.baseRect.x, input.baseRect.y);
    return poly.fixOrientation(); // for inverse polyToAngledRect
  }

  /**
   * Create a new inset or outset version of polygon,
   * by cutting/unioning quads.
   * - assume outer points have anticlockwise orientation.
   * - assume holes have clockwise orientation.
   */
  createInset(polygon: Geom.Poly, amount: number) {
    if (amount === 0) return [polygon.clone()];
    polygon.cleanFinalReps(); // Required

    // Compute 4-gons inset or outset along edge normals by `amount`
    const [outerQuads, ...holesQuads] = [
      {
        ring: polygon.outline,
        inset: this.insetRing(polygon.outline, amount),
      },
      ...polygon.holes.map((ring) => ({
        ring,
        inset: this.insetRing(ring, amount),
      })),
    ].map(({ ring, inset }) =>
      ring.map(
        (_, i) =>
          new Poly([ring[i].clone(), inset[i], inset[(i + 1) % ring.length], ring[(i + 1) % ring.length].clone()]),
      ),
    );

    if (amount > 0) {
      // Inset
      return Poly.cutOut(outerQuads.concat(...holesQuads), [polygon.clone()]);
    } else {
      // Outset
      return Poly.union([polygon.clone()].concat(outerQuads, ...holesQuads));
    }
  }

  /** Whether `p` is inside or on convex `poly`, wound either way. Never, with under three points */
  convexContains(poly: Geom.VectJson[], p: Geom.VectJson) {
    if (poly.length < 3) return false;
    let sign = 0;
    for (let i = 0; i < poly.length; i++) {
      const [a, b] = [poly[i], poly[(i + 1) % poly.length]];
      const side = Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));
      if (side !== 0 && sign !== 0 && side !== sign) return false;
      sign ||= side;
    }
    return true;
  }

  createOutset(polygon: Geom.Poly, amount: number) {
    return this.createInset(polygon, -amount);
  }

  /**
   * Get segment through center along 'x+'.
   */
  getAngledRectSeg({ angle, baseRect }: Geom.AngledRect<Geom.RectJson>) {
    const widthNormal = tempVect1.set(Math.cos(angle), Math.sin(angle));
    const heightNormal = tempVect2.set(-Math.sin(angle), Math.cos(angle));
    const src = new Vect(baseRect.x, baseRect.y).addScaled(heightNormal, 0.5 * baseRect.height);
    return {
      seg: [src, src.clone().addScaled(widthNormal, baseRect.width)],
      normal: heightNormal.clone().precision(6),
    };
  }

  /**
   * Find point closest to @see {p} on line segment @see {a} -> @see {b}
   * Source: https://github.com/martywallace/polyk/blob/90757dbd3d358f68c3a1a54e50710548a435ee7a/index.js#L450
   */
  getClosestOnSeg(p: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson): Geom.VectJson & { dst: number } {
    const x = p.x;
    const y = p.y;
    const x1 = a.x;
    const y1 = a.y;
    const x2 = b.x;
    const y2 = b.y;

    const A = x - x1;
    const B = y - y1;
    const C = x2 - x1;
    const D = y2 - y1;

    const dot = A * C + B * D;
    const lenSq = C * C + D * D;
    const param = dot / lenSq;

    let xx: number, yy: number;

    if (param < 0 || (x1 === x2 && y1 === y2)) {
      xx = x1;
      yy = y1;
    } else if (param > 1) {
      xx = x2;
      yy = y2;
    } else {
      xx = x1 + param * C;
      yy = y1 + param * D;
    }

    const dx = x - xx;
    const dy = y - yy;
    const dst = Math.hypot(dx, dy);

    return { dst, x: xx, y: yy };
  }

  /** The anticlockwise convex hull of `points`. Drops corners whose cross product is at most `tolerance` */
  getConvexHull<T extends Geom.VectJson>(points: T[], tolerance = 0): T[] {
    const sorted = points.slice().sort((p, q) => p.x - q.x || p.y - q.y);
    const cross = (o: T, a: T, b: T) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
    const half = (ps: T[]) => {
      const out: T[] = [];
      for (const p of ps) {
        while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], p) <= tolerance) out.pop();
        out.push(p);
      }
      out.pop(); // the other half starts with it
      return out;
    };
    return [...half(sorted), ...half(sorted.reverse())];
  }

  getDeltaDirection(direction: Geom.Direction, delta: 0 | 1 | 2 | 3): Geom.Direction {
    return ((direction + delta) % 4) as Geom.Direction;
  }

  /** Distance from `p` to segment `a` -- `b` */
  getDistanceToSeg(p: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson) {
    const abx = b.x - a.x;
    const abz = b.y - a.y;
    const lengthSq = abx * abx + abz * abz;
    const t = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.y - a.y) * abz) / lengthSq));
    return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + abz * t));
  }

  /** Distance from `p` to the nearest edge of closed `outline`, inside it or out */
  getDistanceToOutline(p: Geom.VectJson, outline: Geom.VectJson[]) {
    let least = Infinity;
    for (let i = 0; i < outline.length; i++)
      least = Math.min(least, this.getDistanceToSeg(p, outline[i], outline[(i + 1) % outline.length]));
    return least;
  }

  /** Distance between segments `a` -- `b` and `c` -- `d`: zero if they cross */
  getDistanceBetweenSegs(a: Geom.VectJson, b: Geom.VectJson, c: Geom.VectJson, d: Geom.VectJson) {
    if (this.segsCross(a, b, c, d)) return 0;
    return Math.min(
      this.getDistanceToSeg(a, c, d),
      this.getDistanceToSeg(b, c, d),
      this.getDistanceToSeg(c, a, b),
      this.getDistanceToSeg(d, a, b),
    );
  }

  getFlippedDirection(direction: Geom.Direction, axis: "x" | "y"): Geom.Direction {
    if (axis === "x") {
      return direction % 2 === 0 ? ((2 - direction) as Geom.Direction) : direction;
    } else {
      return direction % 2 === 1 ? ((4 - direction) as Geom.Direction) : direction;
    }
  }

  /**
   * Compute intersection of two infinite lines i.e.
   * 1. `lambda x. p0 + x * d0`.
   * 2. `lambda x. p1 + x * d1`.
   *
   * If they intersect non-degenerately,
   * return parameter solving (1) else `null`.
   *
   */
  getLinesIntersect(p0: Geom.VectJson, d0: Geom.VectJson, p1: Geom.VectJson, d1: Geom.VectJson): number | null {
    /**
     * Recall normal_0 is (-d0.y, d0.x).
     * No intersection if directions d0, d1 approx. parallel, ignoring colinear.
     */
    if (Math.abs(-d0.y * d1.x + d0.x * d1.y) < 0.0001) {
      return null;
    }
    return (d1.x * (p1.y - p0.y) - d1.y * (p1.x - p0.x)) / (d0.y * d1.x - d1.y * d0.x);
  }

  /**
   * Compute intersection of line segments
   * `p0 -- p1` and `q0 -- q1`
   *
   * If they intersect, return `lambda` ∊ [0, 1] s.t. intersection is
   * `p0 + (p1 - p0) * lambda`, else return `null`.
   * Where they overlap along a line, `lambda` is the first point they share.
   */
  getLineSegsIntersection(
    p0: Geom.VectJson,
    p1: Geom.VectJson,
    q0: Geom.VectJson,
    q1: Geom.VectJson,
    ignoreColinear?: boolean,
  ) {
    const dpx = p1.x - p0.x,
      dpy = p1.y - p0.y,
      dqx = q1.x - q0.x,
      dqy = q1.y - q0.y,
      /** The z component of cross product `dp ｘ dq` */
      z = -dqx * dpy + dpx * dqy;

    let s: number, t: number;

    if (z === 0) {
      if (ignoreColinear === true) return null;
      /**
       * Line segs are parallel, so both have non-normalized
       * normal (-dpy, dpx). For colinearity they must have
       * the same dot product w.r.t latter.
       */
      if (p0.x * -dpy + p0.y * dpx === q0.x * -dpy + q0.y * dpx) {
        const lenSq = dpx * dpx + dpy * dpy;
        if (lenSq === 0) return this.getDistanceToSeg(p0, q0, q1) === 0 ? 0 : null;
        s = ((q0.x - p0.x) * dpx + (q0.y - p0.y) * dpy) / lenSq;
        t = ((q1.x - p0.x) * dpx + (q1.y - p0.y) * dpy) / lenSq;
        const first = Math.max(0, Math.min(s, t));
        return first <= Math.min(1, Math.max(s, t)) ? first : null;
      }
      return null;
    }

    s = (-dpy * (p0.x - q0.x) + dpx * (p0.y - q0.y)) / z;
    t = (dqx * (p0.y - q0.y) - dqy * (p0.x - q0.x)) / z;
    if (s >= 0 && s <= 1 && t >= 0 && t <= 1) {
      return t;
    } else {
      return null;
    }
  }

  /**
   * @param p0 seg src
   * @param p1 seg dst
   * @param q point
   */
  getPerpendicularDistanceSeg(p0: Geom.VectJson, p1: Geom.VectJson, q: Geom.VectJson): number {
    const normal = tempVect1.set(-(p1.y - p0.y), p1.x - p0.x).normalize();
    const delta = tempVect2.copy(q).sub(p0);
    return Math.abs(normal.dot(delta));
  }

  getThreeRotationY(dy: number, dx: number) {
    return -Math.atan2(dy, dx) - Math.PI / 2;
  }

  /**
   * Inset/outset a ring by amount.
   */
  private insetRing(ring: Vect[], amount: number): Vect[] {
    const poly = new Poly(ring);
    const tangents = poly.tangents.outer;
    const edges = ring.map((p, i): [Vect, Vect] => [
      p.clone().translate(amount * -tangents[i].y, amount * tangents[i].x),
      ring[(i + 1) % ring.length].clone().translate(amount * -tangents[i].y, amount * tangents[i].x),
    ]);
    return edges.map((edge, i) => {
      const nextIndex = (i + 1) % edges.length;
      const nextEdge = edges[nextIndex];
      const lambda = geomService.getLinesIntersect(edge[1], tangents[i], nextEdge[0], tangents[nextIndex]);
      return lambda
        ? edge[1].translate(lambda * tangents[i].x, lambda * tangents[i].y)
        : Vect.average([edge[1], nextEdge[0]]); // Fallback
    });
  }

  isDirectionChar(input: any): input is (typeof directionChars)[number] {
    return directionChars.includes(input);
  }

  /**
   * Join disjoint triangulations
   */
  joinTriangulations(triangulations: Geom.Triangulation[]): Geom.Triangulation & { tOffsets: number[] } {
    const vs: Vect[] = [];
    const tris: [number, number, number][] = [];
    const tOffsets: number[] = [];
    let vOffset = 0;

    for (const decomp of triangulations) {
      vs.push(...decomp.vs);
      tOffsets.push(tris.length);
      tris.push(...decomp.tris.map((tri) => tri.map((x) => (x += vOffset)) as [number, number, number]));
      vOffset += decomp.vs.length;
    }
    return { vs, tris, tOffsets };
  }

  /**
   * Degrees in `(-180, 180]`. `atan2` already gives that range, but a half turn lands on `-180` or
   * `180` by the sign of a zero alone — and JSON drops that sign, so a round trip could flip it
   */
  normalizeDegrees(degrees: number) {
    const turned = ((degrees % 360) + 360) % 360;
    return turned > 180 ? turned - 360 : turned;
  }

  /** Radians in `[-π, π]` — the sibling of @see {normalizeDegrees}, whose sign hazard it lacks */
  normalizeRadians(radians: number) {
    return Math.atan2(Math.sin(radians), Math.cos(radians));
  }

  /**
   * https://github.com/davidfig/intersects/blob/master/polygon-point.js
   * polygon-point collision
   * based on https://stackoverflow.com/a/17490923/1955997
   * - Maximum distance of point to polygon's edges that triggers collision (see pointLine).
   * - We can ignore edges by setting `tolerance` as `null`.
   */
  outlineProperlyContains(outline: Geom.VectJson[], p: Geom.VectJson) {
    const length = outline.length;
    let c = false;
    let i: number, j: number;
    for (i = 0, j = length - 1; i < length; i++) {
      if (
        // eslint-disable-next-line no-mixed-operators
        outline[i].y > p.y !== outline[j].y > p.y &&
        p.x < ((outline[j].x - outline[i].x) * (p.y - outline[i].y)) / (outline[j].y - outline[i].y) + outline[i].x
      ) {
        c = !c;
      }
      j = i;
    }
    return c;
  }

  /** Whether segments `a` -- `b` and `c` -- `d` cross or touch. Not if parallel, even where they overlap */
  segsCross(a: Geom.VectJson, b: Geom.VectJson, c: Geom.VectJson, d: Geom.VectJson) {
    const side = (p: Geom.VectJson, q: Geom.VectJson, r: Geom.VectJson) =>
      Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
    return side(a, b, c) !== side(a, b, d) && side(c, d, a) !== side(c, d, b);
  }

  /** How far along unit `way` from `from` the segment `a` -- `b` runs within `half` of it, least then most: else `null` */
  segInStrip(
    [a, b]: readonly [Geom.VectJson, Geom.VectJson],
    from: Geom.VectJson,
    way: Geom.VectJson,
    half: number,
  ): null | [number, number] {
    const [p, q] = [this.alongAcross(a, from, way), this.alongAcross(b, from, way)];
    const [run, over] = [q.along - p.along, q.across - p.across];
    let [t0, t1] = [0, 1];
    if (Math.abs(over) < 1e-9) {
      if (Math.abs(p.across) > half) return null;
    } else {
      const [s, t] = [(-half - p.across) / over, (half - p.across) / over];
      [t0, t1] = [Math.max(0, Math.min(s, t)), Math.min(1, Math.max(s, t))];
      if (t0 > t1) return null;
    }
    const [u, v] = [p.along + t0 * run, p.along + t1 * run];
    return u < v ? [u, v] : [v, u];
  }

  /**
   * Convert a polygonal rectangle back into a `Rect` and `angle` s.t.
   * - rectangle needs to be rotated about its "top-left point" `(x, y)`.
   * - rectangle `width` is greater than or equal to its `height`.
   */
  polyToAngledRect(poly: Geom.Poly): Geom.AngledRect<Geom.Rect> {
    if (poly.outline.length !== 4) {
      return { angle: 0, baseRect: poly.rect }; // Fallback to AABB
    }

    const ps = poly.outline;
    const w = tempVect1.copy(ps[1]).sub(ps[0]).length;
    const h = tempVect2.copy(ps[2]).sub(ps[1]).length;

    if (w >= h) {
      return {
        baseRect: new Rect(ps[0].x, ps[0].y, w, h),
        angle: Math.atan2(tempVect1.y, tempVect1.x),
      };
    } else {
      return {
        baseRect: new Rect(ps[1].x, ps[1].y, h, w),
        angle: Math.atan2(tempVect2.y, tempVect2.x),
      };
    }
  }

  precision2d(v: Geom.VectJson, precision = 4) {
    v.x = Number(v.x.toFixed(precision));
    v.y = Number(v.y.toFixed(precision));
    return v;
  }

  /**
   * Based on https://github.com/Phrogz/svg-path-to-polygons/blob/master/svg-path-to-polygons.js.
   * - Only supports straight lines i.e. M, L, H, V, Z.
   * - Expects a __single polygon__ with ≥ 0 holes.
   */
  svgPathToPolygon(svgPathString: string): Geom.Poly | null {
    const rings: Vect[][] = [];
    let ring: Vect[] = [];

    function add(x: number, y: number) {
      ring.push(new Vect(x, y));
    }

    svgPathParser.makeAbsolute(svgPathParser.parseSVG(svgPathString)).forEach((cmd) => {
      switch (cmd.code) {
        case "M":
          rings.push((ring = []));
          add(cmd.x || 0, cmd.y || 0);
          break;
        case "L":
        case "H":
        case "V":
        case "Z":
          add(cmd.x || 0, cmd.y || 0);
          break;
        default:
          throw Error(`svg command ${cmd.command} is not supported`);
      }
    });

    const polys = rings.map((ps) => new Poly(ps));

    if (polys.length === 0) {
      return null;
    } else if (polys.length === 1) {
      return polys[0];
    }

    // Largest polygon 1st
    polys.sort((a, b) => (a.rect.area < b.rect.area ? 1 : -1));
    return new Poly(
      polys[0].outline,
      polys.slice(1).map((poly) => poly.outline),
    );
  }

  triangulationToPolys(decomp: Geom.Triangulation) {
    return decomp.tris.map(([u, v, w]) => new Poly([decomp.vs[u], decomp.vs[v], decomp.vs[w]]));
  }
}

export const geomService = new GeomService();

const tempVect1 = new Vect();
const tempVect2 = new Vect();

/**
 * Aligned to `Geom.Direction`.
 */
export const directionChars = ["n", "e", "s", "w"] as const;
