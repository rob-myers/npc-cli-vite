import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { inventoryConfig } from "../const.env";
import { isGunPose } from "../service/gun-arm";
import type { Npc } from "./npc";
import { clipKeyOf } from "./npc-animation";
import type { State as WorldState } from "./World";

/** They turn to the point and reach out as `clip` has it, with their free hand unless told which — then `act`, as it gets there */
export async function reachFor(
  w: UseStateRef<WorldState>,
  npc: Npc,
  clip: "drop" | "pick_up",
  at: Geom.VectJson & { y3d?: number },
  act: () => void,
  side?: "left" | "right",
) {
  // turned to it, unless it is at their own feet
  if (npc.distanceTo(at) > 0.05) await npc.look({ at }).catch(() => {});
  const { anim, key } = npc;
  /** Sat or lain: no stepping up to it, so their right arm goes out to it */
  const seated = w.npc.npcToDoable[key] != null;
  if (seated) side ??= "right";
  // the free hand: not the one with a gun in it, nor one at their temple — else each in turn
  side ??=
    w.guns?.holds(key) === true
      ? "left"
      : anim.upperLeft.target === 1 || w.e.reachedRight.delete(key) === false
        ? (w.e.reachedRight.add(key), "right")
        : "left";
  const { lowFrom, raisedFrom } = inventoryConfig.reach;
  const y3d = at.y3d ?? 0;
  /** Down to the floor for it, or half crouched for a low table, its arm aimed down to it — unless off the floor themselves */
  const [crouch, low] = seated ? [false, false] : [y3d < lowFrom, y3d >= lowFrom && y3d < raisedFrom];
  /** Sat, their hand rests under the table: a clip that brings it out and round the edge */
  const sat = seated && side === "right" && anim.pose === "sit";
  const shown = sat ? "sit_reach" : (`${crouch ? "crouch" : clip}${side === "left" ? "_left" : ""}` as const);
  /** What that hand was doing e.g. psi, which it goes back to */
  const u = anim.upperOf(side);
  const before = u.target === 1 ? u.key : null;
  const posed = crouch ? shown : low ? "crouch_half" : null;
  if (posed !== null) anim.setPose(posed);
  anim.setUpper(shown, { side, played: sat });
  const aim =
    (seated && side === "right") || low
      ? {
          at: new THREE.Vector3(at.x, y3d, at.y),
          from: reachFrom,
          weight: sat ? 0 : reachAimWeight,
          head: sat ? 0 : undefined,
          maxRad: Math.PI,
        }
      : null;
  if (aim !== null) u.aim = aim;
  // an aim is let go only now, so the arm goes from it straight to the reach. Sat or lain, it is raised again after
  const rearm = side === "right" ? (w.guns?.lowerAwhile(key) ?? null) : null;
  const { sitReach } = inventoryConfig;
  const start = w.gameTime.now();
  /** Held whilst paused */
  const wait = async (secs: number) => {
    for (let t = w.gameTime.now() - start; t < secs; t = w.gameTime.now() - start) {
      if (sat && aim !== null) easeSitAim(aim, t);
      await w.npc.nextTick();
    }
  };
  const outSecs = sat ? sitReach.outSecs : inventoryConfig[posed !== null ? "crouchSecs" : "reachSecs"];
  await wait(outSecs);
  if (w.n[key] === npc) act();
  w.view.forceUpdate();
  // their hand home, before the arm is let go. To raise the phaser again, only until the reach's aim is out
  if (sat) await wait(rearm === null ? sitReach.homeSecs : sitReach.aimOut[1]);
  // a gun's pose only if one is still in hand: put down, there is nothing to hold up
  const back = isGunPose(before) && w.e.gunOf(key) === undefined ? null : before;
  if (u.key === shown) anim.setUpper(back, { side });
  // low, the arm home before they stand, else standing swings it round to the table
  if (low) await wait(outSecs + inventoryConfig.lowHomeSecs);
  // back as they were, unless something else has moved them on
  if (posed !== null && anim.pose === posed) anim.setPose(clipKeyOf(anim.idleClip));
  // let go with the arm, unless another pose takes it over at once
  if (before !== null && u.aim === aim) u.aim = null;
  if (w.n[key] === npc) rearm?.();
}

/** Sat, the arm's aim waits for the hand to clear the table, and lets go before it comes back under; the head only glances, the whole way */
function easeSitAim(aim: { weight: number; head?: number }, t: number) {
  const { smoothstep } = THREE.MathUtils;
  const { aimIn, aimOut, look, homeSecs } = inventoryConfig.sitReach;
  aim.weight = reachAimWeight * smoothstep(t, ...aimIn) * (1 - smoothstep(t, ...aimOut));
  aim.head = look * smoothstep(t, 0, aimIn[1]) * (1 - smoothstep(t, aimOut[0], homeSecs));
}

/** Their hand, down the forearm that an aimed reach lines up on its target — model units */
const reachFrom = new THREE.Vector3(0, -0.3, 0);
/** How far of the way an aimed reach swings: short of all of it, else the arm lies flat back */
const reachAimWeight = 0.75;
