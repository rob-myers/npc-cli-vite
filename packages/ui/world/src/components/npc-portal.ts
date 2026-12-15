import type { UseStateRef } from "@npc-cli/util";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import { gaitStride } from "../const.npc";
import { bodyOf } from "../service/corpse-body";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import { setPortalView } from "./npc-material";
import { attachAsLying, letGo } from "./npc-pair";
import type { Passing } from "./Portals";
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
  if (w.portals.passing.has(npcKey)) throw Error(`${npcKey}: passing through a portal`);
  if (pocketed === portal.key) return;
  if (pocketed !== undefined) return intoDark(w, npc, linkedOrThrow(w, pocketed, portal));

  if (!(await walkUp(w, npc, portal, signal))) return;
  await traverse(w, npc, portal, "in", () => walk(w, npc, pointBefore(portal, -pocketConfig.dark), { fade: "out" }));
}

/**
 * Pocketed `npcKey` comes out of the dark and walks out, by portal `at` if linked to theirs, else the one they went in by.
 * They wait at its panel till the navmesh's edge is clear. None of it may be paused
 */
export async function exitPortal(w: UseStateRef<WorldState>, { npcKey, at }: JshCli.PortalOpts) {
  const npc = w.npc.get(npcKey);
  const pocketed = w.portals.pocket.get(npcKey);
  if (pocketed === undefined) throw Error(`${npcKey}: not in a portal`);
  if (w.portals.passing.has(npcKey)) throw Error(`${npcKey}: passing through a portal`);
  if (at === undefined && w.portals.isLost(npcKey)) throw Error(`${npcKey}: ${pocketed} is shut: exit by another`);
  const portal = linkedOrThrow(w, pocketed, portalOf(w, at ?? pocketed));
  while (isPassing(w, npcKey, portal.key, "out")) await w.npc.nextTick();

  await traverse(w, npc, portal, "out", async () => {
    npc.colorScale.value = 0;
    const edge = edgeOf(w, portal);
    await walk(w, npc, pointBefore(portal, 0), { fade: "in", stop: false });
    await makeWay(w, npc, edge, portal);
    await walk(w, npc, edge);
    pocket(w, npc, null);
    w.npc.placeNpcAt(npc, w.npc.getClosestPoly(npc.point, 0.5)); // back in the crowd
  });
}

/**
 * `npcKey`, shoved along `dir` to portal `at` by `byKey`, falls through it the way they are going, and lies there pocketed.
 * Squared to it as they fall. Others may walk in past them. None of it may be paused
 */
export async function fallIn(
  w: UseStateRef<WorldState>,
  npcKey: string,
  at: string,
  byKey: string,
  dir: Geom.VectJson,
) {
  const npc = w.npc.get(npcKey);
  const portal = portalOf(w, at);
  /** On their back, unless pushed from behind */
  const back = -Math.sin(npc.rotation.y) * dir.x - Math.cos(npc.rotation.y) * dir.y < 0;
  const fall = back ? fallBackClip : fallAheadClip;
  await traverse(w, npc, portal, "lying", async () => {
    w.events.next({ key: "npc-pocketed", npcKey, by: byKey, portalKey: portal.key });
    npc.anim.setPose(fall, { force: true, fade: 0.15 });
    // slid back through its panel as they fall, so none of them lies on the room's side for others to walk through
    const [from, to, secs] = [npc.point, pointBefore(portal, -pocketConfig.fallDepth), npc.clips[fall].duration];
    const t0 = w.gameTime.now();
    const turned = turnTo(w, npc, pointBefore(portal, -pocketConfig.dark), pocketConfig.turnSecs, back);
    for (let u = 0; u < 1; ) {
      await w.npc.nextTick();
      u = Math.min(1, (w.gameTime.now() - t0) / secs);
      placeAt(npc, { x: from.x + (to.x - from.x) * u, y: from.y + (to.y - from.y) * u });
    }
    await turned;
    npc.anim.lying = bodyOf(npc); // stepped over
  });
}

/**
 * `byKey` walks up to portal `at` and in over `victimKey`, lying within, past their head, and turns round.
 * It takes their wrists and hauls them backwards into its dark, both pocketed, the portal shutting meanwhile. Only the walk up may be paused
 */
