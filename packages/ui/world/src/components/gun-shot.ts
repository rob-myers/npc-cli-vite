import type { UseStateRef } from "@npc-cli/util";
import * as THREE from "three/webgpu";
import { gunConfig, gunForce, gunLooks, wallHeight } from "../const.env";
import { alongAim } from "../service/aim-target";
import {
  type ArmEntry,
  type ArmShot,
  acrossStop,
  armBearingOf,
  type Flight,
  hitBones,
  muzzleAt,
  shotPast,
  tipOf,
  wieldConfig,
} from "../service/gun-arm";
import {
  type BeamTarget,
  type FreeShot,
  isFreeShot,
  type Leg,
  legMeets,
  type NpcTarget,
  partOnRay,
  passesThrough,
  raysMeet,
  reflect,
  type ShotAlong,
  type ShotDoors,
  type ShotRooms,
  type StruckKind,
  sameTarget,
  targetPoint,
} from "../service/gun-beam";
import { type SpreadRay, shotgunRays, toLevel } from "../service/gun-look";
import { type GunKind, muzzleOf } from "../service/gun-model";
import { helper } from "../service/helper";
import { slotOf } from "../service/room-slots";
import type { Npc } from "./npc";
import { fells } from "./npc-fall";
import { staggerFromShot } from "./npc-shove";
import { crossingOf, doorShut } from "./shot-doors";
import type { State as WorldState } from "./World";

/** Fires at no one, along their aim, raising it if need be: `false` if it cannot be raised. `end`: already found */
export function fireAlong(
  w: UseStateRef<WorldState>,
  npcKey: string,
  end?: Omit<AlongEnd, "rooms"> & { rooms?: Geomorph.GmRoomKey[] },
): boolean {
  if (w.guns.isDrawnIn(npcKey)) return false; // no shot leaves `phaser_aim_avoid`
  if (w.guns.isArmed(npcKey) === false) w.guns.arm(npcKey);
  const arm = w.guns.arms.get(npcKey);
  if (arm?.armed !== true) return false;
  /** A shotgun's is cast afresh, its spread with it (`castAlong`): else its rays keep its last shot's */
  const cast = arm.look?.kind === "shotgun" ? undefined : end;
  const shot: FreeShot = {
    npcKey: null,
    part: null,
    at: cast?.at.clone() ?? null,
    dist: cast?.dist ?? null,
    what: cast?.what ?? null,
    decorKey: cast?.decorKey ?? null,
    casting: false,
    reflect: cast?.reflect ?? null,
    doors: cast?.doors ?? null,
    rooms: cast?.rooms === undefined ? null : { grKeys: cast.rooms, from: cast.roomsFrom ?? [0] },
  };
  arm.target = shot;
  const npc = w.n[npcKey];
  if (cast !== undefined && npc !== undefined) void bounce(w, npc, arm, shot);
  arm.hitAt = null;
  arm.met = new Map();
  w.guns.sync();
  if (npc !== undefined) w.guns.kick(npc, arm);
  w.events.next({ key: "gun-fired", by: npcKey });
  return true;
}

/** Where a shot at no one ends: one cast along their aim, pitched as it is. Npcs are not looked for */
export async function castAlong(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, shot: FreeShot): Promise<void> {
  shot.casting = true;
  const [[end]] = await Promise.all([endsAlong(w, [npc.key]), fireSpread(w, npc, arm)]);
  shot.casting = false;
  if (arm.target !== shot) return; // fired again, or let go of
  if (end === null) return void (arm.target = null); // e.g. its muzzle off the map
  Object.assign(shot, {
    at: end.at,
    dist: end.dist,
    what: end.what,
    decorKey: end.decorKey,
    reflect: end.reflect,
    doors: end.doors,
    rooms: { grKeys: end.rooms, from: end.roomsFrom ?? [0] },
  });
  void bounce(w, npc, arm, shot);
  w.r3f?.invalidate();
}

/** Where a shot at no one along each one's aim would end now, and the rooms it passes through, in one worker request */
/** `null` where it cannot be cast */
export async function endsAlong(w: UseStateRef<WorldState>, npcKeys: string[]): Promise<(null | AlongEnd)[]> {
  const run = wieldConfig.alongMax;
  const aims = npcKeys.map((npcKey) => (w.n?.[npcKey] === undefined ? null : w.guns.aimOf(npcKey)));
  const segs = aims.map((aim) => {
    if (aim === null) return null;
    const { from, bearing, y } = aim;
    return { src: from, dst: { x: from.x - Math.sin(bearing) * run, y: from.y - Math.cos(bearing) * run }, y };
  });
  const results = await w.e.raycasts(segs, { offMap: true, key: "along" }).catch(() => segs.map(() => null));
  /** Where a shot at no one along `aim` stops, given its cast */
  const endOf = (npcKey: string, aim: import("../service/aim-target").Aim, result: JshCli.RaycastResult) => {
    const { from, y, pitch } = aim;
    const slope = Math.tan(pitch);
    /** Its height `d` metres along the ground */
    const heightAt = (d: number) => y + d * slope;
    const [dx, dz] = [-Math.sin(aim.bearing), -Math.cos(aim.bearing)];
    let dist = result.hit === null ? run : Math.hypot(result.hit.x - from.x, result.hit.y - from.y);
    let what: StruckKind = result.hit === null ? "nothing" : result.hitDoor !== null ? "door" : "wall";
    // tilted, the floor or the ceiling first
    const flat = pitch === 0 ? Infinity : (pitch < 0 ? -y : wallHeight - y) / slope;
    if (flat < dist) [dist, what] = [flat, pitch < 0 ? "floor" : "ceiling"];
    const solid = solidStop(result, y, pitch, dist);
    let decorKey = solid?.decorKey ?? null;
    if (solid !== null) [dist, what] = [solid.dist, decorKey === null ? "obstacle" : "decor"];
    const at = new THREE.Vector3(from.x + dx * dist, heightAt(dist), from.y + dz * dist);
    const stopped = shieldStop(w, npcKey, result.shields, from, y, at);
    if (stopped !== null) {
      at.copy(stopped.at);
      [what, decorKey] = ["shield", null];
    }
    const reflect = stopped?.reflect ?? null;
    const doors = { passed: result.doors, stop: what === "door" ? result.hitDoor : null };
    const dist2 = Math.hypot(at.x - from.x, at.z - from.y);
    const { rooms, roomsFrom } = result;
    return { at, what, decorKey, dist: dist2, rooms, roomsFrom, reflect, doors };
  };
  return results.map((result, i) => {
    const aim = aims[i];
    return result === null || aim === null ? null : endOf(npcKeys[i], aim, result);
  });
}

