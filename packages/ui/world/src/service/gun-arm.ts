/**
 * An npc's phaser arm: how it is held and aimed, its reach and lock, and its tuning (`wieldConfig`). Pure, bar
 * what it reads off the npc: `components/Guns.tsx` drives it
 */
import { geomService } from "@npc-cli/util/geom-service";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import type { AnimationClipKey } from "../components/NPCs";
import type { Npc } from "../components/npc";
import type { NpcAnimation, SteadyElbow, UpperAim } from "../components/npc-animation";
import { wallHeight } from "../const.env";
import { hitConfig, npcScale, type PoseEntry, poseConfig, reloadConfig } from "../const.npc";
import { aimToRay } from "./aim-target";
import { eased } from "./fade";
import {
  type Beam,
  type BeamTarget,
  bodyPartPoint,
  type Leg,
  type NpcTarget,
  type ShotDoors,
  type ShotRooms,
  targetPoint,
} from "./gun-beam";
import type { GunLook, SpreadRay } from "./gun-look";
import { type GunKind, kindReach, kindWidth, muzzleOf } from "./gun-model";

export type Tilt = -1 | 0 | 1;

export type ArmEntry = {
  /** Their tilt, and its angle as it eases there, radians up */
  tilt: Tilt;
  pitch: number;
  /** Where the arm points whilst tilted with no beam, along the pitched aim */
  tiltAt: THREE.Vector3;
  /** Whose part they aim at, untargeted, since game `secs`: jsh `aim at:rob kate part:head` */
  /** Not `held`, it is let go of once aimed */
  aimAt: null | { npcKey: string; part: string; held: boolean; secs: number };
  /** The pitch kept in place of the detent: the last an aim at a part asked for */
  pitchAt: null | number;
  /** The arm's aim we set, down the beam */
  armAim: null | UpperAim;
  /** Stood, the line the muzzle is held on, eased in whilst armed — see `holdLineOf` */
  hold?: { line: THREE.Ray; ramp: number; weight: number; steady?: SteadyElbow };
  /** How far their gun is held in, `0` to `1`: eased by `tickHeldIn` as guns are swapped */
  heldIn?: number;
  /** Where the arm points sat or lain, ahead of any beam — see `armAimAt` */
  armAt: THREE.Vector3;
  armed: boolean;
  /** Its left hand never steadies it, as code asked: see `steady` */
  oneHanded: boolean;
  /** Raised at once on the next wield, e.g. as restored */
  snap: boolean;
  /** A wall, closed door, or obstacle at the gun's height, within reach ahead: worked out each tick */
  armHit: boolean;
  /** Of those, an obstacle, whatever wall is behind it */
  obstacleHit: boolean;
  /** Drawn in from outside, e.g. jsh `aim` losing sight of whom it follows — see `drawIn` */
  drawnIn: boolean;
  /** Drawn in so, where whom it followed was last seen, on the ground: faced till seen again */
  seenAt: null | Geom.VectJson;
  /** The part held is past `pitchMaxRad`, so the arm is drawn in */
  steep: boolean;
  beam: Beam;
  /** Where they stood, faced, were turning to, and their target stood, when last cast — `null` is to cast again */
  cast: null | { x: number; z: number; ry: number; turnTo: number; tx: number; tz: number; target: null | string };
  casting: boolean;
  /** World seconds of the last cast */
  castSecs: number;
  /** World seconds at which their beam reached out, whilst it does */
  firedSecs: null | number;
  /** The arm is still easing onto where it points — see `glideArmAt` */
  gliding: boolean;
  /** Their right forearm, and the model it was found in */
  hand: null | { of: Npc["group"]; bone: THREE.Object3D };
  /** Where the lock hit, whilst its beam fades: held there */
  hitAt: null | THREE.Vector3;
  /** World seconds they stay drawn in until */
  holdUntil: number;
  /** What last drew it in, e.g. "a wall" — see `blockedBy` */
  heldBy: string;
  /** The stance they stood in before ours */
  idleBefore: null | AnimationClipKey;
  /** npcKey */
  key: string;
  /** Their phaser's look, rewritten each tick by `draw` */
  look: GunLook;
  /** A shotgun's rays as cast when it last fired, as `shotgunRays.angles`: each to a wall or shield, and its bounce */
  spread: null | (SpreadRay & { leg: null | Leg })[];
  /** A shotgun's rays once struck: each ending on whom it meets, its bounce only after it met no one. See `spreadOn` */
  spreadHit: null | SpreadRay[];
  /** Whom their shot met, by npcKey: each one's outcome, and whether it has landed. Reset as it fires */
  met: Map<string, { outcome: JshCli.ShotOutcome; landed: boolean }>;
  /** Their shot in flight, else `null` — see `Flight` */
  flight: null | Flight;
  /** Shots still in flight that a later one was fired over, oldest first */
  earlier?: Flight[];
  /** The aim at their target, kept: its bearing is rewritten each tick */
  lockAim: { at: number; rate: number; untilRest: boolean };
  /** World seconds a one-off shot is lowered by at the latest, whilst there is one */
  lowerAt: null | number;
  /** Metres their muzzle sits to one side of them, as last drawn — their facing allows for it */
  muzzleRight: number;
  /** Someone within reach of the arm, as last polled — see `armMeetsNpc` */
  npcHit: boolean;
  /** Their contact is due before the next poll, or they have far to turn, so the arm draws in quickly */
  npcSoon: boolean;
  /** Last drawn in by someone close, a wall or a turn, so by the draw-in, only as far as the room needs */
  drawsIn: boolean;
  /** Radians the gun last turned at the wrist — see `gunWrist` */
  wrist: number;
  /** Drawn in for a turn, see `drawInToTurn` */
  turnIn: boolean;
  /** This tick's `turnBearings`, whilst raised and not drawn in for the turn */
  turning: readonly number[];
  /** Where they stood and faced at the last gun-side probe, when, and whether a wall was close — see `wallAtGunSide` */
  sideProbe: { x: number; y: number; ry: number; secs: number; wall: boolean };
  /** Drawn in to the hip (`phaser_aim_draw_in`), from which it still aims and fires */
  hip: boolean;
  /** Drawn in to the hip, the gun would meet someone or a wall, as last polled: so it flips instead */
  hipHit: boolean;
  /** Reloading with the muzzle up, kept so till it is done */
  reloadUp: boolean;
  /** Where the left hand then holds the gun: scratch */
  reloadGrip?: number[];
  /** World seconds of that poll */
  npcPolledSecs: number;
  /** Their crouch level at that poll. A change clears the hits, so they come out without the hysteresis */
  polledCrouch: number;
  /** The aim we set, so we replace or clear only ours */
  ownAim: Npc["anim"]["face"]["aim"];
  /** The stance we stand them in */
  ownIdle: null | AnimationClipKey;
  /** We turned them sat, so we turn them back */
  ownTurn: boolean;
  /** Where they last pointed, on the ground: by `pointAt`, or lain, at whom they were on */
  pointAt: null | Geom.VectJson;
  /** The last cast along the arm */
  reach: ArmReach;
  /** A shield within reach ahead, that their phaser is not let through */
  shielded: boolean;
  /** The shot its lock is, decided as it locks on */
  shot: null | ArmShot;
  /** The last cast along the beam */
  sight: ArmSight;
  /** The lock already struck with, so one shot hits once */
  struck: null | BeamTarget;
  /** Whom they lock on to whilst armed and in sight, or a shot at no one */
  target: null | BeamTarget;
  /** Whom they point at without locking on, sat or lain — see `arm` */
  toward: null | string;
};

