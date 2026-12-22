import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import { deathConfig, hitConfig, mirroredClips } from "../const.npc";
import { bodyCrosses } from "../service/corpse-body";
import { type Blockers, headsClear, hullBlocker, lieRoom, nearBlockers, seatEdge } from "./lie-floor";
import type { AnimationClipKey, State as NPCsState } from "./NPCs";
import type { Npc } from "./npc";
import type { NpcAnimation } from "./npc-animation";
import { type BodyHull, markDoorways, removeCorpseCollider } from "./npc-over-body";
import { robotic } from "./npc-wounded";

/**
 * A fall carried back up to `push` metres along `dir` that fits, else one where they stand, else one after a stagger to
 * where it does. Else one over the living alone, who make way. Else one onto whoever is there. Walls all round have them
 * collapse. If `under`, it may lie under chairs and tables
 */
export function fitDeath(
  anim: NpcAnimation,
  key: AnimationClipKey,
  dir?: THREE.Vector3,
  under = false,
  push = 0,
): Fall {
  const { point, nodeRef } = anim.npc;
  const blockers = nearBlockers(anim);
  /** The shot's way, turned at random, mostly a little: so the fallen do not lie aligned */
  const off = dir?.clone().applyAxisAngle(upAxis, deathConfig.fallJitter * THREE.MathUtils.randFloatSpread(2) ** 3);
  const pushed = push > 0 && dir !== undefined ? fitPushed(anim, blockers, key, off, under, dir, push) : null;
  if (pushed !== null) return pushed;
  const clear = fitHere(anim, blockers, key, off, under);
  if (clear !== null) return asFall(clear);
  const spot = staggerTo(anim, blockers, key, off);
  if (spot !== null)
    return { ...asFall(spot.fit), slide: { x: spot.at.x - point.x, y: spot.at.y - point.y }, stagger: spot.at };
  const last =
    fitFall(anim, blockers, key, off, point, nodeRef, "dead") ??
    sideFit(anim, blockers, off, "dead") ??
    fitFall(anim, blockers, key, off, point, nodeRef, "none") ??
    sideFit(anim, blockers, off, "none");
  return asFall(last ?? [hitConfig.sink, 0, false]);
}

/** The fall `key` plays where they are, fitted to the floor: `null` if it is no fall, or a topple off a seat has no room */
export function fallOf(
  anim: NpcAnimation,
  key: null | AnimationClipKey,
  dir?: THREE.Vector3,
  under = false,
): null | Fall {
  if (key === null) return null;
  if (fittedDieClips.has(key)) return fitDeath(anim, key, dir, under);
  if (seatDies.has(key)) return seatTopple(anim, dir);
  if (dieClips.has(key) === false) return null;
  const [clip, turn] = fitByHand(anim, key);
  return fallBy(clip, turn);
}

/** A fitted fall where they stand */
function asFall([key, turn, under]: Fit): Fall {
  return fallBy(key, turn, { under, fitted: true });
}

/** A fall by `key` turning `turn`, with no slide, stagger or seat unless `more` says */
function fallBy(key: AnimationClipKey, turn: number, more: Partial<Fall> = {}): Fall {
  return { key, turn, slide: null, under: false, fitted: false, stagger: null, seated: null, ...more };
}

/**
 * A kill's `impact` with its death, worked out once: as a knock off a seat left it, else here. With no room to fall,
 * they stagger back to where there is first, and it is worked out afresh there. `null` if removed meanwhile
 */
export async function withDeath(anim: NpcAnimation, part: null | string, impact: Impact): Promise<null | Impact> {
  const { npc, w } = anim;
  const dir = new THREE.Vector3().subVectors(impact.at, impact.from).normalize();
  const push = fellPushOf(impact);
  const death = impact.death ?? anim.deathOf(part, dir, impact.flinched, push);
  anim.landing = plannedBody(anim, death.fall); // others shot with them fall clear of it
  const to = death.fall?.stagger ?? null;
  const [from, ry] = [npc.position.clone(), npc.rotation.y];
  // ahead of them, the fall slides them there instead, hidden by its stumble
  if (to === null || (to.x - from.x) * Math.sin(ry) + (to.y - from.z) * Math.cos(ry) <= 0) return { ...impact, death };
  anim.staggering = true;
  await w.e.move({ npcKey: npc.key, to, backwards: true }).catch(() => {}); // stopped short, they fall where they are
  anim.staggering = false;
  if (w.n[npc.key] !== npc) return null;
  const moved = npc.position.clone().sub(from);
  const [at, shotFrom] = [impact.at.clone().add(moved), impact.from.clone().add(moved)];
  const after = anim.deathOf(part, dir, impact.flinched, push);
  anim.landing = plannedBody(anim, after.fall);
  return { ...impact, at, from: shotFrom, death: after };
}

/** Metres a felling shot carries their fall back, by its gun's push — see `deathConfig.fellPush` */
function fellPushOf(impact: Impact) {
  const { least, scale } = deathConfig.fellPush;
  return impact.push === undefined ? 0 : Math.max(least, impact.push * scale);
}

/**
 * A fall carried back along `dir`, as the shot's momentum would: the furthest of `push`, then less, whose way is clear
 * and whose fall fits there, as a slide eased in as they fall. Else `null`
 */
