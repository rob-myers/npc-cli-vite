import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import type { LocalStore } from "@npc-cli/util/local-store";
import { createLocalStore, listLocalStorageKeys, removeLocalStorageKeys } from "@npc-cli/util/local-store";
import type { CameraModeType } from "../components/CameraControls";
import type { FadeRoomsMode } from "../components/fade-rooms";
import {
  type AmmoKind,
  ammoAliases,
  ammoKinds,
  defaultBrightness,
  defaultPlayerKey,
  type ItemKind,
  inventoryConfig,
} from "../const.env";
import type { ExtraFxKey } from "./extra-fx";
import type { GunKind } from "./gun-model";
import { canSave } from "./tab-save-lock";

/**
 * Everything a World persists lives under two keys, both scoped by `worldKey`
 * (`world-0`, `world-1`, …) so instances don't overwrite each other:
 *
 * - `world:<worldKey>` — settings
 * - `world:<worldKey>:map:<mapKey>` — what we left behind on some map
 *
 * `worldKey` is used rather than the pane's `w.id`, which is a `ui-<uuid>` remade
 * whenever the layout is rebuilt.
 */
const worldPrefix = "world:";

const worldKeyOf = (worldKey: string) => `${worldPrefix}${worldKey}`;
const worldMapKeyOf = (worldKey: string, mapKey: string) => `${worldPrefix}${worldKey}:map:${mapKey}`;

/** A camera reading, as restored on load — see `WorldView` `initial` */
export type PersistedCamera = {
  azimuthal: number;
  polar: number;
  position: { x: number; y: number; z: number };
  /** The live zoom stops it was in, which a follow draws out past the persisted ones */
  stops?: [max: number, min: number];
  /** The follow's offset towards the frontier, so a follow before the World has risen heads where it was */
  offset?: { x: number; z: number };
};

