import { cn, useStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import { useContext, useEffect } from "react";
import * as THREE from "three/webgpu";
import { gunConfig } from "../const.env";
import { hitConfig } from "../const.npc";
import { type Aim, aimToRay, alongAim, npcOnRay } from "../service/aim-target";
import { hitFacing, type PartHit, type ShotDoors, type StruckKind } from "../service/gun-beam";
import { helper } from "../service/helper";
import { markClass, OverlayBounds, pin, showMark, toScreen } from "../service/overlay";
import type { Npc } from "./npc";
import { crossingOf, doorShut } from "./shot-doors";
import { WorldContext } from "./world-context";

/**
 * Who targets whom. A raised phaser targets whoever its ray meets, of those in the rooms its last cast passed
 * through: the player's Space fires. See `docs/combat.md`
 */
export default function NpcFocus() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      boxes: new OverlayBounds(() => w.r3f?.invalidate()),
      guns: new Map(),
      lasers: new Set(),
      el: null,
      casting: false,
      showing: false,
      cancel(by) {
        w.guns.aimAt(by, null);
        const entry = state.guns.get(by);
        if (entry === undefined) return;
        state.guns.delete(by);
        state.update();
      },
      endsInNothing(by) {
        const entry = state.guns.get(by);
        return entry !== undefined && entry.npcKey === null && entry.end?.what === "nothing";
      },
      fire(by) {
        const entry = state.guns.get(by);
        if (entry === undefined || w.guns.isDrawnIn(by)) return false; // none leaves `phaser_aim_avoid`
        if (w.guns.spend(by) === false) return false; // empty, or reloading
        // one with a laser dot, a held aim, or a gun that fires on, stays whilst raised: anyone else's is over
        const firesOn = gunConfig[w.guns.lookOf(by).kind].fire !== "single";
        if (state.showsDot(by) === false && w.guns.arms.get(by)?.aimAt?.held !== true && firesOn === false) {
          state.guns.delete(by);
          state.update();
        }
        const aim = (entry.aim = w.guns.aimOf(by)); // as it is now
        state.syncTarget(entry);
        const { met } = entry;
        const target = w.n?.[entry.npcKey ?? ""];
        // no one met: along the line, to whatever stops it. Where its dot is, if cast along this aim
        if (target === undefined || aim === null || met == null) {
          const { end } = entry;
          const current = end != null && aim !== null && entry.ending !== true && isCastStale(entry, aim) === false;
          return w.guns.fireAlong(by, current ? end : undefined);
        }
        // where its dot is, held on the part it meets, on past them as its dot's cast found, if along this aim
        const { end } = entry;
        const current = end != null && entry.ending !== true && isCastStale(entry, aim) === false;
        const along =
          current && end.doors !== undefined
            ? {
                past: { x: end.at.x, y: end.at.z },
                hit: end.what !== "nothing",
                doors: end.doors,
                rooms: { grKeys: end.rooms, from: end.roomsFrom ?? [0] },
              }
            : undefined;
        w.guns.arm(by, { at: target.key, part: met.part, local: met.local.clone(), along }); // left raised after
        return true;
      },
      isAiming(npcKey) {
        return w.guns.isRaised(npcKey) === true && w.guns.isDrawnIn(npcKey) === false;
      },
      onFrame() {
        const stale: GunEntry[] = [];
        for (const entry of state.guns.values()) {
          // this frame's aim, once: none unless aiming
          entry.aim = state.isAiming(entry.by) ? w.guns.aimOf(entry.by) : null;
          const moved = entry.aim === null ? null : doorsMoved(w, entry);
          if (moved !== null && moved !== "cast") endAtDoor(w, entry, moved); // shut on its line: no cast
          if (entry.aim !== null && (isCastStale(entry, entry.aim) || moved === "cast")) stale.push(entry);
          state.syncTarget(entry);
        }
        // one batch at a time, of every aim that has moved
        if (stale.length > 0 && state.casting !== true) state.syncEnds(stale);
        state.place();
      },
      place() {
        const camera = w.r3f?.camera;
        if (camera === undefined || state.el === null) return;
        let showing = false;
        for (const entry of state.guns.values()) showing ||= entry.aim != null;
        // hidden already, there is nothing to place
        if (showing === false && state.showing === false) return;
        state.showing = showing;
        if (state.boxes.sync(state.el, w.view.canvas) === false) return;
        const { canvas, box } = state.boxes;
        camera.updateMatrixWorld(); // as it is this frame, not the last
        const toScreenAt = (point: THREE.Vector3) => toScreen(point, camera, canvas, box);
        for (const entry of state.guns.values()) {
          const aiming = entry.aim != null;
          const on = aiming ? w.n?.[entry.npcKey ?? ""] : undefined;
          // the player's dot: on whom they target, where a shot would land, else where one at no one would
          if (on !== undefined && entry.endEl != null) state.placeOn(entry, toScreenAt, on, camera);
          else state.placeEnd(entry, toScreenAt, aiming && on === undefined);
        }
      },
      placeEnd(entry, toScreenAt, shown) {
        const { endEl } = entry;
        const at = shown ? landingOf(entry, tmpEnd) : null;
        showMark(endEl, at !== null);
        if (at === null || endEl == null) return;
        endEl.toggleAttribute("data-on", false);
        endEl.toggleAttribute("data-behind", false);
        pin(endEl, toScreenAt(at));
      },
      placeOn(entry, toScreenAt, on, camera) {
        const { endEl, met } = entry;
        showMark(endEl, met != null);
        if (met == null || endEl == null) return;
        endEl.toggleAttribute("data-on", true);
        const facing = hitFacing(on, met, tmpEye.setFromMatrixPosition(camera.matrixWorld));
        // unchanged near edge-on, else it flickers as they sway
        if (Math.abs(facing) > npcFocusConfig.edgeOn) endEl.toggleAttribute("data-behind", facing < 0);
        pin(endEl, toScreenAt(tmpEnd.copy(met.point)));
      },
      reachOf(by) {
        const entry = state.guns.get(by);
        const npc = w.n?.[by];
        if (entry === undefined || npc === undefined) return null;
        // the red dot: on whom it targets, else where a shot at no one would land
        const at = entry.npcKey !== null && entry.met != null ? entry.met.point : landingOf(entry, tmpEnd);
        if (at === null) return null;
        return Math.hypot(at.x - npc.position.x, at.z - npc.position.z);
      },
      recast() {
        for (const entry of state.guns.values()) entry.castAt = null;
        w.r3f?.invalidate();
      },
      removed(npcKeys) {
        let changed = false;
        for (const [by, entry] of state.guns) {
          if (npcKeys.includes(by)) changed = state.guns.delete(by);
          else if (npcKeys.includes(entry.npcKey ?? "")) entry.npcKey = null;
        }
        for (const npcKey of npcKeys) state.lasers.delete(npcKey);
        if (changed === true) state.update();
      },
      setLaser(npcKey, next = !state.lasers.has(npcKey)) {
        if (npcKey === w.player.key) return; // theirs is always on
        if (next === true) state.lasers.add(npcKey);
        else state.lasers.delete(npcKey);
        if (next === true && w.guns.isArmed(npcKey) === true) state.target(npcKey);
        else if (next === false) state.cancel(npcKey);
        state.update();
        w.r3f?.invalidate();
        w.events.next({ key: "npc-toggled", npcKey });
      },
      showsDot(npcKey) {
        return npcKey === w.player.key || state.lasers.has(npcKey);
      },
      syncEnds(entries) {
        state.casting = true;
        for (const entry of entries) {
          const { aim } = entry;
          entry.ending = true;
          if (aim != null)
            entry.castAt = { x: aim.from.x, z: aim.from.y, y: aim.y, bearing: aim.bearing, pitch: aim.pitch };
          entry.castSeen = w.door.seenChanges;
        }
        void w.guns
          .endsAlong(entries.map((entry) => entry.by))
          .then((ends) => {
            let changed = false;
            for (const [i, entry] of entries.entries()) {
              const [was, end] = [entry.end, ends[i]];
              const roomIds = end?.rooms.map((grKey) => helper.getGmRoomId(grKey)) ?? [];
              entry.end = end === null ? null : { ...end, roomIds, secs: w.realTime.now() };
              changed ||= endsDiffer(was, entry.end);
            }
            // a frame only for a change, so a still aim lets the World rest
            if (changed === true) w.r3f?.invalidate();
          })
          .finally(() => {
            state.casting = false;
            for (const entry of entries) entry.ending = false;
          });
      },
      syncTarget(entry) {
        const { aim, end } = entry;
        if (aim == null || end == null) return void (entry.npcKey = null);
        // those in the rooms its last cast passed through: no wall is between. Not one it passes through
        const near = w.npc.near.inRooms(end.roomIds ?? [], undefined, tmpNear);
        let kept = 0; // ghosts dropped in place, as this runs each frame
        for (const npc of near) if (w.npcGhost?.ghosts.has(npc.key) !== true) near[kept++] = npc;
        near.length = kept;
        entry.met ??= { part: "", local: new THREE.Vector3(), point: new THREE.Vector3(), dist: 0 };
        // from where its line starts: a barrel already in someone still targets them
        const ray = aimToRay(aim, tmpRay);
        ray.origin.addScaledVector(ray.direction, -(aim.back ?? 0));
        const met = npcOnRay(ray, near, entry.by, hitBones, entry.met);
        const { point } = entry.met;
        // short of what stopped the cast, or against it
        const short = Math.hypot(point.x - aim.from.x, point.z - aim.from.y) <= end.dist + npcFocusConfig.againstM;
        entry.npcKey = met !== null && short ? met.key : null;
      },
      target(by) {
        if (w.n?.[by] === undefined || state.guns.has(by) === true) return;
        if (w.guns.isArmed(by) === false) w.guns.arm(by);
        if (w.guns.isArmed(by) === false) return; // e.g. none carried, or in pain
        const entry: GunEntry = {
          by,
          npcKey: null,
          aim: null,
          end: null,
          ending: false,
          castAt: null,
          met: null,
          endEl: null,
        };
        state.guns.set(by, entry);
        state.update();
        w.r3f?.invalidate();
      },
    }),
  );

  w.npcFocus = state;

  useEffect(() => {
    const sub = w.events.subscribe({
      next(e) {
        if (e.key === "guns" && e.armed === true) {
          // the player's, and those with a laser, target whilst raised
          for (const npcKey of e.npcKeys) if (state.showsDot(npcKey) === true) state.target(npcKey);
        } else if (e.key === "guns" && e.armed === false) {
          for (const npcKey of e.npcKeys) state.cancel(npcKey); // lowered, none targets
        } else if (e.key === "removed-npcs") state.removed(e.npcKeys);
      },
    });
    if (w.guns?.isArmed(w.player.key) === true) state.target(w.player.key); // raised already, e.g. over hmr
    return () => {
      sub.unsubscribe();
      state.boxes.dispose();
    };
  }, []);

  const guns = [...state.guns.values()];
  const live = guns.length > 0;

  useEffect(() => {
    if (live === false) return;
    // over them in the World's own frame, after the camera has moved, so they keep up with it
    return w.e.addFrameCallback(() => state.onFrame());
  }, [live]);

  return (
    <div
      ref={(el) => void (state.el = el)}
      className="unzoom group/focus pointer-events-none absolute inset-0 z-20 select-none overflow-hidden"
      // its pulse holds whilst the World is paused
      data-paused={w.disabled ? "" : undefined}
      // the World keeps the focus, and with it the keys
      onMouseDown={(e) => e.preventDefault()}
    >
      {guns.map(
        (entry) =>
          state.showsDot(entry.by) === true && (
            // pulsing on whom it targets (`laser-pulse`), faded if seen from behind
            <span
              key={entry.by}
              ref={(el) => void (entry.endEl = el)}
              data-off=""
              className={cn(markClass, "group flex size-2.5 items-center justify-center")}
            >
              <span
                className={cn(
                  "rounded-full transition-opacity group-data-paused/focus:[animation-play-state:paused] group-data-behind:opacity-40",
                  // on a light floor, dark red with a white rim, so it shows on the floor and on whom it meets
                  w.themeKey === "light-theme"
                    ? "size-1.5 bg-red-800 shadow-[0_0_0_1px_rgb(255_255_255/0.9),0_0_4px_2px_rgb(153_27_27/0.6)] group-data-on:animate-[laser-pulse-soft_1100ms_ease-in-out_infinite]"
                    : "size-1 bg-red-400 shadow-[0_0_0_1px_rgb(0_0_0/0.7),0_0_3px_1px_rgb(248_113_113)] group-data-on:animate-[laser-pulse_700ms_ease-in-out_infinite]",
                )}
              />
            </span>
          ),
      )}
    </div>
  );
}

