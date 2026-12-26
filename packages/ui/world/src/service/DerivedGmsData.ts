import { geomorphKeys, getGeomorphNumber, type StarShipGeomorphKey } from "@npc-cli/media/starship-symbol";
import { isPlaygroundSymbolKey } from "@npc-cli/ui__map-edit/editor.schema";
import { Poly } from "@npc-cli/util/geom/poly";
import { geomService } from "@npc-cli/util/geom-service";
import { entries } from "@npc-cli/util/legacy/generic";
import { drawPolygonsCrisp } from "@npc-cli/util/service/canvas";
import {
  doorPanelDepth,
  floorTextureDimension,
  gmFloorExtraScale,
  lintelHeight,
  roomHitTextureScaleDown,
  wallHeight,
  worldToSguScale,
} from "../const.env";
import { RoomGraph } from "./room-graph";
import { getContext2d } from "./tex-array";

const worldToCanvas = worldToSguScale * gmFloorExtraScale;
/** How far outside a broad wall's edge to look for a room, in metres — see `roomsTouching` */
const broadWallProbe = 0.05;
/** Wall tops stop this far short of a broad wall, else their tips take its room-slot texels and show with it */
const broadWallTopClearance = 0.04;

/**
 * Editing this file triggers World query HMR, which instantiates latest DerivedGmsData.
 */
export default class DerivedGmsData {
  count = {
    door: 0,
    wall: 0,
    lintel: 0,
    window: 0,
    obstacles: 0,
    obstacleSkirtEdges: 0,
  };

  byKey = Object.fromEntries(geomorphKeys.map((gmKey) => [gmKey, createEmptyGmData(gmKey)])) as Record<
    StarShipGeomorphKey,
    Geomorph.GmData
  >;

  /** Excludes playgrounds e.g. "g-301--bridge", "g-301--playground" share numeric identifier 301 */
  byNum = Object.fromEntries(
    entries(this.byKey).flatMap(([gmKey, gmData]) =>
      isPlaygroundSymbolKey(gmKey) ? [] : [[getGeomorphNumber(gmKey), gmData]],
    ),
  );

  /** Geomorph key to 1st geomorph instance. Only defined for `seenGmKeys` */
  gmKeyToFirst = {} as Record<StarShipGeomorphKey, Geomorph.LayoutInstance>;

  computeRoot(gms: Geomorph.LayoutInstance[]) {
    this.count = {
      door: gms.reduce((sum, { key }) => sum + this.byKey[key].doorSegs.length, 0),
      wall: gms.reduce((sum, { key }) => sum + this.byKey[key].wallSegs.length, 0),
      lintel: gms.reduce((sum, { key }) => sum + this.byKey[key].lintelSegs.length, 0),
      window: gms.reduce((sum, { key }) => sum + this.byKey[key].windowSegs.length, 0),
      obstacles: gms.reduce((sum, { obstacles }) => sum + obstacles.length, 0),
      obstacleSkirtEdges: gms.reduce(
        (sum, { obstacles }) => sum + obstacles.reduce((s, o) => s + o.origPoly.outline.length, 0),
        0,
      ),
    };

    this.gmKeyToFirst = gms.reduce(
      (agg, gm) => ((agg[gm.key] ??= gm), agg),
      {} as Record<StarShipGeomorphKey, Geomorph.LayoutInstance>,
    );
  }

