import type { UseStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { decorCuboidHeight, inventoryConfig, sguToWorldScale } from "../const.env";
import type { State as WorldState } from "./World";

/**
 * Where they could put that item down: on a `meta.surface` obstacle in reach, in their room, all of it fitting and squared
 * up to the edge. Else on the floor before them, unless sat or lain (`floorSpot`)
 */
export function getDropSpot(w: UseStateRef<WorldState>, npcKey: string, def: Geomorph.DecorDef): null | DropSpot {
  const [npc, room] = [w.n?.[npcKey], w.npc.npcToRoom.get(npcKey)];
  if (npc === undefined || room === undefined) return null;
  const { reach, surface, sitReach } = inventoryConfig;
  const { x: px, y: py } = npc.point;
  /** Half its footprint: along the edge it is laid by, and in from it */
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const inset = halfH + surface.margin;
  const items = Object.values(w.decor.runtime.byKey).filter((d) => d.meta.item !== undefined);
  const tables = [...(w.decor.byRoom[room.gmId]?.[room.roomId] ?? [])]
    .filter((d) => d.meta.surface === true && d.meta.refinedOutline !== undefined)
    .map((d) => ({ outline: d.meta.refinedOutline as Geom.VectJson[], y3d: Number(d.meta.y) || 0 }));

  const sat = npc.anim.pose === "sit";
  /** No further than it could be taken back from */
  const within = sat ? reach.seated : reach.raised;
  const ry = npc.rotation.y;
  /** The nearest to this wins: them — or sat, where their hand comes down, further onto the table */
  const goal = sat ? { x: px - Math.sin(ry) * sitReach.at, y: py - Math.cos(ry) * sitReach.at } : npc.point;
  /** How far in from an edge is tried: sat, as far as that hand */
  const deepest = sat ? sitReach.at : 0;
  let [best, bestDist] = [null as null | DropSpot, Number.POSITIVE_INFINITY];
  for (const { outline, y3d } of tables) {
    /** Tables are often several obstacles abutting, as one top: it may lie across them */
    const onTop = (p: Geom.VectJson) =>
      tables.some((t) => t.y3d === y3d && geomService.outlineProperlyContains(t.outline, p));
    const edges = outline.map((a, i) => [a, outline[(i + 1) % outline.length]]);
    /** Which way round it runs: its inside is to that side of every edge, concave or not */
    const side = Math.sign(edges.reduce((sum, [a, b]) => sum + a.x * b.y - b.x * a.y, 0)) || 1;
    for (const [a, b] of edges) {
      const near = geomService.getClosestOnSeg(npc.point, a, b);
      const length = Math.hypot(b.x - a.x, b.y - a.y);
      if (near.dst > within || length === 0) continue;
      const [tx, ty] = [(b.x - a.x) / length, (b.y - a.y) / length];
      const [nx, ny] = [-ty * side, tx * side]; // inwards
      // slid along the edge: the nearest place that is all on a table, and on no other item
      for (let deep = inset; deep <= inset + deepest; deep += 2 * surface.step)
        for (let along = -surface.span; along <= surface.span; along += surface.step) {
          const [x, y] = [near.x + tx * along + nx * deep, near.y + ty * along + ny * deep];
          const dist = Math.hypot(x - goal.x, y - goal.y);
          if (dist >= bestDist || Math.hypot(x - px, y - py) > within) continue;
          const corners = [-halfW, halfW].flatMap((u) =>
            [-halfH, halfH].map((v) => ({ x: x + u * tx + v * nx, y: y + u * ty + v * ny })),
          );
          const box = Rect.fromPoints(...corners).inset(0.01); // they may touch
          if (corners.every(onTop) === false || items.some((d) => d.bounds.intersects(box))) continue;
          // squared up to the edge, its image the right way up for whoever stands there: turned, never mirrored
          [best, bestDist] = [{ x, y, y3d, linear: [-tx * side, -ty * side, -nx, -ny] }, dist];
        }
    }
  }
  return best ?? (w.npc.npcToDoable[npcKey] == null ? floorSpot(w, npc, def, items) : null);
}

/**
 * The floor nearest ahead of them in their room, on the navmesh, clear of their body and of other items: tried round them, then further.
 * A quad lies square to them, its image the right way up for them
 */
function floorSpot(
  w: UseStateRef<WorldState>,
  npc: NonNullable<WorldState["n"]>[string],
  def: Geomorph.DecorDef,
  items: { bounds: Rect }[],
): null | DropSpot {
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const near = Math.max(inventoryConfig.standOff, npc.agentRadius + halfH + floorGap);
  const { x: px, y: py } = npc.point;
  const room = w.npc.npcToRoom.get(npc.key)?.grKey;
  for (const dist of [near, near + floorStep])
    for (const turn of floorTurns) {
      const ry = npc.rotation.y + turn;
      /** Away from them, unit, and across */
      const [nx, ny] = [-Math.sin(ry), -Math.cos(ry)];
      const [x, y] = [px + nx * dist, py + ny * dist];
      // in their room, so taken back from it: never through a wall
      if (w.findRoomContaining({ x, y }, true)?.grKey !== room) continue;
      if (w.npc.getClosestPoly({ x, y }, 0.1).success !== true) continue;
      const [tx, ty] = [ny, -nx];
      const corners = [-halfW, halfW].flatMap((u) =>
        [-halfH, halfH].map((v) => ({ x: x + u * tx + v * nx, y: y + u * ty + v * ny })),
      );
      if (items.some((d) => d.bounds.intersects(Rect.fromPoints(...corners).inset(0.01)))) continue;
      return { x, y, y3d: 0, linear: [-tx, -ty, -nx, -ny] };
    }
  return null;
}

/** Ways round them a floor spot is tried, ahead first; metres clear of their body, and further out a second time */
const floorTurns = [0, 1, -1, 2, -2, 3, -3, 4].map((n) => (n * Math.PI) / 4);
const [floorGap, floorStep] = [0.05, 0.25];

/** A carried def as it would stand at the spot, under a key no decor has */
export function getItemDefAt(w: UseStateRef<WorldState>, def: Geomorph.DecorDef, at: DropSpot): Geomorph.DecorDef {
  const kind = String(def.meta?.item);
  let key = def.key;
  for (let i = 1; key in w.decor.byKey; i++) key = `${kind}-${i}`;
  if (def.type !== "quad") {
    return { ...def, key, x: at.x, y: at.y, y3d: at.y3d || undefined, transform: undefined } as Geomorph.DecorDef;
  }
  // a quad's transform starts at its image's corner
  const [halfW, halfH] = halfSizeOf(w.sheets, def);
  const [a, b, c, d] = at.linear ?? def.transform ?? [1, 0, 0, 1];
  const transform: Geom.SixTuple = [a, b, c, d, at.x - (a * halfW + c * halfH), at.y - (b * halfW + d * halfH)];
  return { ...def, key, transform, y3d: at.y3d + (def.meta?.h ?? decorCuboidHeight) }; // its top: stood on it
}

/** Half a quad's or point's width and height in metres, as its image has them: nought for anything else */
function halfSizeOf(sheets: WorldState["sheets"], def: Geomorph.DecorDef) {
  const entry = def.type === "quad" || def.type === "point" ? sheets.decor[def.img ?? ""] : undefined;
  const scale = (sguToWorldScale / 2) * (def.type === "point" ? (def.scale ?? 1) : 1);
  return [entry?.originalWidth ?? 0, entry?.originalHeight ?? 0].map((x) => x * scale);
}

/** Where an item is put down: its middle, how high what it stands on is, and how a quad is turned */
export type DropSpot = Geom.VectJson & { y3d: number; linear?: [number, number, number, number] };
