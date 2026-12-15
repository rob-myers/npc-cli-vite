import { SymbolGraphNodeSchema } from "@npc-cli/graph";
import {
  StarShipGeomorphKeySchema,
  StarShipGeomorphNumberSchema,
  StarShipSymbolImageKeySchema,
  type StarshipSymbolImageKey,
} from "@npc-cli/media/starship-symbol";
import { MapKeySchema } from "@npc-cli/ui__map-edit/editor.schema";
import {
  AffineTransformSchema,
  GeoJsonPolygonSchema,
  MetaSchema,
  matCodec,
  pointCodec,
  polyCodec,
  rectCodec,
  TriangulationSchema,
} from "@npc-cli/util/geom.schema";
import { Matrix4 } from "three/src/math/Matrix4.js";
import z, { url } from "zod";
import { DecorSchema } from "./decor.schema.ts";
import { Connector } from "./service/Connector.ts";

export const ConnectorJsonSchema = z.object({
  poly: GeoJsonPolygonSchema,
  /** Points into @see {Geomorph.Layout.navRects} */
  navRectId: z.number(),
  /**
   * `[id of room infront, id of room behind]`
   * where a room is *infront* if `normal` is pointing towards it.
   * Hull doors have exactly one non-null entry.
   */
  roomIds: z.tuple([z.number().nullable(), z.number().nullable()]),
});
export type ConnectorJson = z.infer<typeof ConnectorJsonSchema>;

/**
 * - In DEV we fix schema mismatch issues during HMR.
 * - In PROD we don't need it and can't rely on `constructor.name`.
 */
export const ConnectorSchema = z.custom<Connector>(
  (val) =>
    // either in script or in browser on production
    !import.meta.env || import.meta.env.PROD
      ? z.instanceof(Connector)
      : val && typeof val === "object" && val.constructor.name === "Connector",
  "Input is not a Connector instance",
);

export const connectorCodec = z.codec(ConnectorJsonSchema, ConnectorSchema, {
  decode: (json) => Connector.from(json),
  encode: (connector) => connector.json,
});

export const AssetsFlatSymbolSchema = z.object({
  key: StarShipSymbolImageKeySchema,
  isHull: z.boolean(),
  width: z.number(),
  height: z.number(),
  bounds: rectCodec,

  decor: z.array(polyCodec),
  doors: z.array(polyCodec),
  obstacles: z.array(polyCodec),
  unsorted: z.array(polyCodec),
  /** All walls including hull walls */
  walls: z.array(polyCodec),
  windows: z.array(polyCodec),

  /** Doors tagged `optional` are removable */
  removableDoors: z.array(z.object({ doorId: z.number(), wall: polyCodec })),
  /** Walls tagged `optional` are addable */
  addableWalls: z.array(polyCodec),
  /** Sub-symbols tagged `optional`, each already placed in this symbol. A parent keeps some by `symbols=[…]`. */
  get optionalParts() {
    return z.array(z.object({ tags: z.array(z.string()), flat: AssetsFlatSymbolSchema })).optional();
  },
});
export type AssetsFlatSymbol = z.infer<typeof AssetsFlatSymbolSchema>;
export type SymbolPolysKey = keyof Omit<
  AssetsSymbol,
  "key" | "isHull" | "width" | "height" | "bounds" | "symbols" | "optionalParts"
>;

export const AssetsSubSymbolSchema = z.object({
  symbolKey: StarShipSymbolImageKeySchema,
  /** Original width (Starship Symbols coordinates i.e. 60 ~ 1 grid) */
  width: z.number(),
  /** Original height (Starship Symbols coordinates i.e. 60 ~ 1 grid) */
  height: z.number(),
  transform: AffineTransformSchema,
  meta: z.record(z.string(), z.any()),
});
export type AssetsSubSymbol = z.infer<typeof AssetsSubSymbolSchema>;