/** `null` means "no preference yet", where the default depends on the device */
export type WorldSettings = {
  cameraMode: null | CameraModeType;
  cameraInitial: null | PersistedCamera;
  /** Whether the camera follows the player — an option of either `cameraMode` */
  follow: boolean;
  postProcessing: boolean;
  /** Whether the channels are parted over the finished frame — see `service/rgb-shift` */
  rgbShift: boolean;
  /** Whether an extra fx ends the post pass, see `service/extra-fx` */
  extraFxEnabled: boolean;
  extraFxKey: ExtraFxKey;
  /** Whether the post pass fades the world beyond the player — see `service/post-processing` */
  /** How much of the world is shown by ROOM — see `service/fade-rooms` */
  fadeRoomsMode: FadeRoomsMode;
  /** debug: whether the rooms in view are ringed over the finished frame — see `service/room-outline` */
  fadeRoomOutlines: boolean;
  /** Whether the post pass borders the npcs — see `service/npc-outline` */
  npcOutline: boolean;
  /** Whether being lit shows at all: the npc themself, and the room they stand in */
  litNpcsEnabled: boolean;
  /** Toggle doors via picking e.g. switches */
  pickOpenDoors: boolean;
  /** Whether doors are drawn during object-picking at all — see `Debug`'s `pickDoors` */
  pickDoors: boolean;
  /** Whether we are decorating — see `Debug`'s `decorShown` */
  decorShown: boolean;
  /** Whether raycasts are drawn a moment — see `Debug`'s `raysShown` */
  raysShown: boolean;
  /** Whether a right click or long press opens a menu on an npc, decor or door — see `Debug`'s `contextMenu` */
  contextMenu: boolean;
  /** Whether those menus are docked as tabs under the hud-toasts, else float beside their target — see `PickMenu` */
  contextMenuDocked: boolean;
  /** Pixels the docked menus were dragged from the middle of the World, rightwards */
  contextMenuX: number;
  /** Pixels from the top of the World the docked menus were dragged to */
  contextMenuY: number;
  /** Their size, as resized: `null` is their own. They are no taller than their rows */
  contextMenuSize: { width: null | number; height: null | number };
  /** Whether the map's spots are drawn — see `Debug`'s `spotsShown` */
  spotsShown: boolean;
  /** Whether the paths navcat planned are drawn — see `Navpaths` */
  navpathsShown: boolean;
  /** Whether lying bodies' hulls are drawn — see `Falls` */
  fallsShown: boolean;
  /** Whether the floor's debug grid is drawn — see `Debug`'s `gridShown` */
  gridShown: boolean;
  /** DEV: lazy clips never load, as before `current-lazy.glb` does — see `NPCs`' `suppressLazyClips` */
  suppressLazyClips: boolean;
  /** Whether the frame-rate panel shows — see `WorldView`'s `statsShown` */
  statsShown: boolean;
  /** Which debug controls the player's bar shows: `phaser`, or a mounted item's key — see `Debug`'s `hudDebugShown` */
  hudDebugShown: string[];
  /** The player's bar along the bottom, or a column on the World's left or right — see `Debug`'s `hudLayout` */
  hudLayout: HudLayout;
  /** How every phaser shot at someone ends, from the hud's debug badge — see `Debug`'s `forceShot` */
  forceShot: JshCli.ShotOutcome;
  /** Whether `w.guns.decide`, e.g. jsh `trauma`, decides shots in place of the debug badge — see `Debug`'s `shotAuto` */
  shotAuto: boolean;
  /** Game time per real second, `0` to `2` — see `GameTime.setScale` */
  timeScale: number;
  /** Whether the menu shows its time scale slider, else only its number */
  timeSliderOpen: boolean;
  /** Whether the menu's DEV warnings are shown, else only their count */
  warningsOpen: boolean;
  /** Whether rooms' names show, from the player's bar's menu — see `RoomLabels` */
  roomLabelsShown: boolean;
  /** What the player's bubble set of their breathing, over its defaults */
  breathTune: Partial<import("../const.npc").BreathTune>;
  gmGraphsFilter: "gm" | "room";
  menuY: number;
  menuWidth: number;
  menuHeight: number;
  speechY: number;
  /** How far the player's bar was dragged up from its place, as a `y` offset: never positive */
  hudY: number;
  /** Where the player's column was dragged, as a `y` offset from the top: `null` if never */
  hudColumnY: null | number;
  speechWidth: null | number;
  speechHeight: null | number;
  /** By npcKey, so it goes with them from map to map — see `w.e.carried` */
  carried: Record<string, Carried>;
  /** The look distance a tap set, kept over a reload so the view frames as it did — see `w.player.look` */
  lookBase: null | number;
  /**
   * The server world we were a client of — drives auto-reconnect on load. `remote` scopes the
   * search: a same-page parent never resolves to another tab's world of the same key, nor
   * vice versa (worldKeys are only unique within a page)
   */
  netParent: null | { worldKey: string; remote: boolean };
};

export type HudLayout = "bar" | "left" | "right";

/** Where the docked menus are until dragged: under both lines of hud-toasts */
export const dockTopPx = 72;
/** The docked menus' size until resized */
export const dockSize = { width: null, height: null };

const defaultWorldSettings: WorldSettings = {
  cameraMode: "embodied",
  cameraInitial: null,
  follow: isTouchDevice() === false,
  postProcessing: true,
  rgbShift: true,
  extraFxEnabled: false,
  extraFxKey: "dot-screen",
  fadeRoomsMode: "sight",
  fadeRoomOutlines: false,
  npcOutline: isTouchDevice() === false,
  litNpcsEnabled: true,
  pickOpenDoors: true,
  pickDoors: false,
  decorShown: false,
  raysShown: false,
  contextMenu: true,
  contextMenuDocked: false,
  contextMenuX: 0,
  contextMenuY: dockTopPx,
  contextMenuSize: dockSize,
  spotsShown: false,
  navpathsShown: false,
  fallsShown: false,
  gridShown: false,
  suppressLazyClips: false,
  statsShown: import.meta.env.DEV,
  hudDebugShown: [],
  hudLayout: isTouchDevice() ? "right" : "bar",
  forceShot: "hit",
  shotAuto: false,
  timeScale: 1,
  timeSliderOpen: false,
  warningsOpen: false,
  roomLabelsShown: false,
  breathTune: {},
  gmGraphsFilter: "room",
  menuY: 80,
  menuWidth: 288,
  menuHeight: 288,
  speechY: 40,
  hudY: 0,
  hudColumnY: null,
  speechWidth: null,
  speechHeight: null,
  // the player sets out with psi and a phaser
  carried: { [defaultPlayerKey]: { items: [createItemDef("phaser", "phaser-0")], psi: true } },
  lookBase: 1.5, // a first visit frames near the player
  netParent: null,
};