function fitPushed(
  anim: NpcAnimation,
  blockers: Blockers,
  key: AnimationClipKey,
  off: undefined | THREE.Vector3,
  under: boolean,
  dir: THREE.Vector3,
  push: number,
): null | Fall {
  const { npc } = anim;
  const len = Math.hypot(dir.x, dir.z);
  if (npc.nodeRef === null || len === 0) return null;
  const way = { x: dir.x / len, y: dir.z / len };
  const room = npc.roomAhead(npc.point, npc.nodeRef, push, way, way, npc.openDoorsFilter).room;
  for (const share of deathConfig.fellPush.shares) {
    const by = Math.min(room, push * share);
    if (by < 0.1) return null;
    if (!stripClear(anim, npc.point, way, by, deathConfig.lieWidth / 2)) continue; // never through anyone
    const at = { x: npc.point.x + way.x * by, y: npc.point.y + way.y * by };
    const near = anim.w.npc.getClosestPoly(at, 0.1);
    const fit = near.success ? fitHere(anim, blockers, key, off, under, at, near.nodeRef) : null;
    if (fit !== null) return { ...asFall(fit), slide: { x: way.x * by, y: way.y * by } };
  }
  return null;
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

/**
 * The living in the strip `length` along `way` from `at`, and `behind` before it, each with where they step aside to.
 * A crawler is in it if any of their body is
 */
function inStrip(anim: NpcAnimation, at: Geom.VectJson, way: Geom.VectJson, length: number, behind = 0) {
  /** Their middle stands this far off the fall's line, so the body passes beside them */
  const clear = deathConfig.lieWidth + npcDims.agentRadius;
  const { near } = anim.w.npc;
  // and those by the doors they are by, so a body falling across a doorway clears whoever stands beyond it
  return near.atDoors(anim.npc.key, near.inReach(anim.npc.key, 0)).flatMap((other) => {
    if (other.anim.dead === true || other.anim.fall != null) return [];
    const atDoable = typeof anim.w.npc.npcToDoable[other.key] === "string";
    if (atDoable && other.anim.posture !== "stand") return []; // sat or lain, never in a body's way on the floor
    let hit = null as null | { along: number; across: number };
    for (const p of bodyPointsOf(other)) {
      const [dx, dz] = [p.x - at.x, p.y - at.y];
      const [along, across] = [dx * way.x + dz * way.y, dx * way.y - dz * way.x];
      if (along < -npcDims.agentRadius - behind || along > length || Math.abs(across) >= clear) continue;
      if (hit === null || Math.abs(across) < Math.abs(hit.across)) hit = { along, across };
    }
    if (hit === null) return [];
    const { along, across } = hit;
    const by = (Math.sign(across) || 1) * clear;
    return [{ npc: other, to: { x: at.x + along * way.x + by * way.y, y: at.y + along * way.y - by * way.x } }];
  });
}

/** Where `npc` is on the floor: their point, else crawling, their body's head, middle and tail */
function bodyPointsOf(npc: Npc) {
  const span = npc.crawlSpan;
  if (span === null) return [npc.point];
  const [a, b] = span;
  return [a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b];
}

/** Falling, they leave the crowd: the clip carries them, and the npc goes with their hips — see `tickFall` */
export function startFall(anim: NpcAnimation, { turn, slide, under, fitted, seated }: Fall) {
  const { npc } = anim;
  const hips = npc.group?.getObjectByName("hips");
  if (hips === undefined) return;
  const ry = npc.rotation.y;
  const lies = anim.hurt === null ? 0 : liesOf(anim.hurt.key);
  // whilst their agent still gives their poly. A stagger's slide, from where it takes them
  const at = slide === null ? npc.point : { x: npc.point.x + slide.x, y: npc.point.y + slide.y };
  const near = slide === null ? null : anim.w.npc.getClosestPoly(at, 0.1);
  const nodeRef = near === null ? npc.nodeRef : near.success ? near.nodeRef : null;
  // a fitted fall's slide already keeps it off walls
  const shift = fitted ? new THREE.Vector2() : roomToLie(anim, ry + turn + lies, at, nodeRef, under);
  if (slide !== null) shift.add(slide);
  Object.assign(anim.face, { rate: 0, turn: null, aim: null }); // they turn by `turn` alone
  // off the navmesh, e.g. sat on a sofa, they have no body: one now, so door sensors see them fall
  if (npc.agentId === null && anim.w.client !== true) {
    const npcs = [{ npcKey: npc.key, position: npc.position.clone() }];
    anim.w.physics.worker.postMessage({ type: "add-physics-npcs", npcs } satisfies WW.MsgToWorker);
  }
  anim.w.npc.removeAgents([npc], { keepPhysics: true });
  const start = new THREE.Vector2(npc.position.x, npc.position.z);
  const from = hipsOffset(anim, hips, new THREE.Vector2());
  const fromY = npc.position.y; // off a seat, eased down to the floor
  /** Off a seat, they tip before they leave it */
  const duration = anim.hurt === null ? 0 : npc.clips[anim.hurt.key].duration;
  const begin = seated === null ? 0 : duration * seated.from;
  anim.fall = {
    start,
    from,
    shift,
    hips,
    ry,
    turn,
    wrote: new THREE.Vector3(Number.NaN),
    fromY,
    begin,
    over: seated?.over,
    drop: seated?.drop === undefined ? undefined : duration * seated.drop,
  };
  anim.fall.lands = landingBody(anim);
  anim.landing = null;
  markDoorways(anim, anim.fall.lands); // so no door shuts on them as they fall
}

/** `key`'s body as measured at load, else that of the clip whose path it falls along, e.g. a robot's — see `footprintsOf` */
function footprintOf(anim: NpcAnimation, key: AnimationClipKey) {
  const { footprints } = anim.w.npc;
  return footprints[key] ?? footprints[pathOf.get(key) ?? key];
}

/** Where their body will lie, as fitted, measured at load — see `footprintsOf` */
function landingBody(anim: NpcAnimation): null | BodyHull {
  const { fall: f, hurt } = anim;
  if (f == null || hurt === null) return null;
  return bodyAt(anim, hurt.key, f.start.x + f.shift.x, f.start.y + f.shift.y, f.ry + f.turn);
}

/** Where `fall` will lie from where they stand, before it begins — see `anim.landing` */
function plannedBody(anim: NpcAnimation, fall: null | Fall): null | BodyHull {
  if (fall === null) return null;
  const { position, rotation } = anim.npc;
  const [x, z] = [position.x + (fall.slide?.x ?? 0), position.z + (fall.slide?.y ?? 0)];
  return bodyAt(anim, fall.key, x, z, rotation.y + fall.turn);
}

/** `key`'s lying body at `(x, z)`, facing `ry`. `null` if unmeasured */
function bodyAt(anim: NpcAnimation, key: AnimationClipKey, x: number, z: number, ry: number): null | BodyHull {
  const footprint = footprintOf(anim, key);
  if (footprint === undefined) return null;
  const across = anim.npc.widthScale;
  return { x, z, ry, hull: footprint.hull.map((v) => ({ x: v.x * across, y: v.y * across })) };
}

/** Where they lie or will: lying, falling, else a shot's fall not yet begun */
function bodyOfFall(anim: NpcAnimation) {
  return anim.fall?.body ?? anim.fall?.lands ?? anim.landing;
}

/**
 * Metres their root must stand above the floor `secs` into `key`, so their body never dips below where it rests at its end.
 * Measured at load — see `footprintsOf`
 */
function floorLift(anim: NpcAnimation, key: AnimationClipKey, secs: number) {
  const lifts = footprintOf(anim, key)?.lifts;
  const { duration } = anim.npc.clips[key];
  if (lifts === undefined || duration === 0) return 0;
  const at = THREE.MathUtils.clamp(secs / duration, 0, 1) * (lifts.length - 1);
  const i = Math.floor(at);
  return THREE.MathUtils.lerp(lifts[i], lifts[Math.min(i + 1, lifts.length - 1)], at - i) * anim.npc.heightScale;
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
  if (root.position.equals(f.wrote)) {
    if (f.scoot === undefined || hurt.secs > 0) return; // held at its end, the mixer leaves the root where this put it
    // scooting, as the mixer last wrote it: an unmoved bone is not written again
    const clip = npc.clips[anim.pose];
    rootAt(clip, anim.mixer.existingAction(clip)?.time ?? 0, root.position);
  }
  if (f.rising !== undefined) root.position.sub(f.rising.hold);
  const travel = hipsOffset(anim, f.hips, tmpFallTravel);
  f.from ??= travel.clone(); // getting up, as they lay
  travel.sub(f.from);
  // their hips, as `hipsOffset` left them, over the floor: off a seat, their root starts high
  if (f.landed !== true && tmpFallAt.y < (byHandOf(hurt.key)?.fellHipsY ?? deathConfig.fellHipsY)) {
    f.landed = true;
    anim.w.events.next({ key: "npc-fell", npcKey: npc.key });
  }
  const secs = npc.clips[hurt.key].duration * (f.rising === undefined ? (f.over ?? deathConfig.fitBy) : 1);
  const begin = f.begin ?? 0;
  const { scoot } = f;
  const now = anim.w.gameTime.now();
  /** Done at once for a clip not loaded, whose stand-in lasts no time. Getting up off the navmesh, before they rise */
  const slide =
    scoot !== undefined
      ? scootShare(anim, scoot, now)
      : secs > 0
        ? THREE.MathUtils.smoothstep(hurt.secs, begin, begin + secs)
        : 1;
  /** Off a seat, they turn from the shot as they tip, done as their delayed slide is */
  const turned = f.over === undefined || secs === 0 ? slide : THREE.MathUtils.smoothstep(hurt.secs, 0, begin + secs);
  npc.rotation.y = f.ry + turned * f.turn;
  /** Back off a seat, they drop from its height once slid off it, so their legs clear it. Else as they slide */
  const drop =
    f.drop === undefined || secs === 0 ? slide : THREE.MathUtils.smoothstep(hurt.secs, f.drop, f.drop + secs);
  // never below the floor, nor above the seat
  if (f.fromY) npc.position.y = Math.max(f.fromY * (1 - drop), Math.min(f.fromY, floorLift(anim, hurt.key, hurt.secs)));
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
 * They slide onto the navmesh as they rise, else first if far off it, e.g. under a table. `false` if their fall has none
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
  // they ease onto the navmesh as they rise, from however far off it they lie, e.g. under a chair
  const { at: from, stand } = riseFrom(anim, key, f.hips);
  const close = anim.w.npc.getClosestPoly(from, 0.5);
  const near = close.success ? close : anim.w.npc.getClosestPoly(from, 4);
  const shift = near.success
    ? new THREE.Vector2(near.position[0] - start.x, near.position[2] - start.y)
    : new THREE.Vector2();
  const { riseScoot } = deathConfig;
  /** Moved far, they scoot there lying first, so they never rise through what is over them */
  const scoot = shift.length() > riseScoot.from ? scootOf(anim, key, shift, feetWay(anim, f.hips)) : undefined;
  // as `tickFall` left it: the mixer writes the root only once it moves
  // on the floor already: a fall off a seat eased down from its height, but getting up starts from the floor
  Object.assign(f, {
    start,
    from: null,
    shift,
    ry: npc.rotation.y,
    turn: 0,
    wrote: root.position.clone(),
    fromY: 0,
    begin: 0,
    scoot,
  });
  f.rising = { key, hold: end.sub(root.position), pinned: pinWhilstRising(anim), stand };
  /** What the get-up waits for on its first frame: whoever was over them gone, and their scoot done */
  const waits: Promise<void>[] = clearing === null ? [] : [clearing];
  const up = (anim.hurt = { key, secs: 0, next: null, rate: waits.length === 0 && scoot === undefined ? 1 : 0 });
  /** The get-up shown, at its rate so far */
  const show = (fade: number) => {
    anim.setPose(key, { force: true, fade });
    anim.mixer.existingAction(npc.clips[key])?.setEffectiveTimeScale(up.rate);
  };
  if (scoot === undefined) show(hitConfig.fadeInSecs);
  else {
    anim.setPose(scoot.clip, { force: true, fade: riseScoot.fadeSecs });
    anim.mixer.existingAction(npc.clips[scoot.clip])?.setEffectiveTimeScale(scoot.back ? -1 : 1);
    const scooted = new Promise<void>((done) => {
      anim.w.e.after(scoot.secs, () => {
        if (anim.hurt === up) show(riseScoot.fadeSecs); // the get-up takes over, unless hit meanwhile
        done();
      });
    });
    waits.push(scooted);
  }
  if (waits.length > 0)
    void Promise.all(waits).then(
      () => anim.hurt === up && anim.mixer.existingAction(npc.clips[key])?.setEffectiveTimeScale((up.rate = 1)),
    );
  anim.w.r3f?.invalidate();
  anim.w.events.next({ key: "npc-hurt", npcKey: npc.key, clip: key, dead: false });
  return true;
}

/**
 * Where to get up from by `key`, and where it stands them: where they lie, else slid along their body, nearest first, till
 * its head's path up never crosses a chair or table top, and it stands them clear of others getting up, on the navmesh.
 * Never slid through another's body — see `deathConfig.riseScoot`
 */
function riseFrom(anim: NpcAnimation, key: AnimationClipKey, hips: THREE.Object3D) {
  const { npc } = anim;
  const [heads, lift] = [anim.w.npc.riseHeads[key], anim.w.npc.riseStands[key]];
  const lifts = lift === undefined ? undefined : [{ ...lift, h: 0 }];
  /** Where getting up from `at` stands them */
  const standOf = (at: Geom.VectJson) =>
    lifts === undefined ? undefined : headsAt(anim, lifts, npc.rotation.y, () => at)[0];
  if (heads === undefined) return { at: npc.point, stand: standOf(npc.point) };
  const feet = feetWay(anim, hips);
  const blockers = nearBlockers(anim);
  /** Their hips `by` metres towards their feet, if its head's path up is clear there, and where it stands them */
  const clearAt = (by: number) => {
    const at = { x: npc.point.x + feet.x * by, y: npc.point.y + feet.y * by };
    const stand = standOf(at);
    if (stand !== undefined && standsApart(anim, stand) === false) return null;
    const way = by > 0 ? feet : { x: -feet.x, y: -feet.y };
    const swept = Math.abs(by) + deathConfig.lieLength.back / 2; // their body slides along its own line
    if (by !== 0 && stripClear(anim, npc.point, way, swept, deathConfig.lieWidth / 2, false) === false) return null; // never through a body
    const path = headsAt(anim, heads, npc.rotation.y, () => at);
    return headsClear(anim, blockers, path) && (by === 0 || anim.w.npc.getClosestPoly(at, 0.1).success)
      ? { at, stand }
      : null;
  };
  const { step, most } = deathConfig.riseScoot;
  for (let by = 0; by <= most; by += step) {
    const found = clearAt(by) ?? (by > 0 ? clearAt(-by) : null);
    if (found !== null) return found;
  }
  return { at: npc.point, stand: standOf(npc.point) }; // nowhere clear: as before
}

/**
 * Whether standing at `stand` keeps clear of others on the floor: a crowd radius each from where another getting up will
 * stand, and off any body still lying, which would lift them onto it. So the crowd never shoves them apart once up.
 * The stood are moved off already — see `makeWayFor`
 */
function standsApart(anim: NpcAnimation, stand: Geom.VectJson) {
  const r = anim.npc.agentRadius;
  return anim.w.npc.near.inReach(anim.npc.key, 0).every((other) => {
    const rising = other.anim.fall?.rising;
    if (rising?.stand !== undefined)
      return Math.hypot(rising.stand.x - stand.x, rising.stand.y - stand.y) >= r + other.agentRadius;
    const body = bodyOfFall(other.anim);
    return body == null || bodyCrosses(body, { x: stand.x - r, y: stand.y }, { x: 1, y: 0 }, 2 * r, r) === false;
  });
}

/**
 * Back in the crowd as they get up, hard pinned where the rise carries them, so walkers keep off: e.g. the player.
 * Whether pinned, so `leaveFall` lets go
 */
function pinWhilstRising(anim: NpcAnimation) {
  const { npc, w } = anim;
  const near = w.npc.getClosestPoly(npc.point, 0.5);
  if (near.success === false || w.client === true) return false;
  const [x, z] = [npc.position.x, npc.position.z];
  w.npc.placeNpcAt(npc, near);
  npc.setHardPin(true);
  [npc.position.x, npc.position.z] = [x, z]; // as they lie, e.g. off the navmesh: each tick moves their agent here
  return true;
}

/** Lying, the unit way along the floor from their head to their hips: towards their feet */
function feetWay(anim: NpcAnimation, hips: THREE.Object3D): Geom.VectJson {
  const head = anim.npc.group?.getObjectByName("head");
  if (head === undefined) return { x: 0, y: 0 };
  const [h, p] = [head.getWorldPosition(tmpRiseFrom), hips.getWorldPosition(tmpRiseTo)];
  const len = Math.hypot(p.x - h.x, p.z - h.z) || 1;
  return { x: (p.x - h.x) / len, y: (p.z - h.z) / len };
}

/** Their scoot by `shift` before rising by `rise`: as many cycles of its clip as needed, feet first if along `feet` */
function scootOf(anim: NpcAnimation, rise: AnimationClipKey, shift: THREE.Vector2, feet: Geom.VectJson) {
  const { byRise, clip: onBack, reach, push } = deathConfig.riseScoot;
  const clip = (byRise[rise] ?? onBack) as AnimationClipKey;
  const period = anim.npc.clips[clip].duration;
  const cycles = Math.max(1, Math.ceil(shift.length() / reach));
  const back = shift.x * feet.x + shift.y * feet.y > 0;
  /** Backwards each push ends its cycle, else it ends `push` in */
  const secs = (back ? cycles : cycles - 1 + push) * period;
  return { clip, at: anim.w.gameTime.now(), secs, cycles, back };
}

/** Of their scoot, the share moved by game time `now`: only during each cycle's push, as their limbs carry them */
function scootShare(anim: NpcAnimation, scoot: NonNullable<NonNullable<NpcAnimation["fall"]>["scoot"]>, now: number) {
  const { push } = deathConfig.riseScoot;
  const elapsed = now - scoot.at;
  if (elapsed >= scoot.secs) return 1;
  const t = elapsed / anim.npc.clips[scoot.clip].duration;
  const [done, u] = [Math.floor(t), t - Math.floor(t)];
  const pushed = scoot.back ? THREE.MathUtils.smoothstep(u, 1 - push, 1) : THREE.MathUtils.smoothstep(u, 0, push);
  return Math.min(1, (done + pushed) / scoot.cycles);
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

/** Whether a shot's `outcome` knocks them over, as a kill does: killed, decked, or out cold */
export function fells(outcome?: JshCli.ShotOutcome): outcome is "kill" | "decked" | "koed" {
  return outcome === "kill" || outcome === "decked" || outcome === "koed";
}

/** Sat, the one way a shot along `dir` topples them off their seat, facing `ry`: the most of its push. Unshot, back */
export function seatPushOf(dir: undefined | THREE.Vector3, ry: number): "back" | "forward" | "side" {
  if (dir === undefined) return "back";
  const ahead = -(dir.x * Math.sin(ry) + dir.z * Math.cos(ry));
  const right = dir.x * Math.cos(ry) - dir.z * Math.sin(ry);
  return Math.abs(right) > Math.abs(ahead) ? "side" : ahead > 0 ? "forward" : "back";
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

/** Each limp, robot or tucked death by the clip whose path it falls along — see `deathConfig.limp`, `robotDie`, `tucked` */
const pathOf = new Map(
  [deathConfig.limp, deathConfig.robotDie, deathConfig.tucked].flatMap((swaps) =>
    Object.entries(swaps).map(([from, to]) => [to as AnimationClipKey, from as AnimationClipKey]),
  ),
);

/** Clips they fall dead by, those played by hand included */
export const dieClips = new Set([
  ...fittedDieClips,
  deathConfig.sitDie,
  mirrorOf.get(deathConfig.sitDie) ?? deathConfig.sitDie,
  deathConfig.sitDieForward,
  mirrorOf.get(deathConfig.sitDieForward) ?? deathConfig.sitDieForward,
  ...pathOf.keys(),
  ...(Object.keys(deathConfig.byHand) as AnimationClipKey[]).flatMap((key) => [key, mirrorOf.get(key) ?? key]),
]);

/** Clips toppling off a seat, by the way it pushes them — see `seatTopple` */
const seatDies = new Set([deathConfig.sitDie, deathConfig.sitDieForward, deathConfig.sitDieSide]);

/**
 * Falling by `key` where they stand, the fall that fits clear of everyone: back or forward along `dir`, else on a side,
 * the one `dir` pushes them to, either if pushed straight
 */
function fitHere(
  anim: NpcAnimation,
  blockers: Blockers,
  key: AnimationClipKey,
  dir?: THREE.Vector3,
  under = false,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
) {
  return (
    fitFall(anim, blockers, key, dir, at, nodeRef, "all", under) ?? sideFit(anim, blockers, dir, "all", at, nodeRef)
  );
}

/** A fall on a side clear of `others`: the one `dir` pushes them to, either if pushed straight. Else `null` */
function sideFit(
  anim: NpcAnimation,
  blockers: Blockers,
  dir: undefined | THREE.Vector3,
  others: Others,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
) {
  const ry = anim.npc.rotation.y;
  /** How far to their right the shot pushes them, of its push along the floor */
  const right = dir === undefined ? 0 : (dir.x * Math.cos(ry) - dir.z * Math.sin(ry)) / (Math.hypot(dir.x, dir.z) || 1);
  /** Pushed to their right, the side death's mirror alone, which falls that way */
  const mirrored = Math.abs(right) < deathConfig.sidePush ? undefined : right > 0;
  const { sideDie, lieLength } = deathConfig;
  return handFit(anim, blockers, sideDie, others, lieLength.side, mirrored, at, nodeRef, dir);
}

/** The fall dead from `at` clear of everyone, knocked there by a shot along `dir`: flat, else on a side. Else `null` */
export function fallAt(anim: NpcAnimation, at: Geom.VectJson, dir: THREE.Vector3): null | Fall {
  const near = anim.w.npc.getClosestPoly(at, 0.1);
  if (near.success === false) return null;
  const fit = fitHere(anim, nearBlockers(anim), deathConfig.die.back, dir, true, at, near.nodeRef);
  return fit && asFall(fit);
}

/** A death played by hand where it fits, `key` or its mirror, and the radians they turn as they fall */
export function fitByHand(anim: NpcAnimation, key: AnimationClipKey): [AnimationClipKey, number] {
  const blockers = nearBlockers(anim);
  for (const others of ["all", "dead", "none"] as const) {
    const fit = handFit(anim, blockers, key, others);
    if (fit !== null) return [fit[0], fit[1]];
  }
  return [(mirroredClips[key] ?? key) as AnimationClipKey, 0];
}

/**
 * A death played by hand, `key` or its mirror, where it fits in `length` clear of `others`. Else `null`.
 * The mirror alone if `mirrored`, `key` alone if `false`, e.g. the side a shot pushes them to. Else either, at random.
 * Shot along `dir`, never lying back towards the shooter
 */
function handFit(
  anim: NpcAnimation,
  blockers: Blockers,
  key: AnimationClipKey,
  others: Others,
  length?: number,
  mirrored?: boolean,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
  dir?: THREE.Vector3,
) {
  const base = (mirroredClips[key] ?? key) as AnimationClipKey;
  const mirror = mirrorOf.get(base) ?? base;
  const both =
    mirrored === undefined ? (Math.random() < 0.5 ? [base, mirror] : [mirror, base]) : [mirrored ? mirror : base];
  for (const turn of turnsFrom(0))
    for (const clip of withTucked(both)) {
      const way = fallWay(sideOf(clip), anim.npc.rotation.y + turn + liesOf(clip));
      if (dir !== undefined && way.x * dir.x + way.y * dir.z < 0) continue; // never back towards the shooter
      if (fallFits(anim, blockers, clip, turn, at, nodeRef, others, length)) return [clip, turn, false] as Fit;
    }
  return null;
}

/** Metres `clip`'s body reaches along the way it lies, as measured at load. `null` if unmeasured */
function reachOf(anim: NpcAnimation, clip: AnimationClipKey) {
  const body = footprintOf(anim, clip);
  if (body === undefined) return null;
  const [lies, sign] = [liesOf(clip), sideOf(clip) === "back" ? -1 : 1];
  /** The way it lies in the body's frame: along their side, then ahead */
  const [wx, wy] = [-Math.sin(lies) * sign, Math.cos(lies) * sign];
  return anim.npc.widthScale * Math.max(...body.hull.map((v) => v.x * wx + v.y * wy));
}

/**
 * Radians to turn a fall by, tried in order: `from`, then none, keeping their facing, e.g. along a corridor they walked,
 * then `from` plus each of `fitTurns`
 */
function turnsFrom(from: number) {
  const turns = deathConfig.fitTurns.map((turn) => from + turn);
  return from === 0 ? turns : [from, 0, ...turns.slice(1)];
}

/** `clips`, then each one's twin with its arms drawn in — see `deathConfig.tucked` */
function withTucked(clips: AnimationClipKey[]) {
  return [...clips, ...clips.flatMap((clip) => deathConfig.tucked[clip] ?? [])];
}

/** A death played by hand, by its clip, the one whose path it falls along, or the one it mirrors — see `deathConfig.byHand` */
function byHandOf(key: AnimationClipKey) {
  const fell = pathOf.get(key) ?? key;
  return deathConfig.byHand[(mirroredClips[fell] ?? fell) as AnimationClipKey];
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
 * Shot, only the shot's way, turned less before more: else either way. `others` says who must be clear of it.
 * If `under`, one along the shot may lie under chairs and tables, as its last says
 */
function fitFall(
  anim: NpcAnimation,
  blockers: Blockers,
  key: AnimationClipKey,
  dir?: THREE.Vector3,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
  others: Others = "all",
  under = false,
) {
  const side: FallSide = key === deathConfig.die.back ? "back" : "forward";
  /** Shot, they fall along it alone, never back towards the shooter */
  const ways = dir !== undefined ? [side] : side === "back" ? fallSides : [...fallSides].reverse();
  for (const way of ways) {
    const along = way === side && dir !== undefined ? alongShot(way, dir, anim.npc.rotation.y) : 0;
    const both = [deathConfig.die[way], mirrorOf.get(deathConfig.die[way]) ?? deathConfig.die[way]];
    if (Math.random() < 0.5) both.reverse(); // either way round
    for (const turn of turnsFrom(along))
      for (const clip of withTucked(both)) {
        const straight = under && way === side && turn === along; // along the shot
        if (fallFits(anim, blockers, clip, turn, at, nodeRef, others, undefined, straight))
          return [clip, turn, straight] as Fit;
      }
  }
  return null;
}

/**
 * Where one falling back from `from`, by default where they stand, facing `ry`, slides to lie clear of walls:
 * forward by as much as the room behind is short, and off a short side, as `roomToLie` does a death
 */
export function lieShiftBack(anim: NpcAnimation, ry: number, from = anim.npc.point, everyone = true, under = false) {
  const shift = new THREE.Vector2();
  const near = anim.w.npc.getClosestPoly(from, 0.5);
  if (near.success === false) return shift;
  const length = deathConfig.lieLength.back;
  const way = fallWay("back", ry);
  const at = { x: near.position[0], y: near.position[2] };
  shift.set(-way.x, -way.y).multiplyScalar(length - fallRoomBack(anim, ry, at, near.nodeRef, everyone, under));
  const body = { x: at.x + shift.x + (way.x * length) / 2, y: at.y + shift.y + (way.y * length) / 2 };
  const mid = anim.w.npc.getClosestPoly(body, 0.5);
  if (mid.success) shift.add(roomToLie(anim, ry, { x: mid.position[0], y: mid.position[2] }, mid.nodeRef, under));
  return shift;
}

/**
 * Metres of floor behind them at `at`, turned to face `ry`, up to a body's length: short of walls and doors they may
 * not pass, and of `everyone` in the way, else only those who make no way, e.g. a statue
 */
function fallRoomBack(
  anim: NpcAnimation,
  ry: number,
  at: Geom.VectJson,
  nodeRef: null | number,
  everyone = true,
  under = false,
) {
  const { npc } = anim;
  const way = fallWay("back", ry);
  let room = deathConfig.lieLength.back;
  if (nodeRef !== null) room = lieRoom(anim, at, nodeRef, room, way, npc.queryFilter, under);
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
 * and those who make no way, as the rest step aside. Slid off a wall beside their middle, their whole length too.
 * If `under`, they may lie under chairs and tables
 */
function fallsBackFrom(anim: NpcAnimation, blockers: Blockers, ry: number, from = anim.npc.point, under = false) {
  const at = anim.w.npc.getClosestPoly(from, 0.5); // e.g. held, they have no agent
  if (at.success === false) return false;
  const point = { x: at.position[0], y: at.position[2] };
  const turn = ry - anim.npc.rotation.y;
  if (!fallFits(anim, blockers, deathConfig.die.back, turn, point, at.nodeRef, "dead", undefined, under)) return false;
  if (fallRoomBack(anim, ry, point, at.nodeRef, false, under) < deathConfig.lieLength.back) return false; // e.g. a statue
  const slide = lieShiftBack(anim, ry, point, false, under); // the room behind them is whole, so only off a wall beside them
  return bodyFits(anim, blockers, deathConfig.die.back, ry, { x: point.x + slide.x, y: point.y + slide.y }, under);
}

/** Sat and pushed forward along `dir`, the clip they pitch off their seat by, turned along it within `sitShotTurn` */
function seatForwardSpot(anim: NpcAnimation, blockers: Blockers, dir: THREE.Vector3) {
  const ry = anim.npc.rotation.y;
  const { sitShotTurn, sitDieForward } = deathConfig;
  const along = THREE.MathUtils.clamp(alongShot("forward", dir, ry), -sitShotTurn, sitShotTurn);
  for (const turn of [along, 0])
    for (const clip of [sitDieForward, mirrorOf.get(sitDieForward) ?? sitDieForward]) {
      const slide = slideOff(anim, blockers, clip, ry + turn, fallWay("forward", ry + turn));
      if (slide !== null) return { clip, turn, slide };
    }
  return null;
}

/** Sat and pushed to a side along `dir`, the clip they topple off their seat by, never back towards the shooter */
function seatSideSpot(anim: NpcAnimation, blockers: Blockers, dir: THREE.Vector3) {
  const ry = anim.npc.rotation.y;
  const { sitDieSide } = deathConfig;
  /** Pushed to their right, the mirror */
  const right = dir.x * Math.cos(ry) - dir.z * Math.sin(ry) > 0;
  const clip = right ? (mirrorOf.get(sitDieSide) ?? sitDieSide) : sitDieSide;
  for (const turn of [0, 0.4, -0.4]) {
    const way = fallWay("forward", ry + turn + liesOf(clip));
    if (way.x * dir.x + way.y * dir.z <= 0) continue;
    const slide = slideOff(anim, blockers, clip, ry + turn, way);
    if (slide !== null) return { clip, turn, slide };
  }
  return null;
}

/**
 * The slide along world `way` that takes `clip`'s body, facing `ry`, just clear of their seat: the body fitted there,
 * and no one in the strip it slides through. Else `null`
 */
function slideOff(anim: NpcAnimation, blockers: Blockers, clip: AnimationClipKey, ry: number, way: Geom.VectJson) {
  const { point } = anim.npc;
  const by = offSeat(anim, clip, ry, way);
  const slide = { x: way.x * by, y: way.y * by };
  if (!bodyFits(anim, blockers, clip, ry, { x: point.x + slide.x, y: point.y + slide.y }, false)) return null;
  const length = by + (reachOf(anim, clip) ?? deathConfig.lieLength.forward);
  return stripClear(anim, point, way, length, deathConfig.othersWidth) ? slide : null;
}

/** Sat, their topple off the seat the one way a shot along `dir` pushes them, if it has room. Else `null` */
export function seatTopple(anim: NpcAnimation, dir?: THREE.Vector3): null | Fall {
  const { npc } = anim;
  const { sitDie, sitSlide } = deathConfig;
  const push = seatPushOf(dir, npc.rotation.y);
  const blockers = nearBlockers(anim);
  if (push === "back") {
    const fall = seatFallSpot(anim, blockers, dir);
    if (fall === null) return null;
    const both = [sitDie, mirrorOf.get(sitDie) ?? sitDie];
    if (Math.random() < 0.5) both.reverse(); // either way round
    const key = both.find((clip) => seatHeadsClear(anim, blockers, clip, npc.rotation.y + fall.turn, fall.at));
    if (key === undefined) return null; // its head would pass through a chair or table
    const slide = { x: fall.at.x - npc.point.x, y: fall.at.y - npc.point.y };
    return fallBy(key, fall.turn, { slide, under: true, seated: sitSlide.back });
  }
  if (dir === undefined) return null; // unshot, they were pushed back
  const fall = push === "forward" ? seatForwardSpot(anim, blockers, dir) : seatSideSpot(anim, blockers, dir);
  return fall && fallBy(fall.clip, fall.turn, { slide: fall.slide, seated: sitSlide });
}

/**
 * Whether `clip`'s head, toppling back off their seat facing `ry` and slid to `at` as `sitSlide.back` eases it,
 * never passes through a chair or table top — see `headsClear`
 */
function seatHeadsClear(anim: NpcAnimation, blockers: Blockers, clip: AnimationClipKey, ry: number, at: Geom.VectJson) {
  const heads = footprintOf(anim, clip)?.heads;
  if (heads === undefined) return true;
  const { point } = anim.npc;
  const { from, over } = deathConfig.sitSlide.back;
  const path = headsAt(anim, heads, ry, (i) => {
    const slid = THREE.MathUtils.smoothstep(deathConfig.footprint.headAt[i], from, from + over);
    return { x: point.x + slid * (at.x - point.x), y: point.y + slid * (at.y - point.y) };
  });
  return headsClear(anim, blockers, path);
}

/** A head's path `heads`, measured in their frame, in the world at their size: its `i`th from `at(i)`, as they face `ry` */
function headsAt(
  anim: NpcAnimation,
  heads: { x: number; y: number; h: number }[],
  ry: number,
  at: (i: number) => Geom.VectJson,
) {
  const { widthScale: across, heightScale: up } = anim.npc;
  const [c, s] = [Math.cos(ry), Math.sin(ry)];
  return heads.map((v, i) => {
    const from = at(i);
    return { x: from.x + across * (v.x * c - v.y * s), y: from.y - across * (v.x * s + v.y * c), h: v.h * up };
  });
}

/** The dead pose for `anim`'s npc in `posture`, a robot's its own — see `deathConfig.robotDead` */
export function deadPoseOf(anim: NpcAnimation, posture: string) {
  const pose = deathConfig.dead[posture];
  return pose !== undefined && robotic(anim.npc) ? (deathConfig.robotDead[pose] ?? pose) : pose;
}

/**
 * Sat, where they topple back off their seat from, along the shot `dir` within `sitShotTurn`, and the radians they turn:
 * the navmesh past the seat's back, under chairs and tables. Else `null`
 */
function seatFallSpot(anim: NpcAnimation, blockers: Blockers, dir?: THREE.Vector3) {
  const { npc } = anim;
  const { sitShotTurn } = deathConfig;
  const turn =
    dir === undefined ? 0 : THREE.MathUtils.clamp(alongShot("back", dir, npc.rotation.y), -sitShotTurn, sitShotTurn);
  const [ry, { x, y }] = [npc.rotation.y + turn, npc.point];
  const way = fallWay("back", ry);
  const by = offSeat(anim, deathConfig.sitDie, ry, way) + deathConfig.sitSlide.back.further;
  const near = anim.w.npc.getClosestPoly({ x: x + way.x * by, y: y + way.y * by }, 0.1);
  if (near.success === false) return null;
  const at = { x: near.position[0], y: near.position[2] };
  if ((at.x - x) * way.x + (at.y - y) * way.y < by / 2) return null; // behind them, not the floor before the seat
  return fallsBackFrom(anim, blockers, ry, at, true) ? { at, turn } : null; // slid there as they fall
}

/**
 * Where they stagger to and fall there, with no room to fall here: within `staggerBy` along the shot, give or take 45°,
 * with no one in the way. Else `null`
 */
function staggerTo(anim: NpcAnimation, blockers: Blockers, clip: AnimationClipKey, dir?: THREE.Vector3) {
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
      const fit = near.success === true ? fitFall(anim, blockers, clip, dir, at, near.nodeRef) : null;
      if (fit !== null) return { at, fit };
    }
  return null;
}

/** Whether falling by `clip` from `at`, turned `turn`, its body fits the floor, none of `others` on it */
function fallFits(
  anim: NpcAnimation,
  blockers: Blockers,
  clip: AnimationClipKey,
  turn: number,
  at: Geom.VectJson,
  nodeRef: null | number,
  others: Others,
  given = deathConfig.lieLength[sideOf(clip)],
  under = false,
) {
  if (nodeRef === null) return true;
  const ry = anim.npc.rotation.y + turn;
  if (!bodyFits(anim, blockers, clip, ry, at, under)) return false;
  if (others === "none") return true;
  /** The way their body lies, e.g. to a side by hand */
  const way = fallWay(sideOf(clip), ry + liesOf(clip));
  const length = reachOf(anim, clip) ?? given;
  return stripClear(anim, at, way, length, deathConfig.othersWidth, others === "all");
}

/** Whether `npc`'s body, lying as fall `clip` ends from `from` facing `ry`, fits the navmesh's floor, no corpse on it, nor anyone if `living` */
export function lieFits(npc: Npc, clip: AnimationClipKey, ry: number, from: Geom.VectJson, living = true) {
  const { anim } = npc;
  if (npc.w.npc.getClosestPoly(from, 0.1).success !== true) return false;
  if (!bodyFits(anim, nearBlockers(anim), clip, ry, from, false)) return false;
  const way = fallWay(sideOf(clip), ry + liesOf(clip));
  const length = reachOf(anim, clip) ?? deathConfig.lieLength[sideOf(clip)];
  return stripClear(anim, from, way, length, deathConfig.othersWidth, living);
}

/**
 * Whether `clip`'s body, falling from `from` as they face `ry`, lies clear of walls and obstacles, its head never through
 * a chair or table on the way down. Under one if `under`. Measured at load — see `footprintsOf`
 */
function bodyFits(
  anim: NpcAnimation,
  blockers: Blockers,
  clip: AnimationClipKey,
  ry: number,
  from: Geom.VectJson,
  under: boolean,
) {
  return bodyBlocker(anim, blockers, clip, ry, from, under) === null;
}

/** As `bodyFits`, what blocks the body, else `null` */
export function bodyBlocker(
  anim: NpcAnimation,
  blockers: Blockers,
  clip: AnimationClipKey,
  ry: number,
  from: Geom.VectJson,
  under: boolean,
) {
  const footprint = footprintOf(anim, clip);
  if (footprint === undefined) return null;
  const { widthScale: across } = anim.npc;
  const [c, s] = [Math.cos(ry), Math.sin(ry)];
  const place = (v: Geom.VectJson) => ({
    x: from.x + across * (v.x * c - v.y * s),
    y: from.y - across * (v.x * s + v.y * c),
  });
  const blocker = hullBlocker(anim, blockers, footprint.hull.map(place), under);
  if (blocker !== null) return blocker;
  const heads = headsAt(anim, footprint.heads, ry, () => from);
  return headsClear(anim, blockers, heads) ? null : "head through";
}

/** Metres a fall off their seat by `clip`, facing `ry`, slides along world `way`, so its body lands clear of the seat */
function offSeat(anim: NpcAnimation, clip: AnimationClipKey, ry: number, way: Geom.VectJson) {
  return seatEdge(anim, way) + reachBack(anim, clip, ry, way) + deathConfig.sitClear;
}

/** Metres `clip`'s lying body, facing `ry`, reaches behind where it lands, against world `way` */
function reachBack(anim: NpcAnimation, clip: AnimationClipKey, ry: number, way: Geom.VectJson) {
  const footprint = footprintOf(anim, clip);
  if (footprint === undefined) return 0;
  const [c, s, across] = [Math.cos(ry), Math.sin(ry), anim.npc.widthScale];
  const along = ({ x, y }: Geom.VectJson) => across * ((x * c - y * s) * way.x - (x * s + y * c) * way.y);
  return Math.max(0, -Math.min(...footprint.hull.map(along)));
}

/**
 * Whether no corpse in their room, nor anyone if `living`, is in the strip `length` along `way` from `at`, `half` either side.
 * One still falling counts where they will lie
 */
function stripClear(
  anim: NpcAnimation,
  at: Geom.VectJson,
  way: Geom.VectJson,
  length: number,
  half: number,
  living = true,
) {
  return anim.w.npc.near.inReach(anim.npc.key, 0).every((other) => {
    const body = bodyOfFall(other.anim);
    if (body != null) return bodyCrosses(body, at, way, length, half) === false;
    if (living === false) return true;
    const [dx, dz] = [other.position.x - at.x, other.position.z - at.y];
    const along = dx * way.x + dz * way.y;
    return along < 0 || along > length || Math.abs(dx * way.y - dz * way.x) > half;
  });
}

/** Falling, they need `half` either side: a wall nearer has them shifted away from it */
function roomToLie(
  anim: NpcAnimation,
  ry: number,
  at = anim.npc.point,
  nodeRef = anim.npc.nodeRef,
  under = false,
  half = deathConfig.lieWidth,
): THREE.Vector2 {
  const { npc } = anim;
  if (nodeRef === null) return new THREE.Vector2();
  const side = { x: Math.cos(ry), y: -Math.sin(ry) };
  const roomOn = (sign: number) => {
    const way = { x: sign * side.x, y: sign * side.y };
    return lieRoom(anim, at, nodeRef, half, way, npc.queryFilter, under);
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
  const base = mirroredClips[fell] ?? fell;
  return base === deathConfig.die.back || base === deathConfig.sitDie ? "back" : "forward";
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

/** A fall worked out before it starts: its clip, the radians it turns, and how far it slides — see `fallOf` */
export type Fall = {
  key: AnimationClipKey;
  turn: number;
  slide: null | Geom.VectJson;
  /** It may lie under chairs and tables */
  under: boolean;
  /** Its slide keeps it off walls already */
  fitted: boolean;
  /** Where they stagger to first, with no room to fall where they stand */
  stagger: null | Geom.VectJson;
  /** Off a seat, how far in its slide begins and the share it eases in over — see `deathConfig.sitSlide` */
  seated: null | { from: number; over: number; drop?: number };
};
/** A fall that fits: its clip, the turn it takes, and whether straight along the shot */
type Fit = [AnimationClipKey, number, boolean];
/** A shot's impact, as `w.npc.hit` takes it */
type Impact = NonNullable<Parameters<NPCsState["hit"]>[2]>;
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
