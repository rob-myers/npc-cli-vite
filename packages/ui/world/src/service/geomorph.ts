import {
  getGeomorphNumber,
  isHullSymbolImageKey,
  type StarShipGeomorphKey,
  type StarshipGeomorphNumber,
  type StarshipSymbolImageKey,
} from "@npc-cli/media/starship-symbol";
import "@npc-cli/ui__world/geomorph.d.ts";
import type { SymbolGraphNode } from "@npc-cli/graph";
import {
  type DecorImageMapNode,
  isDecorImageMapNode,
  type MapEditSavedMap,
  type MapEditSavedSymbol,
  type MapNode,
  type SymbolMapNode,
} from "@npc-cli/ui__map-edit/editor.schema";
import { filterNodes } from "@npc-cli/ui__map-edit/map-node-api";
import type { AssetsType, SymbolPolysKey } from "@npc-cli/ui__world/assets.schema";
import { Mat, Poly, Rect, Vect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { debug, deepClone, error, tagsToMeta, textToTags, toPrecision, warn } from "@npc-cli/util/legacy/generic";
import {
  decorPointDefaultRadius,
  doorConfig,
  emptyMapKey,
  obstacleOutset,
  precision,
  sguToWorldScale,
  specialWallMetaKeys,
  wallOutset,
} from "../const.env";
import { Connector } from "./Connector";
import { embedXZMat4 } from "./geometry";
import { helper } from "./helper";

/**
 * Compute flattened doors, decor, obstacles,
 * appropiately restricted with mutated meta.
 *
 * - ensure decor `obstacleId={obstacleId}` points to correct `obstacleId`
 * - ensure decor `doorId={doorId}` points to correct `doorId`
 * - when doors are close (e.g. coincide) remove later door
 * - on remove door ensure respective decor removed
 */
function computeFlatDoorsDecorObstacles(
  logPrefix: string,
  symbol: Geomorph.Symbol,
  flats: Geomorph.FlatSymbol[],
): { flatDoors: Poly[]; flatDecor: Poly[] } {
  // ensure decor `obstacleId={obstacleId}` points to correct `obstacleId`
  // 🔔 independent of decor removal below; we never remove obstacles
  let obstacleIdOffset = symbol.obstacles.length;
  flats.forEach((flat) => {
    flat.decor.forEach((d) => typeof d.meta.obstacleId === "number" && (d.meta.obstacleId += obstacleIdOffset));
    obstacleIdOffset += flat.obstacles.length;
  });

  // ensure obstacle `windowId={windowId}` points to correct `windowId`
  // windows are only ever concatenated — never removed, deduped or reordered
  let windowIdOffset = symbol.windows.length;
  flats.forEach((flat) => {
    flat.obstacles.forEach((o) => typeof o.meta.windowId === "number" && (o.meta.windowId += windowIdOffset));
    windowIdOffset += flat.windows.length;
  });

  // ensure `decor.meta.doorId` points to correct doorId
  let doorIdOffset = symbol.doors.length;
  const flatDoors = symbol.doors
    .map((x) => x.cleanClone())
    .concat(
      flats.flatMap((flat) => {
        flat.decor.forEach((d) => typeof d.meta.doorId === "number" && (d.meta.doorId += doorIdOffset));
        doorIdOffset += flat.doors.length;
        return flat.doors;
      }),
    );

  // detect coinciding doors e.g. from 102
  const centers = flatDoors.map((d) => d.center);
  const rmDoorIds = new Set<number>();
  const keptDoorIds = new Set<number>();
  centers.forEach((center, i) => {
    if (rmDoorIds.has(i)) return;
    for (let j = i + 1; j < centers.length; j++)
      if (Math.abs(center.x - centers[j].x) < 0.1 && Math.abs(center.y - centers[j].y) < 0.1) {
        debug(`${logPrefix}: removed door coinciding with ${i} (${j})`);
        keptDoorIds.add(i);
        rmDoorIds.add(j);
      }
  });

  // on remove door ensure respective decor removed
  const flatDecor = symbol.decor.map((x) => x.cleanClone()).concat(flats.flatMap((x) => x.decor));
  let rmDoorIdOffset = 0;
  const seenRmDoorId = new Set<number>();
  const filteredFlatDecor = flatDecor.filter((d) => {
    if (typeof d.meta.doorId === "number") {
      if (rmDoorIds.has(d.meta.doorId)) {
        // remove resp. switch
        if (!seenRmDoorId.has(d.meta.doorId)) {
          rmDoorIdOffset--;
          seenRmDoorId.add(d.meta.doorId);
        }
        return false;
      }
      d.meta.doorId += rmDoorIdOffset; // adjust for prior removals
    }
    return true;
  });

  return {
    flatDoors: flatDoors.filter((_, doorId) => !rmDoorIds.has(doorId)),
    flatDecor: filteredFlatDecor,
  };
}

function convertMapEditNodeToPoly(node: MapNode, meta: Meta): Poly | null {
  switch (node.type) {
    case "rect": {
      const { a, b, c, d, e, f } = node.transform;
      const mat = new Mat([a, b, c, d, e, f]);
      return Poly.fromRect({ x: 0, y: 0, ...node.baseRect })
        .applyMatrix(mat)
        .setMeta(meta);
    }
    case "path": {
      const { a, b, c, d, e, f } = node.transform;
      const mat = new Mat([a, b, c, d, e, f]);
      return geomService.svgPathToPolygon(node.d)?.applyMatrix(mat)?.setMeta(meta) ?? null;
    }
    case "image": {
      if (isDecorImageMapNode(node)) {
        return extractDecorPolyFromMapEditNode(node, meta);
      }
      break;
    }
  }

  return null;
}

function createEmptyLayout(gmKey: StarShipGeomorphKey, flat: Geomorph.FlatSymbol): Geomorph.Layout {
  return {
    key: gmKey,
    bounds: flat.bounds,
    num: getGeomorphNumber(gmKey),

    decor: [],
    doors: [],
    hullPoly: [],
    obstacles: [],
    rooms: [],
    unsorted: [],
    walls: [],
    windows: [],

    navDecomp: { vs: [], tris: [] },
    navRects: [],
  };
}

/**
 * @param flat Flat hull symbol
 */
export function createLayout(
  gmKey: StarShipGeomorphKey,
  flat: Geomorph.FlatSymbol,
  assets: AssetsType,
): Geomorph.Layout {
  debug(`createLayout ${gmKey}`);

  const hullWalls = assets.symbol[gmKey]?.hullWalls;
  if (!hullWalls) {
    error(`Missing hull symbol ${gmKey}: falling back to empty layout`);
    return createEmptyLayout(gmKey, flat);
  }

  const hullPoly = Poly.union(hullWalls).map((x) => x.precision(precision));
  const hullOutline = hullPoly.map((x) => new Poly(x.outline).clone()); // sans holes

  // Avoid non-hull walls inside hull walls (for x-ray)
  const uncutWalls = flat.walls
    .flatMap((x) => Poly.cutOut(hullWalls, [x]).map((y) => ((y.meta = x.meta), y)))
    .concat(hullWalls);
  const plainWallMeta = { wall: true };
  const hullWallMeta = { wall: true, hull: true };

  /**
   * Cut doors from walls pointwise. The latter:
   * - avoids errors (e.g. 301).
   * - permits meta propagation e.g. h (height), hull (hull wall)
   */
  const connectorPolys = flat.doors.concat(flat.windows);
  const cutWalls = uncutWalls.flatMap((x) =>
    Poly.cutOut(connectorPolys, [x]).map((y) =>
      Object.assign(y, {
        meta: specialWallMetaKeys.some((key) => key in x.meta)
          ? x.meta
          : x.meta.hull === true
            ? hullWallMeta
            : plainWallMeta,
      }),
    ),
  );

  const rooms = Poly.union(uncutWalls.concat(flat.windows)).flatMap((x) =>
    x.holes.map((ring) => new Poly(ring).fixOrientation()),
  );

  const decor = flat.decor.map(createLayoutDecorFromPoly);

  const ignoreNavPoints = decor.flatMap((d) => (d.type === "point" && d.meta["ignore-nav"] ? d : []));
  const symbolObstacles = flat.obstacles.filter((d) => d.meta["permit-nav"] !== true);

  const navPolyWithDoors = Poly.cutOut(
    [
      ...cutWalls.flatMap((x) => geomService.createOutset(x, wallOutset)),
      ...flat.windows,
      ...symbolObstacles.flatMap((x) =>
        geomService.createOutset(
          x,
          typeof x.meta["nav-outset"] === "number" ? x.meta["nav-outset"] * sguToWorldScale : obstacleOutset,
        ),
      ),
      // in future may cut out non-navigable decor quads
      // ...decor
      //   .filter((d) => d.meta.nav === true)
      //   .map((d) => geomService.createOutset(Poly.fromRect(d.bounds2d), obstacleOutset)[0]),
    ],
    hullOutline,
  )
    .filter((poly) => poly.rect.area > 1 && !ignoreNavPoints.some((p) => poly.contains(p)))
    .map((poly) => poly.cleanFinalReps().precision(precision));

  // 🔔 connector.roomIds will be computed in browser
  const doors = flat.doors.map((x) => new Connector(x));
  const windows = flat.windows.map((x) => new Connector(x));

  // - joining walls with `{plain,hull}WallMeta` reduces the rendering cost later
  // - could save more by joining hull/non-hull but want to distinguish them
  const joinedWalls = Poly.union(cutWalls.filter((x) => x.meta === plainWallMeta)).map((x) =>
    Object.assign(x, { meta: plainWallMeta }),
  );
  const joinedHullWalls = Poly.union(cutWalls.filter((x) => x.meta === hullWallMeta)).map((x) =>
    Object.assign(x, { meta: hullWallMeta }),
  );
  const unjoinedWalls = cutWalls.filter((x) => x.meta !== plainWallMeta && x.meta !== hullWallMeta);

  const obstacles = flat.obstacles.map((o): Geomorph.LayoutObstacle => {
    const origObstacleId = o.meta.origObstacleId as number;
    const symbolKey = o.meta.symKey as StarshipSymbolImageKey;
    const origSymbol = assets.symbol[symbolKey] as Geomorph.Symbol;
    const origPoly = origSymbol.obstacles[o.meta.origObstacleId];
    // o.meta.transform is aggregated in `instantiateFlatSymbol`
    const transform: Geom.SixTuple = o.meta.transform ?? [1, 0, 0, 1, 0, 0];
    tmpMat1.feedFromArray(transform);

    let heightOffFloor = typeof o.meta.y === "number" ? o.meta.y : 0;
    // e.g. fix lower apron of window with variable height lintel
    if (typeof o.meta["force-y"] === "number") heightOffFloor = o.meta["force-y"];

    // cloning `o.meta` would include flattening bookkeeping the fields above already
    // carry, and `decorIds` below writes here — which would reach the source symbol if shared
    const meta = Object.assign(deepClone(origPoly.meta), o.meta.obs);
    // can set heightAsDimension to be heightOffFloor
    if (o.meta["max-h"] === true) meta.h = heightOffFloor;
    if (typeof o.meta.windowId === "number") meta.windowId = o.meta.windowId;
    if (typeof o.meta.seed === "number") meta.seed = o.meta.seed;
    // an obstacle never reaches below the floor, so one with `h` alone stands on it
    if (typeof meta.h === "number" && heightOffFloor < meta.h) heightOffFloor = meta.h;

    return {
      symbolKey,
      obstacleId: origObstacleId,
      origPoly,
      height: heightOffFloor,
      transform: tmpMat1.feedFromArray(transform).json,
      center: tmpMat1.transformPoint(origPoly.center).precision(2),
      meta,
    };
  });

  decor.forEach((d, decorId) => {
    const obstacleId = d.meta.obstacleId;
    if (typeof obstacleId === "number") {
      (obstacles[obstacleId].meta.decorIds ??= []).push(decorId);
      // just above its obstacle's top, unless it has a `y` of its own
      if (flat.decor[decorId].meta.y == null) d.meta.y = toPrecision(obstacles[obstacleId].height + 0.01);
    }
  });

  return {
    key: gmKey,
    bounds: flat.bounds,
    num: getGeomorphNumber(gmKey),

    decor,
    // ensure hull doors are 1st
    doors: doors.filter((x) => x.meta.hull).concat(doors.filter((x) => !x.meta.hull)),
    hullPoly,
    obstacles,
    rooms: rooms.map((x) => x.precision(precision)),
    // copies: rounded in place, the flat symbol's own would change, and `assets-edit.json` with it
    unsorted: flat.unsorted.map((x) => x.clone().precision(precision)),
    walls: [...joinedHullWalls, ...joinedWalls, ...unjoinedWalls].map((x) => x.precision(precision)),
    windows,

    ...decomposeLayoutNav(navPolyWithDoors, doors),
  };
}

/**
 * 🚧 clarify and clean
 * - Script only.
 * - Layout only i.e. not nested symbols.
 * - Should be instantiated inside `<Decor/>`
 */
export function createLayoutDecorFromPoly(poly: Poly): Geomorph.Decor {
  // 🔔 key, meta.{gmId,grKey,roomId} will provided on instantiation
  // a copy: `poly` is the flattened symbol's, and `delete meta.direction` below must not reach it
  const meta = Object.assign({ ...poly.meta }, { gmId: -1, grKey: "g-1r-1", roomId: -1 } satisfies Geomorph.GmRoomId);
  meta.y = toPrecision(Number(meta.y) || 0);
  const base = { key: "", meta };

  if (meta.rect === true) {
    if (poly.outline.length !== 4) {
      warn(`${"createLayoutDecorFromPoly"}: decor rect expected 4 points (saw ${poly.outline.length})`, poly.meta);
    }
    const { baseRect, angle } = geomService.polyToAngledRect(poly);
    baseRect.precision(precision);
    return {
      type: "rect",
      ...base,
      bounds: poly.rect.precision(3),
      points: poly.outline.map((x) => x.clone().precision(3)),
      center: poly.center.precision(3),
      angle,
    };
  } else if (meta.quad === true) {
    const polyRect = poly.rect.precision(precision);
    const { transform } = poly.meta;
    const quadMeta = { ...(base.meta as typeof meta & { img: string }) };
    delete quadMeta.transform; // already provided one-level-up

    const center = poly.center.precision(3);
    // half its extent back along its own "up", the transform's second column — see `Decor`'s copy.
    // MEASURED along it: `polyToAngledRect` swaps the sides of a quad taller than it is wide
    const upLength = Math.hypot(transform[2], transform[3]) || 1;
    const [upX, upY] = [transform[2] / upLength, transform[3] / upLength];
    const along = poly.outline.map((p) => p.x * upX + p.y * upY);
    const upHeight = Math.max(...along) - Math.min(...along);
    const topCenter = center
      .clone()
      .translate(-(upX * upHeight) / 2, -(upY * upHeight) / 2)
      .precision(3);

    return {
      type: "quad",
      key: base.key,
      meta: quadMeta,
      bounds: polyRect.clone(),
      transform,
      center,
      topCenter,
      det: Math.sign(transform[0] * transform[3] - transform[1] * transform[2]),
    };
  } else if (meta.circle === true) {
    const polyRect = poly.rect.precision(precision);
    const baseRect = geomService.polyToAngledRect(poly).baseRect.precision(precision);
    const center = poly.center.precision(precision);
    const radius = Math.max(baseRect.width, baseRect.height) / 2;
    return { type: "circle", ...base, bounds: polyRect, radius, center };
  } else {
    // 🔔 fallback to decor point
    const center = poly.center.precision(precision);
    const radius = decorPointDefaultRadius;
    const bounds2d = new Rect(center.x - radius, center.y - radius, 2 * radius, 2 * radius).precision(precision);
    /**
     * meta.direction:
     * - comes from <use transform> of decor symbol
     * - determines orient (degrees), where direction (1, 0) understood as 0 degrees.
     */
    const direction = (meta.direction as Geom.VectJson) || { x: 0, y: 0 };
    delete meta.direction;
    const orient = geomService.normalizeDegrees(toPrecision((180 / Math.PI) * Math.atan2(direction.y, direction.x)));

    const transform: Geom.SixTuple = meta.transform ?? [1, 0, 0, 1, 0, 0];

    return {
      type: "point",
      ...base,
      bounds: bounds2d,
      x: center.x,
      y: center.y,
      orient,
      transform,
      scale: 1,
      det: Math.sign(transform[0] * transform[3] - transform[1] * transform[2]),
    };
  }
}

/** Browser only. */
export function createLayoutInstance(
  layout: Geomorph.Layout,
  gmId: number,
  transform: Geom.AffineTransform,
): Geomorph.LayoutInstance {
  const matrix = new Mat(transform);

  // we only support "edge geomorph" or "full geomorph"
  const sguGridRect = new Rect(0, 0, 1200, isEdgeGm(layout.num) ? 600 : 1200);

  return {
    ...layout,
    gmId,
    transform,
    matrix,
    gridRect: sguGridRect.scale(sguToWorldScale).applyMatrix(matrix),
    inverseMatrix: matrix.getInverseMatrix(),
    mat4: embedXZMat4(transform),
    determinant: matrix.determinant,

    decor: layout.decor.map((d, decorId) => instantiateDecor(d, matrix, gmId, decorId)),

    // its own metas: the layout's are shared by every instance of that geomorph key, so anything
    obstacles: layout.obstacles.map((o) => ({
      ...o,
      meta: {
        ...o.meta,
        ...(typeof o.meta.windowId === "number" && { gwKey: helper.getGmWindowKey(gmId, o.meta.windowId) }),
      },
    })),

    // use refs because we'll add roomIds
    hullDoors: layout.doors.filter((d) => d.meta.hull === true),

    getOtherRoomId(doorId, roomId) {
      // We support case where roomIds are equal e.g. 303
      const { roomIds } = this.doors[doorId];
      return roomIds.find((x, i) => typeof x === "number" && roomIds[1 - i] === roomId) ?? -1;
    },
    isHullDoor(doorId) {
      return doorId < this.hullDoors.length;
    },
  };
}

export function createMapDefFromSavedFile(savedFile: MapEditSavedMap): Geomorph.MapDef {
  type GeomorphNode = SymbolMapNode & { srcKey: StarShipGeomorphKey };
  const geomorphNodes = filterNodes(
    savedFile.nodes,
    (node): node is GeomorphNode => node.type === "symbol" && node.srcKey !== null && isHullSymbolImageKey(node.srcKey),
  );

  return {
    key: savedFile.key,
    gms: geomorphNodes.map((gm) => ({
      gmKey: gm.srcKey,
      transform: {
        ...gm.transform,
        // 🔔 ignoring offset amounts to correcting bounds
        e: toPrecision(gm.transform.e * sguToWorldScale, 6),
        f: toPrecision(gm.transform.f * sguToWorldScale, 6),
      },
    })),
  };
}

/** Map keys in sections: single geomorphs, debug maps, then by number of geomorphs. Each is sorted */
export function mapGroupsOf(maps: Partial<Record<string, Geomorph.MapDef>>): { label: string; keys: string[] }[] {
  const keys = Object.keys(maps).sort();
  const isSingle = (key: string) => key.endsWith("-only");
  const isDebug = (key: string) => key === emptyMapKey || key.endsWith("-playground");
  const byCount = new Map<number, string[]>();
  for (const key of keys.filter((k) => !isSingle(k) && !isDebug(k))) {
    const count = maps[key]?.gms.length ?? 0;
    byCount.set(count, [...(byCount.get(count) ?? []), key]);
  }
  return [
    { label: "single", keys: keys.filter(isSingle) },
    { label: "debug", keys: keys.filter(isDebug) },
    ...[...byCount.entries()]
      .sort(([a], [b]) => a - b)
      .map(([count, ks]) => ({ label: `${count} geomorphs`, keys: ks })),
  ].filter((group) => group.keys.length > 0);
}

export function decomposeLayoutNav(
  navPolyWithDoors: Geom.Poly[],
  doors: Connector[],
): Pick<Geomorph.Layout, "navDecomp" | "navRects"> {
  // include doors to infer "connected components"
  const navDecomp = geomService.joinTriangulations(navPolyWithDoors.map((poly) => poly.qualityTriangulate()));
  const navRects = navPolyWithDoors.map((x) => x.rect.precision(precision));
  // Smaller rects 1st, else larger overrides (e.g. 102)
  navRects.sort((a, b) => (a.area < b.area ? -1 : 1));
  doors.forEach((door) => (door.navRectId = navRects.findIndex((r) => r.contains(door.center))));
  return { navDecomp, navRects };
}

function extractDecorPolyFromMapEditNode(node: DecorImageMapNode, meta: Meta): Poly | null {
  const poly = Poly.fromRect({ x: 0, y: 0, ...node.baseRect });
  const mat = tmpMat1.setMatrixValue(node.transform).translate(node.offset.x, node.offset.y).precision(precision);
  poly.applyMatrix(mat);

  poly.meta = meta;
  poly.meta.img = node.srcKey; // e.g. arrow-square-right-duotone

  if (meta.img === "switch") {
    meta.switch = true;
    meta.y = doorConfig.switchHeight;
    meta.tilt = true; // 90° around "top"
  }

  if (meta.quad === true || meta.point === true) {
    // - preserve transform for shader later, so can transform quad from the spritesheet
    // - physical coords provided by `poly` e.g. for collision detection
    // - during symbol flattening `transformDecorMeta` expects tuple
    // - convert to world coords, matching later `poly` scale
    poly.meta.transform = mat.toArray();
    poly.meta.transform[4] = toPrecision(poly.meta.transform[4] * sguToWorldScale, 4);
    poly.meta.transform[5] = toPrecision(poly.meta.transform[5] * sguToWorldScale, 4);
  }

  if (meta.quad !== true) {
    // 🔔 fallback to point
    meta.point = true;
    meta.direction = tmpVect1.set(mat.a, mat.b).normalize().json;
  }

  return poly;
}

/** The id of the last of `obstacles` a decor's `on` names: any, or with `on=sink` the last tagged `sink` */
function lastOn(obstacles: Poly[], on: true | string) {
  const id = obstacles.findLastIndex((o) => on === true || o.meta[on] === true);
  return id >= 0 ? id : undefined;
}

/** Links each decor with `meta.onSymbol` to an obstacle of that instance, as its id in `obstacles` */
function linkOnToInstances(decor: Poly[], obstacles: Poly[], instances: Map<number, Geomorph.FlatSymbol>) {
  for (const d of decor) {
    const instance = instances.get(d.meta.onSymbol);
    delete d.meta.onSymbol;
    if (instance === undefined) continue;
    const id = lastOn(instance.obstacles, d.meta.on);
    if (id !== undefined) d.meta.obstacleId = obstacles.indexOf(instance.obstacles[id]);
  }
}

/**
 * - Mutates `flattened`
 * - Returns flattened symbol.
 */
export function flattenSymbol(symbol: Geomorph.Symbol, flattened: AssetsType["flattened"]): Geomorph.FlatSymbol {
  const { key, isHull, walls, obstacles, symbols, unsorted, windows, removableDoors, addableWalls } = symbol;

  /** Sub-symbols tagged `optional`. They are kept apart for the parent to choose from. */
  const optionalParts: NonNullable<Geomorph.FlatSymbol["optionalParts"]> = [];

  /** Each kept instance, by its index in `symbols` */
  const instances = new Map<number, Geomorph.FlatSymbol>();
  const flats = symbols.flatMap(({ symbolKey, meta, transform }, i) => {
    const flat = flattened[symbolKey];
    if (flat) {
      const instance = instantiateFlatSymbol(flat, meta, transform);
      // a hull symbol has no parent, so its optional sub-symbols always stay
      if (meta.optional !== true || isHull === true) {
        instances.set(i, instance);
        return instance;
      }
      optionalParts.push({ tags: Object.keys(meta).filter((tag) => meta[tag] === true), flat: instance });
      return [];
    } else {
      warn(`Missing flattened symbol for key ${symbolKey}`);
      return [];
    }
  });

  const { flatDoors, flatDecor } = computeFlatDoorsDecorObstacles(symbol.key, symbol, flats);
  const flatObstacles = obstacles.concat(flats.flatMap((x) => x.obstacles));
  linkOnToInstances(flatDecor, flatObstacles, instances);
  const flatWindows = windows.map((x) => x.cleanClone()).concat(flats.flatMap((x) => x.windows));

  return (flattened[key] = {
    key,
    isHull,
    bounds: symbol.bounds,
    width: symbol.width,
    height: symbol.height,

    // not aggregated, only cloned
    removableDoors: removableDoors.map((x) => ({ ...x, wall: x.wall.cleanClone() })),
    addableWalls: addableWalls.map((x) => x.cleanClone()),

    // aggregated and cloned
    doors: flatDoors,
    decor: flatDecor,
    obstacles: flatObstacles,
    unsorted: unsorted.concat(flats.flatMap((x) => x.unsorted)),
    walls: walls.concat(flats.flatMap((x) => x.walls)),
    windows: flatWindows,
    ...(optionalParts.length > 0 && { optionalParts }),
  });
}

export function flattenSymbols(symbolsStratified: SymbolGraphNode[][], assets: AssetsType) {
  const flattened: AssetsType["flattened"] = assets.flattened ?? {};
  for (const level of symbolsStratified) {
    for (const { id: symbolKey } of level) {
      const symbol = assets.symbol[symbolKey];
      if (symbol) {
        flattenSymbol(symbol, flattened);
      } else {
        warn(`Symbol ${symbolKey} not found in assets.symbol`);
      }
    }
  }
  assets.flattened = flattened;
}

function instantiateDecor<T extends Geomorph.Decor>(d: T, matrix: Mat, gmId: number, decorId: number): T {
  // decor.key defined in <Decor> once gmRoomId computed
  const bounds = d.bounds.clone().applyMatrix(matrix).precision(precision);
  const meta = { ...d.meta, gmId, decorId } as T["meta"];

  if (typeof meta.doorId === "number") {
    // gmDoorId
    meta.gdKey = `g${gmId}d${meta.doorId}`;
  }

  switch (d.type) {
    case "point": {
      const p = matrix.transformPoint({ x: d.x, y: d.y });
      const orient = geomService.normalizeDegrees(
        toPrecision((180 / Math.PI) * matrix.transformAngle(d.orient * (Math.PI / 180))),
      );
      const groundPoint = { x: toPrecision(p.x), y: toPrecision(p.y) };
      meta.orient = orient; // expose to object-pick
      meta.groundPoint = groundPoint;
      // as a quad's: `Decor` draws a shown point's face from this alone, so left in the layout's
      // own space it would be drawn where the point sits BEFORE the geomorph is placed
      const transform = tmpMat1.setMatrixValue(matrix).preMultiply(d.transform).toArray();

      return {
        ...d,
        meta,
        bounds,
        ...groundPoint,
        orient,
        transform,
        det: Math.sign(transform[0] * transform[3] - transform[1] * transform[2]),
      };
    }
    case "quad": {
      const center = matrix.transformPoint({ ...d.center });
      const topCenter = matrix.transformPoint({ ...d.topCenter });
      return {
        ...d,
        meta,
        bounds,
        transform: tmpMat1.setMatrixValue(matrix).preMultiply(d.transform).toArray(),
        center: { x: toPrecision(center.x), y: toPrecision(center.y) },
        topCenter: { x: toPrecision(topCenter.x), y: toPrecision(topCenter.y) },
      };
    }
    case "rect": {
      const center = matrix.transformPoint({ ...d.center });
      return {
        ...d,
        meta,
        bounds,
        points: d.points.map((p) => {
          const q = matrix.transformPoint({ ...p });
          return { x: toPrecision(q.x), y: toPrecision(q.y) };
        }),
        center: { x: toPrecision(center.x), y: toPrecision(center.y) },
        angle: toPrecision(matrix.transformAngle(d.angle), 4), // radians, as a runtime rect's
      };
    }
    case "circle": {
      const center = matrix.transformPoint({ ...d.center });
      return {
        ...d,
        meta,
        bounds,
        center: { x: toPrecision(center.x), y: toPrecision(center.y) },
      };
    }
    default:
      return { ...d, meta };
  }
}

/**
 * - aggregates obstacle transform as meta.transform
 * - supports removable doors
 * - supports addable walls
 */
export function instantiateFlatSymbol(
  sym: Geomorph.FlatSymbol,
  meta: Meta<{ doors?: string[]; walls?: string[]; symbols?: string[] }>,
  transform: Geom.AffineTransform,
): Geomorph.FlatSymbol {
  const mat = tmpMat1.setMatrixValue(transform);
  const det = Math.round(mat.determinant); // -1 or +1

  /** The polys to instantiate: `sym`'s own, then those of each optional sub-symbol kept. */
  const src = {
    decor: sym.decor.slice(),
    doors: sym.doors.slice(),
    obstacles: sym.obstacles.slice(),
    unsorted: sym.unsorted.slice(),
    walls: sym.walls.slice(),
    windows: sym.windows.slice(),
  };
  /** e.g. `['seats']` means only keep 'optional'-tagged sub-symbols with tag 'seats' */
  const symbolTags = meta.symbols as string[] | undefined;
  for (const { tags, flat } of sym.optionalParts ?? []) {
    if (symbolTags !== undefined && !symbolTags.some((tag) => tags.includes(tag))) continue;
    /** How far this part's ids move. Its polys are appended after those already in `src`. */
    const ids = { obstacleId: src.obstacles.length, doorId: src.doors.length, windowId: src.windows.length };
    /** `poly`'s id `k` moved along, if it has one. Returned as meta, so the cached part is left alone. */
    const moved = (poly: Poly, k: keyof typeof ids) =>
      typeof poly.meta[k] === "number" ? { [k]: poly.meta[k] + ids[k] } : {};
    src.decor.push(
      ...flat.decor.map((d) => d.cleanClone(undefined, { ...moved(d, "obstacleId"), ...moved(d, "doorId") })),
    );
    src.obstacles.push(...flat.obstacles.map((o) => o.cleanClone(undefined, moved(o, "windowId"))));
    src.doors.push(...flat.doors);
    src.unsorted.push(...flat.unsorted);
    src.walls.push(...flat.walls);
    src.windows.push(...flat.windows);
  }

  /** e.g. `['s']` means only permit 'optional'-tagged doors with tag 's' */
  const doorTags = meta.doors as string[] | undefined;
  const doorsToRemove =
    doorTags === undefined
      ? []
      : sym.removableDoors.filter(({ doorId }) => {
          const { meta } = src.doors[doorId];
          return !doorTags.some((tag) => meta[tag] === true);
        });

  /** e.g. `['s']` means add any wall tagged with 'optional' and 's' */
  const wallTags = meta.walls as string[] | undefined;
  const wallsToAdd = ([] as Geom.Poly[]).concat(
    doorsToRemove.map((x) => x.wall),
    wallTags === undefined ? [] : sym.addableWalls.filter(({ meta }) => wallTags.some((x) => meta[x] === true)),
  );

  const doorIdsToRemove = new Set(doorsToRemove.map((x) => x.doorId));
  const doorIdRemap = new Map<number, number>();
  let newDoorId = 0;
  for (let i = 0; i < src.doors.length; i++) {
    if (!doorIdsToRemove.has(i)) doorIdRemap.set(i, newDoorId++);
  }

  /** e.g. tag `do:foo=42` sets `foo: 42` on every do point within, and `obs:foo=42` on every obstacle */
  const [doMeta, obsMeta] = ["do:", "obs:"].map((prefix) =>
    Object.fromEntries(
      Object.entries(meta).flatMap(([k, v]) => (k.startsWith(prefix) ? [[k.slice(prefix.length), v]] : [])),
    ),
  );
  const decor = src.decor.flatMap((d) => {
    const { doorId } = d.meta;
    if (typeof doorId === "number" && doorIdsToRemove.has(doorId)) return [];
    return d.cleanClone(mat, {
      ...transformDecorMeta(d.meta, mat, meta.y),
      ...(typeof d.meta.do === "string" && doMeta),
      ...(typeof doorId === "number" && { doorId: doorIdRemap.get(doorId) }),
    });
  });

  const doors = src.doors
    .filter((_, doorId) => !doorIdsToRemove.has(doorId))
    .map((poly) => {
      const sd = poly.meta.slide;
      if (!Array.isArray(sd)) return poly.cleanClone(mat);
      // transform meta.slide
      const v = mat.transformSansTranslate(tmpVect1.set(sd[0], sd[1]));
      return poly.cleanClone(mat, { slide: [v.x, v.y], det: det * (poly.meta.det ?? +1) });
    });

  const windows = src.windows.map((poly) => poly.cleanClone(tmpMat1));

  return {
    key: sym.key,
    isHull: sym.isHull,
    width: sym.width,
    height: sym.height,
    bounds: sym.bounds,
    decor,
    doors,
    obstacles: src.obstacles.map((poly) =>
      poly.cleanClone(mat, {
        ...obsMeta,
        // kept apart too, for `createLayout` to give its obstacle
        ...(Object.keys(obsMeta).length > 0 && { obs: { ...poly.meta.obs, ...obsMeta } }),
        // a plant's look, unless it has its own
        ...(typeof meta.seed === "number" && poly.meta.seed === undefined && { seed: meta.seed }),
        // aggregate height-off-floor from MapEdit symbols
        ...(typeof meta.y === "number" && {
          y: toPrecision(meta.y + (parseFloat(poly.meta.y) || 0)),
        }),
        // - we compute transform during symbol flattening
        // - this is the only place we set `meta.transform` for obstacles
        // - later used to define `GeomorphLayoutObstacle` for layout obstacles
        ...{
          transform: tmpMat2
            .setMatrixValue(transform)
            .preMultiply(poly.meta.transform ?? [1, 0, 0, 1, 0, 0])
            // .preMultiply([1, 0, 0, 1, -poly.center.x, -poly.center.y])
            // .postMultiply([1, 0, 0, 1, poly.center.x, poly.center.y])
            .toArray(),
        },
      }),
    ),
    unsorted: src.unsorted.map((poly) => poly.cleanClone(mat)),
    walls: src.walls.concat(wallsToAdd).map((poly) => poly.cleanClone(tmpMat1)),
    windows,

    // not aggregated
    removableDoors: [],
    addableWalls: [],
  };
}

export function isEdgeGm(input: StarShipGeomorphKey | StarshipGeomorphNumber) {
  if (typeof input !== "number") {
    input = getGeomorphNumber(input);
  }
  return 301 <= input && input < 500;
}

/**
 * - Convert a MapEdit saved symbol into a `Geomorph.Symbol`.
 * - Previously known as `parseSymbol`.
 */
export function parseSymbolFromSavedFile(savedFile: MapEditSavedSymbol): Geomorph.Symbol {
  const allNodes = filterNodes(savedFile.nodes, (_node: MapNode): _node is MapNode => true);

  const symbols = [] as Geomorph.Symbol["symbols"];

  type ParsePolysKey = Exclude<SymbolPolysKey, "removableDoors" | "addableWalls">;

  const polysLookup: Record<ParsePolysKey, Geomorph.Symbol[ParsePolysKey]> = {
    decor: [] as Geomorph.Symbol["decor"],
    doors: [] as Geomorph.Symbol["doors"],
    hullWalls: [] as Geomorph.Symbol["hullWalls"],
    obstacles: [] as Geomorph.Symbol["obstacles"],
    unsorted: [] as Geomorph.Symbol["unsorted"],
    walls: [] as Geomorph.Symbol["walls"],
    windows: [] as Geomorph.Symbol["windows"],
  };

  let roomLabel = undefined as string | undefined;
  /** Decor points can be linked to previous symbol's obstacles via `on` */
  let afterSymbol = null as null | number;

  for (const node of allNodes) {
    const ownTags = textToTags(node.name);
    const meta = tagsToMeta(ownTags);

    if (node.type === "symbol") {
      node.srcKey !== null &&
        symbols.push({
          symbolKey: node.srcKey,
          width: node.baseRect.width,
          height: node.baseRect.height,
          // 🔔 symbol geometry is already offset
          transform: { ...node.transform },
          meta,
        });
      if (node.srcKey !== null) afterSymbol = symbols.length - 1;
      continue;
    }

    const poly = convertMapEditNodeToPoly(node, meta)?.precision(precision).cleanFinalReps().fixOrientation() ?? null;
    if (poly === null) continue;

    if (meta.wall === true) {
      polysLookup.walls.push(poly);
    } else if (meta.door === true) {
      roomLabel !== undefined && (poly.meta.label = roomLabel);
      polysLookup.doors.push(poly);
    } else if (meta.obstacle === true) {
      polysLookup.obstacles.push(poly);
    } else if (
      meta.decor === true &&
      // an image node of type decor — else a rect or circle node, which needs no image
      (typeof meta.img === "string" || meta.rect === true || meta.circle === true)
    ) {
      polysLookup.decor.push(poly);
    } else if (meta.window === true) {
      polysLookup.windows.push(poly);
    } else {
      polysLookup.unsorted.push(poly);
    }

    if (meta.wall === true && meta.hull === true) {
      polysLookup.hullWalls.push(poly);
    }

    if (meta.switch === true) {
      // switches are aligned to doors
      meta.doorId = polysLookup.doors.length - 1;
    }

    if (meta.decor === true) {
      if (meta.on !== undefined && afterSymbol !== null) meta.onSymbol = afterSymbol;
      else if (meta.on !== undefined) meta.obstacleId = lastOn(polysLookup.obstacles, meta.on);
      roomLabel = typeof meta.label === "string" ? meta.label : roomLabel;
    }

    if (meta.obstacle === true) {
      afterSymbol = null;
      // link to original symbol
      meta.symKey = savedFile.key;
      // local id inside SVG symbol
      meta.origObstacleId = polysLookup.obstacles.length - 1;
      if (meta.window === true && polysLookup.windows.length > 0) {
        meta.windowId = polysLookup.windows.length - 1;
      }
      if (typeof meta.inset === "number") {
        // convert inset to world coords
        meta.inset = toPrecision(meta.inset * sguToWorldScale, 6);
      }
    }
  }

  // `dup={y:1.7,top:true}` appends a copy with extended meta, sharing its original's sheet rect
  for (const [obstacleId, poly] of [...polysLookup.obstacles].entries()) {
    const { dup } = poly.meta;
    if (typeof dup !== "object" || dup === null || Array.isArray(dup)) continue;
    const copy = poly.clone();
    delete copy.meta.dup;
    Object.assign(copy.meta, dup, { dupOf: obstacleId, origObstacleId: polysLookup.obstacles.length });
    if (typeof dup.inset === "number") copy.meta.inset = toPrecision(dup.inset * sguToWorldScale, 6);
    polysLookup.obstacles.push(copy);
  }

  // sgu -> world scale, noting hullWalls repeated in walls
  const s = sguToWorldScale;
  const scaled = new Set<Geom.Poly>();
  for (const polys of Object.values(polysLookup))
    for (const p of polys) {
      !scaled.has(p) && scaled.add(p.scale(s).precision(6));
    }

  return {
    key: savedFile.key,
    isHull: isHullSymbolImageKey(savedFile.key),
    width: toPrecision(savedFile.width * s, 6),
    height: toPrecision(savedFile.height * s, 6),
    bounds: savedFile.bounds.clone().scale(s).precision(6),

    ...polysLookup,

    removableDoors: polysLookup.doors.flatMap((doorPoly, doorId) =>
      doorPoly.meta.optional ? { doorId, wall: Poly.intersect([doorPoly], polysLookup.walls)[0] } : [],
    ),
    addableWalls: polysLookup.walls.filter((x) => x.meta.optional === true),

    symbols: symbols.map((sym) => ({
      ...sym,
      width: toPrecision(sym.width * s, 6),
      height: toPrecision(sym.height * s, 6),
      transform: {
        ...sym.transform,
        e: toPrecision(sym.transform.e * s, 6),
        f: toPrecision(sym.transform.f * s, 6),
      },
    })),
  };
}

/**
 * For nested symbols i.e. before decor becomes `Geomorph.Decor`
 */
export function transformDecorMeta(meta: Meta, mat: Mat, y?: number): Meta {
  /** Null for decor `on` an obstacle with no `y` of its own: `createLayout` puts it on the obstacle's top */
  const inherits = meta.on === true && meta.y == null;
  /** if `y=0` place decor "on the ground" otherwise aggregate `y` */
  const nextY = meta.y === 0 ? 0.01 : (parseFloat(String(y)) || 0) + (parseFloat(String(meta.y)) || 0.01);
  const nextH = meta.h;

  return {
    ...meta,
    y: inherits ? null : nextY,
    h: nextH,
    ...(Array.isArray(meta.transform) && {
      transform: tmpMat2
        .setMatrixValue(mat)
        // 🔔 meta.transform should be tuple representation of decor image node's transform
        .preMultiply(meta.transform as Geom.SixTuple)
        .toArray(),
    }),
    ...(meta.direction !== undefined && {
      direction: mat.transformSansTranslate({ ...meta.direction }),
    }),
  };
}

const tmpMat1 = new Mat();
const tmpMat2 = new Mat();
const tmpVect1 = new Vect();
