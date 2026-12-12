#!/usr/bin/env node

/**
 * Writes `public/fx/nerves.svg`, the drawing scp-610's `nerves` effect bakes from (`docs/npc-fx.md`):
 * nerves and the limbs' flesh, in the 64px skin layout at 4 units a pixel, each part again in its overlay's place.
 * ```sh
 * gen-nerves-svg
 * ```
 */

import fs from "node:fs";
import path from "node:path";
import { PROJECT_ROOT } from "../const.ts";

const OUT_PATH = path.join(PROJECT_ROOT, "packages/app/public/fx/nerves.svg");
/** Svg units per skin pixel */
const S = 4;
const colors = {
  sheath: "#5a0610",
  core: "#e8323c",
  flesh: "#b8545c",
  striation: "#e0948c",
};

type Pt = [number, number];
type Group = "head" | "torso" | "rarm" | "larm" | "rleg" | "lleg";

/** Each part's clip rect in skin pixels, and where its overlay sits relative to it */
const regions: Record<Group, { rect: [number, number, number, number]; overlay: Pt }> = {
  head: { rect: [0, 8, 32, 8], overlay: [32, 0] },
  torso: { rect: [16, 20, 24, 12], overlay: [0, 16] },
  rarm: { rect: [40, 16, 16, 16], overlay: [0, 16] },
  rleg: { rect: [0, 20, 16, 12], overlay: [0, 16] },
  lleg: { rect: [16, 52, 16, 12], overlay: [-16, 0] },
  larm: { rect: [32, 48, 16, 16], overlay: [16, 0] },
};

const nerves = new Map<Group, { d: string; w: number }[]>();
/** Svg elements drawn under each part's nerves */
const flesh = new Map<Group, string[]>();

const pathOf = (pts: Pt[], closed = false) =>
  `M${pts.map(([x, y]) => `${(x * S).toFixed(1)},${(y * S).toFixed(1)}`).join(" L")}${closed ? " Z" : ""}`;

/** Points from flat coordinates, `x, y, x, y…` */
const pts = (...xy: number[]): Pt[] => Array.from({ length: xy.length / 2 }, (_, i) => [xy[2 * i], xy[2 * i + 1]]);

function add(group: Group, pts: Pt[], w: number) {
  nerves.set(group, [...(nerves.get(group) ?? []), { d: pathOf(pts), w }]);
}

function addFlesh(group: Group, el: string) {
  flesh.set(group, [...(flesh.get(group) ?? []), el]);
}

/** A line from one point to another, waving across its run `k` half waves */
function wavy(x0: number, y0: number, x1: number, y1: number, amp: number, k: number, phase = 0, n = 24): Pt[] {
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = i / n;
    const off = amp * Math.sin(t * Math.PI * k + phase);
    const vertical = Math.abs(y1 - y0) > Math.abs(x1 - x0);
    return [x0 + (x1 - x0) * t + (vertical ? off : 0), y0 + (y1 - y0) * t + (vertical ? 0 : off)];
  });
}

/** `pts` split where they wrap round a strip of faces, e.g. the torso's, each piece drawn apart */
function splitWraps(pts: Pt[]) {
  const pieces: Pt[][] = [[]];
  for (const p of pts) {
    const piece = pieces[pieces.length - 1];
    if (piece.length > 0 && Math.abs(p[0] - piece[piece.length - 1][0]) > 4) pieces.push([p]);
    else piece.push(p);
  }
  return pieces;
}

//#region torso: x 16..40 y 20..32 (right side, front, left side, back), the spine at x 36

const wrapX = (d: number) => {
  const x = 36 + d;
  return x >= 40 ? x - 24 : x < 16 ? x + 24 : x;
};

for (const [k, y0] of [21, 22.8, 24.6, 26.4, 28.2].entries())
  for (const side of [1, -1]) {
    const reach = 10.2 - 0.4 * k;
    const pts = Array.from({ length: 61 }, (_, i): Pt => {
      const d = (reach * i) / 60;
      return [wrapX(side * d), y0 + 1.6 * (d / 12) ** 1.4 + 0.25 * Math.sin(d * 0.9 + k * 1.3 + side)];
    });
    for (const piece of splitWraps(pts)) add("torso", piece, 0.32);
  }

// the spine, splitting into the sciatic nerves
add("torso", wavy(36, 20, 36, 30.2, 0.15, 3), 0.85);
add("torso", pts(36, 30, 35.2, 31, 34, 32), 0.6);
add("torso", pts(36, 30, 36.8, 31, 38, 32), 0.6);
// lumbar nerves on the front, down into the legs
add("torso", wavy(23.2, 27.5, 22, 32, 0.2, 2), 0.45);
add("torso", wavy(24.8, 27.5, 26, 32, 0.2, 2, 1), 0.45);
// the brachial plexus out to the arms
add("torso", pts(36, 20.6, 38.5, 20.4, 40, 20.2), 0.45);
add("torso", pts(16, 20.2, 17.5, 20.5, 19, 20.9), 0.45);
add("torso", pts(36, 20.6, 33.5, 20.4, 32, 20.2, 30, 20.5, 29, 20.9), 0.45);

