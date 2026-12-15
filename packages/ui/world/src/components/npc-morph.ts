import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { npcScale } from "../const.npc";
import { type BodyShape, bodyShapeOf, skinSizeOf } from "../service/body-shape";
import { blendBodyShapes } from "../service/geometry";
import type { Npc } from "./npc";
import type { State as WorldState } from "./World";

/**
 * How skin `skinKey` looks, for an npc to `morph` into: its size, `scale` times, body shape and skin unless `skin: false`,
 * with `remap` over it, e.g. its wearer's. With `poseOf`, that npc's pose, else the skin's clips. No npc need wear it
 */
export function formOf(
  w: UseStateRef<WorldState>,
  skinKey: string,
  { scale = 1, skin = true, remap = "", poseOf }: FormOpts = {},
): Form {
  const meta = w.npc.getSkinMeta(skinKey);
  const { width, height } = skinSizeOf(meta);
  return {
    of: skinKey,
    width: width * scale,
    height: height * scale,
    shape: bodyShapeOf(meta),
    pose: poseOf?.skinnedMesh.skeleton.bones.map((b) => ({ p: b.position.clone(), q: b.quaternion.clone() })) ?? null,
    clips: poseOf === undefined ? skinKey : null,
    skin,
    remap,
  };
}

/**
 * Draws `npc` `u` of the way from their own look to `form`: size about their feet, body shape, pose and skin.
 * Its clips play from halfway. Run after their mixer, each tick. `unmorph` gives their own back
 */
export function morph(npc: Npc, form: Form, u: number) {
  if (u <= 0) return;
  const { skeleton, userData } = npc.skinnedMesh;
  /** What their size and shape last were, so a morph held still costs no geometry upload */
  const sized = `${form.of} ${form.width} ${form.skin} ${form.remap} ${u}`;
  if (userData.morphed !== sized) {
    userData.morphed = sized;
    const [w, h] = [
      npc.widthScale + (form.width - npc.widthScale) * u,
      npc.heightScale + (form.height - npc.heightScale) * u,
    ];
    npc.skinnedMesh.scale.set(npcScale * w, npcScale * h, npcScale * w);
    blendBodyShapes(npc.geometry, skeleton, shapeOf(npc), form.shape, u, npc.w.npc.shapeCache);
    // their skin and its remap over the npc's own, dithered in: remapped once, then eased by its share
    const skin = `${form.of} ${form.skin} ${form.remap}`;
    if (userData.morphSkin === skin) npc.shareSkin(morphBy, u);
    else {
      userData.morphSkin = skin;
      npc.remapSkin(form.skin ? `reset all:${form.of} ${form.remap}` : "reset", { by: morphBy, share: u });
    }
  }
  // both rigs are one glTF's
  const held = (userData.morphHeld ??= []) as Held[];
  for (const [i, bone] of skeleton.bones.entries()) {
    const to = form.pose?.[i];
    if (to === undefined) break;
    const h = (held[i] ??= { mixed: newPose(), wrote: newPose() });
    putBack(bone, h);
    copyPose(h.mixed, bone);
    bone.position.lerp(to.p, u);
    bone.quaternion.slerp(to.q, u);
    copyPose(h.wrote, bone);
  }
  const clips = u >= 0.5 ? form.clips : null;
  if ((npc.clipsFrom ?? null) !== clips) npc.setClipsOf(clips);
}

/** Their own look back: size, body shape, skin, clips and pose */
export function unmorph(npc: Npc) {
  releasePose(npc);
  npc.remapSkin("reset", { by: morphBy });
  delete npc.skinnedMesh.userData.morphSkin;
  delete npc.skinnedMesh.userData.morphed; // so a later morph to the same form resizes them again
  npc.syncSkinShape();
  if (npc.clipsFrom != null) npc.setClipsOf(null);
}

/** Whether `npc` is drawn as another, mid-morph */
export function isMorphed(npc: Npc) {
  return npc.skinnedMesh.userData.morphed !== undefined;
}

/** Their bones back as their mixer left them, e.g. before their pose changes mid-morph */
export function releasePose(npc: Npc) {
  const { skeleton, userData } = npc.skinnedMesh;
  ((userData.morphHeld ?? []) as Held[]).forEach((h, i) => putBack(skeleton.bones[i], h));
  delete userData.morphHeld;
}

/**
 * `bone` as their mixer left it, if it still holds what a morph wrote.
 * Their mixer skips a value it wrote last time, e.g. a still limb's, which would keep the morph's
 */
function putBack(bone: THREE.Bone, { mixed, wrote }: Held) {
  if (bone.position.equals(wrote.p)) bone.position.copy(mixed.p);
  if (bone.quaternion.equals(wrote.q)) bone.quaternion.copy(mixed.q);
}

function copyPose(into: BonePose, bone: THREE.Bone) {
  into.p.copy(bone.position);
  into.q.copy(bone.quaternion);
}

function newPose(): BonePose {
  return { p: new THREE.Vector3(), q: new THREE.Quaternion() };
}

function shapeOf(npc: Npc) {
  return bodyShapeOf(npc.w.npc.getSkinMeta(npc.skinKey ?? ""));
}

export type FormOpts = { scale?: number; skin?: boolean; remap?: string; poseOf?: Npc };

/** A bone's place and turn */
type BonePose = { p: THREE.Vector3; q: THREE.Quaternion };

/** Per bone, as their mixer left it and as a morph then wrote it — see `putBack` */
type Held = { mixed: BonePose; wrote: BonePose };

/** Whose skin patches a morph's are — see `npc.remapSkin` */
const morphBy = "morph";

/** How an npc looks: see `formOf` */
export type Form = {
  /** The skin it is of */
  of: string;
  width: number;
  height: number;
  shape: BodyShape;
  /** Each bone's place and turn, else `null` to keep one's own */
  pose: null | BonePose[];
  /** The skin whose clips they play, else `null` to keep one's own */
  clips: null | string;
  /** Whether their skin shows too, dithered in */
  skin: boolean;
  /** A skin remap over it, e.g. its wearer's — see `npc.remapSkin` */
  remap: string;
};