/** Its last cast was from elsewhere, or along another aim, or a door has changed since */
function isCastStale(entry: GunEntry, aim: Aim) {
  const at = entry.castAt;
  if (at == null) return true; // undefined in an entry from before hmr
  const { castMovedM: m, castTurnedRad: rad } = npcFocusConfig;
  return (
    Math.hypot(aim.from.x - at.x, aim.from.y - at.z) > m ||
    Math.abs(aim.y - at.y) > m ||
    Math.abs(deltaAngle(aim.bearing, at.bearing)) > rad ||
    Math.abs(aim.pitch - at.pitch) > rad
  );
}

/**
 * As doors on its last cast's line move, tested where its line crosses each: `"cast"` once the door it ends at is open
 * there, to see beyond. Else the first it passed through now shut there, and where. Else `null`
 */
function doorsMoved(w: import("./World").State, entry: GunEntry) {
  const { aim } = entry;
  const doors = entry.end?.doors;
  if (doors === undefined || aim === null || (doors.stop === null && doors.passed.length === 0)) return null;
  if (w.door.animTargets.size === 0 && entry.castSeen === w.door.seenChanges) return null; // none has moved
  const ray = aimToRay(aim, tmpDoorRay);
  if (doors.stop !== null) {
    const cross = crossingOf(w, doors.stop, ray);
    if (cross !== null && doorShut(w, doors.stop, cross.at) === false) return "cast";
  }
  for (const gdKey of doors.passed) {
    const cross = crossingOf(w, gdKey, ray);
    if (cross !== null && doorShut(w, gdKey, cross.at)) return { gdKey, at: cross.at };
  }
  if (w.door.animTargets.size === 0) entry.castSeen = w.door.seenChanges; // settled, so untested till another
  return null;
}

