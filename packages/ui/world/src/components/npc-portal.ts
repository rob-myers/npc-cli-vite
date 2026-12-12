import type { UseStateRef } from "@npc-cli/util";
import type { Npc } from "./npc";
import { setPortalView } from "./npc-material";
import type { State as WorldState } from "./World";

type Portal = NonNullable<ReturnType<WorldState["portals"]["byKey"]["get"]>>;

/**
 * `npcKey` walks up to portal `at`, then on into its dark, where they wait unseen: pocketed.
 * Only the walk up may be paused, or ended by sending them elsewhere. Pocketed already, they move to a linked one's dark
 */
export async function enterPortal(
  w: UseStateRef<WorldState>,
  { npcKey, at, signal }: JshCli.PortalOpts & { at: string },
) {
  const npc = w.npc.get(npcKey);
  const portal = portalOf(w, at);
  const pocketed = w.portals.pocket.get(npcKey);
  if (w.portals.traversing.has(npcKey)) throw Error(`${npcKey}: passing through a portal`);
  if (pocketed === portal.key) return;
  if (pocketed !== undefined) return intoDark(w, npc, linkedOrThrow(w, pocketed, portal));

  w.phasers?.stow(npcKey); // as they walk up, so no gun goes through the wall
  const edge = edgeOf(w, portal);
  /** Sent elsewhere meanwhile, which ends it */
  const movedOn = () => npc.distanceTo(edge) > 0.1 || npc.isMoving();
  try {
    if (npc.distanceTo(edge) > 0.05) await w.e.move({ npcKey, to: edge }); // else stuck, already there
    if (movedOn()) return;
    await npc.look({ at: pointBefore(portal, -1) });
  } catch (e) {
    if (signal?.aborted !== true && movedOn()) return; // a pause goes on once resumed
    throw e;
  }
  if (movedOn()) return;

  await traverse(w, npc, async () => {
    w.npc.removeAgents([npc]); // its body too: nothing beyond the wall senses them
    pocket(w, npc, portal);
    await walk(w, npc, pointBefore(portal, -pocketConfig.dark), "out");
  });
}

/**
 * Pocketed `npcKey` comes out of the dark and walks out, by portal `at` if linked to theirs, else the one they went in by.
 * They wait at its panel till the navmesh's edge is clear. None of it may be paused
 */
export async function exitPortal(w: UseStateRef<WorldState>, { npcKey, at }: JshCli.PortalOpts) {
  const npc = w.npc.get(npcKey);
  const pocketed = w.portals.pocket.get(npcKey);
  if (pocketed === undefined) throw Error(`${npcKey}: not in a portal`);
  if (w.portals.traversing.has(npcKey)) throw Error(`${npcKey}: passing through a portal`);
  const portal = linkedOrThrow(w, pocketed, portalOf(w, at ?? pocketed));

  await traverse(w, npc, async () => {
    intoDark(w, npc, portal);
    npc.colorScale.value = 0;
    const edge = edgeOf(w, portal);
    await walk(w, npc, pointBefore(portal, 0), "in", false);
    await makeWay(w, npc, edge, portal);
    await walk(w, npc, edge);
    pocket(w, npc, null);
    w.npc.placeNpcAt(npc, w.npc.getClosestPoly(npc.point, 0.5)); // back in the crowd
  });
}

/** `run`, their way through a portal, which nothing stops: e.g. a kill of the act that asked for it */
async function traverse(w: UseStateRef<WorldState>, npc: Npc, run: () => Promise<void>) {
  w.portals.traversing.add(npc.key);
  try {
    await run();
  } finally {
    w.portals.traversing.delete(npc.key);
  }
}