/** Within reach ahead of the arm, as last cast */
export type ArmReach = {
  /** The obstacles there, at any height */
  obstacles: JshCli.RaycastResult["obstacles"];
  /** A wall or closed door there */
  wallHit: boolean;
  /** Metres ahead along their gun's line the nearest such is, else `Infinity` */
  wallRoom: number;
};

/** Between the muzzle at full aim and their target's part, as last cast */
export type ArmSight = {
  /** The obstacles it crosses on the ground */
  across: JshCli.RaycastResult["obstacles"];
  /** Where the cast began */
  from: Geom.VectJson;
  /** Nothing between them and their target */
  inSight: boolean;
  /** Decor keys of the shields between them */
  shields: string[];
};

export type ArmShot = {
  to: NpcTarget;
  outcome: JshCli.ShotOutcome;
  /** Its line meeting no part of them, where it passes. It runs on to `past`, the wall beyond on the ground, once that is found */
  through: null | THREE.Vector3;
  past: null | Geom.VectJson;
  /** Whether something stops it at `past`: else it runs out, with no impact */
  pastHit?: boolean;
  /** Passing them, whom it meets beyond in turn, each with its outcome: ghosts, then whom it lands on. `null` until found */
  beyond: null | (NpcTarget & { part: string; outcome: JshCli.ShotOutcome })[];
  /** A shotgun's spread still being cast as it fires: it waits for it */
  spreading: boolean;
  /** An avoidable shot's doors along its line, from its muzzle — see `strikeTested` */
  doors?: null | ShotDoors;
  /** The rooms along its line, from its muzzle — see `Flight.rooms` */
  rooms?: null | ShotRooms;
};

/**
 * A shot travelling at `speed` metres a game second, its front `dist` metres from where it left, `from`, along to `end`.
 * What it meets lands as the front passes it. Both ends are fixed as it leaves and strikes, whatever the shooter does
 */
export type Flight = {
  to: BeamTarget;
  from: THREE.Vector3;
  end: null | THREE.Vector3;
  dist: number;
  speed: number;
  landings: { dist: number; land: () => void }[];
  /** Metres to the furthest thing it lands */
  far: number;
  /** Metres its tail is behind its front */
  trail: number;
  /** Whom it met: their `met` as it left, which their next shot replaces */
  met?: ArmEntry["met"];
  /** A shotgun's rays once struck, kept as it is fired over — see `ArmEntry.spreadHit` */
  spread?: null | SpreadRay[];
  /** Cast on past a door that opened as it got there: they keep hold of their target meanwhile — see `extendShot` */
  hold?: boolean;
  /** The rooms along it, by slot, and metres along it to where each begins: it fades with each — see `roomsOn` */
  rooms?: null | { slot: number; from: number }[];
};

/** Metres of a stood npc's gun in their aim's frame: ahead to the elbow and muzzle, and to their right */
type GunAt = { from: number; ahead: number; right: number };

/** A segment on the ground: `x0, z0, x1, z1` */
export type Seg = [number, number, number, number];

/** Their gun's muzzle in world space, written to `out`: `null` with no forearm to hold it */
export function tipOf(npc: Npc, arm: ArmEntry, out: THREE.Vector3) {
  const hand = handOf(npc, arm);
  hand?.updateWorldMatrix(true, false); // else a frame stale: the frameloop is on demand
  return hand?.localToWorld(out.copy(muzzle)) ?? null;
}

