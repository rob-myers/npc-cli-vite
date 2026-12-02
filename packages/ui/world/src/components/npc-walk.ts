import type { UseStateRef } from "@npc-cli/util";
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

/** Sets them walking to `to` in the gait `opts` ask for. `false` once a newer move than `id` takes over */
export async function setOff(
  w: UseStateRef<WorldState>,
  npc: Npc,
  to: Geom.VectJson,
  result: ReturnType<WorldState["npc"]["getClosestPoly"]>,
  { arrive = true, fast, backwards, backstep, strafe }: JshCli.MoveOpts,
  id: number,
  turn?: boolean,
) {
  const { anim } = npc;
  // an aim held until rest, e.g. a sidestep's, gives way to a new move
  if (strafe !== true && anim.face.aim?.untilRest === true) anim.face.aim = null;
  // collapsed, they scoot back-first and turn as they go. Else aiming, they strafe unless told not to
  const { dragged } = anim;
  anim.strafe = dragged === false && (strafe ?? Boolean(anim.face.aim));
  anim.strafeFollowsAim = dragged === false && strafe === undefined; // so an npc armed mid-move strafes at once
  anim.backwards =
    dragged || (anim.strafe === false && (backwards ?? (backstep === true && isBackStep(npc, to, w.npc.config))));
  if (fast !== undefined) anim.hurry = fast;
  anim.aimAt({ groundPoint: to, result });
  if (dragged === false) await w.npc.turnBeforeMoving(npc, turn); // a look throws "hurt"
  if (w.e.moveOverridden(npc, id)) return false;
  anim.startMoving(arrive);
  w.npc.postCrowdTickEvents.push({ key: "started-moving", npcKey: npc.key });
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