/** In the pocket beyond `portal`, seen only through it, else `null` out of it */
function pocket(w: UseStateRef<WorldState>, npc: Npc, portal: null | Portal) {
  const was = w.portals.pocket.get(npc.key);
  if (portal === null) w.portals.pocket.delete(npc.key);
  else w.portals.pocket.set(npc.key, portal.key);
  if (portal === null && was !== undefined) w.events.next({ key: "exited-portal", npcKey: npc.key, portalKey: was });
  if (portal !== null && was === undefined)
    w.events.next({ key: "entered-portal", npcKey: npc.key, portalKey: portal.key });
  setPortalView(npc.material, w.portals.apertures, portal?.index ?? null);
  w.rings?.refadeSelectRing(npc.key); // drawn by another mesh now
  npc.skinnedMesh.renderOrder = portal === null ? 0 : pocketConfig.renderOrder;
}

/** In `portal`'s dark, pocketed there: its room is theirs */
function intoDark(w: UseStateRef<WorldState>, npc: Npc, portal: Portal) {
  placeAt(npc, pointBefore(portal, -pocketConfig.dark));
  pocket(w, npc, portal);
  setRoom(w, npc, edgeOf(w, portal));
}

/** `to`, if one may go from `from` to it: the same portal, or one linked */
function linkedOrThrow(w: UseStateRef<WorldState>, from: string, to: Portal) {
  if (to.key !== from && !w.portals.isLinked(from, to.key)) throw Error(`${from}: not linked to ${to.key}`);
  return to;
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

/**
 * They turn to `to` and walk straight there in their own gait, then stand unless not to `stop`.
 * Fading `out` to black over their last `fadeBy` metres, else `in` over their first
 */
async function walk(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, fade?: "in" | "out", stop = true) {
  const [dx, dz] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = Math.hypot(dx, dz);
  if (dist > 0.001) npc.rotation.y = npc.anim.face.target = Math.atan2(-dx, -dz);
  npc.anim.fadeState.delta = 0; // the colour is this walk's
  npc.anim.startMoving(false);
  for (let gone = 0; gone < dist; ) {
    await w.npc.nextTick();
    const speed = npc.anim.walkSpeed();
    npc.anim.speed = speed; // paces their gait, as the crowd would
    gone = Math.min(dist, gone + speed * Math.min(w.gameTime.delta(), 0.1));
    placeAt(npc, { x: to.x - (dx * (dist - gone)) / dist, y: to.y - (dz * (dist - gone)) / dist });
    if (fade !== undefined)
      npc.colorScale.value = Math.min(1, Math.max(0, (fade === "in" ? gone : dist - gone) / pocketConfig.fadeBy));
  }
  if (stop) {
    npc.anim.speed = 0;
    npc.anim.startIdle({ force: true });
  }
}

function placeAt(npc: Npc, { x, y }: Geom.VectJson) {
  [npc.position.x, npc.position.z] = [x, y];
}

/**
 * Those on `edge`, where they step out of `portal`, are asked to move aside along its wall, again whilst any are.
 * They stand at its panel till it is clear, at most `waitSecs`
 */
async function makeWay(w: UseStateRef<WorldState>, npc: Npc, edge: Geom.VectJson, portal: Portal) {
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
    const to = { x: edge.x + ax * side * by, y: edge.y + ay * side * by };
    void w.e.move({ npcKey: other.key, to, near: true }).catch(() => {}); // else they stay put
  };
  const t0 = w.gameTime.now();
  let asked = -Infinity;
  for (let others = inWay(); others.length > 0 && w.gameTime.now() - t0 < waitSecs; others = inWay()) {
    if (npc.isMoving()) npc.anim.startIdle({ force: true });
    if (w.gameTime.now() - asked >= askSecs) {
      asked = w.gameTime.now();
      others.forEach(aside);
    }
    await w.npc.nextTick();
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
  /** Metres into its corridor where all in its pocket wait, in the dark, fading over the last `fadeBy` */
  dark: 4,
  fadeBy: 1.5,
  /** Metres more than both radii that others clear where they step out, seconds between asking, and waited at most */
  clearBy: 0.1,
  askSecs: 0.5,
  waitSecs: 4,
  /** Drawn after portals, over the corridor */
  renderOrder: 4.6,
} as const;
