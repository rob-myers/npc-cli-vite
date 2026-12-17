import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import { deathConfig, hitConfig, mirroredClips } from "../const.npc";
import { bodyCrosses } from "../service/corpse-body";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { removeCorpseCollider } from "./npc-over-body";

/**
 * A fall that fits, as its clip, the turn it takes, and how far it slides to a stagger spot, if it must.
 * Else one over the living alone, who make way. Else one onto whoever is there. Walls all round have them collapse
 */
export function fitDeath(
  anim: NpcAnimation,
  key: AnimationClipKey,
  dir?: THREE.Vector3,
): [AnimationClipKey, number, null | Geom.VectJson] {
  const { point, nodeRef } = anim.npc;
  /** The shot's way, turned at random, mostly a little: so the fallen do not lie aligned */
  const off = dir?.clone().applyAxisAngle(upAxis, deathConfig.fallJitter * THREE.MathUtils.randFloatSpread(2) ** 3);
  const clear = fitFall(anim, key, off);
  if (clear !== null) return [...clear, null];
  const spot = staggerTo(anim, key, off);
  if (spot !== null) return [...spot.fit, { x: spot.at.x - point.x, y: spot.at.y - point.y }];
  const last = fitFall(anim, key, off, point, nodeRef, "dead") ?? fitFall(anim, key, off, point, nodeRef, "none");
  return last !== null ? [...last, null] : [hitConfig.sink, 0, null];
}

/**
 * Where they stagger to, falling by `clip` with no room to fall here: within `staggerBy` along the shot, give or take 45°,
 * with no one in the way. Also the fall there. `null` if they may fall here, or nowhere there will do
 */
export function staggerSpot(anim: NpcAnimation, clip: null | AnimationClipKey, dir?: THREE.Vector3) {
  if (clip === null || dieClips.has(clip) === false || fitFall(anim, clip, dir) !== null) return null;
  return staggerTo(anim, clip, dir);
}

/**
 * The living where their fall lies, the player among them, each with where they step aside to: out of its strip,
 * to the nearer side — see `w.e.takeHit`
 */
export function inTheWay(anim: NpcAnimation): { npc: Npc; to: Geom.VectJson }[] {
  const { fall: f, hurt } = anim;
  if (f == null || hurt === null) return [];
  const side = sideOf(hurt.key);
  const at = { x: f.start.x + f.shift.x, y: f.start.y + f.shift.y };
  const behind = f.landed === true && side === "back" ? deathConfig.riseBack : 0; // lain, they will get up
  return inStrip(anim, at, fallWay(side, f.ry + f.turn + liesOf(hurt.key)), deathConfig.lieLength[side], behind);
}

/** As `inTheWay`, where one facing `ry` would lie, falling back from `at`, e.g. let go by a bite */
export function inTheWayBack(anim: NpcAnimation, ry: number, at: Geom.VectJson) {
  return inStrip(anim, at, fallWay("back", ry), deathConfig.lieLength.back);
}

/** The living in the strip `length` along `way` from `at`, and `behind` before it, each with where they step aside to */
function inStrip(anim: NpcAnimation, at: Geom.VectJson, way: Geom.VectJson, length: number, behind = 0) {
  /** Their middle stands this far off the fall's line, so the body passes beside them */
  const clear = deathConfig.lieWidth + npcDims.agentRadius;
  const { near } = anim.w.npc;
  // and those by the doors they are by, so a body falling across a doorway clears whoever stands beyond it
  return near.atDoors(anim.npc.key, near.inReach(anim.npc.key, 0)).flatMap((other) => {
    if (other.anim.dead === true || other.anim.fall != null) return [];
    const [dx, dz] = [other.position.x - at.x, other.position.z - at.y];
    const along = dx * way.x + dz * way.y;
    const across = dx * way.y - dz * way.x;
    if (along < -npcDims.agentRadius - behind || along > length || Math.abs(across) >= clear) return [];
    const by = (Math.sign(across) || 1) * clear;
    return [{ npc: other, to: { x: at.x + along * way.x + by * way.y, y: at.y + along * way.y - by * way.x } }];
  });
}