export const AssetsSymbolSchema = AssetsFlatSymbolSchema.extend({
  /** Usually from hull symbols but also in lifeboat */
  hullWalls: z.array(polyCodec),
  symbols: z.array(AssetsSubSymbolSchema),
});
export type AssetsSymbol = z.infer<typeof AssetsSymbolSchema>;

export const GeomorphLayoutObstacleSchema = z.object({
  /** The `symbol` the obstacle originally comes from */
  symbolKey: StarShipSymbolImageKeySchema,
  /** The index in `symbol.obstacles` this obstacle corresponds to */
  obstacleId: z.number(),
  /** The height of this particular instance */
  height: z.number(),
  /** `symbol.obstacles[obstacleId]` -- could be inferred from `assets` */
  origPoly: polyCodec,
  /** Transform from original symbol into Geomorph (meters) */
  transform: AffineTransformSchema,
  /** `origPoly.center` transformed by `transform` */
  center: pointCodec,
  /** Shortcut to `origPoly.meta` */
  meta: MetaSchema,
});
export type GeomorphLayoutObstacle = z.infer<typeof GeomorphLayoutObstacleSchema>;

export const GeomorphLayoutSchema = z.object({
  key: StarShipGeomorphKeySchema,
  num: StarShipGeomorphNumberSchema,
  bounds: rectCodec,

  /** Instantiated in `createLayoutInstance` */
  decor: z.array(DecorSchema),
  doors: z.array(connectorCodec),
  hullPoly: z.array(polyCodec),
  obstacles: z.array(GeomorphLayoutObstacleSchema),
  rooms: z.array(polyCodec),
  unsorted: z.array(polyCodec),
  walls: z.array(polyCodec),
  windows: z.array(connectorCodec),

  navDecomp: TriangulationSchema,
  /** AABBs of `navPolyWithDoors` i.e. original nav-poly */
  navRects: z.array(rectCodec),
});
export type GeomorphLayout = z.infer<typeof GeomorphLayoutSchema>;

export const AssetsMapDefSchema = z.object({
  key: MapKeySchema,
  gms: z.array(
    z.object({
      gmKey: StarShipGeomorphKeySchema,
      transform: AffineTransformSchema,
    }),
  ),
});
export type AssetsMapDef = z.infer<typeof AssetsMapDefSchema>;

export const AssetsSymbolLookupSchema = z.partialRecord(StarShipSymbolImageKeySchema, AssetsSymbolSchema);
export type AssetsSymbolLookup = z.infer<typeof AssetsSymbolLookupSchema>;

