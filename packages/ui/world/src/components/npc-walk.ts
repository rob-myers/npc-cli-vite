import type { UseStateRef } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { crowd as crowdApi } from "navcat/blocks";
import { agentConfig } from "../const.npc";
import { helper } from "../service/helper";
import type { Npc } from "./npc";
import { isBackStep } from "./npc-geometry";
import type { State as WorldState } from "./World";

/**
 * Where they walk to: `groundPoint`, else short of a door locked to them or into a full room, saying which.
 * `null` once a newer move takes over. Already at that door, they look at it, and it throws
 */
export async function walkTarget(
  w: UseStateRef<WorldState>,
  npc: Npc,
  groundPoint: Geom.VectJson,
  moveId: number,
): Promise<null | { to: Geom.VectJson; blocked: null | "locked" | "room full" }> {
  const { config } = w.npc;
  const unreachable = await w.e.testTargetUnreachable(npc, w.findRoomContaining(groundPoint));
  // else this move's resolver replaces the newer one's, which never settles
  if (w.e.moveOverridden(npc, moveId)) return null;
  npc.last.unreachableResult = unreachable;
  if (unreachable === null) return { to: groundPoint, blocked: null };

  const blocked = w.e.refusesWalker(unreachable.blockingGdKey, npc.key) ? "room full" : "locked";
  if (npc.distanceTo(unreachable.nearbyPoint) < config.dist.blockedLook) {
    // too close: look instead of walk. At a full room, they shake their head at once
    if (blocked === "room full") throw w.e.roomFull(npc);
    await npc.look({ at: unreachable.nearbyPoint, minMs: config.time.look * 1000 });
    throw Error(blocked);
  }
  return { to: helper.parseGroundPoint(w.npc.getClosestPoly(unreachable.nearbyPoint).position), blocked };
}

/** A move short of `dist.shuffleTarget` from rest, not backing away: it shuffles, keeping their facing */
export function isShuffle(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, backwards?: boolean) {
  const { anim, position } = npc;
  if (npc.agent === null || anim.dragged === true || backwards === true || npc.isMoving() === true) return false;
  return Math.abs(to.x - position.x) + Math.abs(to.y - position.z) < w.npc.config.dist.shuffleTarget;
}

/** Sets them walking to `to` in the gait `opts` ask for, a short move shuffling. `false` once a newer move than `id` takes over */
export async function setOff(
  w: UseStateRef<WorldState>,
  npc: Npc,
  to: Geom.VectJson,
  result: ReturnType<WorldState["npc"]["getClosestPoly"]>,
  { arrive = true, auto, fast, backwards, backstep, strafe, sneak, exact, src }: JshCli.MoveOpts,
  id: number,
  turn?: boolean,
) {
  const { anim } = npc;
  // up to a doable a short move is an `exact` walk, as a shuffle is slow
  const shuffle = src !== "moveOntoDoable" && isShuffle(w, npc, to, backwards);
  // an aim held until rest, e.g. a sidestep's, gives way to a new move
  if (strafe !== true && anim.face.aim?.untilRest === true) anim.face.aim = null;
  // collapsed, they scoot back-first and turn as they go. Else aiming, they strafe unless told not to
  const { dragged } = anim;
  anim.strafe.asked = dragged ? false : anim.crawling ? true : (strafe ?? null);
  anim.strafe.on = anim.strafe.asked ?? (anim.strafe.always || anim.face.aim !== null);
  // crawling, they never back away: they rise to turn — see `tickCrawlMode`
  const backs = anim.crawling === false && backstep === true && isBackStep(npc, to, w.npc.config);
  anim.backwards = dragged || (anim.strafe.on === false && anim.crawling === false && (backwards ?? backs));
  // `fast` holds for this move alone: a plain move, or coming to rest, gives back their own pace
  if (fast !== undefined) [anim.wasHurry, anim.hurry] = [anim.wasHurry ?? anim.hurry, fast];
  else anim.endFast();
  anim.sneak = sneak === true;
  anim.exact = exact === true && arrive === true;
  anim.aimAt({ groundPoint: to, result });
  if (dragged === false && shuffle === false) await w.npc.turnBeforeMoving(npc, turn); // a look throws "hurt"
  if (w.e.moveOverridden(npc, id)) return false;
  if (shuffle === true) anim.startShuffle(to);
  else {
    if (import.meta.env.DEV && npc.distanceTo(to) < 0.15) console.warn(`[on the spot] ${npc.key}: walks under 0.15m`);
    anim.startMoving(arrive);
  }
  w.npc.postCrowdTickEvents.push({ key: "started-moving", npcKey: npc.key, auto });
  return true;
}

