// Shared with the Blockbench plugin `npc-preview`, so it imports nothing.

/** An npc's body shape from their skin's meta: each `1` unless shaped, `stoop` `0` */
export type BodyShape = {
  limbs?: number;
  legs?: number;
  body?: number;
  headDepth?: number;
  /** Scale of each limb's far end, and half as much of the hips */
  taper?: number;
  /** Scale of each arm's far end, else `taper` */
  armTaper?: number;
  /** Size of the head about its base, kept in proportion however tall they are drawn */
  head?: number;
  /** Scale of the head's top, narrowing it from its base, e.g. a hood */
  headTop?: number;
  /** How tall they are drawn: the mesh's vertical scale, which a scaled head undoes */
  height?: number;
  /** Forward lean of the upper body, as a share of its height */
  stoop?: number;
};

/** The size a skin's meta sets: `scale` across, at most `1`, and `height` times that upright */
export function skinSizeOf(meta: Record<string, unknown>) {
  const width = Math.min(1, typeof meta.scale === "number" ? meta.scale : 1);
  return { width, height: width * (typeof meta.height === "number" ? meta.height : 1) };
}

/** The body shape a skin's meta sets: its numbers alone, the rest left to `fullBodyShape` */
export function bodyShapeOf(meta: Record<string, unknown>): BodyShape {
  return Object.fromEntries(bodyShapeKeys.flatMap((k) => (typeof meta[k] === "number" ? [[k, meta[k]]] : [])));
}

/** Every field of `shape`, defaults filled in */
export function fullBodyShape(shape: BodyShape): Required<BodyShape> {
  const { limbs = 1, taper = 1, head = 1 } = shape;
  return {
    limbs,
    legs: shape.legs ?? limbs,
    body: shape.body ?? 1,
    headDepth: shape.headDepth ?? 1,
    taper,
    armTaper: shape.armTaper ?? taper,
    head,
    headTop: shape.headTop ?? 1,
    stoop: shape.stoop ?? 0,
    /** Only a scaled head undoes the height, so a cache need not key on it otherwise */
    height: head === 1 ? 1 : (shape.height ?? 1),
  };
}

/** Whether `full` leaves the body as modelled */
export function isPlainShape(full: Required<BodyShape>) {
  return Object.entries(full).every(([k, v]) => v === (k === "stoop" ? 0 : 1));
}

/**
 * Positions shaped from `from`, the bind pose, each vertex of the bone named in `joints`.
 * Each limb is `limbs` of its width about its own axis, the torso `body`, and the legs `legs`.
 * The chest narrows half as much, and the arms stay put. The head is `headDepth` as deep, its face kept.
 * Then `taper` narrows each limb toward its end, `head` scales the head, and `stoop` leans the torso forward.
 * The arms and head move with it by their bones, as `shifts` says. `jointAt` gives each joint in the bind pose.
 */
