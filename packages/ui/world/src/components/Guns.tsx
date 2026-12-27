import { useStateRef } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { hashText } from "@npc-cli/util/legacy/generic";
import { deltaAngle } from "maath/misc";
import { useContext, useEffect } from "react";
import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import {
  type AmmoKind,
  decorCuboidHeight,
  floorItemAbove,
  gunConfig,
  gunForce,
  gunLooks,
  inventoryConfig,
  wallHeight,
  wallOutset,
} from "../const.env";
import { deathConfig, lieAim, npcScale, poseConfig, upperFadeSecs } from "../const.npc";
import { aimToRay, alongAim } from "../service/aim-target";
import { boxBody } from "../service/corpse-body";
import { eased } from "../service/fade";
import { createGunUniforms, type GunUniforms } from "../service/gun.shader";
import {
  type ArmEntry,
  type ArmReach,
  type ArmShot,
  type ArmSight,
  acrossStop,
  aimClips,
  armAimAt,
  armBearingOf,
  armEnds,
  bearingPast,
  byAvoid,
  distinctObstacles,
  drawOf,
  type Flight,
  facingOf,
  glideArmAt,
  gunExtraOf,
  gunLine,
  gunRoll,
  gunWiderOf,
  gunWrist,
  gunY,
  handOf,
  heldAim,
  hitBones,
  holdLineOf,
  isCastCurrent,
  isGunPose,
  leaving,
  lockPoint,
  lower,
  meetObstacles,
  muzzle,
  muzzleAt,
  onLine,
  pitchedMuzzle,
  rayNearSeg,
  type Seg,
  segsApart,
  shotPast,
  shoulderLine,
  shouldersOf,
  type Tilt,
  tipOf,
  turnBearings,
  wallAtGunSide,
  wieldConfig,
} from "../service/gun-arm";
import {
  advanceBeam,
  type BeamTarget,
  beamEnd,
  bodyPart,
  bodyPartPoint,
  createBeam,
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
  targetPoint,
} from "../service/gun-beam";
import { type BeamResources, beamNodes, createBeamResources, MAX_BEAM_SEGMENTS } from "../service/gun-beam.shader";
import {
  createFlashResources,
  type FlashResources,
  flashConfig,
  flashLooks,
  flashNodes,
  MAX_FLASHES,
} from "../service/gun-flash.shader";
import {
  createImpactResources,
  type ImpactResources,
  impactNodes,
  impactShaderConfig,
  impactSize,
  MAX_IMPACTS,
} from "../service/gun-impact.shader";
import {
  type BeamSegment,
  beamRgb,
  beamSegments,
  beamStyles,
  checkLook,
  defaultLook,
  type GunLook,
  resolveLook,
  type SpreadRay,
  shotgunRays,
} from "../service/gun-look";
import { type GunKind, gunBoxes, gunColors, gunKinds, isGunKind, muzzleOf, supportGrips } from "../service/gun-model";
import { createGunResources, type GunResources, gunNodes, MAX_GUNS } from "../service/gun-model.shader";
import { helper } from "../service/helper";
import { slotOf } from "../service/room-slots";
import { getWorldStore } from "../service/storage";
import { addAmmo, canReload, dropAmmo, type GunRounds, loadFromSpare, roundsOf, spendRound } from "./gun-ammo";
import type { Npc } from "./npc";
import { clipKeyOf } from "./npc-animation";
import { fells } from "./npc-fall";
import { staggerFromShot } from "./npc-shove";
import { crossingOf, doorShut } from "./shot-doors";
import { WorldContext } from "./world-context";

/**
 * Npcs' guns: whilst armed they stand and aim (`phaser_aim`, over the right arm on the move), drawn in to
 * `phaser_aim_avoid` whenever the arm would touch someone, a wall, a closed door or a live shield. The gun is in their
 * right hand whenever they carry one and stand, and a beam runs from it to the middle of a body part of their target whilst nothing is between
 * them. Theirs, not a process's: see `w.guns`, jsh `aim` and `shoot`, `service/gun-beam` for the fades, and `docs/combat.md`
 */
