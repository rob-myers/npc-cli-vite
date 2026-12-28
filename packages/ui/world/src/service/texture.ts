import { geomService } from "@npc-cli/util/geom-service";
import { drawRoundedRect, getPolysPath } from "@npc-cli/util/service/canvas";
import * as THREE from "three/webgpu";
import { gmFloorExtraScale, worldToSguScale } from "../const.env";
import type { TexArray } from "./tex-array";

const texW = 256;
const texH = 512;

/** Draw the shared door panel (everything except the per-door label) */
function drawDoorBasePanel() {
  const canvas = document.createElement("canvas");
  canvas.width = texW;
  canvas.height = texH;
  const ct = canvas.getContext("2d") as CanvasRenderingContext2D;
  const w = texW;
  const h = texH;

  // metal, not a silhouette: it needs an albedo of its own, the player light only ever tinting
  // what is here DOWN (see `service/player-light`) — near black would stay near black
  const base = ct.createLinearGradient(0, 0, 0, h);
  base.addColorStop(0, doorInks[doorInksKey].top);
  base.addColorStop(1, doorInks[doorInksKey].bottom);
  ct.fillStyle = base;
  ct.fillRect(0, 0, w, h);

  // 4 recessed panels: sunk a shade below the face, then bevelled light over dark
  for (const p of panels) {
    ct.fillStyle = doorInks[doorInksKey].recess;
    ct.fillRect(panelInset, p.y, w - panelInset * 2, p.h);

    ct.strokeStyle = "rgba(150,170,190,0.25)";
    ct.lineWidth = 5;
    ct.strokeRect(panelInset, p.y, w - panelInset * 2, p.h);

    // top-left catches the light
    ct.strokeStyle = "rgba(205,225,245,0.35)";
    ct.lineWidth = 5;
    ct.beginPath();
    ct.moveTo(panelInset + 1, p.y + p.h);
    ct.lineTo(panelInset + 1, p.y + 1);
    ct.lineTo(w - panelInset - 1, p.y + 1);
    ct.stroke();

    // bottom-right falls into shadow
    ct.strokeStyle = "rgba(0,0,0,0.45)";
    ct.lineWidth = 5;
    ct.beginPath();
    ct.moveTo(w - panelInset - 1, p.y + 1);
    ct.lineTo(w - panelInset - 1, p.y + p.h - 1);
    ct.lineTo(panelInset + 1, p.y + p.h - 1);
    ct.stroke();
  }

  // rivets along edges
  for (const rx of [8, w - 8]) {
    for (let ry = 16; ry < h; ry += 28) {
      ct.fillStyle = "rgba(110,130,150,0.55)";
      ct.beginPath();
      ct.arc(rx, ry, 3, 0, Math.PI * 2);
      ct.fill();
      ct.fillStyle = "rgba(225,240,255,0.85)";
      ct.beginPath();
      ct.arc(rx - 0.5, ry - 0.5, 1.5, 0, Math.PI * 2);
      ct.fill();
    }
  }

  // outer border
  ct.strokeStyle = "rgba(160,180,200,0.35)";
  ct.lineWidth = 5;
  ct.strokeRect(0, 0, w, h);

  // corner accents
  ct.strokeStyle = "rgba(195,215,240,0.7)";
  ct.lineWidth = 3;
  for (const [cx, cy, sx, sy] of [
    [5, 5, 1, 1],
    [w - 5, 5, -1, 1],
    [5, h - 5, 1, -1],
    [w - 5, h - 5, -1, -1],
  ] as const) {
    ct.beginPath();
    ct.moveTo(cx, cy + cornerLen * sy);
    ct.lineTo(cx, cy);
    ct.lineTo(cx + cornerLen * sx, cy);
    ct.stroke();
  }

  return canvas;
}

// --- panel layout constants ---

/** A panel alpha a shade under the label's: how `Doors` tells them apart, to keep a label solid */
export const doorPanelMark = 254 / 255;

/** The door's own colour, lit down from here by `player-light` — see `drawDoorBasePanel` */
const doorInks = {
  dark: { top: "#3f464e", bottom: "#2f353b", recess: "#343a41", plate: "rgba(24, 24, 24, 255)", panelAlpha: 1 },
  /** Under a far higher `theme.doors.brightness`, which is what whitens the letters — so the plate is near black */
  light: { top: "#7a828c", bottom: "#454b53", recess: "#5a616a", plate: "#030303", panelAlpha: doorPanelMark },
};

let doorInksKey: keyof typeof doorInks = "dark";

/** Which of `doorInks` the next panels are drawn in, from `theme.doors.panel` */
export function setDoorInks(key: keyof typeof doorInks) {
  if (key === doorInksKey) return;
  doorInksKey = key;
  basePanelCanvas = null;
}

const panelInset = 14;
const panels = [
  { y: 8, h: texH * 0.22 },
  { y: texH * 0.24 + 8, h: texH * 0.24 },
  { y: texH * 0.5 + 8, h: texH * 0.22 },
  { y: texH * 0.74 + 8, h: texH * 0.24 - 8 },
];
const cornerLen = 20;

// --- floor texture ---

export const worldToCanvas = worldToSguScale * gmFloorExtraScale;

/** The soft dark edges the floor is drawn with. METRES */
export const softEdges = {
  /** Inside each room's outline, and each doorway's — see `Floor`'s `drawGm` */
  roomEdge: { width: 0.15, blur: 0.15, ink: "rgba(0, 0, 0, 0.45)" },
};

/** One of `softEdges`' entries as `drawBlurredEdge` wants it, its blur in CANVAS pixels */
export function toEdgeOpts({ width, blur, ink }: (typeof softEdges)["roomEdge"]) {
  return { blurPx: blur * worldToCanvas, lineWidth: width, strokeStyle: ink };
}