export function shapePositions(
  from: Float32Array,
  joints: string[],
  { limbs, legs, body, headDepth, taper, armTaper, head: headScale, headTop, stoop, height }: Required<BodyShape>,
  jointAt: Record<string, ArrayLike<number>>,
): ShapedBody {
  const out = from.slice();
  const set = (i: number, x: number, y: number, z: number) => out.set([x, y, z], 3 * i);
  const count = from.length / 3;
  const limbOf = new Map(limbJoints.flatMap((names, limb) => names.map((name) => [name, limb] as const)));
  /** The upper joint of each limb, e.g. a thigh */
  const upperJoints = new Set(limbJoints.map(([name]) => name));
  const torsoOf = new Set(torsoJoints);
  const byLimb = limbJoints.map(() => [] as number[]);
  /** The upper joint's vertices alone fix a limb's axis: a foot reaches further forward */
  const upper = limbJoints.map(() => [] as number[]);
  const torso: number[] = [];
  const heads: number[] = [];
  /** The chest's own scale, so the shoulders stay broad */
  const shoulders = (1 + body) / 2;
  const scaleOf: number[] = [];
  for (let i = 0; i < count; i++) {
    const joint = joints[i];
    const limb = limbOf.get(joint);
    if (limb !== undefined) {
      byLimb[limb].push(i);
      if (upperJoints.has(joint)) upper[limb].push(i);
    } else if (joint === "head") {
      heads.push(i);
    } else if (torsoOf.has(joint)) {
      torso.push(i);
      scaleOf[i] = joint === "chest" ? shoulders : body;
    }
  }
  /** `[least, most]` of `verts` along `axis`, in `of` (the bind pose unless given) */
  const span = (verts: number[], axis: number, of = from) => {
    const vs = verts.map((i) => of[3 * i + axis]);
    return [Math.min(...vs), Math.max(...vs)];
  };
  const centre = (verts: number[], axis: number, of = from) => {
    const [lo, hi] = span(verts, axis, of);
    return (lo + hi) / 2;
  };
  /** Scale at height `y` of a part spanning `[lo, hi]`: `1` at its top, `end` at its foot */
  const tapered = (y: number, [lo, hi]: number[], end: number) => 1 + ((end - 1) * (hi - y)) / (hi - lo || 1);
  const torsoZ = centre(torso, 2);
  const torsoHalf = Math.max(...torso.map((i) => Math.abs(from[3 * i])));
  const torsoY = span(torso, 1);
  for (const i of torso) {
    const k = scaleOf[i] * tapered(from[3 * i + 1], torsoY, (1 + taper) / 2);
    set(i, from[3 * i] * k, from[3 * i + 1], torsoZ + (from[3 * i + 2] - torsoZ) * k);
  }
  for (const [limb, verts] of byLimb.entries()) {
    const cx = centre(upper[limb], 0);
    const cz = centre(upper[limb], 2);
    /** A leg stays under the narrower hips, and an arm keeps its axis, a little away from the chest */
    const toX = Math.abs(cx) < torsoHalf ? cx * body : cx;
    /** `limbJoints` lists the arms, then the legs */
    const width = limb < 2 ? limbs : legs;
    const end = limb < 2 ? armTaper : taper;
    const limbY = span(verts, 1);
    for (const i of verts) {
      const k = width * tapered(from[3 * i + 1], limbY, end);
      set(i, toX + (from[3 * i] - cx) * k, from[3 * i + 1], cz + (from[3 * i + 2] - cz) * k);
    }
  }
  /** The face is at the head's least z, so it stays as the back comes in */
  const faceZ = Math.min(...heads.map((i) => from[3 * i + 2]));
  for (const i of heads) out[3 * i + 2] = faceZ + (from[3 * i + 2] - faceZ) * headDepth;
  /** The head grows from the middle of its base, the neck */
  const [hx, hz] = [centre(heads, 0, out), centre(heads, 2, out)];
  const headY = span(heads, 1, out);
  const hy = headY[0];
  for (const i of heads) {
    /** Narrower toward the top, as `headTop` asks */
    const k = headScale * (1 + ((headTop - 1) * (out[3 * i + 1] - hy)) / (headY[1] - hy || 1));
    set(
      i,
      hx + (out[3 * i] - hx) * k,
      hy + ((out[3 * i + 1] - hy) * headScale) / height,
      hz + (out[3 * i + 2] - hz) * k,
    );
  }
  const shifts: JointShifts = {};
  if (stoop !== 0) {
    /** Above the waist, the torso leans forward (to `-z`) and down */
    const waist = torsoY[0] + (torsoY[1] - torsoY[0]) * 0.35;
    const top = Math.max(...heads.map((i) => out[3 * i + 1]));
    const lean = (y: number) => Math.max(0, Math.min(1, (y - waist) / (top - waist))) * stoop * (top - waist);
    const shift = (i: number, d: number) => {
      out[3 * i + 1] -= d * 0.35;
      out[3 * i + 2] -= d;
    };
    for (const i of torso) shift(i, lean(out[3 * i + 1]));
    /** Moving the joints, not the vertices, keeps an elbow or neck whole as it bends */
    for (const name of stoopedJoints) {
      const d = lean(jointAt[name]?.[1] ?? waist);
      if (d !== 0) shifts[name] = [0, -d * 0.35, -d];
    }
    /** The head bone carries the neck's lean, its vertices only the rest */
    const neck = lean(jointAt.head?.[1] ?? waist);
    for (const i of heads) shift(i, lean(out[3 * i + 1]) - neck);
  }
  return { positions: out, shifts };
}

/** Each bone moved by `stoop`, by name: its offset in the bind pose's frame */
export type JointShifts = Record<string, [number, number, number]>;

/** A body shape's bind positions, and how far its stoop moves some bones */
export type ShapedBody = { positions: Float32Array; shifts: JointShifts };

/** The bones a stoop moves, with all below them */
const stoopedJoints = ["rightarm", "leftarm", "head"];

/** The torso's joints, which narrow about the body's axis */
const torsoJoints = ["hips", "stomach", "chest"];

/** Each limb's joints: an arm, then a leg, whose vertices narrow about one axis */
const limbJoints = [
  ["rightarm", "rightforearm"],
  ["leftarm", "leftforearm"],
  ["rightthigh", "rightshin", "rightfoot"],
  ["leftthigh", "leftshin", "leftfoot"],
];

/** Every `BodyShape` field, read from a skin's meta by `bodyShapeOf` */
const bodyShapeKeys = [
  "limbs",
  "legs",
  "body",
  "headDepth",
  "taper",
  "armTaper",
  "head",
  "headTop",
  "height",
  "stoop",
] as const satisfies (keyof BodyShape)[];
