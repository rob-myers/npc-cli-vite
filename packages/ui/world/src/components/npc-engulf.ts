import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import { engulfConfig, ghostConfig } from "../const.npc";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { whileActing } from "./npc-attack";
import { type Form, formOf, morph, unmorph } from "./npc-morph";
import { victimKeyOf } from "./npc-pair";
import { approach, canBeShoved } from "./npc-shove";
import type { State as WorldState } from "./World";

/**
 * `npcKey` leaps onto `at` from any side and becomes them: their facing, size, shape and pose.
 * It darkens over them, they are gone, and it shrinks back where they stood
 */
export async function engulf(w: UseStateRef<WorldState>, { npcKey, at }: JshCli.EngulfOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot engulf themself");
  await by.anim.attack.acting; // e.g. a shove still following through
  if (!canBeShoved(victim)) throw Error("not engulfable");

  // mid-attack from here. Its victim may still make way for others, followed by it
  await whileActing(by.anim, engulfNow(w, by, victim));
}

/** `engulf` from walking up to them on, mid-attack */
async function engulfNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc) {
  await approach(w, by, victim, engulfConfig.leapFrom);
  if (!canBeShoved(victim)) throw Error("not engulfable"); // e.g. hit meanwhile

  const clip: AnimationClipKey = "attack_engulf";
  const { coverBy, clearBy, leapSecs, solidSecs, shrinkSecs } = engulfConfig;
  if (by.isMoving()) by.anim.startIdle({ force: true });
  by.anim.stopSecs = 0;
  // out of the crowd, so it never pushes them, nor needs them pinned
  w.npc.removeAgents([by], { keepPhysics: true });
  by.anim.setPose(clip, { force: true });
  const t0 = w.gameTime.now();
  const [x0, z0, ry0] = [by.position.x, by.position.z, by.rotation.y];
  /** How they look, which it takes on: kept once they are gone */
  let form: null | Form = null;
  let [landed, gone] = [false, false];
  try {
    for (let t = 0; t < by.clips[clip].duration; t = w.gameTime.now() - t0) {
      await w.npc.nextTick();
      if (by.anim.pose !== clip || by.anim.hurt !== null) throw Error("interrupted");
      if (!gone && (w.n[victim.key] !== victim || (!landed && !canBeShoved(victim)))) throw Error("missed");
      const leapt = between(t, leapSecs);
      const grown = t < shrinkSecs[0] ? leapt : 1 - between(t, shrinkSecs);
      if (!gone) {
        // tracks them as they go: turned to their facing, on them from when it lands
        by.position.x = x0 + (victim.position.x - x0) * leapt;
        by.position.z = z0 + (victim.position.z - z0) * leapt;
        by.rotation.y = by.anim.face.target = ry0 + deltaAngle(ry0, victim.rotation.y) * leapt;
      }
      w.npc.pushBody(by); // out of the crowd, else its body stays where it set off
      if (!landed && leapt === 1) {
        victim.rejectAll(Error("engulfed"));
        landed = true;
      }
      // they struggle whenever still, e.g. after a sidestep
      if (landed && !gone && victim.anim.pose !== victimKeyOf(clip) && isStill(victim)) struggle(by, victim, clip);
      // their look as it grows, met as it lands, followed as they struggle
      if (!gone) form = formOf(w, victim.skinKey ?? "", { scale: coverBy, skin: false, poseOf: victim }); // its own black skin
      if (form !== null) morph(by, form, grown);
      const clear = t < solidSecs[0] ? leapt : 1 - between(t, solidSecs);
      by.stipple.value = (clearBy * clear) / ghostConfig.stipple;
      if (!landed || gone) continue;
      setRate(victim, clip, 1 - between(t, solidSecs)); // stilled as it darkens
      if (t >= solidSecs[1]) {
        gone = true;
        victim.skinnedMesh.visible = false; // else drawn a frame in its bind pose, till unmounted
        w.e.removeNpcs(victim.key);
        w.events.next({ key: "npc-engulfed", npcKey: victim.key, by: by.key });
      }
    }
  } catch (e) {
    if (!gone && w.n[victim.key] === victim) letGo(victim);
    throw e;
  } finally {
    by.stipple.value = 0;
    unmorph(by);
    by.anim.setPose(by.anim.restKey, { force: true, fade: 0 });
    w.npc.placeNpcAt(by, w.npc.getClosestPoly(by.point, 0.5)); // back in the crowd
  }
}

/** Whether `victim` may struggle: not moving, turning, hurt or fading */
function isStill(victim: Npc) {
  return !victim.isMoving() && !victim.isLooking() && !victim.isFading() && victim.anim.hurt === null;
}

/** `victim` struggles in their half of `clip`, in step with `by` */
function struggle(by: Npc, victim: Npc, clip: AnimationClipKey) {
  victim.anim.setPose(victimKeyOf(clip), { force: true });
  victim.anim.setEyes("scared");
  const theirs = by.anim.mixer.existingAction(by.clips[clip]);
  setRate(victim, clip, 1, theirs?.time);
}

/** Their half of `clip` played at `rate`, from `time` if given */
function setRate(victim: Npc, clip: AnimationClipKey, rate: number, time?: number) {
  const action = victim.anim.mixer.existingAction(victim.clips[victimKeyOf(clip)]);
  if (action === null) return;
  action.timeScale = rate;
  if (time !== undefined) action.time = time;
}

/** Let go before they are gone, e.g. its attacker hit: they stand as they were */
function letGo(victim: Npc) {
  victim.anim.setEyes("open");
  if (victim.anim.hurt === null) victim.anim.setPose(victim.anim.restKey, { force: true });
}

/** How far `t` is through `[from, to]`, `0` to `1`, eased in and out */
function between(t: number, [from, to]: readonly [number, number]) {
  const v = Math.min(1, Math.max(0, (t - from) / (to - from)));
  return v * v * (3 - 2 * v);
}
