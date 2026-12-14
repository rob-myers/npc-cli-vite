import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import { engulfConfig, ghostConfig, npcMaterialConfig, npcScale, pullConfig } from "../const.npc";
import { bodyOf } from "../service/corpse-body";
import { helper } from "../service/helper";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { whileActing } from "./npc-attack";
import { type Form, formOf, morph, releasePose, unmorph } from "./npc-morph";
import { victimKeyOf } from "./npc-pair";
import { approach, canBeShoved } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * `npcKey` leaps into `at`, shrinking to a point, and darkens within them from the feet up.
 * They are gone, and it grows back to itself in their place: their seat or bed, else where they stood
 */
export async function engulf(w: UseStateRef<WorldState>, { npcKey, at }: JshCli.EngulfOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot engulf themself");
  await by.anim.attack.acting; // e.g. a shove still following through
  if (!canBeEngulfed(w, victim)) throw Error("not engulfable");

  // mid-attack from here. Its victim may still make way for others, followed by it
  await whileActing(by.anim, engulfNow(w, by, victim));
}

/** `engulf` from walking up to them on, mid-attack */
async function engulfNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc) {
  /** The seat or bed they are on, else `null` stood */
  const seat = victim.anim.posture === "stand" ? null : (w.npc.npcToDoable[victim.key] ?? null);
  /** Whether they are still there for it */
  const still = () =>
    seat === null ? canBeShoved(victim) : w.npc.npcToDoable[victim.key] === seat && canBeEngulfed(w, victim);
  await reach(w, by, victim, seat);
  if (!still()) throw Error("not engulfable"); // e.g. hit meanwhile

  /** Their half: stood, the clip's own, else their posture's pain */
  const theirs = seat === null ? victimKeyOf(clip) : (`${victim.anim.posture}_pain_high` as AnimationClipKey);
  /** Its pose once in their seat or bed: relaxed, sat or lying as they were */
  const relaxed = victim.anim.posture as AnimationClipKey;
  if (by.isMoving()) by.anim.startIdle({ force: true });
  by.anim.stopSecs = 0;
  w.npc.removeAgents([by], { keepPhysics: true }); // out of the crowd, so it never pushes them, nor needs them pinned
  by.anim.setPose(clip, { force: true });
  const [start, t0] = [by.position.clone(), w.gameTime.now()];
  let [landed, gone, seated] = [false, false, false];
  try {
    await leapIn(w, by, victim, t0, still);
    landed = true;
    victim.rejectAll(Error("engulfed"));
    const form = await darken(w, by, victim, t0, theirs);
    gone = true;
    victim.skinnedMesh.visible = false; // else drawn a frame in its bind pose, till unmounted
    w.e.removeNpcs(victim.key);
    w.events.next({ key: "npc-engulfed", npcKey: victim.key, by: by.key });
    seated = seat !== null && takeSeat(w, by, seat, relaxed, form);
    await shrinkBack(w, by, t0, form);
  } catch (e) {
    if (gone) throw e;
    if (w.n[victim.key] === victim) letGo(victim);
    if (by.anim.hurt === null) await easeBack(w, by, start, landed ? 0 : shareOf(by));
    throw e;
  } finally {
    [by.stipple.value, by.solid.value] = [0, 0];
    by.drawLabel({ opacity: 1 });
    unmorph(by);
    by.anim.setPose(by.anim.restKey, { force: true, fade: 0 });
    if (!seated) w.npc.placeNpcAt(by, w.npc.getClosestPoly(by.point, 0.5)); // back in the crowd
  }
}

/** Walks within leaping reach: beside their seat or bed as a pull would stand, else up to them */
async function reach(w: UseStateRef<WorldState>, by: Npc, victim: Npc, seat: null | string) {
  if (seat === null) return approach(w, by, victim, engulfConfig.leapFrom);
  const chest = victim.group?.getObjectByName("chest")?.getWorldPosition(tmpVec);
  const body = chest === undefined ? victim.point : { x: chest.x, y: chest.z };
  const grKey = w.npc.npcToRoom.get(victim.key)?.grKey;
  const beside = await w.e.besideDoable(body, by.point, grKey, seat, bodyOf(victim), victim.key);
  if (beside == null) throw Error("not engulfable: no room beside them");
  await w.e.move({ npcKey: by.key, to: beside, shuffle: false }).catch((e) => {
    if (e instanceof Error && e.message === "paused") throw e; // begun again once resumed
  });
  if (by.distanceTo(beside) > engulfConfig.besideSlack) throw Error("out of reach");
}

