import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import { defaultFadeSecs } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { whileActing } from "./npc-attack";
import { fallsBackFrom, inTheWayBack, lieShiftBack } from "./npc-fall";
import { attachPair, dropHoldArms, dropLetGo, dropPair, letGoAt, pairAtOf, releasePair } from "./npc-pair";
import { approach, canBeShoved, glide, isPausedError, unpin } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * `npcKey` walks up to `at`, turns them to face it if need be, and lifts them. Held from then on, they go where it walks
 * until `letGo`. A pause on the way makes it start afresh. Cancelling `task` before they are held puts them down
 */
export async function grab(
  w: UseStateRef<WorldState>,
  { npcKey, at, task, paused = () => false, fast }: JshCli.GrabOpts,
) {
  const tick = () => (task === undefined ? w.npc.nextTick() : task.wait(w.npc.nextTick()));
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  const wait = async (secs: number) => {
    for (let t = 0; t < secs; ) {
      const from = w.gameTime.now();
      await tick();
      t += w.gameTime.now() - from;
    }
  };
  /** Shows `key` from `from` seconds in */
  const show = (key: AnimationClipKey, from = 0) => {
    by.anim.setPose(key, { force: true });
    const action = by.anim.mixer.existingAction(by.clips[key]);
    if (action !== null) action.time = from;
  };
  if (by === victim) throw Error("cannot grab themself");
  if (by.isStatue) throw Error("a statue cannot grab");
  if (by.anim.attack.pair != null) throw Error("already holding");
  if (!canBeShoved(by)) throw Error("cannot grab now"); // e.g. down, or held
  if (!canBeGrabbed(victim)) throw Error("not grabbable");
  const before = by.anim.attack.acting;
  if (before !== null) await (task === undefined ? before : task.wait(before));

  // mid-attack from here, so none make way for it
  await whileActing(
    by.anim,
    (async () => {
      const seize: AnimationClipKey = "attack_grab_stand";
      const pairAt = pairAtOf(by, seize);
      if (pairAt === null) throw Error(`${seize}: no victim half`);
      const reach = Math.hypot(pairAt.x, pairAt.z);
      const spot = grabSpot(w, by, victim, reach);
      try {
        if (spot !== null && by.distanceTo(spot) > grabFrom) {
          // walked straight into the grab, never slowing to arrive
          let walking = true;
          let stopped: unknown = null;
          void w.e
            .move({ npcKey, to: spot, shuffle: false, arrive: false, fast })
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
      // its hands meet them exactly where the clip has them, turned to them as it closes
      await glide(w, by, victim, reach, 0.2); // hard pinned until held
      if (w.phasers?.isArmed(victim.key)) w.phasers.disarm(victim.key); // as a knock-down does
      /** Radians they face away from facing it, which `attack_grab_turn` takes away */
      const twist = deltaAngle(
        Math.atan2(victim.position.x - by.position.x, victim.position.z - by.position.z),
        victim.rotation.y,
      );
      const turned = Math.abs(twist) > turnAbove;
      attachPair(by, victim, twist);
      const secs = (key: AnimationClipKey) => by.clips[key].duration;
      let held = false;
      try {
        if (turned) {
          const turn = twist > 0 ? "attack_grab_turn_mirror" : "attack_grab_turn"; // chest first, the way they turn
          show(turn);
          await wait(secs(turn));
        }
        const from = turned ? seizeFrom : 0; // from where the turn hands over: its hands round them
        show(seize, from);
        await wait(secs(seize) - from);
        held = true;
      } finally {
        unpin(w, by); // it walks from here, holding them
        const pair = by.anim.attack.pair;
        if (held && pair !== null) {
          pair.hold = "attack_grab_hold";
          // upright, its arms take the hold at once: the lift ends on the hold's first frame
          if (by.uprightIdle !== null)
            for (const side of ["right", "left"] as const) by.anim.setUpper(pair.hold, { side, played: true });
          by.anim.setPose(by.anim.restKey, { force: true });
        } else if (victim.anim.attack.pair?.with === by) await releasePair(by, victim, "attack_grab_release");
      }
    })(),
    victim,
  );
}

/**
 * `npcKey` lets go of whom it holds: put down alive, thrown down dead (else `faint`), laid down dead or unconscious at
 * once (unseen), or let go to escape
 */
export async function letGo(w: UseStateRef<WorldState>, { npcKey, as }: JshCli.LetGoOpts) {
  const by = w.npc.get(npcKey);
  const pair = by.anim.attack.pair;
  if (pair?.role !== "attacker") throw Error("not holding");
  const victim = pair.with;
  if (as === "put-down" || as === "escape") return releasePair(by, victim, "attack_grab_release");
  if (as === "dead" || as === "unconscious") return dropPair(by, victim, as === "unconscious");
  await throwDown(w, by, victim, as === "thrown-unconscious");
}

/** Thrown down lifeless: both turn about it first so they fall back with room, whoever stands there stepping aside */
async function throwDown(w: UseStateRef<WorldState>, by: Npc, victim: Npc, faint: boolean) {
  const wait = async (secs: number) => {
    for (const until = w.gameTime.now() + secs; w.gameTime.now() < until; ) await w.npc.nextTick();
  };
  const [ry0, delta] = [by.rotation.y, fallTurn(victim, by.point) ?? 0];
  if (delta !== 0) {
    by.anim.face.target = ry0 + delta;
    const turnSecs = Math.max(pairTurnMin, Math.abs(delta) / pairTurnRate);
    for (const from = w.gameTime.now(); w.gameTime.now() - from < turnSecs; await w.npc.nextTick()) {
      const u = Math.min(1, (w.gameTime.now() - from) / turnSecs);
      by.rotation.y = ry0 + delta * u * u * (3 - 2 * u);
    }
  }
  for (const { npc, to } of inTheWayBack(victim.anim, victim.rotation.y, victim.point))
    if (npc !== by) void w.e.move({ npcKey: npc.key, to, fast: true, near: true }).catch(() => {});
  const drop: AnimationClipKey = "attack_grab_drop";
  const pair = by.anim.attack.pair;
  if (pair !== null) pair.hold = undefined; // its own clips from here, not the hold's
  dropHoldArms(by.anim);
  by.anim.setPose(drop, { force: true });
  const secs = by.clips[drop].duration;
  await wait(dropLetGo * secs);
  const held = victim.anim.attack.pair;
  if (held !== null) held.lie = lieShiftBack(victim.anim, victim.rotation.y); // clear of walls, and whoever stayed
  await wait((1 - dropLetGo) * secs);
  if (victim.anim.attack.pair?.with === by) dropPair(by, victim, faint);
}

/**
 * Whilst it holds someone, before its mixer: the hold, else pulled in for someone just beyond them.
 * Walking, the hold's arms over its gait
 */
export function tickCarrying(anim: NpcAnimation) {
  const pair = anim.attack.pair;
  if (pair?.role !== "attacker" || pair.hold === undefined) return;
  const was = pair.hold;
  const within = was === "attack_grab_hold_back" ? frontLetGo : frontWithin;
  const hold = inFront(anim.w, anim.npc, pair.with, within) ? "attack_grab_hold_back" : "attack_grab_hold";
  pair.hold = hold;
  // laid over a gait, or an upright idle (`uprightIdle`). Its lean hands over as the pose cross-fades, else their head dips into them
  if (anim.moving === true || anim.npc.uprightIdle !== null) {
    for (const side of ["right", "left"] as const)
      if (anim.upperOf(side).key !== hold) anim.setUpper(hold, { side, fadeSecs: defaultFadeSecs });
  } else if (anim.pose.startsWith("attack_grab_hold")) {
    dropHoldArms(anim, defaultFadeSecs);
    if (anim.pose === was && hold !== was) anim.setPose(hold);
  }
}

/** Shot, whether its hold on them ends: by `w.e.carryInterrupt`, else on a `down` or `kill` of either */
export function interrupts(w: UseStateRef<WorldState>, npc: Npc, outcome: JshCli.ShotOutcome) {
  const pair = npc.anim.attack.pair;
  if (pair == null) return false;
  const [carrier, victim] = pair.role === "attacker" ? [npc, pair.with] : [pair.with, npc];
  const meet = { npcKey: npc.key, carrier: carrier.key, victim: victim.key, outcome };
  let decided: undefined | boolean;
  try {
    decided = w.e.carryInterrupt?.(meet);
  } catch (e) {
    console.warn("w.e.carryInterrupt threw", e);
  }
  if ((decided ?? (outcome === "down" || outcome === "kill")) === false) return false;
  letGoAt(carrier, victim);
  carrier.rejectAll(Error("interrupted"));
  w.events.next({ key: "grab-interrupted", npcKey: victim.key, by: carrier.key });
  return true;
}

/**
 * Where `by` stands `reach` from `victim` to grab them: along the line between them, else turned either way.
 * `null` if nowhere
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
/** Seconds into `attack_grab_stand` that `attack_grab_turn` ends on */
const seizeFrom = 0.2;

/** Radians a second it turns them both, holding them */
const pairTurnRate = 2.5;
/** Seconds a turn of theirs takes at least */
const pairTurnMin = 0.4;

/** Metres from the victim a third npc in front makes it pull them in */
const frontWithin = 0.8;
/** Metres from the victim all must be for it to hold them out again */
const frontLetGo = 1;

/** Metres from its spot it stops walking and grabs, closing the rest as it seizes them */
const grabFrom = 0.35;