export const WorldThemeSchema = z.object({
  post: z
    .object({
      /** What lies beyond the world, where nothing at all was drawn — see `service/post-processing` */
      lightBg: z.string().default("#ffffff"),
      /** What lies BEHIND the world, wherever anything was drawn over it */
      darkBg: z.string().default("#000000"),
      /** How much of a floor is left once its room is out of view — see `Floor` */
      fadedFloorTint: z.number().min(0).max(1).default(0.1),
      /** How much of an obstacle's top is left once its room is — a shape rather than nothing */
      fadedObstacleTint: z.number().min(0).max(1).default(0.1),
    })
    .default({ lightBg: "#ffffff", darkBg: "#000000", fadedFloorTint: 0.1, fadedObstacleTint: 0.1 }),
  ceiling: z.object({
    hull: z.object({ fill: z.string(), stroke: z.string() }),
    nonHull: z.object({ fill: z.string(), stroke: z.string() }),
    /** The lid's alpha, else `0.7` */
    opacity: z.number().min(0).max(1).optional(),
    /** Every top but a broad wall's, outside `sight` mode — else as drawn */
    nonSight: z.string().optional(),
  }),
  floor: z
    .object({
      /** The structural ground inside the hull. The deck on top is `deckConfig`, not the theme */
      hullFill: z.string().default("#0b0d10"),
      /** Which of `deckInks` the deck on top is drawn in — see `service/texture` */
      deck: z.enum(["dark", "light"]).default("dark"),
    })
    .default({ hullFill: "#0b0d10", deck: "dark" }),
  lights: z
    .object({
      /** How much of the player light's tint the UNSEEN takes — see `service/player-light` */
      unlit: z.number().min(0).max(3).default(1),
      /** …and towards what */
      unlitTint: z.string().default("#000000"),
      /** How much of the light what is not ahead of the player loses */
      cone: z.number().min(0).max(1).default(0.7),
    })
    .default({
      unlit: 1,
      unlitTint: "#000000",
      cone: 0.7,
    }),
  obstacles: z
    .object({
      brightness: z.number(),
      /** A multiple for the skirts alone, which a light deck leaves near black */
      skirtBrightness: z.number().default(1),
    })
    .default({
      brightness: 1,
      skirtBrightness: 1,
    }),
  npcs: z
    .object({
      /** The least exposure an npc has, whatever the light — see `NPCs`' `ambientNode` */
      ambient: z.number().min(0).max(1).default(0),
      /** How much of their skin an npc keeps, unless the World menu's slider says otherwise */
      brightness: z
        .number()
        .min(0)
        .max(2)
        .default(0.25 satisfies typeof import("./const.env.ts").defaultNpcBrightness),
      /** How strongly what an npc draws in light shows — `Psi`'s rings, a weapon's beam: their alpha, scaled */
      fxStrength: z.number().min(0).max(8).default(1),
      /** The exposure added to those in the player's room — see `NpcAnimation.tickRoomLit` */
      sameRoom: z.number().min(0).max(1).default(0.2),
      /** The grey of an `outlineLight` npc's border, `0` black to `1` white — see `service/npc-outline` */
      outlineLight: z.number().min(0).max(1).default(0.27),
      /** Other npcs' labels: their colour, opacity and halo (none if empty). The player's is their own — see `Npc.drawLabel` */
      labelColor: z.string().default("#bbb" satisfies typeof import("./const.npc.ts").otherNpcLabelColor),
      labelOpacity: z.number().min(0).max(1).default(0.35),
      labelHalo: z.string().default(""),
    })
    .default({
      ambient: 0,
      brightness: 0.25,
      fxStrength: 1,
      sameRoom: 0.2,
      outlineLight: 0.27,
      labelColor: "#bbb",
      labelOpacity: 0.35,
      labelHalo: "",
    }),
  doors: z
    .object({
      brightness: z.number(),
      opacity: z
        .number()
        .min(0)
        .max(1)
        .default(0.8 satisfies typeof import("./const.env.ts").doorConfig.opacity),
      /** The label's own, on a `light` panel: solid whilst the panel is seen through. The panel's if absent */
      labelOpacity: z.number().min(0).max(1).optional(),
      /** Which of `doorInks` the panels are drawn in — see `service/texture` */
      panel: z.enum(["dark", "light"]).default("dark"),
      /** Fades by dissolving, its coverage left alone — see `Doors`' `dissolveNode` */
      dissolve: z.boolean().default(false),
    })
    .default({
      brightness: 1,
      opacity: 0.8,
      panel: "dark",
      dissolve: false,
    }),
  walls: z
    .object({
      color: z.string().default("#000000"),
      opacity: z.number().min(0).max(1).default(0.5),
    })
    .default({ color: "#000000", opacity: 0.5 }),
});
export type WorldTheme = z.infer<typeof WorldThemeSchema>;

/** `theme.json`: World themes by key, written by the theme editor */
export const ThemesSchema = z.partialRecord(z.string(), WorldThemeSchema);