/** Falling, they leave the crowd: the clip carries them, and the npc goes with their hips — see `tickFall` */
export function startFall(anim: NpcAnimation, turn: number, slide: null | Geom.VectJson = null) {
  const { npc } = anim;
  const hips = npc.group?.getObjectByName("hips");
  if (hips === undefined) return;
  const ry = npc.rotation.y;
  const lies = anim.hurt === null ? 0 : liesOf(anim.hurt.key);
  // whilst their agent still gives their poly. A stagger's slide, from where it takes them
  const at = slide === null ? npc.point : { x: npc.point.x + slide.x, y: npc.point.y + slide.y };
  const near = slide === null ? null : anim.w.npc.getClosestPoly(at, 0.1);
  const shift = roomToLie(anim, ry + turn + lies, at, near === null ? npc.nodeRef : near.success ? near.nodeRef : null);
  if (slide !== null) shift.add(slide);
  Object.assign(anim.face, { rate: 0, turn: null, aim: null }); // they turn by `turn` alone
  anim.w.npc.removeAgents([npc], { keepPhysics: true });
  const start = new THREE.Vector2(npc.position.x, npc.position.z);
  const from = hipsOffset(anim, hips, new THREE.Vector2());
  const fromY = npc.position.y; // off a seat, eased down to the floor
  anim.fall = { start, from, shift, hips, ry, turn, wrote: new THREE.Vector3(Number.NaN), fromY };
}

/**
 * Falling or getting up, the npc moves as far as the clip has carried their hips, plus the slide eased in.
 * Their root goes back as far, so they look the same, and their shadow and corpse are where their body is.
 * Getting up, their root is held back as it lay too, so their body never jumps — see `startRise`
 */
export function tickFall(anim: NpcAnimation) {
  const f = anim.fall;
  const { hurt, npc } = anim;
  if (f == null || hurt === null) return;
  if (f.rising === undefined ? dieClips.has(hurt.key) === false : hurt.key !== f.rising.key) return;
  const root = f.hips.parent;
  if (root?.parent == null) return;
  if (root.position.equals(f.wrote)) return; // held at its end, the mixer leaves the root where this put it
  if (f.rising !== undefined) root.position.sub(f.rising.hold);
  const travel = hipsOffset(anim, f.hips, tmpFallTravel);
  f.from ??= travel.clone(); // getting up, as they lay
  travel.sub(f.from);
  // their hips, as `hipsOffset` left them
  if (f.landed !== true && tmpFallAt.y - npc.position.y < (byHandOf(hurt.key)?.fellHipsY ?? deathConfig.fellHipsY)) {
    f.landed = true;
    anim.w.events.next({ key: "npc-fell", npcKey: npc.key });
  }
  const secs = npc.clips[hurt.key].duration * (f.rising === undefined ? deathConfig.fitBy : 1);
  /** Done at once for a clip not loaded, whose stand-in lasts no time */
  const u = secs > 0 ? Math.min(1, hurt.secs / secs) : 1;
  const slide = u * u * (3 - 2 * u);
  npc.rotation.y = f.ry + slide * f.turn;
  if (f.fromY) npc.position.y = f.fromY * (1 - slide);
  const [x, z] = [f.start.x + travel.x + slide * f.shift.x, f.start.y + travel.y + slide * f.shift.y];
  f.wrote.copy(carry(anim, root, root.parent, travel, x, z));
}

/** On a new mesh, e.g. the glTF refetched, their fall moves onto its hips, and its root is written afresh */
export function rebindFall(anim: NpcAnimation) {
  const f = anim.fall;
  if (f == null) return; // nearly always
  const hips = anim.npc.group?.getObjectByName("hips");
  if (hips === undefined || hips === f.hips) return;
  f.hips = hips;
  f.wrote.set(Number.NaN, Number.NaN, Number.NaN);
}

/**
 * Up from a fall, by its `deathConfig.getUp` clip: their fall goes on, rising, from where they lie.
 * They slide onto the navmesh as they rise. `false` if their fall has none, so they are let go at once
 */