/** Where a shot passing them ends: on through them to the wall, floor or ceiling beyond. `null` for any other shot */
export function shotPast(arm: ArmEntry, from: THREE.Vector3, out: THREE.Vector3) {
  const { shot } = arm;
  if (shot === null || shot.through === null || shot.to !== arm.beam.to) return null;
  const { through, past } = shot;
  const run = Math.max(Math.hypot(through.x - from.x, through.z - from.z), 1e-3);
  let s =
    past === null
      ? 1 + wieldConfig.passStub / run // not found yet
      : Math.max(1, Math.hypot(past.x - from.x, past.y - from.z) / run);
  if (through.y < from.y)
    s = Math.min(s, from.y / (from.y - through.y)); // the floor first
  else if (through.y > from.y) s = Math.min(s, Math.max(1, (wallHeight - from.y) / (through.y - from.y))); // or the ceiling
  return out.lerpVectors(from, through, s);
}

/** Their gun's height at full aim, stood or crouched */
export const gunY = (npc: Npc, arm: undefined | ArmEntry) =>
  npc.anim.headHeight.y - wieldConfig.gunBelowHead - heldInOf(arm).lower;

/** The underside of their gun raised, its hand and body hanging below its line. By default as low as they are crouching to */
export function gunUnderside(
  { anim: { headHeight } }: Npc,
  arm: undefined | ArmEntry,
  headY = Math.min(headHeight.y, headHeight.goal),
) {
  return headY - wieldConfig.gunBelowHead - heldInOf(arm).lower - wieldConfig.gunDrop;
}

/** Whether their raised gun passes over an obstacle `dist` off with its `top` there. Held in, only its barrel is far out */
export function gunClears(npc: Npc, arm: ArmEntry, { top, dist }: { top: number; dist: number }, headY?: number) {
  const { gunClear, gunDrop, heldIn } = wieldConfig;
  const barrel = heldInGoal(arm) === 1 && dist > heldIn.barrelFrom;
  return gunUnderside(npc, arm, headY) + (barrel ? gunDrop - heldIn.barrelDrop : 0) >= top + gunClear;
}

/** The line between their shoulder joints on the ground, as last drawn: else `null` without both bones */
export function shouldersOf(npc: Npc): null | Seg {
  const l = npc.anim.upperOf("left").bones[0]?.bone.matrixWorld.elements;
  const r = npc.anim.upperOf("right").bones[0]?.bone.matrixWorld.elements;
  return l === undefined || r === undefined ? null : [l[12], l[14], r[12], r[14]];
}

/**
 * Their gun at full aim, on the ground. Stood, from the elbow to the muzzle.
 * Else `reach` from their right shoulder, which lain is far from their middle
 */
export function gunLine(npc: Npc, arm: ArmEntry, at: GunAt = wieldConfig.gun, ry = armBearingOf(npc, arm)): Seg {
  const [fx, fz] = [-Math.sin(ry), -Math.cos(ry)];
  if (npc.anim.posture === "stand") {
    const { ahead, from, right } = at;
    /** At the hip every gun is as far in */
    const nearer = at === wieldConfig.hip ? 0 : heldInOf(arm).nearer;
    const lean = leanOf(npc);
    const [x, z] = [npc.position.x - fz * right + fx * lean, npc.position.z + fx * right + fz * lean];
    /** Pitched, the arm reaches less far across the ground */
    const cos = at === wieldConfig.hip ? 1 : Math.cos(arm.pitch ?? 0);
    const to = (ahead - nearer + gunExtraOf(arm)) * cos;
    const elbow = Math.max(0, from - nearer) * cos;
    return [x + fx * elbow, z + fz * elbow, x + fx * to, z + fz * to];
  }
  const { x, z } = npc.anim.upper.bones[0]?.bone.getWorldPosition(tmpShoulder) ?? npc.position;
  const to = wieldConfig.reach + gunExtraOf(arm);
  return [x, z, x + fx * to, z + fz * to];
}

/** Stood, their aim's line from the muzzle at full aim, raised or still coming down: as `aimOf`, armed or not */
export function holdLineOf(npc: Npc, arm: ArmEntry, out: THREE.Ray) {
  const [ax, az, x, z] = gunLine(npc, arm);
  const bearing = geomService.getThreeRotationY(z - az, x - ax);
  const at = pitchedMuzzle(npc, arm, tmpPitched);
  return aimToRay({ from: { x: at.x, y: at.z }, bearing, y: at.y, pitch: arm.pitch ?? 0 }, out);
}

/** Stood, the line from their shoulder to the muzzle at full aim, on the ground: what a pitch turns about */
export function shoulderLine(npc: Npc, arm: ArmEntry) {
  return gunLine(npc, arm, shoulderGun);
}

/** Stood, the muzzle at full aim pitched about their shoulder, so it stays in reach */
export function pitchedMuzzle(npc: Npc, arm: ArmEntry, out: THREE.Vector3) {
  const [sx, sz, x, z] = shoulderLine(npc, arm);
  return out.set(x, gunY(npc, arm) + Math.hypot(x - sx, z - sz) * Math.tan(arm.pitch ?? 0), z);
}

/** Metres further ahead their gun is than stood still, as they lean crouched or running */
export const leanOf = ({ anim }: Npc) =>
  anim.crouchLevel === 0 && anim.running ? wieldConfig.runLean : wieldConfig.crouchLean[anim.crouchLevel];

/** Metres their gun reaches past the phaser's muzzle */
export const gunExtraOf = (arm: ArmEntry) => kindReach(arm.look.kind) * npcScale;

/** Metres `lower` and `nearer` than at arm's length their gun is aimed, stood or crouched, eased by `share` */
export function heldInOf(arm: undefined | ArmEntry) {
  const share = eased(arm?.heldIn ?? heldInGoal(arm));
  return { lower: wieldConfig.heldIn.lower * share, nearer: wieldConfig.heldIn.nearer * share, share };
}

/** `1` if their gun is one held in, else `0` */
const heldInGoal = (arm: undefined | ArmEntry) =>
  arm?.look !== undefined && wieldConfig.heldIn.kinds.includes(arm.look.kind) ? 1 : 0;

