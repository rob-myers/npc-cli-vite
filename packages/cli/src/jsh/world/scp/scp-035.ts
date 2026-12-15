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
import { deltaAngle } from "maath/misc";
import { placedAt, pullUp } from "./pull-up";

/**
 * `npcKey`, wearing scp-035's mask, takes `at`'s face in its hands and draws it to its own: the mask passes over.
 * `at` is its new host, decayed as its hosts are, and the old host is left brain dead.
 * Once `signal` aborts, e.g. its jsh paused, it lets go at once: if not yet passed, the mask goes back
 */
export async function mask(w: JshCli.WorldState, { npcKey, at, signal }: JshCli.MaskOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot mask themself");
  if (!wearsMask(by)) throw Error("wears no mask");
  if (wearsMask(victim)) throw Error("already masked");
  await by.anim.attack.acting; // e.g. a shove still following through
  const pairAt = pairAtOf(by, "attack_mask");
  if (pairAt === null) throw Error("attack_mask: no victim half");
  await pullUp(w, by, victim, Math.hypot(pairAt.x, pairAt.z), signal); // sat or lying, off onto the floor
  if (!canBeShoved(victim)) throw Error("not maskable");
  await whileActing(by.anim, maskNow(w, by, victim, signal), victim);
}

/** Whether `npc` wears scp-035's mask: as their own remap, else as scp-035 itself */
export function wearsMask(npc: JshCli.Npc) {
  return faceOf(npc) === maskConfig.skinKey;
}

/** The skin whose face overlay `npc` shows: their own remap's, else their skin's */
function faceOf(npc: JshCli.Npc) {
  return (npc.skinPatches ?? []).find((p) => p.by === undefined && p.key === maskKey)?.skinKey ?? npc.skinKey;
}

/** `mask` from walking up to them on, mid-attack */
async function maskNow(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc, signal?: AbortSignal) {
  const clip: JshCli.AnimationClipKey = "attack_mask";
  const at = pairAtOf(by, clip);
  if (at === null) throw Error(`${clip}: no victim half`);
  const gap = Math.hypot(at.x, at.z);
  await approach(w, by, victim, gap);
  if (!canBeShoved(victim)) throw Error("not maskable"); // e.g. hit meanwhile
  if (by.isMoving()) by.anim.startIdle({ force: true });
  await glide(w, by, victim, gap, placedAt(by, victim, gap) ? 0 : maskConfig.glideSecs, signal);
  const { gripSecs, passSecs, decaySecs, limpSecs, grabOver, settleSecs } = maskConfig;
  /** Radians they face off facing it: far off, they are grabbed and turned round first */
  const twist = deltaAngle(by.rotation.y + at.turn, victim.rotation.y);
  const grab: null | JshCli.AnimationClipKey =
    Math.abs(twist) <= grabOver ? null : twist > 0 ? "attack_grab_turn" : "attack_grab_turn_mirror";
  by.anim.setPose(grab ?? clip, { force: true });
  attachPair(by, victim, grab === null ? 0 : twist);
  settlePair(by, victim, grab ?? clip, settleSecs, grab === null); // a grab turns them itself
  /** How far the mask has passed, `0` to `1` */
  let passed = 0;
  /** Their effect before, kept if cut short */
  const prior = victim.fx;
  const decayed = prior?.kind === "decay" ? prior.amount : 0;
  /** Still holding them in `key`, else interrupted */
  const holding = (key: JshCli.AnimationClipKey) => {
    if (by.anim.pose !== key || by.anim.hurt !== null || victim.anim.attack.pair?.with !== by)
      throw Error("interrupted");
  };
  let t0 = w.gameTime.now();
  try {
    if (grab !== null) {
      while (w.gameTime.now() - t0 < by.clips[grab].duration) {
        await nextTickOr(w, signal);
        holding(grab);
      }
      by.anim.setPose(clip, { force: true });
      t0 = w.gameTime.now();
    }
    for (let t = 0; t < limpSecs; t = w.gameTime.now() - t0) {
      await nextTickOr(w, signal);
      holding(clip);
      if (t >= gripSecs && victim.anim.eyes.look !== "scared") victim.anim.setEyes("scared");
      const u = between(t, passSecs);
      if (u > passed) shiftMask(by, victim, passed, (passed = u));
      if (t >= decaySecs[0]) victim.setFx("decay", Math.max(decayed, between(t, decaySecs))); // a host is decayed
    }
  } catch (e) {
    if (passed < 1) {
      keepMask(by, victim); // back on its old host
      victim.setFx(prior?.kind ?? "none", prior?.amount);
      throw e;
    }
    if (e !== signal?.reason) throw e; // passed, a pause only lets go sooner
  } finally {
    if (victim.anim.attack.pair?.with === by) letGoAt(by, victim);
    victim.anim.setEyes("open");
    unpin(w, by);
  }
  // the mask's walk and idle go with it
  victim.setClipsOf(maskConfig.skinKey);
  by.setFx("decay", 1);
  // dazed a moment, they go brain dead slowly, whatever stops the act meanwhile
  void w.e
    .wait(maskConfig.dazeSecs)
    .then(() => w.n[by.key] === by && by.setClipsOf(deathConfig.limpSet, maskConfig.brainDeadFadeSecs));
  w.events.next({ key: "npc-masked", npcKey: victim.key, by: by.key });
  // the new host's decay fades in, as the old host stands brain dead
  void (async () => {
    for (let t = w.gameTime.now() - t0; t < decaySecs[1] && w.n[victim.key] === victim; t = w.gameTime.now() - t0) {
      victim.setFx("decay", Math.max(decayed, between(t, decaySecs)));
      await w.npc.nextTick();
    }
    if (w.n[victim.key] === victim) victim.setFx("decay", 1);
  })();
}

