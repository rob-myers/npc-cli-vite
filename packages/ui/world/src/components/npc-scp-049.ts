import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { clawConfig, cureConfig, deathConfig, pullConfig } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { nextTickOr, pullOff, strikeNow, whileActing } from "./npc-attack";
import { formOf, morph, unmorph } from "./npc-morph";
import { attachPair, letGoAt, pairAtOf, pairOf, settlePair } from "./npc-pair";
import { approach, canBeShoved, glide, unpin } from "./npc-shove";
import { touchFaceNow } from "./npc-touch-face";
import type { State as WorldState } from "./World";

/**
 * `npcKey`, wearing scp-049's skin, lays a bare hand on `at`'s cheek: they die, then rise a 049-2.
 * Sat or lying, they die where they are, else out of reach it pulls them up first.
 * Once `signal` aborts before the touch lands, e.g. its jsh paused, it lets go, no harm done
 */
export async function touch(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.TouchOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot touch themself");
  if (immuneTo(w, victim, by)) throw Error("immune");
  await by.anim.attack.acting;
  if (victim.anim.posture !== "stand") {
    try {
      const onTouch = () => dieInPlace(w, victim);
      await whileActing(by.anim, touchFaceNow(w, by, victim, { signal, onTouch }), victim);
      return void riseAs(w, victim, by.key);
    } catch (e) {
      if (!(e instanceof Error && e.message === "out of reach")) throw e;
    }
    await pullUp(w, by, victim, signal);
  }
  if (!canBeShoved(victim)) throw Error("not touchable");
  await whileActing(by.anim, touchNow(w, by, victim, signal), victim);
}

/** `npcKey`, a 049-2, lurches up and claws `at`, who is hurt. Once `signal` aborts before it lands, it stops */
export async function claw(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.ClawOpts) {
  const [by, victim] = await pairOf(w, npcKey, at, "claw", { pull: true, signal });
  await whileActing(by.anim, clawNow(w, by, victim, signal), victim);
}

/** Whether `victim`'s skin is immune to `by`'s, by its meta `immune`, e.g. `immune=scp-049` */
function immuneTo(w: UseStateRef<WorldState>, victim: Npc, by: Npc) {
  const immune = w.npc.getSkinMeta(victim.skinKey ?? "").immune;
  return typeof immune === "string" && by.skinKey !== null && immune.split(",").includes(by.skinKey);
}

/** `by` pulls `victim` off their seat or bed, stepping in as they get up, so the touch follows on */
async function pullUp(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  const gap = touchGap(by);
  const onStand = (to: Geom.VectJson) =>
    void glide(w, by, { position: new THREE.Vector3(to.x, 0, to.y) }, gap, pullConfig.standSecs, signal).catch(() =>
      unpin(w, by),
    );
  await pullOff(w, by, victim, signal, { onStand, settle: false });
}

/** `touch` from walking up to them on, mid-attack */
async function touchNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  const clip: AnimationClipKey = "attack_touch";
  const gap = touchGap(by);
  await approach(w, by, victim, gap);
  if (!canBeShoved(victim)) throw Error("not touchable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  const placed = Math.abs(by.distanceTo(victim.point) - gap) < 0.05; // e.g. stepped in as they stood
  await glide(w, by, victim, gap, placed ? 0 : cureConfig.glideSecs, signal);
  by.anim.setPose(clip, { force: true });
  attachPair(by, victim);
  settlePair(by, victim, clip, cureConfig.settleSecs);
  /** Whether its palm has met their cheek: then nothing saves them */
  let touched = false;
  const t0 = w.gameTime.now();
  try {
    for (let t = 0; t < cureConfig.letGoSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
        throw Error("interrupted");
      touched ||= t >= cureConfig.touchSecs;
    }
  } catch (e) {
    if (!touched) throw e; // touched, they die all the same
  } finally {
    if (victim.anim.attack.pair?.with === by) letGoAt(by, victim);
    unpin(w, by);
  }
  dieLimp(w, victim, by);
  void riseAs(w, victim, by.key);
}

/** Metres from them `attack_touch` stands it */
function touchGap(by: Npc) {
  const at = pairAtOf(by, "attack_touch");
  if (at === null) throw Error("attack_touch: no victim half");
  return Math.hypot(at.x, at.z);
}

/** `victim`, sat or lying, dies there, clutching their head */
function dieInPlace(w: UseStateRef<WorldState>, victim: Npc) {
  victim.rejectAll(Error("touched"));
  if (w.phasers?.isArmed(victim.key)) w.phasers.disarm(victim.key);
  const at = victim.position.clone().setY(victim.position.y + 1);
  const key = `${victim.anim.posture}_pain_head` as AnimationClipKey;
  victim.anim.setHurt(key, { part: "head", at, dir: new THREE.Vector3(0, -1, 0), outcome: "kill" });
}

/** `victim` falls dead, limp, away from `by` */
function dieLimp(w: UseStateRef<WorldState>, victim: Npc, by: Npc) {
  victim.rejectAll(Error("touched"));
  if (w.phasers?.isArmed(victim.key)) w.phasers.disarm(victim.key);
  const away = new THREE.Vector3(victim.position.x - by.position.x, 0, victim.position.z - by.position.z).normalize();
  const at = victim.position.clone().setY(victim.position.y + 1.5);
  victim.anim.setHurt(deathConfig.die.back, { part: "head", at, dir: away, outcome: "kill", limp: true });
  w.e.makeWayFor(victim);
}

/**
 * Dead `npc`, once landed and a while lain, changes into a 049-2 where they lie, then gets up as one.
 * Dead sat or lying, they change and stay there. On game time, so it outlives the act. Revived or removed meanwhile, it stops
 */
async function riseAs(w: UseStateRef<WorldState>, npc: Npc, byKey: string) {
  const into = cureConfig.turnInto[Math.floor(w.gameTime.random() * cureConfig.turnInto.length)];
  const lying = () => w.n[npc.key] === npc && npc.anim.dead;
  const seated = () => w.npc.npcToDoable[npc.key] != null;
  while (lying() && npc.anim.fall?.landed !== true && !seated()) await w.npc.nextTick();
  if (lying()) await w.e.wait(cureConfig.riseAfterSecs);
  const form = formOf(w, into);
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1 && lying(); ) {
    await w.npc.nextTick();
    u = Math.min(1, (w.gameTime.now() - t0) / cureConfig.morphSecs);
    morph(npc, form, u * u * (3 - 2 * u));
  }
  if (w.n[npc.key] !== npc) return;
  unmorph(npc);
  if (!lying()) return; // revived meanwhile: still themselves
  npc.setSkin(into);
  if (w.e.hasItem(npc.key, "phaser")) w.phasers?.stow(npc.key); // a 049-2 carries it holstered
  npc.revive();
  w.events.next({ key: "npc-cured", npcKey: npc.key, by: byKey, as: into });
}

/** `claw` from walking up to them on, mid-attack */
function clawNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  const onHit = () => w.events.next({ key: "npc-clawed", npcKey: victim.key, by: by.key });
  return strikeNow(w, by, victim, { clip: "attack_claw", ...clawConfig, onHit }, signal);
}