//#endregion

//#region limbs: four faces 4px wide from x0, y0 to y0 + 12

/** Faces by x offset: right limbs outer, front, inner, back; left limbs inner, front, outer, back */
type Faces = { outer: number; front: number; inner: number; back: number };

function leg(g: Group, x0: number, y0: number, f: Faces) {
  add(g, wavy(x0 + f.back, y0, x0 + f.back - 0.3, y0 + 12, 0.35, 2.5), 0.6); // sciatic
  add(g, wavy(x0 + f.front, y0, x0 + f.front + 0.2, y0 + 12, 0.3, 3, 0.7), 0.45);
  add(g, wavy(x0 + f.outer, y0 + 1, x0 + f.outer, y0 + 12, 0.3, 2, 2), 0.3);
  add(g, wavy(x0 + f.inner, y0 + 2, x0 + f.inner, y0 + 12, 0.3, 2.5, 1.2), 0.3);
  for (const yb of [4.5, 8.5]) {
    add(g, pts(x0 + f.back, y0 + yb, x0 + f.back + 1.4, y0 + yb + 1.2), 0.28);
    add(g, pts(x0 + f.front, y0 + yb + 1, x0 + f.front - 1.3, y0 + yb + 2.2), 0.28);
  }
}

function arm(g: Group, x0: number, y0: number, f: Faces) {
  add(g, wavy(x0 + f.front, y0, x0 + f.front + 0.3, y0 + 12, 0.3, 2.5), 0.45); // median
  add(g, wavy(x0 + f.inner, y0, x0 + f.inner, y0 + 12, 0.3, 2, 1), 0.4); // ulnar
  add(g, wavy(x0 + f.outer, y0, x0 + f.outer - 0.2, y0 + 12, 0.3, 3, 2), 0.4); // radial
  add(g, wavy(x0 + f.back, y0 + 2, x0 + f.back, y0 + 10, 0.3, 2), 0.28);
  for (const yb of [5, 9]) {
    add(g, pts(x0 + f.front, y0 + yb, x0 + f.front + 1.3, y0 + yb + 1.4), 0.26);
    add(g, pts(x0 + f.outer, y0 + yb - 1, x0 + f.outer - 1.2, y0 + yb + 0.4), 0.26);
  }
}

const right: Faces = { outer: 2, front: 6, inner: 10, back: 14 };
const left: Faces = { outer: 10, front: 6, inner: 2, back: 14 };
leg("rleg", 0, 20, right);
leg("lleg", 16, 52, left);
arm("rarm", 40, 20, right);
arm("larm", 32, 52, left);

/** A muscle down a limb face: a lens `half` wide about `cx`, with striations */
function bundle(g: Group, cx: number, y0: number, y1: number, half: number, k: number) {
  const n = 16;
  const side = (sign: number, f: number) =>
    Array.from(
      { length: n + 1 },
      (_, i): Pt => [
        cx + sign * half * Math.sin((Math.PI * i) / n) ** 0.7 + 0.15 * Math.sin(i * f + k),
        y0 + ((y1 - y0) * i) / n,
      ],
    );
  const d = pathOf([...side(-1, 1.7), ...side(1, 1.3).reverse()], true);
  addFlesh(
    g,
    `<path d="${d}" fill="${colors.flesh}" stroke="${colors.sheath}" stroke-width="${(0.3 * S).toFixed(2)}"/>`,
  );
  for (const j of [-0.65, -0.25, 0.15, 0.55]) {
    const sx = cx + j * half;
    const pts = Array.from(
      { length: 7 },
      (_, i): Pt => [sx + 0.15 * Math.sin(i + k), y0 + 1 + ((y1 - y0 - 2) * i) / 6],
    );
    addFlesh(
      g,
      `<path d="${pathOf(pts)}" fill="none" stroke="${colors.striation}" stroke-width="${(0.22 * S).toFixed(2)}" stroke-linecap="round"/>`,
    );
  }
}

/** A rect with ragged top and bottom edges */
function ragged(x0: number, y0: number, x1: number, y1: number, bite: number, k: number) {
  const n = 24;
  const edge = (y: number, sign: number, f: number, phase: number) =>
    Array.from(
      { length: n + 1 },
      (_, i): Pt => [x0 + ((x1 - x0) * i) / n, y + sign * bite * (0.5 + 0.5 * Math.sin(i * f + phase))],
    );
  return pathOf([...edge(y0, 1, 1.9, k), ...edge(y1, -1, 2.3, k + 1).reverse()], true);
}