/** Eases `heldIn` to their gun's, at once unless raised. Returns whether it is on its way */
export function tickHeldIn(arm: ArmEntry, delta: number) {
  const goal = heldInGoal(arm);
  const was = arm.heldIn ?? goal;
  const step = (arm.hold?.weight ?? 0) === 0 ? 1 : delta / wieldConfig.heldIn.secs;
  arm.heldIn = was + THREE.MathUtils.clamp(goal - was, -step, step);
  return arm.heldIn !== goal;
}

/** How far `phaser_aim_draw_in` draws in just to match their gun at full aim */
export const leastDrawOf = (arm: ArmEntry) => drawOf(wieldConfig.drawAhead[0] - heldInOf(arm).nearer);

/** Metres their gun is wider than the phaser either side */
export const gunWiderOf = (arm: ArmEntry) => kindWidth(arm.look.kind) * npcScale;

/** Their muzzle at full aim, on the ground */
export function muzzleAt(npc: Npc, arm: ArmEntry): Geom.VectJson {
  const [, , x, y] = gunLine(npc, arm);
  return { x, y };
}

/** Where the beam from `tip` to `end` first meets an obstacle it crosses, short of the part's own depth: else `null` */
export function acrossStop(arm: ArmEntry, tip: THREE.Vector3, end: THREE.Vector3, out: THREE.Vector3) {
  const run = Math.hypot(end.x - tip.x, end.z - tip.z) || 1e-6;
  const last = 1 - wieldConfig.partDepth / Math.max(run, wieldConfig.partDepth);
  // measured from where the cast began: the tip moves, e.g. as the arm comes down
  const { across, from } = arm.sight;
  const on = ((tip.x - from.x) * (end.x - tip.x) + (tip.z - from.y) * (end.z - tip.z)) / run;
  let first = last;
  for (const { dist, leave, top, bottom } of across) {
    const [t0, t1] = [Math.max(0, (dist - on) / run), Math.min((leave - on) / run, first)];
    if (t0 >= t1) continue;
    const [h0, h1] = [tip.y + (end.y - tip.y) * t0, tip.y + (end.y - tip.y) * t1];
    if (Math.max(h0, h1) < bottom || Math.min(h0, h1) > top) continue;
    // in at its side, else down through its top or up through its underside
    first = h0 >= bottom && h0 <= top ? t0 : t0 + ((t1 - t0) * ((h0 > top ? top : bottom) - h0)) / (h1 - h0);
  }
  return first === last ? null : out.lerpVectors(tip, end, first);
}

/** Metres from `(px, pz)` to the segment `s` */
export function toSeg(px: number, pz: number, s: Seg) {
  const [dx, dz] = [s[2] - s[0], s[3] - s[1]];
  const t = THREE.MathUtils.clamp(((px - s[0]) * dx + (pz - s[1]) * dz) / (dx * dx + dz * dz || 1), 0, 1);
  return Math.hypot(px - s[0] - t * dx, pz - s[1] - t * dz);
}

/** Metres between two segments: zero when they cross */
export function segsApart(a: Seg, b: Seg) {
  const side = (px: number, pz: number, s: Seg) => Math.sign((s[2] - s[0]) * (pz - s[1]) - (s[3] - s[1]) * (px - s[0]));
  if (side(a[0], a[1], b) !== side(a[2], a[3], b) && side(b[0], b[1], a) !== side(b[2], b[3], a)) return 0;
  return Math.min(toSeg(a[0], a[1], b), toSeg(a[2], a[3], b), toSeg(b[0], b[1], a), toSeg(b[2], b[3], a));
}

/** Where the ray from `(ox, oz)` along unit `(fx, fz)` comes within `r` of `s`, and where it leaves: else `null` */
export function rayNearSeg(ox: number, oz: number, fx: number, fz: number, s: Seg, r: number): null | [number, number] {
  // in the ray's frame: `x` along it, `y` across
  const [ax, ay] = [(s[0] - ox) * fx + (s[1] - oz) * fz, (s[1] - oz) * fx - (s[0] - ox) * fz];
  const [bx, by] = [(s[2] - ox) * fx + (s[3] - oz) * fz, (s[3] - oz) * fx - (s[2] - ox) * fz];
  let [lo, hi] = [Infinity, -Infinity];
  const take = (x0: number, x1: number) => void ([lo, hi] = [Math.min(lo, x0), Math.max(hi, x1)]);
  /** Round an end */
  const end = (x: number, y: number) => {
    if (Math.abs(y) <= r) take(x - Math.sqrt(r * r - y * y), x + Math.sqrt(r * r - y * y));
  };
  end(ax, ay);
  end(bx, by);
  // its sides, `r` either side of it
  const [dx, dy] = [bx - ax, by - ay];
  const len = Math.hypot(dx, dy);
  if (dy !== 0)
    for (const k of [r, -r]) {
      const t = -(ay + (dx * k) / len) / dy;
      const x = ax - (dy * k) / len + t * dx;
      if (t >= 0 && t <= 1) take(x, x);
    }
  return lo === Infinity ? null : [lo, hi];
}

/** How far drawn in, `0` to `1`, keeps their muzzle within `ahead` of them: by `drawAhead` */
export function drawOf(ahead: number) {
  const a = wieldConfig.drawAhead;
  if (ahead >= a[0]) return 0;
  for (let i = 1; i < a.length; i++)
    if (ahead >= a[i]) return (i - 1 + (a[i - 1] - ahead) / (a[i - 1] - a[i])) / (a.length - 1);
  return 1;
}

