/**
 * Each gun's boxes in the right forearm's frame: `+x` up whilst aiming, `-y` out of the muzzle, the fist ending at `y` `-0.37`.
 * Model units. Drawn by `gun-model.shader.ts`, projected into the hud's icons by `gen-gun-icon`. Three-free
 */
/** Weakest first: a carrier's weapon slots go in this order */
export const gunKinds = ["phaser", "pistol", "smg", "shotgun", "rifle", "lightning"] as const;
export type GunKind = (typeof gunKinds)[number];

export const isGunKind = (name: unknown): name is GunKind => gunKinds.includes(name as GunKind);

/** How a box is coloured: `body` by its kind, `emitter` and `accent` by the beam whilst armed, `scope` shown only fitted */
export const gunParts = ["body", "dark", "metal", "wood", "accent", "emitter", "scope"] as const;
export type GunPart = (typeof gunParts)[number];

export type GunBox = {
  name: string;
  min: Vec3;
  max: Vec3;
  part: GunPart;
  /** Its shade of its part's colour */
  tone: number;
};

/** The most boxes a gun has: the shader draws this many per gun */
export const maxGunBoxes = 10;

const box = (name: string, part: GunPart, tone: number, min: Vec3, max: Vec3): GunBox => ({
  name,
  part,
  tone,
  min,
  max,
});

