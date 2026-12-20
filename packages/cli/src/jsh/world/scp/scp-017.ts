import {
  approach,
  canBeShoved,
  formOf,
  morph,
  releasePose,
  unmorph,
  victimKeyOf,
  walkBeside,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { ghostConfig, npcMaterialConfig, npcScale, pullConfig } from "@npc-cli/ui__world/const.npc";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";

/**
 * `npcKey` dives into `at`'s head, shrinking to a point, and darkens within them from the head down.
 * They are gone, and it grows back to itself in their place: their seat or bed, else where they stood
 */
export async function engulf(w: JshCli.WorldState, { npcKey, at }: JshCli.EngulfOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot engulf themself");
  await by.anim.attack.acting; // e.g. a shove still following through
  if (!canBeEngulfed(w, victim)) throw Error("not engulfable");

  // mid-attack from here. Its victim may still make way for others, followed by it
  await whileActing(by.anim, engulfNow(w, by, victim));
}

/** `engulf` from walking up to them on, mid-attack */
async function engulfNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc) {
  /** The seat or bed they are on, else `null` stood */
  const seat = victim.anim.posture === "stand" ? null : (w.npc.npcToDoable[victim.key] ?? null);
  /** Whether they are still there for it */
  const still = () =>
    seat === null ? canBeShoved(victim) : w.npc.npcToDoable[victim.key] === seat && canBeEngulfed(w, victim);
  await reach(w, by, victim, seat);
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await by.look({ at: victim.key }); // faces them before it leaps
  if (!still()) throw Error("not engulfable"); // e.g. hit meanwhile

  /** Their half: stood, the clip's own, else their posture's pain */
  const theirs = seat === null ? victimKeyOf(clip) : (`${victim.anim.posture}_pain_high` as JshCli.AnimationClipKey);
  /** Its pose once in their seat or bed: relaxed, sat or lying as they were */
  const relaxed = victim.anim.posture as JshCli.AnimationClipKey;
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
    [by.stipple.value, by.solid.value, by.down.value] = [0, 0, 0];
    by.drawLabel({ opacity: 1 });
    unmorph(by);
    by.anim.setPose(by.anim.restKey, { force: true, fade: 0 });
    if (!seated) w.npc.placeNpcAt(by, w.npc.getClosestPoly(by.point, 0.5)); // back in the crowd
  }
}

/** Walks within leaping reach: beside their seat or bed as a pull would stand, else up to them */
async function reach(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, seat: null | string) {
  if (seat === null) return approach(w, by, victim, engulfConfig.leapFrom);
  await walkBeside(w, by, victim, seat, engulfConfig.besideSlack);
}

/** It dives into their head, facing it and shrinking to a point about its feet. Up high, it rises and turns first */
async function leapIn(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, t0: number, still: () => boolean) {
  const { leapSecs, climbSecs, crossSecs } = engulfConfig;
  const climbs = w.npc.npcToDoable[victim.key] != null && victim.position.y > pullConfig.highBed; // e.g. a top bunk
  const [ry0, start] = [by.rotation.y, by.position.clone()];
  const head = headOf(victim);
  /** The way into them: it turns to face it as it rises, or leaps. Within them it takes their facing */
  const into = by.anim.bearingOf({ x: head.x, y: head.z });
  /** When it crosses into them */
  const across: readonly [number, number] = climbs ? crossSecs : leapSecs;
  await during(w, by, t0, across[1], clip, (t) => {
    if (w.n[victim.key] !== victim || !still()) throw Error("missed");
    const leapt = smoothstep(t, ...across);
    const up = climbs ? smoothstep(t, ...climbSecs) : leapt;
    const { x, y, z } = headOf(victim);
    by.position.set(start.x + (x - start.x) * leapt, start.y + (y - start.y) * up, start.z + (z - start.z) * leapt);
    by.rotation.y = by.anim.face.target = ry0 + deltaAngle(ry0, into) * up;
    sizeTo(by, 1 - leapt);
    by.drawLabel({ opacity: 1 - leapt }); // it becomes them
  });
}

/** Within them, it takes their look and darkens from the head down as they struggle and dissolve there. Their look, kept */
async function darken(
  w: JshCli.WorldState,
  by: JshCli.Npc,
  victim: JshCli.Npc,
  t0: number,
  theirs: JshCli.AnimationClipKey,
) {
  const { coverBy, solidSecs } = engulfConfig;
  const { riseBand } = npcMaterialConfig;
  by.stipple.value = 1 / ghostConfig.stipple; // seen only as its dark falls
  [by.down.value, victim.down.value] = [1, 1]; // from the head down
  /** Their look, as they struggle, in its own black skin */
  const look = () => formOf(w, victim.skinKey ?? "", { scale: coverBy, skin: false, poseOf: victim });
  let form = look();
  /** Their border's lightness, and its */
  const [own, its] = [victim.outlineLight.value, by.outlineLight.value];
  await during(w, by, t0, solidSecs[1], clip, (t) => {
    if (w.n[victim.key] !== victim) throw Error("missed");
    by.position.copy(victim.position);
    by.rotation.y = victim.rotation.y;
    if (victim.anim.pose !== theirs && isStill(victim)) struggle(by, victim, theirs); // e.g. after a sidestep
    morph(by, (form = look()), 1);
    const solid = smoothstep(t, ...solidSecs);
    setRate(victim, theirs, 1 - solid); // stilled as it darkens
    /** The bind-pose height its dark falls to, from over their head to under their feet */
    const fallTo = (npc: JshCli.Npc) => heightOf(npc) + riseBand - solid * (heightOf(npc) + 2 * riseBand);
    by.solid.value = fallTo(by);
    victim.rise.value = fallTo(victim);
    victim.outlineLight.value = own + (its - own) * solid; // its border, as it darkens
  });
  return form;
}

