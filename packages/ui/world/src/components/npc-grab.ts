import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { endStatueHold, whileActing } from "./npc-attack";
import { fallsBackFrom, inTheWayBack, lieShiftBack } from "./npc-fall";
import { attachPair, dropLetGo, dropPair, pairAtOf, releasePair, victimKeyOf } from "./npc-pair";
import { approach, canBeShoved, glide, isPausedError, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * `npcKey` walks up to `at`, who turns to it, grabs them and attacks by `kind` (`grabClips`), then throws them down
 * lifeless: dead, else with `faint` unconscious until revived. Done once they lie. A statue holds one frame throughout
 */
export async function grab(
  w: UseStateRef<WorldState>,
  { kind, npcKey, at, faint = false, task, paused: isPaused = () => false }: JshCli.GrabOpts,
) {
  const clips = grabClips[kind];
  /** Their eyes shut: from here a kill no longer stops it, so they end lifeless */
  let lifeless = false;
  /** The next tick, which cancelling `task` ends at once until they are lifeless */
  const tick = () => (task === undefined || lifeless ? w.npc.nextTick() : task.wait(w.npc.nextTick()));
  /** Held by a pause, never once killed */
  const paused = () => task?.isCancelled !== true && isPaused();
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  /** Each part in turn, from `from` seconds in: a statue holds its frame whilst the victim plays their half */
  const show = (key: AnimationClipKey, from = 0) => {
    const [who, shown] = by.isStatue ? [victim, victimKeyOf(key)] : [by, key];
    who.anim.setPose(shown, { force: true });
    const action = who.anim.mixer.existingAction(who.clips[shown]);
    if (action !== null) action.time = from;
  };
  /** Game seconds, longer whilst it holds them, paused before it lets go. `each` is given the share gone */
  const wait = async (secs: number, each?: (u: number) => void) => {
    for (let t = 0; t < secs; ) {
      if (paused()) await holdOn();
      const from = w.gameTime.now();
      await tick();
      t += w.gameTime.now() - from;
      each?.(Math.min(1, t / secs));
    }
  };
  /**
   * Paused, it holds them, then picks up where it was: struggling, else limp once their eyes shut.
   * Someone in front, it leans back. Once thrown, they fall regardless
   */
  const holdOn = async () => {
    if (victim.anim.pose === victimKeyOf(clips.drop)) return; // the throw, once begun, always completes
    const who = by.isStatue ? victim : by;
    const key = who.anim.pose;
    const action = who.anim.mixer.existingAction(who.clips[key]);
    const time = action?.time ?? 0; // it runs on as it fades out
    const limp = victim.anim.eyes.look === "shut";
    for (let shown: null | AnimationClipKey = null; paused(); await tick()) {
      const leaning: boolean = shown !== null && shown === clips.holdBack;
      const hold: AnimationClipKey = limp
        ? clips.hang
        : clips.holdBack !== null && !by.isStatue && inFront(w, by, victim, leaning ? frontLetGo : frontWithin)
          ? clips.holdBack
          : clips.hold;
      if (hold !== shown) show(hold);
      shown = hold;
    }
    if (limp) return; // they hang on till dropped, never back to their struggle
    if (action === null) return;
    who.anim.setPose(key, { force: true });
    action.time = time; // `setPose` played it afresh
  };
  if (by === victim) throw Error(`cannot ${kind} themself`);
  if (by.isStatue && !clips.statue) throw Error(`a statue cannot ${kind}`);
  const before = by.anim.attack.acting; // e.g. another grab, which a kill of this one stops waiting for
  if (before !== null) await (task === undefined ? before : task.wait(before));
  if (by.anim.attack.pair != null) throw Error("already holding");
  if (!canBeGrabbed(victim)) throw Error("not grabbable");

  // mid-attack from here, so none make way for it
  await whileActing(
    by.anim,
    (async () => {
      const { seize, act, hang, drop } = clips;
      const pairAt = pairAtOf(by, seize);
      if (pairAt === null) throw Error(`${seize}: no victim half`);
      const reach = Math.hypot(pairAt.x, pairAt.z);
      const spot = grabSpot(w, by, victim, reach);
      /** Where it will hold them from, turning them both about it before the throw. Else it walks straight up to them */
      const away = Math.atan2(by.position.x - victim.position.x, by.position.z - victim.position.z);
      const pivot = spot ?? {
        x: victim.position.x + reach * Math.sin(away),
        y: victim.position.z + reach * Math.cos(away),
      };
      const facing = Math.atan2(victim.position.x - pivot.x, victim.position.z - pivot.y);
      // nowhere at all, e.g. in a crowd: see `docs/pending/npc-carry.md`
      if (fallTurn(victim, pivot, facing) === null) throw Error("no room to fall");
      try {
        if (spot !== null && by.distanceTo(spot) > grabFrom) {
          // walked straight into the grab, never slowing to arrive
          let walking = true;
          let stopped: unknown = null;
          void w.e
            .move({ npcKey, to: spot, shuffle: false, arrive: false })
            .catch((e) => (stopped = e))
            .finally(() => (walking = false));
          // its move ends short of the spot whilst it walks on: watched until near
          while ((walking || by.isMoving()) && by.distanceTo(spot) > grabFrom) {
            if (paused()) throw Error("paused");
            await tick();
          }
          if (isPausedError(stopped)) throw stopped;
        }
        // nowhere to stand, or not got there: straight up to them
        if (spot === null || by.distanceTo(spot) > 0.3 + grabFrom) await approach(w, by, victim, reach);
        if (!canBeGrabbed(victim)) throw Error("not grabbable"); // e.g. hit meanwhile
      } catch (e) {
        // its walk never idles on arriving, else it walks on the spot, e.g. paused or killed meanwhile
        by.anim.startIdle({ force: true });
        throw e;
      }

      victim.rejectAll(Error("grabbed")); // they stand to be met
      if (by.isMoving()) by.anim.startIdle({ force: true }); // still striding: stopped, its seize then taking over
      by.anim.stopSecs = 0;
      // its hands meet them exactly where the clip has them, turned to them as it closes. It turns them round itself
      await glide(w, by, victim, reach, by.isStatue ? 0 : 0.2); // hard pinned until done
      if (w.phasers?.isArmed(victim.key)) w.phasers.disarm(victim.key); // as a knock-down does
      /** Radians they face away from facing it, which `attack_crush_turn` takes away. A statue has them in its arms at once */
      const twist = by.isStatue
        ? 0
        : deltaAngle(
            Math.atan2(victim.position.x - by.position.x, victim.position.z - by.position.z),
            victim.rotation.y,
          );
      const turned = Math.abs(twist) > turnAbove;
      attachPair(by, victim, twist);

      const secs = (key: AnimationClipKey) => by.clips[key].duration;
      let dropped = false;
      try {
        if (by.isStatue) {
          // the attack's last frame, which the victim's root is held to — see `tickHeld`
          by.anim.attack.statue = { key: act, secs: secs(act) };
          by.anim.setPose(act, { force: true, fade: 0 });
          victim.anim.setPose(victimKeyOf(act), { force: true, fade: 0 }); // in its arms at once
        }
        if (turned) {
          const turn = twist > 0 ? "attack_crush_turn_mirror" : "attack_crush_turn"; // chest first, the way they turn
          show(turn);
          await wait(secs(turn));
        }
        if (!by.isStatue) {
          // turned, from where the turn hands over: its hands round them
          const from = turned ? clips.seizeFrom : 0;
          show(seize, from);
          await wait(secs(seize) - from);
        }
        show(act);
        await wait(shutAt * secs(act));
        victim.anim.setEyes("shut"); // as the life goes out of them
        lifeless = true;
        await wait((1 - shutAt) * secs(act));
        // limp in its arms, both turn about it at the last, so they fall back with room
        const [ry0, delta] = [by.rotation.y, fallTurn(victim, by.point) ?? 0];
        if (delta !== 0) {
          by.anim.face.target = ry0 + delta;
          show(hang);
          const turnSecs = Math.max(pairTurnMin, Math.abs(delta) / pairTurnRate);
          await wait(turnSecs, (u) => (by.rotation.y = ry0 + delta * u * u * (3 - 2 * u)));
        }
        // whoever stands where they will fall steps aside meanwhile
        for (const { npc, to } of inTheWayBack(victim.anim, victim.rotation.y, victim.point))
          if (npc !== by) void w.e.move({ npcKey: npc.key, to, fast: true, near: true }).catch(() => {});
        show(drop);
        const letGo = dropLetGo[drop] ?? 0;
        await wait(letGo * secs(drop));
        const pair = victim.anim.attack.pair;
        if (pair !== null) pair.lie = lieShiftBack(victim.anim, victim.rotation.y); // clear of walls, and whoever stayed
        endStatueHold(by.anim, act); // a statue's arms open at once as they fall
        await wait((1 - letGo) * secs(drop));
        dropped = true;
      } finally {
        endStatueHold(by.anim, act); // a statue lets go at once
        const held = victim.anim.attack.pair?.with === by;
        if (held && dropped) dropPair(by, victim, faint);
        else if (held) await releasePair(by, victim, clips.release); // killed, or hit meanwhile: set down alive
        unpin(w, by);
      }
      w.events.next({ key: clips.event, npcKey: victim.key, by: by.key, faint });
    })(),
    victim,
  );
}

/**
 * Where `by` stands `reach` from `victim` to grab them: along the line between them, else turned either way.
 * It turns them after, so they fall back with room. `null` if nowhere
 */
function grabSpot(w: UseStateRef<WorldState>, by: Npc, victim: Npc, reach: number) {
  const { x, z } = victim.position;
  const along = Math.atan2(by.position.x - x, by.position.z - z);
  for (const turn of grabTurns) {
    const [dx, dz] = [Math.sin(along + turn), Math.cos(along + turn)];
    const spot = { x: x + dx * reach, y: z + dz * reach };
    if (w.npc.getClosestPoly(spot, 0.1).success === false) continue;
    const slide = victim.getSlideResult({ x: dx * reach, y: dz * reach }, victim.openDoorsFilter);
    if (slide !== null && Math.hypot(slide.groundPoint.x - spot.x, slide.groundPoint.y - spot.y) <= 0.05) return spot;
  }
  return null;
}

/** Radians both turn about `pivot`, least first, so `victim` facing `ry` falls back with room. `null` if none does */
function fallTurn(victim: Npc, pivot: Geom.VectJson, ry = victim.rotation.y) {
  const [vx, vz] = [victim.position.x - pivot.x, victim.position.z - pivot.y];
  for (const delta of grabTurns) {
    const [s, c] = [Math.sin(delta), Math.cos(delta)];
    const at = { x: pivot.x + vx * c + vz * s, y: pivot.y - vx * s + vz * c };
    if (fallsBackFrom(victim.anim, ry + delta, at)) return delta;
  }
  return null;
}

/** Whether a third npc stands within `within` metres of `victim`, beyond them from `by` */
function inFront(w: UseStateRef<WorldState>, by: Npc, victim: Npc, within: number) {
  const [dx, dz] = [victim.position.x - by.position.x, victim.position.z - by.position.z];
  return w.npc.near.inReach(by.key).some((other) => {
    const [ox, oz] = [other.position.x - victim.position.x, other.position.z - victim.position.z];
    return other !== victim && ox * dx + oz * dz > 0 && Math.hypot(ox, oz) < within;
  });
}

/** Whether `npc` can be grabbed: as shoved, but never a statue. Held or holding, they cannot be */
function canBeGrabbed(npc: Npc) {
  return canBeShoved(npc) && npc.isStatue === false;
}

/** Radians from the line between them the attacker may stand off, nearest first */
const grabTurns = [0, 0.5, -0.5, 1, -1, 1.6, -1.6, 2.2, -2.2, Math.PI];

/** Radians they may face away from it and still be seized as they stand, else it turns them round first */
const turnAbove = 0.35;
/** Each grab attack's clips. Facing away, both are first turned by `attack_crush_turn` */
const grabClips: Record<JshCli.GrabKind, GrabClips> = {
  bite: {
    seize: "attack_crush_stand",
    seizeFrom: 0.2,
    act: "attack_crush",
    hold: "attack_crush_hold",
    holdBack: "attack_crush_hold_back",
    hang: "attack_crush_hang",
    drop: "attack_crush_drop",
    release: "attack_crush_release",
    event: "npc-bitten",
    statue: false,
  },
  choke: {
    seize: "attack_choke_stand",
    seizeFrom: 0,
    act: "attack_choke",
    hold: "attack_choke_hold",
    holdBack: null,
    hang: "attack_choke_hang",
    drop: "attack_choke_drop",
    release: "attack_choke_release",
    event: "npc-choked",
    statue: true,
  },
};

/** The share of the attack clip at which their eyes shut */
const shutAt = 0.6;

/** Radians a second it turns them both, holding them */
const pairTurnRate = 2.5;
/** Seconds a turn of theirs takes at least */
const pairTurnMin = 0.4;

/** Metres from the victim a third npc in front makes it lean back, drawing them in */
const frontWithin = 0.8;
/** Metres from the victim all must be for it to stand up again */
const frontLetGo = 1;

/** Metres from its spot it stops walking and grabs, closing the rest as it seizes them */
const grabFrom = 0.35;

type GrabClips = {
  /** Lifts them, from `seizeFrom` seconds in once `attack_crush_turn` has turned them */
  seize: AnimationClipKey;
  seizeFrom: number;
  act: AnimationClipKey;
  /** Paused: struggling, else leaning back for someone in front, else limp */
  hold: AnimationClipKey;
  holdBack: null | AnimationClipKey;
  hang: AnimationClipKey;
  drop: AnimationClipKey;
  release: AnimationClipKey;
  event: "npc-bitten" | "npc-choked";
  /** Whether a statue may, holding the attack's last frame throughout */
  statue: boolean;
};
