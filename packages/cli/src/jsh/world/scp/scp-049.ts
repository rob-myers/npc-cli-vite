import {
  approach,
  attachPair,
  canBeShoved,
  formOf,
  glide,
  letGoAt,
  morph,
  nextTickOr,
  pairAtOf,
  pairOf,
  pullOff,
  settlePair,
  strikeNow,
  touchFaceNow,
  unmorph,
  unpin,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { deathConfig, pullConfig } from "@npc-cli/ui__world/const.npc";
import * as THREE from "three/webgpu";

/**
 * `npcKey`, wearing scp-049's skin, lays a bare hand on `at`'s cheek: they die, then rise a 049-2.
 * Sat or lying, they die where they are, else out of reach it pulls them up first.
 * Once `signal` aborts before the touch lands, e.g. its jsh paused, it lets go, no harm done
 */
export async function touch(w: JshCli.WorldState, { npcKey, at, signal }: JshCli.TouchOpts) {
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
export async function claw(w: JshCli.WorldState, { npcKey, at, signal }: JshCli.ClawOpts) {
  const [by, victim] = await pairOf(w, npcKey, at, "claw", { pull: true, signal });
  const onHit = () => w.events.next({ key: "npc-clawed", npcKey: victim.key, by: by.key });
  await whileActing(by.anim, strikeNow(w, by, victim, { clip: "attack_claw", ...clawConfig, onHit }, signal), victim);
}

/** Whether `victim`'s skin is immune to `by`'s, by its meta `immune`, e.g. `immune=scp-049` */
function immuneTo(w: JshCli.WorldState, victim: JshCli.Npc, by: JshCli.Npc) {
  const immune = w.npc.getSkinMeta(victim.skinKey ?? "").immune;
  return typeof immune === "string" && by.skinKey !== null && immune.split(",").includes(by.skinKey);
}

/** `by` pulls `victim` off their seat or bed, stepping in as they get up, so the touch follows on */
async function pullUp(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const gap = touchGap(by);
  const onStand = (to: Geom.VectJson) =>
    void glide(w, by, { position: new THREE.Vector3(to.x, 0, to.y) }, gap, pullConfig.standSecs, signal).catch(() =>
      unpin(w, by),
    );
  await pullOff(w, by, victim, signal, { onStand, settle: false });
}

/** `touch` from walking up to them on, mid-attack */
async function touchNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const clip: JshCli.AnimationClipKey = "attack_touch";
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
function touchGap(by: JshCli.Npc) {
  const at = pairAtOf(by, "attack_touch");
  if (at === null) throw Error("attack_touch: no victim half");
  return Math.hypot(at.x, at.z);
}

/** `victim`, sat or lying, dies there, clutching their head */
function dieInPlace(w: JshCli.WorldState, victim: JshCli.Npc) {
  victim.rejectAll(Error("touched"));
  if (w.phasers?.isArmed(victim.key)) w.phasers.disarm(victim.key);
  const at = victim.position.clone().setY(victim.position.y + 1);
  const key = `${victim.anim.posture}_pain_head` as JshCli.AnimationClipKey;
  victim.anim.setHurt(key, { part: "head", at, dir: new THREE.Vector3(0, -1, 0), outcome: "kill" });
}

/** `victim` falls dead, limp, away from `by` */
function dieLimp(w: JshCli.WorldState, victim: JshCli.Npc, by: JshCli.Npc) {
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
async function riseAs(w: JshCli.WorldState, npc: JshCli.Npc, byKey: string) {
  const into = cureConfig.turnInto[Math.floor(w.gameTime.random() * cureConfig.turnInto.length)];
  const lying = () => w.n[npc.key] === npc && npc.anim.dead;
  /** Fallen and not yet landed: else sat or lying at a doable, or sunk where they stood with no room to fall */
  const falling = () => npc.anim.fall !== null && npc.anim.fall.landed !== true;
  while (lying() && falling()) await w.npc.nextTick();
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

/** scp-049's touch, bare skin on skin, and its victim rising a 049-2 — see `docs/scp-attacks.md` */
const cureConfig = {
  /** Seconds it glides into the clip's own gap, turning to them */
  glideSecs: 0.3,
  /** Seconds the victim takes to ease into their place, facing it */
  settleSecs: 0.5,
  /** Seconds into `attack_touch` its palm meets their cheek: after this, nothing saves them */
  touchSecs: 0.8,
  /** Seconds into it that it lets them go, and they fall dead */
  letGoSecs: 2.1,
  /** Seconds they lie dead, once landed, before the change starts */
  riseAfterSecs: 3,
  /** Seconds they change into a 049-2, lying there */
  morphSecs: 2.5,
  /** What they become, chosen by `w.gameTime.random()` so `lockstep` replays it */
  turnInto: ["scp-049-2a", "scp-049-2b"],
} as const;

/** scp-049-2's clumsy claw: it hurts, nothing more */
const clawConfig = {
  /** Metres past both radii it walks up to */
  reachGap: 0.25,
  /** Metres apart, scaled by its width, its hands meet their chest */
  contactAt: 0.55,
  /** Seconds into `attack_claw` its hands land */
  hitSecs: 0.5,
} as const;
