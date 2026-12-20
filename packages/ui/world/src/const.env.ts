import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { type GunKind, gunKinds } from "./service/gun-model.ts";

/**
 * The world's constants, bar the npcs' tuning — that is `const.npc.ts`, split off so editing it
 * does not rebuild the world: `World.tsx` refetches on its own HMR, and every importer of THIS
 * file (its hooks included) makes it one
 */

export const precision = 4;

/** Size of starship geomorphs grid side in meters */
export const geomorphGridMeters = 1.5;

/**
 * Convert Starship Geomorph units (sgu) into world coordinates (meters).
 * e.g. 1 tile is 60 sgu, which becomes 1.5 meters
 */
export const sguToWorldScale = (1 / 60) * geomorphGridMeters;
/**
 * Convert world coordinates (meters) into Starship Geomorph units (sgu).
 * e.g. 1 tile is 1.5 meters, which becomes 60 sgu
 */
export const worldToSguScale = 1 / sguToWorldScale;

export const decorPointDefaultRadius = (5 + 2) * sguToWorldScale;

export const wallOutsetSgu = 10;

export const obstacleOutset = 10 * sguToWorldScale;
/**
 * Walls with any of these tags will not be merged with adjacent walls
 * - `y` (numeric) Height of base off the floor
 * - `h` (numeric) Height of wall
 * - `broad` (true) Not thin e.g. back of lifeboat
 */

export const wallOutset = wallOutsetSgu * sguToWorldScale;

/** How far a door's "inside" sensor pokes out of the doorway, each side — see `createDoorSensors` */
export const insideDoorSensorOutset = 0.1;
export const specialWallMetaKeys = ["y", "h", "broad", "hollow"] as const;

/** Depth of doorway along line walking through door */
export const doorDepth = 20 * sguToWorldScale;
/** Depth of doorway along line walking through hull door */
export const hullDoorDepth = 40 * sguToWorldScale;
/**
 * Smaller than @see {offMeshConnectionHalfDepth}
 */
export const connectorEntranceHalfDepth = {
  hull: 0.25 + wallOutset,
  nonHull: 0.125 + wallOutset,
};

/** 20 grid units + hull walls 0.15 either side */
export const geomorphPngRectWidth = 30.3;
/** Higher resolution floors */
export const gmFloorExtraScale = 2.5;

/** This is the width and height (even for edge geomorphs) because we use texture arrays. */
export const floorTextureDimension = Math.ceil(geomorphPngRectWidth * worldToSguScale * gmFloorExtraScale);

export const roomHitTextureScaleDown = Math.ceil(geomorphPngRectWidth * worldToSguScale) / floorTextureDimension;

/** Assumed to exist inside `assets.json` `map` lookup */
export const emptyMapKey = "empty-map";

/** Assumed to exist inside `assets.json` `map` lookup */
export const defaultMapKey = "301-only";

/** The value of @see {emptyMapKey} */
export const emptyMapDef: import("./assets.schema").AssetsMapDef = {
  key: emptyMapKey,
  gms: [],
};

export const assetsJsonChangingEvent = "assets-json-changing";
export const assetsJsonChangedEvent = "assets-json-changed";
export const mapEditSymbolSavedEvent = "map-edit:symbol-saved";

/** Vertical field of view (degrees) of the world camera, up to `cameraRefAspect` */
export const cameraFov = 30;

/** Wider than this (width / height) and the vertical fov closes — see `getCameraFov` */
export const cameraRefAspect = 1.8;
/** The most pixels the canvas draws. Past it the pixel ratio is lowered, as full screen at 2x drops frames */
export const maxCanvasPixels = 5.5e6;

export const defaultBrightness = 1;

/** How much of their skin an npc keeps, so the player's light reads as light ON them — a theme may say otherwise */
export const defaultNpcBrightness = 0.25;

export const defaultCameraMinDistance = isTouchDevice() ? 12 : 14;

