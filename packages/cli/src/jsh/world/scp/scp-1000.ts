import {
  approach,
  attachPair,
  canBeShoved,
  glide,
  layDown,
  letGo,
  letGoAt,
  lieFits,
  nextTickOr,
  pairAtOf,
  settlePair,
  stumbleOff,
  unpin,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { deathConfig, npcScale } from "@npc-cli/ui__world/const.npc";
import * as THREE from "three/webgpu";
import { isHelmeted, isRobot, isScp } from "../lib/skins";
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey`, wearing scp-1000's skin, pounds `at` to their knees, knocks them back across in front of it, then pounds their chest, where a body fits.
 * Robots, the helmeted and SCPs are decked, anyone else killed. Sat or lying, it pulls them off first.
 * Once `signal` aborts before its first blow lands, e.g. its jsh paused, it lets them be
 */
export async function pound(w: JshCli.WorldState, { npcKey, at, signal }: PoundOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot pound themself");
  await by.anim.attack.acting; // e.g. still letting go
  if (w.npc.npcToDoable[victim.key] == null && !canBeShoved(victim)) throw Error("not poundable");
  try {
    await whileActing(by.anim, poundNow(w, by, victim, signal), victim);
  } finally {
    by.anim.lean.keyed = false;
  }
}

/** `pound` from pulling them up on */
async function poundNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  if (w.npc.npcToDoable[victim.key] != null) await pullUp(w, by, victim, gap, signal);
  await comeAt(w, by, victim, at, gap, signal);
  if (!canBeShoved(victim)) throw Error("not poundable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : poundConfig.glideSecs, signal);
  const land = landingOf(by, victim, at, by.rotation.y);
  if (!fits(victim, land)) throw Error("no room to pound");
  const stopClearing = keepClear(w, by, victim, land.hips);
  by.anim.lean.keyed = true; // keyed for its own hunched body, so never drawn up
  by.anim.setPose(clip, { force: true });
  attachPair(by, victim, 0, { grounded: true });
  settlePair(by, victim, clip, poundConfig.settleSecs);
  /** Whether its first blow has landed: then nothing saves them */
  let struck = false;
  const t0 = w.gameTime.now();
  try {
    for (let t = 0; t < poundConfig.landSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
        throw Error("interrupted");
      if (struck || t < poundConfig.strikeSecs) continue;
      struck = true;
      if (w.guns?.isArmed(victim.key)) w.guns.disarm(victim.key);
    }
  } catch (e) {
    stopClearing();
    unpin(w, by);
    if (victim.anim.attack.pair?.with !== by) throw e;
    if (!struck) {
      letGoAt(by, victim); // they stand back where they are
      throw e;
    }
    letGo(by, victim); // struck, they fall from where they were
    const dir = new THREE.Vector3(victim.position.x - by.position.x, 0, victim.position.z - by.position.z).normalize();
    const hit = victim.position.clone().setY(victim.position.y + 0.8);
    victim.anim.setHurt(deathConfig.die.back, {
      part: "chest",
      at: hit,
      dir,
      outcome: survives(w, victim) ? "decked" : "kill",
    });
    throw e;
  }
  stopClearing();
  const dead = !survives(w, victim);
  letGo(by, victim);
  layDown(victim, deathConfig.die.back, { dead, rise: w.guns.deckedSecs, turn: poundConfig.land.turn });
  unpin(w, by);
  const playing = () => by.anim.pose === clip && by.anim.hurt === null;
  try {
    while (playing() && w.gameTime.now() - t0 < by.clips[clip].duration) await nextTickOr(w, signal);
  } catch {} // paused or killed as it steps back: it rests at once
  if (playing()) by.anim.setPose(by.anim.restKey, { force: true });
}

/**
 * It walks up to them from the side where their body fits as it pounds them down, and the fewest stand near.
 * Tried again once from where it ends up, e.g. they moved
 */
async function comeAt(
  w: JshCli.WorldState,
  by: JshCli.Npc,
  victim: JshCli.Npc,
  at: PairAt,
  gap: number,
  signal?: AbortSignal,
) {
  for (let tries = 0; tries < 2; tries++) {
    const way = sideOf(w, by, victim, at, gap);
    if (way === null) throw Error("no room to pound");
    const from = { x: victim.point.x + 2 * way.x, y: victim.point.y + 2 * way.y };
    await approach(w, by, victim, gap, { from });
    if (signal?.aborted) throw Error("paused");
    const land = landingOf(by, victim, at, ryToward(by.point, victim.point));
    if (fits(victim, land)) return;
  }
}

/** The way from them it stands to pound them, unit: their body fitting where it falls, the fewest near. Else `null` */
function sideOf(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, at: PairAt, gap: number) {
  const { x: vx, y: vy } = victim.point;
  /** Its way now, from them */
  const now = Math.atan2(by.point.y - vy, by.point.x - vx);
  let best = null as null | { way: Geom.VectJson; crowd: number; off: number };
  for (let i = 0; i < poundConfig.sides; i++) {
    const off = (i % 2 === 0 ? 1 : -1) * Math.ceil(i / 2) * ((2 * Math.PI) / poundConfig.sides);
    const way = { x: Math.cos(now + off), y: Math.sin(now + off) };
    const stand = { x: vx + gap * way.x, y: vy + gap * way.y };
    const near = w.npc.getClosestPoly(stand, 0.1);
    if (near.success !== true || Math.hypot(near.position[0] - stand.x, near.position[2] - stand.y) > 0.05) continue;
    const land = landingOf({ point: stand }, victim, at, ryToward(stand, victim.point));
    if (!fits(victim, land)) continue;
    const crowd = crowdNear(w, by, victim, stand, land.hips);
    if (best === null || crowd < best.crowd || (crowd === best.crowd && Math.abs(off) < Math.abs(best.off)))
      best = { way, crowd, off };
  }
  return best?.way ?? null;
}

/** Where they lie once pounded by `by` standing at its point facing `ry`: the fall's start and facing, and their hips */
function landingOf(by: { point: Geom.VectJson }, victim: JshCli.Npc, at: PairAt, ry: number) {
  const held = turned(by.point, at.x, at.z, ry);
  const vry = ry + at.turn;
  const k = npcScale * victim.widthScale;
  const { land, hips } = poundConfig;
  return {
    from: turned(held, land.x * k, land.z * k, vry),
    ry: vry + land.turn,
    hips: turned(held, hips.x * k, hips.z * k, vry),
  };
}

/** How many others stand within `swingClear` of where it stands, or `landClear` of where they land */
function crowdNear(
  w: JshCli.WorldState,
  by: JshCli.Npc,
  victim: JshCli.Npc,
  stand: Geom.VectJson,
  hips: Geom.VectJson,
) {
  const { swingClear, landClear } = poundConfig;
  return w.npc.near
    .beside(victim.key, swingClear + 2)
    .filter(({ npc }) => npc !== by && npc !== victim)
    .filter(({ npc }) => distTo(npc.point, stand) < swingClear || distTo(npc.point, hips) < landClear).length;
}

/**
 * Those within `swingClear` of it, or `landClear` of where they will land, walk off before it strikes.
 * Whoever comes that near meanwhile is knocked away. Returns its stop
 */
function keepClear(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, hips: Geom.VectJson) {
  const { swingClear, landClear, pushBy, repushSecs } = poundConfig;
  const mid = { x: (by.point.x + hips.x) / 2, y: (by.point.y + hips.y) / 2 };
  /** Whether `npc` is in its way */
  const inWay = (npc: JshCli.Npc) =>
    npc !== by && npc !== victim && (distTo(npc.point, by.point) < swingClear || distTo(npc.point, hips) < landClear);
  const awayOf = (npc: JshCli.Npc, metres: number) => {
    const [dx, dy] = [npc.point.x - mid.x, npc.point.y - mid.y];
    const len = Math.hypot(dx, dy) || 1;
    return { x: npc.point.x + (dx / len) * metres, y: npc.point.y + (dy / len) * metres };
  };
  const nearby = () => w.npc.near.beside(by.key, swingClear + landClear + 1).map(({ npc }) => npc);
  for (const npc of nearby())
    if (inWay(npc) && canBeShoved(npc))
      void w.e.move({ npcKey: npc.key, to: awayOf(npc, swingClear), fast: true, near: true }).catch(() => {});
  /** When each was last knocked away */
  const pushedAt = new Map<string, number>();
  const key = `pound-clear ${by.key}`;
  w.e.addKeyedTick(key, () => {
    const now = w.gameTime.now();
    for (const npc of nearby()) {
      if (!inWay(npc) || !canBeShoved(npc) || npc.isMoving()) continue; // walking off already
      if (now - (pushedAt.get(npc.key) ?? -Infinity) < repushSecs) continue;
      pushedAt.set(npc.key, now);
      void stumbleOff(w, npc, awayOf(npc, pushBy), by.key).catch(() => {}); // else they stay put
    }
  });
  return () => void w.e.keyedTick.delete(key);
}

/** Whether `victim` would lie there once pounded: walls, obstacles and corpses, not the living, who are moved off */
function fits(victim: JshCli.Npc, land: { from: Geom.VectJson; ry: number }) {
  return lieFits(victim, deathConfig.die.back, land.ry, land.from, false);
}

/** Whether a pounding leaves `npc` alive, decked: a robot, the helmeted or an SCP */
function survives(w: JshCli.WorldState, npc: JshCli.Npc) {
  const skinKey = npc.skinKey ?? "";
  return isRobot(w, skinKey) || isScp(w, skinKey) || isHelmeted(w, npc);
}

/** `from` moved by `(x, z)` in the frame of one facing `ry`, as `tickHeld` places a victim */
function turned(from: Geom.VectJson, x: number, z: number, ry: number) {
  const [s, c] = [Math.sin(ry), Math.cos(ry)];
  return { x: from.x + x * c + z * s, y: from.y - x * s + z * c };
}

/** The facing of one at `from` looking at `to`, its ahead `-z` */
function ryToward(from: Geom.VectJson, to: Geom.VectJson) {
  return Math.atan2(-(to.x - from.x), -(to.y - from.y));
}

function distTo(a: Geom.VectJson, b: Geom.VectJson) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const clip: JshCli.AnimationClipKey = "scp_1000_pound";

type PoundOpts = { npcKey: string; at: string; signal?: AbortSignal };
/** Where the victim rests in its frame — see `pairAtOf` */
type PairAt = NonNullable<ReturnType<typeof pairAtOf>>;

/** scp-1000's pounding: to their knees, across the floor, then in the chest — see `docs/scp-attacks.md` */
const poundConfig = {
  /** Seconds it glides into the clip's own gap, turning to them */
  glideSecs: 0.3,
  /** Seconds the victim takes to ease into their place, facing it */
  settleSecs: 0.4,
  /** Seconds into `scp_1000_pound` its first blow lands: after this, nothing saves them */
  strikeSecs: 0.6,
  /** Seconds into it they lie still after its last blow: laid down there */
  landSecs: 2.4,
  /** How many ways round them it considers coming from */
  sides: 12,
  /** Where they lie, knocked back across in front of it, in their own frame where held: `die_back`'s start, turned, in glTF units — see `layDown` */
  land: { x: -0.75, z: 0.306, turn: Math.PI / 2 },
  /** Their hips once lying, in the same frame */
  hips: { x: -0.234, z: 0.306 },
  /** Metres from it, and from where they land, that others are kept off */
  swingClear: 1,
  landClear: 0.9,
  /** Metres one wandering near is knocked away, and seconds before they may be again */
  pushBy: 0.8,
  repushSecs: 1.5,
} as const;
