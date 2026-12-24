import {
  approach,
  attachPair,
  canBeShoved,
  glide,
  letGo,
  letGoAt,
  nextTickOr,
  pairAtOf,
  scare,
  settlePair,
  shudder,
  stumbleOff,
  unpin,
  whileActing,
} from "@npc-cli/ui__world/actions";
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey` grips `at` by the arm and lays its palm on their forehead by `clip`, keyed for its own body.
 * They shudder, then it shoves them off and they stumble. Sat or lying, it pulls them up first, else scares them off their seat.
 * Paused or killed before the shove, it lets go and they stand
 */
export async function transmitBy(w: JshCli.WorldState, { npcKey, at, signal }: JshCli.TouchOpts, clip: Clip) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot transmit to themself");
  await by.anim.attack.acting; // e.g. still letting go
  if (w.npc.npcToDoable[victim.key] == null && !canBeShoved(victim)) throw Error("not transmittable");
  try {
    await whileActing(by.anim, holdNow(w, by, victim, clip, signal), victim);
  } finally {
    by.anim.lean.keyed = false;
    unpin(w, by); // a glide pins it, e.g. stepping in as they stand: thrown after, it would stay pinned
  }
}

/** `transmitBy` from pulling them up on */
async function holdNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, clip: Clip, signal?: AbortSignal) {
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  if (w.npc.npcToDoable[victim.key] != null)
    await pullUp(w, by, victim, gap, signal).catch(async (e) => {
      if (!/cannot pull/.test(e?.message)) throw e;
      await scare(w, by, victim, { hold: false, away: false, signal }); // no way to pull them off: scared off its way
      await approach(w, by, victim, gap);
    });
  else await approach(w, by, victim, gap);
  if (signal?.aborted) throw Error("paused");
  if (!canBeShoved(victim)) throw Error("not transmittable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : transmitConfig.glideSecs, signal);
  by.anim.lean.keyed = true; // keyed for its own hunched body, so never drawn up
  by.anim.setPose(clip, { force: true });
  attachPair(by, victim, 0, { grounded: true }); // keyed at its own size, so they are never lifted
  settlePair(by, victim, clip, transmitConfig.settleSecs);
  const { shudderSecs, letGoSecs, by: far } = transmitConfig;
  let stopShudder = null as null | (() => void);
  const t0 = w.gameTime.now();
  try {
    for (let t = 0; t < letGoSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      if (by.anim.pose !== clip || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
        throw Error("interrupted");
      const shaking = t >= shudderSecs[0] && t < shudderSecs[1];
      if (shaking && stopShudder === null) stopShudder = shudder(victim.anim);
      if (!shaking && stopShudder !== null) {
        stopShudder();
        stopShudder = null;
      }
    }
  } catch (e) {
    stopShudder?.();
    unpin(w, by);
    if (victim.anim.attack.pair?.with === by) letGoAt(by, victim); // they stand where they are
    throw e;
  }
  stopShudder?.();
  letGo(by, victim);
  unpin(w, by);
  // along its facing, whose ahead is -z, as a shove goes
  const to = {
    x: victim.position.x - far * Math.sin(by.rotation.y),
    y: victim.position.z - far * Math.cos(by.rotation.y),
  };
  await Promise.all([stumbleOff(w, victim, to, by.key), restAfter(w, by, clip, t0)]);
}

/** Back in its rest pose once its clip ends, unless it moved on meanwhile */
async function restAfter(w: JshCli.WorldState, by: JshCli.Npc, clip: Clip, t0: number) {
  const playing = () => by.anim.pose === clip && by.anim.hurt === null;
  while (playing() && w.gameTime.now() - t0 < by.clips[clip].duration) await w.e.wait(0.1);
  if (playing()) by.anim.setPose(by.anim.restKey, { force: true });
}

type Clip = JshCli.AnimationClipKey;

/** The grip and shove of scp-1000 and scp-682 */
const transmitConfig = {
  glideSecs: 0.3,
  settleSecs: 0.3,
  /** Seconds into its clip they shudder from and till */
  shudderSecs: [0.5, 3.1],
  /** Seconds into its clip it lets go, as its hands land: their stumble is the shove's reaction */
  letGoSecs: 3.2,
  /** Metres they stumble on from there */
  by: 1.2,
};