/** Where a shot at no one ends: its length along their live aim, so it follows a strafe as the dot does */
export function freeEndOf(
  w: UseStateRef<WorldState>,
  npc: Npc,
  arm: ArmEntry,
  shot: FreeShot,
  out: THREE.Vector3,
): null | THREE.Vector3 {
  if (shot.at === null || shot.dist === null) return null;
  const aim = w.guns.aimOf(npc.key);
  if (aim === null) return arm.hitAt ?? shot.at; // lowered
  /** Held, a continuous beam follows the dot's length, cast afresh as the aim or a door moves: else its own cast's */
  const held = gunConfig[arm.look.kind].fire === "continuous";
  const dist = held ? (w.npcFocus?.guns.get(npc.key)?.end?.dist ?? shot.dist) : shot.dist;
  return alongAim(aim, dist, out);
}

/** Their beam is locking on to `to`: decides the shot, and where one passing them ends */
export function shoot(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, to: NpcTarget): void {
  const dst = w.n[to.npcKey];
  arm.met = new Map();
  /** Aimed at a point, the line from the muzzle through it meets no part of them: it passes there */
  const clear = dst !== undefined && to.local != null && meetPart(npc, arm, dst, to) === false;
  const outcome = dst === undefined ? (w.debug?.forceShot ?? "hit") : outcomeFor(w, npc, dst, "own", to.part);
  const shot: ArmShot = { to, outcome, through: null, past: null, beyond: null, spreading: true };
  arm.shot = shot;
  if (arm.flight?.to === to) arm.flight.met = arm.met;
  void fireSpread(w, npc, arm).then(() => {
    shot.spreading = false;
    w.r3f?.invalidate();
  });
  w.guns.kick(npc, arm);
  w.events.next({ key: "gun-fired", by: npc.key });
  if (dst === undefined) return;
  /** Whom it meets is tested as it arrives, on through them to the wall beyond: else worked out now */
  const tested = gunConfig[arm.look.kind].avoidable;
  // a ghost's passes through them, as one aimed beside them passes
  const passes = passesThrough(shot.outcome) ? shot.outcome : null;
  if (!tested && clear === false && passes !== null) w.npcGhost?.ghost(dst, passes);
  /** On past them to the wall beyond: tested, or passing them */
  const passing = tested || clear || passes !== null;
  const through = targetPoint(dst, to, new THREE.Vector3());
  if (passing) shot.through = through;
  /** Its line from the muzzle: the rooms along it, its doors, and what stops it beyond them */
  const along = (cast: null | ShotAlong) => {
    [shot.doors, shot.rooms] = [cast?.doors ?? null, cast?.rooms ?? null];
    roomsAlong(arm, to, shot.rooms, through);
    if (passing) {
      [shot.past, shot.pastHit] = [cast?.past ?? null, cast?.hit ?? false];
      if (tested)
        shot.beyond = []; // see `strikeTested`
      else passOn(w, npc, arm, shot);
    }
    w.r3f?.invalidate();
  };
  // the red dot's cast, else one from the muzzle through them
  if (to.along !== undefined) return void along(to.along);
  const muzzle = muzzleAt(npc, arm);
  const run = Math.hypot(through.x - muzzle.x, through.z - muzzle.y) || 1;
  const dir = { x: (through.x - muzzle.x) / run, y: (through.z - muzzle.y) / run };
  void castThrough(w, muzzle, dir, run + wieldConfig.passMax).then(along);
}

/** The line from their muzzle through `to`'s point meets a part of `dst`'s, which `to` then takes: `false` for none */
function meetPart(npc: Npc, arm: ArmEntry, dst: Npc, to: NpcTarget): boolean {
  const tip = tipOf(npc, arm, tmpTip);
  if (tip === null) return true; // no muzzle to tell from
  tmpShotRay.set(tip, tmpShotDir.subVectors(targetPoint(dst, to, tmpPart), tip).normalize());
  const met = partOnRay(dst, tmpShotRay, hitBones);
  if (met === null) return false;
  // the part it meets first, e.g. a forearm in the way
  Object.assign(to, { part: met.part, local: met.local.clone() });
  return true;
}

/** Their shot's outcome on `on`, met by `ray`: `decide`'s, else the debug badge's. Decided once per npc a shot (`arm.met`) */
function outcomeFor(
  w: UseStateRef<WorldState>,
  npc: Npc,
  on: Npc,
  ray: ShotRay,
  part: null | string,
  met = w.guns.arms.get(npc.key)?.met,
): JshCli.ShotOutcome {
  if (on.ghost === true) return "ghost"; // passes through, whatever decides
  const arm = w.guns.arms.get(npc.key);
  const known = met?.get(on.key)?.outcome;
  if (known !== undefined) return known;
  /** Shown and not on auto, the debug badge overrides `decide` */
  const forced = w.debug?.hudDebugShown.includes("phaser") === true && w.debug.shotAuto !== true;
  let decided = forced ? w.debug.forceShot : undefined;
  try {
    decided ??= w.guns.decide?.({ by: npc.key, npcKey: on.key, ray, part, kind: arm?.look?.kind ?? "phaser" });
  } catch (e) {
    console.warn("w.guns.decide threw", e);
  }
  const outcome = decided ?? w.debug?.forceShot ?? "hit";
  met?.set(on.key, { outcome, landed: false });
  return outcome;
}

