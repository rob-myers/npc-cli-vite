import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import { defaultIdleAnimationClipKey, springConfig } from "../const.npc";
import { bodyOf } from "../service/corpse-body";
import type { AnimationClipKey, State as NPCsState } from "./NPCs";
import type { Npc } from "./npc";
import { unpin } from "./npc-shove";
import { robotic } from "./npc-wounded";
import type { State as WorldState } from "./World";

/**
 * They stand: sat, springing up into a clear spot just ahead (`sit_spring_up`), else as `w.e.getUp` fades them off it.
 * Neither sat nor lain, back on their feet, breathing
 */
export async function standUp(w: UseStateRef<WorldState>, npc: Npc) {
  if (typeof w.npc.npcToDoable[npc.key] !== "string") return npc.anim.showClip(defaultIdleAnimationClipKey);
  const doable = seatOf(w, npc);
  const room = w.npc.npcToRoom.get(npc.key);
  const f = facingOf(npc);
  const ahead = { x: npc.position.x + f.x, y: npc.position.z + f.y };
  const at =
    doable === null ? null : await w.e.besideDoable(npc.point, ahead, room?.grKey, doable, bodyOf(npc), npc.key);
  if (at != null && clear(w, npc, at, room) && seatOf(w, npc) === doable) {
    w.e.countPendingMoves(npc, 1);
    const moved = await spring(w, npc, at, "sit_spring_up").finally(() => w.e.countPendingMoves(npc, -1));
    if (moved !== null) {
      npc.anim.setCrouch(0); // stood, whatever crouch they had
      return npc.anim.startIdle({ force: true });
    }
  }
  await w.e.getUp(npc.key);
}

/**
 * Sat and hit or wounded from behind or a side, they spring off their seat away from the shot, staying low (`sit_spring_off`).
 * The hit lands as they come off it, `impact` moved with them. From the front, or the player, they stay sat
 */
export async function springOff(w: UseStateRef<WorldState>, npc: Npc, impact: Impact): Promise<Impact> {
  const doable = seatOf(w, npc);
  if (doable === null || npc.key === w.player.key || (impact.outcome !== "hit" && impact.outcome !== "wounded"))
    return impact;
  const away = new THREE.Vector3().subVectors(impact.at, impact.from).setY(0).normalize();
  const f = facingOf(npc);
  if (away.x * f.x + away.z * f.y < springConfig.frontCos) return impact; // pushed into the seat
  npc.anim.staggering = true; // a second shot meanwhile is lost
  try {
    const room = w.npc.npcToRoom.get(npc.key);
    const toward = { x: npc.position.x + away.x, y: npc.position.z + away.z };
    /** Others are ignored: the crowd gives way */
    const exclude = [npc.key, ...(room === undefined ? [] : w.npc.near.inRooms([room]).map((o) => o.key))];
    const at = await w.e.besideDoable(npc.point, toward, room?.grKey, doable, bodyOf(npc), exclude);
    if (at == null || npc.distanceTo(at) > springConfig.maxBy || seatOf(w, npc) !== doable) return impact;
    const moved = await spring(w, npc, at, "sit_spring_off", springConfig.offTurn, { x: away.x, y: away.z });
    if (moved === null) return impact;
    if (impact.outcome === "wounded" && robotic(npc) === false) npc.anim.setCrouch(1);
    else npc.anim.startIdle({ force: true });
    return { ...impact, at: impact.at.clone().add(moved), from: impact.from.clone().add(moved) };
  } finally {
    npc.anim.staggering = false;
  }
}

/** Their seat, if sat on one and free to leave it */
function seatOf(w: UseStateRef<WorldState>, npc: Npc) {
  const doable = w.npc.npcToDoable[npc.key];
  if (typeof doable !== "string" || npc.anim.posture !== "sit" || w.e.hasPendingMove(npc)) return null;
  const room = w.npc.npcToRoom.get(npc.key);
  return room === undefined || w.e.admitWalker(room.grKey, npc.key, false) ? doable : null;
}

/**
 * Off their seat to `at` as `clip` plays, turning at most `maxTurn` radians towards `way`, in the crowd and hard pinned.
 * The metres they moved, else `null` if removed meanwhile
 */
async function spring(
  w: UseStateRef<WorldState>,
  npc: Npc,
  at: Geom.VectJson,
  clip: AnimationClipKey,
  maxTurn = Math.PI,
  way = { x: at.x - npc.position.x, y: at.y - npc.position.z },
) {
  const from = npc.position.clone();
  const [dx, dz] = [at.x - from.x, at.y - from.z];
  const ry0 = npc.rotation.y;
  const turn = THREE.MathUtils.clamp(deltaAngle(ry0, Math.atan2(-way.x, -way.y)), -maxTurn, maxTurn);
  npc.rejectAll(Error("sprang up"));
  w.npc.setNpcDo(npc.key, null);
  // in the crowd on the navmesh, else their poly is lost, hard pinned so walkers give way as they rise
  w.npc.placeNpcAt(npc, w.npc.getClosestPoly(npc.point, 4));
  npc.setHardPin(true);
  npc.position.copy(from);
  npc.anim.face.target = ry0 + turn;
  npc.anim.setPose(clip, { force: true, fade: springConfig.fadeSecs });
  const secs = npc.clips[clip].duration;
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    await w.npc.nextTick();
    if (w.n[npc.key] !== npc) return null;
    u = Math.min(1, (w.gameTime.now() - t0) / secs);
    const e = u * u * (3 - 2 * u);
    npc.position.set(from.x + dx * e, from.y * (1 - e), from.z + dz * e);
    npc.rotation.y = ry0 + turn * e;
  }
  unpin(w, npc);
  return new THREE.Vector3(dx, 0, dz);
}

/** Whether `at` is within `springConfig.maxBy` and ahead of `npc`, with no one else within a body's width of it */
function clear(w: UseStateRef<WorldState>, npc: Npc, at: Geom.VectJson, room?: { gmId: number; roomId: number }) {
  const [dx, dz, f] = [at.x - npc.position.x, at.y - npc.position.z, facingOf(npc)];
  if (Math.hypot(dx, dz) > springConfig.maxBy || dx * f.x + dz * f.y < 0) return false;
  const others = room === undefined ? [] : w.npc.near.inRooms([room], npc.key);
  return others.every((o) => o.distanceTo(at) > o.agentRadius + npc.agentRadius);
}

/** The way they face, unit, on the floor plane */
const facingOf = (npc: Npc) => ({ x: -Math.sin(npc.rotation.y), y: -Math.cos(npc.rotation.y) });

type Impact = NonNullable<Parameters<NPCsState["hit"]>[2]>;
