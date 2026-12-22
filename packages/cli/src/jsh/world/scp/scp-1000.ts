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
  pullOff,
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
 * Robots, the helmeted and SCPs are decked, anyone else killed. Sat or lying, it pulls them off first. Too near a wall, a step out.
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
  const pounds = poundsOf(by);
  if (pounds.length === 0) throw Error(`${poundClips[0].clip}: no victim half`);
  const gap = Math.hypot(pounds[0].at.x, pounds[0].at.z);
  if (w.npc.npcToDoable[victim.key] != null) await pullUp(w, by, victim, gap, signal);
  else await approach(w, by, victim, gap, { from: openSide(w, victim, gap) });
  if (signal?.aborted) throw Error("paused");
  let pound = await closeIn(w, by, victim, pounds, gap, signal);
  if (pound === null) {
    // no room to lay them down, e.g. against a wall: it pulls them a step its way, out from the wall
    await pullOff(w, by, victim, signal, { free: true });
    pound = await closeIn(w, by, victim, pounds, gap, signal);
  }
  if (pound === null) throw Error("no room to pound");
  const { clip, lie } = pound;
  const land = landingOf(by, victim, pound, by.rotation.y);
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
  layDown(victim, lie, { dead, rise: w.guns.deckedSecs, turn: poundConfig.land.turn * pound.flip });
  unpin(w, by);
  const playing = () => by.anim.pose === clip && by.anim.hurt === null;
  try {
    while (playing() && w.gameTime.now() - t0 < by.clips[clip].duration) await nextTickOr(w, signal);
  } catch {} // paused or killed as it steps back: it rests at once
  if (playing()) by.anim.setPose(by.anim.restKey, { force: true });
}

/**
 * It glides in to `gap`, turning to them, and gives the pound whose body fits from there, the one they turn least to
 * be held for. Else `null`
 */