/** Whom a shot passing its target meets beyond, short of the wall, ghosts passed through: `shot.beyond` */
function passOn(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, shot: ArmShot): void {
  const { through, past } = shot;
  const dst = w.n[shot.to.npcKey];
  shot.beyond = [];
  if (through === null || dst === undefined) return;
  const tip = tipOf(npc, arm, tmpTip) ?? tmpTip.copy(npc.position);
  const ray = tmpShotRay.set(tip, tmpShotDir.subVectors(through, tip).normalize());
  /** Metres on the ground to the wall beyond */
  const reach = past === null ? wieldConfig.passMax : Math.hypot(past.x - tip.x, past.y - tip.z);
  // those within reach of whom it passes that its line meets short of the wall, in turn
  const met = w.npc.near
    .inReach(dst.key)
    .flatMap((on) => {
      const hit = on.key === npc.key ? null : partOnRay(on, ray, hitBones); // shared, so copied
      if (hit === null || Math.hypot(hit.point.x - tip.x, hit.point.z - tip.z) > reach) return [];
      return [{ on, part: hit.part, local: hit.local.clone(), x: hit.point.x, y: hit.point.z, dist: hit.dist }];
    })
    .sort((a, b) => a.dist - b.dist);
  for (const { on, part, local, x, y } of met) {
    // a ghost already passes it on too
    const outcome = w.npcGhost?.ghosts.get(on.key)?.look ?? outcomeFor(w, npc, on, "beyond", part, arm.flight?.met);
    shot.beyond.push({ npcKey: on.key, part, local, outcome });
    if (passesThrough(outcome) === false) {
      [shot.past, shot.pastHit] = [{ x, y }, false]; // it ends on them, who are landed instead
      break;
    }
    w.npcGhost?.ghost(on, outcome); // one, or kept one, as it passes through
  }
  w.r3f?.invalidate();
}

/** A shotgun's spread, cast as it fires from its muzzle along their aim, into `arm.spread`: else nothing */
async function fireSpread(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry): Promise<void> {
  if (arm.look.kind !== "shotgun") return;
  const muzzle = muzzleAt(npc, arm);
  arm.spread = null;
  const room = w.findRoomContaining(muzzle, true)?.grKey;
  arm.spread = await castSpread(w, npc, muzzle, armBearingOf(npc, arm), room);
}

/**
 * How far a shotgun's rays go from `from` along `bearing`, on the ground, as `shotgunRays.angles`: to a wall,
 * else a shield. Off a reflecting one each bar the middle bounces on: its leg. `grKey` is `from`'s room, if known
 */
async function castSpread(
  w: UseStateRef<WorldState>,
  npc: Npc,
  from: Geom.VectJson,
  bearing: number,
  grKey?: Geomorph.GmRoomKey,
): Promise<(SpreadRay & { leg: null | Leg })[]> {
  const run = wieldConfig.alongMax;
  const { angles } = shotgunRays;
  const aim = w.guns.aimOf(npc.key);
  const y = aim?.y ?? wieldConfig.castY;
  const pitch = aim?.pitch ?? 0;
  const ways = angles.map((angle) => ({ x: -Math.sin(bearing + angle), y: -Math.cos(bearing + angle) }));
  const segs = ways.map((way) => ({
    src: from,
    dst: { x: from.x + way.x * run, y: from.y + way.y * run },
    offMap: true,
    grKey,
  }));
  const results = await w.guns.queueCasts(segs);
  // each to its wall, else an obstacle or decor, else a shield first
  const ends = segs.map(({ dst }, i) => {
    const result = results[i];
    let hit = result?.hit ?? dst;
    const solid = result == null ? null : solidStop(result, y, pitch, Math.hypot(hit.x - from.x, hit.y - from.y));
    if (solid !== null) hit = { x: from.x + ways[i].x * solid.dist, y: from.y + ways[i].y * solid.dist };
    const stopped = shieldStop(w, npc.key, results[i]?.shields ?? [], from, y, tmpFree.set(hit.x, y, hit.y));
    return { at: stopped === null ? hit : { x: stopped.at.x, y: stopped.at.z }, face: stopped?.reflect ?? null };
  });
  // off a reflecting one each bar its middle bounces on: the shot's own line's is its own (`bounce`)
  const legs = await castLegs(
    w,
    npc,
    ends.map(({ at, face }, i) => (face === null || angles[i] === 0 ? null : { at, way: ways[i], face })),
    y,
  );
  return ends.map(({ at }, i) => ({
    dist: Math.hypot(at.x - from.x, at.y - from.y),
    leg: legs[i],
    legEnd: legs[i]?.end ?? null,
  }));
}

/** A shot at no one stopped by a reflecting shield bounces off it once: its `leg`, by a raycast, and whom it meets there */
async function bounce(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, shot: FreeShot): Promise<void> {
  const face = shot.reflect;
  if (face == null || shot.at === null) return;
  const at = shot.at;
  const from = tipOf(npc, arm, tmpTip) ?? npc.position;
  const way = { x: at.x - from.x, y: at.z - from.z };
  const [leg] = await castLegs(w, npc, [{ at: { x: at.x, y: at.z }, way, face }], at.y);
  if (leg == null || (arm.target !== shot && arm.struck !== shot)) return; // fired again, or let go of
  // whoever it meets first, its shooter too
  shot.legHit = legMeets([npc, ...w.npc.near.inReach(npc.key)], leg, at.y, hitBones);
  shot.leg = shot.legHit?.at ?? leg.end;
  if (arm.struck === shot) strikeLeg(w, npc, shot); // struck already
  w.r3f?.invalidate();
}