/** How far out the camera's outer zoom stop sits, in metres */
export const defaultCameraMaxDistance = isTouchDevice() ? 20 : 24;
/** Default `w.player.key` */
export const defaultPlayerKey = "rob";
/** Metres above the floor an item's foot may be, and still lie on it: it is stepped over */
export const floorItemAbove = 0.05;
/** Each gun kind: hands it is held in, rounds a load holds (seconds of beam for `continuous`), and their ammo */
export const gunConfig = {
  phaser: { hands: 1, capacity: 5, ammo: "cell", fire: "single", everySecs: 0, reloadSecs: 1.5, avoidable: true },
  pistol: { hands: 1, capacity: 8, ammo: "9mm", fire: "single", everySecs: 0, reloadSecs: 1.2, avoidable: false },
  smg: { hands: 2, capacity: 30, ammo: "9mm", fire: "auto", everySecs: 0.125, reloadSecs: 1.8, avoidable: false },
  shotgun: { hands: 2, capacity: 5, ammo: "shell", fire: "single", everySecs: 0, reloadSecs: 2.5, avoidable: false },
  rifle: { hands: 2, capacity: 10, ammo: ".45", fire: "single", everySecs: 0, reloadSecs: 2, avoidable: false },
  lightning: {
    hands: 1,
    capacity: 10,
    ammo: "cell",
    fire: "continuous",
    everySecs: 0.15,
    reloadSecs: 1.5,
    avoidable: false,
  },
} as const satisfies Record<
  GunKind,
  {
    hands: 1 | 2;
    capacity: number;
    ammo: AmmoKind;
    /** `auto` fires every `everySecs` whilst held. `continuous` too, each shot spending `everySecs` of its seconds */
    fire: "single" | "auto" | "continuous";
    everySecs: number;
    reloadSecs: number;
    /** Whom its shot meets is tested as its front arrives, so it may be dodged or walked into — see `strikeTested` */
    avoidable: boolean;
  }
>;

/**
 * How hard each kind's shot lands: radians the forearm `kick`s up per shot at most, and `shake`s whilst firing,
 * and metres a hit `stagger`s someone stood back along it
 */
export const gunForce: Record<GunKind, { kick: number; shake: number; stagger: number }> = {
  phaser: { kick: 0.015, shake: 0, stagger: 0.15 },
  pistol: { kick: 0.07, shake: 0, stagger: 0.25 },
  smg: { kick: 0.035, shake: 0, stagger: 0.15 },
  shotgun: { kick: 0.18, shake: 0, stagger: 0.8 },
  rifle: { kick: 0.1, shake: 0, stagger: 0.55 },
  lightning: { kick: 0.006, shake: 0.03, stagger: 0 },
};

/**
 * Each gun kind's beam style and colour, unless its item's meta says otherwise.
 * Also its muzzle flash's size (`0` none), its trace's width, metres of its tracer's dash, its shot's metres a second,
 * metres its shot is drawn behind its front, and its impact's sparks' thickness
 */
export const gunLooks: Record<
  GunKind,
  {
    style: string;
    color: string;
    flash: number;
    width: number;
    dash: number;
    speed: number;
    trail: number;
    spark: number;
  }
> = {
  phaser: { style: "plain", color: "#ff8a5c", flash: 0, width: 1, dash: 0.6, speed: 60, trail: 2.5, spark: 0.25 },
  pistol: { style: "tracer", color: "#c8c8c8", flash: 1, width: 1.6, dash: 0.6, speed: 120, trail: 4, spark: 0.3 },
  smg: { style: "tracer", color: "#bcbcbc", flash: 0.85, width: 1.3, dash: 0.45, speed: 120, trail: 3, spark: 0.25 },
  shotgun: { style: "tracer", color: "#d2d2d2", flash: 2.6, width: 3, dash: 0.6, speed: 90, trail: 4, spark: 0.5 },
  rifle: { style: "tracer", color: "#e2e2e2", flash: 1.25, width: 2, dash: 0.9, speed: 150, trail: 6, spark: 0.49 },
  lightning: { style: "lightning", color: "#9fd8ff", flash: 0, width: 1, dash: 0.6, speed: 200, trail: 3, spark: 0.25 },
};

/** Each gun's name as an alias of its ammo kind, e.g. `smg` for `9mm` */
export const ammoAliases = Object.fromEntries(gunKinds.map((kind) => [kind, gunConfig[kind].ammo])) as Record<
  GunKind,
  AmmoKind
>;

/** A gun's ammo kinds, as `gunConfig[kind].ammo`: carried spare by kind, apart from items */
export const ammoKinds = ["cell", "9mm", "shell", ".45"] as const;
export type AmmoKind = (typeof ammoKinds)[number];
/** Spare rounds of each ammo kind they can carry at most: seconds of beam for `cell` */
export const ammoCarry: Record<AmmoKind, number> = { cell: 30, "9mm": 60, shell: 20, ".45": 40 };