async function closeIn(
  w: JshCli.WorldState,
  by: JshCli.Npc,
  victim: JshCli.Npc,
  pounds: Pound[],
  gap: number,
  signal?: AbortSignal,
) {
  if (!canBeShoved(victim)) throw Error("not poundable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : poundConfig.glideSecs, signal);
  const ry = by.rotation.y;
  const turnOf = (p: Pound) => Math.abs(wrapAngle(ry + p.at.turn - victim.rotation.y));
  const fitting = pounds.filter((p) => fits(victim, p, landingOf(by, victim, p, ry)));
  return fitting.sort((a, b) => turnOf(a) - turnOf(b))[0] ?? null;
}

/**
 * Where to stand `gap` from them, away from the navmesh's edges near them, e.g. a wall.
 * In the open, or with no navmesh there, `undefined`: from where it is
 */
function openSide(w: JshCli.WorldState, victim: JshCli.Npc, gap: number) {
  const { edgeProbe, edgeWays } = poundConfig;
  const { x, y } = victim.point;
  let [ax, ay] = [0, 0];
  for (let i = 0; i < edgeWays; i++) {
    const [ux, uy] = [Math.cos((2 * Math.PI * i) / edgeWays), Math.sin((2 * Math.PI * i) / edgeWays)];
    const at = { x: x + edgeProbe * ux, y: y + edgeProbe * uy };
    const near = w.npc.getClosestPoly(at, 0.5);
    const off = near.success === true ? Math.hypot(near.position[0] - at.x, near.position[2] - at.y) : edgeProbe;
    [ax, ay] = [ax - ux * off, ay - uy * off];
  }
  const len = Math.hypot(ax, ay);
  if (len < 1e-3) return undefined;
  const stand = { x: x + (gap * ax) / len, y: y + (gap * ay) / len };
  const near = w.npc.getClosestPoly(stand, 0.1);
  return near.success === true && Math.hypot(near.position[0] - stand.x, near.position[2] - stand.y) < 0.05
    ? stand
    : undefined;
}

/**
 * Where they lie once pounded by `by` standing at its point facing `ry`: the fall's start and facing, and their hips.
 * A mirrored pound lies mirrored
 */
function landingOf(by: { point: Geom.VectJson }, victim: JshCli.Npc, { at, flip }: Pound, ry: number) {
  const held = turned(by.point, at.x, at.z, ry);
  const vry = ry + at.turn;
  const k = npcScale * victim.widthScale;
  const { land, hips } = poundConfig;
  return {
    from: turned(held, land.x * k * flip, land.z * k, vry),
    ry: vry + land.turn * flip,
    hips: turned(held, hips.x * k * flip, hips.z * k, vry),
  };
}

/** The pound and its mirror, each with where its victim rests — see `poundClips` */
function poundsOf(by: JshCli.Npc): Pound[] {
  return poundClips.flatMap((p) => {
    const at = pairAtOf(by, p.clip);
    return at === null ? [] : [{ ...p, at }];
  });
}

/**
 * Those within `swingClear` of it, or `landClear` of where they will land, walk off, a crawler rising in a hurry first.
 * Whoever comes that near meanwhile is knocked away. Returns its stop
 */
function keepClear(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, hips: Geom.VectJson) {
  const { swingClear, landClear, pushBy, repushSecs } = poundConfig;
  const mid = { x: (by.point.x + hips.x) / 2, y: (by.point.y + hips.y) / 2 };
  /** Whether `npc` is in its way, a crawler anywhere along their body */
  const inWay = (npc: JshCli.Npc) =>
    npc !== by && npc !== victim && (nearTo(npc, by.point) < swingClear || nearTo(npc, hips) < landClear);
  const awayOf = (npc: JshCli.Npc, metres: number) => {
    const [dx, dy] = [npc.point.x - mid.x, npc.point.y - mid.y];
    const len = Math.hypot(dx, dy) || 1;
    return { x: npc.point.x + (dx / len) * metres, y: npc.point.y + (dy / len) * metres };
  };
  const walkOff = (npc: JshCli.Npc) =>
    void w.e.move({ npcKey: npc.key, to: awayOf(npc, swingClear), fast: true, near: true }).catch(() => {});
  /** Crawlers in its way rising, who walk off once up */
  const rising = new Set<string>();
  /** Up from their crawl, else already getting up, e.g. as it set off */
  const rise = (npc: JshCli.Npc) => {
    rising.add(npc.key);
    if (npc.anim.crawling) npc.anim.setCrawl(false, true);
  };
  /** Those in its room and beyond its doors, the crowdless too */
  const nearby = () => w.npc.near.inReach(by.key, 0);
  for (const npc of nearby()) {
    if (!inWay(npc)) continue;
    if (npc.anim.inCrawl) rise(npc);
    else if (canBeShoved(npc)) walkOff(npc);
  }
  /** When each was last knocked away */
  const pushedAt = new Map<string, number>();
  const key = `pound-clear ${by.key}`;
  w.e.addKeyedTick(key, () => {
    const now = w.gameTime.now();
    for (const npc of nearby()) {
      if (rising.has(npc.key)) {
        if (npc.anim.inCrawl) continue; // still getting up
        rising.delete(npc.key);
        if (inWay(npc) && canBeShoved(npc)) walkOff(npc);
        continue;
      }
      if (!inWay(npc)) continue;
      if (npc.anim.inCrawl) {
        rise(npc); // crawled in meanwhile
        continue;
      }
      if (!canBeShoved(npc) || npc.isMoving()) continue; // walking off already
      if (now - (pushedAt.get(npc.key) ?? -Infinity) < repushSecs) continue;
      pushedAt.set(npc.key, now);
      void stumbleOff(w, npc, awayOf(npc, pushBy), by.key).catch(() => {}); // else they stay put
    }
  });
  return () => void w.e.keyedTick.delete(key);
}

/** Whether `victim` would lie there once pounded: walls, obstacles and corpses, not the living, who are moved off */
function fits(victim: JshCli.Npc, { lie }: Pound, land: { from: Geom.VectJson; ry: number }) {
  return lieFits(victim, lie, land.ry, land.from, false);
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

/** `a` within `-π` to `π` */
function wrapAngle(a: number) {
  return Math.atan2(Math.sin(a), Math.cos(a));
}

/** Metres from `npc` to `at`: crawling, from the nearest point along their body */
function nearTo(npc: JshCli.Npc, at: Geom.VectJson) {
  const span = npc.crawlSpan;
  if (span === null) return distTo(npc.point, at);
  const [a, b] = span;
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const u = Math.max(0, Math.min(1, ((at.x - a.x) * dx + (at.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return distTo({ x: a.x + u * dx, y: a.y + u * dy }, at);
}

function distTo(a: Geom.VectJson, b: Geom.VectJson) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** The pound, and its mirror falling the other way, each with the fall they lie as — see `layDown` */
const poundClips: { clip: JshCli.AnimationClipKey; lie: JshCli.AnimationClipKey; flip: 1 | -1 }[] = [
  { clip: "scp_1000_pound", lie: "die_back", flip: 1 },
  { clip: "scp_1000_pound_mirror", lie: "die_back_mirror", flip: -1 },
];

type PoundOpts = { npcKey: string; at: string; signal?: AbortSignal };
/** Where the victim rests in its frame — see `pairAtOf` */
type PairAt = NonNullable<ReturnType<typeof pairAtOf>>;
/** One of `poundClips`, with where its victim rests */
type Pound = (typeof poundClips)[number] & { at: PairAt };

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
  /** Metres round them it looks for the navmesh's edge, e.g. a wall, along each of `edgeWays` ways — see `openSide` */
  edgeProbe: 0.6,
  edgeWays: 8,
  /** Where they lie, knocked straight back across in front of it, in their own frame where held: `die_back`'s start, in glTF units — see `layDown` */
  land: { x: -0.306, z: -0.75, turn: 0 },
  /** Their hips once lying, in the same frame */
  hips: { x: -0.306, z: -0.234 },
  /** Metres from it, and from where they land, that others are kept off */
  swingClear: 1,
  landClear: 0.9,
  /** Metres one wandering near is knocked away, and seconds before they may be again */
  pushBy: 0.8,
  repushSecs: 1.5,
} as const;
