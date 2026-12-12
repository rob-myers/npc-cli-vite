import type { UseStateRef } from "@npc-cli/util";
import type { Npc } from "./npc";
import { nextTickOr } from "./npc-attack";
import { setPortalView } from "./npc-material";
import type { State as WorldState } from "./World";

/**
 * `npcKey` walks up to portal `at` and on into it, down the corridor beyond, where they wait: pocketed.
 * The last step is by hand, out of the crowd. Killed then, they are placed where it ends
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

  const stand = pointBefore(portal, pocketConfig.standOff);
  if (npc.distanceTo(stand) > 0.05) await w.e.move({ npcKey, to: stand }); // else stuck, already there
  await npc.look({ at: pointBefore(portal, -1) });
  w.npc.removeAgents([npc]); // its body too: nothing beyond the wall senses them
  w.portals.pocket.set(npcKey, portal.key);
  setPortalView(npc.material, w.portals.apertures, portal.index);
  npc.skinnedMesh.renderOrder = pocketConfig.renderOrder;
  await walk(w, npc, pointBefore(portal, -pocketConfig.depth), signal);
}

/**
 * Pocketed `npcKey` walks back out, through portal `at` if given, else the one they went in by.
 * Another portal takes them there at once, within the pocket
 */
export async function exitPortal(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.PortalOpts) {
  const npc = w.npc.get(npcKey);
  const pocketed = w.portals.pocket.get(npcKey);
  if (pocketed === undefined) throw Error(`${npcKey}: not in a portal`);
  const portal = portalOf(w, at ?? pocketed);
  if (portal.key !== pocketed) {
    // the same depth into the other: their room is its room, once out
    const from = pointBefore(portal, -pocketConfig.depth);
    [npc.position.x, npc.position.z] = [from.x, from.y];
    w.portals.pocket.set(npcKey, portal.key);
    setPortalView(npc.material, w.portals.apertures, portal.index);
  }
  const out = pointBefore(portal, pocketConfig.standOff);
  await walk(w, npc, out, signal);

  setPortalView(npc.material, w.portals.apertures, null);
  npc.skinnedMesh.renderOrder = 0;
  w.portals.pocket.delete(npcKey);
  const room = w.npc.npcToRoom.get(npcKey);
  if (room !== undefined) w.npc.roomToNpcs[room.gmId]?.[room.roomId]?.delete(npcKey);
  w.e.tryPutNpcIntoRoom(npc);
  w.npc.placeNpcAt(npc, w.npc.getClosestPoly(npc.point, 0.5)); // back in the crowd
}

/** They turn to `to`, walk straight there in their own gait, then stand. Killed meanwhile, they are put there */
async function walk(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, signal?: AbortSignal) {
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
    npc.anim.speed = 0;
    npc.anim.startIdle({ force: true });
  }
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
  /** Metres before a portal they step in from, on the navmesh */
  standOff: 0.5,
  /** Metres into the corridor beyond that they walk */
  depth: 3,
  /** Drawn after portals, over the corridor */
  renderOrder: 4.6,
} as const;