export default function Guns() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      ...createGunUniforms(),
      gun: createGunResources(),
      beams: createBeamResources(),
      impacts: createImpactResources(),
      landed: [],
      flashes: createFlashResources(),
      flashed: [],
      arms: new Map(),
      castQueue: [],
      looks: new Map(),
      stowed: new Set(),
      holstering: new Map(),
      reloading: new Map(),
      inHand: new Map(),
      dropping: new Set(),
      lying: new Map(),
      placing: new Map(),
      drawAfterDown: new Map(),
      swapping: new Set(),
      decide: null,
      riseOnHit: false,
      deckedSecs: 3,
      pale: false,
      tickedSecs: w.gameTime.now(),

      aimAt(npcKey, at) {
        if (at !== null && hitBones.includes(at.part) === false) {
          throw Error(`${at.part}: expected one of ${hitBones.join(", ")}`);
        }
        const arm = at === null ? state.arms.get(npcKey) : state.ensure(npcKey);
        if (arm !== undefined)
          arm.aimAt = at === null ? null : { ...at, held: at.held === true, secs: w.gameTime.now() };
        w.r3f?.invalidate();
      },
      aimOf(npcKey) {
        const arm = state.arms.get(npcKey);
        const npc = w.n?.[npcKey];
        if (arm?.armed !== true || npc === undefined) return null;
        const [ax, az, x, z] = gunLine(npc, arm);
        // sat or lain, along the arm to where it points
        const [tx, tz] = arm.armAim?.at === arm.armAt ? [arm.armAt.x, arm.armAt.z] : [x, z];
        const { anim } = npc;
        /** At the hip, the muzzle is the gun in hand, not at full aim */
        const hip = arm.hip === true && anim.posture === "stand";
        const hand = anim.posture === "stand" && hip === false ? null : handOf(npc, arm);
        hand?.updateWorldMatrix(true, false);
        const tip = hand === null ? null : hand.localToWorld(tmpTip.fromArray(wieldConfig.beamFrom));
        const pitch = hip ? 0 : (arm.pitch ?? 0);
        /** Stood and aimed, the muzzle pitched about the shoulder */
        const pitched = tip === null ? pitchedMuzzle(npc, arm, tmpPitched) : null;
        /** The muzzle's height: stood or crouched pitched from `gunY`, sat, lain or at the hip the tip's */
        const y = pitched?.y ?? tip?.y ?? gunY(npc);
        const bearing = geomService.getThreeRotationY(tz - az, tx - ax);
        const from =
          pitched !== null
            ? { x: pitched.x, y: pitched.z }
            : hip && tip !== null
              ? { x: tip.x, y: tip.z }
              : { x, y: z };
        // undefined in an entry from before hmr
        const back = hip ? 0 : Math.hypot(x - ax, z - az) / Math.cos(pitch);
        // steady: a kick is only for show
        return { from, bearing, y, pitch, back };
      },
      aimRay(npcKey, out) {
        const aim = state.aimOf(npcKey);
        return aim === null ? null : aimToRay(aim, out);
      },

      arm(npcKey, opts = {}) {
        const anim = w.n?.[npcKey]?.anim;
        if (w.npc.npcToDoable[npcKey] != null && anim?.posture === "stand") return; // sat or lain alone
        if (w.e.gunOf(npcKey) === undefined) return; // nor without one
        if (w.shields?.isDead(npcKey) === true) {
          if (npcKey === w.player.key) w.hud?.say("weapon deactivated");
          return;
        }
        if (anim?.hurt != null) return; // nor in pain, or pacified
        if (anim?.inCrawl === true) return; // nor crawling
        if (w.portals?.pocket.has(npcKey) === true) return; // nor beyond a portal
        const at = opts.at ?? null;
        if (at !== null && at !== npcKey && state.isDrawnIn(npcKey)) return; // no shot leaves `phaser_aim_avoid`
        const holster = state.holstering.get(npcKey);
        // stowed, it is drawn from the hip first, then raised. Being stowed, it stays in hand
        if (holster?.stow === false) return void (holster.after = () => state.arm(npcKey, opts));
        if (holster?.stow === true) state.cancelHolster(npcKey);
        else if (state.stowed.has(npcKey) && state.canHolster(npcKey))
          return state.unstow(npcKey, () => state.arm(npcKey, opts));
        state.swapping.delete(npcKey);
        const arm = state.ensure(npcKey);
        state.drawAtOnce(npcKey); // drawn again
        arm.target =
          at === null || at === npcKey
            ? null
            : { npcKey: at, part: opts.part ?? null, local: opts.local ?? null, along: opts.along };
        arm.toward = opts.toward ?? null;
        arm.cast = null; // look again, at once
        arm.hitAt = null;
        const secs = w.gameTime.now();
        arm.lowerAt = opts.once === true ? secs + wieldConfig.onceSecs : null;
        arm.snap = opts.snap === true;
        const drawn = arm.armed === false;
        arm.armed = true;
        state.sync();
        drawn && w.events.next({ key: "guns", armed: true, npcKeys: [npcKey] });
      },
      armMeetsNpc(npc, arm, secs, leadSecs, others, rys = [undefined]) {
        const lines = rys.map((ry) => gunLine(npc, arm, undefined, ry));
        /** The player gives way to no npc's arm */
        const player = npc.key === w.player.key;
        const clear = (arm.npcHit ? poseConfig.clearM : 0) + gunWiderOf(arm);
        let soonest = Infinity;
        for (const other of others) {
          const at = bodyMeetsGun(other, npc, lines, leadSecs, false, clear);
          if (at !== null) soonest = Math.min(soonest, at * leadSecs);
          else if (
            player === false &&
            lines.some((ours) => raisedArmMeets(ours, other, state.arms.get(other.key), secs))
          )
            soonest = 0;
        }
        return soonest === Infinity ? null : soonest;
      },
      bearingFor(npcKey, at) {
        const npc = w.n[npcKey];
        if (npc === undefined) return null;
        const arm = state.arms.get(npcKey);
        return arm?.armed === true ? bearingPast(npc, at, arm.muzzleRight) : npc.anim.bearingOf(at);
      },
      async castAlong(npc, arm, shot) {
        shot.casting = true;
        const [[end]] = await Promise.all([state.endsAlong([npc.key]), state.fireSpread(npc, arm)]);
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
        void state.bounce(npc, arm, shot);
        w.r3f?.invalidate();
      },
      async bounce(npc, arm, shot) {
        const face = shot.reflect;
        if (face == null || shot.at === null) return;
        const at = shot.at;
        const from = tipOf(npc, arm, tmpTip) ?? npc.position;
        const way = { x: at.x - from.x, y: at.z - from.z };
        const [leg] = await state.castLegs(npc, [{ at: { x: at.x, y: at.z }, way, face }], at.y);
        if (leg == null || (arm.target !== shot && arm.struck !== shot)) return; // fired again, or let go of
        // whoever it meets first, its shooter too
        shot.legHit = legMeets([npc, ...w.npc.near.inReach(npc.key)], leg, at.y, hitBones);
        shot.leg = shot.legHit?.at ?? leg.end;
        if (arm.struck === shot) state.strikeLeg(npc, shot); // struck already
        w.r3f?.invalidate();
      },
      async castLegs(npc, starts, y) {
        const run = wieldConfig.alongMax;
        const segs = starts.map((start) => {
          if (start === null) return null;
          const way = reflect(start.way, start.face);
          // from just off the shield, so it leaves it
          const src = { x: start.at.x + way.x * 0.02, y: start.at.y + way.y * 0.02 };
          return { src, way, dst: { x: src.x + way.x * run, y: src.y + way.y * run } };
        });
        if (segs.every((seg) => seg === null)) return segs.map(() => null);
        const casts = await w.e
          .raycasts(segs, { offMap: true, key: `${npc.key}/bounce` })
          .catch(() => segs.map(() => null));
        return segs.map((seg, i) => {
          if (seg === null) return null;
          const hit = casts[i]?.hit ?? seg.dst;
          return { src: seg.src, way: seg.way, end: new THREE.Vector3(hit.x, y, hit.y) };
        });
      },

      async endsAlong(npcKeys) {
        const run = wieldConfig.alongMax;
        const aims = npcKeys.map((npcKey) => (w.n?.[npcKey] === undefined ? null : state.aimOf(npcKey)));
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
          const stopped = state.shieldStop(npcKey, result.shields, from, y, at);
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
      },
      disarm(...npcKeys) {
        const lowered = npcKeys.filter((npcKey) => {
          const arm = state.arms.get(npcKey);
          return arm !== undefined && lower(arm);
        });
        state.sync();
        lowered.length > 0 && w.events.next({ key: "guns", armed: false, npcKeys: lowered });
      },
      ensure(npcKey) {
        let arm = state.arms.get(npcKey);
        if (arm === undefined) {
          arm = {
            armAim: null,
            armAt: new THREE.Vector3(),
            pitch: 0,
            tilt: 0,
            aimAt: null,
            pitchAt: null,
            tiltAt: new THREE.Vector3(),
            armed: false,
            armHit: false,
            beam: createBeam(),
            cast: null,
            spread: null,
            spreadHit: null,
            met: new Map(),
            flight: null,
            casting: false,
            castSecs: -Infinity,
            drawnIn: false,
            firedSecs: null,
            gliding: false,
            hand: null,
            hitAt: null,
            holdUntil: 0,
            heldBy: "",
            idleBefore: null,
            key: npcKey,
            look: { ...defaultLook },
            lockAim: { at: 0, rate: 1, untilRest: false },
            lowerAt: null,
            muzzleRight: 0,
            npcHit: false,
            npcSoon: false,
            drawsIn: false,
            wrist: 0,
            sideProbe: { x: NaN, y: NaN, ry: NaN, secs: -Infinity, wall: false },
            hip: false,
            hipHit: false,
            npcPolledSecs: -Infinity,
            polledCrouch: 0,
            ownAim: null,
            ownIdle: null,
            ownTurn: false,
            pointAt: null,
            reach: { obstacles: [], wallHit: false, wallRoom: Infinity },
            shielded: false,
            shot: null,
            snap: false,
            sight: { across: [], from: { x: 0, y: 0 }, inSight: false, shields: [] },
            oneHanded: false,
            steep: false,
            struck: null,
            target: null,
            toward: null,
          };
          state.arms.set(npcKey, arm);
        }
        return arm;
      },
      fireAlong(npcKey, end) {
        if (state.isDrawnIn(npcKey)) return false; // no shot leaves `phaser_aim_avoid`
        if (state.isArmed(npcKey) === false) state.arm(npcKey);
        const arm = state.arms.get(npcKey);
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
        if (cast !== undefined && npc !== undefined) void state.bounce(npc, arm, shot);
        arm.hitAt = null;
        arm.met = new Map();
        state.sync();
        if (npc !== undefined) state.kick(npc, arm);
        w.events.next({ key: "gun-fired", by: npcKey });
        return true;
      },
      gunHeight(npcKey) {
        const npc = w.n[npcKey];
        return npc === undefined ? -wieldConfig.gunBelowHead : gunY(npc);
      },
      freeEndOf(npc, arm, shot, out) {
        if (shot.at === null || shot.dist === null) return null;
        const aim = state.aimOf(npc.key);
        if (aim === null) return arm.hitAt ?? shot.at; // lowered
        /** Held, a continuous beam follows the dot's length, cast afresh as the aim or a door moves: else its own cast's */
        const held = gunConfig[arm.look.kind].fire === "continuous";
        const dist = held ? (w.npcFocus?.guns.get(npc.key)?.end?.dist ?? shot.dist) : shot.dist;
        return alongAim(aim, dist, out);
      },
      hipMeetsNpc(npc, arm, pollSecs, others, rys = [undefined]) {
        const lines = rys.map((ry) => gunLine(npc, arm, wieldConfig.hip, ry));
        const clear = (arm.hipHit ? poseConfig.clearM : 0) + gunWiderOf(arm);
        // led only until the next poll: someone closing meets the draw-in first
        return others.some((other) => bodyMeetsGun(other, npc, lines, pollSecs, true, clear) !== null);
      },
      hold(npcKey) {
        if (state.arms.has(npcKey) || w.n?.[npcKey] === undefined || state.holds(npcKey) === false) return;
        state.ensure(npcKey).beam.gun.presence = 1; // there at once: taken up, stood up, or arrived
        w.r3f?.invalidate();
      },
      holds(npcKey) {
        return (
          w.e.gunOf(npcKey) !== undefined && w.npc.npcToDoable[npcKey] == null && state.stowed.has(npcKey) === false
        );
      },

      aimPartOf(npcKey, part) {
        const aimAt = state.arms.get(npcKey)?.aimAt;
        if (aimAt == null || aimAt.held !== true || hitBones.includes(part) === false) return false;
        aimAt.part = part; // in place, so whoever holds it still does
        w.r3f?.invalidate();
        return true;
      },
      holdsAim(npcKey) {
        const arm = state.arms.get(npcKey);
        // drawn in by hand: a held aim's target out of sight, their facing kept till seen
        return arm?.armed === true && (arm.aimAt?.held === true || arm.drawnIn === true);
      },
      isArmed(npcKey) {
        return state.arms.get(npcKey)?.armed === true;
      },
      isStowed(npcKey) {
        return state.stowed.has(npcKey) && w.e.gunOf(npcKey) !== undefined;
      },
      steady(npcKey, on) {
        const arm = state.arms.get(npcKey);
        if (arm === undefined || arm.oneHanded === !on) return;
        arm.oneHanded = !on;
        w.r3f?.invalidate();
      },
      stow(...npcKeys) {
        for (const npcKey of npcKeys) {
          state.swapping.delete(npcKey);
          if (state.holstering.get(npcKey)?.stow === true) continue; // on its way already
          state.cancelHolster(npcKey); // being drawn, it goes back unseen
          // to the hip first, still in hand: stowed once there (`holstered`)
          if (state.holds(npcKey) && state.canHolster(npcKey)) state.toHip(npcKey, true);
          else state.stowAtOnce(npcKey);
          const anim = w.n?.[npcKey]?.anim;
          anim?.setNearWall(anim.wall.near, anim.wall.room); // an arm a wall drew in lets go
        }
        state.disarm(...npcKeys); // its `sync` lowers the arm, even if already lowered
      },
      choose(npcKey, decorKey) {
        if (w.n?.[npcKey]?.anim.inCrawl === true) return false; // nor crawling
        const had = w.e.gunOf(npcKey);
        if (had === undefined || had.key === decorKey) return false;
        if (w.e.gunsOf(npcKey).some((def) => def.key === decorKey) === false) return false;
        const raised = state.isArmed(npcKey);
        const holster = state.holstering.get(npcKey);
        state.reloading.delete(npcKey);
        // in hand, raised or not, it is swapped there and then: their arm, and any aim held, as they were
        if (holster === undefined && state.holds(npcKey)) return w.e.setHand(npcKey, decorKey);
        const draw = () => {
          w.e.setHand(npcKey, decorKey);
          state.unstow(npcKey, raised ? () => state.arm(npcKey) : undefined);
        };
        // holstered, it is drawn
        if ((holster?.stow ?? state.stowed.has(npcKey)) === false) state.stow(npcKey);
        if (raised) state.swapping.add(npcKey); // they strafe on meanwhile
        const stowing = state.holstering.get(npcKey);
        if (stowing?.stow === true) stowing.after = draw;
        else draw(); // at once, e.g. sat
        return true;
      },
      onHurt(npcKey) {
        const anim = w.n?.[npcKey]?.anim;
        if (anim === undefined) return;
        const inHand = state.holds(npcKey) || state.isArmed(npcKey); // sat, only raised
        if (anim.dead === true) {
          state.drawAfterDown.delete(npcKey);
          if (inHand) state.dropping.add(npcKey);
          return;
        }
        // put down, it goes at once: drawn again once they are up, raised if it was
        if (anim.putDown && state.drawAfterDown.has(npcKey) === false && inHand) {
          state.drawAfterDown.set(npcKey, state.isArmed(npcKey));
          state.disarm(npcKey);
          state.stowAtOnce(npcKey);
        } else if (anim.hurt === null && state.drawAfterDown.has(npcKey)) {
          const raised = state.drawAfterDown.get(npcKey) === true;
          state.drawAfterDown.delete(npcKey);
          state.unstow(npcKey, raised ? () => state.arm(npcKey) : undefined);
        }
      },
      syncHand(npcKey) {
        const [was, key] = [state.inHand.get(npcKey), w.e.gunOf(npcKey)?.key];
        if (key === undefined) state.inHand.delete(npcKey);
        else state.inHand.set(npcKey, key);
        if (key !== was) state.placing.delete(npcKey); // put down, or another taken up
        if (was === undefined || was === key) return;
        // the one in hand went, e.g. put down: lowered, its arm let go of. With none left, that is all
        if (key === undefined) return void state.disarm(npcKey);
        // else the gun left them stays holstered
        if (w.e.gunsOf(npcKey).some((def) => def.key === was) === false) {
          state.disarm(npcKey);
          state.stowAtOnce(npcKey);
          state.sync();
        }
      },
      stowAtOnce(npcKey) {
        if (state.stowed.has(npcKey) === false) w.events.next({ key: "gun-stowed", npcKey, stowed: true });
        state.stowed.add(npcKey);
        const gun = state.arms.get(npcKey)?.beam.gun;
        if (gun !== undefined) gun.presence = 0; // gone at once, not shrunk into the hand
      },
      unstow(npcKey, after) {
        if (w.n?.[npcKey]?.anim.inCrawl === true) return; // nor crawling
        const holster = state.holstering.get(npcKey);
        if (holster?.stow === true) return void state.cancelHolster(npcKey); // still in hand
        if (holster !== undefined) return void (holster.after = after ?? holster.after);
        if (state.stowed.has(npcKey) === false) return;
        // from the hip, unseen until there (`holstered`)
        if (state.canHolster(npcKey)) return state.toHip(npcKey, false, after);
        state.drawAtOnce(npcKey);
        state.sync();
        after?.();
      },
      drawAtOnce(npcKey) {
        if (state.stowed.delete(npcKey) === false) return;
        state.hold(npcKey); // in hand again, lowered
        w.events.next({ key: "gun-stowed", npcKey, stowed: false });
      },
      toHip(npcKey, stow, after) {
        const anim = w.n[npcKey].anim;
        const { holsterSecs } = wieldConfig;
        state.holstering.set(npcKey, { stow, at: w.gameTime.now() + holsterSecs, after: after ?? null });
        anim.setUpper(holsterClipOf(anim), { swapSecs: holsterSecs, fadeSecs: holsterSecs, fold: true });
      },
      canHolster(npcKey) {
        const anim = w.n?.[npcKey]?.anim;
        return (
          anim !== undefined &&
          w.disabled !== true &&
          anim.posture === "stand" &&
          anim.hurt == null &&
          anim.dead !== true &&
          w.npc.npcToDoable[npcKey] == null
        );
      },
      cancelHolster(npcKey) {
        if (state.holstering.delete(npcKey) === false) return;
        const anim = w.n?.[npcKey]?.anim;
        // either clip: a crouch may have changed since
        if (anim?.upper.key?.startsWith("phaser_holster") === true)
          anim.setUpper(null, { fadeSecs: wieldConfig.holsterSecs });
      },
      holstered(npcKey) {
        const holster = state.holstering.get(npcKey);
        if (holster === undefined) return;
        state.cancelHolster(npcKey); // the hand leaves the hip
        if (holster.stow) state.stowAtOnce(npcKey);
        else state.drawAtOnce(npcKey);
        state.sync();
        holster.after?.();
      },

      isDrawnIn(npcKey) {
        const arm = state.arms.get(npcKey);
        return arm?.armed === true && arm.holdUntil > w.gameTime.now() && arm.hip !== true;
      },
      isRaised(npcKey) {
        const upper = w.n?.[npcKey]?.anim.upper;
        return state.isArmed(npcKey) && upper !== undefined && isGunPose(upper.key) && upper.blend === 1;
      },
      isLocked(npcKey) {
        const arm = state.arms.get(npcKey);
        return arm?.armed === true && arm.target !== null;
      },
      leadWall(npc, arm) {
        const { cast, reach } = arm;
        const { upper, moving } = npc.anim;
        // standing still, nothing nears: the tick they stopped already led the draw-in further
        if (moving === false || npc.muzzleAvoid !== "tuck" || reach.wallHit === false || cast === null) return;
        if (upper.drawTo >= 1) return;
        // how far they have come at it since the cast
        const [fx, fz] = [-Math.sin(cast.ry), -Math.cos(cast.ry)];
        const came = (npc.position.x - cast.x) * fx + (npc.position.z - cast.z) * fz;
        if (!(came > 0)) return;
        const room = reach.wallRoom - wieldConfig.gunWidth - gunExtraOf(arm) - came;
        // led by the draw-in's own time, and followed at once: eased, the gun reaches the wall first
        const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
        const ahead = drawOf(room - Math.max(0, vx * fx + vz * fz) * wieldConfig.wallDrawInSecs);
        upper.drawTo = Math.max(upper.drawTo, ahead);
        upper.draw = Math.max(upper.draw, ahead);
      },
      lowerAwhile(npcKey) {
        const arm = state.arms.get(npcKey);
        if (arm?.armed !== true) return null;
        const { target, toward, lowerAt } = arm;
        const pointAt = arm.pointAt === null ? null : { ...arm.pointAt };
        state.disarm(npcKey);
        return () => {
          if (state.isArmed(npcKey) === true) return; // raised since
          const local = isFreeShot(target) ? null : target?.local;
          const opts = {
            at: target?.npcKey,
            part: target?.part,
            local,
            toward: toward ?? undefined,
            once: lowerAt !== null,
          };
          state.arm(npcKey, opts);
          if (pointAt !== null) state.pointAt(npcKey, pointAt);
        };
      },
      doorClosing(gdKey) {
        const { src, dst } = w.door.byKey[gdKey];
        const door: Seg = [src.x, src.y, dst.x, dst.y];
        // as the reach's cast judges it, so a door shut beyond reach never draws it in as it closes
        for (const [npcKey, arm] of state.arms) {
          const npc = w.n[npcKey];
          if (arm.armed !== true || npc === undefined) continue;
          if (armEnds(npc, arm).some(({ from, to }) => segsApart([from.x, from.y, to.x, to.y], door) === 0))
            [arm.reach.wallHit, arm.reach.wallRoom] = [true, 0];
        }
        w.r3f?.invalidate();
      },
      markDirty(dots = true) {
        for (const arm of state.arms.values()) arm.cast = null;
        if (dots) w.npcFocus?.recast();
      },
      pointAt(npcKey, at) {
        const arm = state.arms.get(npcKey);
        if (arm?.armed !== true) return;
        arm.pointAt = Object.assign(arm.pointAt ?? { x: 0, y: 0 }, { x: at.x, y: at.y });
        arm.toward = null;
        w.r3f?.invalidate();
      },
      lookOf(npcKey) {
        return resolveLook(w.shields?.gunOf(npcKey)?.meta, state.looks.get(npcKey), { ...defaultLook });
      },
      addAmmo(npcKey, ammo, count) {
        return addAmmo(w, npcKey, ammo, count);
      },
      dropAmmo(npcKey, ammo) {
        return dropAmmo(w, npcKey, ammo);
      },
      reload(npcKey) {
        const def = w.e.gunOf(npcKey);
        if (def === undefined || state.reloading.has(npcKey) || canReload(w, npcKey) === false) return false;
        const secs = gunConfig[def.meta?.item as GunKind].reloadSecs;
        const since = w.gameTime.now();
        state.reloading.set(npcKey, { since, secs });
        w.e.after(secs, () => {
          if (state.reloading.get(npcKey)?.since !== since) return; // called off meanwhile
          state.reloading.delete(npcKey);
          if (w.e.gunOf(npcKey) === def) loadFromSpare(w, npcKey); // the same gun
          w.events.next({ key: "gun-reload", npcKey, done: true });
          w.hud?.update();
        });
        w.events.next({ key: "gun-reload", npcKey, done: false });
        w.hud?.update();
        return true;
      },
      reloadOf(npcKey) {
        const at = state.reloading.get(npcKey);
        return at === undefined ? null : Math.min(1, (w.gameTime.now() - at.since) / at.secs);
      },
      roundsOf(npcKey) {
        return roundsOf(w, npcKey);
      },
      setInfiniteAmmo(on) {
        const shown = w.debug.hudDebugShown.filter((key) => key !== "ammo");
        const hudDebugShown = on ? [...shown, "ammo"] : shown;
        w.debug.set({ hudDebugShown });
        getWorldStore(w.key).patch({ hudDebugShown });
        w.hud?.update();
      },
      blockedBy(npcKey) {
        return state.isDrawnIn(npcKey) ? (state.arms.get(npcKey)?.heldBy ?? null) : null;
      },
      tooSteep(npcKey, targetKey, part) {
        const [npc, target] = [w.n?.[npcKey], w.n?.[targetKey]];
        if (npc === undefined || target === undefined || npc.anim.posture !== "stand") return false;
        const at = bodyPartPoint(target, part, tmpSteep);
        const [sx, sz] = shoulderLine(npc, state.ensure(npcKey));
        const across = Math.max(0.01, Math.hypot(at.x - sx, at.z - sz));
        return Math.abs(Math.atan2(at.y - gunY(npc), across)) > wieldConfig.pitchMaxRad;
      },
      whyNoShot(npcKey) {
        if (state.isDrawnIn(npcKey)) return "blocked";
        if (state.reloading.has(npcKey)) return "reloading";
        return (roundsOf(w, npcKey)?.rounds ?? 1) <= 0 ? "empty" : null;
      },
      partAlong(npcKey, ray) {
        const npc = w.n?.[npcKey];
        return npc === undefined ? null : (partOnRay(npc, ray, hitBones)?.part ?? null);
      },
      spend(npcKey) {
        if (state.reloading.has(npcKey)) return false;
        const gun = gunConfig[state.lookOf(npcKey).kind];
        if (spendRound(w, npcKey, gun.fire === "continuous" ? gun.everySecs : 1)) return true;
        w.events.next({ key: "gun-empty", by: npcKey });
        return false;
      },
      setLook(npcKey, look) {
        if (look !== null) checkLook(look);
        if (look === null) state.looks.delete(npcKey);
        else state.looks.set(npcKey, { ...state.looks.get(npcKey), ...look });
        const arm = state.arms.get(npcKey);
        if (arm !== undefined) arm.cast = null; // recast, e.g. its reach for the gun's length
        w.hud?.update(); // its icon shows the gun
        w.r3f?.invalidate();
      },
      syncTheme() {
        const theme = w.getTheme();
        // light cannot be added to a pale deck, so there the beam is laid over it, in a deeper ink
        const pale = theme.floor.deck === "light";
        state.pale = pale; // each beam's colour follows, see `beamRgb`
        state.gun.paleLift.value = pale ? gunColors.paleLift : 1;
        state.gain.value = pale ? 1 : theme.npcs.fxStrength;
        const blending = pale ? THREE.NormalBlending : THREE.AdditiveBlending;
        state.flashes.color.value.copy(beamRgb(flashConfig.color, pale));
        for (const mat of [...state.beams.mats, state.impacts.mat, state.flashes.mat]) {
          if (mat.blending === blending) continue;
          mat.blending = blending;
          mat.needsUpdate = true;
        }
        w.r3f?.invalidate();
      },
      tilt(npcKey, tilt) {
        Object.assign(state.ensure(npcKey), { tilt, aimAt: null, pitchAt: null, drawnIn: false });
        w.r3f?.invalidate();
      },
      toggle(npcKey) {
        if (state.isArmed(npcKey)) state.disarm(npcKey);
        else state.arm(npcKey);
        return state.isArmed(npcKey);
      },
      onTick(instant = false) {
        const now = w.gameTime.now();
        const delta = Math.min(now - state.tickedSecs, 0.1);
        const step = delta / wieldConfig.fadeSecs;
        state.tickedSecs = now;
        state.phase.value = now;
        for (const [npcKey, { at }] of state.holstering) if (now >= at) state.holstered(npcKey);
        for (const npcKey of state.dropping) state.letGo(npcKey);

        let [guns, beams] = [0, 0];
        for (const [srcKey, arm] of state.arms) {
          const npc = w.n[srcKey];
          if (npc === undefined) {
            state.arms.delete(srcKey);
            continue;
          }
          state.wield(npc, arm, delta);
          const { beam } = arm;
          advanceBeam(beam, step, w.n, instant);
          // no object made, most ticks
          if (beam.locked.presence === 0) {
            arm.struck = arm.hitAt = arm.shot = arm.spreadHit = null;
            if (arm.flight != null) state.landAll(arm);
          }
          // a shot leaves as it locks on, and travels
          if (beam.locked.target === 1 && beam.to !== null && arm.flight?.to !== beam.to)
            state.launch(npc, arm, beam.to);
          if (beam.to !== null && beam.to.npcKey !== null && beam.locked.target === 1 && arm.shot?.to !== beam.to) {
            state.shoot(npc, arm, beam.to);
          }
          // a shot passing them waits, unseen, until it knows whom it meets beyond, and each ghost is one
          if (arm.shot?.to === beam.to && shotWaits(w, arm.shot)) {
            beam.shown.presence = Math.min(beam.shown.presence, 1e-3);
            beam.locked.presence = Math.min(beam.locked.presence, 1e-3);
          }
          if (beam.locked.presence === 1 && beam.to !== arm.struck) state.strike(npc, arm);
          if (arm.flight != null) state.fly(arm, instant ? Number.POSITIVE_INFINITY : delta);
          const hidden = beam.shown.presence === 0 && beam.gun.presence === 0;
          if (arm.armed === false && hidden && state.holds(srcKey) === false) {
            state.arms.delete(srcKey); // no longer held
            // its poses and aims too, else they outlive it: e.g. raised as it was put down, or the next gun's never aiming
            const { anim } = npc;
            if (isGunPose(anim.upper.key)) anim.setUpper(null);
            if (isGunPose(anim.upperLeft.key)) anim.setUpper(null, { side: "left" });
            if (anim.upper.aim !== null && anim.upper.aim === arm.armAim) anim.upper.aim = null;
            if (anim.face.aim !== null && anim.face.aim === arm.ownAim) anim.face.aim = null;
            continue;
          }
          if (hidden || guns === MAX_GUNS) continue;
          const dst = beam.to === null || beam.to.npcKey === null ? undefined : w.n[beam.to.npcKey];
          // out of sight at both ends nothing of it is drawn, so nothing is worked out: `wield` above still ran
          if (npc.hidden === true && dst?.hidden !== false) continue;

          // segments only whilst shown: its end is still worked out, as `beamEnd` glides it
          const room = beam.shown.presence > 0 ? MAX_BEAM_SEGMENTS - beams : 0;
          const drawn = state.draw(npc, arm, dst, guns, beams, room);
          if (drawn === -1) continue;
          guns++;
          beams += drawn;
        }

        // those lying about, as their transforms were worked out once
        for (const l of state.lying.values()) {
          if (guns === MAX_GUNS) break;
          const { gun } = state;
          put(gun.tintData, guns, ...l.rgb, 0);
          put(gun.roomData, guns, l.slot, 0, l.kindIndex, l.scope ? 1 : 0);
          put(gun.gunData, guns, ...l.at, npcScale);
          put(gun.quatData, guns++, ...l.quat); // `w` not above nought: lowered, see `gunNodes`
        }

        state.flushCasts(); // every arm's casts this tick, in one worker request
        upload(state.gun, guns);
        upload(state.beams, beams);

        if (state.landed.length > 0) {
          const kept = state.landed.filter((l) => now - l.secs < impactShaderConfig.secs);
          // one on someone keeps to them
          if (kept.length < state.landed.length || kept.some((l) => l.follow !== undefined)) {
            state.landed = kept;
            state.writeImpacts();
          }
          w.r3f?.invalidate(); // one more frame once the last is gone
        }
        if (state.flashed.length > 0) {
          const kept = state.flashed.filter((f) => now - f.secs < flashConfig.secs);
          if (kept.length < state.flashed.length) {
            state.flashed = kept;
            state.writeFlashes();
          }
          w.r3f?.invalidate();
        }
      },
      drawIn(npcKey, on) {
        const arm = state.arms.get(npcKey);
        if (arm === undefined || arm.drawnIn === on) return;
        arm.drawnIn = on;
        w.r3f?.invalidate();
      },
      draw(npc, arm, dst, i, j, room) {
        const tip = tipOf(npc, arm, tmpTip);
        const hand = arm.hand?.bone;
        if (tip === null || hand === undefined) return -1;
        const { beam } = arm;
        const ry = facingOf(npc); // with the sat turn, which `bearingPast` adds to: else each feeds the other
        arm.muzzleRight = (tip.x - npc.position.x) * Math.cos(ry) - (tip.z - npc.position.z) * Math.sin(ry);
        const along = tmpAlong.set(0, -1, 0).transformDirection(hand.matrixWorld); // the forearm, towards the hand
        /** Their phaser's own, looked up once: the frequencies it knows, and those it is dead to */
        const item = w.shields?.gunOf(npc.key)?.meta;
        const free = isFreeShot(beam.to) ? beam.to : null;
        const part =
          free !== null
            ? state.freeEndOf(npc, arm, free, tmpFree)
            : dst === undefined
              ? null
              : (arm.hitAt ?? shotPast(arm, tip, tmpPart) ?? targetPoint(dst, beam.to, tmpPart));
        /** Where a shield between them stops it: of those their last cast passed. A shot at no one's cast settled it */
        const stopped =
          part === null || free !== null
            ? null
            : (w.shields?.stop(
                arm.sight.shields,
                tmpBody.set(npc.position.x, tip.y, npc.position.z),
                tip,
                part,
                item?.freqs,
              ) ?? null);
        const blocked = part === null || free !== null ? null : acrossStop(arm, tip, part, tmpAcross);
        const stop =
          blocked !== null && (stopped === null || tip.distanceTo(blocked) < tip.distanceTo(stopped))
            ? blocked
            : stopped;
        const end = beamEnd(beam, tip, along, part, stop);
        const shown = eased(beam.shown.presence);
        const locked = eased(beam.locked.presence);
        // struck where the beam IS, not where it is headed: it glides there
        if ((stopped !== null && stop === stopped) || free?.what === "shield") w.shields.strike(end, shown * locked);
        // into theirs, so nothing is made each tick
        const look = resolveLook(item, state.looks.get(npc.key), (arm.look ??= { ...defaultLook })); // undefined from before hmr
        const rgb = beamRgb(look.color, state.pale);
        let drawn = 0;
        if (room > 0) {
          const { roomSlot, npcLit } = dst ?? npc;
          const { beams } = state;
          const style = beamStyles.indexOf(look.style);
          const flight = arm.flight?.to === beam.to ? arm.flight : null;
          // fixed where it left, and where it ends once struck: the shooter may move on meanwhile
          if (flight !== null && flight.end === null && arm.struck === beam.to) flight.end = end.clone();
          /** A continuous beam is held: from their gun to their target, however they move */
          const held = gunConfig[look.kind].fire === "continuous";
          const muzzle =
            held || flight === null ? hand.localToWorld(tmpMuzzle.fromArray(muzzleOf(look.kind))) : flight.from;
          const spread = arm.spreadHit ?? arm.spread ?? null;
          const { width, dash, trail } = gunLooks[look.kind];
          const to = held ? end : (flight?.end ?? end);
          const legs = beamSegments(look, muzzle, to, spread, free?.leg, flight?.dist, held ? undefined : trail);
          /** A tracer's head is the front, held there as it fades: `2` says so */
          const reached = look.style !== "tracer" ? locked : beam.locked.target === 0 ? 2 : 1;
          for (const seg of legs) {
            if (drawn === room) break;
            const k = j + drawn;
            put(beams.srcData, k, seg.from.x, seg.from.y, seg.from.z, shown);
            put(beams.dstData, k, seg.to.x, seg.to.y, seg.to.z, reached);
            const [near, far, share] =
              flight?.rooms == null || flight.rooms.length === 0
                ? [npc.roomSlot.value, roomSlot.value, 0.5]
                : roomsOn(flight.rooms, flight.from, seg);
            put(beams.roomData, k, near, far, share, Math.max(npc.npcLit.value, npcLit.value));
            // seeded per gun, so no two guns' lightning matches
            put(beams.lookData, k, style, 16 * i + drawn++, dash, seg.ball ? 1 : 0);
            put(beams.colorData, k, rgb.r, rgb.g, rgb.b, seg.width * width);
          }
        }

        hand.matrixWorld.decompose(tmpAt, tmpQuat, tmpScale);
        const roll = gunRoll(npc, hand);
        if (roll > 0) tmpQuat.multiply(tmpRoll.set(0, Math.sin(roll / 2), 0, Math.cos(roll / 2))); // about the forearm, its `y`
        const wrist = gunWrist(npc, arm);
        if (wrist > 0) {
          // about the grip, down the forearm's `-y`
          const { grip } = wieldConfig;
          tmpGrip.set(0, -grip * (1 - Math.cos(wrist)), grip * Math.sin(wrist)).multiply(tmpScale);
          tmpAt.add(tmpGrip.applyQuaternion(tmpQuat));
          tmpQuat.multiply(tmpRoll.set(Math.sin(wrist / 2), 0, 0, Math.cos(wrist / 2)));
        }
        // being put down, it turns in the hand to lie as it will: its barrel never into the floor
        const placing = state.placing.get(npc.key);
        if (placing !== undefined) {
          const u = Math.min(1, (w.gameTime.now() - placing.since) / placing.secs);
          tmpGrip.set(0, -wieldConfig.grip, 0).multiply(tmpScale); // about the grip, not the elbow
          tmpAt.add(tmpGrip.applyQuaternion(tmpQuat));
          tmpQuat.slerp(tmpPlaced.fromArray(placing.quat), u * u * (3 - 2 * u));
          tmpAt.sub(tmpGrip.set(0, -wieldConfig.grip, 0).multiply(tmpScale).applyQuaternion(tmpQuat));
        }
        const present = eased(beam.gun.presence);
        // scaled about the forearm's origin, their elbow: slid down it, so it shrinks into the hand instead
        tmpAt.addScaledVector(along, wieldConfig.grip * tmpScale.x * (1 - present));
        const { gun } = state;
        put(gun.tintData, i, rgb.r, rgb.g, rgb.b, 0);
        put(
          gun.roomData,
          i,
          npc.roomSlot.value,
          npc.npcLit.value,
          gunKinds.indexOf(look.kind),
          item?.scope === true ? 1 : 0,
        );
        const sign = (w.shields?.deadTo(item).length ?? 0) > 0 ? -1 : 1; // negative: dead, see `gunNodes`
        put(gun.gunData, i, tmpAt.x, tmpAt.y, tmpAt.z, tmpScale.x * present * sign);
        const flip = arm.armed === tmpQuat.w > 0 ? 1 : -1; // so `w > 0` says armed, see `gunNodes`
        put(gun.quatData, i, tmpQuat.x * flip, tmpQuat.y * flip, tmpQuat.z * flip, tmpQuat.w * flip);
        return drawn;
      },
      strike(npc, arm) {
        const to = (arm.struck = arm.beam.to);
        if (isFreeShot(to)) {
          if (to.at !== null && to.what !== null) {
            const at = state.freeEndOf(npc, arm, to, tmpFree) ?? to.at;
            const { x, y, z } = at;
            w.events.next({
              key: "gun-struck",
              by: npc.key,
              at: { x, y, z },
              what: to.what,
              decorKey: to.decorKey ?? null,
            });
            arm.hitAt = (arm.hitAt ?? new THREE.Vector3()).copy(at); // fades where it ended
            state.roomsAlong(arm, to, to.rooms ?? null, at);
            const tip = tipOf(npc, arm, tmpTip);
            /** Nothing stops it: it runs out, with no impact */
            const bare = to.what === "nothing";
            if (gunConfig[arm.look.kind].avoidable) state.strikeTested(npc, arm, at.clone(), null, to.doors, 0, bare);
            else {
              const [hit, src] = [at.clone(), (tip ?? npc.position).clone()];
              const door = to.what === "door" ? (to.doors?.stop ?? undefined) : undefined;
              if (!bare) state.landAt(arm, state.flownTo(arm, hit), () => state.impact(npc, hit, src, null, { door }));
              // its own line met no one: a shotgun's other rays may, else what it reflects on to
              if (tip !== null) state.spreadOn(npc, arm, tip, at);
            }
            state.strikeLeg(npc, to);
          }
          return void state.letGoAfter(arm);
        }
        const dst = to === null ? undefined : w.n[to.npcKey];
        if (to === null || dst === undefined) return;
        const part = targetPoint(dst, to, tmpPart);
        state.roomsAlong(arm, to, arm.shot?.to === to ? (arm.shot.rooms ?? null) : null, part);
        const from = tmpBody.set(npc.position.x, part.y, npc.position.z);
        const end = shotPast(arm, from, tmpPast) ?? part;
        if (w.shields?.stop(arm.sight.shields, from, from, end, w.shields.gunOf(npc.key)?.meta?.freqs) != null) return;
        const tip = tipOf(npc, arm, tmpTip);
        // as drawn: it lands on the wall or door in the way
        const across = tip === null ? null : acrossStop(arm, tip, end, tmpAcross);
        const shot = arm.shot?.to === to ? arm.shot : null;
        /** On past them to what stops it, if anything does: the floor, or what its cast met */
        const pastHit = end !== part && (shot?.pastHit === true || end.y <= 1e-3);
        if (gunConfig[arm.look.kind].avoidable) {
          const bare = across === null && end !== part && pastHit === false;
          state.strikeTested(npc, arm, (across ?? end).clone(), dst, shot?.doors, 0, bare);
          return void state.letGoAfter(arm);
        }
        if (tip !== null && across !== null) {
          const [hit, src] = [across.clone(), tip.clone()];
          return void state.landAt(arm, state.flownTo(arm, hit), () => state.impact(npc, hit, src, null));
        }
        const outcome = shot?.outcome ?? "hit";
        /** A ghost passes it on. Anyone else is where the burst ends, rather than following them as they writhe */
        const landOn = (on: Npc, target: NpcTarget, outcome: JshCli.ShotOutcome, at: THREE.Vector3) => {
          const [hit, src] = [at.clone(), (tip ?? from).clone()];
          state.landAt(arm, state.flownTo(arm, hit), () =>
            state.landRay(npc, on, target.part, outcome, targetPoint(on, target, hit), src),
          );
          if (passesThrough(outcome) === false) arm.hitAt = (arm.hitAt ?? new THREE.Vector3()).copy(at);
        };
        // one passing them, unless a ghost, has no outcome
        if (passesThrough(outcome) || end === part) landOn(dst, to, outcome, part);
        if (passesThrough(outcome) === false && end === part && tip !== null) state.spreadOn(npc, arm, tip, part);
        // on through whoever it meets beyond, to the one it lands on
        for (const next of shot?.beyond ?? []) {
          const on = w.n[next.npcKey];
          if (on !== undefined) landOn(on, next, next.outcome, targetPoint(on, next, tmpPart));
        }
        if (pastHit) {
          const [hit, src] = [end.clone(), (tip ?? from).clone()];
          const door = end.y > 1e-3 ? (shot?.doors?.stop ?? undefined) : undefined;
          state.landAt(arm, state.flownTo(arm, hit), () => state.impact(npc, hit, src, null, { door }));
        }
        state.letGoAfter(arm);
      },
      strikeTested(npc, arm, far, own, doors, beyond = 0, bare = false) {
        const f = arm.flight;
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
          state.landAt(arm, Math.max(0, along - avoidReach), () => state.meetTested(npc, arm, on, ray, on === own));
        }
        // a door it passed through, shut by the time the front gets there, stops it there
        for (const gdKey of doors?.passed ?? []) {
          const cross = crossingOf(w, gdKey, ray);
          if (cross === null || cross.dist <= beyond || cross.dist >= length) continue;
          state.landAt(arm, cross.dist, () => {
            if (doorShut(w, gdKey, cross.at) === false) return;
            state.impact(npc, cross.at, f.from, null, { door: gdKey });
            state.stopShot(arm, cross.at, cross.dist);
          });
        }
        // the door it stops at, open by then, lets it on
        const stop = doors?.stop ?? null;
        state.landAt(arm, length, () => {
          if (f.end !== far) return; // stopped short
          if (stop !== null && doorShut(w, stop, far) === false) return void state.extendShot(npc, arm, far);
          if (!bare) state.impact(npc, far, f.from, null, { door: stop ?? undefined });
        });
      },
      stopShot(arm, at, dist) {
        const f = arm.flight;
        if (f == null) return;
        f.end = at;
        f.landings = f.landings.filter((l) => l.dist <= dist);
        state.letGoAfter(arm);
      },
      extendShot(npc, arm, at) {
        const f = arm.flight;
        if (f == null) return;
        f.hold = true;
        const way3 = new THREE.Vector3().subVectors(at, f.from).normalize();
        const flat = Math.hypot(way3.x, way3.z) || 1;
        const way = { x: way3.x / flat, y: way3.z / flat };
        const src = { x: at.x + way.x * 0.05, y: at.z + way.y * 0.05 }; // just through the doorway
        void castThrough(w, src, way, wieldConfig.passMax).then((cast) => {
          if (arm.flight !== f) return;
          f.hold = false;
          if (cast !== null) {
            const ground = Math.hypot(cast.past.x - f.from.x, cast.past.y - f.from.z);
            const far = f.from.clone().addScaledVector(way3, ground / flat);
            state.strikeTested(npc, arm, far, null, cast.doors, f.from.distanceTo(at), !cast.hit);
            f.rooms = [...(f.rooms ?? []), ...spansOf(at, far, cast.rooms, f.from.distanceTo(at))];
          }
          state.letGoAfter(arm);
        });
      },
      meetTested(npc, arm, on, ray, own) {
        const f = arm.flight;
        if (f == null || f.end === null) return;
        const hit = partOnRay(on, ray, hitBones);
        if (hit === null || hit.dist > ray.origin.distanceTo(f.end)) return; // dodged, or past where it stops
        const [at, part, dist] = [hit.point.clone(), hit.part, hit.dist]; // shared, so copied
        const outcome = state.outcomeFor(npc, on, own ? "own" : "beyond", part);
        const passes = passesThrough(outcome) ? outcome : null;
        if (passes !== null) w.npcGhost?.ghost(on, passes);
        state.landRay(npc, on, part, outcome, at, ray.origin);
        if (passes !== null) return;
        state.stopShot(arm, at, dist); // drawn to them, nothing beyond lands
      },
      strikeLeg(npc, shot) {
        const { leg } = shot;
        if (leg == null || shot.at === null) return;
        const met = shot.legHit ?? null;
        const arm = state.arms.get(npc.key);
        if (arm === undefined) return;
        const [at, src] = [leg.clone(), shot.at.clone()];
        const dist = state.flownTo(arm, at, src);
        if (met === null) return void state.landAt(arm, dist, () => state.impact(npc, at, src, null));
        const outcome = state.outcomeFor(npc, met.on, "bounce", met.part);
        state.landAt(arm, dist, () => state.landRay(npc, met.on, met.part, outcome, at, src));
      },

      spreadOn(npc, arm, tip, end) {
        if (arm.look?.kind !== "shotgun") return;
        // its rays go to their own walls or shields
        const wall = (i: number) => arm.spread?.[i]?.dist ?? Number.POSITIVE_INFINITY;
        const others = w.npc.near.inReach(npc.key).filter((o) => o.key !== npc.key);
        const met = raysMeet("shotgun", tip, end, others, hitBones, wall).map((m) => m && { ...m, from: tip });
        // a ray meeting no one bounces on off a reflecting shield: whom its leg meets
        const legs = (arm.spread ?? []).map((ray) => ray.leg);
        const all = [npc, ...others]; // a bounce may meet its shooter too
        const legMet = legs.map((leg, i) => {
          if (leg === null || met[i] !== null) return null;
          const m = legMeets(all, leg, tip.y, hitBones);
          return m && { ...m, from: new THREE.Vector3(leg.src.x, tip.y, leg.src.y) };
        });
        // nearest first, so each npc takes the shot from the nearest ray, then bounce, meeting them
        const byDist = (ms: typeof met) => ms.filter((m) => m !== null).sort((a, b) => a.dist - b.dist);
        const solid = (m: null | { on: Npc }) =>
          m !== null && passesThrough(arm.met?.get(m.on.key)?.outcome ?? "hit") === false;
        for (const [ms, ray] of [
          [met, "side"],
          [legMet, "bounce"],
        ] as const)
          for (const m of byDist(ms)) {
            const outcome = state.outcomeFor(npc, m.on, ray, m.part);
            const [at, src] = [m.at.clone(), m.from.clone()];
            const dist = state.flownTo(arm, at, ray === "bounce" ? src : undefined);
            state.landAt(arm, dist, () => state.landRay(npc, m.on, m.part, outcome, at, src));
          }
        // a side ray meeting no one, nor bouncing, has an impact where it ends on its wall
        const way = tmpRayEnd.subVectors(end, tip);
        const slope = way.length() / (Math.hypot(way.x, way.z) || 1);
        way.normalize();
        for (const [i, angle] of shotgunRays.angles.entries()) {
          const dist = wall(i);
          if (angle === 0 || solid(met[i]) || legs[i] != null || Number.isFinite(dist) === false) continue;
          const at = way
            .clone()
            .applyAxisAngle(upAxis, angle)
            .multiplyScalar(dist * slope)
            .add(tip);
          const src = tip.clone();
          state.landAt(arm, state.flownTo(arm, at), () => state.impact(npc, at, src, null));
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
      },

      fly(arm, delta) {
        const f = arm.flight;
        if (f == null) return;
        f.dist += f.speed * delta;
        while (f.landings.length > 0 && f.landings[0].dist <= f.dist) f.landings.shift()?.land();
      },
      flownTo(arm, at, via) {
        const from = arm.flight?.from;
        if (from == null) return 0;
        return via === undefined ? from.distanceTo(at) : from.distanceTo(via) + via.distanceTo(at);
      },
      landAll(arm) {
        const f = arm.flight;
        arm.flight = null;
        for (const { land } of f?.landings ?? []) land();
      },
      landAt(arm, dist, land) {
        const f = arm.flight;
        if (f == null || f.dist >= dist) return void land();
        f.landings.push({ dist, land });
        f.landings.sort((a, b) => a.dist - b.dist); // nearest first
      },
      launch(npc, arm, to) {
        const kind = arm.look?.kind ?? "phaser";
        /** Held, a continuous beam's next shot is as far out as its last */
        const dist = gunConfig[kind].fire === "continuous" ? (arm.flight?.dist ?? 0) : 0;
        if (arm.flight != null) state.landAll(arm); // the last shot, still in flight, lands at once
        const hand = arm.hand?.bone;
        hand?.updateWorldMatrix(true, false);
        const from = hand?.localToWorld(new THREE.Vector3().fromArray(muzzleOf(kind))) ?? npc.position.clone();
        arm.flight = { to, from, end: null, dist, speed: gunLooks[kind].speed, landings: [] };
      },
      letGoAfter(arm) {
        const { flight, target } = arm;
        const last = Math.max(0, ...(flight?.landings.map((l) => l.dist) ?? []));
        state.landAt(arm, last, () => {
          if (arm.target !== target || arm.flight?.hold === true) return; // fired again, or cast on meanwhile
          arm.target = arm.firedSecs = null;
          w.hud?.update();
        });
      },
      roomsAlong(arm, to, rooms, toward) {
        const f = arm.flight;
        if (f != null && f.to === to && rooms !== null) f.rooms = spansOf(f.from, toward, rooms);
      },
      landRay(npc, on, part, outcome, at, from) {
        const arm = state.arms.get(npc.key);
        const hits = arm?.met?.get(on.key)?.landed !== true; // once a shot each
        arm?.met?.set(on.key, { outcome, landed: true });
        if (hits) {
          if (passesThrough(outcome)) w.npcGhost?.struck(on);
          state.land(npc, on, part, outcome, at, from);
        }
        if (passesThrough(outcome)) return;
        state.impact(npc, at, from, on, { part });
        if (outcome === "armour") w.npcArmour?.flash(on, part, at, from);
      },
      shieldStop(npcKey, shields, from, y, to) {
        const start = tmpBody.set(from.x, y, from.y);
        const at = w.shields?.stop(shields, start, start, to, w.shields.gunOf(npcKey)?.meta?.freqs) ?? null;
        if (at === null) return null;
        const face = w.shields.stoppedBy;
        return { at, reflect: face?.reflect === true ? { a: face.a, b: face.b } : null };
      },
      addBurst(burst) {
        state.landed.push(burst);
        if (state.landed.length > MAX_IMPACTS) state.landed.shift();
        state.writeImpacts();
      },
      addFlash(flash) {
        state.flashed.push(flash);
        if (state.flashed.length > MAX_FLASHES) state.flashed.shift();
        state.writeFlashes();
      },
      impact(npc, at, _from, on, { door, part } = {}) {
        const arm = state.arms.get(npc.key);
        const rgb = beamRgb(arm?.look?.color ?? defaultLook.color, state.pale);
        /** On someone, theirs. Else the room it is in, along its shot, else where it is */
        const room = on?.roomSlot.value ?? roomSlotAt(w, arm?.flight, at) ?? npc.roomSlot.value;
        /** On someone, it keeps to their part as they move — see `writeImpacts` */
        const bone = on === null ? undefined : bodyPart(on, part ?? null)?.bone;
        bone?.updateWorldMatrix(true, false);
        const follow = bone && { bone, local: at.clone().applyMatrix4(tmpInverse.copy(bone.matrixWorld).invert()) };
        state.addBurst({
          at: at.clone(),
          size: on === null ? 1 : impactSize.onNpc,
          rgb: [rgb.r, rgb.g, rgb.b],
          secs: w.gameTime.now(),
          room,
          lit: on?.npcLit.value ?? 0,
          thick: gunLooks[arm?.look?.kind ?? "phaser"].spark,
          door,
          follow,
        });
      },
      dropImpacts(gdKey) {
        const kept = state.landed.filter((l) => l.door !== gdKey);
        if (kept.length === state.landed.length) return;
        state.landed = kept;
        state.writeImpacts();
      },
      kick(npc, arm) {
        const { kick, shake } = gunForce[arm.look?.kind ?? "phaser"];
        npc.anim.kickRecoil(kick, shake);
        state.muzzleFlash(npc, arm);
      },
      muzzleFlash(npc, arm) {
        const kind = arm.look?.kind ?? "phaser";
        const size = gunLooks[kind].flash;
        const hand = arm.hand?.bone;
        if (size === 0 || hand === undefined) return;
        hand.updateWorldMatrix(true, false);
        state.addFlash({
          at: hand.localToWorld(new THREE.Vector3().fromArray(muzzleOf(kind))),
          way: new THREE.Vector3(0, -1, 0).transformDirection(hand.matrixWorld),
          size,
          look: flashLooks[kind],
          secs: w.gameTime.now(),
          room: npc.roomSlot.value,
          lit: npc.npcLit.value,
        });
      },
      writeImpacts() {
        const { impacts } = state;
        state.landed.forEach(({ at, size, rgb, secs, room, lit, thick, follow }, i) => {
          if (follow !== undefined) at.copy(follow.local).applyMatrix4(follow.bone.matrixWorld);
          put(impacts.atData, i, at.x, at.y, at.z, secs);
          put(impacts.lookData, i, rgb[0], rgb[1], rgb[2], size);
          put(impacts.roomData, i, room, lit, thick, 0);
        });
        upload(impacts, state.landed.length);
        w.r3f?.invalidate();
      },
      writeFlashes() {
        const { flashes } = state;
        state.flashed.forEach(({ at, way, size, look, secs, room, lit }, i) => {
          put(flashes.atData, i, at.x, at.y, at.z, secs);
          put(flashes.dirData, i, way.x, way.y, way.z, size);
          put(flashes.shapeData, i, look.spikes, look.long, look.wide, look.spin ? 1 : 0);
          flashes.roomData[2 * i] = room;
          flashes.roomData[2 * i + 1] = lit;
        });
        upload(flashes, state.flashed.length);
        w.r3f?.invalidate();
      },
      land(npc, dst, part, outcome, at, from) {
        const hits = outcome === "hit" || outcome === "wounded" || outcome === "pacified" || fells(outcome);
        const push = gunForce[state.lookOf(npc.key).kind].stagger;
        if (hits) void w.e.takeHit(dst.key, part, { at, from, outcome, push, by: npc.key });
        // armour blunts it: half the stagger
        else if (outcome === "armour") void staggerFromShot(w, dst, at.clone().sub(from), push / 2, npc.key);
        w.events.next({ key: "npc-shot", by: npc.key, npcKey: dst.key, part, outcome });
        if (hits === false && npc.key === w.player.key) w.hud?.say(outcome);
        // lowered here, not by `disarm`, whose `sync` would tick again mid-tick
        const theirs = state.arms.get(dst.key);
        const down = dst.anim.hurt !== null || dst.anim.staggering === true;
        if (hits && down && theirs !== undefined && lower(theirs))
          w.events.next({ key: "guns", armed: false, npcKeys: [dst.key] });
      },
      meetPart(npc, arm, dst, to) {
        const tip = tipOf(npc, arm, tmpTip);
        if (tip === null) return true; // no muzzle to tell from
        tmpShotRay.set(tip, tmpShotDir.subVectors(targetPoint(dst, to, tmpPart), tip).normalize());
        const met = partOnRay(dst, tmpShotRay, hitBones);
        if (met === null) return false;
        // the part it meets first, e.g. a forearm in the way
        Object.assign(to, { part: met.part, local: met.local.clone() });
        return true;
      },
      outcomeFor(npc, on, ray, part) {
        if (on.ghost === true) return "ghost"; // passes through, whatever decides
        const arm = state.arms.get(npc.key);
        const known = arm?.met?.get(on.key)?.outcome;
        if (known !== undefined) return known;
        /** Shown and not on auto, the debug badge overrides `decide` */
        const forced = w.debug?.hudDebugShown.includes("phaser") === true && w.debug.shotAuto !== true;
        let decided = forced ? w.debug.forceShot : undefined;
        try {
          decided ??= state.decide?.({ by: npc.key, npcKey: on.key, ray, part, kind: arm?.look?.kind ?? "phaser" });
        } catch (e) {
          console.warn("w.guns.decide threw", e);
        }
        const outcome = decided ?? w.debug?.forceShot ?? "hit";
        arm?.met?.set(on.key, { outcome, landed: false });
        return outcome;
      },
      passOn(npc, arm, shot) {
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
          const outcome = w.npcGhost?.ghosts.get(on.key)?.look ?? state.outcomeFor(npc, on, "beyond", part);
          shot.beyond.push({ npcKey: on.key, part, local, outcome });
          if (passesThrough(outcome) === false) {
            [shot.past, shot.pastHit] = [{ x, y }, false]; // it ends on them, who are landed instead
            break;
          }
          w.npcGhost?.ghost(on, outcome); // one, or kept one, as it passes through
        }
        w.r3f?.invalidate();
      },
      shoot(npc, arm, to) {
        const dst = w.n[to.npcKey];
        arm.met = new Map();
        /** Aimed at a point, the line from the muzzle through it meets no part of them: it passes there */
        const clear = dst !== undefined && to.local != null && state.meetPart(npc, arm, dst, to) === false;
        const outcome = dst === undefined ? (w.debug?.forceShot ?? "hit") : state.outcomeFor(npc, dst, "own", to.part);
        const shot: ArmShot = { to, outcome, through: null, past: null, beyond: null, spreading: true };
        arm.shot = shot;
        void state.fireSpread(npc, arm).then(() => {
          shot.spreading = false;
          w.r3f?.invalidate();
        });
        state.kick(npc, arm);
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
          state.roomsAlong(arm, to, shot.rooms, through);
          if (passing) {
            [shot.past, shot.pastHit] = [cast?.past ?? null, cast?.hit ?? false];
            if (tested)
              shot.beyond = []; // see `strikeTested`
            else state.passOn(npc, arm, shot);
          }
          w.r3f?.invalidate();
        };
        // the red dot's cast, else one from the muzzle through them
        if (to.along !== undefined) return void along(to.along);
        const muzzle = muzzleAt(npc, arm);
        const run = Math.hypot(through.x - muzzle.x, through.z - muzzle.y) || 1;
        const dir = { x: (through.x - muzzle.x) / run, y: (through.z - muzzle.y) / run };
        void castThrough(w, muzzle, dir, run + wieldConfig.passMax).then(along);
      },
      repoll() {
        for (const arm of state.arms.values()) arm.npcPolledSecs = -Infinity;
        state.sync();
      },
      letGo(npcKey) {
        const npc = w.n?.[npcKey];
        const key = w.e.gunOf(npcKey)?.key;
        if (npc?.anim.dead !== true || key === undefined) return void state.dropping.delete(npcKey);
        if (npc.anim.fall != null && npc.anim.fall.body == null) return; // still falling
        state.dropping.delete(npcKey);
        /** Their forearm: its origin the elbow, its `-y` down to the grip */
        const forearm = state.arms.get(npcKey)?.hand?.bone;
        if (forearm === undefined) return void w.e.dropItem(npcKey, key, { x: npc.position.x, y: npc.position.z });
        const elbow = forearm.getWorldPosition(tmpLetGo);
        const grip = forearm.localToWorld(tmpLetGoGrip.set(0, -wieldConfig.grip, 0));
        // barrel along the forearm, a little past the hand
        const lie = Math.atan2(grip.z - elbow.z, grip.x - elbow.x);
        const by = deathConfig.letGoBy;
        w.e.dropItem(npcKey, key, { x: grip.x + Math.cos(lie) * by, y: grip.z + Math.sin(lie) * by, lie });
      },
      place(npcKey, kind, at, base, lie) {
        const { reach, crouchSecs, reachSecs } = inventoryConfig;
        const secs = base < reach.raisedFrom ? crouchSecs : reachSecs;
        const { quat } = lyingGun(kind, at, base, 0, false, lie);
        state.placing.set(npcKey, { quat, since: w.gameTime.now(), secs });
      },
      syncLying(decorKeys) {
        for (const key of decorKeys ?? Object.keys(w.decor.runtime.byKey)) {
          const def = w.decor.runtime.defByKey[key];
          const d = w.decor.runtime.byKey[key];
          const kind = def?.meta?.item;
          if (def?.type !== "quad" || d === undefined || isGunKind(kind) === false) {
            state.lying.delete(key);
            continue;
          }
          const base = (Number(def.y3d) || 0) - Number(def.meta?.h ?? decorCuboidHeight);
          const slot = slotOf(d.meta.gmId, d.meta.roomId);
          const lie = typeof def.meta?.lie === "number" ? def.meta.lie : seededLie(key);
          const lying = lyingGun(kind, d.bounds.center, base, slot, def.meta?.scope === true, lie);
          state.lying.set(key, lying);
          // on the floor, stepped over: its body fitted to it as it lies
          const { hw, hd, ry, top } = lying.foot;
          if (base < floorItemAbove)
            w.decor.addItemBody(key, boxBody(d.bounds.center.x, d.bounds.center.y, ry, hw, hd, top));
        }
        state.sync();
      },
      repairAims() {
        for (const npc of Object.values(w.n ?? {})) {
          const { anim } = npc;
          const arm = state.arms.get(npc.key);
          // only an arm entry poses or aims with a gun: left over without one, e.g. from code since hot reloaded
          if (arm === undefined && isGunPose(anim.upper.key)) anim.setUpper(null);
          if (arm === undefined && isGunPose(anim.upperLeft.key)) anim.setUpper(null, { side: "left" });
          if (anim.upper.aim?.hold !== undefined && anim.upper.aim !== arm?.armAim) anim.upper.aim = null;
        }
        w.r3f?.invalidate();
      },
      respawned(npcKey) {
        const [arm, npc] = [state.arms.get(npcKey), w.n?.[npcKey]];
        if (arm?.armed !== true || npc === undefined) return;
        state.disarm(npcKey);
        // at rest before they fade back in, so it never shows where it was
        if (isGunPose(npc.anim.upper.key)) npc.anim.setUpper(null, { fadeSecs: wieldConfig.snapSecs });
      },
      sync() {
        state.onTick(w.disabled === true); // paused: nothing fades, so a change is at once
        w.r3f?.invalidate();
        w.hud?.update();
      },
      wallAhead(npc, room) {
        const arm = state.arms.get(npc.key);
        if (arm?.armed !== true || arm.cast === null) return null;
        const { wallRoom, obstacles } = arm.reach;
        const near = room + wallOutset;
        const { gunBelowHead, gunDrop, gunClear, crouchLean } = wieldConfig;
        /** A half-crouched gun's underside, which low cover stays under */
        const underside = w.npc.headYByPose.crouch_half * npc.heightScale - gunBelowHead - gunDrop;
        return (
          wallRoom + crouchLean[npc.anim.crouchLevel] < near ||
          obstacles.some((o) => o.dist < near && o.top + gunClear > underside)
        );
      },
      wield(npc, arm, delta) {
        const secs = w.gameTime.now();
        // one shot only: lowered once it is over, or given up on
        const over = arm.target === null && arm.beam.locked.presence === 0; // its beam faded first
        if (arm.lowerAt !== null && arm.armed === true && (over || secs >= arm.lowerAt)) {
          lower(arm);
          arm.lowerAt = null;
          w.hud?.update();
          w.events.next({ key: "guns", armed: false, npcKeys: [npc.key] });
        }
        const { upper, upperLeft, posture, crouchLevel } = npc.anim;
        const kind = arm.look?.kind ?? "phaser";
        /** Raised, stood or half crouched, the left hand steadies it unless one-handed. Sat too, if it takes two */
        const upright = posture === "stand" || (posture === "sit" && gunConfig[kind].hands === 2);
        const steadied = arm.armed === true && arm.oneHanded !== true && upright && crouchLevel < 2;
        const shownClip = upper.target === 1 && upper.key !== null ? npc.clips[upper.key].name : null;
        const gripClip = shownClip === "phaser_aim_tuck" || shownClip === "phaser_aim_draw_in";
        /** Lowered and held up out of the way, fully crouched: the left hand holds it too, so its swing keeps in */
        const heldUp =
          arm.armed === false && upper.target === 1 && upper.key === aimClips(posture).avoid && crouchLevel === 2;
        /** Psi raised, asked only when it may give way to the left hand, or keep it */
        const psi = (arm.armed === true ? steadied || gripClip : heldUp) && w.e.isPsiRaised(npc.key);
        const leftFree = upperLeft.key === null || isGunPose(upperLeft.key);
        /** Steadied, tucked or held up, the left hand takes the gun too, if it is free and psi is not raised */
        const grip = (steadied || shownClip === "phaser_aim_tuck" || heldUp) && leftFree && psi === false;
        /** At the hip, the left hand steadies it, lowering psi */
        const hipGrip = shownClip === "phaser_aim_draw_in" && (leftFree || psi);
        npc.anim.support.on = (arm.armed === true || heldUp) && (grip || hipGrip);
        npc.anim.support.grip = supportGrips[kind];
        if (hipGrip && psi) {
          w.e.setPsi(false, npc.key); // the left hand leaves their temple for the gun
          w.hud?.update();
        }
        const onKey = arm.target?.npcKey ?? arm.toward;
        /** Whom they are on, else pointing at */
        const on = onKey === null ? undefined : w.n[onKey];
        const inReach = state.wieldReach(npc, arm, on);
        const { armed } = arm;
        const target =
          armed === true && arm.target !== null && arm.target.npcKey !== null ? w.n[arm.target.npcKey] : undefined;
        /** A shot at no one, along their aim */
        const free = armed === true && isFreeShot(arm.target) ? arm.target : null;
        state.recast(npc, arm, target, secs);
        const { avoid, swingHit } = state.wieldBlock(npc, arm, target, secs);
        state.wieldStance(npc, arm, state.wieldPose(npc, arm, avoid, swingHit));
        arm.snap = false;
        const heldAt = state.wieldFacing(npc, arm, target, free);
        state.wieldPitch(npc, arm, heldAt, delta, secs);
        state.wieldAim(npc, arm, on, inReach, delta);
        state.wieldBeam(npc, arm, target, free, inReach, avoid, secs);
      },
      wieldAim(npc, arm, on, inReach, delta) {
        const { anim } = npc;
        const { armed } = arm;
        const sat = anim.posture === "sit";
        const lain = anim.posture === "lie";
        arm.gliding = false;
        // lowered and down, its aim and held line let go of: it follows the beam, as a raise starts from
        if (
          armed === false &&
          isGunPose(anim.upper.key) === false &&
          (arm.hold?.ramp ?? 0) === 0 &&
          anim.upper.aim !== arm.armAim
        ) {
          if (arm.armAim !== null) arm.armAim.at = arm.beam.at;
          return;
        }
        // the arm's aim
        const { beam } = arm;
        arm.armAim ??= { at: beam.at, from: muzzle, weight: 0 };
        /** Stood and tilted with no beam, along the pitched aim */
        const tilted = arm.pitch !== 0 && beam.shown.presence === 0 ? state.aimRay(npc.key, tmpAimRay) : null;
        /** Raised, or still coming down: lowered at once, a pose drawn stood would swing the arm up */
        const aiming = armed === true || isGunPose(anim.upper.key);
        if (aiming === true && (sat === true || lain === true)) {
          // sat or lain the arm points as it comes up or down, swung far from the pose, which was drawn stood
          const want = armAimAt(npc, arm, on, inReach, tmpArmWant);
          const at = glideArmAt(npc, arm, want, delta);
          if (at.equals(want) === false) w.r3f?.invalidate(); // still on its way: the frameloop is on demand
          // drawn in, it gives way to the pose as that swaps in, and takes over again as it swaps back
          const { key, swap } = anim.upper;
          const s = swap * swap * (3 - 2 * swap);
          Object.assign(arm.armAim, { at, weight: key === aimClips(anim.posture).avoid ? 1 - s : s, maxRad: Math.PI });
        } else if (tilted !== null) {
          // tilted, along its pitched aim, as far as tilted: level, the pose's own
          const at = tilted.at(wieldConfig.aimAhead, (arm.tiltAt ??= new THREE.Vector3()));
          const weight = Math.min(1, Math.abs(arm.pitch) / wieldConfig.pitchFullRad);
          Object.assign(arm.armAim, { at, weight, maxRad: undefined });
        } else {
          // the arm follows the beam
          Object.assign(arm.armAim, { at: beam.at, weight: eased(beam.shown.presence), maxRad: undefined });
        }
        arm.armAim.head = sat === true ? 0 : undefined; // sat, their turn has the head on them already
        // stood, the muzzle held on the aim's line, as the red dot is
        const stood = sat === false && lain === false;
        const holding = armed === true && stood && anim.upper.key !== aimClips(anim.posture).avoid; // not drawn in
        const hold = (arm.hold ??= { line: new THREE.Ray(), ramp: 0, weight: 0 });
        /** Drawn in by a wall, it lets go as quickly as the pose swaps in */
        const rampSecs = holding === false && arm.armHit === true ? wieldConfig.wallDrawInSecs : upperFadeSecs;
        hold.ramp = THREE.MathUtils.clamp(hold.ramp + (holding ? delta : -delta) / rampSecs, 0, 1);
        hold.weight = eased(hold.ramp);
        if (hold.weight > 0 && stood) holdLineOf(npc, arm, hold.line);
        arm.armAim.hold = hold.weight > 0 && stood ? hold : undefined;
        if (anim.upper.aim === null || anim.upper.aim === arm.armAim) anim.upper.aim = aiming ? arm.armAim : null;
      },
      wieldBeam(npc, arm, target, free, inReach, avoid, secs) {
        const { anim } = npc;
        const { armed, beam } = arm;
        // in hand whilst they carry it and stand, raised or lowered — or still armed, having just lost it
        beam.gun.target = armed === true || state.holds(npc.key) ? 1 : 0;
        // gone at once between the two halves of a teleport, and as they sit or lie, unless raised: rested lain, it stays in hand
        const seated = w.npc.npcToDoable[npc.key] != null && armed === false;
        if (leaving(npc)) beam.gun.target = beam.gun.presence = 0;
        else if (seated) {
          // lowered sat, it shrinks into the hand only as the arm comes back down
          const lowering = isGunPose(anim.upper.key) ? anim.upper.blend / wieldConfig.handBlend : 0;
          beam.gun.target = lowering > 0 ? 1 : 0;
          beam.gun.presence = Math.min(beam.gun.presence, lowering);
        } else if (beam.gun.target === 1 && beam.gun.presence === 0) beam.gun.presence = 1; // e.g. armed throughout
        const locking = (target !== undefined && arm.sight.inSight === true && inReach) || free?.at != null;
        /** The arm is all the way up: no beam on its way there, nor any left as it comes down */
        const clipsNow = aimClips(anim.posture);
        const up = anim.upper.key === clipsNow.pose || (arm.hip === true && anim.upper.key === clipsNow.avoid);
        const raised = armed === true && up && anim.upper.blend === 1;
        /** Free to fire: not drawn in, or drawn in to the hip */
        const shoots = avoid === false || arm.hip === true;
        // a shot at no one looks along their aim once raised, so it fires where they then face
        if (free !== null && free.at === null && free.casting === false && raised === true && shoots) {
          void state.castAlong(npc, arm, free);
        }
        /** Raised and on target: else a shot lands unseen, or off the barrel, the lock being quicker than the arm */
        const ready = locking && raised && onLine(npc, arm, target);
        // the beam waits too, or the arm, which follows it, swings round ahead of their turn
        beam.shown.target = ready && shoots ? 1 : 0;
        if (armed === false) beam.shown.presence = beam.locked.presence = 0;
        if (shoots) beam.next = ready ? arm.target : null;

        // a shot is short: then they let go of whom they were on, still drawn. One at no one gives up as soon, unfired
        if ((target === undefined || beam.locked.presence === 0) && free === null) arm.firedSecs = null;
        else if (secs - (arm.firedSecs ??= secs) > wieldConfig.fireSecs) {
          arm.target = arm.firedSecs = null;
          w.hud?.update();
        }
      },
      wieldBlock(npc, arm, target, secs) {
        const { anim } = npc;
        const { armed } = arm;
        const lain = anim.posture === "lie";
        // lowered, only whilst coming down or crouched (`tucked`): what it would swing through or meet
        if (
          armed === false &&
          anim.crouched === false &&
          anim.running === false &&
          isGunPose(anim.upper.key) === false
        ) {
          arm.shielded = false;
          // nothing is cast whilst lowered, so the last goes stale, e.g. cast sat at a table
          if (arm.cast !== null)
            [arm.cast, arm.reach, arm.holdUntil] = [null, { obstacles: [], wallHit: false, wallRoom: Infinity }, 0];
          return { avoid: false, swingHit: false };
        }
        if (armed === true) {
          state.wieldPoll(npc, arm, secs);
          state.leadWall(npc, arm);
        } else arm.shielded = false;
        const swingHit = meetObstacles(npc, arm);
        /** Locked on someone the last cast looked for and could not see: drawn in until it can */
        const blind =
          target !== undefined &&
          arm.casting === false &&
          arm.sight.inSight === false &&
          arm.cast?.target === target.key;
        const blocked =
          armed === true &&
          (arm.armHit === true || arm.shielded || blind || arm.npcHit || arm.drawnIn === true || arm.steep === true);
        // lain, only by a cast as they lie now: a roll leaves the last one stale
        if (blocked === true && (lain === false || isCastCurrent(arm, npc, target) === true)) {
          arm.holdUntil = secs + wieldConfig.holdSecs;
          arm.heldBy = arm.npcHit
            ? "someone in the way"
            : arm.armHit === true
              ? arm.reach.wallHit
                ? "a wall"
                : "an obstacle"
              : arm.shielded
                ? "a shield"
                : blind
                  ? "the target out of sight"
                  : arm.drawnIn === true
                    ? "a draw-in by hand"
                    : "too steep an aim";
          // someone close or a wall draws it in as far as the room needs, whatever else does: one clip serves
          arm.drawsIn = arm.npcHit || arm.reach.wallHit;
        }
        return { avoid: armed === true && arm.holdUntil > secs, swingHit };
      },
      wieldFacing(npc, arm, target, free) {
        const { anim } = npc;
        const { armed } = arm;
        /** Raised, or swapping one raised gun for another */
        const held = armed === true || state.swapping.has(npc.key);
        const sat = anim.posture === "sit";
        const lain = anim.posture === "lie";
        // the aim — only ours, so a look still turns them: at the target, else held so a move strafes
        const { face } = anim;
        /** The middle of the part their aim is held on, untargeted */
        const heldAt = target === undefined && free === null ? heldPoint(w, npc, arm) : null;
        /** Where they lock on, on the ground: their target's part, where a shot at no one ends, or the part held */
        const lockAt =
          target !== undefined
            ? lockPoint(target, arm)
            : free?.at != null
              ? { x: free.at.x, y: free.at.z }
              : heldAt === null
                ? null
                : { x: heldAt.x, y: heldAt.z };
        // lowered, on no one: no aim nor turn of ours to keep or let go
        if (held === false && lockAt === null && arm.ownAim == null && arm.ownTurn !== true) return heldAt;
        if (sat === true) {
          // sat they turn their head, not round: and only ours to put back
          if (face.aim !== null && face.aim === arm.ownAim) face.aim = arm.ownAim = null;
          if (lockAt !== null) anim.turnTo(bearingPast(npc, lockAt, arm.muzzleRight));
          else if (arm.ownTurn === true && armed === false) anim.turnTo(null); // kept whilst raised
          arm.ownTurn = lockAt !== null || (arm.ownTurn === true && armed === true);
        } else if (lain === true) {
          // lain they do not turn: their arm and head do
          if (face.aim !== null && face.aim === arm.ownAim) face.aim = arm.ownAim = null;
        } else if (face.aim === null || face.aim === arm.ownAim) {
          /** On a move told not to strafe, whose forward gait a held aim would slide */
          const forwardOnly = npc.isMoving() && anim.strafe.on !== true && anim.strafe.asked !== null;
          if (lockAt !== null) arm.lockAim.at = bearingPast(npc, lockAt, arm.muzzleRight);
          face.aim = arm.ownAim = lockAt !== null ? arm.lockAim : held && forwardOnly === false ? heldAim : null;
        }
        return heldAt;
      },
      wieldPitch(npc, arm, heldAt, delta, secs) {
        const { pitchMaxRad } = wieldConfig;
        if (heldAt === null) arm.steep = false;
        // its tilt, eased between detents, or to the part held: settled, nothing to do
        if (heldAt === null && arm.pitch === clampedPitch(arm)) return;
        const aimNow = heldAt === null ? null : state.aimOf(npc.key);
        if (aimNow !== null && heldAt !== null) {
          // about the shoulder, which the line passes through
          const [sx, sz] = shoulderLine(npc, arm);
          const want = Math.atan2(heldAt.y - gunY(npc), Math.hypot(heldAt.x - sx, heldAt.z - sz));
          // too steep to aim at stood, e.g. someone close and crouched: capped, and drawn in
          arm.steep = Math.abs(want) > pitchMaxRad;
          arm.pitchAt = THREE.MathUtils.clamp(want, -pitchMaxRad, pitchMaxRad);
        }
        const pitchTo = clampedPitch(arm);
        arm.pitch = (arm.pitch ?? 0) + (pitchTo - (arm.pitch ?? 0)) * (1 - Math.exp(-delta / wieldConfig.tiltSecs));
        if (Math.abs(pitchTo - arm.pitch) < 1e-4) arm.pitch = pitchTo;
        else w.r3f?.invalidate();
        // aimed once, let go of as it settles: their facing and pitch stay
        if (aimNow !== null && heldAt !== null && arm.aimAt?.held === false) {
          const bearing = geomService.getThreeRotationY(heldAt.z - aimNow.from.y, heldAt.x - aimNow.from.x);
          const settled = arm.pitch === pitchTo && Math.abs(deltaAngle(aimNow.bearing, bearing)) < wieldConfig.aimedRad;
          if (settled || secs - arm.aimAt.secs > wieldConfig.aimSecs) arm.aimAt = null;
        }
      },
      wieldPoll(npc, arm, secs) {
        // through their room, and past a door they are near: the crowd's neighbours stop short of the gun.
        // Shields too, which barely move: the rays lead by their velocity, and a draw-in holds `holdSecs`
        const pollSecs = npc.key === w.player.key ? wieldConfig.sampleSecs : wieldConfig.npcPollSecs;
        if (secs - arm.npcPolledSecs < pollSecs) return;
        /** Led by the time before the arm is in: until the next poll, then a draw-in */
        /** In their room, or near a door they are near: the arm may reach through it */
        const others = w.npc.near.atDoors(npc.key, w.npc.near.inReach(npc.key, 0));
        if (arm.polledCrouch !== npc.anim.crouchLevel) {
          [arm.npcHit, arm.hipHit, arm.polledCrouch] = [false, false, npc.anim.crouchLevel];
        }
        const leadSecs = pollSecs + wieldConfig.drawInSecs;
        /** Its own bearing and, turning, those it sweeps through: what it meets there it meets now */
        const ahead: Bearings = [undefined, ...turnBearings(npc, arm)];
        const met = state.armMeetsNpc(npc, arm, secs, leadSecs, others, ahead);
        arm.npcHit = met !== null;
        arm.npcSoon = met !== null && met <= pollSecs + wieldConfig.quickDrawInSecs;
        const tuck = npc.muzzleAvoid === "tuck";
        const hadHipHit = arm.hipHit;
        arm.hipHit = met !== null && tuck && state.hipMeetsNpc(npc, arm, pollSecs, others, ahead);
        /** As far in as the nearest body or wall ahead needs. It comes out again only once clear by `clearM`, ahead or aside */
        const [bodies, wideBodies] =
          met !== null && tuck ? roomAhead(npc, arm, others, pollSecs, ahead, poseConfig.clearM) : [Infinity, Infinity];
        const wall = arm.reach.wallRoom - wieldConfig.gunWidth;
        const [room, wide] = [Math.min(bodies, wall), Math.min(wideBodies, wall - poseConfig.clearM)];
        const { upper } = npc.anim;
        /** An obstacle or shield, not a wall: to the hip */
        const full = arm.shielded || (arm.armHit === true && arm.reach.wallHit === false);
        const extra = gunExtraOf(arm); // the muzzle reaches further by the gun's length
        /** At the hip a long gun still reaches the wall, so it flips too. Flipped, it needs `clearM` more to come down */
        const hipRoom = wall - extra - (hadHipHit ? poseConfig.clearM : 0);
        if (tuck && arm.reach.wallHit && hipRoom < wieldConfig.drawAhead[wieldConfig.drawAhead.length - 1])
          arm.hipHit = true;
        const fit = THREE.MathUtils.clamp(upper.drawTo, drawOf(room - extra), drawOf(wide - extra));
        upper.drawTo = !tuck || (met === null && arm.reach.wallHit === false) ? 0 : full ? 1 : fit;
        // in by the next poll, or the draw-in's own time if sooner
        const inSecs = Math.min(pollSecs, wieldConfig[arm.npcSoon ? "quickDrawInSecs" : "drawInSecs"]);
        upper.drawRate = Math.max(0, upper.drawTo - upper.draw) / inSecs;
        /** Their arm at full reach would meet a shield: drawn in, as from a wall */
        const freqs = w.shields?.freqsOf(npc.key);
        const shielded =
          freqs !== undefined && armEnds(npc, arm).some(({ from, to }) => w.shields.reaches(from, to, freqs));
        if (shielded && npc.key === w.player.key) w.hud?.say("weapon suppressed"); // each poll, so it stays whilst so
        arm.shielded = shielded;
        arm.npcPolledSecs = secs - w.gameTime.random() * pollSecs * 0.5; // jittered, so the armed do not all poll on one frame
      },
      wieldPose(npc, arm, avoid, swingHit) {
        const { anim } = npc;
        const { armed } = arm;
        const lain = anim.posture === "lie";
        const clips = aimClips(anim.posture);
        // the pose, over their right arm — only ours, never another's e.g. a reach
        /** Lain, rested instead of drawn in: unless the arm is on top, free to draw in */
        const rested = avoid && lain && lieAim[anim.pose]?.drawIn !== true;
        /** Crouched or running and not raised, the gun is held up out of the way: a run's swing took it 0.8m ahead */
        // still rising from a crouch, it stays up: let down at once, it ran ahead of the body
        const tucked =
          armed === false &&
          (anim.crouched || anim.running || (isGunPose(anim.upper.key) && anim.rising)) &&
          state.holds(npc.key);
        // raised, a `tuck` skin draws it in for someone close or a wall, else tucks it. Lowered, it flips
        // a clip being let go of is kept: a swap would swing the arm on the way down
        if (armed === true || anim.upper.target === 1) {
          /** Shown by a wall at the gun's side, the original flip: the out one reaches 7cm wider */
          const byWall =
            anim.upper.key === clips.avoid &&
            anim.upper.target === 1 &&
            wallAtGunSide(npc, arm, w.gameTime.now(), npc.key === w.player.key);
          const flipClip = byWall ? "phaser_aim_avoid" : clips.avoid;
          // fully crouched, tucked it met their thighs: at the hip it clears them
          const flip =
            npc.muzzleAvoid === "flip" ||
            armed === false ||
            arm.hipHit ||
            (arm.drawsIn !== true && anim.crouchLevel === 2);
          const clip = flip ? flipClip : arm.drawsIn === true ? "phaser_aim_draw_in" : "phaser_aim_tuck";
          npc.setAvoidClip(clip, arm.npcSoon ? wieldConfig.quickDrawInSecs : undefined); // quick if contact is due
        }
        arm.hip = armed === true && avoid && npc.clips[clips.avoid] === w.npc.clips.phaser_aim_draw_in;
        const goal = tucked ? clips.avoid : armed === false || rested ? null : avoid ? clips.avoid : clips.pose;
        const sat = anim.posture === "sit";
        const shown = anim.upper.target === 1 ? anim.upper.key : null;
        const shownLeft = anim.upperLeft.target === 1 ? anim.upperLeft.key : null;
        // lowered, at rest or coming down: nothing of ours to put on or let go of
        if (armed === false && tucked === false && isGunPose(shown) === false && isGunPose(shownLeft) === false)
          return false;
        const settled = anim.upper.blend === 1 && anim.upper.swap === 1;
        /** Stood before an obstacle its swing would meet, the arm goes by `avoid` */
        const via = swingHit && anim.posture === "stand" && tucked === false;
        // raised from rest only once a cast says which way
        const waiting =
          armed === true && goal === clips.pose && shown === null && arm.casting === true && arm.snap !== true;
        const pose = waiting ? null : via ? byAvoid(goal, shown, settled, clips) : goal;
        if (pose === null) {
          // raised still, lain, it is rested slowly. Lowered stood still, by `sitArmVia`, its arc kept in. Not an arm `setNearWall` drew in
          if (isGunPose(shown) && shown !== anim.wall.armIn)
            anim.setUpper(null, {
              fadeSecs: armed ? wieldConfig.lainLowerSecs : undefined,
              // walking, its swing would take the hand out. A folded flip folds back, else its forearm rolls out
              byWall: arm.armHit || (armed === false && anim.moving === false && anim.upper.fold === false),
            });
        } else if ((pose !== shown || (arm.snap && settled === false)) && (shown === null || isGunPose(shown))) {
          // in before the hand goes through — and a raise from rest keeps the clip's own pace
          const swapSecs =
            pose === clips.avoid
              ? wieldConfig[
                  arm.armHit ? "wallDrawInSecs" : anim.crouched || arm.npcSoon ? "quickDrawInSecs" : "drawInSecs"
                ]
              : shown === null
                ? undefined
                : wieldConfig.drawOutSecs;
          // held out of the way, it folds at the elbow first, else a run's lowering swings the hand out
          anim.setUpper(pose, { swapSecs, past: sat, byWall: arm.armHit, snap: arm.snap, fold: tucked });
        }
        // the left arm drawn in with the right, so a run's guard keeps off the wall: only ours, never psi's or a reach
        const leftPose = pose === clips.avoid && tucked === false ? pose : null;
        if (
          (leftPose !== shownLeft || (arm.snap && leftPose !== null)) &&
          (shownLeft === null || isGunPose(shownLeft))
        ) {
          anim.setUpper(leftPose, { side: "left", fadeSecs: wieldConfig.drawInSecs, snap: arm.snap });
        }
        /**
         * Past an obstacle or by a wall, not before the arm is up: the stance's own arm would swing the gun through it.
         * Raised from rest, not before a cast says which.
         */
        return (
          (waiting === false && via === false && arm.armHit === false) ||
          arm.ownIdle !== null ||
          (isGunPose(anim.upper.key) && settled)
        );
      },
      wieldReach(npc, arm, on) {
        const { anim } = npc;
        const lain = anim.posture === "lie";
        /** They aim at them only within reach: sat, within `sitTurn`'s aim, lain, from a pose whose `lieAim` holds them */
        let inReach = lain === false && (on === undefined || anim.canAimAt(on.point));
        if (arm.armed === true && lain === true) {
          // so the arm stays there once they are gone, e.g. shot
          if (on !== undefined) arm.pointAt = Object.assign(arm.pointAt ?? { x: 0, y: 0 }, on.point);
          // they roll to point there, if they can
          const onto = arm.pointAt === null ? null : anim.lieAimPoseFor(arm.pointAt);
          if (onto !== null) anim.rollOnto(onto);
          inReach = on !== undefined && onto === anim.pose;
        }
        return inReach;
      },
      wieldStance(npc, arm, armUp) {
        const { anim } = npc;
        const { armed } = arm;
        if (armed === false && arm.ownIdle === null) return; // lowered, none of ours to put back
        // the stance — theirs to stand in, and only ours to put back. Sat, lain or crouched, the seat's, bed's or crouch's
        const stance =
          armed === true && anim.posture === "stand" && anim.crouched === false && armUp
            ? aimClips("stand").pose
            : null;
        if (stance !== arm.ownIdle) {
          const from = clipKeyOf(anim.idleClip);
          if (arm.ownIdle === null) arm.idleBefore = from;
          const to = stance ?? arm.idleBefore ?? from;
          if (arm.ownIdle === null || arm.ownIdle === from) {
            anim.idleClip = npc.clips[to]; // else another's since, e.g. they sat
            if (anim.moving === false && anim.pose === from) anim.setPose(to, { fade: arm.snap ? 0 : undefined });
          }
          arm.ownIdle = stance;
        }
      },
      flushCasts() {
        if (state.castQueue.length === 0) return;
        const queued = state.castQueue.splice(0);
        const segs = queued.flatMap((x) => x.segs);
        w.e.raycasts(segs, { key: "guns" }).then(
          (results) => {
            let i = 0;
            for (const { segs, resolve } of queued) resolve(results.slice(i, (i += segs.length)));
          },
          () => queued.forEach(({ segs, resolve }) => resolve(segs.map(() => null))),
        );
      },
      queueCasts(segs) {
        return new Promise((resolve) => state.castQueue.push({ segs, resolve }));
      },
      async fireSpread(npc, arm) {
        if (arm.look.kind !== "shotgun") return;
        const muzzle = muzzleAt(npc, arm);
        arm.spread = null;
        const room = w.findRoomContaining(muzzle, true)?.grKey;
        arm.spread = await state.castSpread(npc, muzzle, armBearingOf(npc, arm), room);
      },
      async castSpread(npc, from, bearing, grKey) {
        const run = wieldConfig.alongMax;
        const { angles } = shotgunRays;
        const aim = state.aimOf(npc.key);
        const y = aim?.y ?? wieldConfig.castY;
        const pitch = aim?.pitch ?? 0;
        const ways = angles.map((angle) => ({ x: -Math.sin(bearing + angle), y: -Math.cos(bearing + angle) }));
        const segs = ways.map((way) => ({
          src: from,
          dst: { x: from.x + way.x * run, y: from.y + way.y * run },
          offMap: true,
          grKey,
        }));
        const results = await state.queueCasts(segs);
        // each to its wall, else an obstacle or decor, else a shield first
        const ends = segs.map(({ dst }, i) => {
          const result = results[i];
          let hit = result?.hit ?? dst;
          const solid = result == null ? null : solidStop(result, y, pitch, Math.hypot(hit.x - from.x, hit.y - from.y));
          if (solid !== null) hit = { x: from.x + ways[i].x * solid.dist, y: from.y + ways[i].y * solid.dist };
          const stopped = state.shieldStop(npc.key, results[i]?.shields ?? [], from, y, tmpFree.set(hit.x, y, hit.y));
          return { at: stopped === null ? hit : { x: stopped.at.x, y: stopped.at.z }, face: stopped?.reflect ?? null };
        });
        // off a reflecting one each bar its middle bounces on: the shot's own line's is its own (`bounce`)
        const legs = await state.castLegs(
          npc,
          ends.map(({ at, face }, i) => (face === null || angles[i] === 0 ? null : { at, way: ways[i], face })),
          y,
        );
        return ends.map(({ at }, i) => ({
          dist: Math.hypot(at.x - from.x, at.y - from.y),
          leg: legs[i],
          legEnd: legs[i]?.end ?? null,
        }));
      },

      recast(npc, arm, target, secs) {
        if (arm.armed === false || arm.casting === true || secs - arm.castSecs < wieldConfig.sampleSecs) return;
        if (isCastCurrent(arm, npc, target) === true) return; // nothing has changed: neither they, their target, nor a door
        const { x, z } = npc.position;
        const ry = armBearingOf(npc, arm);
        const [tx, tz] = target === undefined ? [0, 0] : [target.position.x, target.position.z];

        const cast = { x, z, ry, tx, tz, target: target?.key ?? null };
        arm.cast = cast;
        arm.castSecs = secs;
        arm.casting = true;
        const muzzle = muzzleAt(npc, arm);
        /** Each looked up once, not per ray: their point's room, and their muzzle's, `undefined` beyond a wall */
        const [pointRoom, muzzleRoom] = [
          w.findRoomContaining(npc.point, true)?.grKey,
          w.findRoomContaining(muzzle, true)?.grKey,
        ];
        /** Its muzzle beyond a wall casts nothing: from their point instead */
        const [from, fromRoom] = muzzleRoom === undefined ? [npc.point, pointRoom] : [muzzle, muzzleRoom];
        /** Turning, the gun's side at the bearing they turn to as well: the cast's answer comes after the turn has begun */
        const turnTo = turnBearings(npc, arm).at(-1);
        const ends = [...armEnds(npc, arm, ry), ...(turnTo === undefined ? [] : armEnds(npc, arm, turnTo).slice(-1))];
        const part = target === undefined ? null : targetPoint(target, arm.target, tmpPart);
        // a seg not cast reads as blocked. A reach ending off the map meets the hull's walls first
        const casts = state.queueCasts([
          ...ends.map(({ from, to }) => ({ src: from, dst: to, offMap: true, grKey: pointRoom })),
          ...(part === null ? [] : [{ src: from, dst: { x: part.x, y: part.z }, grKey: fromRoom }]),
        ]);
        const arms = casts.then((results): ArmReach => {
          const lean = wieldConfig.crouchLean[npc.anim.crouchLevel];
          const rays = ends.map(({ at }, i) => {
            const hit = results[i]?.hit;
            /** Its hit's distance ahead along the gun's line, at the ray's bearing. Not cast (`undefined`), it is blocked */
            const along = (p: Geom.VectJson) => (p.x - x) * -Math.sin(at) + (p.y - z) * -Math.cos(at) - lean;
            const ahead = hit === null ? Infinity : hit === undefined ? 0 : along(hit);
            return { hit: hit !== null, obstacles: results[i]?.obstacles ?? [], ahead };
          });
          const wallRoom = Math.min(...rays.map((r) => r.ahead));
          return { obstacles: distinctObstacles(rays), wallHit: rays.some((r) => r.hit), wallRoom };
        });
        const sight =
          target === undefined
            ? { ...arm.sight, inSight: false } // kept: a beam let go of still fades against them
            : casts.then((results): ArmSight => {
                const ray = results[ends.length];
                return ray == null
                  ? { across: [], from, inSight: false, shields: [] }
                  : { across: ray.obstacles, from, inSight: ray.hit === null, shields: ray.shields };
              });
        void Promise.all([arms, sight] as const)
          // else respawned since
          .then(([reach, sight]) => arm.cast === cast && Object.assign(arm, { reach, sight }))
          .finally(() => {
            arm.casting = false;
            if (w.disabled === false) return w.r3f?.invalidate();
            // paused: no tick applies it, so at once
            arm.snap = true;
            state.sync();
            npc.anim.poseNow();
            // the gun drawn again from the arm as posed: it was drawn from where the arm was
            npc.group?.updateWorldMatrix(false, true);
            state.sync();
          });
      },
    }),
    // the attributes wrap the data
    {
      reset: { gun: true, beams: true, impacts: true, landed: true, flashes: true, flashed: true },
    },
  );

  w.guns = state;

  useEffect(() => {
    state.syncTheme();
    state.repairAims(); // a hot reload re-runs it too
    for (const npcKey of Object.keys(w.e.carried)) state.syncHand(npcKey); // knows what each has in hand
    state.syncLying();
    const sub = w.events.subscribe({
      next(e) {
        // a door opening or closing may clear an arm or a line of sight
        if (e.key === "door-open" || e.key === "door-closed") state.markDirty(false);
        else if (e.key === "door-closing") state.doorClosing(e.gdKey);
        else if (e.key === "door-opening") state.dropImpacts(e.gdKey); // none left hanging in the doorway
        // whoever carries one has it in hand: on taking one up, standing up, or arriving
        if (e.key === "carried") state.syncHand(e.npcKey);
        if (e.key === "decor-created" || e.key === "decor-removed") state.syncLying(e.decorKeys);
        if (e.key === "npc-hurt") state.onHurt(e.npcKey);
        if (e.key === "carried" || e.key === "npc-do" || e.key === "spawned") state.hold(e.npcKey);
        if (e.key === "spawned" && e.spawns > 1) state.respawned(e.npcKey);
        else if (e.key === "spawned-many") e.npcKeys.forEach(state.hold);
        // paused, an arm raised before the rest arrived never looks again
        if (e.key === "npcs-restored" && w.disabled === true) state.repoll();
      },
    });
    for (const npcKey in w.e.carried) state.hold(npcKey); // those here already
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    Object.assign(state.gun.mat, gunNodes(state.gun, state, w.view), { needsUpdate: true });
    state.beams.mats.forEach((mat, i) => Object.assign(mat, beamNodes(state, w.view, i === 1), { needsUpdate: true }));
    Object.assign(state.impacts.mat, impactNodes(state, w.view), { needsUpdate: true });
    Object.assign(state.flashes.mat, flashNodes(state, w.view, state.flashes.color), { needsUpdate: true });
    state.onTick(); // a fresh geometry has no instances yet
  }, [w.view.fadeRoomsFx.uid]);

  return (
    <group>
      <primitive object={state.gun.mesh} />
      <primitive object={state.beams.mesh} />
      <primitive object={state.impacts.mesh} />
      <primitive object={state.flashes.mesh} />
    </group>
  );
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