/** Each start's bounce off its shield, `y` metres up, cast as one: `null` for none */
async function castLegs(
  w: UseStateRef<WorldState>,
  npc: Npc,
  starts: (null | { at: Geom.VectJson; way: Geom.VectJson; face: { a: Geom.VectJson; b: Geom.VectJson } })[],
  y: number,
): Promise<(null | Leg)[]> {
  const run = wieldConfig.alongMax;
  const segs = starts.map((start) => {
    if (start === null) return null;
    const way = reflect(start.way, start.face);
    // from just off the shield, so it leaves it
    const src = { x: start.at.x + way.x * 0.02, y: start.at.y + way.y * 0.02 };
    return { src, way, dst: { x: src.x + way.x * run, y: src.y + way.y * run } };
  });
  if (segs.every((seg) => seg === null)) return segs.map(() => null);
  const casts = await w.e.raycasts(segs, { offMap: true, key: `${npc.key}/bounce` }).catch(() => segs.map(() => null));
  return segs.map((seg, i) => {
    if (seg === null) return null;
    const hit = casts[i]?.hit ?? seg.dst;
    return { src: seg.src, way: seg.way, end: new THREE.Vector3(hit.x, y, hit.y) };
  });
}

/** Where a shield of those `shields` stops their shot from `from`, `y` metres up, to `to`, and whether it reflects: else `null` */
function shieldStop(
  w: UseStateRef<WorldState>,
  npcKey: string,
  shields: readonly string[],
  from: Geom.VectJson,
  y: number,
  to: THREE.Vector3,
): null | { at: THREE.Vector3; reflect: null | { a: Geom.VectJson; b: Geom.VectJson } } {
  const start = tmpBody.set(from.x, y, from.y);
  const at = w.shields?.stop(shields, start, start, to, w.shields.gunOf(npcKey)?.meta?.freqs) ?? null;
  if (at === null) return null;
  const face = w.shields.stoppedBy;
  return { at, reflect: face?.reflect === true ? { a: face.a, b: face.b } : null };
}

/** Their shot leaves for `to`, from their muzzle as it is now. The last, still in flight, flies on */
export function launch(npc: Npc, arm: ArmEntry, to: BeamTarget): void {
  const kind = arm.look?.kind ?? "phaser";
  const last = arm.flight;
  const held = gunConfig[kind].fire === "continuous";
  /** Held, a continuous beam's next shot is as far out as its last */
  const dist = held ? (last?.dist ?? 0) : 0;
  if (held) landAll(arm);
  else if (last != null && isSpent(last) === false) {
    last.spread = arm.spreadHit;
    (arm.earlier ??= []).push(last);
  }
  const { speed, trail } = gunLooks[kind];
  arm.flight = { to, from: leavesFrom(npc, arm), end: null, dist, speed, landings: [], far: 0, trail, met: arm.met };
}

/** Their shot has waited unseen, so it leaves only now, else its front is far past its end. A continuous beam is held */
export function leaveNow(npc: Npc, arm: ArmEntry): void {
  const f = arm.flight;
  if (f?.waits !== true) return;
  f.waits = false;
  if (gunConfig[arm.look.kind].fire === "continuous") return;
  [f.from, f.dist] = [leavesFrom(npc, arm), 0];
}

/** Their muzzle as it is now, where a shot leaves */
function leavesFrom(npc: Npc, arm: ArmEntry): THREE.Vector3 {
  const hand = arm.hand?.bone;
  hand?.updateWorldMatrix(true, false);
  const muzzle = new THREE.Vector3().fromArray(muzzleOf(arm.look?.kind ?? "phaser"));
  return hand?.localToWorld(muzzle) ?? npc.position.clone();
}

/** Their shots' fronts `delta` game seconds on, landing what they have passed. Earlier ones go once spent */
export function fly(arm: ArmEntry, delta: number): void {
  const { earlier } = arm;
  if (earlier !== undefined) {
    for (let i = 0; i < earlier.length; ) {
      const f = earlier[i];
      flyOn(f, delta);
      if (earlier[i] === f && isSpent(f)) earlier.splice(i, 1);
      else i++;
    }
  }
  if (arm.flight != null) flyOn(arm.flight, delta);
}

function flyOn(f: Flight, delta: number) {
  f.dist += f.speed * delta;
  while (f.landings.length > 0 && f.landings[0].dist <= f.dist) f.landings.shift()?.land();
}

/** It has landed all it will, and its tail has reached its end */
function isSpent(f: Flight) {
  if (f.landings.length > 0 || f.hold === true) return false;
  return f.dist - f.trail >= Math.max(f.far, f.end === null ? 0 : f.from.distanceTo(f.end));
}

/** Metres a shot's front goes from where it left to `at`, via `via` if it bounced there */
function flownTo(f: null | Flight, at: THREE.Vector3, via?: THREE.Vector3): number {
  if (f == null) return 0;
  return via === undefined ? f.from.distanceTo(at) : f.from.distanceTo(via) + via.distanceTo(at);
}

/** `land` runs as the shot's front passes `dist` metres, else now */
function landAt(f: null | Flight, dist: number, land: () => void): void {
  if (f == null || f.dist >= dist) return void land();
  f.far = Math.max(f.far, dist);
  f.landings.push({ dist, land });
  f.landings.sort((a, b) => a.dist - b.dist); // nearest first
}