/** It leaps into the middle of their body, facing it and shrinking to a point about its feet. Up high, it rises and turns first */
async function leapIn(w: UseStateRef<WorldState>, by: Npc, victim: Npc, t0: number, still: () => boolean) {
  const { leapSecs, climbSecs, crossSecs } = engulfConfig;
  const climbs = w.npc.npcToDoable[victim.key] != null && victim.position.y > pullConfig.highBed; // e.g. a top bunk
  const [ry0, start] = [by.rotation.y, by.position.clone()];
  const middle = middleOf(victim);
  /** The way into them: it turns to face it as it rises, or leaps. Within them it takes their facing */
  const into = by.anim.bearingOf({ x: middle.x, y: middle.z });
  /** Their border's ratio, and its */
  const [theirs, its] = [victim.outlineColorRatio.value, by.outlineColorRatio.value];
  /** When it crosses into them */
  const across: readonly [number, number] = climbs ? crossSecs : leapSecs;
  await during(w, by, t0, across[1], clip, (t) => {
    if (w.n[victim.key] !== victim || !still()) throw Error("missed");
    const leapt = smoothstep(t, ...across);
    const up = climbs ? smoothstep(t, ...climbSecs) : leapt;
    const { x, y, z } = middleOf(victim);
    by.position.set(start.x + (x - start.x) * leapt, start.y + (y - start.y) * up, start.z + (z - start.z) * leapt);
    by.rotation.y = by.anim.face.target = ry0 + deltaAngle(ry0, into) * up;
    sizeTo(by, 1 - leapt);
    by.drawLabel({ opacity: 1 - leapt }); // it becomes them
    victim.outlineColorRatio.value = theirs + (its - theirs) * leapt; // bordered as it is, so both read in the dark
  });
}

/** Within them, it takes their look and darkens from the feet up as they struggle and dissolve there. Their look, kept */
async function darken(w: UseStateRef<WorldState>, by: Npc, victim: Npc, t0: number, theirs: AnimationClipKey) {
  const { coverBy, solidSecs } = engulfConfig;
  const { riseBand } = npcMaterialConfig;
  by.stipple.value = 1 / ghostConfig.stipple; // seen only as its dark rises
  /** Their look, as they struggle, in its own black skin */
  const look = () => formOf(w, victim.skinKey ?? "", { scale: coverBy, skin: false, poseOf: victim });
  let form = look();
  await during(w, by, t0, solidSecs[1], clip, (t) => {
    if (w.n[victim.key] !== victim) throw Error("missed");
    by.position.copy(victim.position);
    by.rotation.y = victim.rotation.y;
    if (victim.anim.pose !== theirs && isStill(victim)) struggle(by, victim, theirs); // e.g. after a sidestep
    morph(by, (form = look()), 1);
    const solid = smoothstep(t, ...solidSecs);
    setRate(victim, theirs, 1 - solid); // stilled as it darkens
    by.solid.value = solid * (heightOf(by) + riseBand);
    victim.rise.value = solid * (heightOf(victim) + riseBand);
  });
  return form;
}

/** They gone, it shrinks back to itself in their place */
async function shrinkBack(w: UseStateRef<WorldState>, by: Npc, t0: number, form: Form) {
  const end = by.clips[clip].duration;
  await during(w, by, t0, end, by.anim.pose, (t) => morph(by, form, 1 - smoothstep(t, ...engulfConfig.shrinkSecs)));
}

/** Back to `to` from `share` of its own size, e.g. having missed: from a point, if within them */
async function easeBack(w: UseStateRef<WorldState>, by: Npc, to: THREE.Vector3, share: number) {
  unmorph(by);
  sizeTo(by, share);
  [by.stipple.value, by.solid.value] = [0, 0];
  by.anim.setPose(by.anim.restKey, { force: true });
  const [from, t0] = [by.position.clone(), w.gameTime.now()];
  await during(w, by, t0, engulfConfig.backSecs, by.anim.pose, (t) => {
    const u = smoothstep(t, 0, engulfConfig.backSecs);
    by.position.lerpVectors(from, to, u);
    sizeTo(by, share + (1 - share) * u);
  });
}