/**
 * Everything the deck is drawn from, in ONE MUTABLE place: change a value from the console, call
 * `w.floor.drawAll()`, and it redraws — the plate pattern rebuilds itself when this changes.
 * Lengths are in METRES, since the canvas is already in world units (100 px/m)
 */
export const deckConfig = {
  /** The deck's own colour, under everything else */
  tone: "#2a2e33",

  /** One square plate of decking */
  plate: {
    shown: true,
    size: 1.5 / 2,
    /**
     * A seam is a dark groove PLUS a lit lip just beyond it — the pair is what reads as recessed
     * metal rather than a drawn line. Keep both at least two texels (0.02 m) wide, or they crawl
     */
    seamWidth: 0.03,
    seamInk: "rgba(0, 0, 0, 0.55)",
    lipWidth: 0.02,
    lipInk: "rgba(190, 205, 225, 0.16)",
    /** Laid over every other plate, chequering the deck — `null` for none */
    chequerInk: "rgba(190, 205, 225, 0.03)" as null | string,
    /** Each shaded rectangle's `[middle, edge, corner]`: lit at its middle, darkest at its corners. `null` for borders alone */
    shadeInks: null as null | [string, string, string],
    /** Plates along a shading tile's side, `2` being 1.5m, one sgu tile */
    shadeSpan: 2,
    /** The most shading tiles a shaded rectangle spans, either way */
    shadeMax: 3,
    /** Metres wide the line round each shaded rectangle is, over the seam there. `0` for none */
    shadeBorderWidth: 0.03,
    shadeBorderInk: "#000",
    /** How far each plate is lightened or darkened at random, `0` none */
    vary: 0,
  },

  /** A rivet at each plate corner, lit from the upper-left like the seams */
  rivet: {
    shown: true,
    radius: 0.03,
    inset: 0.09,
    ink: "rgba(0, 0, 0, 0.5)",
    lipInk: "rgba(205, 220, 240, 0.3)",
  },

  /** Conduit run along the deck, in the rooms `rooms` names */
  wiring: {
    shown: true,
    /**
     * Which rooms get it, by the `meta.label` of their labelled decor point — or `"all"` for every
     * room, labelled or not. NOTE only ONE room is labelled `common` across the whole asset set
     */
    rooms: ["common", "corridor"] as "all" | string[],
    /**
     * One colour per conduit, run side by side down the room. Add or remove to change the count —
     * the bundle stays centred on its route, so it widens evenly either side. Two reads as cabling;
     * more starts to read as a painted stripe
     */
    inks: ["rgba(232, 96, 82, 0.25)", "rgba(96, 194, 240, 0.25)"],
    /** Each conduit's width, and the gap between neighbours */
    width: 0.03,
    gap: 0.025,
    /** The bundle sits on a dark backing, so it reads as lying ON the deck rather than in it */
    backingInk: "rgba(0, 0, 0, 0.45)",
    backingOutset: 0.05,
    /** How far inside the walls the bundle is held as it follows them — it hugs them */
    wallOffset: 0.15,
    /** A bracket clamping the bundle down, this far apart along the run */
    clampPitch: 1.5,
    clampWidth: 0.035,
    clampOutset: 0.08,
    clampInk: "rgba(205, 218, 235, 0.6)",
    /** How far clear of a doorway the run stays — conduit never crosses a threshold */
    doorClearance: 1,
    /** How tightly the bundle turns a corner — it hugs the wall, so the turn is tight too */
    bendRadius: 0.2,
    /** How far the turn into the wall takes at each end of a run */
    diveLength: 0.5,
    /**
     * How hard that turn is pulled square, as a fraction of `diveLength`. Lower meets the wall more
     * sharply, higher sweeps into it — but the wire arrives NORMAL to the wall either way
     */
    diveTension: 0.55,
    /** How finely the route is sampled — corners and dives become point lists */
    sampleStep: 0.06,
    /** Rooms below this (m²) get none */
    minRoomArea: 6,
  },

  /** Four corner ticks marking the floor kept clear in front of a doorway — see `drawDoorTicks` */
  doorTicks: {
    shown: true,
    /**
     * Which rooms get them, by the `meta.label` of their labelled decor point — or `"all"`. Judged
     * per SIDE: the ticks lie in the room they mark, so a corridor door gets them on the corridor
     * side and nothing in the cabin opposite
     */
    rooms: "all" as const,
    /** Off the doorway's own edge, where the box's near corners sit */
    gap: 0.1,
    /** How far the box reaches into the room */
    depth: 0.1,
    /** Held in from the doorway's own width at each end */
    widthInset: 0.1,
    /** Which corners are marked — `"all"` gives the full keep-clear box back */
    corners: "far" as "far" | "near" | "all",
    /**
     * Whether the marked pair sits at the doorway's own mouth rather than at its end of the box.
     * With `corners: "far"` that keeps the far corners' bracket — arms running back towards the
     * door and inwards across it — but stands it AT the door, which is where it reads best
     */
    atMouth: true,
    /** How long each of a corner's two arms is — never more than half the edge it runs along */
    arm: 0.08,
    /** A groove and its lit lip, the deck's own rule that a seam is two lines */
    grooveInk: "rgba(0, 0, 0, 0.55)",
    grooveWidth: 0.03,
    lipInk: "rgba(190, 205, 225, 0.22)",
    lipWidth: 0.02,
    /**
     * How far the lip sits from the groove, towards the light. The deck brightens towards `+x, +y`
     * on this canvas — see `createPlatePattern`, which puts each seam's lip just below-right of it
     */
    lipOffset: 0.025,
  },

  /** An edge along each wall's foot, where its skirting stood: lit, else on a light deck a shadow — see `drawSkirtEdges` */
  skirt: {
    shown: true,
    /** Metres it reaches out from the wall */
    width: 0.03,
    ink: "rgba(190, 205, 225, 0.22)",
  },

  /** The nav mesh over the deck — see `Floor`'s `drawNavMesh` */
  nav: {
    /** The walkable area, lifted a shade */
    fill: "rgba(255, 255, 255, 0.045)",
    ink: "rgba(120, 190, 235, 0.05)",
    /** Two texels at least, else it beats against every seam it crosses */
    lineWidth: 0.02,
  },
};