/** Their latest shot lands all it has yet to, at once, and is gone */
export function landAll(arm: ArmEntry): void {
  const f = arm.flight;
  arm.flight = null;
  for (const { land } of f?.landings ?? []) land();
}

/** They let go of their target once the shot's front has passed all it lands, unless it was fired over */
function letGoAfter(w: UseStateRef<WorldState>, arm: ArmEntry, f: null | Flight): void {
  if (arm.flight !== f || (f != null && sameTarget(arm.target, f.to) === false)) return;
  const { target } = arm;
  const last = Math.max(0, ...(f?.landings.map((l) => l.dist) ?? []));
  landAt(f, last, () => {
    if (arm.target !== target || f?.hold === true) return; // fired again, or cast on meanwhile
    arm.target = arm.firedSecs = null;
    w.hud?.update();
  });
}

/** Their shot at `to` fades with the `rooms` along it, cast towards `toward` — see `Flight.rooms` */
function roomsAlong(arm: ArmEntry, to: BeamTarget, rooms: null | ShotRooms, toward: THREE.Vector3): void {
  const f = arm.flight;
  if (f != null && f.to === to && rooms !== null) f.rooms = spansOf(f.from, toward, rooms);
}

/**
 * Fired over before it struck, e.g. as its target turns ghost, their last shot strikes now and flies on.
 * `true` whilst its casts are out: the next shot waits for them
 */
export function strikeFiredOver(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry): boolean {
  const { flight: f, shot, target } = arm;
  const { to } = arm.beam;
  if (f == null || f.to !== to || arm.struck === to || target === null || sameTarget(target, to)) return false;
  if (gunConfig[arm.look.kind].fire === "continuous") return false;
  if (shot?.to === to && isCasting(shot) && f.dist < wieldConfig.alongMax) return true; // no longer, if a cast is lost
  leaveNow(npc, arm);
  strike(w, npc, arm);
  f.spread = arm.spreadHit;
  (arm.earlier ??= []).push(f);
  arm.flight = arm.hitAt = arm.spreadHit = null;
  return false;
}

/** Their beam has reached its end: its effect on whom it was at, unless a shield stops it */
export function strike(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry): void {
  const to = (arm.struck = arm.beam.to);
  const f = arm.flight;
  if (isFreeShot(to)) {
    if (to.at !== null && to.what !== null) {
      const at = freeEndOf(w, npc, arm, to, tmpFree) ?? to.at;
      const { x, y, z } = at;
      w.events.next({
        key: "gun-struck",
        by: npc.key,
        at: { x, y, z },
        what: to.what,
        decorKey: to.decorKey ?? null,
      });
      arm.hitAt = (arm.hitAt ?? new THREE.Vector3()).copy(at); // fades where it ended
      roomsAlong(arm, to, to.rooms ?? null, at);
      const tip = tipOf(npc, arm, tmpTip);
      /** Nothing stops it: it runs out, with no impact */
      const bare = to.what === "nothing";
      if (gunConfig[arm.look.kind].avoidable) strikeTested(w, npc, arm, f, at.clone(), null, to.doors, 0, bare);
      else {
        if (f != null) f.end ??= at.clone();
        const [hit, src] = [at.clone(), (tip ?? npc.position).clone()];
        const door = to.what === "door" ? (to.doors?.stop ?? undefined) : undefined;
        if (!bare) landAt(f, flownTo(f, hit), () => w.guns.impact(npc, hit, src, null, { door, flight: f }));
        // its own line met no one: a shotgun's other rays may, else what it reflects on to
        if (tip !== null) spreadOn(w, npc, arm, tip, at);
      }
      strikeLeg(w, npc, to);
    }
    return void letGoAfter(w, arm, f);
  }
  const dst = to === null ? undefined : w.n[to.npcKey];
  if (to === null || dst === undefined) return;
  const part = targetPoint(dst, to, tmpPart);
  roomsAlong(arm, to, arm.shot?.to === to ? (arm.shot.rooms ?? null) : null, part);
  const from = tmpBody.set(npc.position.x, part.y, npc.position.z);
  const end = shotPast(arm, f?.from ?? from, tmpPast) ?? part; // from the muzzle, else it veers off them
  if (w.shields?.stop(arm.sight.shields, from, from, end, w.shields.gunOf(npc.key)?.meta?.freqs) != null) return;
  const tip = tipOf(npc, arm, tmpTip);
  // as drawn: it lands on the wall or door in the way
  const across = tip === null ? null : acrossStop(arm, tip, end, tmpAcross);
  const shot = arm.shot?.to === to ? arm.shot : null;
  /** On past them to what stops it, if anything does: the floor or ceiling, or what its cast met */
  const level = end.y > 1e-3 && end.y < wallHeight - 1e-3;
  const pastHit = end !== part && (shot?.pastHit === true || level === false);
  if (gunConfig[arm.look.kind].avoidable) {
    const bare = across === null && end !== part && pastHit === false;
    strikeTested(w, npc, arm, f, (across ?? end).clone(), dst, shot?.doors, 0, bare);
    return void letGoAfter(w, arm, f);
  }
  if (f != null) f.end ??= (across ?? end).clone();
  if (tip !== null && across !== null) {
    const [hit, src] = [across.clone(), tip.clone()];
    return void landAt(f, flownTo(f, hit), () => w.guns.impact(npc, hit, src, null, { flight: f }));
  }
  const outcome = shot?.outcome ?? "hit";
  /** A ghost passes it on. Anyone else is where the burst ends, rather than following them as they writhe */
  const landOn = (on: Npc, target: NpcTarget, outcome: JshCli.ShotOutcome, at: THREE.Vector3) => {
    const [hit, src] = [at.clone(), (tip ?? from).clone()];
    landAt(f, flownTo(f, hit), () => landRay(w, npc, f, on, target.part, outcome, targetPoint(on, target, hit), src));
    if (passesThrough(outcome) === false) arm.hitAt = (arm.hitAt ?? new THREE.Vector3()).copy(at);
  };
  // one passing them, unless a ghost, has no outcome
  if (passesThrough(outcome) || end === part) landOn(dst, to, outcome, part);
  if (tip !== null) spreadOn(w, npc, arm, tip, end); // whether its own line meets or passes them
  // on through whoever it meets beyond, to the one it lands on
  for (const next of shot?.beyond ?? []) {
    const on = w.n[next.npcKey];
    if (on !== undefined) landOn(on, next, next.outcome, targetPoint(on, next, tmpPart));
  }
  if (pastHit) {
    const [hit, src] = [end.clone(), (tip ?? from).clone()];
    const door = level ? (shot?.doors?.stop ?? undefined) : undefined;
    landAt(f, flownTo(f, hit), () => w.guns.impact(npc, hit, src, null, { door, flight: f }));
  }
  letGoAfter(w, arm, f);
}

