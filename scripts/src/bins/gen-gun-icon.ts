#!/usr/bin/env node

/**
 * Draws the hud's gun icons (`service/gun-icon.ts`) to a png: a row each, the phaser bare and each other kind sleeved,
 * put away and armed.
 * ```sh
 * gen-gun-icon --png /tmp/gun-icon.png
 * ```
 */

import { parseArgs } from "node:util";
import { gunIconConfig, gunIconKeys, gunIcons } from "@npc-cli/ui__world/gun-icon";
import { gunColors } from "@npc-cli/ui__world/gun-model";
import { Canvas, Path2D } from "skia-canvas";

const { values: opts } = parseArgs({ options: { png: { type: "string" } } });
if (opts.png === undefined) throw Error("expected --png {file}");

const { size, edgeWidth, attachEdgeWidth } = gunIconConfig;
const zoom = 8;
const canvas = new Canvas(2 * size * zoom, gunIconKeys.length * size * zoom);
const ctx = canvas.getContext("2d");
ctx.fillStyle = "#1b1f26";
ctx.fillRect(0, 0, canvas.width, canvas.height);
for (const [row, key] of gunIconKeys.entries())
  [false, true].forEach((armed, i) => {
    const { faces, beam } = gunIcons[key];
    ctx.save();
    ctx.scale(zoom, zoom);
    ctx.translate(i * size, row * size);
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const face of faces) {
      ctx.fillStyle = "fill" in face ? face.fill : armed ? face.armed : face.off;
      ctx.fill(new Path2D(face.d));
      ctx.strokeStyle = face.attached ? gunColors.attachEdge : gunColors.iconEdge;
      ctx.lineWidth = face.attached ? attachEdgeWidth : edgeWidth;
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