/** The deck's colours per theme: every other value of `deckConfig` is shared */
const deckInks = {
  dark: {
    tone: deckConfig.tone,
    plate: {
      seamInk: deckConfig.plate.seamInk,
      lipInk: deckConfig.plate.lipInk,
      chequerInk: deckConfig.plate.chequerInk,
      shadeInks: deckConfig.plate.shadeInks,
      vary: deckConfig.plate.vary,
    },
    rivet: { ink: deckConfig.rivet.ink, lipInk: deckConfig.rivet.lipInk },
    wiring: {
      inks: deckConfig.wiring.inks,
      backingInk: deckConfig.wiring.backingInk,
      clampInk: deckConfig.wiring.clampInk,
    },
    doorTicks: { grooveInk: deckConfig.doorTicks.grooveInk, lipInk: deckConfig.doorTicks.lipInk },
    skirt: { ink: deckConfig.skirt.ink },
    nav: { fill: deckConfig.nav.fill, ink: deckConfig.nav.ink },
  },
  light: {
    tone: "#6b727a",
    plate: {
      seamInk: "rgba(15, 20, 30, 0.85)",
      lipInk: "rgba(255, 255, 255, 0.3)",
      chequerInk: "rgba(20, 30, 50, 0.4)",
      shadeInks: ["rgba(255, 255, 255, 0.4)", "rgba(15, 20, 30, 0.15)", "rgba(15, 20, 30, 0.5)"] as [
        string,
        string,
        string,
      ],
      vary: 0.15,
    },
    rivet: { ink: "rgba(15, 20, 30, 0.7)", lipInk: "rgba(255, 255, 255, 0.45)" },
    wiring: {
      inks: ["rgba(150, 35, 25, 0.75)", "rgba(20, 80, 140, 0.75)"],
      backingInk: "rgba(30, 40, 55, 0.4)",
      clampInk: "rgba(45, 55, 70, 0.8)",
    },
    doorTicks: { grooveInk: "rgba(40, 55, 75, 0.4)", lipInk: "rgba(255, 255, 255, 0.55)" },
    skirt: { ink: "rgba(25, 35, 50, 0.3)" }, // a contact shadow: light on a light deck would only glare
    nav: { fill: "rgba(255, 255, 255, 0.0)", ink: "rgba(30, 30, 30, 0.04)" },
  },
};

let deckInksKey: keyof typeof deckInks = "dark";

/** Only on a change of theme, so inks tuned from the console survive a redraw */
export function setDeckInks(key: keyof typeof deckInks) {
  if (key === deckInksKey) return;
  deckInksKey = key;
  const { tone, plate, rivet, wiring, doorTicks, skirt, nav } = deckInks[key];
  deckConfig.tone = tone;
  Object.assign(deckConfig.plate, plate);
  Object.assign(deckConfig.rivet, rivet);
  Object.assign(deckConfig.wiring, wiring);
  Object.assign(deckConfig.doorTicks, doorTicks);
  Object.assign(deckConfig.skirt, skirt);
  Object.assign(deckConfig.nav, nav);
}

/** Every room's deck, and the doorways between them */
export function drawRoomFloors(ct: CanvasRenderingContext2D, layout: Geomorph.Layout) {
  ct.save();
  ct.lineJoin = "round";
  ct.lineCap = "round";

  // a doorway is not a room, and the deck reaches the bulkhead, so without this the structural
  // `hullFill` shows through between the decks either side
  const shades = getShadeRects(layout.bounds);
  for (const door of layout.doors) drawDeck(ct, door.poly, shades);
  for (const room of layout.rooms) drawDeck(ct, room, shades);

  ct.restore();
}

/** The conduit in the rooms `deckConfig.wiring.rooms` names */
export function drawRoomWiring(
  ct: CanvasRenderingContext2D,
  layout: Geomorph.Layout,
  /** The room's `meta.label` by roomId, which `wiring.rooms` names. See `Floor`'s `drawGm` */
  labelOfRoom: (undefined | string)[] = [],
) {
  const { wiring } = deckConfig;
  ct.save();
  ct.lineJoin = "round";
  ct.lineCap = "round";
  for (const [roomId, room] of layout.rooms.entries()) {
    if (wantsFeature(wiring.rooms, wiring.shown, labelOfRoom[roomId]) === false) continue;
    // the filter is not free — see `DerivedGmsData`, which fills `roomIds` in
    const roomDoors = layout.doors.filter((door) => door.roomIds.includes(roomId) === true);
    drawWiring(ct, room, wiringRuns(room.clone().removeHoles(), roomDoors));
  }
  ct.restore();
}

/**
 * The floor kept clear in front of every doorway, marked at its FOUR CORNERS only — eight short
 * arms, no closed box. The gaps are what read as a deliberate marking: a full rectangle is just
 * another square on a deck already plated in squares, and it would fight the nav mesh drawn beneath
 * it, whereas ticks leave the middle of the approach empty.
 *
 * Each arm is a groove with a lit lip beside it, the deck's own rule that a seam is two lines, lit
 * the way every other seam on the floor is. The near corners sit `gap` off the doorway, found from
 * `door.poly` projected onto the normal rather than assumed — a hull doorway is twice the depth of
 * an ordinary one. `roomIds` says which sides have a room at all: a hull door's normal points out
 * of the geomorph and its outward side is `null`, so the geomorph next door marks that one.
 */
