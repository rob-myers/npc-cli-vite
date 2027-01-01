import {
  attachPair,
  canBeShoved,
  follow,
  glide,
  letGoAt,
  lineClear,
  nextTickOr,
  pairAtOf,
  settlePair,
  stumbleOff,
  unpin,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { crowdConfig, deathConfig, shoveConfig } from "@npc-cli/ui__world/const.npc";
import { geomService } from "@npc-cli/util/geom-service";
import * as THREE from "three/webgpu";
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey`, wearing scp-096's skin, screams, sprints at `at` and mauls them dead. Sat or lying, it pulls them off after screaming.
 * Once `signal` aborts before it seizes them, e.g. its jsh paused, it calms, no harm done
 */
export async function maul(w: JshCli.WorldState, { npcKey, at, signal }: JshCli.MaulOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot maul themself");
  await by.anim.attack.acting; // e.g. still letting go
  if (w.npc.npcToDoable[victim.key] == null && !canBeShoved(victim)) throw Error("not maulable");
  await whileActing(by.anim, maulNow(w, by, victim, signal), victim);
}

/** `maul` from its scream on, raging until done however it ends */
async function maulNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const clip: JshCli.AnimationClipKey = "attack_maul";
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  const radius = rage(by);
  try {
    await scream(w, by, victim, signal);
    const stopPushing = pushAside(w, by, victim);
    try {
      if (w.npc.npcToDoable[victim.key] != null) {
        setRadius(by, radius); // in close to pull them off their seat or bed
        await pullUp(w, by, victim, gap, signal);
      } else await sprint(w, by, victim, maulConfig.rageRadius + victim.agentRadius + 0.1, signal); // as near as its wide body goes
      setRadius(by, radius);
      await sprint(w, by, victim, gap, signal);
    } finally {
      stopPushing();
    }
    if (!canBeShoved(victim)) throw Error("not maulable"); // e.g. hit meanwhile
    if (by.isMoving()) by.anim.startIdle({ force: true });
    await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : maulConfig.glideSecs, signal);
    by.anim.setPose(clip, { force: true });
    attachPair(by, victim);
    settlePair(by, victim, clip, maulConfig.settleSecs);
    /** Whether its hands have seized them: then nothing saves them */
    let seized = false;
    const t0 = w.gameTime.now();
    try {
      for (let t = 0; t < maulConfig.letGoSecs; t = w.gameTime.now() - t0) {
        await nextTickOr(w, signal);
        if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
          throw Error("interrupted");
        seized ||= t >= maulConfig.seizeSecs;
      }
    } catch (e) {
      if (!seized) throw e; // seized, they die all the same
    } finally {
      // seized, they fall from their knees, never standing first
      if (victim.anim.attack.pair?.with === by) letGoAt(by, victim, !seized);
      unpin(w, by);
    }
    dieTorn(w, victim, by);
  } finally {
    calm(by, radius);
  }
}

/** Wears its rage: its clips, a sprinter's pace, and a radius that keeps walkers off its arms. Returns its own radius */
function rage(by: JshCli.Npc) {
  const radius = by.agentRadius;
  by.setClipsOf(maulConfig.rageSet);
  setRadius(by, maulConfig.rageRadius);
  if (by.agent !== null) by.agent.speedScale = maulConfig.sprintScale;
  return radius;
}

/** Gives back its own clips, pace and `radius`. A scream cut short is let go first, else it would play again */
function calm(by: JshCli.Npc, radius: number) {
  if (by.anim.pose === "scp_096_scream" && by.anim.hurt === null) by.anim.setPose(by.anim.restKey, { force: true });
  by.setClipsOf(null);
  setRadius(by, radius);
  if (by.agent !== null) by.agent.speedScale = 1;
}

/** Its crowd radius, its neighbours found twice that far out, so it steers round them before they touch */
function setRadius(by: JshCli.Npc, radius: number) {
  by.agentRadius = radius;
  if (by.agent === null) return;
  by.agent.radius = radius;
  by.agent.collisionQueryRange = Math.max(crowdConfig.collisionQueryRange, 2 * radius);
}

/** It turns to them, moves off those its raised arms would reach, and screams through to the end */
async function scream(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await by.look({ at: victim.key });
  for (const { npc, dist } of w.npc.near.beside(by.key, maulConfig.screamClear)) {
    if (npc === victim || !canBeShoved(npc)) continue;
    const off = (maulConfig.screamClear - dist + 0.2) / (dist || 1);
    const to = {
      x: npc.position.x + (npc.position.x - by.position.x) * off,
      y: npc.position.z + (npc.position.z - by.position.z) * off,
    };
    void w.e.move({ npcKey: npc.key, to, fast: true, near: true }).catch(() => {}); // else they stay put
  }
  const clip: JshCli.AnimationClipKey = "scp_096_scream";
  by.anim.setPose(clip, { force: true });
  const t0 = w.gameTime.now();
  while (w.gameTime.now() - t0 < by.clips[clip].duration) await nextTickOr(w, signal);
}

/** It runs after them, wherever they go, until within `gap` with a clear line, or they can no longer be mauled */
function sprint(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, gap: number, signal?: AbortSignal) {
  const reached = () => by.distanceTo(victim.point) <= gap + shoveConfig.reachSlack && lineClear(by, victim);
  return follow(w, {
    npcKey: by.key,
    at: victim.key,
    gap,
    fast: true,
    signal,
    until: () => !canBeShoved(victim) || reached(),
  });
}

/**
 * Whilst it sprints, each tick, those its body would meet ahead are knocked aside, never `victim`.
 * Stalled a while, e.g. beside someone at a corner, anyone touching it is knocked away. Returns its stop
 */
function pushAside(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc) {
  const { pushAhead, pushBy, stallSecs, repushSecs } = maulConfig;
  /** When each was last knocked aside */
  const pushedAt = new Map<string, number>();
  let movingAt = w.gameTime.now();
  const key = `maul-push ${by.key}`;
  w.e.addKeyedTick(key, () => {
    const now = w.gameTime.now();
    const [vx, , vz] = by.agent?.velocity ?? [0, 0, 0];
    const speed = Math.hypot(vx, vz);
    if (speed >= 0.5) movingAt = now;
    const stalled = now - movingAt > stallSecs;
    if (speed < 0.5 && !stalled) return;
    const [ux, uz] = speed > 0 ? [vx / speed, vz / speed] : [-Math.sin(by.rotation.y), -Math.cos(by.rotation.y)];
    for (const { npc, dist } of w.npc.near.beside(by.key, pushAhead)) {
      if (npc === victim || now - (pushedAt.get(npc.key) ?? -Infinity) < repushSecs || !canBeShoved(npc)) continue;
      const [dx, dz] = [npc.position.x - by.position.x, npc.position.z - by.position.z];
      const { along, across } = geomService.alongAcross(npc.point, by.point, { x: ux, y: uz });
      const reach = by.agentRadius + npc.agentRadius;
      const inWay = stalled ? dist < reach + 0.15 : along > -0.1 && Math.abs(across) < reach;
      if (!inWay) continue;
      pushedAt.set(npc.key, now);
      // stalled, straight away from it. Else aside, the way they already stand, and a little on
      const side = across <= 0 ? 1 : -1;
      const [px, pz] = stalled
        ? [dx / (dist || 1), dz / (dist || 1)]
        : [-uz * side * 0.9 + ux * 0.4, ux * side * 0.9 + uz * 0.4];
      void stumbleOff(w, npc, { x: npc.position.x + pushBy * px, y: npc.position.z + pushBy * pz }, by.key).catch(
        () => {}, // else they stay put
      );
    }
  });
  return () => void w.e.keyedTick.delete(key);
}

/** `victim` falls dead, torn down, away from `by` */
function dieTorn(w: JshCli.WorldState, victim: JshCli.Npc, by: JshCli.Npc) {
  victim.rejectAll(Error("mauled"));
  if (w.guns?.isArmed(victim.key)) w.guns.disarm(victim.key);
  const away = new THREE.Vector3(victim.position.x - by.position.x, 0, victim.position.z - by.position.z).normalize();
  const at = victim.position.clone().setY(victim.position.y + 0.8);
  victim.anim.setHurt(deathConfig.die.back, { part: "chest", at, dir: away, outcome: "kill" });
  w.e.makeWayFor(victim);
  w.events.next({ key: "npc-mauled", npcKey: victim.key, by: by.key });
}

/** scp-096's rage and maul: it screams, sprints at them and tears them down — see `docs/scp-attacks.md` */
const maulConfig = {
  /** Clip set it wears whilst raging, e.g. `scp_096_rage_run` */
  rageSet: "scp_096_rage",
  /** Its agent's pace whilst raging, times its own */
  sprintScale: 1.6,
  /** Its agent's radius whilst it sprints, past its reach, so the crowd keeps walkers off its arms */
  rageRadius: 0.6,
  /** Metres within which others are moved off before it screams, its arms raised */
  screamClear: 0.8,
  /** Metres ahead within which those its body would meet are knocked aside as it sprints */
  pushAhead: 1,
  /** Seconds held up before anyone touching it is knocked away, and before one knocked aside may be again */
  stallSecs: 0.4,
  repushSecs: 1.5,
  /** Metres they stumble aside */
  pushBy: 0.9,
  /** Seconds it glides into the clip's own gap, turning to them */
  glideSecs: 0.3,
  /** Seconds the victim takes to ease into their place, facing it */
  settleSecs: 0.5,
  /** Seconds into `attack_maul` its hands seize them: after this, nothing saves them */
  seizeSecs: 0.35,
  /** Seconds into it that it lets go, and they fall dead */
  letGoSecs: 2.5,
} as const;