/** Whether their last cast was made as things stand: they, and their target, where they were then */
export function isCastCurrent(arm: ArmEntry, npc: Npc, target: undefined | Npc) {
  const { cast } = arm;
  if (cast === null || cast.target !== (target?.key ?? null)) return false;
  const near = (ax: number, az: number, bx: number, bz: number) =>
    Math.hypot(ax - bx, az - bz) <= wieldConfig.recastMoved;
  const [tx, tz] = target === undefined ? [0, 0] : [target.position.x, target.position.z];
  return (
    near(cast.x, cast.z, npc.position.x, npc.position.z) &&
    Math.abs(deltaAngle(cast.ry, armBearingOf(npc, arm))) <= wieldConfig.recastTurned &&
    near(cast.tx, cast.tz, tx, tz)
  );
}

/** The obstacles the rays passed, each once, where a ray first met it */
export function distinctObstacles(rays: { obstacles: JshCli.RaycastResult["obstacles"] }[]) {
  const byKey = new Map<string, JshCli.RaycastResult["obstacles"][number]>();
  for (const { obstacles } of rays)
    for (const o of obstacles) {
      const key = `${o.gmId} ${o.obstacleId}`;
      if (o.dist < (byKey.get(key)?.dist ?? Infinity)) byKey.set(key, o);
    }
  return [...byKey.values()];
}

/**
 * Lines to where their arm ends at arm's length at bearing `at`, on the ground, led by their velocity: from their middle,
 * and stood, from beside them along the gun, then to its outer side. The others pass either side of a thin wall by a door
 */
export function armEnds(
  npc: Npc,
  arm: ArmEntry,
  at = armBearingOf(npc, arm),
): { from: Geom.VectJson; to: Geom.VectJson; at: number }[] {
  const [fx, fz] = [-Math.sin(at), -Math.cos(at)];
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const { armWidth, leadSecs, reach } = wieldConfig;
  const nearer = npc.anim.posture === "stand" ? wieldConfig.heldIn.nearer * heldInGoal(arm) : 0;
  const far = reach - nearer + leanOf(npc) + gunExtraOf(arm);
  const [x, z] = [npc.position.x + vx * leadSecs + fx * far, npc.position.z + vz * leadSecs + fz * far];
  const from = npc.point;
  if (npc.anim.posture !== "stand") return [{ from, to: { x, y: z }, at }];
  const side = wieldConfig.gun.right;
  const beside = { x: from.x - fz * side, y: from.y + fx * side };
  return [
    { from, to: { x, y: z }, at },
    ...[side, side + armWidth].map((right) => ({ from: beside, to: { x: x - fz * right, y: z + fx * right }, at })),
  ];
}

/**
 * Sets `arm.armHit` and `arm.obstacleHit` from the last cast, by how they stand now, so a crouch draws in at once.
 * Returns whether a raise or lower would swing the gun through one, between the hand at rest and the gun raised
 */
export function meetObstacles(npc: Npc, arm: ArmEntry) {
  arm.armHit = arm.reach.wallHit;
  arm.obstacleHit = false;
  // sat or lain, obstacles are what they sit or lie at
  if (npc.anim.posture !== "stand") return false;
  /** Stood or crouched, the gun's height */
  const atGun = gunY(npc, arm);
  let swingHit = false;
  for (const obstacle of arm.reach.obstacles) {
    const { top, bottom } = obstacle;
    if (atGun > bottom - wieldConfig.gunClear && !gunClears(npc, arm, obstacle)) arm.armHit = arm.obstacleHit = true;
    if (top > atGun - wieldConfig.restBelowGun && bottom < atGun) swingHit = true;
  }
  return swingHit;
}

/** The way they aim: turned sat, or ahead of how they lie */
export const aimBearingOf = (npc: Npc) => npc.anim.aimBearing() ?? npc.rotation.y;

/** The way their arm points: lain, anywhere in their pose's arc, so at `armAt` whilst it aims by it */
export const armBearingOf = (npc: Npc, arm: ArmEntry) =>
  arm.armAim?.at === arm.armAt ? npc.anim.bearingOf({ x: arm.armAt.x, y: arm.armAt.z }) : aimBearingOf(npc);

/** The bearings their arm sweeps through as they turn, to their aim, look or way: none if they are not */
export function turnBearings(npc: Npc, arm: ArmEntry): readonly number[] {
  const turn = turnLeft(npc);
  const { turnStepRad, turnSteps } = wieldConfig;
  const steps = Math.min(turnSteps, Math.round(Math.abs(turn) / turnStepRad));
  if (steps === 0) return noBearings;
  const from = armBearingOf(npc, arm);
  return Array.from({ length: steps }, (_, i) => from + (turn * (i + 1)) / steps);
}

/** Radians they have left to turn, stood. A held aim (`rate` 0) never turns them. Strafing, only an aim does */
export function turnLeft({ anim, rotation }: Npc) {
  const { aim, turn, rate, target } = anim.face;
  if (anim.posture !== "stand" || (turn === null && (aim ?? { rate }).rate === 0)) return 0;
  const to = turn !== null ? turn.start + turn.diff : aim !== null ? anim.bearingOf(aim.at) : target;
  return deltaAngle(rotation.y, to);
}

/** Not turning: one list, so none is made each tick */
export const noBearings: readonly number[] = [];

/**
 * Where one sat or lain points their arm: at `on`'s part or chest whilst in reach. Else ahead the way they aim, at the
 * height of their head. Lain, as near `arm.pointAt` as their pose aims
 */