export function drawDoorTicks(
  ct: CanvasRenderingContext2D,
  layout: Geomorph.Layout,
  /** The room's `meta.label` by roomId, which `doorTicks.rooms` names. See `Floor`'s `drawGm` */
  labelOfRoom: (undefined | string)[] = [],
) {
  const opts = deckConfig.doorTicks;
  if (opts.shown === false) return;

  /** Clipped to its room, so ticks near a corner are cut by the wall rather than crossing it */
  const roomPaths: (undefined | Path2D)[] = [];
  const lightX = opts.lipOffset * Math.SQRT1_2;
  const lightY = opts.lipOffset * Math.SQRT1_2;

  ct.save();
  ct.lineCap = "butt";

  for (const door of layout.doors) {
    const halfWidth = door.seg[0].distanceTo(door.seg[1]) / 2 - opts.widthInset;
    if (halfWidth <= 0) continue;

    for (const [i, roomId] of door.roomIds.entries()) {
      if (roomId === null) continue;
      if (wantsFeature(opts.rooms, opts.shown, labelOfRoom[roomId]) === false) continue;
      const room = layout.rooms[roomId];
      if (room === undefined) continue;

      // `normal` points at the room of `roomIds[0]`, so the other side takes it reversed
      const sign = i === 0 ? 1 : -1;
      const dx = door.normal.x * sign;
      const dy = door.normal.y * sign;
      /** `along` runs into the room from the door's CENTRE, `across` runs along the doorway */
      const at = (along: number, across: number) => ({
        x: door.center.x + dx * along - dy * across,
        y: door.center.y + dy * along + dx * across,
      });
      // where the doorway itself ends on this side, off its own polygon rather than assumed
      let mouth = 0;
      for (const p of door.poly.outline) {
        mouth = Math.max(mouth, (p.x - door.center.x) * dx + (p.y - door.center.y) * dy);
      }
      // the box slides back by its own depth when the FAR pair is wanted at the mouth, so those
      // corners land on the doorway with their arms unchanged — the near pair is already there
      const shift = opts.atMouth === true && opts.corners === "far" ? -opts.depth : 0;
      const near = mouth + opts.gap + shift;
      const far = near + opts.depth;

      // ordered near, far, far, near — which is what `corners` selects from
      const ticks = cornerTicks(
        [at(near, halfWidth), at(far, halfWidth), at(far, -halfWidth), at(near, -halfWidth)],
        opts.arm,
        opts.corners,
      );

      ct.save();
      roomPaths[roomId] ??= getPolysPath([room.clone().removeHoles()]);
      ct.clip(roomPaths[roomId]);

      ct.strokeStyle = opts.grooveInk;
      ct.lineWidth = opts.grooveWidth;
      ct.stroke(ticks);
      // the lip beside it rather than under it: one translate, so it lands on the light's side of
      // every arm however the door is turned
      ct.translate(lightX, lightY);
      ct.strokeStyle = opts.lipInk;
      ct.lineWidth = opts.lipWidth;
      ct.stroke(ticks);

      ct.restore();
    }
  }

  ct.restore();
}

/** A lit edge along each wall's foot, where the skirting stood — see `deckConfig.skirt` */
export function drawSkirtEdges(
  ct: CanvasRenderingContext2D,
  layout: Geomorph.Layout,
  wallSegs: Geomorph.GmData["wallSegs"],
) {
  const opts = deckConfig.skirt;
  if (opts.shown === false) return;
  ct.save();
  // in rooms only: never on the hull's outside, nor under a wall
  ct.clip(getPolysPath(layout.rooms));
  ct.beginPath();
  for (const { seg, meta } of wallSegs) {
    if (typeof meta.y === "number" && meta.y > 0) continue; // raised, it never meets the floor
    ct.moveTo(seg[0].x, seg[0].y);
    ct.lineTo(seg[1].x, seg[1].y);
  }
  // centred on the wall's face, so the clip leaves half of it in the room
  ct.lineWidth = 2 * opts.width;
  ct.lineCap = "butt";
  ct.strokeStyle = opts.ink;
  ct.stroke();
  ct.restore();
}

/**
 * Two arms at each corner `which` selects, one running along each edge that meets there, `arm` long
 * or half the edge — whichever is shorter, so a short edge cannot have its two ticks meet in the
 * middle. `corners` runs near, far, far, near; an unmarked corner is still a neighbour, so the arms
 * beside it keep their direction and length.
 */
function cornerTicks(corners: Geom.VectJson[], arm: number, which: "far" | "near" | "all"): Path2D {
  const path = new Path2D();
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    if (which !== "all" && (i === 1 || i === 2) !== (which === "far")) continue;
    const p = corners[i];
    for (const q of [corners[(i + n - 1) % n], corners[(i + 1) % n]]) {
      const len = Math.hypot(q.x - p.x, q.y - p.y) || 1;
      const t = Math.min(arm, len / 2) / len;
      path.moveTo(p.x, p.y);
      path.lineTo(p.x + (q.x - p.x) * t, p.y + (q.y - p.y) * t);
    }
  }
  return path;
}

/**
 * A bundle of conduits following the room's own walls, held `wallOffset` inside them, clamped down
 * along the way, and diving back into the wall at each end of a run. It never enters a doorway.
 *
 * Following the walls rather than a straight line through the room is what makes it work in an
 * L-shaped or many-doored room: the route comes from `createInset`, so it turns exactly the corners
 * the room turns, and the ends are wherever a doorway pushed them
 */