export async function haulIn(
  w: UseStateRef<WorldState>,
  { npcKey: byKey, at, victimKey, signal }: JshCli.PortalOpts & { at: string; victimKey: string },
) {
  const [by, victim] = [w.npc.get(byKey), w.npc.get(victimKey)];
  const portal = portalOf(w, at);
  if (!(await walkUp(w, by, portal, signal))) throw Error(`${byKey}: sent elsewhere`);
  const chest = victim.group?.getObjectByName("chest");
  const lies = chest?.getWorldPosition(new THREE.Vector3()) ?? victim.position.clone();
  const { haulReach, shutAfter, turnSecs } = pocketConfig;
  const stand = { x: lies.x - portal.front.x * haulReach, y: lies.z - portal.front.y * haulReach };
  /** Hauled far enough, it shuts, once */
  const onStep = (gone: number) => {
    if (gone >= shutAfter && w.portals.byKey.get(portal.key)?.target === 1) void w.portals.close(portal.key);
  };
  await traverse(w, by, portal, "in", async () => {
    await walkOver(w, by, victim, stand);
    await turnTo(w, by, { x: lies.x, y: lies.z }, turnSecs);
    attachAsLying(by, victim, grabClip);
    await w.e.wait(by.clips[grabClip].duration);
    by.anim.setPose(haulClip, { force: true, fade: 0 });
    await walk(w, by, pointBefore(portal, -pocketConfig.dark), { fade: "out", haul: victim, onStep });
    letGo(by, victim);
    victim.anim.holdPose();
  });
}

/** `by` walks straight over lying `victim` to `to`, its feet lifting over them. However it ends, they are stepped over no more */
async function walkOver(w: UseStateRef<WorldState>, by: Npc, victim: Npc, to: Geom.VectJson) {
  by.anim.overBody.on.add(victim.key); // out of physics, no sensor says so
  try {
    await walk(w, by, to);
  } finally {
    by.anim.overBody.on.delete(victim.key);
    victim.anim.lying = null;
  }
}

/** Out of their pocket at once, e.g. respawned, no longer faded into its dark */
export function unpocket(w: UseStateRef<WorldState>, npc: Npc) {
  pocket(w, npc, null);
  npc.colorScale.value = 1;
}

/**
 * `npc` walks up to `portal`'s edge in the crowd, and waits whilst another walks in by it: whether they got there.
 * Sent elsewhere meanwhile, `false`. A pause throws, so it goes on once resumed
 */
async function walkUp(w: UseStateRef<WorldState>, npc: Npc, portal: Portal, signal?: AbortSignal) {
  w.phasers?.stow(npc.key); // as they walk up, so no gun goes through the wall
  const edge = edgeOf(w, portal);
  /** Sent elsewhere meanwhile, which ends it. Stopped a little short, they go on in */
  const movedOn = () => npc.distanceTo(edge) > pocketConfig.shortBy || npc.isMoving();
  try {
    if (npc.distanceTo(edge) > 0.05)
      await w.e.move({ npcKey: npc.key, to: edge }).catch((e) => {
        if (signal?.aborted === true || movedOn()) throw e; // else stuck short, near enough
      });
    if (movedOn()) return false;
    await npc.look({ at: pointBefore(portal, -1) });
    while (isPassing(w, npc.key, portal.key, "in")) {
      if (signal?.aborted === true) throw signal.reason;
      await w.npc.nextTick();
    }
  } catch (e) {
    if (signal?.aborted !== true && movedOn()) return false;
    throw e;
  }
  return !movedOn();
}

/**
 * `run`, their way through `portal`, which nothing stops: e.g. a kill of the act that asked for it.
 * In, on foot or `lying`, they leave the crowd for its pocket. Out, they start in its dark
 */
async function traverse(
  w: UseStateRef<WorldState>,
  npc: Npc,
  portal: Portal,
  how: "in" | "lying" | "out",
  run: () => Promise<void>,
) {
  const way = how === "out" ? "out" : "in";
  w.portals.passing.set(npc.key, { portalKey: portal.key, way, lying: how === "lying" });
  if (way === "out") intoDark(w, npc, portal);
  else {
    w.npc.removeAgents([npc]); // its body too: nothing beyond the wall senses them
    pocket(w, npc, portal);
  }
  try {
    await run();
  } finally {
    w.portals.passing.delete(npc.key);
  }
}

/** Whether another passes `way` through `portalKey` on foot, not lying, so `npcKey` waits */
function isPassing(w: UseStateRef<WorldState>, npcKey: string, portalKey: string, way: Passing["way"]) {
  for (const [key, p] of w.portals.passing)
    if (key !== npcKey && p.portalKey === portalKey && p.way === way && p.lying === false) return true;
  return false;
}