/**
 * An avoidable shot's strike, on to `far`: whoever could be in its way as the front passes them, `own` its target, is
 * tested then (`meetTested`), else it lands at `far`, unless `bare`. Its `doors` are tested as it gets to each. Past `beyond`, extended
 */
function strikeTested(
  w: UseStateRef<WorldState>,
  npc: Npc,
  arm: ArmEntry,
  f: null | Flight,
  far: THREE.Vector3,
  own: null | Npc,
  doors: undefined | null | ShotDoors,
  beyond = 0,
  bare = false,
): void {
  if (f == null) return;
  f.end = far;
  const ray = new THREE.Ray(f.from.clone(), new THREE.Vector3().subVectors(far, f.from).normalize());
  const length = f.from.distanceTo(far);
  const { x: dx, z: dz } = ray.direction;
  const flat = Math.hypot(dx, dz) || 1;
  const { avoidSpeed, avoidReach } = wieldConfig;
  // whoever could be in its way as the front passes them is tested then, the target too
  for (const on of w.npc.near.inReach(npc.key)) {
    if (on.key === npc.key) continue;
    const [rx, rz] = [on.position.x - f.from.x, on.position.z - f.from.z];
    /** Metres along the ray to them, and on the ground to either side */
    const along = (rx * dx + rz * dz) / (flat * flat);
    const aside = Math.abs(rx * dz - rz * dx) / flat;
    if (along < Math.max(-avoidReach, beyond) || along > length + avoidReach) continue;
    if (aside > avoidReach + (avoidSpeed * Math.max(0, along - f.dist)) / f.speed) continue;
    landAt(f, Math.max(0, along - avoidReach), () => meetTested(w, npc, arm, f, on, ray, on === own));
  }
  // a door it passed through, shut by the time the front gets there, stops it there
  for (const gdKey of doors?.passed ?? []) {
    const cross = crossingOf(w, gdKey, ray);
    if (cross === null || cross.dist <= beyond || cross.dist >= length) continue;
    landAt(f, cross.dist, () => {
      if (doorShut(w, gdKey, cross.at) === false) return;
      w.guns.impact(npc, cross.at, f.from, null, { door: gdKey, flight: f });
      stopShot(w, arm, f, cross.at, cross.dist);
    });
  }
  // the door it stops at, open by then, lets it on
  const stop = doors?.stop ?? null;
  landAt(f, length, () => {
    if (f.end !== far) return; // stopped short
    if (stop !== null && doorShut(w, stop, far) === false) return void extendShot(w, npc, arm, f, far);
    if (!bare) w.guns.impact(npc, far, f.from, null, { door: stop ?? undefined, flight: f });
  });
}

/** Whether `on` is on an avoidable shot's `ray` as its front reaches them: hit, it stops there, unless it passes them */
function meetTested(
  w: UseStateRef<WorldState>,
  npc: Npc,
  arm: ArmEntry,
  f: Flight,
  on: Npc,
  ray: THREE.Ray,
  own: boolean,
): void {
  if (f.end === null) return;
  const hit = partOnRay(on, ray, hitBones);
  if (hit === null || hit.dist > ray.origin.distanceTo(f.end)) return; // dodged, or past where it stops
  const [at, part, dist] = [hit.point.clone(), hit.part, hit.dist]; // shared, so copied
  const outcome = outcomeFor(w, npc, on, own ? "own" : "beyond", part, f.met);
  const passes = passesThrough(outcome) ? outcome : null;
  if (passes !== null) w.npcGhost?.ghost(on, passes);
  landRay(w, npc, f, on, part, outcome, at, ray.origin);
  if (passes !== null) return;
  stopShot(w, arm, f, at, dist); // drawn to them, nothing beyond lands
}

/** Their avoidable shot's line, stopped `at` a door now open, cast on from there, holding their target till it is */
function extendShot(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, f: Flight, at: THREE.Vector3): void {
  f.hold = true;
  const way3 = new THREE.Vector3().subVectors(at, f.from).normalize();
  const flat = Math.hypot(way3.x, way3.z) || 1;
  const way = { x: way3.x / flat, y: way3.z / flat };
  const src = { x: at.x + way.x * 0.05, y: at.z + way.y * 0.05 }; // just through the doorway
  void castThrough(w, src, way, wieldConfig.passMax).then((cast) => {
    if (arm.flight !== f && arm.earlier?.includes(f) !== true) return;
    f.hold = false;
    if (cast !== null) {
      const ground = Math.hypot(cast.past.x - f.from.x, cast.past.y - f.from.z);
      const far = f.from.clone().addScaledVector(way3, ground / flat);
      strikeTested(w, npc, arm, f, far, null, cast.doors, f.from.distanceTo(at), !cast.hit);
      f.rooms = [...(f.rooms ?? []), ...spansOf(at, far, cast.rooms, f.from.distanceTo(at))];
    }
    letGoAfter(w, arm, f);
  });
}