function drawWiring(ct: CanvasRenderingContext2D, room: Geom.Poly, runs: RunPoint[][]) {
  const { wiring } = deckConfig;
  const whole = room.clone().removeHoles();
  if (wiring.inks.length === 0 || whole.rect.area < wiring.minRoomArea) return;
  if (runs.length === 0) return;

  const pitch = wiring.width + wiring.gap;
  const width = wiring.inks.length * wiring.width + (wiring.inks.length - 1) * wiring.gap;

  /** Every run, `offset` out from the centre line towards the wall, and `lineWidth` wide */
  const strokeRuns = (offset: number, lineWidth: number, ink: string) => {
    ct.strokeStyle = ink;
    ct.lineWidth = lineWidth;
    ct.beginPath();
    for (const run of runs) {
      run.forEach((p, i) => {
        // the centre line already turns into the wall, so all that is left is each conduit's own
        // offset about it — held the whole way, so the bundle keeps its separation round the bend
        // rather than pinching to a point as it goes in
        const [x, y] = [p.x + p.nx * offset, p.y + p.ny * offset];
        i === 0 ? ct.moveTo(x, y) : ct.lineTo(x, y);
      });
    }
    ct.stroke();
  };

  ct.save();
  ct.clip(getPolysPath([whole]));
  ct.lineCap = "butt";
  ct.lineJoin = "round";

  strokeRuns(0, width + wiring.backingOutset * 2, wiring.backingInk);
  // centred on the bundle, so adding a colour widens it evenly either side
  wiring.inks.forEach((ink, i) => strokeRuns((i - (wiring.inks.length - 1) / 2) * pitch, wiring.width, ink));

  // brackets across the lot, holding it down. Not over a dive: there is nothing flat to clamp to
  ct.strokeStyle = wiring.clampInk;
  ct.lineWidth = wiring.clampWidth;
  ct.beginPath();
  const reach = width / 2 + wiring.clampOutset;
  for (const run of runs) {
    let carried = wiring.clampPitch / 2;
    for (let i = 1; i < run.length; i++) {
      const [p, q] = [run[i - 1], run[i]];
      const step = Math.hypot(q.x - p.x, q.y - p.y);
      if (carried > step) {
        carried -= step;
        continue;
      }
      carried += wiring.clampPitch - step;
      if (q.entry === true) continue; // not over a turn into the wall: nothing flat to clamp to
      ct.moveTo(q.x - q.nx * reach, q.y - q.ny * reach);
      ct.lineTo(q.x + q.nx * reach, q.y + q.ny * reach);
    }
  }
  ct.stroke();
  ct.restore();
}

/** A point on the bundle's centre line, and the direction its conduits spread along */
type RunPoint = {
  x: number;
  y: number;
  /** Unit normal ACROSS the run — the wall's along the wall, the curve's turning into it */
  nx: number;
  ny: number;
  /** Whether this is part of a turn into the wall rather than a stretch running along it */
  entry: boolean;
};

/**
 * The bundle's centre line: the room's walls held `wallOffset` inside, corners rounded, sampled into
 * points, broken wherever a doorway comes within `doorClearance`, and curved into the wall at each
 * loose end
 */
function wiringRuns(room: Geom.Poly, doors: Geomorph.Connector[]): RunPoint[][] {
  const { wiring } = deckConfig;
  const runs: RunPoint[][] = [];
  const push = (run: RunPoint[]) => {
    const entered = withEntries(run);
    if (entered !== null) runs.push(entered);
  };

  for (const inset of geomService.createInset(room, wiring.wallOffset)) {
    const ring = roundRing(inset.outline, wiring.bendRadius, wiring.sampleStep);
    if (ring.length < 4) continue;

    const pts = ring.map((p, i): RunPoint => {
      const a = ring[(i - 1 + ring.length) % ring.length];
      const b = ring[(i + 1) % ring.length];
      const [tx, ty] = [b.x - a.x, b.y - a.y];
      const len = Math.hypot(tx, ty) || 1;
      return { x: p.x, y: p.y, nx: ty / len, ny: -tx / len, entry: false };
    });

    // Which way is the wall? ASK the polygon rather than trusting a winding: `createInset` need not
    // hand back the room's own, and getting it backwards points every normal into the room, so the
    // dive walks the bundle away from the wall and it ends in mid-air. A step of more than
    // `wallOffset` leaves the room if it is outward, and stays inside it if it is not
    const probe = wiring.wallOffset * 1.5;
    let outward = 0;
    for (let i = 0; i < pts.length; i += Math.max(1, Math.floor(pts.length / 8))) {
      const p = pts[i];
      outward += room.contains({ x: p.x + p.nx * probe, y: p.y + p.ny * probe }) === true ? -1 : 1;
    }
    if (outward < 0) {
      for (const p of pts) {
        p.nx = -p.nx;
        p.ny = -p.ny;
      }
    }

    const clear = pts.map((p) => nearestDoorGap(p, doors) > wiring.doorClearance);
    if (clear.every((ok) => ok === true)) {
      runs.push(pts.concat(pts[0])); // nothing in the way: the bundle goes round unbroken
      continue;
    }
    if (clear.every((ok) => ok === false)) continue;

    // walk from a break, so each run is gathered whole rather than split across the seam
    const start = clear.indexOf(false);
    let run: RunPoint[] = [];
    for (let k = 1; k <= pts.length; k++) {
      const i = (start + k) % pts.length;
      if (clear[i] === true) {
        run.push(pts[i]);
        continue;
      }
      push(run);
      run = [];
    }
    push(run);
  }

  return runs;
}