  computeGmKey(gm: Geomorph.Layout) {
    const gmData = this.byKey[gm.key];

    gmData.doorSegs = gm.doors.map(({ seg, meta }) => ({ seg, hull: meta.hull === true }));
    /**
     * 🔔 some windows are complex curved polygons, e.g.
     * 301: hull bridge window, 303: inner engineering window.
     * Inside `w.gmRoomGraph` they're modelled as a single segment.
     */
    gmData.windowSegs = gm.windows.flatMap(({ poly }) => poly.lineSegs.map((seg) => ({ seg })));
    gmData.polyDecals = gm.unsorted.filter((x) => x.meta.poly === true);

    const broadWallIdByWallId: number[] = [];
    gmData.broadWalls = [];
    gm.walls.forEach((poly, wallId) => {
      if (poly.meta.broad !== true) return;
      broadWallIdByWallId[wallId] = gmData.broadWalls.length;
      gmData.broadWalls.push({ poly, roomIds: [] });
    });

    gmData.wallSegs = gm.walls.flatMap((x, wallId) =>
      x.lineSegs.map((seg) => ({ seg, meta: x.meta, broadWallId: broadWallIdByWallId[wallId] ?? null })),
    );

    gmData.lintelSegs = gm.doors.flatMap((door, doorId) => getLintelSegs(door, doorId));

    const nonHullWallsTouchCeil = gm.walls.filter(
      (poly) =>
        poly.meta.hull !== true &&
        poly.meta.hollow !== true &&
        poly.meta.broad !== true &&
        (poly.meta.h === undefined || poly.meta.y + poly.meta.h === wallHeight), // touches ceiling
    );
    gmData.tops = {
      broad: gm.walls.filter((x) => x.meta.broad === true).flatMap((x) => geomService.createInset(x, 0.03)),
      nonHullDoor: gm.doors.flatMap((door) => (door.meta.hull === true ? [] : door.computeThinPoly(0.05))),
      hullDoor: gm.doors.flatMap((door) => (door.meta.hull === true ? door.computeThinPoly(0.15) : [])),
      hullWall: Poly.union(gm.walls.filter((x) => x.meta.hull)).flatMap((x) => geomService.createInset(x, 0.02)),
      // 🔔 must union after inset e.g. due to broad walls intersecting with others
      nonHullWall: Poly.cutOut(
        gmData.broadWalls.flatMap(({ poly }) => geomService.createOutset(poly, broadWallTopClearance)),
        Poly.union(nonHullWallsTouchCeil.flatMap((x) => geomService.createInset(x, 0.03))),
      ),
      window: gm.windows.map((window) => geomService.createInset(window.poly, 0.005)[0]),
    };

    // draw room/door pick canvas, hard-edged: a blend of two of its colours decodes as neither, or as a third
    // 🔔 lower resolution than floor texture
    const roomCt = gmData.roomHitCt;
    roomCt.canvas.width = floorTextureDimension * roomHitTextureScaleDown;
    roomCt.canvas.height = floorTextureDimension * roomHitTextureScaleDown;
    roomCt.resetTransform();
    roomCt.clearRect(0, 0, roomCt.canvas.width, roomCt.canvas.height);

    const scale = roomHitTextureScaleDown * worldToCanvas;
    roomCt.setTransform(scale, 0, 0, scale, -gm.bounds.x * scale, -gm.bounds.y * scale);

    for (const [doorId, door] of gm.doors.entries()) {
      drawPolygonsCrisp(roomCt, door.poly, { fillStyle: gmHitUtil.encodeDoor(doorId) });
    }
    for (const [windowId, window] of gm.windows.entries()) {
      drawPolygonsCrisp(roomCt, window.poly, { fillStyle: gmHitUtil.encodeWindow(windowId) });
    }
    // largest first, by its bounds: a room nested in another is painted over it, whatever their order
    const bySize = [...gm.rooms.entries()].sort(([, u], [, v]) => v.rect.area - u.rect.area);
    for (const [roomId, room] of bySize) {
      drawPolygonsCrisp(roomCt, room, { fillStyle: gmHitUtil.encodeRoom(roomId) });
    }

    // populate connectors with adjacent roomIds
    for (const connector of gm.doors) {
      connector.roomIds = connector.entries.map((localPoint) => this.findRoomIdContaining(gm, localPoint)) as [
        number | null,
        number | null,
      ];
    }
    for (const connector of gm.windows) {
      connector.roomIds = connector.entries.map((localPoint) => this.findRoomIdContaining(gm, localPoint)) as [
        number | null,
        number | null,
      ];
    }

    for (const broadWall of gmData.broadWalls) {
      broadWall.roomIds = this.roomsTouching(gm, broadWall.poly);
    }

    gmData.roomMeta = [];
    for (const decor of gm.decor) {
      if (decor.type !== "point" || typeof decor.meta.label !== "string") continue;
      const roomId = this.findRoomIdContaining(gm, decor, false);
      // the first wins: a symbol's own decor precedes its sub-symbols', so a parent's label names the room
      if (roomId !== null) gmData.roomMeta[roomId] ??= decor.meta;
    }

    gmData.roomGraph = RoomGraph.from(gm, `${gm.key}: `);

    gmData.unseen = false;
  }

  /**
   * Which rooms `poly` abuts, probed just outside each of its edges. A broad wall can touch many —
   * it is a piece of the ship's structure, not a partition between one room and the next
   */
  roomsTouching(gm: Geomorph.Layout, poly: Geom.Poly): number[] {
    const roomIds = new Set<number>();
    for (const [u, v] of poly.lineSegs) {
      const dx = v.x - u.x;
      const dy = v.y - u.y;
      const len = Math.hypot(dx, dy);
      if (len === 0) continue; // else the probe below is NaN, which the canvas lookup throws on
      const nx = (-dy / len) * broadWallProbe;
      const ny = (dx / len) * broadWallProbe;
      const mx = (u.x + v.x) / 2;
      const my = (u.y + v.y) / 2;
      // both sides, the winding not being something to rely on
      for (const sign of [1, -1]) {
        const roomId = this.findRoomIdContaining(gm, { x: mx + nx * sign, y: my + ny * sign });
        if (roomId !== null) roomIds.add(roomId);
      }
    }
    return Array.from(roomIds);
  }