/** Each box named `muzzle` is where its beam leaves, from its front face */
export const gunBoxes: Record<GunKind, GunBox[]> = {
  /** A blocky sidearm, a lit strip down its side */
  phaser: [
    box("grip", "body", 0.8, [-0.085, -0.335, -0.03], [0.07, -0.255, 0.03]),
    box("butt", "body", 0.62, [-0.105, -0.345, -0.035], [-0.085, -0.245, 0.035]),
    box("body", "body", 1, [0.07, -0.43, -0.04], [0.16, -0.2, 0.04]),
    box("fin", "body", 0.75, [0.095, -0.2, -0.025], [0.15, -0.18, 0.025]),
    box("rail", "body", 1.2, [0.16, -0.4, -0.015], [0.18, -0.23, 0.015]),
    // one each side: whole, it buries the body's sides, which the icon then leaves out
    box("strip", "accent", 1, [0.095, -0.4, 0.04], [0.135, -0.24, 0.046]),
    box("strip", "accent", 1, [0.095, -0.4, -0.046], [0.135, -0.24, -0.04]),
    box("barrel", "body", 0.85, [0.0925, -0.51, -0.025], [0.1475, -0.43, 0.025]),
    box("collar", "body", 0.68, [0.08, -0.53, -0.035], [0.16, -0.51, 0.035]),
    box("muzzle", "emitter", 1, [0.095, -0.565, -0.0225], [0.145, -0.53, 0.0225]),
  ],
  /** Short: a slide over the frame, its mag base below the grip */
  pistol: [
    box("grip", "body", 0.75, [-0.09, -0.33, -0.026], [0.07, -0.26, 0.026]),
    box("base", "dark", 1, [-0.1, -0.335, -0.028], [-0.09, -0.255, 0.028]),
    box("frame", "body", 0.9, [0.07, -0.42, -0.028], [0.1, -0.23, 0.028]),
    box("guard", "body", 0.7, [0.035, -0.39, -0.01], [0.07, -0.335, 0.01]),
    box("slide", "metal", 0.75, [0.1, -0.44, -0.032], [0.16, -0.22, 0.032]),
    box("sight", "dark", 1, [0.16, -0.24, -0.02], [0.172, -0.225, 0.02]),
    box("blade", "dark", 1, [0.16, -0.43, -0.006], [0.17, -0.42, 0.006]),
    box("muzzle", "dark", 0.5, [0.112, -0.445, -0.012], [0.148, -0.44, 0.012]),
  ],
  /** Boxy, its long mag forward of the grip, a stub of stock along the forearm */
  smg: [
    box("receiver", "body", 1, [0.06, -0.5, -0.04], [0.16, -0.15, 0.04]),
    box("grip", "dark", 1.1, [-0.09, -0.33, -0.028], [0.06, -0.26, 0.028]),
    box("mag", "dark", 1, [-0.15, -0.43, -0.02], [0.06, -0.38, 0.02]),
    box("shroud", "metal", 0.6, [0.09, -0.6, -0.026], [0.15, -0.5, 0.026]),
    box("muzzle", "dark", 0.5, [0.1, -0.615, -0.016], [0.14, -0.6, 0.016]),
    box("rail", "dark", 1.2, [0.16, -0.46, -0.012], [0.18, -0.2, 0.012]),
    box("stock", "dark", 1, [0.04, -0.15, -0.034], [0.15, -0.12, 0.034]),
  ],
  /** Sawn off: a fat barrel over a wooden pump, a stub of wooden stock */
  shotgun: [
    box("receiver", "body", 1, [0.06, -0.42, -0.04], [0.155, -0.2, 0.04]),
    box("grip", "wood", 0.85, [-0.09, -0.33, -0.03], [0.06, -0.26, 0.03]),
    box("barrel", "metal", 0.8, [0.105, -0.68, -0.032], [0.165, -0.42, 0.032]),
    box("pump", "wood", 1, [0.055, -0.62, -0.038], [0.105, -0.47, 0.038]),
    box("stock", "wood", 0.9, [0.04, -0.2, -0.035], [0.15, -0.13, 0.035]),
    box("bead", "metal", 1.3, [0.165, -0.67, -0.006], [0.176, -0.66, 0.006]),
    box("muzzle", "dark", 0.5, [0.115, -0.69, -0.022], [0.155, -0.68, 0.022]),
  ],
  /** A bullpup: the mag behind the grip, a dark fore-end, a carry handle a scope fits on */
  rifle: [
    box("body", "body", 1, [0.05, -0.46, -0.042], [0.16, -0.1, 0.042]),
    box("fore", "dark", 1.15, [0.06, -0.6, -0.038], [0.15, -0.46, 0.038]),
    box("grip", "dark", 1, [-0.09, -0.33, -0.028], [0.05, -0.26, 0.028]),
    box("mag", "dark", 1.1, [-0.11, -0.23, -0.022], [0.05, -0.16, 0.022]),
    box("barrel", "metal", 0.75, [0.1, -0.72, -0.016], [0.13, -0.6, 0.016]),
    box("muzzle", "dark", 0.7, [0.095, -0.75, -0.022], [0.135, -0.72, 0.022]),
    box("post", "body", 0.9, [0.16, -0.48, -0.012], [0.22, -0.45, 0.012]),
    box("post", "body", 0.9, [0.16, -0.2, -0.012], [0.22, -0.16, 0.012]),
    box("handle", "body", 1.1, [0.2, -0.45, -0.012], [0.22, -0.2, 0.012]),
    box("scope", "scope", 1, [0.22, -0.42, -0.02], [0.26, -0.24, 0.02]),
  ],
  /** Two prongs past a coil ring, an arc lit between their tips, and a metal cell on top */
  lightning: [
    box("body", "body", 1, [0.06, -0.43, -0.042], [0.165, -0.2, 0.042]),
    box("grip", "dark", 1, [-0.09, -0.33, -0.03], [0.06, -0.26, 0.03]),
    box("cap", "dark", 1, [0.065, -0.2, -0.036], [0.16, -0.18, 0.036]),
    box("cell", "metal", 0.7, [0.165, -0.38, -0.022], [0.205, -0.24, 0.022]),
    box("core", "metal", 0.9, [0.095, -0.53, -0.024], [0.135, -0.43, 0.024]),
    box("coil", "accent", 1, [0.07, -0.505, -0.05], [0.16, -0.475, 0.05]),
    box("bar", "dark", 1, [0.07, -0.545, -0.03], [0.16, -0.53, 0.03]),
    box("prong", "metal", 1.15, [0.14, -0.68, -0.01], [0.16, -0.545, 0.01]),
    box("prong", "metal", 1.15, [0.07, -0.68, -0.01], [0.09, -0.545, 0.01]),
    box("muzzle", "emitter", 1, [0.09, -0.675, -0.006], [0.14, -0.663, 0.006]),
  ],
};