/** Bearings to test the arm at: `undefined` is its own */
type Bearings = (number | undefined)[];

export type State = GunUniforms & {
  /** A shot at no one stopped by a reflecting shield bounces off it once: its `leg`, by a raycast, and whom it meets there */
  bounce(npc: Npc, arm: ArmEntry, shot: FreeShot): Promise<void>;
  /** A struck shot's bounce lands: on whom it met, unless another ray took its hit, a ring there */
  strikeLeg(npc: Npc, shot: FreeShot): void;
  /**
   * A shotgun's rays from `tip` along the shot's way to `end`, bar its own line: each ends on the nearest npc it meets.
   * Sets `arm.spreadHit`
   */
  spreadOn(npc: Npc, arm: ArmEntry, tip: THREE.Vector3, end: THREE.Vector3): void;
  /**
   * How far a shotgun's rays go from `from` along `bearing`, on the ground, as `shotgunRays.angles`: to a wall,
   * else a shield. Off a reflecting one each bar the middle bounces on: its leg. `grKey` is `from`'s room, if known
   */
  castSpread(
    npc: Npc,
    from: Geom.VectJson,
    bearing: number,
    grKey?: Geomorph.GmRoomKey,
  ): Promise<(SpreadRay & { leg: null | Leg })[]>;
  /** A shotgun's spread, cast as it fires from its muzzle along their aim, into `arm.spread`: else nothing */
  fireSpread(npc: Npc, arm: ArmEntry): Promise<void>;
  /** Where a shield of those `shields` stops their shot from `from`, `y` metres up, to `to`, and whether it reflects: else `null` */
  shieldStop(
    npcKey: string,
    shields: readonly string[],
    from: Geom.VectJson,
    y: number,
    to: THREE.Vector3,
  ): null | { at: THREE.Vector3; reflect: null | { a: Geom.VectJson; b: Geom.VectJson } };
  /**
   * An avoidable shot's strike, on to `far`: whoever could be in its way as the front passes them, `own` its target, is
   * tested then (`meetTested`), else it lands at `far`, unless `bare`. Its `doors` are tested as it gets to each. Past `beyond`, extended
   */
  strikeTested(
    npc: Npc,
    arm: ArmEntry,
    far: THREE.Vector3,
    own: null | Npc,
    doors: undefined | null | ShotDoors,
    beyond?: number,
    bare?: boolean,
  ): void;
  /** Their avoidable shot stops `at`, `dist` metres on: drawn to there, nothing beyond lands */
  stopShot(arm: ArmEntry, at: THREE.Vector3, dist: number): void;
  /** Their avoidable shot's line, stopped `at` a door now open, cast on from there, holding their target till it is */
  extendShot(npc: Npc, arm: ArmEntry, at: THREE.Vector3): void;
  /** Whether `on` is on an avoidable shot's `ray` as its front reaches them: hit, it stops there, unless it passes them */
  meetTested(npc: Npc, arm: ArmEntry, on: Npc, ray: THREE.Ray, own: boolean): void;
  /** Their shot at `to` fades with the `rooms` along it, cast towards `toward` — see `Flight.rooms` */
  roomsAlong(arm: ArmEntry, to: BeamTarget, rooms: null | ShotRooms, toward: THREE.Vector3): void;
  /** Their shot's front `delta` game seconds on, landing what it has passed */
  fly(arm: ArmEntry, delta: number): void;
  /** Metres their shot's front goes from where it left to `at`, via `via` if it bounced there */
  flownTo(arm: ArmEntry, at: THREE.Vector3, via?: THREE.Vector3): number;
  /** Their shot in flight lands all it has yet to, at once, and is gone */
  landAll(arm: ArmEntry): void;
  /** `land` runs as their shot's front passes `dist` metres, else now */
  landAt(arm: ArmEntry, dist: number, land: () => void): void;
  /** Their shot leaves for `to`, from their muzzle as it is now */
  launch(npc: Npc, arm: ArmEntry, to: BeamTarget): void;
  /** They let go of their target once the front has passed all it lands */
  letGoAfter(arm: ArmEntry): void;
  /** A ray of their shot landing `at` on `on`'s `part`, from `from`: a ring, sparks off armour. The first on them takes its hit */
  landRay(
    npc: Npc,
    on: Npc,
    part: null | string,
    outcome: JshCli.ShotOutcome,
    at: THREE.Vector3,
    from: THREE.Vector3,
  ): void;
  /** Each start's bounce off its shield, `y` metres up, cast as one: `null` for none */
  castLegs(
    npc: Npc,
    starts: (null | { at: Geom.VectJson; way: Geom.VectJson; face: { a: Geom.VectJson; b: Geom.VectJson } })[],
    y: number,
  ): Promise<(null | Leg)[]>;
  /** One instance per gun shown */
  gun: GunResources;
  /** One instance per beam segment shown */
  beams: BeamResources;
  /** One instance per impact still fading */
  impacts: ImpactResources;
  /** Where shots landed, oldest first, until faded */
  landed: Landed[];
  /** One instance per muzzle flash still showing */
  flashes: FlashResources;
  /** Muzzle flashes, oldest first, until gone */
  flashed: Flash[];
  /** A shot of `npc`'s from `from` landed `at`, on `on` or on what stopped it, e.g. `door`: sparks there */
  impact(
    npc: Npc,
    at: THREE.Vector3,
    from: THREE.Vector3,
    on: null | Npc,
    more?: { door?: Geomorph.GmDoorKey; part?: null | string },
  ): void;
  /** Impacts on door `gdKey` go, e.g. as it opens: else they hang in the doorway */
  dropImpacts(gdKey: Geomorph.GmDoorKey): void;
  /** Every impact still fading, sending only those, as one lands or fades */
  writeImpacts(): void;
  /** An impact to draw, the oldest dropped past `MAX_IMPACTS` */
  addBurst(burst: Landed): void;
  /** A muzzle flash to draw, the oldest dropped past `MAX_FLASHES` */
  addFlash(flash: Flash): void;
  /** Every muzzle flash still showing, sent as one fires or goes */
  writeFlashes(): void;
  /** As a shot leaves: their gun's recoil, and its muzzle flash */
  kick(npc: Npc, arm: ArmEntry): void;
  /** A muzzle flash at their gun's muzzle as a shot leaves, sized by its kind: none for a phaser */
  muzzleFlash(npc: Npc, arm: ArmEntry): void;
  /** By npcKey: whoever is armed, or whose gun or beam still fades */
  arms: Map<string, ArmEntry>;
  /** Casts asked for this tick, sent together by `flushCasts` */
  castQueue: { segs: CastSeg[]; resolve(results: (null | JshCli.RaycastResult)[]): void }[];
  /** Sends every cast queued this tick as one worker request, each asker given its own results */
  flushCasts(): void;
  /** Queues casts for the tick's one request: `null` for each that cannot be cast */
  queueCasts(segs: CastSeg[]): Promise<(null | JshCli.RaycastResult)[]>;
  /** By npcKey: how jsh `give` overrides their phaser's look. Not saved */
  looks: Map<string, Partial<GunLook>>;
  /** Overrides each npc's outcome as a shot meets them, e.g. set from jsh. `undefined` leaves it to the debug badge */
  decide: null | ShotDecide;
  /** Sat and hit, they spring off their seat first, e.g. set by jsh `trauma` — see `npc-spring-up` */
  riseOnHit: boolean;
  /** Game seconds the decked lie before getting up, e.g. set by jsh `trauma` */
  deckedSecs: number;
  /** Their shot's outcome on `on`, met by `ray`: `decide`'s, else the debug badge's. Decided once per npc a shot (`arm.met`) */
  outcomeFor(npc: Npc, on: Npc, ray: ShotRay, part: null | string): JshCli.ShotOutcome;
  /** Over a pale deck, where beams are laid over it rather than added: see `syncTheme` */
  pale: boolean;
  /** By npcKey: who put theirs away, so `holds` is false until `arm` draws it */
  stowed: Set<string>;
  /** By npcKey: a stow or draw by way of the hip (`phaser_holster`), there at game `at`, then `after`, e.g. a raise */
  holstering: Map<string, { stow: boolean; at: number; after: null | (() => void) }>;
  /** By npcKey: a reload under way, since game `since`, taking `secs` */
  reloading: Map<string, { since: number; secs: number }>;
  /** By npcKey: the key of the gun last seen in hand — see `syncHand` */
  inHand: Map<string, string>;
  /** Killed holding a gun: it is let go of once they have fallen — see `letGo` */
  dropping: Set<string>;
  /** Dead, their gun goes onto the floor by their hand, once fallen */
  letGo(npcKey: string): void;
  /** By decorKey: guns lying about, on the floor or a surface, each drawn as an instance — see `lyingGun` */
  lying: Map<string, LyingGun>;
  /** By npcKey: a gun being put down, turning in the hand to lie by `quat`, from game `since` over `secs` */
  placing: Map<string, { quat: [number, number, number, number]; since: number; secs: number }>;
  /** Their gun turns in the hand to lie as it will once put down `at`, on a surface `base` metres up, its barrel turned `lie` */
  place(npcKey: string, kind: GunKind, at: Geom.VectJson, base: number, lie: number): void;
  /** Notes which of these decor, else all, are guns lying about, and how each lies */
  syncLying(decorKeys?: string[]): void;
  /** By npcKey: swapping a raised gun for another (`choose`), facing kept so they strafe on */
  swapping: Set<string>;
  /** Gives them up to `count` spare rounds of `ammo`, as far as `ammoCarry` lets them: how many */
  addAmmo(npcKey: string, ammo: AmmoKind, count: number): number;
  /** Puts all their spare `ammo` down as one case: `false` if none, or nowhere to */
  dropAmmo(npcKey: string, ammo: AmmoKind): boolean;
  /** Starts filling their gun from their spares, over its `reloadSecs`: `false` if full, with none spare, or already */
  reload(npcKey: string): boolean;
  /** How far their reload has got, `0` to `1`, else `null` */
  reloadOf(npcKey: string): null | number;
  /** Their gun's rounds, capacity and spares, else `null` */
  roundsOf(npcKey: string): null | GunRounds;
  /** Firing spends nothing whilst on, as the bar's **ammo** debug: saved per World */
  setInfiniteAmmo(on: boolean): void;
  /** Why no shot would leave their gun: drawn in, reloading or empty. `null` if it would */
  whyNoShot(npcKey: string): null | "blocked" | "reloading" | "empty";
  /** Whether stood, from their muzzle at full aim, `targetKey`'s `part` is past the gun's tilt — see `wieldConfig.pitchMaxRad` */
  tooSteep(npcKey: string, targetKey: string, part: string): boolean;
  /** What keeps their gun drawn in, e.g. "someone in the way", else `null` */
  blockedBy(npcKey: string): null | string;
  /** The part of `npcKey` that `ray` meets first, e.g. under the pointer: `null` if none */
  partAlong(npcKey: string, ray: THREE.Ray): null | string;
  /** Spends a round, as a shot leaves: `false` if empty or reloading, when it emits `gun-empty` */
  spend(npcKey: string): boolean;
  tickedSecs: number;

  /** Their aim whilst armed: from the muzzle at full aim, on the ground, and its bearing. See `service/aim-target` */
  aimOf(npcKey: string): null | import("../service/aim-target").Aim;
  /** Aims them at `at`'s part, facing and pitched there, until aimed. `held`: until they tilt or lower. `null` lets go */
  aimAt(npcKey: string, at: null | { npcKey: string; part: string; held?: boolean }): void;
  /** Their aim as a ray from the muzzle, pitched by their tilt: `null` unless armed */
  aimRay(npcKey: string, out: THREE.Ray): null | THREE.Ray;
  /** Tilts them to a detent: down, level or up. Lowering levels it */
  tilt(npcKey: string, tilt: Tilt): void;
  /** Arm them, locked on `at` an npc's `part` — no `at` unlocks */
  /** `once`: lowered again once the shot is over. `toward`: sat or lain, whom they point at without locking on */
  /** `local`: where on the part it lands, in its bone's frame. `snap`: raised at once, e.g. as restored */
  arm(
    npcKey: string,
    opts?: {
      at?: null | string;
      part?: null | string;
      local?: null | THREE.Vector3;
      once?: boolean;
      toward?: string;
      snap?: boolean;
      /** The red dot's cast on past them, if current */
      along?: ShotAlong;
    },
  ): void;
  /**
   * Does their gun at full aim meet someone in their room: their body or shoulders, or their arm whilst raised? Not one lying down, or dead.
   * A body is tested where it is, and `leadSecs` on at its velocity relative to theirs, so a walker meets it in time
   */
  /** When someone in reach meets the gun, game seconds from now, led `leadSecs`: else `null` */
  armMeetsNpc(npc: Npc, arm: ArmEntry, secs: number, leadSecs: number, others: Npc[], rys?: Bearings): null | number;
  /** The bearing that faces `npcKey` at `at`: armed, their muzzle's line through it. `null` without them */
  bearingFor(npcKey: string, at: Geom.VectJson): null | number;
  /** How high their gun is held, as it is raised whilst stood or crouched */
  gunHeight(npcKey: string): number;
  /** Where a shot at no one ends: one cast along their aim, pitched as it is. Npcs are not looked for */
  castAlong(npc: Npc, arm: ArmEntry, shot: FreeShot): Promise<void>;
  /** Where a shot at no one along each one's aim would end now, and the rooms it passes through, in one worker request */
  /** `null` where it cannot be cast */
  endsAlong(npcKeys: string[]): Promise<(null | AlongEnd)[]>;
  /** Lowers it: their pose, stance and aim are let go of, and the beam fades. The gun stays in hand: see `stow` */
  disarm(...npcKeys: string[]): void;
  /** Writes their gun as instance `i`, and up to `room` of their beam's segments from instance `j`, to `dst` if any. The segments written, else `-1` with no forearm to hold it */
  draw(npc: Npc, arm: ArmEntry, dst: undefined | Npc, i: number, j: number, room: number): number;
  /** Holds their phaser drawn in, or lets it go: e.g. jsh `aim` losing sight of whom it follows. Lowering lets go */
  drawIn(npcKey: string, on: boolean): void;
  /** Their phaser's look: its item's meta, overridden by `setLook` */
  lookOf(npcKey: string): GunLook;
  /** Overrides their phaser's look, field by field, until the page reloads. `null` clears it. Throws on a bad field */
  setLook(npcKey: string, look: null | Partial<GunLook>): void;
  /** Their entry, made if absent */
  ensure(npcKey: string): ArmEntry;
  /** Fires at no one, along their aim, raising it if need be: `false` if it cannot be raised. `end`: already found */
  fireAlong(npcKey: string, end?: Omit<AlongEnd, "rooms"> & { rooms?: Geomorph.GmRoomKey[] }): boolean;
  /** Where a shot at no one ends: its length along their live aim, so it follows a strafe as the dot does */
  freeEndOf(npc: Npc, arm: ArmEntry, shot: FreeShot, out: THREE.Vector3): null | THREE.Vector3;
  /** Their gun drawn in to the hip meets someone's body, led until the next poll. A raised arm passes above it */
  hipMeetsNpc(npc: Npc, arm: ArmEntry, pollSecs: number, others: Npc[], rys?: Bearings): boolean;
  /** Gives them an entry if they hold one and have none: told by events, not looked for each tick */
  hold(npcKey: string): void;
  /** Carries one, stands and has not stowed it, so has it in hand — raised or not */
  holds(npcKey: string): boolean;
  /** Moves a held aim onto another `part` of whom it is on: `false` if none is held */
  aimPartOf(npcKey: string, part: string): boolean;
  /** Raised and held on someone's part, e.g. by jsh `aim`, or awaiting them out of sight: it turns them, not their looks */
  holdsAim(npcKey: string): boolean;
  isArmed(npcKey: string): boolean;
  /** Lets the left hand steady it, as by default stood or half crouched, or never: kept until changed */
  steady(npcKey: string, on: boolean): void;
  /** Puts it away: lowered, and the gun gone from their hand at once until drawn again by `arm` or `unstow` */
  stow(...npcKeys: string[]): void;
  /** Holsters the gun in hand and draws their gun `decorKey`, raised if the other was — `false` if in hand or not theirs */
  choose(npcKey: string, decorKey: string): boolean;
  /** Once the gun in hand is gone, another they carry is holstered */
  syncHand(npcKey: string): void;
  /** On `npc-hurt`: put down, their gun is put away at once, and drawn again once they are up */
  onHurt(npcKey: string): void;
  /** By npcKey: whose gun being put down put away, and whether it was raised — see `onHurt` */
  drawAfterDown: Map<string, boolean>;
  /** Carried but put away by `stow` */
  isStowed(npcKey: string): boolean;
  /** Puts it away now, unseen at once */
  stowAtOnce(npcKey: string): void;
  /** Draws it now, in hand at once, lowered */
  drawAtOnce(npcKey: string): void;
  /** Starts a stow, else a draw, by way of the hip: its clip eased in over `holsterSecs`, then `after` */
  toHip(npcKey: string, stow: boolean, after?: null | (() => void)): void;
  /** Draws it from `stow` into their hand, lowered, then `then` */
  unstow(npcKey: string, after?: () => void): void;
  /** Whether a stow or draw goes by way of the hip: stood, unhurt and alive, in a World that runs */
  canHolster(npcKey: string): boolean;
  /** Ends a stow or draw by way of the hip, letting go of its clip */
  cancelHolster(npcKey: string): void;
  /** At the hip: stowed, else drawn, and the hand leaves it */
  holstered(npcKey: string): void;
  /** Armed, and drawn in: `phaser_aim_avoid`, or lain, rested */
  isDrawnIn(npcKey: string): boolean;
  /** Armed, and the arm all the way up */
  isRaised(npcKey: string): boolean;
  /** Armed, and locked on someone */
  isLocked(npcKey: string): boolean;
  /** Between polls, draws in further as they walk at the wall the last cast found: else the gun reaches into it */
  leadWall(npc: Npc, arm: ArmEntry): void;
  /** Lowers it, returning what raises it again as it was: `null` if it was not raised */
  lowerAwhile(npcKey: string): null | (() => void);
  /** Look again at every arm and line of sight, e.g. a shield changed. Every red dot too, unless `dots` is `false` */
  markDirty(dots?: boolean): void;
  /** Draws in any raised arm across a closing door, before a cast would see it shut */
  doorClosing(gdKey: Geomorph.GmDoorKey): void;
  /** Armed, they point towards `at` on the ground, not at whom a focus did: lain, as near as their pose aims */
  pointAt(npcKey: string, at: Geom.VectJson): void;
  /** The gun's colour and the beam's gain, ink and blending from the theme — called by `onChangeTheme` */
  syncTheme(): void;
  /** Armed, unlocked, else disarmed: returns whether they now are */
  toggle(npcKey: string): boolean;
  /** `instant` lands every fade at once */
  onTick(instant?: boolean): void;
  /** Their beam has reached its end: its effect on whom it was at, unless a shield stops it */
  strike(npc: Npc, arm: ArmEntry): void;
  /** Their beam is locking on to `to`: decides the shot, and where one passing them ends */
  shoot(npc: Npc, arm: ArmEntry, to: NpcTarget): void;
  /** The line from their muzzle through `to`'s point meets a part of `dst`'s, which `to` then takes: `false` for none */
  meetPart(npc: Npc, arm: ArmEntry, dst: Npc, to: NpcTarget): boolean;
  /** Whom a shot passing its target meets beyond, short of the wall, ghosts passed through: `shot.beyond` */
  passOn(npc: Npc, arm: ArmEntry, shot: ArmShot): void;
  /** A shot by `npc` from `from` reached `dst`'s `part` at `at`: its effect, its event, and a word to the player if it did not hit */
  land(
    npc: Npc,
    dst: Npc,
    part: null | string,
    outcome: JshCli.ShotOutcome,
    at: THREE.Vector3,
    from: THREE.Vector3,
  ): void;
  sync(): void;
  /**
   * Raised, from its arm's last cast: a wall or door within `room` of the navmesh's edge ahead, or an obstacle there
   * a half-crouched gun cannot clear. `null` without a cast to read
   */
  wallAhead(npc: Npc, room: number): null | boolean;
  /**
   * Each tick, their phaser from their entry, step by step: see "Each tick" in `docs/inventory.md`.
   * A step skips itself lowered and at rest, so a phaser merely carried costs little
   */
  wield(npc: Npc, arm: ArmEntry, delta: number): void;
  /** Where the arm points, sat or lain, tilted or after the beam, and the muzzle held on the aim's line */
  wieldAim(npc: Npc, arm: ArmEntry, on: undefined | Npc, inReach: boolean, delta: number): void;
  /** The gun in hand, and the beam: locked on whilst aiming and in sight */
  wieldBeam(
    npc: Npc,
    arm: ArmEntry,
    target: undefined | Npc,
    free: null | FreeShot,
    inReach: boolean,
    avoid: boolean,
    secs: number,
  ): void;
  /** What draws the arm in (`avoid`): a wall, obstacle, shield, someone in the way, a target out of sight. `swingHit` an obstacle a raise or lower would swing through */
  wieldBlock(npc: Npc, arm: ArmEntry, target: undefined | Npc, secs: number): { avoid: boolean; swingHit: boolean };
  /** Their facing, sat, lain or stood: at whom or where they lock on, else held so a move strafes. Returns the part held */
  wieldFacing(npc: Npc, arm: ArmEntry, target: undefined | Npc, free: null | FreeShot): null | THREE.Vector3;
  /** The tilt, eased between detents or to the part held, and an aim let go of once it settles */
  wieldPitch(npc: Npc, arm: ArmEntry, heldAt: null | THREE.Vector3, delta: number, secs: number): void;
  /** Armed, someone in the way and shields within reach, polled: often for the player, less for npcs */
  wieldPoll(npc: Npc, arm: ArmEntry, secs: number): void;
  /** The pose over their right arm, and the left drawn in with it. Returns whether the arm is up, for the stance */
  wieldPose(npc: Npc, arm: ArmEntry, avoid: boolean, swingHit: boolean): boolean;
  /** Whether `on` is within their aim's reach: lain, they roll to point there if they can */
  wieldReach(npc: Npc, arm: ArmEntry, on: undefined | Npc): boolean;
  /** The idle they stand in whilst raised, once the arm is up, and theirs put back once lowered */
  wieldStance(npc: Npc, arm: ArmEntry, armUp: boolean): void;
  /** Raycast `reach` ahead and to the target — but only once something has changed, and one at a time */
  recast(npc: Npc, arm: ArmEntry, target: undefined | Npc, secs: number): void;
  /** Every arm looks again for whoever is in its way, at once: paused, no poll comes, e.g. after a reload */
  repoll(): void;
  /** Respawned armed, they lower it at once: the gun is never left raised into a wall it was put beside */
  respawned(npcKey: string): void;
  /** Lets go of gun poses and aims no arm entry owns, as a hot reload may leave them: run on mount */
  repairAims(): void;
};