/** What can be carried, and how — see `docs/inventory.md` */
export const inventoryConfig = {
  /** A decor's `meta.item` */
  kinds: [...gunKinds, "ammo", "book", "box", "box-case", "box-crate", "box-tote", "keycard"],
  /** Metres each stands off the floor, as its quad's `meta.h` — one without is a point, flat on it */
  height: {
    // a gun as it lies on its side, its model's thickness — see `lyingGun`
    phaser: 0.075,
    pistol: 0.05,
    smg: 0.065,
    shotgun: 0.065,
    rifle: 0.07,
    lightning: 0.08,
    ammo: 0.06,
    book: 0.05,
    box: 0.1,
    "box-case": 0.12,
    "box-crate": 0.25,
    "box-tote": 0.12,
  } as Partial<Record<string, number>>,
  /** Put down on a surface: `margin` metres in from its edge, tried every `step` along that edge as far as `span` either way */
  surface: { margin: 0.05, step: 0.02, span: 1 },
  /** Seconds their arm is given to reach out, before what they put down is there, or what they take is gone */
  reachSecs: 0.45,
  /** Metres to their right that a gun put down on the floor appears, by the hand it came from */
  reachAside: 0.15,
  /**
   * Sat, the `sit_reach` clip instead: seconds till the hand is out, and till it is home. Their aim
   * eases `in` once the hand is over the table's edge, and `out` before it comes back under; their head
   * turns to it by `look` alone, a glance. What they put down goes `at` metres ahead, where the hand lands
   */
  sitReach: { outSecs: 0.73, homeSecs: 1.46, aimIn: [0.5, 0.67], aimOut: [0.79, 0.96], look: 0.08, at: 0.55 },
  /** Seconds squatted to the floor before it is done */
  crouchSecs: 0.55,
  /** Metres short of an item they walk up to before taking it, or as near as the navmesh lets them */
  standOff: 0.3,
  /** An item quad's sides, unless its `meta.sides` says otherwise: what is not its one textured face */
  sides: "#222",
  /** Sides of its own, by kind */
  sideOf: {
    box: "#5e4526",
    "box-case": "#c9ced6",
    "box-crate": "#3a3f46",
    "box-tote": "#245a8a",
  } as Partial<Record<string, string>>,
  /** How much larger than life a point is drawn, to be seen and pressed */
  pointScale: 2,
  /**
   * Metres within which an item can be taken — further for one topping `raisedFrom` e.g. on a desk, and further again sat at it.
   * One topping `lowFrom` but not `raisedFrom`, e.g. on a low table, is reached half crouched
   */
  reach: { floor: 0.6, raised: 1, seated: 1.1, lowFrom: 0.2, raisedFrom: 0.5 },
  /** Seconds they stay half crouched after reaching to a low table, whilst the arm comes home */
  lowHomeSecs: 0.2,
  /** Items an npc carries at most, their gun aside */
  maxCarried: 6,
} as const;
export type ItemKind = (typeof inventoryConfig.kinds)[number];
/** Room labels the player may be spawned in, when there is nowhere better */
export const spawnRoomLabels = ["corridor", "common"];

export const defaultCameraMode: import("./components/CameraControls").CameraModeType = "embodied";
/**
 * How far the rgb shift parts the channels, in css px, from the inner zoom stop to the outer.
 * Out far, it stays under a line's width, else each thin line keeps only its green.
 */
export const rgbShiftPx = { near: 2, far: 1 } as const;
/** `embodied` turn let go with ctrl held is a detented compass dial: past this, it advances a point */
export const embodiedSnapArm = (10 * Math.PI) / 180;
/**
 * …but turning BACK by this much, within the same held drag, reads as a peek rather than a turn:
 * the dial returns to the point it set out from, however far round it got on the way
 */
export const embodiedSnapCancel = (4 * Math.PI) / 180;
/** How fast a `embodied` aimed zoom-in settles, per second — see `CameraControls.zoomSettleRate` */
export const embodiedZoomInRate = 2.8;
/** The zoom crosshair sits this far off the floor, so it is not in the floor's own plane */
export const crosshairY = 0.01;
/**
 * `embodied` following: the view FRAMES the player and their frontier, the point ahead their light reaches.
 * See `service/player-frontier`, and `WorldView`'s `easeFrontier` and `followPlayer`.
 */
