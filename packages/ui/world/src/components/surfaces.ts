import type { UseStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import type { State as WorldState } from "./World";

/** The `meta.surface` tops in a room, e.g. tables: each edge's ways along and inwards, and the tops level with it */
export function surfacesIn(w: UseStateRef<WorldState>, room: { gmId: number; roomId: number }): Surface[] {
  const tops: Surface[] = [];
  for (const d of w.decor.byRoom[room.gmId]?.[room.roomId] ?? []) {
    const outline = d.meta.refinedOutline as undefined | Geom.VectJson[];
    if (d.meta.surface !== true || outline === undefined) continue;
    const next = (i: number) => outline[(i + 1) % outline.length];
    /** Which way round it runs: its inside is to that side of every edge, concave or not */
    const side = Math.sign(outline.reduce((sum, a, i) => sum + a.x * next(i).y - next(i).x * a.y, 0)) || 1;
    const edges = outline.flatMap((a, i) => {
      const b = next(i);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (length === 0) return [];
      const along = { x: ((b.x - a.x) / length) * side, y: ((b.y - a.y) / length) * side };
      return [{ a, b, along, inward: { x: -along.y, y: along.x } }];
    });
    tops.push({ outline, y3d: Number(d.meta.y) || 0, bounds: Rect.fromPoints(...outline), edges, level: [] });
  }
  for (const top of tops) top.level = tops.filter((t) => t.y3d === top.y3d);
  return tops;
}

/** Whether `p` is on a top level with `top`, as tables often abut as one top */
export function onTopAt(top: Surface, p: Geom.VectJson) {
  return top.level.some((t) => t.bounds.contains(p) && geomService.outlineProperlyContains(t.outline, p));
}

export type Surface = {
  outline: Geom.VectJson[];
  y3d: number;
  bounds: Rect;
  edges: SurfaceEdge[];
  /** The tops at its height in its room, itself included */
  level: Surface[];
};

/** An edge from `a` to `b`, unit `along` it and `inward`, so its inside is that way */
export type SurfaceEdge = { a: Geom.VectJson; b: Geom.VectJson; along: Geom.VectJson; inward: Geom.VectJson };