  /**
   * Lookup pixel in geomorph room hit canvas.
   */
  findRoomIdContaining(gm: Geomorph.Layout, localPoint: Geom.VectJson, includeDoors = true): null | number {
    const decoded = this.hitAt(gm, localPoint);

    if (decoded === null) {
      return null;
    }

    if (decoded.type === "room") {
      return decoded.roomId;
    }

    if (decoded.type === "door") {
      if (includeDoors) return roomOnSide(gm.doors[decoded.doorId], localPoint);
    }
    if (decoded.type === "window") {
      // same flag as doors, since a window is also just a connector
      const window = gm.windows[decoded.windowId];
      if (includeDoors && window !== undefined) return roomOnSide(window, localPoint);
    }
    return null;
  }

  /** What the room-hit canvas holds at `localPoint`: a room, door or window with its id, else `null`, e.g. a wall */
  hitAt(gm: Geomorph.Layout, localPoint: Geom.VectJson) {
    const ct = this.byKey[gm.key].roomHitCt;
    const scale = roomHitTextureScaleDown * worldToCanvas;
    const [x, y] = [(localPoint.x - gm.bounds.x) * scale, (localPoint.y - gm.bounds.y) * scale];
    return gmHitUtil.decode(ct.getImageData(x, y, 1, 1, { colorSpace: "srgb" }).data);
  }
}

/**
 * A door's two lintels, hung over its top, one just in front of each face of its panel and facing
 * out of the doorway. `normal` points at the room of `roomIds[0]`
 */
function getLintelSegs(door: Geomorph.Connector, doorId: number): Geomorph.GmData["lintelSegs"] {
  const {
    seg: [u, v],
    normal,
    meta,
  } = door;
  const out = doorPanelDepth[meta.hull === true ? "hull" : "nonHull"] / 2 + lintelClearance;
  const lintelMeta = { ...meta, y: wallHeight - lintelHeight, h: lintelHeight, lintel: true };
  return [
    { seg: [v.clone().addScaled(normal, out), u.clone().addScaled(normal, out)], meta: lintelMeta, doorId },
    { seg: [u.clone().addScaled(normal, -out), v.clone().addScaled(normal, -out)], meta: lintelMeta, doorId },
  ];
}

/** Metres a lintel stands in front of its door's face */
const lintelClearance = 0.002;

function createEmptyGmData(gmKey: StarShipGeomorphKey): Geomorph.GmData {
  return {
    gmKey,
    broadWalls: [],
    doorSegs: [],
    unseen: true,
    wallSegs: [],
    lintelSegs: [],
    windowSegs: [],
    polyDecals: [],
    tops: { broad: [], hullDoor: [], hullWall: [], nonHullDoor: [], nonHullWall: [], window: [] },
    roomHitCt: getContext2d(`room-pick-${gmKey}`, { willReadFrequently: true }),
    roomGraph: new RoomGraph(),
    roomMeta: [],
  };
}

const gmHitUtil = {
  /** Smaller value like `1.5` breaks "wall in room" e.g. 102 lab */
  extraScale: 2,

  // Fix alpha as `1` otherwise get pre-multiplied values.
  /** rgba encoding `(100, 0, doorId, 1)` */
  redForDoor: 100,
  /** rgba encoding `(150, 0, windowId, 1)` */
  redForWindow: 150,
  /** rgba encoding `(200, roomId, 0, 1)` */
  redForRoom: 200,

  encodeDoor(doorId: number) {
    return `rgba(${gmHitUtil.redForDoor}, 0, ${doorId}, 1)` as const;
  },
  encodeWindow(windowId: number) {
    return `rgba(${gmHitUtil.redForWindow}, 0, ${windowId}, 1)` as const;
  },
  encodeRoom(roomId: number) {
    return `rgba(${gmHitUtil.redForRoom}, ${roomId}, 0, 1)` as const;
  },
  /** Reads a pixel's red, green and blue, e.g. `getImageData`'s data as is */
  decode(rgba: ArrayLike<number>) {
    if (rgba[0] === gmHitUtil.redForDoor) {
      return { type: "door", doorId: rgba[2] } as const;
    }
    if (rgba[0] === gmHitUtil.redForWindow) {
      return { type: "window", windowId: rgba[2] } as const;
    }
    if (rgba[0] === gmHitUtil.redForRoom) {
      return { type: "room", roomId: rgba[1] } as const;
    }
    return null;
  },
} as const;

/** In a door or window, the room on `localPoint`'s side of its middle line, else the other one if none, e.g. a hull door */
function roomOnSide(connector: Geomorph.Connector, localPoint: Geom.VectJson) {
  const { center, normal, roomIds } = connector;
  const infront = (localPoint.x - center.x) * normal.x + (localPoint.y - center.y) * normal.y >= 0;
  return (infront ? roomIds[0] : roomIds[1]) ?? roomIds[0] ?? roomIds[1];
}