/** They gone, it shrinks back to itself in their place */
async function shrinkBack(w: JshCli.WorldState, by: JshCli.Npc, t0: number, form: Form) {
  const end = by.clips[clip].duration;
  await during(w, by, t0, end, by.anim.pose, (t) => morph(by, form, 1 - smoothstep(t, ...engulfConfig.shrinkSecs)));
}

/** Back to `to` from `share` of its own size, e.g. having missed: from a point, if within them */
async function easeBack(w: JshCli.WorldState, by: JshCli.Npc, to: THREE.Vector3, share: number) {
  unmorph(by);
  sizeTo(by, share);
  [by.stipple.value, by.solid.value, by.down.value] = [0, 0, 0];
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
  w: JshCli.WorldState,
  by: JshCli.Npc,
  t0: number,
  end: number,
  pose: JshCli.AnimationClipKey,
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
function canBeEngulfed(w: JshCli.WorldState, npc: JshCli.Npc) {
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
function takeSeat(w: JshCli.WorldState, by: JshCli.Npc, seat: string, rest: JshCli.AnimationClipKey, form: Form) {
  const d = w.decor.byKey[seat];
  if (d?.type !== "point") return false;
  const { doResult, closePolyResult, error } = w.npc.spawnCheck(d, by.key);
  if (error !== null) return false;
  const groundPoint = doResult.meta.groundPoint ?? w.helper.parseGroundPoint(d);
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
function isStill(victim: JshCli.Npc) {
  return !victim.isMoving() && !victim.isLooking() && !victim.isFading() && victim.anim.hurt === null;
}

/** `victim` struggles in `theirs`, in step with `by` if it is the engulf's own victim half */
function struggle(by: JshCli.Npc, victim: JshCli.Npc, theirs: JshCli.AnimationClipKey) {
  victim.anim.setPose(theirs, { force: true });
  victim.anim.setEyes("scared");
  const paired = theirs === victimKeyOf(clip) ? by.anim.mixer.existingAction(by.clips[clip]) : null;
  setRate(victim, theirs, 1, paired?.time);
}

/** Their `key` played at `rate`, from `time` if given */
function setRate(victim: JshCli.Npc, key: JshCli.AnimationClipKey, rate: number, time?: number) {
  const action = victim.anim.mixer.existingAction(victim.clips[key]);
  if (action === null) return;
  action.timeScale = rate;
  if (time !== undefined) action.time = time;
}

/** Let go before they are gone, e.g. its attacker hit: they are as they were */
function letGo(victim: JshCli.Npc) {
  victim.anim.setEyes("open");
  [victim.rise.value, victim.down.value] = [0, 0];
  victim.syncSkinTraits(); // their own border back
  if (victim.anim.hurt === null) victim.anim.setPose(victim.anim.restKey, { force: true });
}

/** Their head, else their feet */
function headOf(npc: JshCli.Npc) {
  return npc.group?.getObjectByName("head")?.getWorldPosition(tmpVec) ?? npc.position;
}

/** `npc` at `share` of their own size, about their feet */
function sizeTo(npc: JshCli.Npc, share: number) {
  const [w, h] = [npcScale * npc.widthScale * share, npcScale * npc.heightScale * share];
  npc.skinnedMesh.scale.set(w, h, w);
}

/** The share of their own size they are drawn at */
function shareOf(npc: JshCli.Npc) {
  return npc.skinnedMesh.scale.y / (npcScale * npc.heightScale);
}

/** Their bind pose's height, as `rise` measures it */
function heightOf(npc: JshCli.Npc) {
  if (npc.geometry.boundingBox === null) npc.geometry.computeBoundingBox();
  return npc.geometry.boundingBox?.max.y ?? 0;
}

/** How one looks, worn by no one perhaps — see `formOf` */
type Form = ReturnType<typeof formOf>;

const clip: JshCli.AnimationClipKey = "attack_engulf";
const { smoothstep } = THREE.MathUtils;
const tmpVec = new THREE.Vector3();

/** scp-017's engulf: it shrinks into its victim, darkens within them and they are gone — see `docs/scp-attacks.md` */
const engulfConfig = {
  /** Metres between their middles it leaps from */
  leapFrom: 1,
  /** Seconds into `attack_engulf` it leaps into them, shrinking to a point */
  leapSecs: [0.25, 0.75],
  /** Its size over theirs, so their surfaces never meet and flicker */
  coverBy: 1.02,
  /** Seconds into it that it darkens solid from the head down as they dissolve, their struggle slowing to a stop. Then they are gone */
  solidSecs: [1.3, 2.5],
  /** Up high, e.g. a top bunk: seconds into it that it rises beside them, then crosses into them */
  climbSecs: [0.25, 0.5],
  crossSecs: [0.5, 1.1],
  /** Seconds into it that it shrinks back to its own size, in their place */
  shrinkSecs: [2.75, 3.3],
  /** Seconds it eases back to where it leapt from, having missed */
  backSecs: 0.4,
  /** Metres from its spot beside a seat or bed it may leap from */
  besideSlack: 0.3,
} as const;