export function startRise(anim: NpcAnimation) {
  const { fall: f, hurt, npc } = anim;
  const key = hurt === null ? undefined : deathConfig.getUp[hurt.key];
  const root = f?.hips.parent;
  if (f == null || hurt === null || key === undefined || root == null) return false;
  const end = rootAt(npc.clips[hurt.key], npc.clips[hurt.key].duration, new THREE.Vector3());
  if (end === null) return false;
  /** Whoever is over them, pushed off whilst their fall is known. The get-up waits on its first frame till done */
  const clearing = anim.w.e.makeWayFor(npc);
  removeCorpseCollider(anim);
  anim.dead = false;
  anim.setEyes("open");
  const start = new THREE.Vector2(npc.position.x, npc.position.z);
  const near = anim.w.npc.getClosestPoly(npc.point, 0.5);
  const shift = near.success
    ? new THREE.Vector2(near.position[0] - start.x, near.position[2] - start.y)
    : new THREE.Vector2();
  // as `tickFall` left it: the mixer writes the root only once it moves
  Object.assign(f, { start, from: null, shift, ry: npc.rotation.y, turn: 0, wrote: root.position.clone() });
  // come round from a fall on a corpse, they rise only as far as sitting — see `anim.sitUp`
  f.rising = { key, hold: end.sub(root.position), sitUp: anim.attack.downed?.sitUp };
  const up = (anim.hurt = { key, secs: 0, next: null, rate: clearing === null ? 1 : 0 });
  anim.setPose(key, { force: true, fade: hitConfig.fadeInSecs });
  const action = anim.mixer.existingAction(npc.clips[key]);
  action?.setEffectiveTimeScale(up.rate);
  void clearing?.then(() => anim.hurt === up && action?.setEffectiveTimeScale((up.rate = 1))); // unless hit meanwhile
  anim.w.r3f?.invalidate();
  anim.w.events.next({ key: "npc-hurt", npcKey: npc.key, clip: key, dead: false });
  return true;
}

/**
 * Stood up, the hold on their root goes. Fading into their rest pose, it fades with the rise's clip (`tickSettle`).
 * Snapped into their idle, the npc moves by as much at once. Either way their body never jumps
 */
export function finishRise(anim: NpcAnimation, snap: boolean) {
  const f = anim.fall;
  const rising = f?.rising;
  const root = f?.hips.parent;
  if (rising === undefined || root?.parent == null) return;
  if (snap === false) {
    const action = anim.mixer.existingAction(anim.npc.clips[rising.key]);
    if (action === null) return;
    action.paused = true; // a clip asked for meanwhile may end it early, so it must not rise on as it fades
    const now = rootAt(anim.npc.clips[rising.key], action.time, new THREE.Vector3());
    if (now !== null) anim.settle = { root, action, hold: now.sub(root.position) };
    return;
  }
  const idle = rootAt(anim.idleClip, 0, tmpRiseTo);
  if (idle === null) return;
  root.parent.updateWorldMatrix(true, false);
  const now = root.parent.localToWorld(tmpRiseFrom.copy(root.position));
  const then = root.parent.localToWorld(idle);
  anim.npc.position.x += now.x - then.x;
  anim.npc.position.z += now.z - then.z;
}

/** Whether they have risen as high as a clip asked for meanwhile holds their head, so it may take over */
export function highEnough(anim: NpcAnimation) {
  const asked = anim.fall?.rising?.next;
  const head = anim.upperHead.entry?.bone;
  if (asked === undefined || head == null) return false;
  return head.getWorldPosition(tmpRiseFrom).y - anim.npc.position.y >= anim.headYOf(asked);
}

/** Risen, the hold on their root fades as the rise's clip does, so their body blends into their rest pose — see `finishRise` */
export function tickSettle(anim: NpcAnimation) {
  const s = anim.settle;
  if (s == null) return;
  // stopped by a pose with no fade, its time is reset: paused, it still fades
  const weight = s.action.enabled && s.action.time > 0 ? s.action.getEffectiveWeight() : 0;
  if (weight <= 0) return void (anim.settle = null);
  s.root.position.addScaledVector(s.hold, -weight);
}

