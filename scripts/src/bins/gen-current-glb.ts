#!/usr/bin/env node

/**
 * Writes `current.glb` and `current-lazy.glb` from `current.gltf`: binary, deduped, resampled and pruned. Production loads them.
 * Run on each change of the gltf by the dev server, and on commit of one by the pre-commit hook.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path/posix";
import { gzipSync } from "node:zlib";
import { Accessor, type Animation, type Document, type Node, NodeIO, VertexLayout } from "@gltf-transform/core";
import { cloneDocument, dedup, prune, resample } from "@gltf-transform/functions";
import { isAttackClip, isLazyClip, rootBone, victimBoneOf, victimClipOf, victimRootBone } from "@npc-cli/media/clips";
import * as THREE from "three";
import { PROJECT_ROOT } from "../const.ts";

const dir = join(PROJECT_ROOT, "packages/media/src/blockbench/current");
const gltfPath = join(dir, "current.gltf");

/** Separate attributes, as the gltf has: three cannot merge an interleaved one with the label quad's */
const io = new NodeIO().setVertexLayout(VertexLayout.SEPARATE);
const doc = await io.read(gltfPath);
splitVictimClips(doc);
/** Drops keyframes their neighbours' line matches to within about 2°. The default, 1e-4, keeps 40% more for 0.2° */
const resampleTolerance = 5e-4;
await doc.transform(dedup(), resample({ tolerance: resampleTolerance }));
quantizeRotations(doc);

/** The bones and the lazy clips alone, bound to the model's skeleton by bone name */
const lazyDoc = cloneDocument(doc);
keepClips(lazyDoc, isLazyClip);
for (const node of lazyDoc.getRoot().listNodes()) node.setMesh(null).setSkin(null);
await lazyDoc.transform(prune({ keepLeaves: true }));

keepClips(doc, (name) => !isLazyClip(name));
await doc.transform(prune());

const gltf = readFileSync(gltfPath);
await writeIfChanged("current.glb", doc);
await writeIfChanged("current-lazy.glb", lazyDoc);
rmSync(join(dir, "current-scp.glb"), { force: true }); // its name before attacks were lazy too

/**
 * Each attack clip's keys of the victim rig become a clip of their own, `victimClipOf` it, on the main rig's bones.
 * It carries `extras.pairAt`, where the victim rig rests. Then the victim rig goes — see `docs/blockbench.md`
 */
function splitVictimClips(document: Document) {
  const root = document.getRoot();
  const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
  const [mainRoot, victimRoot] = [byName.get(rootBone), byName.get(victimRootBone)];
  if (mainRoot === undefined || victimRoot === undefined) return;
  /** The victim's root rests this far from the main one's, in its own frame: taken off its keys, as `pairAt` holds it */
  const [mx, my, mz] = mainRoot.getTranslation();
  const [vx, vy, vz] = victimRoot.getTranslation();
  const offset = [vx - mx, vy - my, vz - mz];
  const pairAt = pairAtOf(topOf(mainRoot), topOf(victimRoot), offset);
  for (const anim of root.listAnimations()) {
    const name = anim.getName();
    const victim = anim.listChannels().filter((c) => victimBoneOf(c.getTargetNode()?.getName() ?? "") !== null);
    if (victim.length === 0) continue;
    const half = isAttackClip(name) ? document.createAnimation(victimClipOf(name)).setExtras({ pairAt }) : null;
    if (half === null) console.warn(`[gen-current-glb] ${name}: its victim rig keys are dropped`);
    for (const channel of victim) {
      const sampler = channel.getSampler();
      anim.removeChannel(channel);
      if (sampler !== null) anim.removeSampler(sampler);
      const bone = byName.get(victimBoneOf(channel.getTargetNode()?.getName() ?? "") ?? "");
      if (half === null || sampler === null || bone === undefined) {
        channel.dispose();
        sampler?.dispose();
        continue;
      }
      if (channel.getTargetNode() === victimRoot && channel.getTargetPath() === "translation") {
        const values = sampler.getOutput()?.getArray();
        for (let i = 0; values != null && i < values.length; i++) values[i] -= offset[i % 3];
      }
      half.addChannel(channel.setTargetNode(bone)).addSampler(sampler);
    }
    if (half !== null) half.setExtras({ pairAt: foldStartTurn(half, byName.get(rootBone), pairAt) });
    if (anim.listChannels().length === 0) anim.dispose(); // e.g. a stumble, the victim's alone
  }
  const top = topOf(victimRoot);
  for (const scene of root.listScenes()) scene.removeChild(top);
  for (const node of [top, ...listDescendants(top)]) {
    node.getSkin()?.dispose();
    node.getMesh()?.dispose();
    node.dispose();
  }
}