/** What an npc has: the defs of the decor they took, and psi if granted */
/** What they carry: items, `psi`, and spare `ammo` by kind */
export type Carried = {
  items: Geomorph.DecorDef[];
  psi?: true;
  ammo?: Partial<Record<AmmoKind, number>>;
  /** The key of the gun in hand, else their first */
  hand?: string;
};

/** What a World's npcs carry, as saved: spare ammo saved under a gun's name, e.g. `rifle`, is moved to its kind */
export function readCarried(worldKey: string) {
  const carried = structuredClone(getWorldStore(worldKey).read().carried); // the default is shared
  for (const had of Object.values(carried)) {
    if (had.ammo === undefined) continue;
    const ammo: Carried["ammo"] = {};
    for (const [name, count] of Object.entries(had.ammo)) {
      const kind = ammoKinds.includes(name as AmmoKind) ? (name as AmmoKind) : ammoAliases[name as GunKind];
      if (kind !== undefined) ammo[kind] = (ammo[kind] ?? 0) + (count ?? 0);
    }
    had.ammo = ammo;
  }
  return carried;
}

/** An item as carried: a quad stood its height off the floor, or a point flat on it */
export function createItemDef(name: ItemKind, key: string, extra?: Meta): Geomorph.DecorDef {
  const h = inventoryConfig.height[name];
  const ammo = name === "ammo" ? (ammoAliases[extra?.ammo as GunKind] ?? extra?.ammo ?? "9mm") : undefined;
  const meta = { item: name, h, shown: true, ...extra, ...(ammo !== undefined && { ammo }) };
  /** Ammo is drawn by its kind, e.g. `ammo-shell`, `ammo-45` */
  const img = ammo !== undefined ? `ammo-${String(ammo).replace(/\W/g, "")}` : name;
  return h === undefined
    ? { type: "point", key, img, x: 0, y: 0, scale: inventoryConfig.pointScale, meta }
    : { type: "quad", key, img, transform: [1, 0, 0, 1, 0, 0], meta };
}

/** What we left behind on some map, restored on returning to it */
export type WorldMapState = {
  npcs: null | PersistedNpcs;
  /**
   * The `gdKey`s of the locked doors. It is exhaustive, so an absent door is unlocked
   * — even one whose `meta.locked` says otherwise. `null` means never saved.
   */
  doorLocks: null | string[];
  /** The `gdKey`s of the held doors. `null` means never saved */
  doorHolds: null | string[];
  /** The `gdKey`s of the held doors held open. `null` means never saved */
  doorsHeldOpen: null | string[];
  /** By `gdKey`, each door's `auto` and `proximity` where they differ from the map's. `null` means never saved */
  doorFlags: null | Record<string, DoorFlags>;
  /** Runtime decor defs, replayed via `w.decor.create` on restore. `null` means never saved */
  decor: null | Geomorph.DecorDef[];
  /** Keys of the layout items already made runtime decor, so one taken is not made again — see `w.e.seedItems` */
  seeded: null | string[];
  /** The menus left docked, with the tab shown and whether folded: see `PickMenu` */
  menus: null | {
    targets: import("../components/PickMenu").PickMenuTarget[];
    active: null | string;
    folded: boolean;
  };
};