/** In the pocket beyond `portal`, seen only through it, else `null` out of it */
function pocket(w: UseStateRef<WorldState>, npc: Npc, portal: null | Portal) {
  const was = w.portals.pocket.get(npc.key);
  if (portal === null) {
    w.portals.pocket.delete(npc.key);
    npc.anim.lying = null; // up again
  } else w.portals.pocket.set(npc.key, portal.key);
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

/** `to`, if one may go from `from` to it: the same portal, one linked, or any once `from` is shut */
function linkedOrThrow(w: UseStateRef<WorldState>, from: string, to: Portal) {
  if (to.key !== from && w.portals.byKey.has(from) && !w.portals.isLinked(from, to.key))
    throw Error(`${from}: not linked to ${to.key}`);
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
 * Hauling someone, they walk backwards, held at the end. Fading `out` to black over their last `fadeBy` metres, else `in` over their first.
 * `onStep` is told the metres gone each tick
 */
async function walk(
  w: UseStateRef<WorldState>,
  npc: Npc,
  to: Geom.VectJson,
  { fade, stop = true, haul, onStep }: WalkOpts = {},
) {
  const [dx, dz] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = Math.hypot(dx, dz);
  if (dist > 0.001) npc.rotation.y = npc.anim.face.target = haul ? Math.atan2(dx, dz) : Math.atan2(-dx, -dz);
  npc.anim.fadeState.delta = 0; // the colour is this walk's
  if (haul === undefined) npc.anim.startMoving(false);
  const { haulSpeed } = pocketConfig;
  /** Hauling, its legs pace it */
  const rate = haulSpeed / (gaitStride.backwards * npc.heightScale);
  for (let gone = 0; gone < dist; ) {
    await w.npc.nextTick();
    if (haul) npc.anim.mixer.clipAction(npc.clips[haulClip]).timeScale = rate; // else it is reset
    const speed = haul ? haulSpeed : npc.anim.walkSpeed();
    if (!haul) npc.anim.speed = speed; // paces their gait, as the crowd would
    gone = Math.min(dist, gone + speed * Math.min(w.gameTime.delta(), 0.1));
    placeAt(npc, { x: to.x - (dx * (dist - gone)) / dist, y: to.y - (dz * (dist - gone)) / dist });
    if (fade !== undefined)
      npc.colorScale.value = Math.min(1, Math.max(0, (fade === "in" ? gone : dist - gone) / pocketConfig.fadeBy));
    if (haul) haul.colorScale.value = npc.colorScale.value;
    onStep?.(gone);
  }
  if (haul) npc.anim.holdPose();
  else if (stop) {
    npc.anim.speed = 0;
    npc.anim.startIdle({ force: true });
  }
}

/** They turn on the spot to face `to`, else `away` from it, eased over `secs` of game time */
async function turnTo(w: UseStateRef<WorldState>, npc: Npc, to: Geom.VectJson, secs: number, away = false) {
  const from = npc.rotation.y;
  const turn = deltaAngle(from, Math.atan2(npc.position.x - to.x, npc.position.z - to.y) + (away ? Math.PI : 0));
  const t0 = w.gameTime.now();
  for (let u = 0; u < 1; ) {
    await w.npc.nextTick();
    u = Math.min(1, (w.gameTime.now() - t0) / secs);
    npc.rotation.y = npc.anim.face.target = from + turn * u * u * (3 - 2 * u);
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

/** Where they step in or out of portal `key`, just on the navmesh before it */
export function portalEdge(w: UseStateRef<WorldState>, key: string) {
  return edgeOf(w, portalOf(w, key));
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
  /** Metres short of a portal's edge a walk up to it may stop, and still they go in */
  shortBy: 0.35,
  /** Seconds they square up as they fall in, or turn round to haul someone */
  turnSecs: 0.3,
  /** Metres behind its panel their feet end, falling in: none of them left on the room's side */
  fallDepth: 0.15,
  /** Hauling someone: metres a second, metres beyond their chest it takes hold, and metres hauled before the portal shuts */
  haulSpeed: 0.45,
  haulReach: 1,
  shutAfter: 1.2,
} as const;

type WalkOpts = { fade?: "in" | "out"; stop?: boolean; haul?: Npc; onStep?: (gone: number) => void };

/** Shoved in, they fall through backwards, arms ending behind their head, or face first. Hauled, a grab then the haul, each a pair */
const [fallBackClip, fallAheadClip, grabClip, haulClip]: AnimationClipKey[] = [
  "attack_fall_back_victim",
  "die_forward",
  "attack_haul_grab",
  "attack_haul",
];