/** The guns' colours, for their shader and the hud's icons (`service/gun-icon.ts`) */
export const gunColors = {
  /** Each kind's body */
  kinds: {
    phaser: "#5f6875",
    pistol: "#3b4048",
    smg: "#434a42",
    shotgun: "#4b4f55",
    rifle: "#7a6c55",
    lightning: "#4a4560",
  } satisfies Record<GunKind, string>,
  /** Over a pale deck, bodies are lighter by this */
  paleLift: 1.3,
  dark: "#23272d",
  /** The icons' dark parts, lighter so they read against the bar */
  iconDark: "#3b4148",
  metal: "#858d97",
  wood: "#6e4b2e",
  /** The strip, or coils: dark, faintly the beam's colour whilst armed */
  accent: "#2e353f",
  /** An emitter, unarmed, and deactivated */
  emitter: "#4a525c",
  dead: "#3d7fd9",
  /** The icon's edges */
  iconEdge: "#20252b",
  /** The default beam */
  beam: "#ff8a5c",
};

/** Where the left hand steadies each kind, in the forearm's frame: the phaser's barrel, the shotgun's pump */
export const supportGrips: Record<GunKind, Vec3> = {
  phaser: [0, -0.44, 0],
  pistol: [0, -0.39, 0],
  smg: [-0.03, -0.405, 0],
  shotgun: [0.03, -0.545, 0],
  rifle: [0.02, -0.5, 0],
  lightning: [0.02, -0.49, 0],
};

/** A box's colour by its part, unlit and unarmed */
export const partColor = (kind: GunKind, part: GunPart) =>
  part === "body" ? gunColors.kinds[kind] : part === "scope" ? gunColors.dark : gunColors[part];

/** Where a gun's beam leaves: the middle of its muzzle's front face */
export const muzzleOf = (kind: GunKind) => muzzles[kind];

/** Model units a gun reaches past the phaser's muzzle, at least `0` */
export const kindReach = (kind: GunKind) => Math.max(0, muzzles.phaser[1] - muzzles[kind][1]);

/** Model units a gun is wider than the phaser either side, at least `0` */
export const kindWidth = (kind: GunKind) => Math.max(0, halfWidthOf(gunBoxes[kind]) - halfWidthOf(gunBoxes.phaser));

const muzzles = Object.fromEntries(
  gunKinds.map((kind) => {
    const tip = gunBoxes[kind].find((b) => b.name === "muzzle");
    if (tip === undefined) throw Error(`${kind}: no box named muzzle`);
    return [kind, [(tip.min[0] + tip.max[0]) / 2, tip.min[1], (tip.min[2] + tip.max[2]) / 2]];
  }),
) as Record<GunKind, Vec3>;

function halfWidthOf(boxes: GunBox[]) {
  return Math.max(...boxes.filter((b) => b.part !== "scope").map((b) => Math.max(-b.min[2], b.max[2])));
}

type Vec3 = [number, number, number];

/** One face of a box, its points anticlockwise from outside */
export type GunFace = { points: Vec3[]; normal: Vec3 };

/** A box's six faces, outward */
export function gunFaces({ min, max }: GunBox): GunFace[] {
  const at = (ix: number, iy: number, iz: number): Vec3 => [
    ix ? max[0] : min[0],
    iy ? max[1] : min[1],
    iz ? max[2] : min[2],
  ];
  const faces: [Vec3, Vec3[]][] = [
    [
      [1, 0, 0],
      [at(1, 0, 0), at(1, 1, 0), at(1, 1, 1), at(1, 0, 1)],
    ],
    [
      [-1, 0, 0],
      [at(0, 0, 0), at(0, 1, 0), at(0, 1, 1), at(0, 0, 1)],
    ],
    [
      [0, 1, 0],
      [at(0, 1, 0), at(1, 1, 0), at(1, 1, 1), at(0, 1, 1)],
    ],
    [
      [0, -1, 0],
      [at(0, 0, 0), at(1, 0, 0), at(1, 0, 1), at(0, 0, 1)],
    ],
    [
      [0, 0, 1],
      [at(0, 0, 1), at(1, 0, 1), at(1, 1, 1), at(0, 1, 1)],
    ],
    [
      [0, 0, -1],
      [at(0, 0, 0), at(1, 0, 0), at(1, 1, 0), at(0, 1, 0)],
    ],
  ];
  return faces.map(([normal, points]) => outward({ normal, points }));
}

/** Its points anticlockwise seen along `-normal` */
function outward(face: GunFace): GunFace {
  const [a, b, c] = face.points;
  const [u, v] = [b.map((x, i) => x - a[i]), c.map((x, i) => x - a[i])];
  const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  return n[0] * face.normal[0] + n[1] * face.normal[1] + n[2] * face.normal[2] >= 0
    ? face
    : { normal: face.normal, points: [...face.points].reverse() };
}