/** Their avoidable shot stops `at`, `dist` metres on: drawn to there, nothing beyond lands */
function stopShot(w: UseStateRef<WorldState>, arm: ArmEntry, f: Flight, at: THREE.Vector3, dist: number): void {
  f.end = at;
  f.landings = f.landings.filter((l) => l.dist <= dist);
  letGoAfter(w, arm, f);
}

/** A struck shot's bounce lands: on whom it met, unless another ray took its hit, a ring there */
function strikeLeg(w: UseStateRef<WorldState>, npc: Npc, shot: FreeShot): void {
  const { leg } = shot;
  if (leg == null || shot.at === null) return;
  const met = shot.legHit ?? null;
  const arm = w.guns.arms.get(npc.key);
  if (arm === undefined) return;
  const f = arm.flight;
  const [at, src] = [leg.clone(), shot.at.clone()];
  const dist = flownTo(f, at, src);
  if (met === null) return void landAt(f, dist, () => w.guns.impact(npc, at, src, null, { flight: f }));
  const outcome = outcomeFor(w, npc, met.on, "bounce", met.part, f?.met);
  landAt(f, dist, () => landRay(w, npc, f, met.on, met.part, outcome, at, src));
}

/**
 * A shotgun's rays from `tip` along the shot's way to `end`, bar its own line: each ends on the nearest npc it meets.
 * Sets `arm.spreadHit`
 */
function spreadOn(w: UseStateRef<WorldState>, npc: Npc, arm: ArmEntry, tip: THREE.Vector3, end: THREE.Vector3): void {
  if (arm.look?.kind !== "shotgun") return;
  const f = arm.flight;
  const way = tmpRayEnd.subVectors(end, tip);
  const slope = way.length() / (Math.hypot(way.x, way.z) || 1);
  /** Metres on the ground to the floor or ceiling */
  const level = toLevel(tip, way.normalize()) / slope;
  // its rays go to their own walls or shields, else the floor or ceiling first
  const wall = (i: number) => Math.min(arm.spread?.[i]?.dist ?? Number.POSITIVE_INFINITY, level);
  const others = w.npc.near.inReach(npc.key).filter((o) => o.key !== npc.key);
  const met = raysMeet("shotgun", tip, end, others, hitBones, wall).map((m) => m && { ...m, from: tip });
  // a ray meeting no one bounces on off a reflecting shield: whom its leg meets
  const legs = (arm.spread ?? []).map((ray) => (ray.dist > level ? null : ray.leg));
  const all = [npc, ...others]; // a bounce may meet its shooter too
  const legMet = legs.map((leg, i) => {
    if (leg === null || met[i] !== null) return null;
    const m = legMeets(all, leg, tip.y, hitBones);
    return m && { ...m, from: new THREE.Vector3(leg.src.x, tip.y, leg.src.y) };
  });
  // nearest first, so each npc takes the shot from the nearest ray, then bounce, meeting them
  const byDist = (ms: typeof met) => ms.filter((m) => m !== null).sort((a, b) => a.dist - b.dist);
  const solid = (m: null | { on: Npc }) =>
    m !== null && passesThrough((f?.met ?? arm.met)?.get(m.on.key)?.outcome ?? "hit") === false;
  for (const [ms, ray] of [
    [met, "side"],
    [legMet, "bounce"],
  ] as const)
    for (const m of byDist(ms)) {
      const outcome = outcomeFor(w, npc, m.on, ray, m.part, f?.met);
      const [at, src] = [m.at.clone(), m.from.clone()];
      const dist = flownTo(f, at, ray === "bounce" ? src : undefined);
      landAt(f, dist, () => landRay(w, npc, f, m.on, m.part, outcome, at, src));
    }
  // a side ray meeting no one, nor bouncing, has an impact where it ends on its wall
  for (const [i, angle] of shotgunRays.angles.entries()) {
    const dist = wall(i);
    if (angle === 0 || solid(met[i]) || legs[i] != null || Number.isFinite(dist) === false) continue;
    const at = way
      .clone()
      .applyAxisAngle(upAxis, angle)
      .multiplyScalar(dist * slope)
      .add(tip);
    const src = tip.clone();
    landAt(f, flownTo(f, at), () => w.guns.impact(npc, at, src, null, { flight: f }));
  }
  // each ending on whom it meets, bar a ghost: a bounce drawn only after it met no one
  arm.spreadHit = met.map((m, i) => {
    const leg = legs[i] ?? null;
    const legMeet = legMet[i] ?? null;
    return {
      dist: solid(m) ? (m?.dist ?? 0) : wall(i),
      legEnd: leg === null || solid(m) ? null : solid(legMeet) ? (legMeet?.at ?? leg.end) : leg.end,
    };
  });
}

/** A ray of their shot landing `at` on `on`'s `part`, from `from`: a ring, sparks off armour. The first on them takes its hit */
function landRay(
  w: UseStateRef<WorldState>,
  npc: Npc,
  f: null | Flight,
  on: Npc,
  part: null | string,
  outcome: JshCli.ShotOutcome,
  at: THREE.Vector3,
  from: THREE.Vector3,
): void {
  const met = f?.met ?? w.guns.arms.get(npc.key)?.met;
  const hits = met?.get(on.key)?.landed !== true; // once a shot each
  met?.set(on.key, { outcome, landed: true });
  if (hits) {
    if (passesThrough(outcome)) w.npcGhost?.struck(on);
    land(w, npc, on, part, outcome, at, from);
  }
  if (passesThrough(outcome)) return;
  w.guns.impact(npc, at, from, on, { part, flight: f });
  if (outcome === "armour") w.npcArmour?.flash(on, part, at, from);
}

