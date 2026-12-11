import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { clawConfig, cureConfig, deathConfig } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { nextTickOr, whileActing } from "./npc-attack";
import { formOf, morph, unmorph } from "./npc-morph";
import { attachPair, letGoAt, pairAtOf, settlePair } from "./npc-pair";
import { approach, canBeShoved, glide, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * `npcKey`, wearing scp-049's skin, lays a bare hand on `at`'s cheek: they die, then rise a 049-2.
 * Once `signal` aborts before the touch lands, e.g. its jsh paused, it lets go, no harm done
 */
export async function touch(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.TouchOpts) {
  const [by, victim] = await pairOf(w, npcKey, at, "touch");
  if (immuneTo(w, victim, by)) throw Error("immune");
  await whileActing(by.anim, touchNow(w, by, victim, signal), victim);
}

/** `npcKey`, a 049-2, lurches up and claws `at`, who is hurt. Once `signal` aborts before it lands, it stops */
export async function claw(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.ClawOpts) {
  const [by, victim] = await pairOf(w, npcKey, at, "claw");
  await whileActing(by.anim, clawNow(w, by, victim, signal), victim);
}

/** The attacker and their victim, once the attack clips have loaded and its last attack is done, else why not */
async function pairOf(w: UseStateRef<WorldState>, npcKey: string, at: string, verb: string) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error(`cannot ${verb} themself`);
  await by.anim.attack.acting; // e.g. still letting go
  if (!canBeShoved(victim)) throw Error(`not ${verb}able`);
  return [by, victim] as const;
}

/** Whether `victim`'s skin is immune to `by`'s, by its meta `immune`, e.g. `immune=scp-049` */
function immuneTo(w: UseStateRef<WorldState>, victim: Npc, by: Npc) {
  const immune = w.npc.getSkinMeta(victim.skinKey ?? "").immune;
  return typeof immune === "string" && by.skinKey !== null && immune.split(",").includes(by.skinKey);
}

/** `touch` from walking up to them on, mid-attack */
async function touchNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  const clip: AnimationClipKey = "attack_touch";
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  await approach(w, by, victim, gap);
  if (!canBeShoved(victim)) throw Error("not touchable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, cureConfig.glideSecs, signal);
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
  const into = cureConfig.turnInto[Math.floor(w.gameTime.random() * cureConfig.turnInto.length)];
  void riseAs(w, victim, into, by.key);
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
 * Dead `npc`, once landed and a while lain, changes `into` a 049-2 where they lie, then gets up as one.
 * On game time, so it outlives the act. Revived or removed meanwhile, it stops
 */
async function riseAs(w: UseStateRef<WorldState>, npc: Npc, into: string, byKey: string) {
  const lying = () => w.n[npc.key] === npc && npc.anim.dead;
  while (lying() && npc.anim.fall?.landed !== true) await w.npc.nextTick();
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
  npc.revive();
  w.events.next({ key: "npc-cured", npcKey: npc.key, by: byKey, as: into });
}

/** `claw` from walking up to them on, mid-attack */
async function clawNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  await approach(w, by, victim, by.agentRadius + victim.agentRadius + clawConfig.reachGap);
  if (!canBeShoved(victim)) throw Error("not clawable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  const clip: AnimationClipKey = "attack_claw";
  try {
    await by.look({ at: victim.key });
    by.anim.setPose(clip, { force: true });
    await glide(w, by, victim, clawConfig.contactAt * by.widthScale, clawConfig.hitSecs, signal).catch((e) => {
      by.anim.setPose(by.anim.restKey, { force: true });
      throw e;
    });
    const ahead = new THREE.Vector3(-Math.sin(by.rotation.y), 0, -Math.cos(by.rotation.y)); // their front is -z
    const chest = victim.position.clone().setY(victim.position.y + 1.1);
    void w.e.takeHit(victim.key, "chest", { at: chest, from: chest.clone().sub(ahead), outcome: "hit" });
    w.events.next({ key: "npc-clawed", npcKey: victim.key, by: by.key });
    await w.e.wait(by.clips[clip].duration - clawConfig.hitSecs);
    if (by.anim.pose === clip) by.anim.setPose(by.anim.restKey);
  } finally {
    unpin(w, by);
  }
}
