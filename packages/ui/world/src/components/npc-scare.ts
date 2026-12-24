import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { scareConfig, scareFlinchConfig } from "../const.npc";
import type { Npc } from "./npc";
import { nextTickOr } from "./npc-attack";
import { flinch } from "./npc-flinch";
import type { State as WorldState } from "./World";

/**
 * `by` walks up to `victim`, faces them and scares them. Sat they start (`sit_scared`), then fade to stand beside their seat,
 * away from `by` unless `away` is false.
 * Lying they fade to stand at once. Then they face `by` and cower (`scared`), eyes scared, for `holdSecs`.
 * Done once the cower ends, else at once with `hold` false, the cower ending by itself. `signal` ends it early
 */
export async function scare(
  w: UseStateRef<WorldState>,
  by: Npc,
  victim: Npc,
  { hold = true, away = true, signal }: { hold?: boolean; away?: boolean; signal?: AbortSignal } = {},
) {
  const { anim } = victim;
  if (anim.dead === true || anim.hurt !== null) throw Error(`${victim.key}: cannot be scared`);
  let held = false;
  try {
    await walkUp(w, by, victim);
    signal?.throwIfAborted();
    await by.look({ at: victim.point }).catch(() => {});
    signal?.throwIfAborted();
    anim.setEyes("scared");
    if (anim.posture === "sit") anim.setPose("sit_scared");
    jolt(victim, by);
    if (anim.posture !== "stand" || w.npc.npcToDoable[victim.key] != null) {
      if (anim.posture === "sit") await waitOr(w, scareConfig.reactSecs, signal);
      const from = awayFrom(victim, by);
      const side = away ? 1 : -1;
      const toward = { x: victim.position.x + side * from.x, y: victim.position.z + side * from.y };
      if (w.npc.npcToDoable[victim.key] != null) await w.e.stepOff(victim, toward);
      else await victim.fadeSpawn({ at: w.e.navNear(victim.point) ?? victim.point, facing: by.point });
      anim.setEyes("scared");
      jolt(victim, by);
    }
    await victim.look({ at: by.point }).catch(() => {});
    signal?.throwIfAborted();
    anim.setPose("scared"); // after its turn, whose shuffle would end it
    if (!hold) return void w.e.wait(scareConfig.holdSecs).then(() => calm(victim));
    held = true;
    await waitOr(w, scareConfig.holdSecs, signal);
  } finally {
    if (held || signal?.aborted) calm(victim);
  }
}

/** `by` walks within `near` of `victim`, as far as the navmesh goes, e.g. short of their seat */
async function walkUp(w: UseStateRef<WorldState>, by: Npc, victim: Npc) {
  if (by.distanceTo(victim.point) <= scareConfig.near) return;
  const to = awayFrom(by, victim);
  const at = { x: victim.position.x + to.x * scareConfig.near, y: victim.position.z + to.y * scareConfig.near };
  await w.e.move({ npcKey: by.key, to: at, near: true }).catch(() => {}); // stopped short, it scares from there
}

/** Their eyes and pose back, unless something else has taken them meanwhile, e.g. a transmit */
function calm(victim: Npc) {
  const { anim } = victim;
  if (anim.eyes.look === "scared") anim.setEyes("open");
  if (anim.pose === "scared" || anim.pose === "sit_scared") anim.setPose(anim.restKey);
}

/** Until `secs` of game time pass, else `signal` aborts */
async function waitOr(w: UseStateRef<WorldState>, secs: number, signal?: AbortSignal) {
  const until = w.gameTime.now() + secs;
  while (w.gameTime.now() < until) await nextTickOr(w, signal);
}

/** Their head and chest jolt away from `by` */
function jolt(victim: Npc, by: Npc) {
  const away = awayFrom(victim, by);
  const head = victim.group?.getObjectByName("head")?.getWorldPosition(new THREE.Vector3());
  flinch(victim.anim, "head", head ?? victim.position.clone(), new THREE.Vector3(away.x, 0, away.y), scareFlinchConfig);
}

/** The way from `by` to `victim` on the floor, unit */
function awayFrom(victim: Npc, by: Npc) {
  const [dx, dz] = [victim.position.x - by.position.x, victim.position.z - by.position.z];
  const d = Math.hypot(dx, dz) || 1;
  return { x: dx / d, y: dz / d };
}