/**
 * A run with each loose end turned into the wall, MEETING IT SQUARE. Sliding the bundle sideways
 * over the last stretch cannot do this — however it is eased, the wire still arrives travelling
 * ALONG the wall — so each end is replaced by a cubic whose tangent at the wall IS the wall's normal.
 * `null` if shorter than `diveLength`
 */
function withEntries(run: RunPoint[]): null | RunPoint[] {
  const { diveLength } = deckConfig.wiring;
  const gap = (i: number, j: number) => Math.hypot(run[i].x - run[j].x, run[i].y - run[j].y);
  let total = 0;
  for (let i = 1; i < run.length; i++) total += gap(i, i - 1);

  if (total < diveLength) return null; // all dive, e.g. a scrap round a tip between doorways
  // both ends need room, and some of the run should still read as running ALONG the wall between them
  const reach = Math.min(diveLength, total / 3);

  let head = 0;
  for (let s = 0; head + 1 < run.length && s < reach; head++) s += gap(head, head + 1);
  let tail = run.length - 1;
  for (let s = 0; tail > 0 && s < reach; tail--) s += gap(tail, tail - 1);
  if (head >= tail) return run;

  return [
    // built running out of the wall, then reversed, so both ends come off the one helper
    ...entryCurve(run[head], run[head + 1], run[0], reach).reverse(),
    ...run.slice(head, tail + 1),
    ...entryCurve(run[tail], run[tail - 1], run[run.length - 1], reach),
  ];
}

/**
 * The turn from `anchor` — where the run is still travelling along the wall — into the wall behind
 * `loose`, arriving normal to it. The conduits keep their full separation round it, so they enter
 * the wall side by side — the bundle turning as one ribbon rather than gathering to a point
 */
function entryCurve(anchor: RunPoint, inward: RunPoint, loose: RunPoint, reach: number): RunPoint[] {
  const { wallOffset, diveTension, sampleStep } = deckConfig.wiring;

  // the way the run is travelling as it reaches the anchor, i.e. away from the middle
  let [tx, ty] = [anchor.x - inward.x, anchor.y - inward.y];
  const len = Math.hypot(tx, ty) || 1;
  [tx, ty] = [tx / len, ty / len];

  // `loose` sits `wallOffset` off the wall, so this lands the end ON it
  const wall = { x: loose.x + loose.nx * wallOffset, y: loose.y + loose.ny * wallOffset };
  const c = reach * diveTension;
  // leaves the anchor along the run and arrives at the wall along its NORMAL — the whole point
  const p0 = anchor;
  const p1 = { x: anchor.x + tx * c, y: anchor.y + ty * c };
  const p2 = { x: wall.x - loose.nx * c, y: wall.y - loose.ny * c };
  const p3 = wall;

  const steps = Math.max(4, Math.ceil(reach / sampleStep));
  const out: RunPoint[] = [];
  for (let k = 1; k <= steps; k++) {
    const t = k / steps;
    const m = 1 - t;
    const x = m * m * m * p0.x + 3 * m * m * t * p1.x + 3 * m * t * t * p2.x + t * t * t * p3.x;
    const y = m * m * m * p0.y + 3 * m * m * t * p1.y + 3 * m * t * t * p2.y + t * t * t * p3.y;
    // the derivative, so the spread stays square to wherever the curve is heading
    const dx = 3 * m * m * (p1.x - p0.x) + 6 * m * t * (p2.x - p1.x) + 3 * t * t * (p3.x - p2.x);
    const dy = 3 * m * m * (p1.y - p0.y) + 6 * m * t * (p2.y - p1.y) + 3 * t * t * (p3.y - p2.y);
    const d = Math.hypot(dx, dy) || 1;
    out.push({ x, y, nx: dy / d, ny: -dx / d, entry: true });
  }

  // the normal formula picks a side arbitrarily; the run's own is the one to agree with
  if (out[0].nx * anchor.nx + out[0].ny * anchor.ny < 0) {
    for (const p of out) {
      p.nx = -p.nx;
      p.ny = -p.ny;
    }
  }
  return out;
}

/** Whether a room's label puts one of `deckConfig`'s room-scoped features in it */
function wantsFeature(rooms: "all" | string[], shown: boolean, label: undefined | string) {
  if (shown === false) return false;
  if (rooms === "all") return true;
  return label !== undefined && rooms.includes(label);
}

/** How near the closest doorway passes this point */
function nearestDoorGap(p: Geom.VectJson, doors: Geomorph.Connector[]) {
  let nearest = Number.POSITIVE_INFINITY;
  for (const door of doors) {
    const [u, v] = door.seg;
    nearest = Math.min(nearest, distanceToSegment(p.x, p.y, u.x, u.y, v.x, v.y));
  }
  return nearest;
}

function distanceToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const [dx, dy] = [bx - ax, by - ay];
  const lenSq = dx * dx + dy * dy;
  const t = lenSq === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

/**
 * `ring` with every corner turned through an arc of `radius` and the whole thing sampled at `step`,
 * so the run can be cut and offset point by point without losing the shape of its corners
 */