/** Settles as they arrive, or as `pauseMove` stops them with `"paused"` */
export function arrived(npc: Npc) {
  return new Promise<string>((resolve, reject) => {
    npc.resolve.move = resolve;
    npc.reject.move = reject;
  });
}

/** Whether their paused walk goes on (`resumeMove`), rather than ending, e.g. for a move of their own */
export async function resumed(w: UseStateRef<WorldState>, npc: Npc) {
  const pause = w.e.pausedMoves.get(npc.key);
  if (pause === undefined) return false;
  const go = await pause.promise;
  w.e.pausedMoves.delete(npc.key);
  return go;
}

/**
 * Their walk goes via `at`, then on as it was once past it towards `next`, or once their way to `next` keeps clear of `off`.
 * Its move stays pending. `false` unless walking, not shuffling nor paused
 */
export function walkVia(
  w: UseStateRef<WorldState>,
  npc: Npc,
  at: Geom.VectJson,
  next: Geom.VectJson,
  off: NonNullable<Npc["via"]>["off"],
) {
  const { agent, agentId } = npc;
  if (agent === null || agentId === null || agent.targetRef === null || npc.via != null) return false;
  if (npc.isMoving() === false || npc.anim.shuffling === true || w.e.pausedMoves.has(npc.key)) return false; // busy
  const result = w.npc.getClosestPoly(at, 0.1);
  if (result.success === false) return false;
  const [x, y, z] = agent.targetPosition;
  const on = { ref: agent.targetRef, position: [x, y, z] as [number, number, number] };
  if (crowdApi.requestMoveTarget(w.npc.crowd, agentId, result.nodeRef, result.position) === false) return false;
  npc.via = {
    from: { x: npc.position.x, y: npc.position.z },
    at: { x: at.x, y: at.y },
    next: { x: next.x, y: next.y },
    off,
    on,
  };
  agent.glide = true; // through the corner at their pace: navcat slows them into a path's end
  return true;
}

/**
 * Whether they are done with their walk's corner: within `viaReach`, past it along their way in from `from`,
 * or with a straight way to `next` keeping clear of `off`, which needs it no longer
 */
export function pastVia(npc: Npc, { from, at, next, off }: NonNullable<Npc["via"]>) {
  const [dx, dz] = [npc.position.x - at.x, npc.position.z - at.y];
  if (Math.hypot(dx, dz) <= agentConfig.viaReach || dx * (at.x - from.x) + dz * (at.y - from.y) >= 0) return true;
  const here = { x: npc.position.x, y: npc.position.z };
  return geomService.getDistanceToSeg(off.at.x, off.at.y, here, next) >= off.by;
}

/**
 * Re-aims their walk at `to`, under the move it serves: no turn, the gait kept, as a map edit re-aims one.
 * `false` unless walking: not shuffling, bending or paused. Its stuck counters are kept, so a blocked walk is still found
 */
export function retarget(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson) {
  const { agentId, anim, last } = npc;
  if (agentId === null || npc.isMoving() === false || anim.shuffling || npc.via != null || w.e.pausedMoves.has(npc.key))
    return false;
  const result = w.npc.getClosestPoly(to, 0.5);
  if (result.success === false || !crowdApi.requestMoveTarget(w.npc.crowd, agentId, result.nodeRef, result.position))
    return false;
  last.dst = helper.parseGroundPoint(to);
  last.dstGrId = w.findRoomContaining(to);
  last.targetDistance = npc.distanceTo(to);
  Object.assign(last, { nearest: Infinity, nearestAccum: 0 });
  return true;
}
