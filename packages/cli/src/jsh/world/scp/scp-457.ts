import {
  approach,
  attachPair,
  canBeShoved,
  glide,
  letGoAt,
  nextTickOr,
  pairAtOf,
  settlePair,
  unpin,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { deathConfig } from "@npc-cli/ui__world/const.npc";
import * as THREE from "three/webgpu";
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey`, wearing scp-457's skin, seizes `at` by the arms and sets them alight. Sat or lying, it pulls them off first.
 * They run flailing, fall dead, and the flames die down, leaving them charred. Once `signal` aborts before the fire catches, it lets them be
 */
export async function ignite(w: JshCli.WorldState, { npcKey, at, signal }: IgniteOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot ignite themself");
  await by.anim.attack.acting; // e.g. still letting go
  if (w.npc.npcToDoable[victim.key] == null && !canBeShoved(victim)) throw Error("not ignitable");
  await whileActing(by.anim, grabNow(w, by, victim, signal), victim);
}

/** `ignite` from pulling them up on: done once it lets go, the fire running on */
async function grabNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  if (w.npc.npcToDoable[victim.key] != null) await pullUp(w, by, victim, gap, signal);
  await approach(w, by, victim, gap);
  if (signal?.aborted) throw Error("paused");
  if (!canBeShoved(victim)) throw Error("not ignitable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : igniteConfig.glideSecs, signal);
  by.anim.setPose(clip, { force: true });
  attachPair(by, victim);
  settlePair(by, victim, clip, igniteConfig.settleSecs);
  /** Whether the fire has caught: then nothing saves them */
  let caught = false;
  const t0 = w.gameTime.now();
  try {
    for (let t = 0; t < igniteConfig.letGoSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
        throw Error("interrupted");
      if (caught || t < igniteConfig.catchSecs) continue;
      caught = true;
      if (w.guns?.isArmed(victim.key)) w.guns.disarm(victim.key);
      void burn(w, victim);
    }
  } catch (e) {
    if (!caught) throw e; // caught, they burn all the same
  } finally {
    if (victim.anim.attack.pair?.with === by) letGoAt(by, victim);
    unpin(w, by);
  }
  const playing = () => by.anim.pose === clip && by.anim.hurt === null;
  try {
    while (playing() && w.gameTime.now() - t0 < by.clips[clip].duration) await nextTickOr(w, signal);
  } catch {} // paused or killed as it steps back: it rests at once
  if (playing()) by.anim.setPose(by.anim.restKey, { force: true });
}

/**
 * `victim` catches fire, runs flailing until `panicSecs`, falls dead, and the flames die down. On game time, run to its end.
 * A newer burn ends it, as does a revive, which gives back their own look
 */
async function burn(w: JshCli.WorldState, victim: JshCli.Npc) {
  const { spreadSecs, panicSecs, subsideSecs } = igniteConfig;
  const key = `burn ${victim.key}`;
  const t0 = w.gameTime.now();
  /** When they died, once dead */
  let diedAt: null | number = null;
  /** Whether this burn still has them */
  const live = () =>
    w.e.keyedTick.get(key) === tick &&
    w.n[victim.key] === victim &&
    victim.fx?.kind === "burning" && // not put out, e.g. revived
    (diedAt === null || victim.anim.dead === true);
  // `fxAmount` 0 to 1 the fire climbs them, 1 to 2 it dies down — see `burningConfig`
  const tick = () => {
    if (!live()) {
      if (w.e.keyedTick.get(key) === tick) w.e.keyedTick.delete(key);
      if (w.n[victim.key] === victim && !victim.anim.dead) victim.syncSkinFx(); // revived
      return;
    }
    const now = w.gameTime.now();
    const amount =
      diedAt === null ? Math.min(1, (now - t0) / spreadSecs) : 1 + Math.min(1, (now - diedAt) / subsideSecs);
    victim.setFx("burning", amount);
    if (amount >= 2) w.e.keyedTick.delete(key);
  };
  victim.setFx("burning", 0, igniteConfig.from);
  w.e.addKeyedTick(key, tick);
  try {
    while (live() && victim.anim.attack.pair !== null) await w.e.wait(0.1); // until let go
    if (live()) await panic(w, victim, t0 + panicSecs, live);
  } finally {
    if (live()) {
      flail(victim, false);
      if (!victim.anim.dead) fallDead(w, victim);
      diedAt = w.gameTime.now();
    }
  }
}

/** Short dashes this way and that, flailing, until `until` in game time, whilst `live` */
async function panic(w: JshCli.WorldState, victim: JshCli.Npc, until: number, live: () => boolean) {
  const { dash } = igniteConfig;
  flail(victim, true);
  while (w.gameTime.now() < until && live() && !victim.anim.dead) {
    const angle = w.gameTime.random() * 2 * Math.PI;
    const by = dash.min + w.gameTime.random() * (dash.max - dash.min);
    const to = w.e.navNear({ x: victim.point.x + by * Math.cos(angle), y: victim.point.y + by * Math.sin(angle) });
    const left = until - w.gameTime.now();
    if (to === null) {
      await w.e.wait(Math.min(0.3, left));
      continue;
    }
    const moved = w.e.move({ npcKey: victim.key, to, fast: true, auto: true }).catch(() => {});
    await Promise.race([moved, w.e.wait(Math.min(dash.secs, left))]);
  }
}

/** They fall dead forwards, where a body fits, else on a side */
function fallDead(w: JshCli.WorldState, victim: JshCli.Npc) {
  victim.rejectAll(Error("burnt"));
  const ry = victim.rotation.y;
  const ahead = new THREE.Vector3(-Math.sin(ry), 0, -Math.cos(ry)); // their front is -z
  const at = victim.position.clone().setY(victim.position.y + 1);
  victim.anim.setHurt(deathConfig.die.forward, { part: "chest", at, dir: ahead, outcome: "kill" });
  w.e.makeWayFor(victim);
}

/** Both arms beat at the flames, or are let go */
function flail(npc: JshCli.Npc, on: boolean) {
  // let go holding still, so the arms never flail on into the fall
  const off = { fadeSecs: igniteConfig.flailOffSecs, hold: true };
  for (const side of ["right", "left"] as const)
    npc.anim.setUpper(on ? flailClip : null, on ? { side } : { side, ...off });
}

type IgniteOpts = { npcKey: string; at: string; signal?: AbortSignal };

const clip: JshCli.AnimationClipKey = "scp_457_grab";
const flailClip: JshCli.AnimationClipKey = "burning_flail";

/** scp-457's grab and the burning it sets off */
const igniteConfig = {
  glideSecs: 0.3,
  settleSecs: 0.3,
  /** Seconds into its clip the fire catches, and it lets go */
  catchSecs: 0.35,
  letGoSecs: 1,
  /** Seconds the fire takes to climb them, they panic, and the flames take to die down once dead */
  spreadSecs: 1.5,
  panicSecs: 4,
  subsideSecs: 6,
  /** Where on them the fire starts, in bind-pose model units: between its hands */
  from: { x: 0, y: 1.3, z: 0 },
  /** Each dash: metres, at least and at most, and seconds at most */
  dash: { min: 1.2, max: 2.8, secs: 1.2 },
  /** Seconds the flailing arms, held still, take to give way to the fall */
  flailOffSecs: 0.3,
};
