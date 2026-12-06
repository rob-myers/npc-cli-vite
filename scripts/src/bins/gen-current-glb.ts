#!/usr/bin/env node

/**
 * Writes `current.glb` and `current-scp.glb` from `current.gltf`: binary, deduped, resampled and pruned. Production loads them.
 * Run on each change of the gltf by the dev server, and on commit of one by the pre-commit hook.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path/posix";
import { gzipSync } from "node:zlib";
import { type Document, NodeIO, VertexLayout } from "@gltf-transform/core";
import { cloneDocument, dedup, prune, resample } from "@gltf-transform/functions";
import { isScpLazyClip } from "@npc-cli/media/clips";
import { PROJECT_ROOT } from "../const.ts";

const dir = join(PROJECT_ROOT, "packages/media/src/blockbench/current");
const gltfPath = join(dir, "current.gltf");

/** Separate attributes, as the gltf has: three cannot merge an interleaved one with the label quad's */
const io = new NodeIO().setVertexLayout(VertexLayout.SEPARATE);
const doc = await io.read(gltfPath);
/** Drops keyframes their neighbours' line matches to within about 2°. The default, 1e-4, keeps 40% more for 0.2° */
const resampleTolerance = 5e-4;
await doc.transform(dedup(), resample({ tolerance: resampleTolerance }));

/** The bones and the SCPs' lazy clips alone, bound to the model's skeleton by bone name */
const scpDoc = cloneDocument(doc);
keepClips(scpDoc, isScpLazyClip);
for (const node of scpDoc.getRoot().listNodes()) node.setMesh(null).setSkin(null);
await scpDoc.transform(prune({ keepLeaves: true }));

keepClips(doc, (name) => !isScpLazyClip(name));
await doc.transform(prune());

const gltf = readFileSync(gltfPath);
await writeIfChanged("current.glb", doc);
await writeIfChanged("current-scp.glb", scpDoc);

/** Disposes every other clip. Its samplers go too, else they keep their accessors */
function keepClips(document: Document, keep: (name: string) => boolean) {
  for (const anim of document.getRoot().listAnimations()) {
    if (keep(anim.getName())) continue;
    for (const channel of anim.listChannels()) channel.dispose();
    for (const sampler of anim.listSamplers()) sampler.dispose();
    anim.dispose();
  }
}

/** Only a changed glb is written, so neither the watcher nor the hook makes a spurious diff */
async function writeIfChanged(filename: string, document: Document) {
  const glbPath = join(dir, filename);
  const glb = Buffer.from(await io.writeBinary(document));
  if (existsSync(glbPath) && readFileSync(glbPath).equals(glb)) {
    console.log(`[gen-current-glb] ${filename} unchanged: ${kb(glb)}`);
  } else {
    writeFileSync(glbPath, glb);
    console.log(`[gen-current-glb] wrote ${filename}: ${kb(gltf)} to ${kb(glb)}`);
  }
}

function kb(buf: Buffer) {
  return `${Math.round(buf.length / 1024)}KB (${Math.round(gzipSync(buf).length / 1024)}KB gzipped)`;
}
