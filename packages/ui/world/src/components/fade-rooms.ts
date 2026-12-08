import { Discard, Fn, float, mix, select, uniform, uniformArray, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { helper } from "../service/helper";
import { arrivedAt, type Morph, morphAt, morphNode, retarget, settled } from "../service/morph";
import { alwaysShownSlot, broadWallSlotOf, slotOf, totalSlots } from "../service/room-slots";
import type { State as WorldType } from "./World";

/**
 * During fade mode this computes faded in/out rooms.
 *
 * Per-room fade rather then per-fragment. Each instance of an instancedMesh in the world carries the slot of
 * the room it stands in as a static attribute — so a material reads an small array entry and is done.
 */
export function createFadeRooms(initialMode: FadeRoomsMode = "ship"): FadeRooms {
  /**
   * The clock every fade here is drawn against. Ours, not tsl's, which advances by the wall time
   * between RENDERS — so a fade begun after an idle spell would be handed all of it on its first
   * frame and arrive already over
   */
  const clockValue = uniform(nowSecs());
  const clockNode = float(clockValue);

  // `1` in `"sight"` mode and `0` in the others. A morph rather than a plain uniform, so that
  // switching between the two is a fade of its own rather than a snap
  const sightMorph = arrivedAt(initialMode === "sight" ? 1 : 0, nowSecs());
  const sightValue = uniform(new THREE.Vector3(sightMorph.from, sightMorph.to, sightMorph.at));
  const sightAmount = morphNode(sightValue, MODE_FADE_SECS, clockNode);
  /** `1 - sightAmount`, set by `tick`. A uniform, so cheap per fragment */
  const keepInDark = uniform(1 - sightMorph.from);

  const morphs = Array.from({ length: totalSlots }, () => arrivedAt(1, nowSecs()));
  const morphValues = Array.from({ length: totalSlots }, () => new THREE.Vector3(1, 1, 0));
  const morphArray = uniformArray<"vec3">(morphValues, "vec3");
  /** When each slot is dark from, by `nowSecs`: worked out once, as `sync` starts its fade */
  const hiddenFrom = new Float64Array(totalSlots).fill(Number.POSITIVE_INFINITY);

  const rooms: Geomorph.GmRoomId[] = [];
  /** Whilst set, frames are asked for — see `keepFramesComing` */
  let framesUntilMs = 0;
  let framesRaf = 0;

  const shade = uniform(new THREE.Color("#000"));

  function fadeAt(slot: THREE.Node<"float">) {
    const packed = morphArray.element(slot.toInt());
    // heading up is a fade IN, which is the quicker — see `fadeSecsOf`
    const secs = select(packed.y.greaterThan(packed.x), float(ROOM_FADE_IN_SECS), float(ROOM_FADE_OUT_SECS));
    return morphNode(packed, secs, clockNode);
  }

  return {
    uid: crypto.randomUUID(),
    mode: initialMode,
    snapNext: true,
    rooms,
    getVisiblity: fadeAt,
    shade,
    sightNode: sightAmount,
    keepInDark,

    isArriving(slot) {
      // heading for shown and not there yet — the room part way in that an npc walks into
      const morph = morphs[slot];
      return morph !== undefined && morph.to === 1 && this.hasArrived(slot) === false;
    },

    hasArrived(slot) {
      const morph = morphs[slot];
      return morph !== undefined && morph.to === 1 && settled(morph, fadeSecsOf(morph), nowSecs()) === true;
    },

    visibilityOf(slot) {
      const morph = morphs[slot];
      return morph === undefined ? 1 : morphAt(morph, fadeSecsOf(morph), nowSecs());
    },

    hiddenFrom(slot) {
      return hiddenFrom[slot] ?? Number.POSITIVE_INFINITY;
    },

    now: nowSecs,

    fadeAtPair(slots) {
      return fadeAt(slots.x).max(fadeAt(slots.y));
    },

    applyFadeRgba(color, fade) {
      return vec4(mix(shade, color.rgb, fade), color.a);
    },

    fadeRgb(rgb, fade) {
      return mix(shade, rgb, fade) as THREE.Node<"vec3">;
    },

    applyFadeAlpha(color, fade) {
      return vec4(color.rgb, color.a.mul(fade));
    },

    dropPickWhenHidden(node: never, fade: THREE.Node<"float">, objectPick: THREE.Node<"float">) {
      return Fn(() => {
        // `sight` only: `sense` blacks a hidden room out but leaves it there to be picked
        Discard(objectPick.notEqual(0).and(fade.lessThan(0.5)).and(sightAmount.greaterThan(0.5)));
        return node;
      })();
    },

    sync(w) {
      const inView = roomsInView(w);

      rooms.length = 0;
      if (inView !== null) {
        rooms.push(...inView);
        if (w.view.litNpcsEnabled.value === 1) {
          for (const lit of w.e.litRooms.values()) rooms.push(...lit);
        }
        // and whatever was lit by hand, which nothing about the player decides — see `setRoomLit`
        for (const grKey of w.e.handLitRooms) rooms.push(helper.getGmRoomId(grKey));
      }

      const showAll = this.mode === "ship" || inView === null;
      const now = tick();

      // A new map is arrived at rather than faded to
      const snap = this.snapNext;
      if (snap === true && inView !== null) this.snapNext = false;

      // `ship` shows everything anyway, so it keeps whichever answer it had — and coming back out of
      // it, the rooms are already as dark as the mode returned to wants them
      if (this.mode !== "ship") {
        const wanted = this.mode === "sight" ? 1 : 0;
        if (snap === true) Object.assign(sightMorph, arrivedAt(wanted, now));
        else retarget(sightMorph, wanted, MODE_FADE_SECS, now);
        sightValue.value.set(sightMorph.from, sightMorph.to, sightMorph.at);
      }

      const shown = new Set(rooms.map(({ gmId, roomId }) => slotOf(gmId, roomId)));
      // Broad walls are shown whenever an adjacent room is visible
      for (const [gmId, gm] of w.gms.entries()) {
        for (const [broadWallId, { roomIds }] of (w.gmsData.byKey[gm.key]?.broadWalls ?? []).entries()) {
          if (roomIds.some((roomId) => shown.has(slotOf(gmId, roomId)))) {
            shown.add(broadWallSlotOf(gmId, broadWallId));
          }
        }
      }

      /** When `sight` has fully arrived: npcs are hidden only then, as `sense` keeps them dark */
      const sightFrom =
        sightMorph.to !== 1
          ? Number.POSITIVE_INFINITY
          : sightMorph.from === 1
            ? sightMorph.at
            : sightMorph.at + MODE_FADE_SECS;

      for (let slot = 0; slot < totalSlots; slot++) {
        const next = showAll === true || slot === alwaysShownSlot || shown.has(slot) ? 1 : 0;
        if (snap === true) Object.assign(morphs[slot], arrivedAt(next, now));
        // measured against the fade UNDER WAY, whose pace decides where it has got to
        else retarget(morphs[slot], next, fadeSecsOf(morphs[slot]), now);
        const m = morphs[slot];
        morphValues[slot].set(m.from, m.to, m.at);
        const darkFrom = m.to === 1 ? Number.POSITIVE_INFINITY : m.from === 0 ? m.at : m.at + ROOM_FADE_OUT_SECS;
        hiddenFrom[slot] = Math.max(darkFrom, sightFrom);
      }

      keepFramesComing(w);
    },
  };

  /**
   * The morphs are drawn from tsl's clock, which only moves when something renders — and the
   * frameloop renders on demand. So a fade has to ask for the frames it is drawn over.
   *
   * Its own loop rather than `World.onTick`, which stops with the world: a door opened whilst
   * everything is paused must still be seen to open
   */
  function keepFramesComing(w: WorldType) {
    // the mode switch is the longest fade a sync can start
    framesUntilMs = performance.now() + Math.max(ROOM_FADE_OUT_SECS, MODE_FADE_SECS) * 1000 + 100;
    if (framesRaf !== 0) return;
    const frame = () => {
      tick(); // moved on before the frame that reads it
      // a fade plays out over frames rather than syncs, and does so whilst the world is paused —
      // so an npc changing room is settled here rather than waiting on a tick that may not come
      w.e?.syncNpcRoomSlots();
      w.bubble?.syncRoomFades();
      w.r3f?.invalidate();
      framesRaf = performance.now() < framesUntilMs ? requestAnimationFrame(frame) : 0;
    };
    framesRaf = requestAnimationFrame(frame);
  }

  /** Moves the clock up to the wall, and gives what it now reads */
  function tick() {
    clockValue.value = nowSecs();
    keepInDark.value = 1 - morphAt(sightMorph, MODE_FADE_SECS, clockValue.value);
    return clockValue.value;
  }
}

/**
 * Which rooms the player's light reaches: their own, and whatever they could see from it.
 *
 * `gmRoomGraph` already joins a room to its doors and windows, and a hull door to the one facing it
 * in the next geomorph — so this is that graph walked outwards, stopping at any door that is SHUT.
 * One on its way open already counts as open, so the room beyond fades in as it opens.
 *
 * Every window reached is seen through. Through one of their own room's windows the walk goes on, as from
 * the room itself. Beyond any other the room is a dead end, else one window onto a corridor would light the whole ship.
 *
 * `null` where there is no player to see from — which is not the same as an empty answer, and is
 * why this does not give one. See `sync`
 */
function roomsInView(w: WorldType): null | Geomorph.GmRoomId[] {
  if (w.player === undefined) {
    return null;
  }

  const gmRoomId = w.npc?.npcToRoom.get(w.player.key);
  if (gmRoomId === undefined || w.gms[gmRoomId.gmId] === undefined) {
    return null;
  }
  if (w.gmRoomGraph.getNode(gmRoomId.grKey) === null) {
    return null; // a map edit removed the room they were in
  }
  return w.e.roomsInView(gmRoomId.grKey);
}

/** The rooms in view from `grKey`, as the doors stand: the walk `roomsInView` describes. Cached by `w.e.roomsInView` */
export function roomsInViewFrom(w: WorldType, grKey: Geomorph.GmRoomKey): Geomorph.GmRoomId[] {
  const start = w.gmRoomGraph.getNode(grKey);
  if (start === null) return [];
  const seen = new Set<Graph.GmRoomGraphNode>([start]);
  /** Rooms reached through open doors, whose connectors are walked in turn */
  const entered = new Set<Graph.GmRoomGraphNode>([start]);
  const queue = [start];
  /** Its own windows: through these the rooms beyond are looked into too */
  const ownWindows = new Set(w.gmRoomGraph.getSuccs(start).filter((node) => node.type === "window"));

  for (const node of queue) {
    for (const next of w.gmRoomGraph.getSuccs(node)) {
      if (next.type === "room") {
        seen.add(next);
        // a room seen through glass is shown, but not looked beyond, unless through a window of their own room
        if ((node.type === "window" && ownWindows.has(node) === false) || entered.has(next)) continue;
        entered.add(next);
        queue.push(next);
      } else if (seen.has(next) === false) {
        seen.add(next);
        if (next.type === "door" && w.door.isSeenThrough(next.gdKey) === false) continue;
        queue.push(next);
      }
    }
  }

  return [...seen].flatMap((node) => (node.type === "room" ? helper.getGmRoomId(node.gmId, node.roomId) : []));
}

/**
 * How much of the ship is shown, by whose eyes:
 * - `sight` — the player's: what they can see, or could by moving about the rooms they can reach.
 *   The rest is not there
 * - `sense` — that, plus their knowledge of the ship: the rest is there, darkened
 * - `ship` — the ship's own AI, which sees all of it, all the time
 */
export type FadeRoomsMode = "sight" | "sense" | "ship";

/** The fade button's next mode on a tap: `sight` and `sense` in turn. `ship` takes a long press. */
export function nextFadeRoomsMode(mode: FadeRoomsMode): FadeRoomsMode {
  return mode === "sight" ? "sense" : "sight";
}

/** `mode` if it is one, else the default — stored settings are not to be trusted */
export function parseFadeRoomsMode(mode: unknown): FadeRoomsMode {
  if (mode === "sight" || mode === "sense" || mode === "ship") return mode;
  // what a save from before the renaming holds
  return mode === "prod" ? "sight" : mode === "dev" ? "sense" : "ship";
}

/** `fx.keepInDark`, else worked out on a fade object from before a hot reload */
export function keepInDarkOf(fx: FadeRooms): THREE.Node<"float"> {
  return fx.keepInDark ?? fx.sightNode.oneMinus();
}

/** How long the switch between `"sight"` and `"sense"` takes to play out, in seconds */
export const MODE_FADE_SECS = 0.7;

/** The wall clock, in seconds */
function nowSecs() {
  return performance.now() / 1000;
}

/**
 * How long a room takes to fade in, and to fade out, in seconds — in is the quicker: a room
 * arriving is wanted at once, whilst one leaving may go at its leisure
 */
const ROOM_FADE_IN_SECS = 0.15;
const ROOM_FADE_OUT_SECS = 0.6;

/** The pace of the fade a morph is on — heading up is a fade in. The shader's `fadeAt` agrees */
function fadeSecsOf(morph: Morph): number {
  return morph.to > morph.from ? ROOM_FADE_IN_SECS : ROOM_FADE_OUT_SECS;
}

export type FadeRooms = {
  /**
   * Changes whenever this is rebuilt. Anything that captured its nodes must be rebuilt with it —
   * see `PostProcessing`'s own `uid`, and every material that fades
   */
  uid: string;
  /**
   * How much of the world is shown. Plain CPU state, NOT a uniform: `sync` reads it and sends every
   * room where it belongs, so the shader is the same handful of instructions whichever mode it is
   * in and there is nothing per-fragment to switch on
   */
  mode: FadeRoomsMode;
  /**
   * Whilst set, the next `sync` that knows which rooms are in view ARRIVES at its answer instead of
   * fading to it. Set on map change, where there is nothing to fade from
   */
  snapNext: boolean;
  /** The rooms in view, whatever `mode` says — what the debug outlines are drawn for */
  rooms: Geomorph.GmRoomId[];
  /** How much of a thing in `slot` is shown, `1` being all of it — see `service/room-slots` */
  getVisiblity(slot: THREE.Node<"float">): THREE.Node<"float">;
  /** Whether `slot` is on its way IN and not there yet — the CPU-side answer, for what cannot read a node */
  isArriving(slot: number): boolean;
  /** Whether `slot` is shown and settled, with nothing of its fade left to play */
  hasArrived(slot: number): boolean;
  /** How much of `slot` is shown now, as `getVisiblity` draws it, for what is not drawn by a shader */
  visibilityOf(slot: number): number;
  /** When `slot` is dark from, by `now`, as the last `sync` set it: never whilst shown, on its way in, or outside `sight` */
  hiddenFrom(slot: number): number;
  /** The clock its fades are timed by, in seconds */
  now(): number;
  /**
   * `1` in `"sight"` mode and `0` in the others, easing between the two as the mode changes — for
   * what the two modes do differently. See the tints in `Floor` and `Obstacles`, which `sight`
   * takes all the way to black
   */
  sightNode: THREE.Node<"float">;
  /** `1` where npcs in a dark room are kept, drawn black, and `0` in `sight`. Easing as `sightNode` does */
  keepInDark: THREE.UniformNode<"float", number>;
  /** What a hidden room goes to, from `theme.post.darkBg` — black, bar a light theme */
  shade: THREE.UniformNode<"color", THREE.Color>;
  /** The more opaque of the two slots: walls are (x, x) but in connectors (x, y) satisfies x ≠ y */
  fadeAtPair(slots: THREE.Node<"vec2">): THREE.Node<"float">;
  /**
   * `color` with its COLOUR taken by `fade` — black where a room is hidden, its own where it is
   * shown, and its alpha untouched either way.
   *
   * Nothing changes how solid it is, so nothing half-covers anything: no sorting, no blending, no
   * depth written by something that is barely there. A hidden room goes black rather than absent,
   * which against the near-black backdrop reads as absent anyway
   */
  applyFadeRgba(color: THREE.Node<"vec4">, fade: THREE.Node<"float">): THREE.Node<"vec4">;
  /** The same of a bare colour: `shade` at `0`, its own at `1` — for an `outputNode`, past the lighting */
  fadeRgb(rgb: THREE.Node<"vec3">, fade: THREE.Node<"float">): THREE.Node<"vec3">;
  /**
   * `color` with its ALPHA taken by `fade` instead — for the FLOOR, which lies under everything and
   * so can go without hiding anything behind it. Blacking it out would leave a black floor where
   * the backdrop should be showing through
   */
  applyFadeAlpha(color: THREE.Node<"vec4">, fade: THREE.Node<"float">): THREE.Node<"vec4">;
  /**
   * `node`, with the fragment discarded whilst PICKING if its room is hidden — so a click passes
   * through a room it cannot see and lands on whatever is behind, which is the floor.
   *
   * Needed because a hidden room is blacked out rather than made transparent: its alpha is what it
   * always was, so without this it would go on writing pick ids as solidly as ever. A discard
   * rather than a zero alpha: the pick target is not multisampled, so coverage does nothing there.
   *
   * Wrap whichever node a material already has; the value comes back untouched
   */
  dropPickWhenHidden<T extends THREE.Node<"float"> | THREE.Node<"vec3"> | THREE.Node<"vec4">>(
    node: T,
    fade: THREE.Node<"float">,
    objectPick: THREE.Node<"float">,
  ): T;
  /** Re-reads which rooms are in view and sends their fades off. Cheap, but not per frame */
  sync(w: WorldType): void;
};