export function armAimAt(npc: Npc, arm: ArmEntry, on: undefined | Npc, inReach: boolean, out: THREE.Vector3) {
  if (on !== undefined && inReach === true) return bodyPartPoint(on, arm.target?.part ?? "chest", out);
  const { anim } = npc;
  const ry =
    (anim.posture === "lie" && arm.pointAt !== null ? anim.lieAimBearing(arm.pointAt) : null) ?? aimBearingOf(npc);
  const { x, y, z } = npc.position;
  const ahead = wieldConfig.aimAhead;
  return out.set(
    x - Math.sin(ry) * ahead,
    y + npc.anim.headHeight.y + ahead * Math.tan(arm.pitch ?? 0),
    z - Math.cos(ry) * ahead,
  );
}

/** Eases `arm.armAt` to `want` over `delta` seconds. Newly aimed by it, from where the gun points now. Arrived, it is `want` */
export function glideArmAt(npc: Npc, arm: ArmEntry, want: THREE.Vector3, delta: number) {
  const hand = arm.armAim?.at === arm.armAt ? null : handOf(npc, arm);
  if (hand !== null) {
    hand.updateWorldMatrix(true, false);
    const tip = hand.localToWorld(tmpTip.copy(muzzle));
    const along = tmpAlong.set(0, -1, 0).transformDirection(hand.matrixWorld);
    arm.armAt.copy(tip).addScaledVector(along, tip.distanceTo(want));
  }
  arm.armAt.lerp(want, 1 - Math.exp(-delta / wieldConfig.armGlideSecs));
  const distSq = arm.armAt.distanceToSquared(want);
  arm.gliding = Math.sqrt(distSq) > Math.tan(wieldConfig.armAimedRad) * want.distanceTo(npc.position);
  if (distSq < 1e-6) arm.armAt.copy(want);
  return arm.armAt;
}

/** The facing that lines `at` up, not on `npc`, but on a line `right` metres to their side */
export function bearingPast(npc: Npc, at: Geom.VectJson, right: number) {
  const [dx, dz] = [at.x - npc.position.x, at.y - npc.position.z];
  const turn = Math.asin(THREE.MathUtils.clamp(right / Math.hypot(dx, dz), -0.5, 0.5));
  return npc.anim.bearingOf(at) + turn;
}

/** Whether their muzzle's line passes within `lockRad` of where it locks on: always, on no one */
export function onLine(npc: Npc, arm: ArmEntry, target: undefined | Npc) {
  if (target === undefined) return true; // a shot at no one is cast along their aim
  const [ax, az, x, z] = gunLine(npc, arm);
  // sat or lain, along the arm to where it points, as `aimOf`
  const [tx, tz] = arm.armAim?.at === arm.armAt ? [arm.armAt.x, arm.armAt.z] : [x, z];
  const at = lockPoint(target, arm);
  // at the hip, from the gun in hand: someone that close is behind the muzzle at full aim
  const tip = arm.hip === true ? tipOf(npc, arm, tmpTip) : null;
  const [ox, oz] = tip === null ? [x, z] : [tip.x, tip.z];
  const off = deltaAngle(
    geomService.getThreeRotationY(tz - az, tx - ax),
    geomService.getThreeRotationY(at.y - oz, at.x - ox),
  );
  return Math.abs(off) < wieldConfig.lockRad;
}

/** The part locked on to, on the ground: their middle for none */
export function lockPoint(target: Npc, arm: ArmEntry) {
  const { x, z } = targetPoint(target, arm.target, tmpLock);
  return Object.assign(tmpLockAt, { x, y: z });
}