/**
 * The mask dithered off `by`'s face and onto `victim`'s, `u` of the way.
 * Placed by the pass until done, so either keeps their own remap: then it is the new host's own
 */
function shiftMask(by: JshCli.Npc, victim: JshCli.Npc, from: number, u: number) {
  if (from === 0) {
    // scp-035 itself takes their face instead, as its own is the mask
    by.remapSkin(by.skinKey === maskConfig.skinKey ? `face+:${faceOf(victim) ?? "own"}` : maskOff);
    by.remapSkin(maskConfig.remap, { by: owner, share: 1 });
    victim.remapSkin(maskConfig.remap, { by: owner, share: 0 });
  }
  by.shareSkin(owner, 1 - u);
  victim.shareSkin(owner, u);
  if (u < 1) return;
  by.remapSkin("reset", { by: owner });
  victim.remapSkin("reset", { by: owner });
  victim.remapSkin(maskConfig.remap);
}

/** The mask back on `by` as its own, none on `victim`: a pass cut short */
function keepMask(by: JshCli.Npc, victim: JshCli.Npc) {
  by.remapSkin("reset", { by: owner });
  by.remapSkin(by.skinKey === maskConfig.skinKey ? maskOff : maskConfig.remap);
  victim.remapSkin("reset", { by: owner });
}

/** How far `t` is through `[from, to]`, `0` to `1`, eased in and out */
function between(t: number, [from, to]: readonly [number, number]) {
  const v = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return v * v * (3 - 2 * v);
}

/** scp-035's mask, its skin's face overlay, worn by it or as a remap, and its passing — see `docs/scp-attacks.md` */
const maskConfig = {
  remap: "face+:scp-035",
  skinKey: "scp-035",
  /** Seconds it glides into the clip's own gap, turning to them */
  glideSecs: 0.3,
  /** Seconds the victim takes to ease into their place, facing it */
  settleSecs: 0.5,
  /** Seconds into `attack_mask` its hands meet their face */
  gripSecs: 0.6,
  /** Seconds into it the faces meet, the mask passing from one to the other */
  passSecs: [1.8, 2.4],
  /** Seconds into it the new host's decay fades in, as a host's always is */
  decaySecs: [1.8, 3.6],
  /** Seconds into it the old host, the mask gone, lets go */
  limpSecs: 2.6,
  /** Seconds they then stand dazed, as they were, before going brain dead */
  dazeSecs: 0.8,
  /** Seconds the brain dead clips fade in over: their head sinks slowly */
  brainDeadFadeSecs: 1.5,
  /** Radians off facing it past which they are grabbed and turned first (`attack_grab_turn`), else eased round */
  grabOver: 0.6,
} as const;

/** Whose skin patches the mask's are as it passes — see `npc.remapSkin` */
const owner = "mask";
/** The mask's patch key, and the remap taking that part back, e.g. `face.overlay` and `face+:own` */
const maskKey = "face.overlay";
const maskOff = maskConfig.remap.replace(/:.*/, ":own");
