import type { UseStateRef } from "@npc-cli/util";
import type { Npc } from "./npc";
import { nextTickOr } from "./npc-attack";
import { setPortalView } from "./npc-material";
import type { State as WorldState } from "./World";

type Portal = NonNullable<ReturnType<WorldState["portals"]["byKey"]["get"]>>;

/**
 * `npcKey` walks up to portal `at` and on into it, down the corridor beyond, where they wait: pocketed.
 * In the crowd to the navmesh's edge, then by hand. Killed then, they are placed where it ends
 */
export async function enterPortal(
  w: UseStateRef<WorldState>,
  { npcKey, at, signal }: JshCli.PortalOpts & { at: string },
) {
  const npc = w.npc.get(npcKey);
  const portal = portalOf(w, at);
  const pocketed = w.portals.pocket.get(npcKey);
  if (pocketed === portal.key) return; // e.g. begun again after a pause
  if (pocketed !== undefined) throw Error(`${npcKey}: already in ${pocketed}`);

  const edge = edgeOf(w, portal);
  if (npc.distanceTo(edge) > 0.05) await w.e.move({ npcKey, to: edge }); // else stuck, already there
  await npc.look({ at: pointBefore(portal, -1) });
  w.npc.removeAgents([npc]); // its body too: nothing beyond the wall senses them
  pocket(w, npc, portal);
  await walk(w, npc, pointBefore(portal, -pocketConfig.depth), signal);
}

/**
 * Pocketed `npcKey` walks back out, by portal `at` if linked to theirs, else the one they went in by.
 * Another portal takes them there at once, within the pocket. They wait at its panel till the navmesh's edge is clear
 */
export async function exitPortal(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.PortalOpts) {
  const npc = w.npc.get(npcKey);
  const pocketed = w.portals.pocket.get(npcKey);
  if (pocketed === undefined) throw Error(`${npcKey}: not in a portal`);
  const portal = portalOf(w, at ?? pocketed);
  if (portal.key !== pocketed && !w.portals.isLinked(pocketed, portal.key))
    throw Error(`${pocketed}: not linked to ${portal.key}`);
  if (npc.colorScale.value < 1) await npc.fadeIn(); // e.g. begun again after a pause mid-crossing
  if (portal.key !== pocketed) await cross(w, npc, portalOf(w, pocketed), portal, signal);
  const edge = edgeOf(w, portal);
  await walk(w, npc, pointBefore(portal, 0), signal, false);
  await makeWay(w, npc, edge, portal, signal);
  await walk(w, npc, edge, signal);

  pocket(w, npc, null);
  w.npc.placeNpcAt(npc, w.npc.getClosestPoly(npc.point, 0.5)); // back in the crowd
}

/**
 * On down `from`'s corridor, fading out over the last `fadeBy` metres, then in again as deep within `to`'s.
 * Their room is `to`'s from then, which they fade with
 */
async function cross(w: UseStateRef<WorldState>, npc: Npc, from: Portal, to: Portal, signal?: AbortSignal) {
  const { farDepth, fadeBy } = pocketConfig;
  const far = pointBefore(from, -farDepth);
  const pace = npc.anim.walkSpeed();
  const speed = pace / fadeBy; // colour a second, gone over `fadeBy` metres
  const cancel = w.e.after(
    Math.max(0, npc.distanceTo(far) - fadeBy) / pace,
    () => void npc.fadeOut(speed).catch(() => {}),
  );
  try {
    await walk(w, npc, far, signal, false);
    while (npc.colorScale.value > 0) await nextTickOr(w, signal);
  } catch (e) {
    [npc.anim.fadeState.delta, npc.colorScale.value] = [0, 1];
    throw e;
  } finally {
    cancel();
  }
  const start = pointBefore(to, -farDepth);
  [npc.position.x, npc.position.z] = [start.x, start.y];
  pocket(w, npc, to);
  setRoom(w, npc, edgeOf(w, to));
  void npc.fadeIn(speed).catch(() => {});
}

/** In the pocket beyond `portal`, seen only through it, else `null` out of it */
function pocket(w: UseStateRef<WorldState>, npc: Npc, portal: null | Portal) {
  if (portal === null) w.portals.pocket.delete(npc.key);
  else w.portals.pocket.set(npc.key, portal.key);
  setPortalView(npc.material, w.portals.apertures, portal?.index ?? null);
  npc.skinnedMesh.renderOrder = portal === null ? 0 : pocketConfig.renderOrder;
}