/** Its dot ends at door `gdKey`, shut across its line `at`: nothing beyond is cast for, nor targeted */
function endAtDoor(
  w: import("./World").State,
  entry: GunEntry,
  { gdKey, at }: { gdKey: Geomorph.GmDoorKey; at: THREE.Vector3 },
) {
  const { aim, end } = entry;
  if (aim === null || end === null || end.doors === undefined) return;
  const passed = end.doors.passed.slice(0, end.doors.passed.indexOf(gdKey));
  const door = w.door.byKey[gdKey];
  /** Its rooms up to the door's nearer side */
  const sides =
    door === undefined
      ? []
      : door.connector.roomIds.map((roomId) => (roomId === null ? null : helper.getGmRoomKey(door.gmId, roomId)));
  const upTo = end.rooms.findIndex((grKey) => sides.includes(grKey)) + 1;
  Object.assign(end, {
    at,
    what: "door",
    decorKey: null,
    reflect: null,
    dist: Math.hypot(at.x - aim.from.x, at.z - aim.from.y),
    doors: { passed, stop: gdKey },
    ...(upTo > 0 && {
      rooms: end.rooms.slice(0, upTo),
      roomIds: end.roomIds.slice(0, upTo),
      roomsFrom: end.roomsFrom?.slice(0, upTo),
    }),
  });
  entry.castSeen = w.door.seenChanges;
  w.r3f?.invalidate();
}