export const frontierConfig = {
  /** Half the fan of directions read, in degrees */
  halfDeg: 15,
  /** The least time between two reads of the sweep: the eases hide anything quicker */
  readMinMs: 50,
  /** How fast the frontier vector is eased, per second: the reading leaps, and a turn swings it */
  smoothRate: 3,
  /** The same whilst the player is off the mesh or mid fade-spawn, so a facing set twice in quick succession glides */
  calmRate: 0.8,
  /** The same whilst drawing back in, e.g. a phaser lowered or Space or `r` let go */
  backRate: 1.2,
  /** How fast the frontier's ease gathers speed, in metres per second per second */
  glideAccel: 40,
  /** Metres of pan a metre of zoom counts as, against `glideAccel` */
  zoomWeight: 0.6,
  /** Radians per second, past which a far look's bearing is turning */
  farTurnRate: 0.3,
  /** Milliseconds after a turn before a far look moves, so nothing glimpsed mid-turn moves it */
  farSettleMs: 120,
  /** Seconds the zoom and pan take to ease back up to speed after a pause, which holds them */
  resumeSecs: 0.6,
  /** Near enough what they ease to, so no further frame is asked for */
  settleUntil: 0.001,
  /** The nearest the inner stop comes, as a share of the travel between the stops. Not `0`: `t` divides by it */
  nearFrac: 0.05,
  /** The slack the fit is given, as a factor */
  margin: 1.3,
  /** How far from the player towards the frontier the view is held: `0.5` the midpoint, `0` the player */
  panFrac: 0.5,
  /** How far past the outer stop a far look, aiming too, may zoom out to fit, e.g. across a narrow canvas, as a factor */
  farOuterScale: 6,
  /** Metres a far look, aiming too, reaches past its wall, so the wall and the red dot keep clear of the canvas edge */
  farPadMetres: 1,
} as const;

/** Camera speeds by device. A touch drag is far shorter than a mouse's, so it gets more per pixel */
export const cameraSpeed = {
  rotate: { desktop: 1, touch: 1.75 },
  /** An exponent on the pinch's spread ratio, and on the wheel's scale */
  zoom: { desktop: 0.3, touch: 0.8 },
} as const;

export const defaultWorldTheme: import("./assets.schema").WorldTheme = {
  post: { lightBg: "#000000", darkBg: "#000000", fadedFloorTint: 0.1, fadedObstacleTint: 0.1 },
  ceiling: {
    hull: { fill: "#000", stroke: "#666" },
    nonHull: { fill: "#444", stroke: "#000" },
  },
  floor: {
    /**
     * The structural ground inside the hull, between rooms — see `Floor`'s `drawHullFloor`. The
     * deck laid on top of it is `deckConfig` in `service/texture`, not part of the theme, so that
     * it is one mutable object to tune against
     */
    hullFill: "#0b0d10",
    deck: "dark",
  },
  lights: {
    unlit: 1,
    unlitTint: "#000000",
    cone: 0.7,
  },
  obstacles: {
    brightness: 1,
    skirtBrightness: 1,
  },
  npcs: {
    ambient: 0,
    brightness: 0.25,
    fxStrength: 1,
    sameRoom: 0.2,
    outlineLight: 0.27,
    labelColor: "#bbb",
    labelOpacity: 0.35,
    labelHalo: "",
  },
  doors: {
    brightness: 1,
    opacity: 0.8,
    panel: "dark",
    dissolve: false,
  },
  walls: { color: "#000000", opacity: 0.5 },
};

export const wallHeight = 1.8;
/** A door is the wall's full height, just short of its top */
export const doorHeight = wallHeight - 0.001;
/** Metres a lintel hangs down over a door, in front of it */
export const lintelHeight = 0.1;
/** Npcs taller than `heightScale` (their skin's) stoop once their head is within `reach` metres of a door they pass through, so it clears the lintel. They stand once it is `clear` metres past the door's line, or `leave` from it if they turn away. Taller than `crouchAbove`, they crouch instead. `1.12` leaves out scp-106, whose own stoop clears it */
export const doorwayDuck = { heightScale: 1.12, reach: 0.7, clear: 0.35, leave: 0.9, crouchAbove: 1.3 };
/** A door's depth: just proud of the walls beside it (faces ±0.05, a hull's ±0.1), so their trim stays behind */
export const doorPanelDepth = { hull: 0.201, nonHull: 0.101 } as const;

export const floorFadeDelayMs = 260;