/** Their room is the one at `at`, e.g. before a portal, wherever they stand */
function setRoom(w: UseStateRef<WorldState>, npc: Npc, at: Geom.VectJson) {
  const room = w.npc.npcToRoom.get(npc.key);
  if (room !== undefined) w.npc.roomToNpcs[room.gmId]?.[room.roomId]?.delete(npc.key);
  const next = w.findRoomContaining(at, true);
  if (next === null) return void w.npc.npcToRoom.delete(npc.key);
  w.npc.npcToRoom.set(npc.key, next);
  (w.npc.roomToNpcs[next.gmId][next.roomId] ??= new Set()).add(npc.key);
}

/** They turn to `to`, walk straight there in their own gait, then stand unless not to `stop`. Killed meanwhile, they are put there */
async function walk(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, signal?: AbortSignal, stop = true) {
  const [dx, dz] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = Math.hypot(dx, dz);
  if (dist > 0.001) npc.rotation.y = npc.anim.face.target = Math.atan2(-dx, -dz);
  npc.anim.startMoving(false);
  try {
    for (let gone = 0; gone < dist; ) {
      await nextTickOr(w, signal);
      const speed = npc.anim.walkSpeed();
      npc.anim.speed = speed; // paces their gait, as the crowd would
      gone = Math.min(dist, gone + speed * Math.min(w.gameTime.delta(), 0.1));
      npc.position.x = to.x - (dx * (dist - gone)) / dist;
      npc.position.z = to.y - (dz * (dist - gone)) / dist;
    }
  } finally {
    [npc.position.x, npc.position.z] = [to.x, to.y];
    if (stop || signal?.aborted) {
      npc.anim.speed = 0;
      npc.anim.startIdle({ force: true });
    }
  }
}

/**
 * Those on `edge`, where they step out of `portal`, are asked to move aside along its wall, again whilst any are.
 * They stand at its panel till it is clear, at most `waitSecs`
 */
async function makeWay(
  w: UseStateRef<WorldState>,
  npc: Npc,
  edge: Geom.VectJson,
  portal: Portal,
  signal?: AbortSignal,
) {
  const { clearBy, waitSecs, askSecs } = pocketConfig;
  const room = w.findRoomContaining(edge);
  if (room === null) return;
  const reach = (other: Npc) => npc.agentRadius + other.agentRadius + clearBy;
  const inWay = () =>
    w.npc.near
      .inRooms([room], npc.key)
      .filter((other) => !w.portals.pocket.has(other.key) && other.distanceTo(edge) < reach(other));
  const [ax, ay] = [portal.front.y, -portal.front.x]; // along its wall
  /** `other` is asked to step aside, the way they already stand */
  const aside = (other: Npc) => {
    const side = (other.position.x - edge.x) * ax + (other.position.z - edge.y) * ay >= 0 ? 1 : -1;
    const by = reach(other) + 0.2;
    void w.e
      .move({ npcKey: other.key, to: { x: edge.x + ax * side * by, y: edge.y + ay * side * by }, near: true })
      .catch(
        () => {}, // else they stay put
      );
  };
  const t0 = w.gameTime.now();
  let asked = -Infinity;
  for (let others = inWay(); others.length > 0 && w.gameTime.now() - t0 < waitSecs; others = inWay()) {
    if (npc.isMoving()) npc.anim.startIdle({ force: true });
    if (w.gameTime.now() - asked >= askSecs) {
      asked = w.gameTime.now();
      others.forEach(aside);
    }
    await nextTickOr(w, signal);
  }
}

/** Where they step in or out of `portal`, just on the navmesh before it */
function edgeOf(w: UseStateRef<WorldState>, portal: Portal) {
  const before = pointBefore(portal, pocketConfig.edgeOff);
  const near = w.npc.getClosestPoly(before, 0.1);
  return near.success ? { x: near.position[0], y: near.position[2] } : before;
}

function portalOf(w: UseStateRef<WorldState>, key: string) {
  const portal = w.portals.byKey.get(key);
  if (portal === undefined) throw Error(`no portal "${key}"`);
  return portal;
}

/** Metres out before its middle, else into its wall when negative */
function pointBefore({ centre, front }: { centre: Geom.VectJson; front: Geom.VectJson }, by: number) {
  return { x: centre.x + front.x * by, y: centre.y + front.y * by };
}

const pocketConfig = {
  /** Metres before a portal they step in or out at: the navmesh starts about 0.2m before its panel */
  edgeOff: 0.3,
  /** Metres into the corridor beyond that they walk, and on to cross to another, fading out over the last `fadeBy` */
  depth: 3,
  farDepth: 5.5,
  fadeBy: 1,
  /** Metres more than both radii that others clear where they step out, seconds between asking, and waited at most */
  clearBy: 0.1,
  askSecs: 0.5,
  waitSecs: 4,
  /** Drawn after portals, over the corridor */
  renderOrder: 4.6,
} as const;