/** A shot by `npc` from `from` reached `dst`'s `part` at `at`: its effect, its event, and a word to the player if it did not hit */
function land(
  w: UseStateRef<WorldState>,
  npc: Npc,
  dst: Npc,
  part: null | string,
  outcome: JshCli.ShotOutcome,
  at: THREE.Vector3,
  from: THREE.Vector3,
): void {
  const hits = outcome === "hit" || outcome === "wounded" || outcome === "pacified" || fells(outcome);
  const push = gunForce[w.guns.lookOf(npc.key).kind].stagger;
  if (hits) void w.e.takeHit(dst.key, part, { at, from, outcome, push, by: npc.key });
  // armour blunts it: half the stagger
  else if (outcome === "armour") void staggerFromShot(w, dst, at.clone().sub(from), push / 2, npc.key);
  w.events.next({ key: "npc-shot", by: npc.key, npcKey: dst.key, part, outcome });
  if (hits === false && npc.key === w.player.key) w.hud?.say(outcome);
}

/** Its spread, or whom it meets beyond, is still being found */
const isCasting = (shot: ArmShot) => shot.spreading || (shot.through !== null && shot.beyond === null);

/** A shot waits for a shotgun's spread. Passing them, it waits until it knows whom it meets beyond, and every ghost among them is one */
export function shotWaits(w: UseStateRef<WorldState>, shot: ArmShot) {
  if (isCasting(shot)) return true;
  const ghosts = w.npcGhost;
  return ghosts?.isGhosting(shot.to.npcKey) === true || shot.beyond?.some((b) => ghosts?.isGhosting(b.npcKey)) === true;
}

/**
 * Where a cast's first obstacle or decor stops a shot `y` metres up, pitched `pitch`, short of `dist` metres on the ground.
 * In at its side, else down through its top or up through its underside. Else `null`
 */
function solidStop(result: JshCli.RaycastResult, y: number, pitch: number, dist: number) {
  const slope = Math.tan(pitch);
  const heightAt = (d: number) => y + d * slope;
  const solids = [...result.obstacles, ...(result.decor ?? [])].sort((a, b) => a.dist - b.dist);
  for (const { dist: d0, leave, top, bottom, ...solid } of solids) {
    if (d0 >= dist) break;
    const [h0, h1] = [heightAt(d0), heightAt(Math.min(leave, dist))];
    if (Math.max(h0, h1) < bottom || Math.min(h0, h1) > top) continue;
    const d = h0 >= bottom && h0 <= top ? d0 : ((h0 > top ? top : bottom) - y) / slope;
    return { dist: d, decorKey: "decorKey" in solid ? solid.decorKey : null };
  }
  return null;
}

/** Where a ray from `from` along `dir` meets a wall within `run` metres, its doors and rooms. `null` if it cannot be cast */
function castThrough(
  w: UseStateRef<WorldState>,
  from: Geom.VectJson,
  dir: Geom.VectJson,
  run: number,
): Promise<null | ShotAlong> {
  const to = { x: from.x + dir.x * run, y: from.y + dir.y * run };
  return w.e.raycast(from, to, { offMap: true, key: "through" }).then(
    (result) => ({
      past: result.hit ?? to,
      hit: result.hit !== null,
      doors: { passed: result.doors, stop: result.hitDoor },
      rooms: { grKeys: result.rooms, from: result.roomsFrom },
    }),
    () => null,
  );
}

/** `rooms` cast from `origin` towards `toward`: each one's slot, and metres along that line, from `offset`, to where it begins */
function spansOf(origin: THREE.Vector3, toward: THREE.Vector3, rooms: ShotRooms, offset = 0) {
  const [dx, dy, dz] = [toward.x - origin.x, toward.y - origin.y, toward.z - origin.z];
  /** Metres along it per metre on the ground */
  const slope = Math.hypot(dx, dy, dz) / (Math.hypot(dx, dz) || 1);
  return rooms.grKeys.map((grKey, i) => {
    const { gmId, roomId } = helper.getGmRoomId(grKey);
    return { slot: slotOf(gmId, roomId), from: offset + (rooms.from[i] ?? 0) * slope };
  });
}

/** Which of a shot's rays met them: its own line, beyond whom it passed, a shotgun's other rays, or a bounce */
export type ShotRay = "own" | "beyond" | "side" | "bounce";

/** Decides `npcKey`'s outcome as `by`'s shot meets them. `undefined` leaves it to the debug badge */
export type ShotDecide = (meet: {
  by: string;
  npcKey: string;
  ray: ShotRay;
  /** The body part it meets, e.g. `head`: `null` if not known, e.g. aimed at their middle */
  part: null | string;
  kind: GunKind;
}) => undefined | JshCli.ShotOutcome;

/** Where a shot at no one would end, and the rooms its cast passed through */
export type AlongEnd = {
  at: THREE.Vector3;
  what: StruckKind;
  decorKey: null | string;
  dist: number;
  rooms: Geomorph.GmRoomKey[];
  /** The reflecting shield it ended on, to bounce off */
  reflect: null | { a: Geom.VectJson; b: Geom.VectJson };
  /** The doors along it — see `strikeTested` */
  doors?: ShotDoors;
  /** Metres on the ground to where each of `rooms` begins */
  roomsFrom?: number[];
};

const tmpTip = new THREE.Vector3();
const tmpRayEnd = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
const tmpPart = new THREE.Vector3();
const tmpBody = new THREE.Vector3();
const tmpPast = new THREE.Vector3();
const tmpAcross = new THREE.Vector3();
const tmpFree = new THREE.Vector3();
const tmpShotRay = new THREE.Ray();
const tmpShotDir = new THREE.Vector3();
