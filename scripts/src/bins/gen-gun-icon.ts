#!/usr/bin/env node

/**
 * Draws the hud's gun icons (`service/gun-icon.ts`) to a png: a row per kind, put away, armed and stowed.
 * With `--decor`, writes each kind's decor svg too, bar the phaser's own: side-on in a case, as one lying about.
 * Then `gen-decor-sheets`.
 * ```sh
 * gen-gun-icon --png /tmp/gun-icon.png
 * gen-gun-icon --decor packages/media/src/decor
 * ```
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { gunIconConfig, gunIconKeys, gunIcons, gunStowedIcons } from "@npc-cli/ui__world/gun-icon";
import { type GunKind, gunBoxes, gunColors, gunKinds, partColor } from "@npc-cli/ui__world/gun-model";
import { Canvas, Path2D } from "skia-canvas";

/** viewBox px per model unit, as `phaser.svg` draws its gun; and the room round a gun to its case's edge */
const [pxPerUnit, pad] = [288, 25];
/** Lighter than the icon's edges, so dark parts read against the case */
const decorEdge = "#4a5361";

const { values: opts } = parseArgs({ options: { png: { type: "string" }, decor: { type: "string" } } });
if (opts.png === undefined && opts.decor === undefined) throw Error("expected --png {file} or --decor {dir}");

if (opts.png !== undefined) {
  const { size, edgeWidth } = gunIconConfig;
  const zoom = 8;
  const canvas = new Canvas(3 * size * zoom, gunIconKeys.length * size * zoom);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#1b1f26";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  for (const [row, key] of gunIconKeys.entries())
    [false, true, false].forEach((armed, i) => {
      const { beam } = gunIcons[key];
      const { faces } = i === 2 ? gunStowedIcons[key] : gunIcons[key];
      ctx.save();
      ctx.scale(zoom, zoom);
      ctx.translate(i * size, row * size);
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      // stroked thick beneath the faces, so only its outer edge shows
      ctx.strokeStyle = gunIconConfig.outline;
      ctx.lineWidth = gunIconConfig.outlineWidth;
      for (const face of faces) ctx.stroke(new Path2D(face.d));
      for (const face of faces) {
        ctx.fillStyle = "fill" in face ? face.fill : armed ? face.armed : face.off;
        ctx.fill(new Path2D(face.d));
        ctx.strokeStyle = gunColors.iconEdge;
        ctx.lineWidth = edgeWidth;
        ctx.stroke(new Path2D(face.edges));
      }
      if (armed) {
        ctx.strokeStyle = gunColors.beam;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(beam.from.x, beam.from.y);
        ctx.lineTo(beam.to.x, beam.to.y);
        ctx.stroke();
      }
      ctx.restore();
    });
  await canvas.toFile(opts.png);
  console.log(`wrote ${opts.png}`);
}

if (opts.decor !== undefined)
  for (const kind of gunKinds.filter((k) => k !== "phaser")) {
    const file = path.join(opts.decor, `${kind}.svg`);
    fs.writeFileSync(file, decorSvg(kind));
    console.log(`wrote ${file}`);
  }

/** Side-on, its muzzle right, on a case as `phaser.svg` draws one: at its scale, so a case fits its gun */
function decorSvg(kind: GunKind) {
  const boxes = gunBoxes[kind].filter((b) => b.part !== "scope");
  /** viewBox px from forward `-y` and up `x` */
  const at = (y: number, x: number) => [-y * pxPerUnit, -x * pxPerUnit];
  const [xs, ys] = [boxes.flatMap((b) => [-b.max[1], -b.min[1]]), boxes.flatMap((b) => [-b.max[0], -b.min[0]])];
  const [minX, maxX, minY, maxY] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const [w, h] = [Math.ceil((maxX - minX) * pxPerUnit + 2 * pad), Math.ceil((maxY - minY) * pxPerUnit + 2 * pad)];
  const [dx, dy] = [pad - minX * pxPerUnit, pad - minY * pxPerUnit];
  const fmt = (v: number) => Math.round(v * 10) / 10;
  const rects = [...boxes]
    .sort((a, b) => a.max[2] - b.max[2]) // the farther side first
    .map((b) => {
      const [x0, y0] = at(b.max[1], b.max[0]);
      const [x1, y1] = at(b.min[1], b.min[0]);
      const fill = shade(partColor(kind, b.part), b.tone);
      return `    <rect x="${fmt(x0 + dx)}" y="${fmt(y0 + dy)}" width="${fmt(x1 - x0)}" height="${fmt(y1 - y0)}" fill="${fill}" stroke="${decorEdge}" stroke-width="2" stroke-linejoin="round"/>`;
    });
  const [cx, inset] = [w / 2, 11];
  return `<?xml version="1.0" encoding="utf-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${fmt(w / 10)}" height="${fmt(h / 10)}">
  <g>
    <title>px-per-tile=768</title>
    <rect x="2" y="2" width="${w - 4}" height="${h - 4}" rx="7" fill="#232a33" stroke="#0e1319" stroke-width="4"/>
    <rect x="${2 + inset}" y="${2 + inset}" width="${w - 4 - 2 * inset}" height="${h - 4 - 2 * inset}" rx="4" fill="#151a21" stroke="#39424e" stroke-width="2"/>
    <path d="M${cx - 10} 2V13M${cx + 10} 2V13M${cx - 10} ${h - 13}V${h - 2}M${cx + 10} ${h - 13}V${h - 2}" stroke="#4d5866" stroke-width="3"/>
${rects.join("\n")}
  </g>
</svg>
`;
}

function shade(hex: string, k: number) {
  const c = [1, 3, 5].map((i) => Math.round(Math.min(255, Number.parseInt(hex.slice(i, i + 2), 16) * k)));
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