/** Whether a shot along world `dir` pushes one facing `ry` backwards, i.e. it came from in front. Their front is -z */
export function pushedBack(dir: undefined | THREE.Vector3, ry: number) {
  return dir === undefined || dir.x * Math.sin(ry) + dir.z * Math.cos(ry) > 0;
}

/** Their hips across the floor from where the npc stands */
export function hipsOffset(anim: NpcAnimation, hips: THREE.Object3D, out: THREE.Vector2) {
  hips.updateWorldMatrix(true, false);
  const at = hips.getWorldPosition(tmpFallAt);
  return out.set(at.x - anim.npc.position.x, at.z - anim.npc.position.z);
}

/** Each clip made by mirroring another, by the clip it mirrors — see `mirroredClips` */
export const mirrorOf = new Map(Object.entries(mirroredClips).map(([to, from]) => [from, to as AnimationClipKey]));

/** Clips a shot's fall is fitted to, and their mirrors, which a fall plays either at random */
export const fittedDieClips = new Set(Object.values(deathConfig.die).flatMap((key) => [key, mirrorOf.get(key) ?? key]));

/** Each limp or robot death by the clip whose path it falls along — see `deathConfig.limp`, `deathConfig.robotDie` */
const pathOf = new Map(
  [deathConfig.limp, deathConfig.robotDie].flatMap((swaps) =>
    Object.entries(swaps).map(([from, to]) => [to as AnimationClipKey, from as AnimationClipKey]),
  ),
);

/** Clips they fall dead by, those played by hand included */
export const dieClips = new Set([
  ...fittedDieClips,
  deathConfig.sitDie,
  mirrorOf.get(deathConfig.sitDie) ?? deathConfig.sitDie,
  ...pathOf.keys(),
  ...(Object.keys(deathConfig.byHand) as AnimationClipKey[]).flatMap((key) => [key, mirrorOf.get(key) ?? key]),
]);

/** A death played by hand where it fits, `key` or its mirror, and the radians they turn as they fall */
export function fitByHand(anim: NpcAnimation, key: AnimationClipKey): [AnimationClipKey, number] {
  const base = (mirroredClips[key] ?? key) as AnimationClipKey;
  const both = [base, mirrorOf.get(base) ?? base];
  if (Math.random() < 0.5) both.reverse(); // either way round
  const { point, nodeRef } = anim.npc;
  for (const others of ["all", "dead", "none"] as const)
    for (const turn of deathConfig.fitTurns)
      for (const clip of both)
        if (fallFits(anim, "forward", turn + liesOf(clip), point, nodeRef, others)) return [clip, turn];
  return [both[0], 0];
}

/** A death played by hand, by its clip or the one it mirrors — see `deathConfig.byHand` */
function byHandOf(key: AnimationClipKey) {
  return deathConfig.byHand[(mirroredClips[key] ?? key) as AnimationClipKey];
}

/** Radians off their facing a death's body lies, e.g. `die_side` to their left, its mirror to their right */
export function liesOf(key: AnimationClipKey) {
  const way = byHandOf(key)?.way;
  const lies = way === "left" ? Math.PI / 2 : way === "right" ? -Math.PI / 2 : 0;
  return mirroredClips[key] === undefined ? lies : -lies;
}

/** Clips they get up by */
export const riseClips = new Set(Object.values(deathConfig.getUp).flatMap((key) => key ?? []));

/**
 * A fall from `at` on `nodeRef` that fits, as its clip and the turn it takes, else `null`.
 * The shot's way is tried first, turned less before more, then the other way. `others` says who must be clear of it
 */
function fitFall(
  anim: NpcAnimation,
  key: AnimationClipKey,
  dir?: THREE.Vector3,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
  others: Others = "all",
) {
  const side: FallSide = key === deathConfig.die.back ? "back" : "forward";
  for (const way of side === "back" ? fallSides : [...fallSides].reverse()) {
    /** The shot's way is turned to fall along the shot: the other way keeps their facing */
    const along = way === side && dir !== undefined ? alongShot(way, dir, anim.npc.rotation.y) : 0;
    for (const turn of deathConfig.fitTurns)
      if (fallFits(anim, way, along + turn, at, nodeRef, others))
        return [deathConfig.die[way], along + turn] as [AnimationClipKey, number];
  }
  return null;
}