export const wieldConfig = {
  /** Metres ahead a wall or closed door blocks — just past the gun at arm's length, so it is drawn in in time */
  reach: 0.75,
  /** Seconds of their velocity a wall is looked for ahead of, so the arm is drawn in before it gets there */
  leadSecs: 0.3,
  /** Metres the gun is below their head's pivot at full aim, stood or crouched */
  gunBelowHead: 0.07,
  /** Metres the gun must clear an obstacle by, above or below */
  gunClear: 0.05,
  /** Metres the hand and the gun's body hang below the gun's line, as an obstacle's top must clear */
  gunDrop: 0.12,
  /** Metres the hand hangs at rest below the gun raised, which a raise or lower swings between */
  restBelowGun: 0.5,
  /** Metres from the arm's line to its side, gun included, that someone within reach must keep clear of */
  armWidth: 0.1,
  /** Metres a still body must keep from the gun's line: the gun's half-width, as drawn */
  gunWidth: 0.04,
  /** Metres a gun drawn in part-way swings out sideways, which the draw's room allows for */
  drawSwing: 0.03,
  /** Metres round the line between a standing body's shoulder joints, which the arm must miss */
  bodyRadius: 0.15,
  /** Metres from a still body's shoulders' line to its back or chest, or its arms hanging ahead */
  torsoDepth: 0.1,
  /** Metres apart the samples along someone's path are, at most `pathSteps` of them */
  pathStepM: 0.1,
  pathSteps: 8,
  /** Radians apart the bearings tested whilst turning, at most `turnSteps` of them: a body never slips between */
  turnStepRad: 0.25,
  turnSteps: 4,
  /** Metres of a body part before its middle, in which nothing hides it: e.g. a thigh on its seat */
  partDepth: 0.12,
  /** Metres of a stood npc's gun at full aim, in their aim's frame: ahead to the elbow and muzzle, and to their right */
  gun: { from: 0.32, ahead: 0.75, right: 0.19 },
  /** Guns held in from arm's length: metres `lower`, so the elbow bends, which brings them about `nearer`. Eased over `secs` */
  heldIn: {
    kinds: ["smg", "shotgun", "rifle", "lightning"] as GunKind[],
    ...{ lower: 0.14, nearer: 0.15, secs: 0.2 },
    /** Metres ahead only the barrel reaches past, both hands within `0.57`, and how far it hangs below the gun's line */
    ...{ barrelFrom: 0.65, barrelDrop: 0.04 },
  },
  /** Metres further ahead their gun is, by crouch level. A half crouch leans them forward */
  crouchLean: [0, 0.24, 0.04],
  /** As `crouchLean`, at a run: their shoulder is 0.18 to 0.27 ahead over a stride */
  runLean: 0.24,
  /** Metres ahead their muzzle reaches stood, drawn in by `0` to `1` (`phaser_aim_draw_in`), evenly spaced */
  drawAhead: [0.78, 0.7, 0.51, 0.38, 0.17],
  /** As `gun`, drawn in to the hip (`phaser_aim_draw_in`) */
  hip: { from: 0, ahead: 0.3, right: 0.19 },
  /** Metres ahead one sat or lain points with nobody to aim at */
  aimAhead: 5,
  /** The phaser's muzzle, which every gun's reach is measured past, off the right forearm — its `+x` is up whilst aiming — in model units */
  beamFrom: muzzleOf("phaser"),
  /** How far down the forearm the hand holds it, which it fades into and out of — model units */
  grip: 0.29,
  fadeSecs: 0.3,
  /** Sat, the gun shrinks into the hand over the last of the arm's way down, as this much of its blend */
  handBlend: 0.25,
  /** Seconds the arm takes to swing most of the way onto a new point, sat or lain — see `glideArmAt` */
  armGlideSecs: 0.15,
  /** Radians off where it is headed the arm counts as aimed, though it eases on — see `glideArmAt` */
  armAimedRad: Math.PI / 60,
  /** Radians a detent tilts it, and seconds it eases there over */
  tiltRad: (8 * Math.PI) / 180,
  tiltSecs: 0.12,
  /** Seconds a held aim leads its target's motion by, as the facing eases (`lockAim.rate`): so it keeps up */
  aimLeadSecs: 0.2,
  /** Radians of pitch past which the arm aims fully along it: level, the pose's own */
  pitchFullRad: 0.02,
  /** Radians up or down a held aim pitches at most: a part further, e.g. someone close and crouched, draws the arm in */
  pitchMaxRad: (40 * Math.PI) / 180,
  /** Radians off a part an aim at it, not held, is let go of. Or after `aimSecs` */
  aimedRad: 0.005,
  /** Radians off its aim a body may face and still stand still: a tracking aim's sway */
  settledRad: 0.03,
  /** Radians the muzzle's line may pass off whom it locks on to */
  lockRad: 0.06,
  aimSecs: 1.5,
  /** Metres a miss looks along for a wall, and runs on past them until it finds one */
  passMax: 12,
  passStub: 1,
  /** An avoidable shot: metres a second anyone may move into its way, and metres round their middle their parts reach */
  avoidSpeed: 4,
  avoidReach: 0.5,
  /** Seconds a shot lasts, before they let go of their target */
  fireSecs: 1.5,
  /** Metres a shot at no one reaches at most: a geomorph's width (1200 sgu) */
  alongMax: 30,
  /** Metres up a shotgun's rays are cast at, wanting an aim */
  castY: 1,
  /** Seconds a one-off shot may take before it is lowered regardless, e.g. never in sight */
  onceSecs: 4,
  /** Seconds the hand takes to the hip on a stow or draw (`phaser_holster`), and as long back */
  holsterSecs: 0.3,
  /** Radians about the right forearm between an arm at rest and the pose's — see `gunRoll` */
  restRoll: Math.PI / 2,
  /** Radians the gun turns at the wrist in `phaser_aim_avoid_out`, so its barrel stands upright seen from behind */
  outWristRad: THREE.MathUtils.degToRad(13),
  /** Metres of navmesh to their right under which a flip plays the original: the out one reaches 0.1m past its edge */
  outRoomM: 0.15,
  /** Seconds they stay drawn in at least — longer whilst something stays in reach */
  holdSecs: 0.5,
  drawInSecs: 0.3,
  /** Seconds to draw in crouched: the gun drops with them, and is nearer what it meets */
  quickDrawInSecs: 0.12,
  /** Seconds to draw in by a wall, door or obstacle: the gun may be in it already */
  wallDrawInSecs: 0.11,
  /** An arm put at rest at once, e.g. on a respawn */
  snapSecs: 0.01,
  /** Seconds the arm takes to come down, rested lain */
  lainLowerSecs: 0.8,
  /** Seconds back out to the aim, once clear */
  drawOutSecs: 0.2,
  /** Seconds between raycasts at most, and only once they, their target or a door has changed */
  sampleSecs: 0.1,
  /** Seconds between looks for someone in the way of an npc's arm, sat or lain: the player's are `sampleSecs` apart */
  npcPollSecs: 0.3,
  /** Metres moved, or radians turned, that call for another raycast */
  recastMoved: 0.05,
  recastTurned: 0.05,
} as const;

/** As `wieldConfig.gun`, from their shoulder */
const shoulderGun = { ...wieldConfig.gun, from: 0 };

/**
 * Their phaser's clips as they stand, sit or lie: the pose they aim with, and the one drawn in to whenever the arm
 * would touch someone or something. See `poseConfig.poses.aim`
 */
export function aimClips(posture: NpcAnimation["posture"]) {
  return aimClipsBy[posture];
}

/** Each posture's, made once: the table changes only on a hot reload, which runs this module again */
const aimClipsBy = Object.fromEntries(
  (["stand", "sit", "lie"] as const).map((posture) => {
    const entry: PoseEntry = poseConfig.poses.aim;
    const { upper, avoid } = posture === "stand" ? entry : (entry[posture] ?? entry);
    return [posture, { pose: upper, avoid: avoid ?? upper }];
  }),
) as Record<NpcAnimation["posture"], { pose: AnimationClipKey; avoid: AnimationClipKey }>;

