import { deltaAngle } from "maath/misc";
import { type ArmEntry, type aimClips, turnLeft, wallAtGunSide, wieldConfig } from "../service/gun-arm";
import type { Npc } from "./npc";

/** They began to turn since the last cast, which is then due at once: the gun may meet a wall before the next */
export function hasTurnBegun({ cast, turning }: ArmEntry) {
  const turnTo = turning.at(-1);
  return turnTo !== undefined && cast !== null && Math.abs(deltaAngle(cast.turnTo, turnTo)) > wieldConfig.turnStepRad;
}

/** The room of a wall met earlier in this turn, else `Infinity`. Kept, as the bearings shift and one may miss a corner */
export function keptWallRoom({ reach, turning }: ArmEntry, begun: boolean) {
  return begun === false && turning.length > 0 && reach.wallHit ? reach.wallRoom : Infinity;
}

/** Turning, or by a wall at the gun's side, they flip by the original clip: the out one reaches 7cm wider. Shown, it is kept */
export function flipsNarrow(npc: Npc, arm: ArmEntry, avoid: ReturnType<typeof aimClips>["avoid"]) {
  if (arm.turnIn || arm.turning.length > 0) return true;
  const { anim, clips, key, w } = npc;
  if (anim.upper.key !== avoid || anim.upper.target !== 1) return false;
  return (
    clips[avoid] === w.npc.clips.phaser_aim_avoid || wallAtGunSide(npc, arm, w.gameTime.now(), key === w.player.key)
  );
}

/** With `drawsInOnTurn`, draws a raised gun in whilst they have far to turn. Returns whether it did */
export function drawInToTurn(npc: Npc, arm: ArmEntry, secs: number) {
  const { player } = npc.w;
  const { drawsInOnTurn } = player.is(npc.key) ? player : npc;
  if (drawsInOnTurn === false || Math.abs(turnLeft(npc)) <= turnInRad) return false;

  const { upper } = npc.anim;
  if (npc.muzzleAvoid === "tuck") [upper.drawTo, upper.drawRate] = [1, 1 / wieldConfig.quickDrawInSecs];
  arm.npcSoon = arm.drawsIn = true;
  arm.heldBy = "a turn";
  arm.holdUntil = Math.max(arm.holdUntil, secs + wieldConfig.sampleSecs);
  return true;
}

/** Radians left to turn past which a raised gun is drawn in */
const turnInRad = 0.45;