function roundRing(ring: Geom.VectJson[], radius: number, step: number): Geom.VectJson[] {
  if (ring.length < 3) return [];
  const out: Geom.VectJson[] = [];
  const push = (x: number, y: number) => {
    const last = out[out.length - 1];
    // sample the straight leading up to this point, so no stretch is left too coarse to cut
    if (last !== undefined) {
      const gap = Math.hypot(x - last.x, y - last.y);
      for (let k = 1; k < Math.floor(gap / step); k++) {
        out.push({ x: last.x + ((x - last.x) * k) / (gap / step), y: last.y + ((y - last.y) * k) / (gap / step) });
      }
    }
    out.push({ x, y });
  };

  for (let i = 0; i < ring.length; i++) {
    const curr = ring[i];
    const prev = ring[(i - 1 + ring.length) % ring.length];
    const next = ring[(i + 1) % ring.length];
    const toPrev = Math.hypot(prev.x - curr.x, prev.y - curr.y) || 1;
    const toNext = Math.hypot(next.x - curr.x, next.y - curr.y) || 1;
    const r = Math.min(radius, toPrev / 2, toNext / 2);
    const a = { x: curr.x + ((prev.x - curr.x) / toPrev) * r, y: curr.y + ((prev.y - curr.y) / toPrev) * r };
    const b = { x: curr.x + ((next.x - curr.x) / toNext) * r, y: curr.y + ((next.y - curr.y) / toNext) * r };

    push(a.x, a.y);
    // the corner as a quadratic through `curr`, sampled fine enough to read as a bend
    const steps = Math.max(2, Math.ceil((r * 2) / step));
    for (let k = 1; k <= steps; k++) {
      const t = k / steps;
      const m = 1 - t;
      out.push({
        x: m * m * a.x + 2 * m * t * curr.x + t * t * b.x,
        y: m * m * a.y + 2 * m * t * curr.y + t * t * b.y,
      });
    }
  }
  return out;
}

function drawDeck(ct: CanvasRenderingContext2D, poly: Geom.Poly, shades: Geom.RectJson[]) {
  const outline = poly.clone().removeHoles();
  const { rect } = outline;
  if (rect.width <= 0 || rect.height <= 0) return;

  ct.save();
  ct.clip(getPolysPath([outline]));

  ct.fillStyle = deckConfig.tone;
  ct.fillRect(rect.x, rect.y, rect.width, rect.height);

  if (deckConfig.plate.shown === true) {
    drawChequer(ct, rect);
    drawVariation(ct, rect);
    drawSeams(ct, rect);
    drawShades(ct, rect, shades);
    ct.fillStyle = getPlatePattern();
    ct.fillRect(rect.x, rect.y, rect.width, rect.height);
  }

  ct.restore();
}

/** Every other plate dimmed, by the grid's own indices so neighbouring decks agree */
function drawChequer(ct: CanvasRenderingContext2D, rect: Geom.RectJson) {
  const { size, chequerInk } = deckConfig.plate;
  if (chequerInk === null) return;
  ct.beginPath();
  for (let i = Math.floor(rect.x / size); i * size <= rect.x + rect.width; i++) {
    for (let j = Math.floor(rect.y / size); j * size <= rect.y + rect.height; j++) {
      if ((i + j) % 2 !== 0) ct.rect(i * size, j * size, size, size);
    }
  }
  ct.fillStyle = chequerInk;
  ct.fill();
}

/** Each plate lightened or darkened by up to `vary`, hashed from the grid's indices so neighbouring decks agree */
function drawVariation(ct: CanvasRenderingContext2D, rect: Geom.RectJson) {
  const { size, vary } = deckConfig.plate;
  if (vary === 0) return;
  for (let i = Math.floor(rect.x / size); i * size <= rect.x + rect.width; i++) {
    for (let j = Math.floor(rect.y / size); j * size <= rect.y + rect.height; j++) {
      const h = hashCell(i, j) * 2 - 1;
      ct.fillStyle = h > 0 ? `rgba(255, 255, 255, ${h * vary})` : `rgba(15, 20, 30, ${-h * vary})`;
      ct.fillRect(i * size, j * size, size, size);
    }
  }
}

/** In `[0, 1)`, the same each time for a cell */
function hashCell(i: number, j: number) {
  return Math.abs(Math.sin(i * 127.1 + j * 311.7) * 43758.5453) % 1;
}

/** Covers `bounds` with rectangles of 1 to `shadeMax` tiles a side, none overlapping, the same each time */
function getShadeRects(bounds: Geom.RectJson): Geom.RectJson[] {
  const { size, shadeSpan, shadeMax } = deckConfig.plate;
  const side = size * shadeSpan;
  // a tile beyond, as a hull doorway may poke out
  const [left, top] = [Math.floor(bounds.x / side) - 1, Math.floor(bounds.y / side) - 1];
  const cols = Math.ceil((bounds.x + bounds.width) / side) + 1 - left;
  const rows = Math.ceil((bounds.y + bounds.height) / side) + 1 - top;
  const taken = new Uint8Array(cols * rows);
  const rects: Geom.RectJson[] = [];

  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (taken[j * cols + i] === 1) continue;
      const maxWidth = Math.min(1 + Math.floor(hashCell(i, j) * shadeMax), cols - i);
      const height = Math.min(1 + Math.floor(hashCell(i + 101, j + 57) * shadeMax), rows - j);
      // row by row, so whatever is free here is free below too
      let width = 1;
      while (width < maxWidth && taken[j * cols + i + width] === 0) width++;
      for (let y = j; y < j + height; y++) taken.fill(1, y * cols + i, y * cols + i + width);
      rects.push({ x: (left + i) * side, y: (top + j) * side, width: width * side, height: height * side });
    }
  }
  return rects;
}