/** How long a map change fades to black, and back from it once the next map is up */
export const mapVeilMs = 400;
/** How long the FIRST map is held as a flat hull before the world rises out of it */
export const unfoldDelayMs = 500;
/** How long the risen world is left alone before the camera pans onto the player */
export const introPanDelayMs = 350;

export const MAX_GEOMORPH_INSTANCES = 9;

export const MAX_OBSTACLE_QUAD_INSTANCES = 1024;

/** One per obstacle edge. A five-geomorph map needs over 2000. */
export const MAX_OBSTACLE_SKIRT_INSTANCES = 4096;

/**
 * A decor quad is represented as a cuboid with single textured face.
 */
export const MAX_DECOR_QUAD_INSTANCES = 1024;

export const MAX_NPCS = 256;

/** Per-world cap on doors, sizing `Doors`' instanced mesh and `service/player-light`'s buffers */
export const MAX_DOORS = 512;

export const MAX_ROOMS_PER_GEOMORPH = 32;

/** Each takes a slot of its own and is shown whenever any adjacent room is. */
export const MAX_BROAD_WALLS_PER_GEOMORPH = 16;

export const MAX_DOOR_LABELS = 32;

/**
 * Room labels are drawn once per DISTINCT text ("stateroom", "bridge", …) and shared by every
 * room saying it, so this bounds the vocabulary of a map rather than its room count
 */
export const MAX_ROOM_LABELS = 32;
/** Cap on the billboards themselves — one per labelled decor point */
export const MAX_ROOM_LABEL_INSTANCES = 256;
export const roomLabel = {
  /** How big one stands in the world (metres) */
  width: 1.2,
  height: 0.3,
  /** How long they take to come in, once the first boot's reveal has settled */
  revealMs: 0,
  /** How far out of the zoom's travel it starts to show: nearer, the room speaks for itself */
  fadeFrom: 0.8,
  /** How much is left at the near stop */
  nearAlpha: 0,
  /** How much there is at the outer stop, not following: the most it ever has */
  farAlpha: 0.5,
  /** How much of that is left with the outer stop fully drawn in — a follow at a wall */
  drawnInAlpha: 0.2,
} as const;
/** The texture array behind them — see `RoomLabels` */
export const roomLabelTexOpts = {
  ctKey: "room-labels",
  width: 256,
  height: 64,
  numTextures: MAX_ROOM_LABELS,
  srgb: true,
  anisotropy: 4,
} as const;

/** In meters, or equivalently 2 grid squares */
export const decorGridSize = geomorphGridMeters * 2;

/** Metres tall a decor quad's cuboid is, without a `meta.h` */
export const decorCuboidHeight = 0.05;

/** Metres a tilted decor quad stands off its wall, else its back z-fights the wall's face */
export const decorTiltGap = 0.005;

/** A decor quad's side colour by its image, unless `meta.sides` is given. Else black */
export const decorSidesOfImg: Record<string, string> = {
  "speaker-bar": "#232428",
  "speaker-box": "#232428",
  "speaker-column": "#232428",
  "speaker-small": "#232428",
  switch: "#222",
};

export const decorKeyFallback = "icon--warn";
export const decorPointKeyFallback = "abstract-point";

/** 15 (meters) */
export const gmIdGridDim = 600 * sguToWorldScale;

export const colliderHeight = 0.025;

/** What the busy overlay says whilst shaders compile — a toggle's recompile, or the pick warm */
export const compilingShadersText = "compiling shaders";

export const html3DOpacityCssVar = "--html-3d-opacity";

/** How doors behave and look. Their dimensions are with the walls' — see `doorHeight` */
export const doorConfig = {
  /** How long an opened door waits before it tries to close */
  closeMs: 5000,
  /** How solid a door looks. Dithered rather than blended — see `Doors`' `alphaHash` */
  opacity: 0.8,
  /** Metres off the floor a door's switch is */
  switchHeight: 1.2,
  /** Metres from a door's centre to its doorway outside, past its door area */
  doorwayOut: 0.6,
  /** A door's switches, by its lock, and whether it is held */
  tint: { locked: "#f44", unlocked: "#4b4", held: "#6af", heldLocked: "#a4f" },
} as const;

/** Every outcome a shot may have, in the debug badge's order */
export const shotOutcomes: JshCli.ShotOutcome[] = [
  "hit",
  "wounded",
  "pacified",
  "decked",
  "koed",
  "ghost",
  "static",
  "armour",
  "kill",
];