/**
 * Where the victim rig rests in the main one's frame: glTF units, and radians about y.
 * Read from each rig's topmost node, as Blockbench writes a rig group's turn there and again on the group beneath it
 */
function pairAtOf(mainTop: Node, victimTop: Node, offset: number[]) {
  const m = new THREE.Matrix4()
    .fromArray(mainTop.getMatrix())
    .invert()
    .multiply(new THREE.Matrix4().fromArray(victimTop.getMatrix()));
  const at = new THREE.Vector3(...offset).applyMatrix4(m);
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return { x: round(at.x), z: round(at.z), turn: round(Math.atan2(m.elements[8], m.elements[10])) };
}

/**
 * `pairAt`, turned by how far `half`'s root starts turned about y, which is taken off its root's keys.
 * So a victim keyed turned from the start, e.g. side-on, is placed so
 */
function foldStartTurn(half: Animation, root: Node | undefined, pairAt: PairAt): PairAt {
  /** The root's keys by `path`, linear alone: a cubic spline's hold tangents too */
  const outputOf = (path: string) => {
    const sampler = half
      .listChannels()
      .find((c) => c.getTargetNode() === root && c.getTargetPath() === path)
      ?.getSampler();
    return sampler?.getInterpolation() === "CUBICSPLINE" ? null : sampler?.getOutput()?.getArray();
  };
  const rotations = outputOf("rotation");
  if (rotations == null || rotations.length < 4) return pairAt;
  const yaw = 2 * Math.atan2(rotations[1], rotations[3]);
  if (Math.abs(yaw) < 1e-3) return pairAt;
  const undo = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -yaw);
  const q = new THREE.Quaternion();
  for (let i = 0; i < rotations.length; i += 4) q.fromArray(rotations, i).premultiply(undo).toArray(rotations, i);
  const positions = outputOf("translation");
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  for (let i = 0; positions != null && i < positions.length; i += 3) {
    const [x, z] = [positions[i], positions[i + 2]];
    [positions[i], positions[i + 2]] = [x * c - z * s, x * s + z * c];
  }
  const turn = pairAt.turn + yaw;
  return { ...pairAt, turn: Math.round(Math.atan2(Math.sin(turn), Math.cos(turn)) * 1e4) / 1e4 };
}

/** A rig's topmost node, its mesh's */
function topOf(node: Node) {
  let top = node;
  for (let p = top.getParentNode(); p !== null; p = p.getParentNode()) top = p;
  return top;
}

function listDescendants(node: Node): Node[] {
  return node.listChildren().flatMap((child) => [child, ...listDescendants(child)]);
}

/** Disposes every other clip. Its samplers go too, else they keep their accessors */
/** Rotation keys as normalised shorts, which glTF allows: within about 0.004°, in half the bytes. three reads them back as floats */
function quantizeRotations(document: Document) {
  for (const anim of document.getRoot().listAnimations()) {
    for (const channel of anim.listChannels()) {
      const output = channel.getSampler()?.getOutput();
      if (channel.getTargetPath() !== "rotation" || output?.getComponentType() !== Accessor.ComponentType.FLOAT)
        continue;
      const floats = output.getArray() as Float32Array;
      output
        .setArray(Int16Array.from(floats, (v) => Math.round(Math.max(-1, Math.min(1, v)) * 32767)))
        .setNormalized(true);
    }
  }
}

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

/** Where the victim rig rests in the main one's frame — see `pairAtOf` */
type PairAt = ReturnType<typeof pairAtOf>;