/** A map's state with what its npcs carry: a lockstep's stage, or a named save */
export type MapStage = WorldMapState & { carried: null | Record<string, Carried> };

const defaultWorldMapState: WorldMapState = {
  npcs: null,
  doorLocks: null,
  doorHolds: null,
  doorsHeldOpen: null,
  doorFlags: null,
  decor: null,
  seeded: null,
  menus: null,
};

/** A door's own `auto` and `proximity`, set apart from its map's */
export type DoorFlags = { auto?: boolean; proximity?: boolean };

/** The npcs of some map, as left by the previous session */
export type PersistedNpcs = {
  /** Which of `npcs` was the player; `null` if there wasn't one */
  playerKey: null | string;
  npcs: PersistedNpc[];
};

export type PersistedNpc = {
  key: string;
  at: { x: number; y: number };
  /** Radians, CW from north viewed from above */
  angle: number;
  skinKey: string;
  /** Set when the npc was doing something e.g. sitting */
  decorKey?: string;
  /** Set whilst they were lit up — absent in an older save, which restores nobody lit */
  lit?: boolean;
  /** The doors of this map they hold keys to */
  access?: string[];
  /** Set whilst they were dead: the clip they lie in, e.g. `die_back`, and `at` is where their body lies */
  dead?: string;
  /** The gun in hand, if they carry one: put away (`w.guns.stow`), lowered (`disarm`) or raised (`arm`) */
  drawn?: { kind: string; state: GunState };
  /** An older save's `drawn.state`, from when the phaser was the only gun */
  phaser?: GunState;
  /** Set whilst they crouched, or crawled */
  crouch?: "half" | "full" | "crawl";
  /** Set whilst they leaned on a wall: how far back their body was, in metres — see `snapWallRest` */
  wallRest?: number;
  /** Their skin remap, if any, e.g. `head:medic-1` — see `npc.remapSkin` */
  skinRemap?: string;
  /** Whose skin's clips they play, if not their own, e.g. `scp-035` — see `npc.setClipsOf` */
  clips?: string;
  /** Their effect, if any, and how much of it shows, e.g. a decaying host — see `npc.setFx` */
  fx?: { kind: string; amount: number };
  /** Set whilst they were wounded: the bone, where on it, and its way in their frame — see `anim.setWounded` */
  wounded?: { part: string; local: [number, number, number]; dir: [number, number, number] };
};

export type GunState = "stowed" | "disarmed" | "armed";

/** The state of a saved npc's gun in hand, an older save's included */
export const drawnStateOf = (saved: PersistedNpc) => saved.drawn?.state ?? saved.phaser;

/** How the camera frames the floor: its vertical fov, and the metres of floor seen at each zoom stop */
export type CameraView = { fov: number; nearView: number; farView: number };

/** Shared by every World on the site, under one key: the menu's light slider, and the camera's framing */
export type SiteSettings = {
  brightness: number;
  /** The npcs' own, by theme key, where the menu's slider has overridden the theme's — see `NPCs`' `dimNode` */
  npcBrightnessByTheme: Record<string, number>;
  /** Which of the two the menu's one slider last adjusted */
  lightKey: "world" | "npc";
  /** `null` for the defaults, which depend on the device — see `getDefaultCameraView` in `service/camera-view` */
  camera: null | CameraView;
  /** How same-page joins connect: a `MessageChannel` skips WebRTC — see `docs/web-rtc-worlds.md` */
  netTransport: import("./net-signaling").NetTransport;
};

const defaultSiteSettings: SiteSettings = {
  brightness: defaultBrightness,
  npcBrightnessByTheme: {},
  lightKey: "world",
  camera: null,
  netTransport: "WebRTC",
};

let siteStore: undefined | LocalStore<SiteSettings>;

export function getSiteStore() {
  return (siteStore ??= createLocalStore("site", defaultSiteSettings));
}