/** A phaser's detent: down, level or up */
/** Where a shot at no one would end, and the rooms its cast passed through */
type AlongEnd = {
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

/** A muzzle flash as a shot left: its barrel's `way`, and its gun's look */
type Flash = {
  at: THREE.Vector3;
  way: THREE.Vector3;
  size: number;
  look: (typeof flashLooks)[GunKind];
  /** Game seconds it fired */
  secs: number;
  room: number;
  lit: number;
};

/** Where a shot landed, as an impact draws it */
type Landed = {
  at: THREE.Vector3;
  size: number;
  rgb: [number, number, number];
  /** Game seconds it landed */
  secs: number;
  room: number;
  lit: number;
  /** Its sparks' thickness, by gun */
  thick: number;
  /** The door it landed on, if known — see `dropImpacts` */
  door?: Geomorph.GmDoorKey;
  /** On someone, the bone of the part it met, and where on it — see `writeImpacts` */
  follow?: { bone: THREE.Object3D; local: THREE.Vector3 };
};

/** A shot waits for a shotgun's spread. Passing them, it waits until it knows whom it meets beyond, and every ghost among them is one */
function shotWaits(w: import("./World").State, shot: ArmShot) {
  if (shot.spreading || (shot.through !== null && shot.beyond === null)) return true;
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
  w: import("./World").State,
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

/** The slot of the room `dist` metres along a shot's `spans` */
function slotAlong(spans: { slot: number; from: number }[], dist: number) {
  let slot = spans[0].slot;
  for (const span of spans) if (span.from <= dist) slot = span.slot;
  return slot;
}

/** A segment of a shot from `origin`: the rooms at its start and end, and the share along it the first gives way */
function roomsOn(spans: { slot: number; from: number }[], origin: THREE.Vector3, seg: BeamSegment) {
  const [d0, d1] = [origin.distanceTo(seg.from), origin.distanceTo(seg.to)];
  const change = spans.find((span) => span.from > d0 && span.from < d1);
  const share = change === undefined || d1 <= d0 ? 1 : (change.from - d0) / (d1 - d0);
  return [slotAlong(spans, d0 + 1e-3), slotAlong(spans, d1 - 1e-3), share] as const;
}

/** The slot of the room an impact `at` is in: along its shot's rooms, else where it is. `null` in none */
function roomSlotAt(w: import("./World").State, flight: undefined | null | Flight, at: THREE.Vector3) {
  if (flight?.rooms != null && flight.rooms.length > 0)
    return slotAlong(flight.rooms, flight.from.distanceTo(at) - 0.05);
  const room = w.findRoomContaining({ x: at.x, y: at.z }, true);
  return room === null ? null : slotOf(room.gmId, room.roomId);
}

/** The middle of the part their aim is on, a held one led by its motion: `null` for none, forgetting one whose npc has gone */
function heldPoint(w: import("./World").State, holder: Npc, arm: ArmEntry) {
  const npc = arm.aimAt == null ? undefined : w.n[arm.aimAt.npcKey];
  if (npc === undefined || arm.aimAt == null) return (arm.aimAt = null);
  const at = bodyPartPoint(npc, arm.aimAt.part, tmpHeld);
  if (arm.aimAt.held !== true) return at;
  // held, ahead by their motion relative to the holder: the facing eases, so it keeps up
  const [vx, , vz] = npc.agent?.velocity ?? still;
  const [hx, , hz] = holder.agent?.velocity ?? still;
  const lead = wieldConfig.aimLeadSecs;
  return at.set(at.x + (vx - hx) * lead, at.y, at.z + (vz - hz) * lead);
}

/**
 * When their body meets one of their gun's `lines`, where it is or `leadSecs` on at its velocity relative to the holder:
 * a fraction of `leadSecs`, else `null`. Any line but the first, a bearing a turn sweeps through, meets them now (`0`).
 * `close` takes their shoulders as drawn even if turning, for a lead too short for a turn to matter. `clear` widens it
 */
function bodyMeetsGun(other: Npc, holder: Npc, lines: Seg[], leadSecs: number, close = false, clear = 0) {
  const body = bodyLed(other, holder, leadSecs, close);
  if (body === null) return null;
  const { r, steps } = body;
  // along their path relative to the holder, so one closing fast is met in between
  for (let i = 0; i <= steps; i++) {
    const f = steps === 0 ? 0 : i / steps;
    const at = body.at(f);
    for (let j = 0; j < lines.length; j++) if (segsApart(lines[j], at) < r + clear) return j === 0 ? f : 0;
  }
  return null;
}

/**
 * Their body as a holder's gun meets it, led `leadSecs` relative to them: `at(f)` is its shoulders' line (else its
 * middle) a fraction `f` along, `r` how far round it a gun must keep, `steps` along the lead. `null` lain or out of reach
 */
function bodyLed(other: Npc, holder: Npc, leadSecs: number, close = false) {
  // lain, or a corpse neither sat nor held up: below the arm
  const upright = other.anim.posture === "sit" || other.anim.attack.pair?.role === "victim";
  if (other.anim.posture === "lie" || (other.anim.dead === true && !upright)) return null;
  const [vx, , vz] = other.agent?.velocity ?? still;
  const [hx, , hz] = holder.agent?.velocity ?? still;
  const [lx, lz] = [(vx - hx) * leadSecs, (vz - hz) * leadSecs];
  const { x, z } = other.position;
  const { armWidth, gunWidth, reach, pathStepM, pathSteps, torsoDepth } = wieldConfig;
  const run = Math.hypot(lx, lz);
  // out of reach anywhere on their path, whichever way the gun points: their bones go unread
  const far = 2 * reach + npcDims.agentRadius + 2 * armWidth + run;
  if (Math.abs(x - holder.position.x) > far || Math.abs(z - holder.position.z) > far) return null;
  /** Still and stood, or dead in a seat: their shoulders' line with its depth, not a body as wide whichever way they face */
  const s = close || standsStill(other) || other.anim.dead === true ? shouldersOf(other) : null;
  const [ax, az, bx, bz] = s ?? [x, z, x, z];
  return {
    at: (f: number): Seg => {
      [tmpSeg[0], tmpSeg[1], tmpSeg[2], tmpSeg[3]] = [ax + lx * f, az + lz * f, bx + lx * f, bz + lz * f];
      return tmpSeg;
    },
    r: s === null ? bodyReach(other) + armWidth : torsoDepth + gunWidth,
    steps: Math.min(pathSteps, Math.ceil(run / pathStepM)),
  };
}

/**
 * How far their muzzle may reach along their gun's line before a body, led as `bodyMeetsGun`, at the worst of bearings
 * `rys` (`undefined` is its own). Then the same with each body widened by `clear`. Each `Infinity` if none
 */
function roomAhead(holder: Npc, arm: ArmEntry, others: Npc[], leadSecs: number, rys: Bearings, clear: number) {
  if (holder.anim.posture !== "stand") return [0, 0]; // sat or lain, at the hip
  const { drawSwing, gun } = wieldConfig;
  /** Wider by the gun's kind, and by its swing as it draws in */
  const wider = gunWiderOf(arm) + drawSwing;
  /** Each bearing's ray: from beside them, along it */
  const rays = rys.map((ry) => {
    const [x0, z0, x1, z1] = gunLine(holder, arm, undefined, ry);
    const len = Math.hypot(x1 - x0, z1 - z0);
    const [fx, fz] = [(x1 - x0) / len, (z1 - z0) / len];
    return [x0 - fx * gun.from, z0 - fz * gun.from, fx, fz] as const;
  });
  let [room, wide] = [Infinity, Infinity];
  for (const other of others) {
    const body = bodyLed(other, holder, leadSecs);
    if (body === null) continue;
    const r = body.r + wider;
    for (let i = 0; i <= body.steps; i++) {
      const at = body.at(body.steps === 0 ? 0 : i / body.steps);
      for (const [ox, oz, fx, fz] of rays) {
        const [hit, loose] = [rayNearSeg(ox, oz, fx, fz, at, r), rayNearSeg(ox, oz, fx, fz, at, r + clear)];
        if (hit !== null && hit[1] > 0) room = Math.min(room, hit[0]);
        if (loose !== null && loose[1] > 0) wide = Math.min(wide, loose[0]);
      }
    }
  }
  return [room, wide];
}

/** Stood, neither moving nor turning: their shoulders stay put until the next poll. An aim settled on its bearing turns no one */
function standsStill(npc: Npc) {
  const { aim, target } = npc.anim.face;
  return (
    npc.anim.posture === "stand" &&
    npc.isMoving() === false &&
    npc.isLooking() === false &&
    (aim === null || aim.rate === 0 || Math.abs(deltaAngle(npc.rotation.y, target)) < wieldConfig.settledRad)
  );
}

/** How far their body reaches from their middle. Stood, as far as their shoulders, which a turn between polls swings round */
function bodyReach(npc: Npc) {
  if (npc.anim.posture !== "stand") return npcDims.agentRadius;
  const s = shouldersOf(npc);
  const { x, z } = npc.position;
  const spread = s === null ? 0 : Math.max(Math.hypot(s[0] - x, s[1] - z), Math.hypot(s[2] - x, s[3] - z));
  return wieldConfig.bodyRadius + spread;
}

/** Their arm, if up now, meets the gun line `ours`. Of two that would meet, whoever raised first keeps it */
function raisedArmMeets(ours: Seg, other: Npc, theirs: undefined | ArmEntry, secs: number) {
  if (theirs === undefined || theirs.armed === false || theirs.holdUntil > secs) return false;
  const { reach, armWidth } = wieldConfig;
  /** Further than this from our line's middle, their gun cannot meet ours */
  const far = 2 * (reach + armWidth);
  const { x, z } = other.position;
  if (Math.abs(x - (ours[0] + ours[2]) / 2) > far || Math.abs(z - (ours[1] + ours[3]) / 2) > far) return false;
  return segsApart(ours, gunLine(other, theirs)) < 2 * armWidth;
}

/** No velocity, for one without an agent */
const still = [0, 0, 0] as const;

/** Its tilt's detent, else the part held: never steeper than `pitchMaxRad` */
function clampedPitch(arm: ArmEntry) {
  const { pitchMaxRad, tiltRad } = wieldConfig;
  return THREE.MathUtils.clamp(arm.pitchAt ?? (arm.tilt ?? 0) * tiltRad, -pitchMaxRad, pitchMaxRad);
}

/** Scratch, so a poll allocates nothing per sample */
const tmpSeg: Seg = [0, 0, 0, 0];

/** Shows the first `count` instances, uploading only those. With none, there is no draw call */
function upload({ mesh, attrs }: { mesh: THREE.Mesh; attrs: THREE.InstancedBufferAttribute[] }, count: number) {
  mesh.visible = count > 0;
  if (count === 0) return;
  (mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = count;
  for (const attr of attrs) {
    attr.clearUpdateRanges();
    attr.addUpdateRange(0, count * attr.itemSize);
    attr.needsUpdate = true;
  }
}

/** Writes instance `i`'s four floats, with no array made for them */
function put(data: Float32Array, i: number, a: number, b: number, c: number, d: number) {
  const at = i * 4;
  data[at] = a;
  data[at + 1] = b;
  data[at + 2] = c;
  data[at + 3] = d;
}
const tmpTip = new THREE.Vector3();
const tmpInverse = new THREE.Matrix4();
const tmpRayEnd = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
const tmpSteep = new THREE.Vector3();
const tmpPitched = new THREE.Vector3();
const tmpMuzzle = new THREE.Vector3();
const tmpPart = new THREE.Vector3();
const tmpBody = new THREE.Vector3();
const tmpAlong = new THREE.Vector3();
const tmpAt = new THREE.Vector3();
const tmpQuat = new THREE.Quaternion();
const tmpScale = new THREE.Vector3();
/** The hand at the hip stood, else crouched: the World keeps an arm's pitch over a crouch's lean, so it swings further back */
const holsterClipOf = (anim: Npc["anim"]) => (anim.crouchLevel > 0 ? "phaser_holster_crouch" : "phaser_holster");
const tmpRoll = new THREE.Quaternion();
const tmpGrip = new THREE.Vector3();
const tmpArmWant = new THREE.Vector3();
const tmpPast = new THREE.Vector3();
const tmpAcross = new THREE.Vector3();
const tmpFree = new THREE.Vector3();
const tmpHeld = new THREE.Vector3();
const tmpShotRay = new THREE.Ray();
const tmpShotDir = new THREE.Vector3();
const tmpAimRay = new THREE.Ray();

/** A ray `raycasts` casts: `offMap` lets it end off the map, and `grKey` is `src`'s room if known */
type CastSeg = { src: Geom.VectJson; dst: Geom.VectJson; offMap?: boolean; grKey?: Geomorph.GmRoomKey };

/** A gun lying about: its kind's index, origin, turn and room slot, its beam colour, and if scoped */
type LyingGun = {
  kindIndex: number;
  at: [number, number, number];
  quat: [number, number, number, number];
  slot: number;
  rgb: [number, number, number];
  scope: boolean;
  /** Its footprint, `hw` across and `hd` along its barrel either way, turned `ry`, and its top's height */
  foot: { hw: number; hd: number; ry: number; top: number };
};

/** How a gun of `kind` lies with its middle over `at`, on a surface `base` metres up: on its side, its barrel turned `lie` */
function lyingGun(kind: GunKind, at: Geom.VectJson, base: number, slot: number, scope: boolean, lie: number): LyingGun {
  const size = (gunExtents[kind] ??= extentOf(kind)).getSize(tmpLieSize).multiplyScalar(npcScale);
  const ahead = tmpLieAhead.set(Math.cos(lie), 0, Math.sin(lie));
  // its `z` up, its barrel `ahead`, its slide's `x` across: `x = y × z`
  tmpLieX.crossVectors(tmpLieY.copy(ahead).negate(), tmpLieZ.set(0, 1, 0));
  const quat = tmpLieQuat.setFromRotationMatrix(tmpLieBasis.makeBasis(tmpLieX, tmpLieY, tmpLieZ));
  if (quat.w > 0) quat.set(-quat.x, -quat.y, -quat.z, -quat.w); // lowered, see `gunNodes`
  /** Its model's middle, turned and scaled, so its origin sits that far back from where its middle lies */
  const mid = gunExtents[kind].getCenter(tmpLieMid).multiplyScalar(npcScale).applyQuaternion(quat);
  const y = base + size.z / 2;
  const rgb = new THREE.Color(gunLooks[kind].color);
  return {
    kindIndex: gunKinds.indexOf(kind),
    at: [at.x - mid.x, y - mid.y, at.y - mid.z],
    quat: [quat.x, quat.y, quat.z, quat.w],
    slot,
    rgb: [rgb.r, rgb.g, rgb.b],
    scope,
    foot: {
      hw: size.x / 2,
      hd: size.y / 2,
      ry: Math.atan2(-ahead.x, -ahead.z), // its barrel ahead
      top: base + size.z,
    },
  };
}

const tmpLieAhead = new THREE.Vector3();
const tmpLetGo = new THREE.Vector3();
const tmpLetGoGrip = new THREE.Vector3();
const tmpPlaced = new THREE.Quaternion();
const tmpLieX = new THREE.Vector3();
const tmpLieY = new THREE.Vector3();
const tmpLieZ = new THREE.Vector3();
const tmpLieMid = new THREE.Vector3();
const tmpLieSize = new THREE.Vector3();
const tmpLieQuat = new THREE.Quaternion();
const tmpLieBasis = new THREE.Matrix4();

/** A lying gun's turn when none was given, seeded by its decor key, so it always lies the same way */
function seededLie(key: string) {
  return ((hashText(key) >>> 0) % 360) * (Math.PI / 180);
}

/** A gun model's extent: `+x` up its slide, `-y` along its barrel, `z` across */
function extentOf(kind: GunKind) {
  const box = new THREE.Box3();
  for (const b of gunBoxes[kind])
    box.expandByPoint(tmpLieMid.fromArray(b.min)).expandByPoint(tmpLieMid.fromArray(b.max));
  return box;
}

/** By kind: its model's extent, made on first use */
const gunExtents: Partial<Record<GunKind, THREE.Box3>> = {};
