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
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey`, wearing scp-610's skin, holds `at` and breathes into their face, and they break free. Sat or lying, it pulls them off first.
 * They stagger about clawing at themselves, then the nerves spread and they move as scp-610 does.
 * Paused or killed whilst held, they go uninfected. Whilst they stagger, it stops there, the infection going no further
 */
export async function infect(w: JshCli.WorldState, { npcKey, at, signal }: InfectOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot infect themself");
  await by.anim.attack.acting; // e.g. still letting go
  if (w.npc.npcToDoable[victim.key] == null && !canBeShoved(victim)) throw Error("not infectable");
  try {
    await whileActing(by.anim, holdNow(w, by, victim, signal), victim);
  } finally {
    unpin(w, by); // a glide pins it, e.g. stepping in as they stand: thrown after, it would stay pinned
  }
  await sicken(w, victim, signal);
}

/** `infect` from pulling them up on, till they break free: aborted meanwhile, they go uninfected */
async function holdNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  if (w.npc.npcToDoable[victim.key] != null) await pullUp(w, by, victim, gap, signal);
  else await approach(w, by, victim, gap);
  if (signal?.aborted) throw Error("paused");
  if (!canBeShoved(victim)) throw Error("not infectable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : infectConfig.glideSecs, signal);
  by.anim.setPose(clip, { force: true });
  attachPair(by, victim);
  settlePair(by, victim, clip, infectConfig.settleSecs);
  const t0 = w.gameTime.now();
  try {
    for (let t = 0; t < infectConfig.letGoSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
        throw Error("interrupted");
    }
  } finally {
    if (victim.anim.attack.pair?.with === by) letGoAt(by, victim);
    unpin(w, by);
  }
  void restAfter(w, by, t0);
}

/** Back in its rest pose once its clip ends, unless it moved on meanwhile */
async function restAfter(w: JshCli.WorldState, by: JshCli.Npc, t0: number) {
  while (by.anim.pose === clip && by.anim.hurt === null && w.gameTime.now() - t0 < by.clips[clip].duration)
    await w.e.wait(0.1);
  if (by.anim.pose === clip && by.anim.hurt === null) by.anim.setPose(by.anim.restKey, { force: true });
}

/** They stagger clawing at themselves, the nerves spread, then they move as scp-610 does. Aborted, it stops, and they are as they were */
async function sicken(w: JshCli.WorldState, victim: JshCli.Npc, signal?: AbortSignal) {
  const { struggleSecs, spreadSecs } = infectConfig;
  const aborted = new Promise<void>((resolve) => signal?.addEventListener("abort", () => resolve(), { once: true }));
  /** Whether it goes on: not aborted, and they are still about, alive */
  const live = () => signal?.aborted !== true && w.n[victim.key] === victim && !victim.anim.dead;
  claw(victim, true);
  try {
    const until = w.gameTime.now() + struggleSecs;
    while (live() && w.gameTime.now() < until) await Promise.race([stagger(w, victim, until), aborted]);
    const t0 = w.gameTime.now();
    for (let t = 0; live() && t < spreadSecs; t = w.gameTime.now() - t0) {
      victim.setFx("nerves", t / spreadSecs);
      await Promise.race([w.e.wait(0.1), aborted]);
    }
    if (!live()) return;
    victim.setFx("nerves", 1);
    victim.setClipsOf("scp-610");
  } finally {
    claw(victim, false);
    if (!live() && w.n[victim.key] === victim && victim.clipsFrom !== "scp-610") victim.syncSkinFx(); // stopped short
  }
}

/** One stumbling walk, towards where the fewest stand near, so their clawing arms stay clear of others */
async function stagger(w: JshCli.WorldState, victim: JshCli.Npc, until: number) {
  const { dash, keepClear } = infectConfig;
  const others = w.npc.near.beside(victim.key, keepClear + dash.max).map(({ npc }) => npc);
  let best = null as null | { to: Geom.VectJson; clear: number };
  for (let i = 0; i < dash.tries; i++) {
    const angle = w.gameTime.random() * 2 * Math.PI;
    const by = dash.min + w.gameTime.random() * (dash.max - dash.min);
    const to = w.e.navNear({ x: victim.point.x + by * Math.cos(angle), y: victim.point.y + by * Math.sin(angle) });
    if (to === null) continue;
    const clear = Math.min(keepClear, ...others.map((o) => Math.hypot(o.point.x - to.x, o.point.y - to.y)));
    if (best === null || clear > best.clear) best = { to, clear };
  }
  const left = until - w.gameTime.now();
  if (best === null) return w.e.wait(Math.min(0.3, left));
  const moved = w.e.move({ npcKey: victim.key, to: best.to, auto: true }).catch(() => {});
  await Promise.race([moved, w.e.wait(Math.min(dash.secs, left))]);
}

/** Both hands claw at their own face and chest, or are let go holding still */
function claw(npc: JshCli.Npc, on: boolean) {
  const off = { fadeSecs: infectConfig.clawOffSecs, hold: true };
  for (const side of ["right", "left"] as const)
    npc.anim.setUpper(on ? clawClip : null, on ? { side } : { side, ...off });
}

type InfectOpts = { npcKey: string; at: string; signal?: AbortSignal };

const clip: JshCli.AnimationClipKey = "scp_610_infect";
const clawClip: JshCli.AnimationClipKey = "infected_claw";

/** scp-610's hold, and the sickness it leaves */
const infectConfig = {
  glideSecs: 0.3,
  settleSecs: 0.3,
  /** Seconds into its clip they break free */
  letGoSecs: 1.8,
  /** Seconds they stagger clawing, then the nerves take to spread */
  struggleSecs: 6,
  spreadSecs: 4,
  /** Each stagger: metres at least and at most, seconds at most, and ways tried */
  dash: { min: 0.8, max: 1.8, secs: 1.6, tries: 6 },
  /** Metres from others beyond which a stagger's end counts as clear */
  keepClear: 2,
  /** Seconds the clawing hands, held still, give way */
  clawOffSecs: 0.3,
};
