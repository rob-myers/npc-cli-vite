import type { UseStateRef } from "@npc-cli/util";
import { helper } from "../service/helper";
import type { Npc } from "./npc";
import { retarget } from "./npc-walk";
import type { State as WorldState } from "./World";

/** The sides of the doable `meta` names, worked out with the navmesh, else `null`, e.g. runtime decor */
export function doableSidesOf(w: UseStateRef<WorldState>, meta: Meta): null | WW.DoableSide {
  return w.nav.doableSides?.[`${meta.gmId}:${meta.decorId}`] ?? null;
}

/** The stand of `sides` nearest `npc` in a straight line, one clear of others first */
export function nearestStand(
  w: UseStateRef<WorldState>,
  npc: Npc,
  sides: WW.DoableSide,
  grKey?: Geomorph.GmRoomKey,
): Geom.VectJson {
  const others = othersIn(w, npc, grKey);
  const cost = (p: Geom.VectJson) => npc.distanceTo(p) + (isClear(p, others) ? 0 : crowdCost);
  return sides.stands.flatMap((p) => p ?? []).reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

/** Whether `npc` is at a side of `sides`: near it, with nothing between nor anyone too close */
export function isBeside(w: UseStateRef<WorldState>, npc: Npc, sides: WW.DoableSide, grKey?: Geomorph.GmRoomKey) {
  const { nodeRef } = npc;
  if (nodeRef === null || sides.refs.has(nodeRef) === false) return false;
  const { x, y } = npc.point;
  const [dx, dy] = [x - sides.at.x, y - sides.at.y];
  const { length } = sides.stands;
  const way = (Math.round((Math.atan2(dy, dx) * length) / (2 * Math.PI)) + length) % length;
  const stand = sides.stands[way];
  return stand !== null && Math.hypot(dx, dy) <= stand.reach && isClear({ x, y }, othersIn(w, npc, grKey));
}

/**
 * Has `npc`'s walk to `dst` end at the first side of `sides` they reach, easing to a stop.
 * Returns what ends the watch
 */
export function stopBeside(
  w: UseStateRef<WorldState>,
  npc: Npc,
  sides: WW.DoableSide,
  dst: Geom.VectJson,
  grKey?: Geomorph.GmRoomKey,
) {
  const key = `doable:${npc.key}`;
  const stop = () => void w.e.keyedTick.delete(key);
  w.e.addKeyedTick(key, () => {
    if (npc.agent === null || npc.last.dst !== dst || isBeside(w, npc, sides, grKey) === false) return;
    const [vx, , vz] = npc.agent.velocity;
    const speed = Math.hypot(vx, vz);
    if (speed < minSpeed) return;
    const by = (npc.anim.hurry ? easeBy.run : easeBy.walk) / speed;
    const { x, y } = npc.point;
    if (retarget(w, npc, { x: x + vx * by, y: y + vz * by }) === false) return;
    npc.last.dst = dst; // the move is still to the doable
    stop();
  });
  return stop;
}

/** Stood on the floor, `npc` stops and turns the way they will face on the doable at `dst`. `false` once a newer move takes over */
export async function turnForDoable(w: UseStateRef<WorldState>, npc: Npc, dst: Geom.VectJson, meta: Meta) {
  const { anim } = npc;
  if (npc.warpSecs !== null || anim.posture !== "stand" || anim.inCrawl === true) return true;
  w.npc.clearMomentum(npc);
  anim.startIdle({ force: true });
  await npc.look({ at: w.npc.determineSpawnedAngle({ npc, meta, groundPoint: dst }) }).catch((e) => {
    if (npc.last.dst === dst) throw e;
  });
  return npc.last.dst === dst;
}

const othersIn = (w: UseStateRef<WorldState>, npc: Npc, grKey?: Geomorph.GmRoomKey) =>
  grKey === undefined ? [] : w.npc.near.inRooms([helper.getGmRoomId(grKey)]).filter((o) => o !== npc);

const isClear = (p: Geom.VectJson, others: Npc[]) => others.every((o) => o.distanceTo(p) >= clearBy);

/** Metres from others a stand keeps, and what one too close to them costs */
const [clearBy, crowdCost] = [0.65, 10] as const;
/** Metres they go on whilst easing to a stop */
const easeBy = { walk: 0.25, run: 0.5 };
/** Metres a second under which they have no way to ease along */
const minSpeed = 0.1;