export const AssetsSchema = z.object({
  symbol: AssetsSymbolLookupSchema,
  map: z.partialRecord(MapKeySchema, AssetsMapDefSchema),
  flattened: z.partialRecord(StarShipSymbolImageKeySchema, AssetsFlatSymbolSchema),
  stratifiedSymbolNodes: z.array(z.array(SymbolGraphNodeSchema)),
  layout: z.partialRecord(StarShipGeomorphKeySchema, GeomorphLayoutSchema),
  /** Set by the World from `theme.json`. Never in `assets.json`. */
  theme: ThemesSchema.optional(),
  hash: z.object({
    /** Over all symbols */
    obstacles: z.number(),
  }),
});
export type AssetsType = z.infer<typeof AssetsSchema>;
export type AssetsEncodedType = z.input<typeof AssetsSchema>;

/** `assets.json`: what every World reads besides its layouts */
export const AssetsIndexSchema = AssetsSchema.pick({ map: true }).extend({
  hash: AssetsSchema.shape.hash.extend({
    /** Of each `layout/{gmKey}.json`, which is fetched by it */
    layout: z.partialRecord(StarShipGeomorphKeySchema, z.number()),
  }),
});
/** `assets-edit.json`: what re-flattening a draft needs */
export const AssetsEditSchema = AssetsSchema.pick({ symbol: true, flattened: true, stratifiedSymbolNodes: true });
export type AssetsEditType = z.infer<typeof AssetsEditSchema>;
/** A World's assets: the index, the layouts it fetched and the themes */
export type WorldAssets = z.infer<typeof AssetsIndexSchema> & Pick<AssetsType, "layout" | "theme">;

export const GeomorphLayoutInstanceSchema = GeomorphLayoutSchema.extend({
  gmId: z.number(),
  transform: AffineTransformSchema,
  matrix: matCodec,
  inverseMatrix: matCodec,
  mat4: z.instanceof(Matrix4),
  determinant: z.number(),
  gridRect: rectCodec,

  /** Prefix of `doors` */
  hullDoors: z.array(connectorCodec),
  /** `getOtherRoomId(doorId: number, roomId: number): number` */
  getOtherRoomId: z.function({ input: [z.number(), z.number()], output: z.number() }),
  /** `isHullDoor(doorId: number): boolean` */
  isHullDoor: z.function({ input: [z.number()], output: z.boolean() }),
});
export type GeomorphLayoutInstance = z.infer<typeof GeomorphLayoutInstanceSchema>;

export const StarShipSymbolSheetDatumSchema = z.object({
  symbolKey: StarShipSymbolImageKeySchema,
  obstacleId: z.number(),
  /** The obstacle's bounds in the symbol's png, in (fractional) pixels */
  srcRect: rectCodec,
});
export type StarShipSymbolSheetDatum = z.infer<typeof StarShipSymbolSheetDatumSchema>;

export const StarShipSymbolSheetEntrySchema = z.object({
  symbolKey: StarShipSymbolImageKeySchema,
  obstacleId: z.number(),
  /** Integer top-left in the sheet, but the obstacle's exact (fractional) pixel size */
  rect: rectCodec,
  sheetId: z.number(),
});
export type StarShipSymbolSheetEntry = z.infer<typeof StarShipSymbolSheetEntrySchema>;

export const DecorSheetEntrySchema = z.object({
  key: z.string(),
  rect: rectCodec,
  sheetId: z.number(),
  originalWidth: z.number(),
  originalHeight: z.number(),
});
export type DecorSheetEntry = z.infer<typeof DecorSheetEntrySchema>;

export const SkinSheetEntrySchema = z.object({
  key: z.string(),
  filename: z.string(),
  rect: rectCodec,
  sheetId: z.number(),
  originalWidth: z.number(),
  originalHeight: z.number(),
});
export type SkinSheetEntry = z.infer<typeof SkinSheetEntrySchema>;

/** A skin's cell of slices — see `docs/skin-slices.md` */
export const SkinSlicesSheetEntrySchema = z.object({ key: z.string(), rect: rectCodec, sheetId: z.number() });
export type SkinSlicesSheetEntry = z.infer<typeof SkinSlicesSheetEntrySchema>;