const worldStores = {} as Record<string, LocalStore<WorldSettings>>;
const worldMapStores = {} as Record<string, LocalStore<WorldMapState>>;

export function getWorldStore(worldKey: string) {
  return (worldStores[worldKey] ??= createLocalStore(worldKeyOf(worldKey), defaultWorldSettings, savesOf(worldKey)));
}

export function getWorldMapStore(worldKey: string, mapKey: string) {
  const key = worldMapKeyOf(worldKey, mapKey);
  return (worldMapStores[key] ??= createLocalStore(key, defaultWorldMapState, savesOf(worldKey)));
}

/** A World's stores write only whilst this tab saves it, see `service/tab-save-lock` */
const savesOf = (worldKey: string) => ({ canWrite: () => canSave(worldKey) });

/** Flush both stores' pending writes, e.g. on `beforeunload` */
export function flushWorldStores(worldKey: string, mapKey: string) {
  getWorldStore(worldKey).flush();
  getWorldMapStore(worldKey, mapKey).flush();
}

/**
 * Other worlds with something saved for `mapKey`, so we can restore from one of them
 * — see `w.e.restoreFromWorld`. Not a map's named saves
 */
export function listWorldKeysWithMap(mapKey: string, exceptWorldKey: string): string[] {
  return worldKeysWithMap(mapKey)
    .filter((worldKey) => worldKey !== exceptWorldKey && worldKey !== "" && !worldKey.includes(saveSep))
    .sort();
}

/** Every world key with something saved for `mapKey`, named saves' included, e.g. `world-0~foo` */
function worldKeysWithMap(mapKey: string) {
  const suffix = `:map:${mapKey}`;
  return listLocalStorageKeys(worldPrefix).flatMap((key) =>
    key.endsWith(suffix) ? key.slice(worldPrefix.length, -suffix.length) : [],
  );
}

/** Hands over each named save localStorage kept, from before `service/level-store`, forgetting each once `keep` has it */
export async function takeLegacyMapSaves(keep: (mapKey: string, name: string, stage: MapStage) => Promise<unknown>) {
  for (const key of listLocalStorageKeys(worldPrefix)) {
    const [, name, mapKey] = key.slice(worldPrefix.length).match(/^[^:~]*~(.+?):map:(.+)$/) ?? [];
    if (name === undefined) continue;
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      if (saved === null) continue;
      const { v: _v, staged: _staged, ...stage } = saved;
      await keep(mapKey, name, { ...defaultWorldMapState, carried: null, ...stage });
      localStorage.removeItem(key);
    } catch (e) {
      console.warn(`level: could not migrate ${key}`, e);
    }
  }
}

/** Forgets what world `worldKey` left on map `mapKey` */
export function removeWorldMapStore(worldKey: string, mapKey: string) {
  getWorldMapStore(worldKey, mapKey).remove();
}

/** Between a world key and a save's name, in localStorage's old named saves: see `takeLegacyMapSaves` */
const saveSep = "~";

/** Moves every world's saved state for map `from` to `to`, e.g. on renaming the map */
export function renameWorldMapStores(from: string, to: string) {
  // else one never yet written is missed
  for (const store of Object.values(worldMapStores)) store.flush();
  for (const worldKey of worldKeysWithMap(from).filter((key) => key !== "")) {
    const [fromKey, toKey] = [worldMapKeyOf(worldKey, from), worldMapKeyOf(worldKey, to)];
    try {
      const raw = localStorage.getItem(fromKey);
      if (raw !== null) localStorage.setItem(toKey, raw);
      localStorage.removeItem(fromKey);
    } catch {
      // e.g. storage disabled
    }
    delete worldMapStores[fromKey];
    delete worldMapStores[toKey];
  }
}

/**
 * The `world-*` keys this module replaced — a key per setting, and per-map data
 * shared by every instance. Swept once per page load, rather than migrated.
 */
export function removeLegacyWorldKeys() {
  removeLocalStorageKeys((key) => key.startsWith("world-"));
}

removeLegacyWorldKeys();