/** Those of `shades` meeting `rect`: each a radial gradient stretched to fit, if the theme has one, and a border */
function drawShades(ct: CanvasRenderingContext2D, rect: Geom.RectJson, shades: Geom.RectJson[]) {
  const { shadeInks, shadeBorderWidth, shadeBorderInk } = deckConfig.plate;
  const met = shades.filter(
    ({ x, y, width, height }) =>
      x <= rect.x + rect.width && x + width >= rect.x && y <= rect.y + rect.height && y + height >= rect.y,
  );

  if (shadeInks !== null) {
    // over a unit square, centred so its four corners match
    const gradient = ct.createRadialGradient(0.5, 0.5, 0, 0.5, 0.5, Math.SQRT1_2);
    gradient.addColorStop(0, shadeInks[0]);
    gradient.addColorStop(Math.SQRT1_2, shadeInks[1]); // the middle of a side
    gradient.addColorStop(1, shadeInks[2]);
    for (const { x, y, width, height } of met) {
      ct.save();
      ct.translate(x, y);
      ct.scale(width, height);
      ct.fillStyle = gradient;
      ct.fillRect(0, 0, 1, 1);
      ct.restore();
    }
  }

  if (shadeBorderWidth === 0) return;
  // last, else the next rectangle's shading covers half of it
  ct.beginPath();
  for (const { x, y, width, height } of met) ct.rect(x, y, width, height);
  ct.strokeStyle = shadeBorderInk;
  ct.lineWidth = shadeBorderWidth;
  ct.stroke();
}

/**
 * Each seam straight onto its grid line, in metres, rather than from the pattern: a pattern whose
 * origin falls between pixels, as a geomorph's bounds put it, is resampled off the grid
 */
function drawSeams(ct: CanvasRenderingContext2D, rect: Geom.RectJson) {
  const { size, seamWidth, seamInk, lipWidth, lipInk } = deckConfig.plate;
  const xs: number[] = [];
  const ys: number[] = [];
  for (let x = Math.floor(rect.x / size) * size; x <= rect.x + rect.width; x += size) xs.push(x);
  for (let y = Math.floor(rect.y / size) * size; y <= rect.y + rect.height; y += size) ys.push(y);

  // one path per ink, so a crossing is not inked twice
  const band = (from: number, width: number) => {
    ct.beginPath();
    for (const x of xs) ct.rect(x + from, rect.y, width, rect.height);
    for (const y of ys) ct.rect(rect.x, y + from, rect.width, width);
  };
  band(-seamWidth / 2, seamWidth); // the groove, centred on the line
  ct.fillStyle = seamInk;
  ct.fill();
  band(seamWidth / 2, lipWidth); // its lit lip just beyond, towards the light
  ct.fillStyle = lipInk;
  ct.fill();
}

let cachedPlate: null | { key: string; pattern: CanvasPattern } = null;

/** Rebuilt whenever `deckConfig` changes, so mutating it and redrawing is all it takes */
function getPlatePattern(): CanvasPattern {
  const key = JSON.stringify([deckConfig.plate, deckConfig.rivet]);
  if (cachedPlate === null || cachedPlate.key !== key) {
    cachedPlate = { key, pattern: createPlatePattern() };
  }
  // the pattern canvas is in PIXELS whilst `ct` is in metres
  cachedPlate.pattern.setTransform(new DOMMatrix().scaleSelf(1 / worldToCanvas, 1 / worldToCanvas));
  return cachedPlate.pattern;
}

function createPlatePattern(): CanvasPattern {
  const { plate, rivet } = deckConfig;
  const side = Math.max(1, Math.round(plate.size * worldToCanvas));
  const canvas = document.createElement("canvas");
  canvas.width = side;
  canvas.height = side;
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;

  // the seams are `drawSeams`', and the shading `drawShades`': only the rivets are patterned
  if (rivet.shown === true) {
    const radius = rivet.radius * worldToCanvas;
    const inset = rivet.inset * worldToCanvas;
    /** One rivet per plate corner: inset from each plate's edges, along either axis */
    const at = [inset, side - inset];
    for (const x of at)
      for (const y of at) {
        ctx.fillStyle = rivet.ink;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = rivet.lipInk;
        ctx.beginPath();
        ctx.arc(x - radius * 0.28, y - radius * 0.28, radius * 0.5, 0, Math.PI * 2);
        ctx.fill();
      }
  }

  return ctx.createPattern(canvas, "repeat") as CanvasPattern;
}

let basePanelCanvas: HTMLCanvasElement | null = null;

/** How strongly a door's label is drawn, against the part-transparent panel behind it */
const doorLabelAlpha = 0.9;

export function drawDoorLabelLayer(texArray: TexArray, layerIndex: number, label: string) {
  const { ct } = texArray;
  ct.clearRect(0, 0, texW, texH);
  ct.globalAlpha = doorInks[doorInksKey].panelAlpha;
  ct.drawImage((basePanelCanvas ??= drawDoorBasePanel()), 0, 0);
  ct.globalAlpha = 1;

  if (label !== "") {
    const logoY = (panels[2].y + panels[2].h / 2 + panels[3].y) / 2;
    ct.save();
    ct.translate(texW / 2, logoY);
    ct.scale(1, -1);
    ct.font = "32px sans-serif";
    ct.textAlign = "center";
    ct.textBaseline = "middle";
    // the PLATE only — the letters below get their own alpha
    ct.globalAlpha = doorLabelAlpha;

    const measured = ct.measureText(label);
    const padding = 12;
    const rw = measured.width + padding * 2;
    const rh = 36 + padding * 2;
    drawRoundedRect(ct, {
      x: -rw / 2,
      y: -rh / 2,
      width: rw,
      height: rh,
      radius: 6,
      fillStyle: doorInks[doorInksKey].plate,
      strokeStyle: "rgba(235, 235, 235, 0.34)",
      lineWidth: 3,
    });

    // white is the one value a colour-space round trip leaves alone, so the letters take it
    ct.globalAlpha = 1;
    ct.fillStyle = "#fff";
    ct.fillText(label, 0, 0);
    ct.restore();
  }

  texArray.updateIndex(layerIndex);
}

export function bootstrapInstanceColor(mesh: THREE.InstancedMesh | null) {
  if (mesh) {
    mesh.instanceColor ??= new THREE.InstancedBufferAttribute(new Float32Array(mesh.count * 3), 3);
    mesh.instanceColor.needsUpdate = true;
  }
}