/**
 * Where a shot at no one lands, along the live aim at its last cast's length, else it lags a turn.
 * `null` unless aiming, or if nothing stops it, e.g. out of a hull window
 */
function landingOf({ aim, end }: GunEntry, out: THREE.Vector3) {
  return aim == null || end == null || end.what === "nothing" ? null : alongAim(aim, end.dist, out);
}

/** Two casts' ends differ, enough to draw again */
function endsDiffer(a: GunEntry["end"], b: GunEntry["end"]) {
  if (a == null || b == null) return a !== b;
  return a.what !== b.what || a.at.distanceTo(b.at) > 0.01 || a.rooms.join() !== b.rooms.join();
}

const tmpEnd = new THREE.Vector3();
const tmpEye = new THREE.Vector3();
const tmpRay = new THREE.Ray();
const tmpDoorRay = new THREE.Ray();
const tmpNear: Npc[] = [];
/** The bones a shot may meet: those of a hit region */
const hitBones = Object.keys(hitConfig.region);

const npcFocusConfig = {
  /** Metres past what stopped its cast an npc is still crossed: one stood against a wall */
  againstM: 0.3,
  /** Metres the muzzle moves, and radians the aim turns or tilts, before casting again: any move, but a still aim casts no more */
  castMovedM: 0.001,
  castTurnedRad: 0.0001,
  /** How near edge-on (`hitFacing`) the dot stays as it was, faded or not */
  edgeOn: 0.05,
} as const;