/**
 * Where one falling back from `from`, by default where they stand, facing `ry`, slides to lie clear of walls:
 * forward by as much as the room behind is short, and off a short side, as `roomToLie` does a death
 */
export function lieShiftBack(anim: NpcAnimation, ry: number, from = anim.npc.point, everyone = true) {
  const shift = new THREE.Vector2();
  const near = anim.w.npc.getClosestPoly(from, 0.5);
  if (near.success === false) return shift;
  const length = deathConfig.lieLength.back;
  const way = fallWay("back", ry);
  const at = { x: near.position[0], y: near.position[2] };
  shift.set(-way.x, -way.y).multiplyScalar(length - fallRoomBack(anim, ry, at, near.nodeRef, everyone));
  const body = { x: at.x + shift.x + (way.x * length) / 2, y: at.y + shift.y + (way.y * length) / 2 };
  const mid = anim.w.npc.getClosestPoly(body, 0.5);
  if (mid.success) shift.add(roomToLie(anim, ry, { x: mid.position[0], y: mid.position[2] }, mid.nodeRef));
  return shift;
}

/**
 * Metres of floor behind them at `at`, turned to face `ry`, up to a body's length: short of walls and doors they may
 * not pass, and of `everyone` in the way, else only those who make no way, e.g. a statue
 */
function fallRoomBack(anim: NpcAnimation, ry: number, at: Geom.VectJson, nodeRef: null | number, everyone = true) {
  const { npc } = anim;
  const way = fallWay("back", ry);
  let room = deathConfig.lieLength.back;
  if (nodeRef !== null) room = npc.roomAhead(at, nodeRef, room, way, way, npc.openDoorsFilter).room;
  for (const other of anim.w.npc.near.inReach(npc.key, 0)) {
    if (!everyone && !other.isStatue && !other.hardPinned) continue;
    const [dx, dz] = [other.position.x - at.x, other.position.z - at.y];
    const along = dx * way.x + dz * way.y;
    const off = Math.abs(dx * way.y - dz * way.x);
    if (along > 0 && off < deathConfig.othersWidth + other.agentRadius)
      room = Math.min(room, Math.max(0, along - other.agentRadius));
  }
  return room;
}

/**
 * Whether they have room to fall back from `from`, by default where they stand, turned to face `ry`: walls, the dead,
 * and those who make no way, as the rest step aside. Slid off a wall beside their middle, their whole length too
 */
export function fallsBackFrom(anim: NpcAnimation, ry: number, from = anim.npc.point) {
  const at = anim.w.npc.getClosestPoly(from, 0.5); // e.g. held, they have no agent
  if (at.success === false) return false;
  const point = { x: at.position[0], y: at.position[2] };
  if (!fallFits(anim, "back", ry - anim.npc.rotation.y, point, at.nodeRef, "dead")) return false;
  if (fallRoomBack(anim, ry, point, at.nodeRef, false) < deathConfig.lieLength.back) return false; // e.g. a statue
  const way = fallWay("back", ry);
  const slide = lieShiftBack(anim, ry, point, false); // the room behind them is whole, so only off a wall beside them
  return [0.4, 0.8, deathConfig.lieLength.back].every((along) => {
    const [x, y] = [point.x + slide.x + way.x * along, point.y + slide.y + way.y * along];
    const near = anim.w.npc.getClosestPoly({ x, y }, 0.1);
    if (near.success === false) return false;
    const at = { x: near.position[0], y: near.position[2] };
    return roomToLie(anim, ry, at, near.nodeRef).lengthSq() === 0;
  });
}

/**
 * Sat, where they topple back off their seat from: the navmesh just behind it, if they have room to fall back from
 * there as `fallsBackFrom` asks. Else `null`. Their fall slides them there, so they land on the navmesh
 */