/** Runs `each` every tick until `end` seconds after `t0`, the last at or past it, whilst `by` holds `pose` unhurt */
async function during(
  w: UseStateRef<WorldState>,
  by: Npc,
  t0: number,
  end: number,
  pose: AnimationClipKey,
  each: (t: number) => void,
) {
  for (let t = 0; t < end; ) {
    await w.npc.nextTick();
    if (by.anim.pose !== pose || by.anim.hurt !== null) throw Error("interrupted");
    t = w.gameTime.now() - t0;
    each(t);
    w.npc.pushBody(by); // out of the crowd, else its body stays where it set off
  }
}

/** Whether `npc` may be engulfed: as a shove may take them, else sat or lying at a doable, unhurt */
function canBeEngulfed(w: UseStateRef<WorldState>, npc: Npc) {
  const { anim } = npc;
  if (canBeShoved(npc)) return true;
  return (
    anim.posture !== "stand" &&
    typeof w.npc.npcToDoable[npc.key] === "string" &&
    anim.hurt === null &&
    anim.dead === false &&
    !npc.isFading()
  );
}

/** `by` takes `seat`, facing as its last occupant was, at `rest` under their `form`. Else `false`, e.g. taken meanwhile */
function takeSeat(w: UseStateRef<WorldState>, by: Npc, seat: string, rest: AnimationClipKey, form: Form) {
  const d = w.decor.byKey[seat];
  if (d?.type !== "point") return false;
  const { doResult, closePolyResult, error } = w.npc.spawnCheck(d, by.key);
  if (error !== null) return false;
  const groundPoint = doResult.meta.groundPoint ?? helper.parseGroundPoint(d);
  const facing = by.rotation.y; // theirs already
  w.npc.rawSpawn({ npcKey: by.key, groundPoint, doResult, closePolyResult });
  by.rotation.y = by.anim.face.target = facing;
  by.anim.idleClip = by.clips[rest];
  // its bones as its mixer left them, so its new pose is written whole, then their look over it
  releasePose(by);
  by.anim.setPose(rest, { force: true, fade: 0 });
  by.anim.mixer.update(0);
  morph(by, form, 1);
  return true;
}

/** Whether `victim` may struggle: not moving, turning, hurt or fading */
function isStill(victim: Npc) {
  return !victim.isMoving() && !victim.isLooking() && !victim.isFading() && victim.anim.hurt === null;
}

/** `victim` struggles in `theirs`, in step with `by` if it is the engulf's own victim half */
function struggle(by: Npc, victim: Npc, theirs: AnimationClipKey) {
  victim.anim.setPose(theirs, { force: true });
  victim.anim.setEyes("scared");
  const paired = theirs === victimKeyOf(clip) ? by.anim.mixer.existingAction(by.clips[clip]) : null;
  setRate(victim, theirs, 1, paired?.time);
}

/** Their `key` played at `rate`, from `time` if given */
function setRate(victim: Npc, key: AnimationClipKey, rate: number, time?: number) {
  const action = victim.anim.mixer.existingAction(victim.clips[key]);
  if (action === null) return;
  action.timeScale = rate;
  if (time !== undefined) action.time = time;
}

/** Let go before they are gone, e.g. its attacker hit: they are as they were */
function letGo(victim: Npc) {
  victim.anim.setEyes("open");
  victim.rise.value = 0;
  victim.syncSkinTraits(); // their own border back
  if (victim.anim.hurt === null) victim.anim.setPose(victim.anim.restKey, { force: true });
}

/** The middle of `npc`'s body, their stomach, else their feet */
function middleOf(npc: Npc) {
  return npc.group?.getObjectByName("stomach")?.getWorldPosition(tmpVec) ?? npc.position;
}

/** `npc` at `share` of their own size, about their feet */
function sizeTo(npc: Npc, share: number) {
  const [w, h] = [npcScale * npc.widthScale * share, npcScale * npc.heightScale * share];
  npc.skinnedMesh.scale.set(w, h, w);
}

/** The share of their own size they are drawn at */
function shareOf(npc: Npc) {
  return npc.skinnedMesh.scale.y / (npcScale * npc.heightScale);
}

/** Their bind pose's height, as `rise` measures it */
function heightOf(npc: Npc) {
  if (npc.geometry.boundingBox === null) npc.geometry.computeBoundingBox();
  return npc.geometry.boundingBox?.max.y ?? 0;
}

const clip: AnimationClipKey = "attack_engulf";
const { smoothstep } = THREE.MathUtils;
const tmpVec = new THREE.Vector3();
