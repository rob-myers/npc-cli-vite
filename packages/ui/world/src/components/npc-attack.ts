import type { UseStateRef } from "@npc-cli/util";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { HitImpact, NpcAnimation } from "./npc-animation";
import type { State as WorldState } from "./World";

/** An npc's part in an attack, as either side: a shove's stumble or fall, or a statue's held pose */
export function newAttack(): Attack {
  return { acting: null, targetedBy: null, stumble: null, downed: null, statue: null, pair: null };
}

/** The next tick, else `signal`'s reason once it aborts, even whilst the World is paused: e.g. its jsh paused */
export function nextTickOr(w: UseStateRef<WorldState>, signal?: AbortSignal) {
  if (signal === undefined) return w.npc.nextTick();
  signal.throwIfAborted();
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    void w.npc.nextTick().then(() => (signal.removeEventListener("abort", onAbort), resolve()));
  });
}

/** Hit whilst knocked down: a kill leaves them dead where they lie, else it only jolts them */
export function hitDowned(anim: NpcAnimation, impact?: HitImpact) {
  const { hurt } = anim;
  if (impact?.outcome !== "kill" || hurt === null) return;
  anim.attack.downed = null;
  anim.dead = true;
  if (hurt.secs >= anim.npc.clips[hurt.key].duration) anim.holdStill(); // else as the fall ends
  anim.w.events.next({ key: "npc-hurt", npcKey: anim.npc.key, clip: hurt.key, dead: true });
}

/** Knocked down: the fall plays out and is held, alive, until `downed.until` passes. Then they get up */
export function tickDowned(anim: NpcAnimation, delta: number) {
  const { hurt } = anim;
  const { downed } = anim.attack;
  if (hurt === null || downed === null) return;
  const { duration } = anim.npc.clips[hurt.key];
  if (hurt.secs < duration) {
    hurt.secs += delta * (hurt.rate ?? 1);
    if (hurt.secs >= duration) anim.holdPose();
  } else if (anim.w.gameTime.now() >= downed.until) {
    anim.setHurt(null);
  }
}

/**
 * Mid-attack whilst `run` runs: its next attack waits for it.
 * Its `victim` makes way for no one meanwhile — see `sidestep`.
 */
export function whileActing<T>(anim: NpcAnimation, run: Promise<T>, victim?: Npc): Promise<T> {
  const by = anim.npc.key;
  anim.attack.acting = run;
  if (victim !== undefined) victim.anim.attack.targetedBy = by;
  return run.finally(() => {
    if (anim.attack.acting === run) anim.attack.acting = null;
    if (victim?.anim.attack.targetedBy === by) victim.anim.attack.targetedBy = null;
  });
}

/** A statue lets go of `key`'s held frame once its attack is over, back in its rest pose at once: never left reaching out */
export function endStatueHold(anim: NpcAnimation, key: AnimationClipKey) {
  if (anim.attack.statue?.key !== key) return; // e.g. moved on meanwhile
  anim.attack.statue = null;
  anim.setPose(anim.restKey, { force: true, fade: 0 });
}

/** A statue's held frame: set before the mixer runs, so its pose never moves */
export function tickStatueHold(anim: NpcAnimation) {
  const held = anim.attack.statue;
  if (held === null || anim.pose !== held.key) return;
  const action = anim.mixer.existingAction(anim.npc.clips[held.key]);
  if (action !== null) [action.time, action.paused] = [held.secs, true];
}

export type Attack = {
  /** An attack of theirs still playing out, e.g. a shove's follow-through: their next waits for it */
  acting: null | Promise<unknown>;
  /** By whom an attack under way is against them: they make way for no one meanwhile — see `whileActing` */
  targetedBy: null | string;
  /** Stumbling from a shove, driven by hand: the crowd's walkers ignore them — see `npc-shove` */
  stumble: null | { way: JshCli.StumbleWay };
  /** Knocked down alive, held on the fall's last frame until `until` in game seconds, then up — see `npc-shove` */
  downed: null | {
    until: number;
    /** Rising, they go no further than sitting, then sink into `collapsed` — see `anim.sitUp` */
    sitUp?: boolean;
  };
  /** A statue's held frame of an attacker's clip: its rest until it next moves — see `statueFrames` */
  statue: null | { key: AnimationClipKey; secs: number };
  /** Holding someone, or held by them — see `npc-pair` */
  pair: null | {
    with: Npc;
    role: "attacker" | "victim";
    twist?: number;
    lie?: Geom.VectJson;
    up?: number;
    /** How far they were from their place and facing in their holder's frame as held, eased away — see `settlePair` */
    settle?: { x: number; z: number; turn: number; from: number; secs: number };
  };
};