/** A phaser targeting whoever its ray meets: the player's whilst raised, anyone else's until fired or cancelled */
export type GunEntry = {
  by: string;
  /** Whom its ray meets, as of the last frame */
  npcKey: null | string;
  /** Where its ray meets them, as of the last frame */
  met: null | PartHit;
  /** Its aim this frame, worked out once: `null` unless aiming */
  aim: null | Aim;
  /** Where a shot at no one would land, along its aim, and the rooms it passes through, as of real `secs` */
  /** Cast for whilst `ending` */
  end: null | {
    at: THREE.Vector3;
    what: StruckKind;
    decorKey: null | string;
    dist: number;
    rooms: Geomorph.GmRoomKey[];
    roomIds: Geomorph.GmRoomId[];
    /** Metres on the ground to where each of `rooms` begins */
    roomsFrom?: number[];
    secs: number;
    /** The reflecting shield it ends on, to bounce off */
    reflect: null | { a: Geom.VectJson; b: Geom.VectJson };
    /** The doors it passed and ends at */
    doors?: ShotDoors;
  };
  ending: boolean;
  /** The aim its last cast was along: `null` to cast again */
  castAt: null | { x: number; z: number; y: number; bearing: number; pitch: number };
  /** `w.door.seenChanges` as it was last cast */
  castSeen?: number;
  /** The laser dot where a shot would land: pulsing on an npc. Only the player's, or one with a laser */
  endEl: null | HTMLSpanElement;
};

export type State = {
  /** The canvas and this overlay, as last measured on a resize */
  boxes: OverlayBounds;
  /** By shooter */
  guns: Map<string, GunEntry>;
  /** Npcs whose phaser shows a laser dot, as the player's does */
  lasers: Set<string>;
  el: null | HTMLDivElement;
  /** A batch of casts is out: one at a time */
  casting: boolean;
  /** Something was shown last frame: else, nothing to show, `place` does nothing */
  showing: boolean;
  /** Drops `by`'s phaser target without firing, the phaser left raised */
  cancel(by: string): void;
  /** Fires at whom `by`'s phaser targets, where its ray meets them, else along its line: `false` if it cannot */
  fire(by: string): boolean;
  /** Their phaser is all the way up and not drawn in, e.g. by a wall: its marks show only then */
  isAiming(npcKey: string): boolean;
  /** Each frame: each raised phaser's cast, whom its line crosses, then the marks */
  onFrame(): void;
  /** Pins each dot over its target, and the player's laser dot */
  place(): void;
  /** Pins `entry`'s dot where a shot at no one would land, whilst `shown`: no one is crossed */
  placeEnd(entry: GunEntry, toScreenAt: (point: THREE.Vector3) => Geom.VectJson, shown: boolean): void;
  /** Pins `entry`'s dot where its ray meets `on`, whom it targets: faded if `camera` sees it from behind */
  placeOn(entry: GunEntry, toScreenAt: (point: THREE.Vector3) => Geom.VectJson, on: Npc, camera: THREE.Camera): void;
  /** Metres along the ground from `by` to their red dot: on whom they target, else where a shot would land. `null` unless aiming */
  reachOf(by: string): null | number;
  /** `by`'s shot would hit nothing, e.g. out through a hull window: no red dot, and no range */
  endsInNothing(by: string): boolean;
  /** Casts again along every aim, e.g. a door or shield changed */
  recast(): void;
  /** Forgets entries by or on `npcKeys` */
  removed(npcKeys: string[]): void;
  /** Gives `npcKey` a laser, or takes it: their phaser shows a laser dot and targets whilst raised */
  setLaser(npcKey: string, next?: boolean): void;
  /** Their phaser shows a laser dot: the player's, or one with a laser */
  showsDot(npcKey: string): boolean;
  /** Casts along each entry's aim, in one request, for where a shot at no one would land: their `end` */
  syncEnds(entries: GunEntry[]): void;
  /** Whom `entry`'s ray meets now: the nearest in the rooms its last cast passed through, short of where it stopped */
  syncTarget(entry: GunEntry): void;
  /** `by` targets whoever their phaser's ray meets, raising it if need be. The player's, whenever theirs is raised */
  target(by: string): void;
};