export function seatFallSpot(anim: NpcAnimation): null | Geom.VectJson {
  const { npc } = anim;
  const [ry, { x, y }] = [npc.rotation.y, npc.point];
  for (const back of deathConfig.sitFallBack) {
    const near = anim.w.npc.getClosestPoly({ x: x + Math.sin(ry) * back, y: y + Math.cos(ry) * back }, 0.1);
    if (near.success === false) continue;
    const at = { x: near.position[0], y: near.position[2] };
    // behind them, not the floor before the seat
    if ((at.x - x) * Math.sin(ry) + (at.y - y) * Math.cos(ry) < back / 2) continue;
    return fallsBackFrom(anim, ry, at) ? at : null;
  }
  return null;
}

/** Where they stagger to and fall there, as `staggerSpot`, already known to have no room to fall here */
function staggerTo(anim: NpcAnimation, clip: AnimationClipKey, dir?: THREE.Vector3) {
  const { npc } = anim;
  const { nodeRef } = npc;
  if (nodeRef === null) return null;
  const toward = dir === undefined ? 0 : Math.atan2(dir.z, dir.x);
  for (const by of deathConfig.staggerBy)
    for (const k of [0, 1, -1]) {
      const way = { x: Math.cos(toward + (k * Math.PI) / 4), y: Math.sin(toward + (k * Math.PI) / 4) };
      if (npc.roomAhead(npc.point, nodeRef, by, way, way, npc.openDoorsFilter).room < by) continue;
      if (stripClear(anim, npc.point, way, by, deathConfig.lieWidth / 2) === false) continue; // never through anyone
      const at = { x: npc.point.x + by * way.x, y: npc.point.y + by * way.y };
      const near = anim.w.npc.getClosestPoly(at, 0.1);
      const fit = near.success === true ? fitFall(anim, clip, dir, at, near.nodeRef) : null;
      if (fit !== null) return { at, fit };
    }
  return null;
}

/** Whether no corpse lies where they would sink at `at`, facing as they do — see `hitConfig.sinkFoot` */
export function sinkClear(anim: NpcAnimation, at: Geom.VectJson) {
  const { back, ahead, half } = hitConfig.sinkFoot;
  const way = { x: -Math.sin(anim.npc.rotation.y), y: -Math.cos(anim.npc.rotation.y) };
  return stripClear(anim, { x: at.x - back * way.x, y: at.y - back * way.y }, way, back + ahead, half, false);
}

/** Whether falling from `at` to `side`, turned `turn`, has clear floor for their length, and none of `others` on it */
function fallFits(
  anim: NpcAnimation,
  side: FallSide,
  turn: number,
  at: Geom.VectJson,
  nodeRef: null | number,
  others: Others,
) {
  const { npc } = anim;
  if (nodeRef === null) return true;
  const ry = npc.rotation.y + turn;
  const way = fallWay(side, ry);
  const length = deathConfig.lieLength[side];
  // from where they will fall: `roomToLie` shifts them off whichever side is short
  const shift = roomToLie(anim, ry, at, nodeRef);
  const from = shift.lengthSq() === 0 ? at : { x: at.x + shift.x, y: at.y + shift.y };
  const near = from === at ? null : anim.w.npc.getClosestPoly(from, 0.1);
  const fromRef = near === null ? nodeRef : near.success ? near.nodeRef : null;
  if (fromRef === null || npc.roomAhead(from, fromRef, length, way, way, npc.openDoorsFilter).room < length)
    return false;
  return others === "none" || stripClear(anim, from, way, length, deathConfig.othersWidth, others === "all");
}

/** Whether no corpse in their room, nor anyone if `living`, is in the strip `length` along `way` from `at`, `half` either side */
function stripClear(
  anim: NpcAnimation,
  at: Geom.VectJson,
  way: Geom.VectJson,
  length: number,
  half: number,
  living = true,
) {
  return anim.w.npc.near.inReach(anim.npc.key, 0).every((other) => {
    const body = other.anim.fall?.body;
    if (body != null) return bodyCrosses(body, at, way, length, half) === false;
    if (living === false) return true;
    const [dx, dz] = [other.position.x - at.x, other.position.z - at.y];
    const along = dx * way.x + dz * way.y;
    return along < 0 || along > length || Math.abs(dx * way.y - dz * way.x) > half;
  });
}