/**
 * Limbs of flesh: a ragged fill from `from` pixels down, a muscle down each face per half, and an arm's cap.
 * The right arm and left leg run on up onto the body. The others stop short of it.
 */
const limbs: { g: Group; x0: number; y0: number; from: number; cap?: Pt }[] = [
  { g: "rarm", x0: 40, y0: 20, from: -1, cap: [44, 16] },
  { g: "larm", x0: 32, y0: 52, from: 3.5 },
  { g: "rleg", x0: 0, y0: 20, from: 3.5 },
  { g: "lleg", x0: 16, y0: 52, from: -1 },
];
for (const { g, x0, y0, from, cap } of limbs) {
  addFlesh(g, `<path d="${ragged(x0, y0 + from, x0 + 16, y0 + 11.6, 0.9, x0)}" fill="${colors.flesh}"/>`);
  if (cap !== undefined) {
    const d = ragged(cap[0] + 0.4, cap[1] + 0.4, cap[0] + 3.6, cap[1] + 3.8, 0.6, x0 + 1);
    addFlesh(
      g,
      `<path d="${d}" fill="${colors.flesh}" stroke="${colors.sheath}" stroke-width="${(0.25 * S).toFixed(2)}"/>`,
    );
  }
  for (let f = 0; f < 4; f++) {
    const cx = x0 + f * 4 + 2;
    bundle(g, cx, y0 + Math.max(0.4, from + 0.4), y0 + 6.5, 1.85, f);
    bundle(g, cx + 0.15, y0 + 6.1, y0 + 11.4, 1.7, f + 2);
  }
}

/**
 * Flesh on the body beside the right arm and left leg, as torso x ranges (wrapping 40 to 16).
 * The right shoulder is the right side, the front's right half and the back's; the left hip likewise
 */
const onBody: { xs: [number, number][]; y0: number; y1: number }[] = [
  { xs: pts(16, 24, 35.5, 40), y0: 19, y1: 23.6 },
  { xs: pts(24, 36), y0: 28, y1: 33 },
];
for (const [k, { xs, y0, y1 }] of onBody.entries())
  for (const [x0, x1] of xs)
    addFlesh("torso", `<path d="${ragged(x0, y0, x1, y1, 1.1, k * 3 + x0)}" fill="${colors.flesh}"/>`);

//#endregion

//#region head: x 0..32 y 8..16 (right, front, left, back), the spine up into the skull and nerves round it

add("head", wavy(28, 16, 28, 11.5, 0.15, 2), 0.7);
for (const [side, ys] of [
  [1, [13.2, 14.6]],
  [-1, [12.4, 14]],
] as const)
  for (const [j, y] of ys.entries()) {
    const pts = Array.from({ length: 41 }, (_, i): Pt => {
      const d = (14 * i) / 40;
      const x = 28 + side * d;
      return [x >= 32 ? x - 32 : x < 0 ? x + 32 : x, y + 0.5 * Math.sin(d * 0.7 + j) + (j ? 0.08 * d : -0.05 * d)];
    });
    for (const piece of splitWraps(pts)) add("head", piece, 0.3);
  }

//#endregion

const groups = Object.keys(regions) as Group[];
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 256 256" width="256" height="256">',
  "<!-- scp-610 nerves in the 64px skin layout, 4 units a pixel: dark sheath, bright core, flesh (green over 0.25) on the limbs, the right arm and left leg onto the body. Generated by gen-nerves-svg. -->",
  "<defs>",
  ...groups.map((g) => {
    const [x, y, w, h] = regions[g].rect;
    return `<clipPath id="clip-${g}"><rect x="${x * S}" y="${y * S}" width="${w * S}" height="${h * S}"/></clipPath>`;
  }),
  ...groups.flatMap((g) => [
    `<g id="${g}" fill="none" stroke-linecap="round" stroke-linejoin="round">`,
    ...(flesh.get(g) ?? []),
    ...(nerves.get(g) ?? []).map(
      ({ d, w }) => `<path d="${d}" stroke="${colors.sheath}" stroke-width="${((w + 0.35) * S).toFixed(2)}"/>`,
    ),
    ...(nerves.get(g) ?? []).map(
      ({ d, w }) => `<path d="${d}" stroke="${colors.core}" stroke-width="${(w * S * 0.55).toFixed(2)}"/>`,
    ),
    "</g>",
  ]),
  "</defs>",
  ...groups.flatMap((g) => {
    const [ox, oy] = regions[g].overlay;
    const use = `<use href="#${g}" clip-path="url(#clip-${g})"/>`;
    return [use, `<g transform="translate(${ox * S} ${oy * S})">${use}</g>`];
  }),
  "</svg>",
];

fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
fs.writeFileSync(OUT_PATH, `${svg.join("\n")}\n`);
console.info(`wrote ${path.relative(PROJECT_ROOT, OUT_PATH)}`);
