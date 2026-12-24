import { isAttackClip, rootBone, victimBoneOf, victimClipOf, victimRootBone } from "@npc-cli/media";
import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * Splits `current.gltf`'s paired clips as `gen-current-glb` does for the glbs, then takes the victim rig out of the scene.
 * Each victim half keys the main rig's bones, with `userData.pairAt`. A glb has no victim rig, so is left as it is.
 */
export function splitVictimClips(gltf: GLTF) {
  const victimRoot = gltf.scene.getObjectByName(victimRootBone);
  const mainRoot = gltf.scene.getObjectByName(rootBone);
  if (victimRoot === undefined || mainRoot === undefined) return;
  /** The victim's root rests this far from the main one's, in its own frame: taken off its keys, as `pairAt` holds it */
  const offset = victimRoot.position.clone().sub(mainRoot.position);
  const pairAt = pairAtOf(topOf(gltf, mainRoot), topOf(gltf, victimRoot), offset);
  for (const clip of gltf.animations.slice()) {
    const victim = clip.tracks.filter((t) => victimBoneOf(nodeOf(t.name)) !== null);
    if (victim.length === 0) continue;
    clip.tracks = clip.tracks.filter((t) => !victim.includes(t));
    if (!isAttackClip(clip.name)) {
      console.warn(`[victim-clips] ${clip.name}: its victim rig keys are dropped`);
      continue;
    }
    for (const t of victim) {
      if (t.name === `${victimRootBone}.position`) {
        for (let i = 0; i < t.values.length; i++) t.values[i] -= offset.getComponent(i % 3);
      }
      t.name = `${victimBoneOf(nodeOf(t.name))}${t.name.slice(nodeOf(t.name).length)}`;
    }
    const half = new THREE.AnimationClip(victimClipOf(clip.name), clip.duration, victim);
    half.userData = { pairAt: foldStartTurn(half, pairAt) };
    gltf.animations.push(half);
    if (clip.tracks.length === 0) gltf.animations.splice(gltf.animations.indexOf(clip), 1); // e.g. a stumble
  }
  topOf(gltf, victimRoot).removeFromParent();
}

/**
 * Where the victim rig rests in the main one's frame: glTF units, and radians about y.
 * Read from each rig's topmost node, as Blockbench writes a rig group's turn there and again on the group beneath it
 */
function pairAtOf(mainTop: THREE.Object3D, victimTop: THREE.Object3D, offset: THREE.Vector3): PairAt {
  mainTop.updateMatrix();
  victimTop.updateMatrix();
  const m = mainTop.matrix.clone().invert().multiply(victimTop.matrix);
  const at = offset.clone().applyMatrix4(m);
  const round = (v: number) => Math.round(v * 1e4) / 1e4;
  return { x: round(at.x), z: round(at.z), turn: round(Math.atan2(m.elements[8], m.elements[10])) };
}

/**
 * `pairAt`, turned by how far `half`'s root starts turned about y, which is taken off its root's keys.
 * So a victim keyed turned from the start, e.g. side-on, is placed so
 */
function foldStartTurn(half: THREE.AnimationClip, pairAt: PairAt): PairAt {
  const rotations = half.tracks.find((t) => t.name === `${rootBone}.quaternion`);
  if (rotations === undefined || rotations.values.length !== rotations.times.length * 4) return pairAt; // linear alone
  const yaw = 2 * Math.atan2(rotations.values[1], rotations.values[3]);
  if (Math.abs(yaw) < 1e-3) return pairAt;
  const undo = new THREE.Quaternion().setFromAxisAngle(yAxis, -yaw);
  for (let i = 0; i < rotations.values.length; i += 4)
    tmpQuat.fromArray(rotations.values, i).premultiply(undo).toArray(rotations.values, i);
  const positions = half.tracks.find((t) => t.name === `${rootBone}.position`);
  const [c, s] = [Math.cos(yaw), Math.sin(yaw)];
  for (let i = 0; positions !== undefined && i < positions.values.length; i += 3) {
    const [x, z] = [positions.values[i], positions.values[i + 2]];
    [positions.values[i], positions.values[i + 2]] = [x * c - z * s, x * s + z * c];
  }
  const turn = pairAt.turn + yaw;
  return { ...pairAt, turn: Math.round(Math.atan2(Math.sin(turn), Math.cos(turn)) * 1e4) / 1e4 };
}

/** A rig's topmost node, beneath the scene */
function topOf(gltf: GLTF, node: THREE.Object3D) {
  let top = node;
  while (top.parent !== null && top.parent !== gltf.scene) top = top.parent;
  return top;
}

/** The node a track keys, e.g. `victim_head` of `victim_head.quaternion` */
function nodeOf(trackName: string) {
  return trackName.slice(0, trackName.lastIndexOf("."));
}

const yAxis = new THREE.Vector3(0, 1, 0);
const tmpQuat = new THREE.Quaternion();

/** A victim clip's `userData.pairAt` — see `splitVictimClips` */
export type PairAt = { x: number; z: number; turn: number };