/** The arm's next pose towards `goal`, never straight between rest and the aim: by `avoid`, and on once that is in */
export function byAvoid(
  goal: null | AnimationClipKey,
  shown: null | AnimationClipKey,
  settled: boolean,
  { pose, avoid }: ReturnType<typeof aimClips>,
) {
  const crossing = goal !== shown && goal !== avoid && (shown === null || shown === pose);
  return crossing || (shown === avoid && settled === false) ? avoid : goal;
}

/** Lowers it, forgetting whom it was on or pointed at: raised again, it is on nobody. `true` if it was raised */
export function lower(arm: ArmEntry) {
  const raised = arm.armed;
  Object.assign(arm, {
    armed: false,
    target: null,
    toward: null,
    pointAt: null,
    tilt: 0,
    aimAt: null,
    pitchAt: null,
    drawnIn: false,
    seenAt: null,
    steep: false,
    npcSoon: false,
    drawsIn: false,
    turnIn: false,
    hip: false,
    hipHit: false,
    reloadUp: false,
  });
  return raised;
}

/** Faded right out, mid-teleport: in their hand until then, and again as they fade back in */
export const leaving = (npc: Npc) => npc.colorScale.value === 0;

/** Ours to clear, in any posture: never another's upper pose e.g. psi's hands */
export const isGunPose = (key: null | string) => key !== null && gunPoses.has(key);

/** Reloading, both arms at the gun */
export const isReloadPose = (key: null | string) => key !== null && reloadPoses.has(key);
const reloadPoses = new Set<string>(Object.values(reloadConfig.clips));

/** Where the left hand holds the gun, a share `t` through a muzzle-up reload, and whether it is `on` it. From `grip` and back to it */
export function reloadHand(hands: 1 | 2, t: number, grip: readonly number[], out: number[]) {
  const { away, back, at } = reloadConfig.hand[hands];
  let [from, a]: readonly [number, readonly number[]] = [0, grip];
  let [to, b]: readonly [number, readonly number[]] = [1, grip];
  for (const [when, place] of at) {
    if (when > t) {
      [to, b] = [when, place];
      break;
    }
    [from, a] = [when, place];
  }
  const s = THREE.MathUtils.smoothstep(t, from, to);
  for (let i = 0; i < 3; i++) out[i] = a[i] + (b[i] - a[i]) * s;
  return { on: t < away || t > back, grip: out };
}

/** Every posture's aim clips, and the reloads */
const gunPoses = new Set<string>([
  ...(["stand", "sit", "lie"] as const).flatMap((p) => Object.values(aimClips(p))),
  ...reloadPoses,
]);

/** Their right forearm, found once per model: by name it is a search of their whole skeleton */
export function handOf(npc: Npc, arm: ArmEntry) {
  if (arm.hand?.of !== npc.group) {
    const bone = npc.group?.getObjectByName("rightforearm");
    arm.hand = bone === undefined ? null : { of: npc.group, bone };
  }
  return arm.hand?.bone ?? null;
}

/**
 * Radians to roll the gun back about the forearm, which is rolled a quarter turn in our pose alone: undone by
 * however much it is NOT, so the gun never turns about its barrel as the arm comes up or down
 */
export function gunRoll(npc: Npc, hand: THREE.Object3D) {
  const { upper } = npc.anim;
  const { restRoll } = wieldConfig;
  // drawn in, by the blend instead
  if (upper.key === aimClips(npc.anim.posture).avoid) return (1 - eased(upper.blend)) * restRoll;
  const twist = 2 * Math.atan2(hand.quaternion.y, hand.quaternion.w);
  return THREE.MathUtils.clamp(restRoll - Math.abs(deltaAngle(0, twist)), 0, restRoll);
}

/** Radians to turn the gun about its grip and its `x`: eased in with `phaser_aim_avoid_out`, and out as the arm swaps away */
export function gunWrist(npc: Npc, arm: ArmEntry) {
  const { upper } = npc.anim;
  const { avoid } = aimClips(npc.anim.posture);
  const out = upper.key === avoid && npc.clips[avoid].name === "phaser_aim_avoid_out";
  const { outWristRad } = wieldConfig;
  return (arm.wrist = out
    ? outWristRad * eased(upper.blend) * eased(upper.swap)
    : Math.min(arm.wrist, outWristRad * (1 - eased(upper.swap))));
}

/** A wall within `outRoomM` at their right, the gun's side. Probed once a poll, and only once they move or turn */
export function wallAtGunSide(npc: Npc, arm: ArmEntry, secs: number, player: boolean) {
  const { outRoomM, recastMoved, sampleSecs, npcPollSecs } = wieldConfig;
  const p = (arm.sideProbe ??= { x: NaN, y: NaN, ry: NaN, secs: -Infinity, wall: false }); // undefined from before hmr
  if (secs - p.secs < (player ? sampleSecs : npcPollSecs)) return p.wall;
  p.secs = secs;
  const { point, rotation } = npc;
  const still = Math.hypot(point.x - p.x, point.y - p.y) < recastMoved;
  if (still && Math.abs(deltaAngle(p.ry, rotation.y)) < recastMoved) return p.wall;
  const wall = npc.anim.roomBy("right", outRoomM) < outRoomM;
  return Object.assign(p, { x: point.x, y: point.y, ry: rotation.y, wall }).wall;
}

export const muzzle = new THREE.Vector3(...wieldConfig.beamFrom);

/** The bones a shot may meet: those of a hit region */
export const hitBones = Object.keys(hitConfig.region);

const tmpShoulder = new THREE.Vector3();
const tmpPitched = new THREE.Vector3();
const tmpLock = new THREE.Vector3();
const tmpLockAt = { x: 0, y: 0 };
const tmpTip = new THREE.Vector3();
const tmpAlong = new THREE.Vector3();