/** Falling, they need `deathConfig.lieWidth` either side: a wall nearer has them shifted away from it */
function roomToLie(anim: NpcAnimation, ry: number, at = anim.npc.point, nodeRef = anim.npc.nodeRef): THREE.Vector2 {
  const { npc } = anim;
  if (nodeRef === null) return new THREE.Vector2();
  const half = deathConfig.lieWidth;
  const side = { x: Math.cos(ry), y: -Math.sin(ry) };
  const roomOn = (sign: number) => {
    const way = { x: sign * side.x, y: sign * side.y };
    return npc.roomAhead(at, nodeRef, half, way, way, npc.openDoorsFilter).room;
  };
  /** Metres along `side`: away from whichever side is short, never past the other */
  const shift = Math.max(0, half - roomOn(-1)) - Math.max(0, half - roomOn(1));
  return Math.abs(shift) < 0.02 ? new THREE.Vector2() : new THREE.Vector2(shift * side.x, shift * side.y);
}

/** Moves the npc to `x, z`, and their root back by `travel` in its parent's frame, so their body stays where the clip put it */
function carry(
  anim: NpcAnimation,
  root: THREE.Object3D,
  parent: THREE.Object3D,
  travel: THREE.Vector2,
  x: number,
  z: number,
) {
  const { position } = anim.npc;
  const [x0, z0] = [position.x, position.z];
  [position.x, position.z] = [x, z];
  const back = parent.worldToLocal(tmpFallAt.set(x0 + travel.x, 0, z0 + travel.y));
  return root.position.sub(back.sub(parent.worldToLocal(tmpFallFrom.set(x0, 0, z0))));
}

/** Where `clip` has their root `secs` in, in its parent's frame, else `null` for none */
export function rootAt(clip: THREE.AnimationClip, secs: number, out: THREE.Vector3) {
  const track = clip.tracks.find((t) => t.name === "skeleton-root.position");
  if (track === undefined) return null;
  const { times, values } = track;
  let i = 0;
  while (i < times.length - 2 && times[i + 1] <= secs) i++;
  const j = Math.min(i + 1, times.length - 1);
  const u = times[j] > times[i] ? THREE.MathUtils.clamp((secs - times[i]) / (times[j] - times[i]), 0, 1) : 0;
  return out.fromArray(values, 3 * i).lerp(tmpRootTo.fromArray(values, 3 * j), u);
}

/** Which way a die clip falls, mirrored or not */
function sideOf(key: AnimationClipKey): FallSide {
  const fell = pathOf.get(key) ?? key;
  return fell === deathConfig.die.back || fell === mirrorOf.get(deathConfig.die.back) ? "back" : "forward";
}

/** The floor's way one facing `ry` falls to `side`. Their ahead is (-sin, -cos) */
function fallWay(side: FallSide, ry: number) {
  const sign = side === "back" ? -1 : 1;
  return { x: -sign * Math.sin(ry), y: -sign * Math.cos(ry) };
}

/** Radians one facing `ry` turns so a fall to `side` goes along the shot's world `dir`. Their ahead is (-sin, -cos) */
function alongShot(side: FallSide, dir: THREE.Vector3, ry: number) {
  const sign = side === "forward" ? 1 : -1;
  const want = Math.atan2(-sign * dir.x, -sign * dir.z);
  return Math.atan2(Math.sin(want - ry), Math.cos(want - ry));
}

/** The ways one may fall */
type FallSide = "back" | "forward";
/** Who a fall must keep clear of: everyone, corpses alone (the living make way), or no one but walls */
type Others = "all" | "dead" | "none";
const fallSides: FallSide[] = ["back", "forward"];

const upAxis = new THREE.Vector3(0, 1, 0);
const tmpFallAt = new THREE.Vector3();
const tmpFallFrom = new THREE.Vector3();
const tmpFallTravel = new THREE.Vector2();
const tmpRiseFrom = new THREE.Vector3();
const tmpRiseTo = new THREE.Vector3();
const tmpRootTo = new THREE.Vector3();
