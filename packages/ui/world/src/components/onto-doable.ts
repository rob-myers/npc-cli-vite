import type { UseStateRef } from "@npc-cli/util";
import { helper } from "../service/helper";
import { doableSidesOf, isBeside, nearestStand, stopBeside } from "./doable-sides";
import type { Npc } from "./npc";
import { isShuffle } from "./npc-walk";
import { leaveWall } from "./npc-wall-rest";
import type { State as WorldState } from "./World";

/** Onto the doable `dst`: faded on, unless `fades` walking up beside it first. Stops if another move takes over */
export async function moveOntoDoable(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dst: Meta<Geom.VectJson>,
  { type, meta }: JshCli.FindDoMetaResult,
  fades: boolean,
  opts: JshCli.MoveOpts,
) {
  /** An interrupted walk ends here. Left on, a strafe let go would show its gait over the pose */
  npc.anim.moving = false;
  if (type === "use-current") return void (await w.npc.spawn({ npcKey: npc.key, at: dst })); // respawn

  const fromFloor = npc.agentId !== null && w.npc.npcToDoable[npc.key] == null;
  const way = wayUpTo(w, npc, dst, meta, fades);
  if (way.via !== null || !way.refused) leaveWall(npc); // refused where they are, they keep leaning
  const walked = way.via !== null && (await walkUpTo(w, npc, dst, meta, { ...way, via: way.via, fromFloor }, opts));
  if (npc.last.dst !== dst) return;
  if (way.refused) throw w.e.roomFull(npc);
  // never off another doable, nor walked up
  if (fromFloor && !walked && (await turnForDoable(w, npc, dst, meta)) === false) return;
  w.events.next({ key: "npc-pre-do", npcKey: npc.key });

  if (w.npc.npcToDoable[npc.key] == null) {
    // interrupted mid-move, they would slide or walk on the spot through the fade
    w.npc.clearMomentum(npc);
    npc.anim.startIdle({ force: true });
  }
  await npc.fadeSpawn({ at: dst });
}

/** Stood on the floor, `npc` stops and turns the way they will face on the doable at `dst`. `false` once a newer move takes over */
async function turnForDoable(w: UseStateRef<WorldState>, npc: Npc, dst: Geom.VectJson, meta: Meta) {
  const { anim } = npc;
  if (npc.warpSecs !== null || anim.posture !== "stand" || anim.inCrawl === true) return true;
  w.npc.clearMomentum(npc);
  anim.startIdle({ force: true });
  await npc.look({ at: w.npc.determineSpawnedAngle({ npc, meta, groundPoint: dst }) }).catch((e) => {
    if (npc.last.dst === dst) throw e;
  });
  return npc.last.dst === dst;
}

/**
 * Off their own doable, then to `via`. `false` if there already, or once a newer move takes over.
 * From the floor, they turn before a short step
 */
async function walkUpTo(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dst: Geom.VectJson,
  meta: Meta,
  { via, sides, grKey, fromFloor }: Omit<WayUp, "via"> & { via: Geom.VectJson; fromFloor: boolean },
  { fast, strafe }: JshCli.MoveOpts,
) {
  if (w.npc.npcToDoable[npc.key] != null) await w.e.stepOff(npc, via); // off their own first, so they walk
  if (npc.last.dst !== dst) return false;
  // already there, e.g. stepped off a chair beside the next: a walk that short never arrives
  if (npc.distanceTo(via) <= w.npc.config.dist.arrive) return false;
  if (sides !== null && isBeside(w, npc, sides, grKey)) return false;

  /** Too short to walk facing their way: they strafe right onto it */
  const short = isShuffle(w, npc, via);
  if (short && fromFloor && (await turnForDoable(w, npc, dst, meta)) === false) return false;
  const gait = short ? { strafe: true, exact: true } : { strafe };
  const walk = w.e.move({ npcKey: npc.key, to: via, fast, ...gait, src: "moveOntoDoable" });
  npc.last.dst = dst; // set by the walk: a pause resumes this move
  const unwatch = sides === null || short ? null : stopBeside(w, npc, sides, dst, grKey);
  try {
    await walk;
  } finally {
    unwatch?.();
  }
  return true;
}

/** Where they walk to before fading onto the doable at `dst`, if anywhere, and whether its full room refuses them */
function wayUpTo(w: UseStateRef<WorldState>, npc: Npc, dst: Geom.VectJson, meta: Meta, fades: boolean): WayUp {
  const grKey = helper.maybeGmRoomId(meta)?.grKey;
  const straight: WayUp = { via: null, sides: null, grKey, refused: false };
  if (fades) return straight;

  const inRoom = grKey !== undefined && w.npc.npcToRoom.get(npc.key)?.grKey === grKey;
  const room = inRoom ? w.gmRoomGraph.getNode(grKey) : null;
  // doable to a nearby doable in a room with `maxWalkers`: a hop, never a step onto its floor
  if (
    w.npc.npcToDoable[npc.key] != null &&
    room?.type === "room" &&
    room.maxWalkers !== null &&
    npc.distanceTo(dst) <= w.npc.config.dist.doableLook
  )
    return straight;

  // no room on its floor for them: inside, they stay put. Outside, from a door they may pass
  if (grKey !== undefined && w.e.admitWalker(grKey, npc.key) === false) {
    if (inRoom) return { ...straight, refused: true };
    // a fade from its doorway reaches only the doables near it
    const doorway = w.e.closestExitFrom(grKey, npc, dst);
    // too far in from its door: they walk up to it, then refuse
    return { ...straight, via: doorway ?? w.e.closestExitFrom(grKey, npc), refused: doorway === null };
  }

  // by the side they reach first
  const sides = doableSidesOf(w, meta);
  if (sides !== null) return { ...straight, via: nearestStand(w, npc, sides, grKey), sides };
  // nowhere beside it: from outside its room's door, rather than from wherever they are
  return inRoom || grKey === undefined ? straight : { ...straight, via: w.e.closestExitFrom(grKey, npc) };
}

type WayUp = {
  /** Where they walk to first, else `null` */
  via: null | Geom.VectJson;
  /** The doable's sides, if `via` is a stand of one */
  sides: null | WW.DoableSide;
  /** The doable's room */
  grKey?: Geomorph.GmRoomKey;
  /** Its room is full: they go no further than `via` */
  refused: boolean;
};