const SheetDimSchema = z.object({ width: z.number(), height: z.number() });

/**
 * For public/sheets.json
 */
export const SheetsSchema = z.object({
  /**
   * Over all sheets
   * - one per obstacle polygon, keyed by `getObstacleSheetKey`
   * - `rect` in sheet pixels
   */
  symbol: z.record(z.string(), StarShipSymbolSheetEntrySchema).default({}),
  /** Aligned to sheets; its length is the number of the sheets. */
  symbolSheetDims: z.array(SheetDimSchema).default([]),
  /** Maximum over all sheets, for texture array */
  maxSymbolSheetDim: SheetDimSchema.default({ width: 1, height: 1 }),

  decor: z.record(z.string(), DecorSheetEntrySchema).default({}),
  /** Aligned to sheets; its length is the number of the sheets. */
  decorSheetDims: z.array(SheetDimSchema).default([]),
  /** Maximum over all sheets, for texture array */
  maxDecorSheetDim: SheetDimSchema.default({ width: 1, height: 1 }),

  skin: z.record(z.string(), SkinSheetEntrySchema).default({}),
  /** Aligned to sheets; its length is the number of the sheets. */
  skinSheetDims: z.array(SheetDimSchema).default([]),
  /** Maximum over all sheets */
  maxSkinSheetDim: SheetDimSchema.default({ width: 1, height: 1 }),

  /** By skin key */
  skinSlices: z.record(z.string(), SkinSlicesSheetEntrySchema).default({}),
  /** Aligned to sheets; its length is the number of the sheets. */
  skinSlicesSheetDims: z.array(SheetDimSchema).default([]),

  /** A content hash per sheet png by filename, e.g. `decor.0.png`. Only a build writes it (`buildSheetHashPlugin`) */
  hash: z.record(z.string(), z.string()).default({}),
});
export type SheetsType = z.infer<typeof SheetsSchema>;

/** A sheet png's url. Its hash, else `cacheBust`, ties it to this `sheets.json` */
export function getSheetUrl(sheets: SheetsType, filename: string, cacheBust: string) {
  const hash = sheets.hash[filename];
  return `/sheet/${filename}${cacheBust || (hash ? `?v=${hash}` : "")}`;
}

export function getObstacleSheetKey(symbolKey: StarshipSymbolImageKey, obstacleId: number) {
  return `${symbolKey} ${obstacleId}`;
}

export const emptySheets: SheetsType = {
  symbol: {},
  maxSymbolSheetDim: { width: 1, height: 1 },
  symbolSheetDims: [],
  decor: {},
  decorSheetDims: [],
  maxDecorSheetDim: { width: 1, height: 1 },
  skin: {},
  skinSheetDims: [],
  maxSkinSheetDim: { width: 1, height: 1 },
  skinSlices: {},
  skinSlicesSheetDims: [],
  hash: {},
};

export const AssetsSkinEntrySchema = z.object({
  key: z.string(),
  id: z.string(),
  filename: z.string(),
  meta: z.record(z.string(), z.any()),
  url: url(),
  /** `skin/{key}.svg` */
  svgPath: z.string().nullable().default(null),
});

export type AssetsSkinEntryType = z.infer<typeof AssetsSkinEntrySchema>;

/**
 * A skin's `meta.eyes`: the LEFT eye as seen, the right being its mirror. Where it opens and the pupil
 * within, each `[x, y, width, height]` in the face front's 8 skin pixels — see `docs/skin-slices.md`
 */
export type SkinEyes = { open: [number, number, number, number]; pupil: [number, number, number, number] };

/**
 * For public/skin/manifest.json
 */
export const AssetsSkinManifestSchema = z.object({
  byKey: z.record(z.string(), AssetsSkinEntrySchema),
});

export type AssetsSkinManifestType = z.infer<typeof AssetsSkinManifestSchema>;
