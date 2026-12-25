import { ExhaustiveError, type UseStateRef, useStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { pause, warn } from "@npc-cli/util/legacy/generic";
import { useEffect } from "react";
import shortUuid from "short-uuid";
import * as THREE from "three/webgpu";
import {
  defaultPlayerKey,
  doorConfig,
  doorwayDuck,
  floorFadeDelayMs,
  type ItemKind,
  inventoryConfig,
  MAX_NPCS,
  mapVeilMs,
  roomLabel,
} from "../const.env";
import type { AStarSearchResult } from "../pathfinding/AStar";
import { bodyOf, type CorpseBody } from "../service/corpse-body";
import { pipelinesSettled } from "../service/defer-pipelines";
import { type GunKind, gunKinds, isGunKind } from "../service/gun-model";
import { helper } from "../service/helper";
import { probeWebRtcWhenIdle } from "../service/net-signaling";
import { rayPolyline, raysDebug, type ShownRay } from "../service/rays-overlay";
import { alwaysShownSlot, neverShownSlot, slotOf } from "../service/room-slots";
import * as persisted from "../service/storage";
import { backOff, besideDoable, inFront, obstacleKey, passesOther } from "./beside-doable";
import type { Polyline } from "./Debug";
import { MODE_FADE_SECS, roomsInViewFrom } from "./fade-rooms";
import * as itemDrop from "./item-drop";
import type { Npc } from "./npc";
import { npcAct } from "./npc-act";
import * as npcAttack from "./npc-attack";
import { saveWound } from "./npc-clutch";
import { fells, withDeath } from "./npc-fall";
import * as npcFollow from "./npc-follow";
import { aheadOf, headPointOf, pathCrosses, sideOfDoor } from "./npc-geometry";
import { setDoing, syncLooks } from "./npc-look";
import * as npcMorph from "./npc-morph";
import * as npcPortal from "./npc-portal";
import * as npcReach from "./npc-reach";
import * as npcShove from "./npc-shove";
import { shotOffSeat } from "./npc-spring-up";
import * as npcTouchFace from "./npc-touch-face";
import * as npcWalk from "./npc-walk";
import type { State as WorldState } from "./World";

export default function useWorldEvents(w: UseStateRef<WorldState>) {
  const state = useStateRef(
    (): State => ({
      actHook: null,
      autofires: new Map(),
      bootedAt: 0,
      bootstrappedMapKey: null,
      carried: persisted.readCarried(w.key),
      changingMap: false,
      handling: new Set(),
      reachedRight: new Set(),
      insideDoorways: new Map(),
      doorwayDucked: new Map(),
      doorwayWatched: new Set(),
      inView: { graph: null, byRoom: new Map() },
      doorOpen: {},
      doorToNpcs: {},
      externalNpcs: new Set(),
      handLitRooms: new Set(),
      keyedListener: new Map(),
      keyedTick: new Map(),
      keyedStep: new Map(),
      litRooms: new Map(),
      lookers: new Set(),
      movesBegun: new WeakMap(),
      moving: new Set(),
      pendingMoves: new WeakMap(),
      pausedMoves: new Map(),
      timers: new Set(),
      shownRays: new Map(),
      pendingRays: new Map(),
      npcToAccess: {},
      npcAllAccess: new Set(),
      npcToDoors: {},
      pendingUnreachable: {},
      roomWalkers: new Map(),

      abortPausedMove(npcKey) {
        state.pausedMoves.get(npcKey)?.resolve(false);
      },
      addFrameCallback(cb) {
        return w.r3f.internal.subscribe({ current: cb }, 0, w.r3fStore);
      },
      addKeyedListener(key, listener) {
        state.keyedListener.set(key, listener);
      },
      addKeyedTick(key, tick) {
        state.keyedTick.set(key, tick);
      },
      admitWalker(grKey, npcKey, admit = true) {
        const room = w.gmRoomGraph.getNode(grKey);
        if (room?.type !== "room" || room.maxWalkers === null) return true;
        const walkers = state.walkersIn(grKey);
        if (walkers.has(npcKey) === false && walkers.size >= room.maxWalkers) return false;
        if (admit === true) state.roomWalkers.set(grKey, (state.roomWalkers.get(grKey) ?? new Set()).add(npcKey));
        return true;
      },
      after(secs, fn) {
        const timer = { at: w.gameTime.now() + secs, fn };
        state.timers.add(timer);
        return () => void state.timers.delete(timer);
      },
      besideDoable(at, toward, grKey, decorKey, body, exclude) {
        return besideDoable(w, at, toward, grKey, decorKey, body, exclude);
      },
      canAutoCloseDoor(door) {
        const closeNpcs = state.doorToNpcs[door.gdKey];

        // if (door.auto === false && door.locked === true) {
        //   // never auto-close manual locked doors
        //   return false;
        // }

        if (closeNpcs === undefined || closeNpcs.nearby.size === 0) {
          // auto or unlocked manual doors auto-close when no nearby npcs
          return true;
        }

        if (door.proximity === true) {
          return false; // proximity door won't close until npc leaves
        }

        if (closeNpcs.inside.size > 0) {
          return false;
        }

        return [...closeNpcs.nearby].every((npcKey) => w.n[npcKey].isMoving() === false);
      },
      canFade(npc, dst, groundPoint, doResult, far) {
        if (state.frontAllows(npc, dst, doResult) === false) return false;
        if (far === true) return true;
        /** Off a doable onto the floor, they step off beside it and walk */
        if (doResult.type === "none" && w.npc.npcToDoable[npc.key] != null) return false;
        const { doableLook, doableFade } = w.npc.config.dist;
        /** Only walk right up to doable when no other npc is close to it */
        const walkUp =
          doResult.type === "next-free" &&
          w.npc.npcToDoable[npc.key] == null &&
          w.npc.near.inReach(npc.key, 0).every((o) => o.distanceTo(groundPoint) >= doableLook);
        if (npc.distanceTo(groundPoint) > (walkUp ? doableFade : doableLook)) return false;
        // only a fade onto or off a doable heeds walls, shut doors, windows and other obstacles
        if (doResult.type === "use-current" || (doResult.type === "none" && npc.agentId !== null)) return true;
        /** The obstacles of the doables they leave and take, which they may fade through */
        const passable = [state.obstacleKeyOf(w.npc.npcToDoable[npc.key]), state.obstacleKeyOf(doResult.meta.decorKey)];
        return state
          .raycast(npc.point, groundPoint)
          .then(
            (cast) =>
              cast.hit === null && cast.hitDoor === null && cast.windows === 0 && passesOther(cast, passable) === false,
          );
      },
      canShuffle(npc, groundPoint, { backwards, shuffle }) {
        const { anim, position } = npc;
        // crouched, a shuffle steps in the crouch's gaits: half crouched, a sneak
        if (shuffle === false || npc.agent === null || anim.dragged === true) return false;
        if (shuffle === true) return true;
        const manhattan = Math.abs(groundPoint.x - position.x) + Math.abs(groundPoint.y - position.z);
        // from rest: one walking walks on, e.g. wasd's steps clamped short by a wall
        if (npc.isMoving() === true || manhattan >= w.npc.config.dist.shuffleTarget) return false;
        return backwards !== true; // so short, a fast move shuffles too, e.g. making way for a body
      },
      chainKey(npcKey, itemKey) {
        const had = state.carried[npcKey];
        const index = had?.items.findIndex((def) => def.key === itemKey) ?? -1;
        const { door, map } = had?.items[index]?.meta ?? {};
        // a gdKey means nothing on another map
        if (helper.isGmDoorKey(door) === false || !(door in w.door.byKey) || (map ?? w.mapKey) !== w.mapKey)
          return false;
        had.items.splice(index, 1);
        state.setAccess(npcKey, door, true);
        state.onCarriedChange(npcKey);
        return true;
      },
      clearHandLitRooms() {
        state.handLitRooms.clear();
        state.syncFadeRooms();
      },
      clearRays(key) {
        const keys = key === undefined ? [...state.shownRays.keys()] : [key];
        const removed: [string, null][] = [];
        for (const k of keys) {
          const shown = state.shownRays.get(k);
          if (shown === undefined) continue;
          shown.cancel();
          for (let i = 0; i < shown.count; i++) removed.push([`rays/${k}/${i}`, null]);
          state.shownRays.delete(k);
        }
        state.queueRays(removed);
      },
      closestExitFrom(grKey, npc, near) {
        const room = w.gmRoomGraph.getNode(grKey);
        if (room?.type !== "room") return null;
        // past each door they may pass, away from the room, nearest first
        const [exit] = (w.gmRoomGraph.getSuccs(room) as Graph.GmRoomGraphNode[])
          .flatMap((node) => {
            if (node.type !== "door" || state.npcCanAccess(npc.key, node.gdKey) === false) return [];
            const { connector, normal } = w.d[node.gdKey];
            const side = connector.roomIds.indexOf(room.roomId);
            return side === -1
              ? []
              : [
                  node.astar.centroid
                    .clone()
                    .addScaled(normal, side === 1 ? doorConfig.doorwayOut : -doorConfig.doorwayOut),
                ];
          })
          .sort((a, b) => a.distanceTo(npc.point) - b.distanceTo(npc.point));
        if (exit === undefined || (near !== undefined && exit.distanceTo(near) > w.npc.config.dist.doableLook)) {
          return null;
        }
        const close = w.npc.getClosestPoly(exit, 0.5);
        return close.success === true ? helper.parseGroundPoint(close.position) : exit;
      },
      countPendingMoves(npc, by) {
        state.pendingMoves.set(npc, (state.pendingMoves.get(npc) ?? 0) + by);
      },
      dispatchToKeyedListeners(e) {
        for (const listener of state.keyedListener.values()) {
          listener(e, w);
        }
      },
      dropItem(npcKey, name, at) {
        return itemDrop.dropItem(w, npcKey, name, at);
      },
      findPathAsync(srcGrKey, dstGrKey, opts) {
        return w.gmRoomGraph.findPathAsync(srcGrKey, dstGrKey, {
          setNodeWeights: opts?.setNodeWeights,
        });
      },
      follow(opts) {
        return npcFollow.follow(w, opts);
      },
      formOf(skinKey, opts) {
        return npcMorph.formOf(w, skinKey, opts);
      },
      forgetNpcAtDoors(npcKey) {
        const doors = state.npcToDoors[npcKey];
        if (doors === undefined) return;
        delete state.npcToDoors[npcKey];
        const gdKeys = new Set([...doors.nearby, ...doors.lying]);
        if (doors.inside !== null) gdKeys.add(doors.inside);
        for (const gdKey of gdKeys) {
          state.doorToNpcs[gdKey]?.nearby.delete(npcKey);
          state.doorToNpcs[gdKey]?.inside.delete(npcKey);
          state.doorToNpcs[gdKey]?.lying.delete(npcKey);
          if (w.door.byKey[gdKey]?.open === true) state.tryCloseDoor(gdKey);
        }
      },
      frontAllows(npc, dst, doResult) {
        const seat = w.npc.npcToDoable[npc.key];
        const exit = doResult.type === "none" ? state.frontOf(seat) : null;
        const enter = seat == null ? state.frontOf(doResult.meta.decorKey) : null;
        return (
          (exit === null || inFront(dst, npc.point, exit)) &&
          (enter === null || inFront(npc.point, doResult.meta.groundPoint ?? dst, enter))
        );
      },
      frontOf(decorKey) {
        const meta = w.decor.byKey[decorKey ?? ""]?.meta;
        if (meta?.["front-only"] !== true || typeof meta.orient !== "number") return null;
        const rad = (meta.orient * Math.PI) / 180;
        return { x: Math.cos(rad), y: Math.sin(rad) };
      },
      getDropSpot(npcKey, def) {
        return itemDrop.getDropSpot(w, npcKey, def);
      },
      getHeldDoors(npcKey) {
        const held = Object.entries(state.npcToAccess[npcKey] ?? {}).flatMap(([gdKey, has]) =>
          has === true ? gdKey : [],
        );
        return held.length === 0 ? undefined : (held as Geomorph.GmDoorKey[]);
      },
      getItemDefAt(def, at) {
        return itemDrop.getItemDefAt(w, def, at);
      },
      getMoveId(npc) {
        const moveId = (state.movesBegun.get(npc) ?? 0) + 1;
        state.movesBegun.set(npc, moveId);
        return moveId;
      },
      getPoint(npcKey) {
        const npc = w.npc.get(npcKey);
        return {
          x: npc.position.x,
          y: npc.position.z,
          meta: { npcKey, ...w.npc.npcToRoom.get(npcKey) },
        };
      },
      async getUp(npcKey) {
        const npc = w.n[npcKey];
        // not on one, or already on their way, e.g. a second press
        if (npc === undefined || typeof w.npc.npcToDoable[npcKey] !== "string" || state.hasPendingMove(npc)) return;
        state.countPendingMoves(npc, 1);
        await state.stepOff(npc, aheadOf(npc, 1)).finally(() => state.countPendingMoves(npc, -1));
      },
      giveItem(npcKey, name, extra) {
        if (name === "psi") {
          (state.carried[npcKey] ??= { items: [] }).psi = true;
        } else {
          /** No room for this gun, a new kind: the one in hand is put down for it */
          const swap = isGunKind(name) && !state.hasItem(npcKey, name) ? state.swapsFor(npcKey, name) : undefined;
          if (swap === undefined && state.hasRoomFor(npcKey, name) === false) return false;
          const was = swap === undefined ? null : itemDrop.dropForSwap(w, npcKey, swap);
          const had = (state.carried[npcKey] ??= { items: [] }); // after the drop, which may have cleared it
          let key = `${name}-0`;
          for (let i = 1; had.items.some((def) => def.key === key); i++) key = `${name}-${i}`;
          had.items.push(persisted.createItemDef(name, key, extra));
          if (was !== null) itemDrop.drawInPlace(w, npcKey, key, was);
        }
        state.onCarriedChange(npcKey);
        return true;
      },
      handle(npcKey, run) {
        if (state.handling.has(npcKey)) return; // one thing at a time
        state.handling.add(npcKey);
        void run().finally(() => state.handling.delete(npcKey));
      },
      gunOf(npcKey) {
        const had = state.carried[npcKey];
        // read each frame: no array made
        return had?.items.find((def) => def.key === had.hand && isGunDef(def)) ?? had?.items.find(isGunDef);
      },
      gunsOf(npcKey) {
        const guns = state.carried[npcKey]?.items.filter(isGunDef) ?? [];
        return guns.sort(
          (a, b) => gunKinds.indexOf(a.meta?.item as GunKind) - gunKinds.indexOf(b.meta?.item as GunKind),
        );
      },
      hasItem(npcKey, name) {
        const had = state.carried[npcKey];
        return name === "psi" ? had?.psi === true : had?.items.some((def) => def.meta?.item === name) === true;
      },
      hasNewerMove(npc) {
        return (state.pendingMoves.get(npc) ?? 0) > 1;
      },
      hasPendingMove(npc) {
        return (state.pendingMoves.get(npc) ?? 0) > 0;
      },
      hasRoomFor(npcKey, kind) {
        const items = state.carried[npcKey]?.items ?? [];
        if (kind === "ammo") return true; // spare, apart from items
        if (isGunKind(kind)) {
          const guns = state.gunsOf(npcKey); // under their limit, and never two of a kind
          return guns.length < (w.n?.[npcKey]?.maxWeapons ?? 1) && guns.every((def) => def.meta?.item !== kind);
        }
        return items.filter((def) => isGunKind(def.meta?.item) === false).length < inventoryConfig.maxCarried;
      },
      isPsiRaised(npcKey = w.player.key) {
        const arm = w.n?.[npcKey]?.anim.upperLeft;
        return arm?.key === "psi" && arm.target === 1;
      },
      makeWayFor(npc) {
        /** Lain already, e.g. getting up, they are pushed off */
        const lain = npc.anim.fall?.landed === true;
        const moves = npc.anim.inTheWay().map(({ npc: other, to }) => {
          if (other.anim.crawling) other.anim.setCrawl(false, true); // up off the floor first, in a hurry
          const walk = () => state.move({ npcKey: other.key, to, fast: true, near: true });
          return (lain ? npcShove.stumbleOff(w, other, to, npc.key).catch(walk) : walk()).catch(() => {}); // else they stay put
        });
        return moves.length === 0 ? null : Promise.all(moves).then(() => {});
      },
      enterPortal(opts) {
        return npcPortal.enterPortal(w, opts);
      },
      exitPortal(opts) {
        return npcPortal.exitPortal(w, opts);
      },
      pull(opts) {
        return npcAttack.pull(w, opts);
      },
      morph(npcKey, form, u = 1) {
        const npc = w.npc.get(npcKey);
        if (form === null) npcMorph.unmorph(npc);
        else npcMorph.morph(npc, form, u);
      },
      async move(opts) {
        if (w.client === true) throw Error("mirrored"); // the server moves them
        const { npcKey, to, near, shove, far } = opts;
        const npc = w.npc.get(npcKey);
        const { hurt } = npc.anim;

        if (hurt !== null && (shove !== true || (hurt.key !== "pacified" && npc.anim.dragged === false))) {
          throw Error("hurt");
        }
        if (npc.anim.attack.pair?.role === "victim") throw Error("held");
        if (w.portals?.pocket.has(npcKey) === true) throw Error("in a portal: act exit"); // only out, by `exitPortal`
        // a doable's pin goes as they step off it, any other only by `setHardPin(false)`
        if (npc.hardPinned === true && w.npc.npcToDoable[npcKey] == null) {
          throw Error("hard pinned");
        }
        const { groundPoint, result, doResult } = state.moveTarget(npcKey, to, near);
        if (doResult.type === "occupied") {
          throw Error("occupied");
        }

        // so can resume doable or nav
        const dst = (npc.last.dst = helper.parseGroundPoint(to));
        const moveId = state.getMoveId(npc);
        if (npc.fading != null && (await state.waitOutFade(npc, moveId)) === false) return;
        // a move of their own ends a pause, its walk settling as interrupted. A shove does not
        if (shove !== true) state.abortPausedMove(npcKey);
        npc.rejectAll(new Error("move again"));
        state.countPendingMoves(npc, 1);
        try {
          const fades = await state.canFade(npc, dst, groundPoint, doResult, far === true || npc.warpSecs !== null);
          if (state.moveOverridden(npc, moveId)) return;

          // doable overrides navigable
          if (doResult.type !== "none") {
            return await state.moveOntoDoable(npc, dst, doResult, fades, opts); // pending till on it
          }
          if (result.success === false) {
            throw Error("not navigable");
          }

          // a room with `maxWalkers` admits them if it has room. Else from outside `walkTo` stops them at its door
          const into = w.gmRoomGraph.walkerRooms.size === 0 ? undefined : w.findRoomContaining(groundPoint)?.grKey;
          if (
            into !== undefined &&
            state.admitWalker(into, npcKey) === false &&
            w.npc.npcToRoom.get(npcKey)?.grKey === into
          ) {
            throw state.roomFull(npc); // inside it, e.g. getting up
          }
          if (npc.warpSecs !== null) return await state.warpTo(npc, groundPoint);

          /** Off a doable on the navmesh: they turn along their way first, rather than slide round */
          const turnFirst = npc.agentId !== null && w.npc.npcToDoable[npcKey] != null;
          if (npc.agentId === null || w.npc.npcToDoable[npcKey] != null) {
            // fade off the doable: onto the target if near, else beside it, walking on
            if (fades && npc.agentId === null) {
              return void (await npc.fadeSpawn({ at: result.position, facingTarget: true }));
            }
            if ((await state.stepOff(npc, groundPoint)) || state.moveOverridden(npc, moveId)) return;
          }

          if (state.canShuffle(npc, groundPoint, opts)) return state.shuffleTo(npc, groundPoint, result);
          if (import.meta.env.DEV && npc.distanceTo(groundPoint) < 0.15)
            console.warn(`[on the spot] ${npc.key}: walks under 0.15m`);
          await state.walkTo(npc, groundPoint, result, { ...opts, turnFirst }, moveId);
        } catch (e) {
          // failed before its own move began: at rest, else a stale `moving` fails every later move as stuck
          if (state.moveOverridden(npc, moveId) === false && npc.anim.moving === true) state.moveFailed(npc, e);
          throw e;
        } finally {
          state.countPendingMoves(npc, -1);
        }
      },
      moveFailed(npc, e) {
        if (e instanceof Error && e.message === "move again") {
          return; // interrupting move owns npc now
        }
        if (!(e instanceof Error && e.message === "look again")) {
          npc.anim.startIdle({ force: true }); // delegated to look
        }
        w.npc.postCrowdTickEvents.push({ key: "stopped-moving", npcKey: npc.key });
        throw e;
      },
      async moveOntoDoable(npc, dst, doResult, fades, { fast, strafe }) {
        /** An interrupted walk ends here. Left on, a strafe let go would show its gait over the pose */
        npc.anim.moving = false;
        if (doResult.type === "use-current") return void (await w.npc.spawn({ npcKey: npc.key, at: dst })); // respawn

        const { dist, time } = w.npc.config;
        const grKey = helper.maybeGmRoomId(doResult.meta)?.grKey;
        const inRoom = grKey !== undefined && w.npc.npcToRoom.get(npc.key)?.grKey === grKey;
        const room = inRoom ? w.gmRoomGraph.getNode(grKey) : null;
        /** Doable to a nearby doable in a room with `maxWalkers`: a hop, never a step onto its floor */
        const across =
          w.npc.npcToDoable[npc.key] != null &&
          room?.type === "room" &&
          room.maxWalkers !== null &&
          npc.distanceTo(dst) <= dist.doableLook;
        /** No room on its floor for them: inside, they stay put. Outside, from a door they may pass */
        const full = grKey !== undefined && !fades && !across && state.admitWalker(grKey, npc.key) === false;
        // a fade from its doorway reaches only the doables near it
        const doorway = full && !inRoom ? state.closestExitFrom(grKey, npc, dst) : null;
        /** Too far in from its door: they walk up to it, then refuse */
        const refused = full && doorway === null;
        const beside =
          fades || across || full
            ? null
            : ((await state.besideDoable(dst, npc.point, grKey, doResult.meta.decorKey, null, npc.key)) ??
              // nowhere beside it: from outside its room's door, rather than from wherever they are
              (inRoom || grKey === undefined ? null : state.closestExitFrom(grKey, npc)));
        /** Up to it first, on their side short of the navmesh's edge, else to its room's doorway */
        const via =
          doorway ??
          (refused && !inRoom
            ? state.closestExitFrom(grKey, npc)
            : beside && (await backOff(w, beside, npc.point, dst, dist.doableFade)));
        if (npc.last.dst !== dst) return;
        if (via !== null) {
          if (w.npc.npcToDoable[npc.key] != null) await state.stepOff(npc, via); // off their own first, so they walk
          if (npc.last.dst !== dst) return;
          // already there, e.g. stepped off a chair beside the next: a walk that short never arrives
          if (npc.distanceTo(via) > dist.arrive) {
            const walk = state.move({ npcKey: npc.key, to: via, fast, strafe });
            npc.last.dst = dst; // set by the walk: a pause resumes this move
            await walk;
            if (npc.last.dst !== dst) return;
          }
        }
        if (refused) throw state.roomFull(npc);
        w.events.next({ key: "npc-pre-do", npcKey: npc.key });

        if (w.npc.npcToDoable[npc.key] === null && npc.distanceTo(dst) < dist.doableLook) {
          // look when standing nearby
          // else an npc interrupted mid-move keeps its momentum and slides through the look
          w.npc.clearMomentum(npc);
          await npc.look({ at: dst, minMs: time.look * 1000 });
        }
        await npc.fadeSpawn({ at: dst });
      },
      async moveOrThrow(opts) {
        const npc = w.npc.get(opts.npcKey);
        const moving = state.move(opts);
        const moveId = state.movesBegun.get(npc) ?? 0; // its own, taken before its first await
        await moving;
        if (state.moveOverridden(npc, moveId)) throw Error("move again");
      },
      moveOverridden(npc, moveId) {
        return (state.movesBegun.get(npc) ?? 0) !== moveId;
      },
      moveTarget(npcKey, to, near) {
        let groundPoint = helper.parseGroundPoint(to);
        let result = w.npc.getClosestPoly(groundPoint, 0.5);
        const doResult = w.npc.findFreeDoMeta(to?.meta ?? emptyMeta, npcKey, groundPoint);
        if (doResult.type === "none") {
          // `near`: as near as they can get, e.g. beside the table picked
          if (near === true && result.success === false) result = w.npc.getClosestPoly(groundPoint, 4);
          // a target off the mesh could never be arrived at: the mesh nearest it instead
          if (result.success === true) groundPoint = { x: result.position[0], y: result.position[2] };
        }
        return { groundPoint, result, doResult };
      },
      navNear(p, within = 4) {
        const near = w.npc.getClosestPoly(p, within);
        return near.success === true ? { x: near.position[0], y: near.position[2] } : null;
      },
      npcCanAccess(npcKey, gdKey, planning = true) {
        const door = w.d[gdKey];
        if (!door || door.locked === false) {
          return true; // absent onchange map
        }
        // never opens, so its doorway is no way through, keys or not
        if (door.sealed === true) return false;
        // An npc without access can slip through a locked door whilst it stands OPEN, but only
        // from right beside it. Asked whether they could get somewhere — rather than whether they
        // could step through from where they are standing — the proximity is beside the point:
        // they would walk up to it first, and satisfy it on arrival
        if (door.open === true && (planning === true || state.doorToNpcs[door.gdKey]?.nearby.has(npcKey))) {
          return true;
        }
        // only with access: by their skin, else a key
        return state.npcAllAccess.has(npcKey) || !!state.npcToAccess[npcKey]?.[door.gdKey];
      },
      obstacleKeyOf(decorKey) {
        const meta = w.decor.byKey[decorKey ?? ""]?.meta;
        return typeof meta?.obstacleId === "number" && typeof meta.gmId === "number"
          ? obstacleKey(meta.gmId, meta.obstacleId)
          : null;
      },
      async onBootstrapMap() {
        const { player } = w;
        const saved = persisted.getWorldMapStore(w.key, w.mapKey).read().npcs;

        // NOT "is there a player to come from": removing them left the veil up on the next map
        const firstBootstrap = state.changingMap === false;
        state.changingMap = false;
        if (firstBootstrap) {
          player.assign(saved?.playerKey ?? defaultPlayerKey);
          // The arrival is shown whole: folded (or flat, on a phone), then the fade comes on, then
          // the world rises. Left to itself the fade would arrive the moment the player spawns —
          // which is before any of that, and would hide all of it but the one room they are in
          w.view.setFadeRoomsActive("ship");
          // ...but the NAMES do not join that: shown whole means every room's, and they would then
          // go out again as the fade lands, which reads as a fault rather than a reveal
          w.view.revealRoomLabels(0);
        }

        /**
         * Was the player provided in save data for this map?
         * - it won't be if we never visited the map before
         * - it won't be if we `remove {playerKey}` and refreshed
         */
        let playerWasSaved = false;
        /** The first map rises from its flat hull, the floor fading in, then the room names */
        let unfolded = false;
        const unfold = async () => {
          unfolded = true;
          await w.view.holdBeforeUnfold(); // held a beat with the fade brought on
          const rising = w.foldTo(1);
          await pause(floorFadeDelayMs);
          void w.floor?.fadeTo(1);
          await rising;
          // the names come back once the fade the unfold started has settled — by then only the
          // rooms that stay are still shown, so only their labels appear. Not awaited: the
          // intro pan has nothing to do with it
          w.view.revealRoomLabels(1, roomLabel.revealMs, MODE_FADE_SECS * 1000);
        };

        try {
          // a map with the last one's geomorphs requests no physics, which would rebuild these
          state.recomputeNpcRoomRelationships();
          // decor first: a restored npc's may be sitting on a chair (decorKey)
          state.restoreDecor();
          w.decor.restored = true;

          // - player first, else next restored npc becomes player
          // - the player should always be ensured but it might not have been saved before
          playerWasSaved = await player.ensure();
          await state.restoreNpcs(saved);
          w.npc.restored = true;
          await state.openDoorwaysWithNpcs();

          // ensure npcs drawn
          w.view.forceUpdate(0.01);
          await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

          // a cold GPU unfolds the first map once it can be drawn, before the pick pass's warm
          const coldGpu = firstBootstrap === true && (await pipelinesSettled(w.r3f?.gl)) > coldSettleMs;
          if (coldGpu === true) {
            if (playerWasSaved === false) await player.panTo();
            await unfold();
          }

          // the pick pass compiles now, not on the first tap. Awaited: no frame is drawn meanwhile
          await w.view.warmPipelines();

          if (firstBootstrap === true && coldGpu === false && playerWasSaved === false) {
            await player.panTo();
          }
        } finally {
          state.setBooted(); // a failed restore boots too
          state.bootstrappedMapKey = w.mapKey; // before the veil lifts, so whoever waits can keep it up
          if (firstBootstrap === true) {
            if (unfolded === false) await unfold();
          } else {
            // behind black since `fadeOut` — snap onto the player, so it lifts onto them
            await player.panTo({ animate: false });
            await w.view.veilCanvas(false, mapVeilMs);
          }
        }
      },
      onCarriedChange(npcKey) {
        const had = state.carried[npcKey];
        const spare = Object.values(had?.ammo ?? {}).some((count) => count > 0);
        if (had !== undefined && had.items.length === 0 && had.psi !== true && !spare) delete state.carried[npcKey];
        state.persistCarried();
        w.hud?.update();
        w.events.next({ key: "carried", npcKey });
      },
      onChangeMap() {
        w.settledMapKey = null; // changing from here to "map-settled" — see `isMapChanging`
        state.changingMap = true;
        state.bootstrappedMapKey = null;
        w.events.next({ key: "map-changing" });
        // whilst the outgoing map still exists
        state.persistNpcs();
        state.persistDecor();
        // the next map's are not back yet
        w.npc.restored = false;
        w.decor.restored = false;

        state.removeNpcs(...Object.keys(w.n));
        // runtime decor is per-map, like the npcs — the incoming map restores its own
        w.decor.remove(...Object.keys(w.decor.runtime.byKey));

        state.doorOpen = {};
        state.doorToNpcs = {};
        state.externalNpcs = new Set();
        state.npcToAccess = {};
        state.npcAllAccess.clear();
        Object.assign(w.npc, { doableToNpc: {}, npcToDoable: {}, npcToRoom: new Map(), roomToNpcs: [] });
        state.npcToDoors = {};
        state.handLitRooms = new Set(); // a `grKey` means nothing to the map coming in
        state.litRooms = new Map(); // the map's own save carries these across, via `restoreNpcs`
        state.roomWalkers = new Map();

        // anything still waiting on the worker asked about the old map's rooms
        state.rejectPendingUnreachable(new Error("map changed"));

        // arm "map-settled" ahead of the world query
        w.setNextPending({ assets: true });
      },
      onChangeTheme() {
        const { obstacles, doors, npcs, lights, post } = w.getTheme();
        w.obs.setBrightness(obstacles.brightness, obstacles.skirtBrightness);
        w.door.setBrightness(doors.brightness);
        w.door.setOpacity(doors.opacity, doors.labelOpacity);
        w.door.setDissolve(doors.dissolve);
        w.npc?.setAmbient(npcs.ambient, npcs.sameRoom);
        w.view?.syncNpcOutlineLight(); // none before it mounts
        w.npcBrightness = persisted.getSiteStore().read().npcBrightnessByTheme[w.themeKey] ?? npcs.brightness;
        w.npc?.setBrightness(w.npcBrightness);
        for (const npc of Object.values(w.n ?? {})) npc.drawLabel(); // their colour is the theme's
        w.guns?.syncTheme();
        w.shields?.syncTheme();
        w.floor.setFadedTint(post.fadedFloorTint);
        w.obs.setFadedTint(post.fadedObstacleTint);
        w.view.postFx.lightBg.value.set(post.lightBg);
        w.view.postFx.darkBg.value.set(post.darkBg);
        w.view.fadeRoomsFx.shade.value.set(post.darkBg);
        w.view.playerLight.shade.value.set(lights.unlitTint);
        w.view.playerLight.unlitScale.value = lights.unlit;
        w.view.playerLight.coneAmount.value = lights.cone;
        // w.view.forceUpdate();
      },
      onEditMap() {
        // their rooms predate the edit, which may renumber them: physics reports who stands in a doorway again
        for (const npcKey of state.doorwayDucked.keys()) state.duckInDoorway(npcKey, null);
        state.insideDoorways.clear();
        state.recomputeNpcRoomRelationships();
        state.syncLitRooms();
        // synced now, as the room slots just redrawn may renumber rooms
        w.view.fadeRoomsFx.snapNext = true;
        w.view.fadeRoomsFx.sync(w);
        state.rejectPendingUnreachable(new Error("map edited"));
      },
      onEnterCollider(e, npc) {
        const door = w.door.byKey[e.meta.gdKey];
        if (!door) return; // onchange map

        const path = e.type === "nearby" ? npc.getCornersPath() : null;
        /** Falling, their body is to lie across it — see `markDoorways` */
        const lying = state.npcToDoors[e.npcKey]?.lying.has(e.meta.gdKey) === true;
        // nearby with no path, e.g. just spawned, only an auto door opens for them
        if (e.type === "inside" || (e.type === "nearby" && (path !== null || door.auto === true || lying))) {
          state.toggleDoor(e.meta.gdKey, {
            open: true,
            npcKey: e.npcKey,
            // avoid ignoring "inside" sensor when path does not intersect
            npcIntention: path ?? undefined,
          });
        }

        if (e.type === "inside") {
          const gmRoomId = w.npc.npcToRoom.get(npc.key) as Geomorph.GmRoomId;
          const nextGmRoomId = w.gmGraph.getOtherGmRoomId(door, gmRoomId.roomId);
          nextGmRoomId !== null && w.events.next({ key: "enter-doorway", npcKey: npc.key, gmRoomId, nextGmRoomId });
        }
      },
      onEvent(e) {
        if ("npcKey" in e) {
          state.onNpcEvent(e);
          state.dispatchToKeyedListeners(e);
          return;
        }

        switch (e.key) {
          case "decor-created":
          case "decor-removed":
            // whoever edits is saved — not whilst a map changes, which removes the outgoing map's
            // decor after saving it, and restores the incoming one's
            if (w.isMapChanging() === false) state.persistDecor();
            break;
          case "decor-ready":
            // an edit may have taken the decor somebody was using
            state.standUpStrandedDoers();
            // or added an item
            if (w.decor.restored === true) state.seedItems();
            break;
          case "door-open":
            state.doorOpen[e.gdKey] = true;
            state.inView.byRoom.clear(); // opened at once by `setRatios` or `snapOpen`, with no door-opening
            state.syncFadeRooms();
            w.player?.extendFarLook(e.gdKey); // it may see further now. A door shut changes nothing
            break;
          case "door-opening": {
            const door = w.d[e.gdKey]; // may be gone: onchange map, or a map edit
            // its partners open with it, e.g. a hull door's twin. Clients skip: the server sends them
            if (w.client === false)
              for (const gdKey of door?.partners ?? []) w.e.toggleDoor(gdKey, { open: true, access: true });
            state.inView.byRoom.clear(); // seen through at once
            state.syncFadeRooms();
            break;
          }
          case "door-closed":
            state.inView.byRoom.clear();
            state.doorOpen[e.gdKey] = false;
            state.syncFadeRooms();
            break;
          case "door-closing": {
            const door = w.d[e.gdKey];
            if (w.client === false)
              for (const gdKey of door?.partners ?? []) w.e.toggleDoor(gdKey, { open: false, access: true });
            break;
          }
          case "removed-npcs": {
            for (const npcKey of e.npcKeys) {
              state.moving.delete(npcKey);
              state.lookers.delete(npcKey);
              const gmRoomId = w.npc.npcToRoom.get(npcKey);
              if (gmRoomId !== undefined) {
                w.npc.npcToRoom.delete(npcKey);
                w.npc.roomToNpcs[gmRoomId.gmId]?.[gmRoomId.roomId]?.delete(npcKey);
              } else {
                state.externalNpcs.delete(npcKey);
              }
            }

            w.bubble.delete(...e.npcKeys);

            break;
          }
          case "requested-physics": {
            state.recomputeNpcRoomRelationships();
            break;
          }
          case "try-close-door": {
            // clients have no door policy — the server decides and its events mirror over
            if (w.client === false) state.tryCloseDoor(e.gdKey);
            break;
          }
          case "map-settled":
            if (w.client === true) w.net.onMapSettledAsClient();
            // a persisted parent world takes over the boot — see `maybeAutoReconnect`
            else if (w.net?.maybeAutoReconnect() !== true) void state.onBootstrapMap();
            break;
          case "door-unlocked":
            if (w.client === false) state.tryCloseDoor(e.gdKey);
            break;
          case "door-locked":
          case "door-toggled":
            break;
          case "map-changing":
          case "net-changed":
          case "npcs-restored":
            break;
          case "disabled":
          case "enabled":
            w.npc?.warmCrowd();
            break;
          case "set-player":
            state.syncFadeRooms(); // the rooms in view are the player's
            break;
          case "nav-updated":
            // npcs outlived the swap, so any agent holds refs into the mesh that went. NOT keyed on
            // the crowd: one doing something (e.g. abed) has no agent, and still needs re-seating
            if (w.npc !== undefined && Object.keys(w.n).length > 0) {
              state.syncDoorsState();
              state.reseatAllNpcs();
              state.standUpStrandedDoers(); // no-op until the decor is rebuilt too
              state.recomputeNpcRoomRelationships(); // the displaced moved
              state.syncFadeRooms();
            }
            // the crowd is empty at this point, which is what makes it safe to walk a spare agent
            w.npc?.warmCrowd();
            break;
          case "picked": {
            /** Not a client's, forwarded */
            const ours = e.srcWorld === w.key;
            /** A right click, or a long press on touch */
            const contextPress = e.rightDown === true || (w.touchDevice && e.longDown === true);
            // one of ours opens a menu on an npc, decor or door
            const menu =
              contextPress &&
              ours &&
              w.debug?.contextMenu === true &&
              (e.meta.type === "npc" || e.meta.type === "decor" || e.meta.type === "door");
            const gdKey = state.pressedDoorOf(e);
            if (menu === true) state.openPickMenu(e);
            // see the debug menu's "toggle doors"
            else if (gdKey !== null && w.debug?.pickGdkeyOpensDoors === true) state.onPickDoor(e, gdKey);
            if (e.meta.type === "floor") {
              w.rings?.showPickRing(e); // marked with a ring — see `NpcRings`
            }
            // one on the spots overlay chooses it in the Decorator alone
            if (contextPress && e.meta.type === "spot") {
              w.events.next({ key: "spot-chosen", spotKey: e.meta.spotKey });
            }
            // a right click has the player look there, as a tap of fingers does on touch
            if (e.rightDown === true && ours && !menu) w.player?.lookAtPick(e);
            break;
          }
          case "spawned-many": {
            // `spawnMany` goes via `rawSpawn`, which does not fire `spawned` — so this is where its
            // npcs are put into the rooms they stand in, as that would have done
            for (const npcKey of e.npcKeys) {
              if (npcKey in w.n) state.tryPutNpcIntoRoom(w.n[npcKey]);
            }
            state.syncFadeRooms();
            break;
          }
          case "guns":
          case "gun-fired":
          case "gun-empty":
          case "gun-struck":
            break;
          case "update-faded-rooms":
            if (w.view.roomOutline === true) {
              w.view.roomOutlineFx.sync(w.view.fadeRoomsFx.rooms, w.gms);
              w.r3f?.invalidate();
            }
            break;
          case "map-renamed":
          case "spots-overlay":
          case "spot-chosen":
            break;
          default:
            throw new ExhaustiveError(e);
        }

        state.dispatchToKeyedListeners(e);
      },
      onExitCollider(e, npc) {
        const door = w.door.byKey[e.meta.gdKey];
        if (!door) {
          return; // onchange map
        }

        if (e.type === "inside") {
          state.tryCloseDoor(e.meta.gdKey);

          const gmRoomId = w.npc.npcToRoom.get(npc.key);
          const nextGmRoomId = w.findRoomContaining(npc.position, true);
          if (gmRoomId === undefined || nextGmRoomId === null) {
            return;
          }

          w.events.next({
            key: "enter-room",
            npcKey: npc.key,
            gmRoomId: nextGmRoomId,
            reEntered: nextGmRoomId.grKey === gmRoomId.grKey,
          });
        }

        if (e.type === "nearby") {
          state.tryCloseDoor(e.meta.gdKey);
        }
      },
      onNpcEvent(e) {
        const npc = w.npc.npc[e.npcKey];
        if (npc === undefined) {
          return; // removing an npc fires its exit colliders afterwards
        }
        switch (e.key) {
          case "enter-collider": {
            if (e.type === "nearby") {
              (state.doorToNpcs[e.meta.gdKey] ??= {
                inside: new Set(),
                nearby: new Set(),
                lying: new Set(),
              }).nearby.add(npc.key);
              (state.npcToDoors[e.npcKey] ??= { inside: null, nearby: new Set(), lying: new Set() }).nearby.add(
                e.meta.gdKey,
              );
              if ((npc.heightScale ?? 1) > doorwayDuck.heightScale) state.doorwayWatched.add(npc.key);
            }
            if (e.type === "inside") {
              (state.doorToNpcs[e.meta.gdKey] ??= {
                inside: new Set(),
                nearby: new Set(),
                lying: new Set(),
              }).inside.add(npc.key);
              (state.npcToDoors[e.npcKey] ??= { inside: null, nearby: new Set(), lying: new Set() }).inside =
                e.meta.gdKey;
              state.trackDoorway(npc.key, e.meta.gdKey);
            }
            // over a corpse, not their own body, or an item on the floor
            const over = npc.anim.overBody;
            const corpse = typeof e.meta.corpse === "string" && e.meta.corpse !== npc.key ? e.meta.corpse : null;
            const item = typeof e.meta.item === "string" ? e.meta.item : null;
            if (over !== undefined && (corpse !== null || item !== null)) {
              if (corpse !== null) over.on.add(corpse);
              if (item !== null) (over.items ??= new Set()).add(item);
              if (npc.anim.moving !== true) npc.anim.liftOverBody?.(); // a walker eases up instead
            }

            state.onEnterCollider(e, npc);
            break;
          }
          case "enter-room": {
            if (e.reEntered === false) {
              // changed room
              const gmRoomId = w.npc.npcToRoom.get(npc.key);
              if (gmRoomId) {
                w.npc.roomToNpcs[gmRoomId.gmId]?.[gmRoomId.roomId]?.delete(npc.key);
              } else {
                state.externalNpcs.delete(npc.key);
              }
              w.npc.npcToRoom.set(npc.key, e.gmRoomId);
              if (w.npc.roomToNpcs[e.gmRoomId.gmId]) {
                (w.npc.roomToNpcs[e.gmRoomId.gmId][e.gmRoomId.roomId] ??= new Set()).add(npc.key);
              }
            }

            if (state.syncLitRoom(npc) === true) {
              state.syncFadeRooms();
            }

            break;
          }
          case "exit-collider": {
            if (e.type === "nearby") {
              state.doorToNpcs[e.meta.gdKey]?.nearby.delete(npc.key);
              state.npcToDoors[e.npcKey]?.nearby.delete(e.meta.gdKey);
            }
            if (e.type === "inside") {
              state.doorToNpcs[e.meta.gdKey]?.inside.delete(npc.key);
              if (state.npcToDoors[e.npcKey]) state.npcToDoors[e.npcKey].inside = null;
              if (state.insideDoorways.get(npc.key)?.gdKey === e.meta.gdKey) state.insideDoorways.delete(npc.key);
            }
            if (typeof e.meta.corpse === "string") npc.anim.overBody?.on.delete(e.meta.corpse);
            if (typeof e.meta.item === "string") npc.anim.overBody?.items?.delete(e.meta.item);

            state.onExitCollider(e, npc);
            break;
          }
          case "spawned": {
            if (e.spawns === 1) {
              if (w.client === false) {
                const { x, y, z } = npc.position;
                w.physics.worker.postMessage({
                  type: "add-physics-npcs",
                  npcs: [{ npcKey: e.npcKey, position: { x, y, z } }],
                } satisfies WW.MsgToWorker);
              }
            } else {
              // respawn
              const prevGrId = w.npc.npcToRoom.get(npc.key);
              if (prevGrId !== undefined) {
                w.npc.roomToNpcs[prevGrId.gmId][prevGrId.roomId]?.delete(npc.key);
              }
              if (e.npcKey === w.player.key) w.view.onPlayerRespawn();
            }

            w.npc.npcToRoom.set(npc.key, { ...e.gmRoomId });
            (w.npc.roomToNpcs[e.gmRoomId.gmId][e.gmRoomId.roomId] ??= new Set()).add(e.npcKey);
            // a spawn is how an npc ARRIVES somewhere: `fadeSpawn` and teleports land here rather
            // than at `enter-room`, which only fires for one who walked there
            state.syncLitRoom(npc); // a lit npc lights their new room, not the last
            state.syncFadeRooms();
            if (w.portals.pocket.has(e.npcKey)) npcPortal.unpocket(w, npc);
            break;
          }
          case "npc-overlap":
            state.shuffleClear(e.npcKey, e.otherKey);
            break;
          case "stopped-moving":
            state.moving.delete(e.npcKey);
            break;
          case "started-moving": {
            state.moving.add(e.npcKey);
            const nearbyGdKeys = state.npcToDoors[e.npcKey]?.nearby ?? noDoors;
            const npcIntention = nearbyGdKeys.size > 0 ? npc.getCornersPath() : null;
            for (const gdKey of nearbyGdKeys) {
              state.toggleDoor(gdKey, {
                open: true,
                npcKey: e.npcKey,
                npcIntention: npcIntention ?? undefined,
              });
            }
            break;
          }
          case "npc-pre-do":
            if (w.guns?.isArmed(e.npcKey)) w.guns.disarm(e.npcKey);
            setDoing(npc, w.gameTime.now(), true);
            break;
          case "npc-do":
            if (e.decorKey !== null && w.guns?.isArmed(e.npcKey)) w.guns.disarm(e.npcKey);
            setDoing(npc, w.gameTime.now(), false);
            break;
          case "enter-doorway":
            // a doorway belongs to two rooms, and a lit npc standing in one lights both
            if (state.syncLitRoom(npc, e.nextGmRoomId) === true) {
              state.syncFadeRooms();
            }
            break;
          case "carried":
          case "door-denied":
          case "guard-spotted":
          case "item-handled":
          case "npc-toggled":
          case "npc-posed":
          case "corpse-stepped":
          case "npc-fell":
          case "npc-sparked":
          case "npc-hit":
          case "npc-hurt":
          case "npc-shot":
          case "npc-shoved":
          case "npc-woke":
          case "npc-engulfed":
          case "npc-masked":
          case "npc-cured":
          case "npc-clawed":
          case "npc-mauled":
          case "npc-slashed":
          case "npc-pocketed":
          case "entered-portal":
          case "exited-portal":
          case "gun-stowed":
          case "gun-reload":
          case "sidestep":
          case "speech":
          case "speech-heard":
          case "speech-repeat":
          case "talk-ask":
          case "talk-bye":
          case "talk-choose":
          case "talk-refused":
          case "talk-reply":
          case "talk-tell":
            break;
          default:
            throw new ExhaustiveError(e);
        }
      },
      onPickDoor(e, gdKey) {
        const door = w.door.byKey[gdKey];
        if (door === undefined) return;
        /** Keyless, through `act` so lockstep records it */
        const press = (op: Extract<JshCli.NpcAction, { type: "door" }>["op"]) =>
          void state.act(w.player.key, { type: "door", gdKey, op, keyless: true });
        if (e.longDown !== true) return press("toggle");
        // a long press undoes a lock or a hold. Both: the hold if open, else the lock
        if (door.locked && (door.held === false || door.open === false)) press("toggleLock");
        else if (door.held) press("letGo");
        // neither: it locks a shut door, or the door itself. A switch or spot holds an open one
        else if (e.meta.type === "door" || door.open === false) press("toggleLock");
        else press("hold");
      },
      async openDoorwaysWithNpcs() {
        await w.physics?.settle();
        for (const npcKey in w.n) {
          const gdKey = state.npcToDoors[npcKey]?.inside;
          if (gdKey === null || gdKey === undefined) continue;
          const door = w.d[gdKey];
          if (door === undefined || w.door.snapOpen(door) === false) continue;
          state.tryCloseDoor(gdKey);
        }
      },
      openPickMenu(e) {
        const { meta } = e;
        const point = { x: e.x, y: e.y, z: e.z };
        if (meta.type === "npc") w.pickMenu.open({ npcKey: meta.npcKey }, { point, part: meta.bodyPart });
        else if (meta.type === "door") w.pickMenu.open({ gdKey: meta.gdKey }, { point });
        else if (meta.type === "decor" && typeof meta.decorKey === "string") {
          const gdKey = w.helper.isGmDoorKey(meta.gdKey) ? meta.gdKey : undefined; // a switch
          w.pickMenu.open({ decorKey: meta.decorKey, gdKey }, { point });
        }
      },
      pauseMove(npcKey) {
        const npc = w.npc.get(npcKey);
        if (npc.isMoving() === false || npc.anim.shuffling === true || state.pausedMoves.has(npcKey)) return false;
        state.pausedMoves.set(npcKey, Promise.withResolvers<boolean>());
        npc.resolve.move("paused"); // their walk then waits on `pausedMoves`
        npc.anim.startIdle();
        w.npc.postCrowdTickEvents.push({ key: "stopped-moving", npcKey });
        return true;
      },
      persistCarried() {
        if (w.client === true) return;
        persisted.getWorldStore(w.key).patch({ carried: state.carried }); // serialised by the debounced write
      },
      persistDecor() {
        if (w.client === true) return; // mirrors must never clobber our own save
        // nor a World yet to restore, or one remounted empty after an error: it would save over what it lost
        if (w.decor?.restored !== true) return;
        persisted.getWorldMapStore(w.key, w.mapKey).patch({
          decor: Object.values(w.decor.runtime.defByKey).filter((def) => def.meta?.noPersist !== true),
        });
      },
      persistNpcs() {
        if (w.client === true) return; // mirrors must never clobber our own save
        if (w.npc?.restored !== true) return; // as `persistDecor`
        persisted.getWorldMapStore(w.key, w.mapKey).patch({
          npcs: {
            playerKey: w.player.exists() ? w.player.key : null,
            npcs: Object.values(w.n).map((npc) => ({
              key: npc.key,
              at: { x: npc.point.x, y: npc.point.y },
              angle: npc.rotation.y,
              skinKey: w.npc.getSkinKeyBySkinIndex(npc.skinIndex) ?? w.npc.defaultSkinKey,
              decorKey: w.npc.npcToDoable[npc.key] ?? undefined,
              lit: npc.lit === true ? true : undefined,
              access: state.getHeldDoors(npc.key),
              dead: npc.anim.dead === true ? npc.anim.hurt?.key : undefined,
              drawn: state.gunDrawnOf(npc.key),
              // a dead crawler too, so walkers step over them once restored
              crouch:
                npc.anim.crawling === true
                  ? "crawl"
                  : npc.anim.dead === true
                    ? undefined
                    : ([undefined, "half", "full"] as const)[npc.anim.crouchLevel],
              skinRemap: npc.skinRemap || undefined,
              clips: npc.clipsFrom ?? undefined,
              fx: npc.fx,
              wounded: npc.anim.wounded ? saveWound(npc.anim.clutch) : undefined,
            })),
          },
        });
      },
      gunDrawnOf(npcKey) {
        const kind = state.gunOf(npcKey)?.meta?.item;
        if (w.guns === null || isGunKind(kind) === false) return undefined;
        const gunState = w.guns.isArmed(npcKey) ? "armed" : w.guns.stowed.has(npcKey) ? "stowed" : "disarmed";
        return { kind, state: gunState };
      },
      postNpcTick() {
        if (state.timers.size > 0) {
          const now = w.gameTime.now();
          for (const timer of state.timers) {
            if (timer.at > now) continue;
            state.timers.delete(timer);
            timer.fn();
          }
        }
        state.syncDoorways();
        state.syncDoorwayDuck();
        // before the shadows, which read the slot it settles — and every tick, since an npc waiting
        // on a room to arrive takes it the moment it lands rather than at the next door event
        state.syncNpcRoomSlots();
        w.shadows?.onTick();
        w.rings?.onTick();
        w.breaths?.onTick();
        w.npcGhost?.onTick();
        w.npcArmour?.onTick();
        w.guns?.onTick();
        w.shields?.onTick();
        w.portals?.onTick();
        w.debug?.falls?.onTick();
        w.player?.syncInput();
        syncLooks(w);
        w.player?.aimAtPointer();
        w.player?.syncRun();
        for (const tick of state.keyedTick.values()) tick(w);
      },
      pressedDoorOf(e) {
        const { meta } = e;
        return (meta.type === "door" || meta.type === "decor" || meta.type === "spot") &&
          w.helper.isGmDoorKey(meta.gdKey) &&
          e.clickId === undefined &&
          (meta.type !== "spot" || e.rightDown !== true)
          ? meta.gdKey
          : null;
      },
      queueRays(entries) {
        if (entries.length === 0) return;
        const first = state.pendingRays.size === 0;
        for (const [key, polyline] of entries) state.pendingRays.set(key, polyline);
        if (first === false) return;
        // the casts landing together are drawn as one
        queueMicrotask(() => {
          w.debug?.setPolylines(state.pendingRays);
          state.pendingRays.clear();
          w.r3f?.invalidate();
        });
      },
      async raycast(origSrc, origDst, { offMap = false, key = "ray" } = {}) {
        const src = helper.parseGroundPoint(origSrc);
        const dst = helper.parseGroundPoint(origDst);

        // Both points must reside in a room or doorway
        const srcGrId = w.findRoomContaining(src, true);
        if (srcGrId === null) {
          throw Error(`${"raycast"}: src must be in a room/doorway ${JSON.stringify({ x: src.x, y: src.y })}`);
        } else if (offMap === false && w.findRoomContaining(dst, true) === null) {
          throw Error(`${"raycast"}: dst must be in a room/doorway ${JSON.stringify({ x: dst.x, y: dst.y })}`);
        }
        if (w.navWorker.workers === null) throw Error(`${"raycast"}: nav worker not ready`);

        const debug = w.debug?.raysShown === true;
        const msg: WW.GetRaycast = {
          type: "get-raycast",
          uid: shortUuid.generate(),
          src,
          dst,
          grKey: srcGrId.grKey,
          ...(debug && { debug }),
        };
        const signal = new AbortController().signal;
        const result = (await w.navWorker.request(msg, signal, "fast")) as JshCli.RaycastResult;
        if (debug) state.showRays(key, [{ src, dst, result }]);
        return result;
      },
      async raycasts(segs, { offMap = false, key = "rays" } = {}) {
        const debug = w.debug?.raysShown === true;
        const casts: WW.GetRaycasts["casts"] = [];
        /** Each seg's index in `casts`: `-1` if not sent */
        const sent = segs.map((seg) => {
          const grKey = seg === null ? undefined : (seg.grKey ?? w.findRoomContaining(seg.src, true)?.grKey);
          if (seg === null || grKey === undefined) return -1;
          if ((seg.offMap ?? offMap) === false && w.findRoomContaining(seg.dst, true) === null) return -1;
          return casts.push({ src: seg.src, dst: seg.dst, grKey, ...(debug && { debug }) }) - 1;
        });
        if (casts.length === 0 || w.navWorker.workers === null) return segs.map(() => null);
        const msg: WW.GetRaycasts = { type: "get-raycasts", uid: shortUuid.generate(), casts };
        const signal = new AbortController().signal;
        const output = (await w.navWorker.request(msg, signal, "fast")) as (null | JshCli.RaycastResult)[];
        const results = sent.map((i) => (i === -1 ? null : output[i]));
        if (debug)
          state.showRays(
            key,
            segs.map((seg, i) => seg && { ...seg, result: results[i] }),
          );
        return results;
      },
      reachFor(npc, clip, at, act, side) {
        return npcReach.reachFor(w, npc, clip, at, act, side);
      },
      recomputeNpcRoomRelationships() {
        w.npc.roomToNpcs = w.gms.map(() => []);
        state.externalNpcs = new Set();
        // every npc: a map edit can drop a whole gmId, and one left out keeps a stale `grKey`
        for (const npc of Object.values(w.n)) {
          state.tryPutNpcIntoRoom(npc);
        }
      },
      refusesWalker(gdKey, npcKey) {
        const grKeys = w.gmRoomGraph.walkerRooms.get(gdKey);
        if (grKeys === undefined) return false;
        const inRoom = w.npc.npcToRoom.get(npcKey)?.grKey;
        // those inside may always leave
        return grKeys.some((grKey) => grKey !== inRoom && state.admitWalker(grKey, npcKey, false) === false);
      },
      rejectPendingUnreachable(err) {
        for (const uid of Object.keys(state.pendingUnreachable)) {
          state.pendingUnreachable[uid].reject(err);
          delete state.pendingUnreachable[uid];
        }
      },
      removeNpcs(...npcKeys) {
        const npcs = npcKeys.flatMap((npcKey) => w.n[npcKey] ?? []);

        w.npc.removeAgents(npcs);

        for (const npc of npcs) {
          // hidden first: until its mesh unmounts, a frame drawn would show it in its bind pose
          if (npc.group !== null) npc.group.visible = false;
          npc.anim.mixer.stopAllAction();
          npc.material.dispose();
          npc.geometry.dispose();
          delete w.npc.byPickId[npc.pickId];
          delete w.n[npc.key];
          w.npc.setNpcDo(npc.key, null);
          state.litRooms.delete(npc.key);
          state.npcAllAccess.delete(npc.key);
          state.insideDoorways.delete(npc.key); // their exit colliders come too late
          state.forgetNpcAtDoors(npc.key); // ...else a door they were near stays open
          state.abortPausedMove(npc.key);
          // at once, as a tick would find them gone: else one respawned before it keeps a stale arm, e.g. its poll time
          w.guns?.arms.delete(npc.key);
          npc.rejectAll(new Error("removed npc"));
        }

        w.shadows?.onTick();
        w.rings?.onTick();
        w.npc.update();
        // `update` only SCHEDULES the React commit that unmounts the mesh, and a PAUSED world
        // draws on demand — so nothing would draw the world without them, and it goes on showing
        // the npc in its bind pose (the mixer having been stopped). Ask once the commit is in, and
        // again after: one demand frame is not enough here, as spawning found too — see the two
        // `requestAnimationFrame`s in `restoreNpcs`
        requestAnimationFrame(() => {
          w.view.forceUpdate();
          requestAnimationFrame(() => w.view.forceUpdate());
        });
        w.events.next({ key: "removed-npcs", npcKeys });
        if (npcKeys.includes(w.player.key) === true) {
          // the first left takes over, if any are
          const next = Object.keys(w.n)[0];
          if (next === undefined) w.events.next({ key: "set-player", playerKey: null });
          else w.player.setKey(next);
        }
      },
      async requestUnreachable(npc, srcIndex, dstIndex) {
        if (w.navWorker.workers === null) {
          return null; // asked before the worker was up, e.g. a scripted move on bootstrap
        }

        // A flag per NODE, so the worker reads a door's state at the index it knows the door by.
        // Sent with the query rather than kept in step as doors lock and swing: they change far
        // more often than they are asked about, and this way there is nothing to go stale
        const nodes = w.gmRoomGraph.nodesArray;
        const locked = new Uint8Array(nodes.length);
        const open = new Uint8Array(nodes.length);
        /** Locked doors they may open. Sent apart from `locked`, which stays the same for all, so the worker's cache holds */
        const accessDoorIndices: number[] = [];
        for (const [index, node] of nodes.entries()) {
          if (node.type !== "door") continue;
          // a full room's door is as locked to them, keys or not, and never open to slip through
          const refused = state.refusesWalker(node.gdKey, npc.key);
          const door = w.d[node.gdKey];
          locked[index] = door?.locked === true || refused ? 1 : 0;
          open[index] = door?.open === true && !refused ? 1 : 0;
          // a locked door they can open, by keys or `allAccess`, is a way through for them alone
          if (door?.locked === true && !refused && state.npcCanAccess(npc.key, node.gdKey, false))
            accessDoorIndices.push(index);
        }

        const uid = shortUuid.generate();
        w.navWorker.post(
          {
            type: "request-unreachable",
            uid,
            srcIndex,
            dstIndex,
            accessDoorIndices,
            locked,
            open,
          } satisfies WW.MsgToNavWorker,
          "fast",
          [locked.buffer, open.buffer],
        );

        let cancel = (_e: Error): void => {};
        try {
          // held, so a move's reply comes at once in lockstep, wherever in the frame it was asked
          const result = await w.gameTime.hold(
            new Promise<WW.UnreachableResult>((resolve, reject) => {
              state.pendingUnreachable[uid] = { resolve, reject };
              npc.reject.worker = cancel = reject;
            }),
          );
          return result.blocked;
        } finally {
          delete state.pendingUnreachable[uid];
          if (npc.reject.worker === cancel) {
            npc.reject.worker = () => {};
          }
        }
      },
      reseatAllNpcs() {
        if (w.client === true) return; // mirrors have no agents

        for (const npc of Object.values(w.n)) {
          if (npc.agentId === null) continue;

          const at = npc.point;
          const onNav = w.npc.getClosestPoly(at, 0.5);
          // `at` overrides unless their floor went, when the nearest that remains takes them
          const result = onNav.success === true ? onNav : w.npc.getClosestPoly(at, 4);
          w.npc.placeNpcAt(npc, result, onNav.success === true || result.success === false ? at : undefined);
          npc.endVia(); // a bend's node refs are the old navmesh's

          if (result.success === false) {
            state.strandNpc(npc); // left agentless where they stood
          } else if (npc.isMoving() === true) {
            // re-aim under the promise `move` awaits, so the walk carries on
            const groundPoint = helper.parseGroundPoint(npc.last.dst);
            const dstResult = w.npc.getClosestPoly(groundPoint, 0.5);
            if (dstResult.success === true) {
              npc.anim.aimAt({ groundPoint, result: dstResult });
              npc.anim.startMoving(npc.anim.arrive);
            } else {
              npc.rejectAll(Error("map edited")); // `move` idles them and rethrows
            }
          }
        }
      },
      act(npcKey, action) {
        if (state.actHook?.(npcKey, action) === false) return undefined; // e.g. a replay drives them
        return npcAct(w, npcKey, action);
      },
      applyAct(npcKey, action) {
        return npcAct(w, npcKey, action);
      },
      async applyMapState({ carried, ...saved }, staged = false) {
        // ours from now on, so a reload keeps it
        const stagedKeys = staged ? (saved.npcs?.npcs.map((npc) => npc.key).sort() ?? []) : null;
        persisted.getWorldMapStore(w.key, w.mapKey).patch({ ...saved, staged: stagedKeys });
        // before they spawn, so a gun drawn is theirs to draw
        for (const { key } of carried === null ? [] : (saved.npcs?.npcs ?? [])) {
          if (carried?.[key] === undefined) delete state.carried[key];
          else state.carried[key] = structuredClone(carried[key]);
        }
        if (carried !== null) state.persistCarried();

        w.door.applyLocks(saved.doorLocks ?? [], saved.doorHolds ?? [], saved.doorFlags ?? {});
        w.view.setPostProcessingEnabled(true);

        state.removeNpcs(...Object.keys(w.n));
        w.decor.remove(...Object.keys(w.decor.runtime.byKey));
        state.restoreDecor(saved.decor);
        w.player.assign(saved.npcs?.playerKey ?? w.player.key);
        // the player goes first, else a restored npc would be adopted as them
        await w.player.ensure();
        await state.restoreNpcs(saved.npcs);
        await state.openDoorwaysWithNpcs();
        w.hud?.update();
        w.view.forceUpdate();
      },
      isStaged() {
        // still the stage a replay left, unless its npcs have changed since
        const { staged } = persisted.getWorldMapStore(w.key, w.mapKey).read();
        return Array.isArray(staged) && staged.join() === Object.keys(w.n).sort().join();
      },
      mapSaves() {
        return persisted.listWorldMapSaves(w.key, w.mapKey);
      },
      removeMapState(name) {
        persisted.removeWorldMapSave(w.key, w.mapKey, name);
      },
      removeWorldMapState(worldKey) {
        if (worldKey !== w.key) persisted.removeWorldMapStore(worldKey, w.mapKey); // never ours: reset is
      },
      mapState() {
        state.persistNpcs();
        state.persistDecor();
        const saved = structuredClone(persisted.getWorldMapStore(w.key, w.mapKey).read());
        const carried = Object.fromEntries(
          Object.keys(w.n).flatMap((key) => (state.carried[key] ? [[key, structuredClone(state.carried[key])]] : [])),
        );
        return { ...saved, staged: null, carried };
      },
      async resetWorldState() {
        w.door.resetLocks(); // back to the map's own `meta.locked`
        w.view.setPostProcessingEnabled(true);

        state.removeNpcs(...Object.keys(w.n));
        w.decor.remove(...Object.keys(w.decor.runtime.byKey));
        persisted.getWorldMapStore(w.key, w.mapKey).patch({ npcs: null, decor: null, seeded: null, staged: null });
        state.seedItems();
        // nothing saved to restore now, so the player respawns near the camera
        await w.player.ensure();
        await state.openDoorwaysWithNpcs();
        state.persistNpcs();
        w.view.forceUpdate();
        void w.player.panTo(); // as on load
      },
      restoreAccess(saved) {
        for (const gdKey of saved.access ?? []) {
          if (gdKey in w.door.byKey) state.setAccess(saved.key, gdKey as Geomorph.GmDoorKey, true);
        }
      },
      restoreDecor(saved = persisted.getWorldMapStore(w.key, w.mapKey).read().decor) {
        for (const def of saved ?? []) {
          try {
            w.decor.create(def);
          } catch (e) {
            warn(`decor ${def.key}: could not restore`, e);
          }
        }
        state.seedItems();
      },
      async restoreFromWorld(fromWorldKey) {
        // cloned, else both worlds would share the arrays we just adopted
        const saved = structuredClone(persisted.getWorldMapStore(fromWorldKey, w.mapKey).read());
        await state.applyMapState({ ...saved, carried: null });
      },
      async restoreMapState(name) {
        if (state.mapSaves().includes(name) === false) return false;
        await state.applyMapState(structuredClone(persisted.getWorldMapSave(w.key, w.mapKey, name).read()));
        return true;
      },
      saveMapState(name) {
        const store = persisted.getWorldMapSave(w.key, w.mapKey, name);
        store.patch(state.mapState());
        store.flush(); // listed at once
      },
      async restoreNpcs(saved = persisted.getWorldMapStore(w.key, w.mapKey).read().npcs) {
        const npcs = saved?.npcs ?? [];
        for (const npc of npcs) {
          const { key, at, angle, skinKey, decorKey, lit, access, dead, crouch, skinRemap, clips, fx, wounded } = npc;
          if (key === w.player.key || w.n[key] !== undefined) {
            continue;
          }
          const gunState = persisted.drawnStateOf(npc);
          // before they spawn, so no gun shows. Either way: a stowed key may linger from an earlier restore
          if (gunState === "stowed") w.guns?.stowed.add(key);
          else w.guns?.stowed.delete(key);
          try {
            // the decor meta re-establishes what they were doing e.g. sitting
            await w.npc.spawn({
              npcKey: key,
              at: { ...at, meta: decorKey ? w.decor.byKey[decorKey]?.meta : undefined },
              angle,
              as: skinKey,
              // lying where they fell, as they were left
              dead: dead !== undefined && dead in w.npc.clips ? dead : false,
            });
            const spawned = w.npc.npc[key];
            if (lit === true && spawned !== undefined) state.setNpcLit(spawned, true);
            if (crouch === "crawl") spawned?.anim.snapCrawl();
            else if (crouch !== undefined) spawned?.anim.requestCrouch(crouch === "full" ? 2 : 1, true);
            if (gunState === "armed") w.guns?.arm(key, { snap: true });
            state.restoreAccess({ key, access });
            if (skinRemap !== undefined) spawned?.remapSkin(skinRemap);
            if (clips !== undefined) spawned?.setClipsOf(clips);
            if (fx !== undefined) spawned?.setFx(fx.kind, fx.amount);
            if (wounded !== undefined && dead === undefined) spawned?.anim.setWounded(wounded);
          } catch (e) {
            warn(`${key}: could not restore`, e); // e.g. no longer placable
          }
        }
        w.events.next({ key: "npcs-restored" });
      },
      redirect(npcKey, via, next, off) {
        return npcWalk.walkVia(w, w.npc.get(npcKey), via, next, off);
      },
      resumeMove(npcKey) {
        const npc = w.npc.get(npcKey);
        // a newer move, e.g. a shove setting off, would take over the walk's resolver
        const pause = state.pausedMoves.get(npcKey);
        if (pause === undefined || npc.isMoving() || npc.isLooking() || state.hasNewerMove(npc)) return false;
        pause.resolve(true);
        return true;
      },
      revokeItem(npcKey, name) {
        if (name === "psi") return state.dropItem(npcKey, name);
        const items = state.carried[npcKey]?.items ?? [];
        const index = items.findIndex((def) => def.meta?.item === name);
        if (index === -1) return false;
        items.splice(index, 1);
        if (isGunKind(name)) w.guns?.disarm(npcKey);
        state.onCarriedChange(npcKey);
        return true;
      },
      roomFull(npc) {
        npc?.anim.shakeHead();
        return Error("room full");
      },
      roomsInView(grKey) {
        // a new map has a new graph
        if (state.inView.graph !== w.gmRoomGraph) state.inView = { graph: w.gmRoomGraph, byRoom: new Map() };
        let rooms = state.inView.byRoom.get(grKey);
        if (rooms === undefined) state.inView.byRoom.set(grKey, (rooms = roomsInViewFrom(w, grKey)));
        return rooms;
      },
      seedItems() {
        // else `w.decor.items` may be stale or empty
        if (w.decor.ready !== true) return;
        const store = persisted.getWorldMapStore(w.key, w.mapKey);
        const prev = store.read().seeded ?? [];
        const gone = prev.filter((key) => !(key in w.decor.items));
        const added = Object.keys(w.decor.items).filter((key) => !prev.includes(key));
        if (gone.length === 0 && added.length === 0) return;
        w.decor.remove(...gone);
        for (const key of added) w.decor.create(w.decor.items[key]);
        // saved at once, even before `w.decor.restored`, else a reload finds them seeded but gone
        store.patch({
          seeded: Object.keys(w.decor.items),
          decor: Object.values(w.decor.runtime.defByKey).filter((def) => def.meta?.noPersist !== true),
        });
      },
      setAccess(npcKey, gdKey, held) {
        (state.npcToAccess[npcKey] ??= {})[gdKey] = held;
        if (npcKey === w.player.key) w.hud?.update();
      },
      setBooted() {
        if (state.bootedAt > 0) return;
        state.bootedAt = performance.now();
        performance.mark(`${w.key}:booted`);
        w.hud?.update();
        w.view?.update(); // hides "compiling shaders"
        void probeWebRtcWhenIdle().then(() => w.menu.update?.()); // its peers would stall the boot
      },
      setHand(npcKey, decorKey) {
        const had = state.carried[npcKey];
        if (had === undefined || state.gunsOf(npcKey).some((def) => def.key === decorKey) === false) return false;
        had.hand = decorKey;
        state.onCarriedChange(npcKey);
        return true;
      },
      setNpcLit(npc, next = npc.lit === false) {
        if (npc.key === w.player.key) {
          return;
        }
        npc.npcLit.value = next === true ? 1 : 0;
        if (state.syncLitRoom(npc) === true) {
          state.syncFadeRooms();
        }
        w.events.next({ key: "npc-toggled", npcKey: npc.key });
      },
      setPsi(active, ...npcKeys) {
        for (const npcKey of npcKeys) {
          const anim = w.n?.[npcKey]?.anim;
          if (anim === undefined || active === state.isPsiRaised(npcKey)) continue;
          anim.setBreathing(active);
          anim.setUpper(active ? "psi" : null, { side: "left", past: true, onHead: true });
        }
        w.r3f?.invalidate();
        w.hud?.update();
      },
      setRoomLit(input, next) {
        const { grKey, gmId, roomId } = typeof input === "string" ? helper.getGmRoomId(input) : input;
        if (w.gms[gmId]?.rooms[roomId] === undefined) {
          warn(`${grKey}: setRoomLit: no such room`); // e.g. onchange map, or a malformed key
          return;
        }
        // syncing where nothing changed costs nothing: every morph is already headed where it goes
        if (next ?? state.handLitRooms.has(grKey) === false) state.handLitRooms.add(grKey);
        else state.handLitRooms.delete(grKey);
        state.syncFadeRooms();
      },
      async spawnMany(opts) {
        const baseKey = opts.baseKey ?? "npc";
        const numPermitted = MAX_NPCS - (w.npc.npcToRoom.size + state.externalNpcs.size);
        const failed: { npcKey: string; error: string }[] = [];
        // 1st spawn only, no respawning
        const npcs: Npc[] = [];
        /** By grKey: places left on a `maxWalkers` floor, as this batch fills it */
        const floorLeft = new Map<Geomorph.GmRoomKey, number>();

        for (const [i, at] of opts.ats.slice(0, numPermitted).entries()) {
          const npcKey = opts.keys?.[i] ?? `${baseKey}-${i}`;
          const check = opts.verify === true ? w.npc.spawnCheck(at, npcKey) : null;
          if (check?.error) {
            failed.push({ npcKey, error: check.error });
            continue;
          }

          const groundPoint = helper.parseGroundPoint(at);
          /** Ground point should either be doable or navigable */
          const doResult = check?.doResult ?? w.npc.findFreeDoMeta(groundPoint.meta ?? emptyMeta, npcKey, groundPoint);
          const grKey = check !== null && doResult.type === "none" ? check.gmRoomId?.grKey : undefined;
          const room = grKey === undefined ? undefined : w.gmRoomGraph.getNode(grKey);
          if (grKey !== undefined && room?.type === "room" && room.maxWalkers !== null) {
            const left = floorLeft.get(grKey) ?? room.maxWalkers - state.walkersIn(grKey).size;
            if (left <= 0) {
              failed.push({ npcKey, error: "room full" });
              continue;
            }
            floorLeft.set(grKey, left - 1);
          }
          const look = opts.looks?.[i];
          npcs.push(
            w.npc.rawSpawn({
              npcKey,
              groundPoint: doResult.meta.groundPoint ?? groundPoint,
              doResult,
              as: opts.skins?.[i] ?? w.npc.defaultSkinKey,
              angle: typeof look === "number" ? look : undefined,
              facing: helper.isPointAnyFormat(look) ? look : undefined,
              closePolyResult: check?.closePolyResult,
            }),
          );
        }
        const npcKeys = npcs.map((npc) => npc.key);

        w.shadows?.onTick(); // ensure shadow visible even when paused
        w.rings?.onTick();
        w.view.forceUpdate();

        await Promise.all(
          npcs.map(
            (npc) =>
              npc.spawns++ === 0 &&
              new Promise((resolve, reject) => ((npc.resolve.spawn = resolve), (npc.reject.spawn = reject))),
          ),
        );

        w.events.next({ key: "spawned-many", npcKeys });
        return failed;
      },
      showRays(key, rays) {
        const prev = state.shownRays.get(key);
        prev?.cancel();
        /** Whose rays, by their key's first part, e.g. `rob/far` */
        const npc = w.n?.[key.split("/")[0]];
        const ring = npc === undefined ? 0 : (w.rings?.radiusOf(npc.key) ?? 0);
        /** One leaving them is drawn from their select ring, so their body hides none of it */
        const fromOf = (src: Geom.VectJson) =>
          npc !== undefined && Math.hypot(src.x - npc.point.x, src.y - npc.point.y) < ring ? ring : 0;
        const entries: [string, null | Polyline][] = rays.map((ray, i) => [
          `rays/${key}/${i}`,
          ray && rayPolyline({ ...ray, from: fromOf(ray.src) }),
        ]);
        for (let i = rays.length; i < (prev?.count ?? 0); i++) entries.push([`rays/${key}/${i}`, null]);
        const cancel = state.after(raysDebug.secs, () => state.clearRays(key));
        state.shownRays.set(key, { count: rays.length, cancel });
        state.queueRays(entries);
      },
      standUpStrandedDoers() {
        // navmesh and decor rebuild on separate queries, so whichever lands last does this
        if (w.client === true || w.npc === undefined || w.decor?.ready !== true || w.nav.navMesh === undefined) {
          return;
        }
        for (const npc of Object.values(w.n)) {
          const decorKey = w.npc.npcToDoable[npc.key];
          if (typeof decorKey !== "string" || w.decor.byKey[decorKey] !== undefined) {
            continue; // idle, or what they are doing is still there
          }
          // an edit took their decor: a doable it nudged takes them back
          const nearby = w.decor.queryRect(Rect.fromPoints(npc.point).outset(reseatMetres));
          const doables = nearby.filter(
            (d): d is Geomorph.DecorPoint => d.type === "point" && typeof d.meta.do === "string",
          );
          const nudged = w.npc.findFreeDoPoint(doables, npc.key, npc.point);
          if (nudged !== null) {
            void w.npc.spawn({ npcKey: npc.key, at: nudged }).catch(warn);
            continue;
          }
          const near = w.npc.getClosestPoly(npc.point, 4);
          if (near.success === false) state.strandNpc(npc);
          // faded, as any teleport; nothing waits on it, and a doer has no agent to go stale
          else void npc.fadeSpawn({ at: helper.parseGroundPoint(near.position) }).catch(warn);
        }
      },
      shove(opts) {
        return npcShove.shove(w, opts);
      },
      shuffleClear(npcKey, otherKey) {
        const [npc, other] = [w.n[npcKey], w.n[otherKey]];
        if (npc === undefined || other === undefined) return;
        // never over a move of theirs, e.g. between its fade off a doable and its walk
        if (npc.isMoving() === true || state.hasPendingMove(npc) === true) return;
        const [dx, dz] = [npc.position.x - other.position.x, npc.position.z - other.position.z];
        // on the spot: any way off
        const angle = Math.hypot(dx, dz) > 0.01 ? Math.atan2(dz, dx) : Math.random() * 2 * Math.PI;
        const { overlapClear: reach, overlapSkip } = w.npc.config.dist;
        const to = { x: other.position.x + reach * Math.cos(angle), y: other.position.z + reach * Math.sin(angle) };
        // only as far as the navmesh goes, e.g. a corner: a shift that short is left be, as a shuffle would jerk
        const on = state.navNear(to);
        if (on !== null && Math.hypot(on.x - npc.position.x, on.y - npc.position.z) < overlapSkip) return;
        // any move overrides it, e.g. sidestep's
        void state.move({ npcKey, to, near: true, shuffle: true }).catch(() => {});
      },
      async shuffleTo(npc, groundPoint, result) {
        try {
          npc.anim.aimAt({ groundPoint, result });
          npc.anim.startShuffle(groundPoint);
          w.npc.postCrowdTickEvents.push({ key: "started-moving", npcKey: npc.key });
          await new Promise<string>((resolve, reject) => {
            npc.resolve.move = resolve;
            npc.reject.move = reject;
          });
        } catch (e) {
          state.moveFailed(npc, e);
        }
      },
      async stepOff(npc, toward) {
        const grKey = w.npc.npcToRoom.get(npc.key)?.grKey;
        if (grKey !== undefined && state.admitWalker(grKey, npc.key) === false) {
          // no room on its floor for them: out through a door they may pass, if near it, else they stay put
          const at = state.closestExitFrom(grKey, npc, npc.point);
          if (at === null) throw state.roomFull(npc);
          // a target just outside is faded onto at once rather than walked back to
          const ahead = { x: 2 * toward.x - npc.point.x, y: 2 * toward.y - npc.point.y };
          if (
            w.findRoomContaining(toward)?.grKey !== grKey &&
            Math.hypot(toward.x - at.x, toward.y - at.y) < 2 * doorConfig.doorwayOut
          ) {
            // one in its doorway, just past it: a door's area is refused to walkers whilst the room is full
            await npc.fadeSpawn({ at: w.npc.inDoorArea(toward) ? at : toward, facing: ahead });
            return true;
          }
          return void (await npc.fadeSpawn({ at, facing: toward }));
        }
        if (npc.agentId !== null) return void w.npc.setNpcDo(npc.key, null); // on the navmesh already: they walk off
        const beside =
          (await state.besideDoable(npc.point, toward, grKey, w.npc.npcToDoable[npc.key], bodyOf(npc), npc.key)) ??
          (grKey === undefined ? null : state.closestExitFrom(grKey, npc)); // nowhere in the room: out of its door
        if (beside === null) throw Error("not navigable");
        const front = state.frontOf(w.npc.npcToDoable[npc.key]);
        /** Straight out of a front-only doable's front */
        const facing = front === null ? toward : { x: beside.x + front.x, y: beside.y + front.y };
        await npc.fadeSpawn({ at: beside, facing });
      },
      strandNpc(npc) {
        // nowhere to stand, and no "map-settled" follows an edit to put the player back
        if (npc.key !== w.player.key) return void state.removeNpcs(npc.key);
        void w.player.restoreFromSpawnPoint().then((ok) => ok || w.player.spawnSomewhere());
      },
      swapsFor(npcKey, kind) {
        const gun = isGunKind(kind) && state.hasRoomFor(npcKey, kind) === false ? state.gunOf(npcKey) : undefined;
        // never for a second of a kind
        return state.gunsOf(npcKey).some((def) => def !== gun && def.meta?.item === kind) ? undefined : gun;
      },
      syncDoorsState() {
        for (const gdKey of Object.keys(state.doorOpen) as Geomorph.GmDoorKey[]) {
          if (w.d[gdKey] === undefined) delete state.doorOpen[gdKey];
        }
        for (const gdKey of Object.keys(state.doorToNpcs) as Geomorph.GmDoorKey[]) {
          if (w.d[gdKey] === undefined) delete state.doorToNpcs[gdKey];
        }
        for (const [npcKey, access] of Object.entries(state.npcToAccess)) {
          for (const gdKey of Object.keys(access) as Geomorph.GmDoorKey[]) {
            if (w.d[gdKey] === undefined) delete state.npcToAccess[npcKey][gdKey];
          }
        }
        for (const doors of Object.values(state.npcToDoors)) {
          if (doors.inside !== null && w.d[doors.inside] === undefined) doors.inside = null;
          for (const gdKey of doors.nearby) {
            if (w.d[gdKey] === undefined) doors.nearby.delete(gdKey);
          }
        }
      },
      syncDoorwayDuck() {
        const { reach, clear, leave } = doorwayDuck;
        for (const npcKey of state.doorwayWatched) {
          const nearby = state.npcToDoors[npcKey]?.nearby ?? noDoors;
          const ducked = state.doorwayDucked.get(npcKey);
          const npc = w.n[npcKey];
          if (npc === undefined || (nearby.size === 0 && ducked === undefined)) {
            state.doorwayWatched.delete(npcKey); // gone, or near no door
            continue;
          }
          const head = headPointOf(npc);
          if (ducked !== undefined) {
            const door = w.door.byKey[ducked.gdKey];
            // past its line by `clear`, else turned away short of it
            const done =
              door === undefined ||
              sideOfDoor(head, door) * ducked.side < -clear ||
              geomService.getDistanceToSeg(head.x, head.y, door.src, door.dst) > leave;
            if (done) state.duckInDoorway(npcKey, null);
            continue;
          }
          for (const gdKey of nearby) {
            const door = w.door.byKey[gdKey];
            if (door === undefined || geomService.getDistanceToSeg(head.x, head.y, door.src, door.dst) >= reach)
              continue;
            // stood under its lintel, or heading through it: not passing by
            const under =
              state.insideDoorways.get(npcKey)?.gdKey === gdKey && Math.abs(sideOfDoor(head, door)) <= clear;
            if (under || pathCrosses(npc, door.src, door.dst)) {
              state.duckInDoorway(npcKey, gdKey, Math.sign(sideOfDoor(head, door)) || 1);
              break;
            }
          }
        }
      },
      syncDoorways() {
        for (const [npcKey, { normal, offset, rooms }] of state.insideDoorways) {
          const npc = w.n[npcKey];
          if (npc === undefined) continue;
          const gmRoomId = rooms[normal.x * npc.point.x + normal.y * npc.point.y > offset ? 0 : 1];
          if (gmRoomId !== null && gmRoomId.grKey !== w.npc.npcToRoom.get(npcKey)?.grKey) {
            w.events.next({ key: "enter-room", npcKey, gmRoomId, reEntered: false });
          }
        }
      },
      syncFadeRooms() {
        w.view.fadeRoomsFx.sync(w);
        state.syncNpcRoomSlots();
        w.view.forceUpdate();
        w.events.next({ key: "update-faded-rooms" });
      },
      syncLitRoom(npc, alsoAt) {
        if (npc.key === w.player.key) {
          return true; // player must sync
        }
        const at = npc.lit === true ? w.npc.npcToRoom.get(npc.key) : undefined;
        if (at === undefined) {
          return state.litRooms.delete(npc.key);
        }
        state.litRooms.set(npc.key, alsoAt === undefined ? [at] : [at, alsoAt]);
        return true;
      },
      syncLitRooms() {
        for (const npc of Object.values(w.n)) state.syncLitRoom(npc);
        for (const grKey of state.handLitRooms) {
          const { gmId, roomId } = helper.getGmRoomId(grKey);
          if (w.gms[gmId]?.rooms[roomId] === undefined) state.handLitRooms.delete(grKey);
        }
      },
      syncNpcRoomSlots() {
        const fx = w.view.fadeRoomsFx;
        const now = fx.now?.() ?? 0; // none on a fade object from before a hot reload
        // Every npc, not just the player: an npc MOVES between rooms, so where they stand is a
        // uniform of their own rather than an attribute fixed when the map loaded
        for (const npc of Object.values(w.n)) {
          const at = w.npc.npcToRoom.get(npc.key);
          const next = at === undefined ? alwaysShownSlot : slotOf(at.gmId, at.roomId);
          // Somebody walking INTO a room that is still arriving keeps the room they came from,
          // which is all there — else they would dim on the threshold, waiting on a room they are
          // already standing in. They take the new one the moment it lands, which is why this runs
          // on the tick as well as on the events that move people between rooms
          const moved = next !== npc.roomSlot.value;
          if (moved && !(fx.isArriving(next) === true && fx.hasArrived(npc.roomSlot.value) === true))
            npc.roomSlot.value = next;
          // a lit npc keeps their colour as their room fades
          const lit = npc.npcLit.value * w.view.litNpcsEnabled.value > 0;
          const lost = w.portals?.isLost(npc.key) === true; // in a shut portal's pocket
          npc.setHidden(lost || (lit === false && now >= (fx.hiddenFrom?.(npc.roomSlot.value) ?? Infinity)));
        }
        // those in the player's room are lit more
        if (w.npc != null) w.npc.playerRoom = w.n[w.player.key]?.roomSlot.value ?? neverShownSlot;
      },
      async takeHit(npcKey, part, impact) {
        const npc = w.n[npcKey];
        if (npc === undefined || npc.anim.staggering === true) return; // killed already
        // as it is now: the shooter may reuse its vectors before the awaits below end
        impact = impact && { ...impact, at: impact.at.clone(), from: impact.from.clone() };
        impact = await shotOffSeat(w, npc, part, impact);
        if (w.n[npcKey] !== npc) return; // removed as they sprang off their seat
        const dir = impact && new THREE.Vector3().subVectors(impact.at, impact.from).normalize();
        const hit = fells(impact?.outcome) ? await withDeath(npc.anim, part, impact) : impact;
        if (hit === null) return; // removed as they staggered
        w.npc.hit(npcKey, part, hit);
        // off a seat, it already knocked them back
        if ((hit?.outcome === "hit" || hit?.outcome === "wounded") && dir && hit.push && hit.flinched !== true)
          void npcShove.staggerFromShot(w, npc, dir, hit.push, hit.by ?? npcKey);
        state.makeWayFor(npc);
      },
      takeItem(npcKey, decorKey) {
        return itemDrop.takeItem(w, npcKey, decorKey);
      },
      async testTargetUnreachable(npc, dstGrId = npc.last.dstGrId) {
        const grId = w.npc.npcToRoom.get(npc.key) ?? null;

        if (grId === null || dstGrId === null || grId.grKey === dstGrId.grKey) {
          return null; // invalid or same room
        }

        const srcNode = w.gmRoomGraph.getNode(grId.grKey);
        const dstNode = w.gmRoomGraph.getNode(dstGrId.grKey);
        if (srcNode === null || dstNode === null) {
          return null;
        }

        // the graph work itself runs in the worker — see `worker/room-graph.ts`
        const blocked = await state.requestUnreachable(npc, srcNode.index, dstNode.index);
        if (blocked === null) {
          return null;
        }

        const doorNode = w.gmRoomGraph.nodesArray[blocked.doorIndex] as Graph.GmRoomGraphNodeDoor;
        const roomNode = w.gmRoomGraph.nodesArray[blocked.roomIndex] as Graph.GmRoomGraphNodeRoom;
        const door = w.d[doorNode.gdKey];
        const indexOfRoomId = door.connector.roomIds.indexOf(roomNode.roomId);

        if (indexOfRoomId === -1) {
          return { blockingGdKey: door.gdKey, nearbyPoint: doorNode.astar.centroid.clone() };
        }

        return {
          blockingGdKey: door.gdKey,
          nearbyPoint: doorNode.astar.centroid
            .clone()
            .addScaled(door.normal, doorConfig.doorwayOut * (indexOfRoomId === 0 ? 1 : -1)), // out of the way of the door
        };
      },
      touchFace(opts) {
        return npcTouchFace.touchFace(w, opts);
      },
      toggleDoor(gdKey, opts = {}) {
        const door = w.door.byKey[gdKey];
        if (!door) {
          warn(`${gdKey}: toggleDoor: no such door`); // e.g. onchange map, or a stale pick
          return false;
        }
        // clear if closed or no npc "inside" collider
        opts.clear ??= door.open === false || !(state.doorToNpcs[gdKey]?.inside.size > 0);
        if (door.open === true && state.doorToNpcs[gdKey]?.lying.size > 0) opts.clear = false; // never shut on a fallen body

        // patched navcat to use 4 corners to ensure path intersects door
        // 🚧 maybe unnecessary now we use `door.innerSegs`
        const path = opts.npcIntention ?? [];

        const willIntersect = w.door.doesPathIntersectDoor(path, door);
        // console.log({ willIntersect, path });

        // a held door is left to presses, to an npc holding or letting it go, and to one walking into it
        if (door.held && opts.npcKey !== undefined && opts.held === undefined && !willIntersect) return false;

        opts.access ??=
          opts.npcKey === undefined ||
          opts.close === true || // anyone may shut a door
          // non-auto should not open unless npc has access & will intersect
          (door.locked === false && !(door.auto === false && door.open === false)) ||
          (state.npcCanAccess(opts.npcKey, gdKey) && (path.length === 0 || willIntersect === true));

        const toggled = w.door.toggleDoor(door, opts);
        if (toggled && opts.held !== undefined) w.door.setHeld(door, opts.held);
        else if (!toggled && door.locked && !door.open && opts.access === false && willIntersect && opts.npcKey)
          w.events.next({ key: "door-denied", gdKey, npcKey: opts.npcKey });
        return toggled;
      },
      toggleLock(gdKey, opts = {}) {
        const door = w.door.byKey[gdKey];

        if (opts.point === undefined || opts.npcKey === undefined) {
          // e.g. game master i.e. no npc
          return w.door.toggleLock(door, opts);
        }

        const { position: npcPoint } = w.npc.npc[opts.npcKey];
        if (npcPoint.distanceTo(helper.groundPointToVector3(helper.parseGroundPoint(opts.point))) > 1.5) {
          return false; // e.g. button not close enough
        }

        opts.access ??= state.npcCanAccess(opts.npcKey, gdKey);

        return w.door.toggleLock(door, opts);
      },
      duckInDoorway(npcKey, gdKey, side = 1) {
        const npc = w.n[npcKey];
        if (npc === undefined) return void state.doorwayDucked.delete(npcKey);
        const ducked = state.doorwayDucked.get(npcKey);
        if (gdKey === null) {
          if (ducked === undefined) return;
          state.doorwayDucked.delete(npcKey);
          if (ducked.crouched) npc.anim.requestCrouch(0);
          else npc.anim.setDuck(false);
          return;
        }
        // the tallest crouch, as a stoop deep enough would bend them double
        const crouched = npc.heightScale > doorwayDuck.crouchAbove && npc.anim.crouchLevel === 0;
        if (crouched) npc.anim.requestCrouch(2);
        else npc.anim.setDuck(true);
        state.doorwayDucked.set(npcKey, { gdKey, side, crouched });
      },
      trackDoorway(npcKey, gdKey) {
        const door = w.door.byKey[gdKey];
        if (door === undefined) return; // onchange map
        const { src, normal, gmId, connector } = door;
        /** Its normal points into the first: a hull door's other side is the next geomorph's */
        const rooms = connector.roomIds.map((roomId, i) =>
          roomId === null
            ? w.gmGraph.getOtherGmRoomId(door, connector.roomIds[1 - i] ?? -1)
            : helper.getGmRoomId(gmId, roomId),
        );
        state.insideDoorways.set(npcKey, { gdKey, normal, offset: normal.x * src.x + normal.y * src.y, rooms });
      },
      tryCloseDoor(gdKey) {
        const door = w.door.byKey[gdKey];
        if (!door || door.held === true) return; // onchange map, or held

        w.door.cancelClose(door);
        door.cancelClose = state.after(doorConfig.closeMs / 1000, () => {
          delete door.cancelClose;
          if (door.open === true) state.toggleDoor(gdKey, { clear: state.canAutoCloseDoor(door), close: true });
        });
      },
      tryPutNpcIntoRoom(npc) {
        const grId = w.findRoomContaining(npc.position, true);
        if (grId !== null) {
          w.npc.npcToRoom.set(npc.key, grId);
          state.externalNpcs.delete(npc.key);
          (w.npc.roomToNpcs[grId.gmId][grId.roomId] ??= new Set()).add(npc.key);
        } else {
          // Erase stale info and warn
          w.npc.npcToRoom.delete(npc.key);
          state.externalNpcs.add(npc.key);
          warn(`${npc.key}: no longer inside any room`);
        }
      },
      unchainKey(npcKey, gdKey) {
        if (state.npcToAccess[npcKey]?.[gdKey] !== true || state.hasRoomFor(npcKey, "keycard") === false) return false;
        state.setAccess(npcKey, gdKey, false);
        return state.giveItem(npcKey, "keycard", { door: gdKey, map: w.mapKey });
      },
      wait(secs) {
        return new Promise((resolve) => void state.after(secs, resolve));
      },
      async waitOutFade(npc, moveId) {
        await npc.fading;
        return w.n[npc.key] === npc && state.moveOverridden(npc, moveId) === false;
      },
      async walkTo(npc, groundPoint, result, opts, moveId) {
        await npc.ensureLegalPosition();
        try {
          const target = await npcWalk.walkTarget(w, npc, groundPoint, moveId);
          if (target === null) return;
          const { dst } = npc.last;
          // after a pause, the latest id: a shove meanwhile begins moves of its own
          for (let id = moveId, turn = opts.turnFirst; ; [id, turn] = [state.movesBegun.get(npc) ?? 0, false]) {
            if ((await npcWalk.setOff(w, npc, target.to, result, opts, id, turn)) === false) return;
            if ((await npcWalk.arrived(npc)) !== "paused" || (await npcWalk.resumed(w, npc)) === false) break;
            npc.last.dst = dst; // a shove meanwhile set its own
          }
          if (target.blocked !== null)
            throw target.blocked === "room full" ? state.roomFull(npc) : Error(target.blocked);
        } catch (e) {
          state.moveFailed(npc, e);
        }
      },
      walkersIn(grKey) {
        const room = w.gmRoomGraph.getNode(grKey);
        if (room?.type !== "room") return new Set();
        /** The living on its floor, or at a doable tagged `as-walker`, e.g. a shower. Others at a doable are held still */
        const walkers = new Set(
          w.npc.near.inRooms([room]).flatMap(({ key, anim }) => {
            if (anim.dead) return [];
            const decorKey = w.npc.npcToDoable[key];
            return decorKey == null || w.decor.byKey[decorKey]?.meta["as-walker"] === true ? [key] : [];
          }),
        );
        const admitted = state.roomWalkers.get(grKey);
        for (const key of admitted ?? []) {
          // admitted but not yet inside: kept whilst on their way in
          const npc = w.n[key];
          if (npc?.isFading() || (npc?.isMoving() && npc.last.dstGrId?.grKey === grKey)) walkers.add(key);
          else admitted?.delete(key);
        }
        return walkers;
      },
      async warpTo(npc, to) {
        const blocked = await state.testTargetUnreachable(npc, w.findRoomContaining(to));
        const near = blocked === null ? null : w.npc.getClosestPoly(blocked.nearbyPoint).position;
        await npc.fadeSpawn({ at: near === null ? to : { x: near[0], y: near[2] }, facingTarget: true });
        if (blocked !== null)
          throw state.refusesWalker(blocked.blockingGdKey, npc.key) ? state.roomFull(npc) : Error("locked");
      },
    }),
  );

  w.e = state;

  useEffect(() => {
    // 🔔 internal because it can synchronously invoke `w.events.next`
    const sub = w.events.subscribe({ next: state.onEvent }, { internal: true });
    return () => void sub.unsubscribe();
  }, []);
}

export type State = {
  /** A carried keycard's `meta.door` joins their keys, and the card is gone — only on the map it is of */
  chainKey(npcKey: string, itemKey: string): boolean;
  /** A door's key comes off their keys as a keycard they carry — `false` if they have no room */
  unchainKey(npcKey: string, gdKey: Geomorph.GmDoorKey): boolean;
  /** By npcKey, what each has — persisted per World, so it goes with them between maps. See `docs/inventory.md` */
  carried: Record<string, persisted.Carried>;
  /**
   * Starts putting an item of theirs (by its key, or the first of a kind) down, or revokes `psi`. `false` with nowhere it fits.
   * Given `at`, it is let go of at once, on the floor nearest there
   */
  dropItem(npcKey: string, name: string, at?: Geom.VectJson & { lie?: number }): boolean;
  /** `npcKey` pulls `at`, sat or lying, off onto the floor, stumbling to their feet — see `npc-attack` */
  pull(opts: JshCli.PullOpts): Promise<void>;
  /** `npcKey` walks into a portal and down the corridor beyond — see `npc-portal` */
  enterPortal(opts: JshCli.PortalOpts & { at: string }): Promise<void>;
  /** `npcKey` walks out of the pocket, by a portal — see `npc-portal` */
  exitPortal(opts: JshCli.PortalOpts): Promise<void>;
  /** `npcKey` walks after `at`, knowing where they are, re-aimed as they move, waiting `gap` off — see `npc-follow` */
  follow(opts: JshCli.FollowOpts): Promise<void>;
  /** The doors they hold keys to, if any */
  getHeldDoors(npcKey: string): undefined | Geomorph.GmDoorKey[];
  /** Those putting something down or picking something up right now */
  handling: Set<string>;
  /** Where they could put that item down: on a `meta.surface` obstacle in reach, in their room, all of it fitting and squared up to the edge */
  getDropSpot(npcKey: string, def: Geomorph.DecorDef): null | itemDrop.DropSpot;
  /** A carried def as it would stand at the spot, under a key no decor has */
  getItemDefAt(def: Geomorph.DecorDef, at: itemDrop.DropSpot): Geomorph.DecorDef;
  /** Runs it unless they are `handling` something already */
  handle(npcKey: string, run: () => Promise<void>): void;
  /** They turn to the point and reach out as `clip` has it, with their free hand unless told which — then `act`, as it gets there */
  reachFor(
    npc: Npc,
    clip: "drop" | "pick_up",
    at: Geom.VectJson & { y3d?: number },
    act: () => void,
    side?: "left" | "right",
  ): Promise<void>;
  /** Those who last reached with their right, so with neither hand busy they take turns */
  reachedRight: Set<string>;
  /** Grants `psi`, or makes them an item out of nothing — `false` if they have no room */
  giveItem(npcKey: string, name: "psi" | ItemKind, extraMeta?: Meta): boolean;
  /** Revokes `psi`, or takes an item of theirs away outright, never put down — `false` if they have none */
  revokeItem(npcKey: string, name: "psi" | ItemKind): boolean;
  hasItem(npcKey: string, name: "psi" | ItemKind): boolean;
  /** The gun in their hand, else their first, if any: its item's def */
  gunOf(npcKey: string): undefined | Geomorph.DecorDef;
  /** Every gun they carry, weakest first (`gunKinds`) */
  gunsOf(npcKey: string): Geomorph.DecorDef[];
  /** Puts the gun `decorKey` of theirs in hand, as is: see `w.guns.choose` — `false` if they have none */
  setHand(npcKey: string, decorKey: string): boolean;
  /** A new move's id, counting `npc`'s moves begun, for `moveOverridden` */
  getMoveId(npc: Npc): number;
  /** They shake their head, as a full room is not to be entered. Then the error to throw */
  roomFull(npc: undefined | Npc): Error;
  /** The rooms in view from `grKey`, through doors seen through and windows they vouch for — see `fade-rooms.ts` */
  roomsInView(grKey: Geomorph.GmRoomKey): Geomorph.GmRoomId[];
  /** `roomsInView`'s answers by room, until a door changes what is seen through, or the map does */
  inView: { graph: null | Graph.GmRoomGraph; byRoom: Map<string, Geomorph.GmRoomId[]> };
  /** Raises psi for each, or lowers it: a hand at their temple, their breath shown — see `docs/psi.md` */
  setPsi(active: boolean, ...npcKeys: string[]): void;
  /** Whether their hand is at their temple. The player's, by default */
  isPsiRaised(npcKey?: string): boolean;
  /** Their skin's `maxWeapons` guns, and `inventoryConfig.maxCarried` of the rest */
  hasRoomFor(npcKey: string, kind: ItemKind): boolean;
  onCarriedChange(npcKey: string): void;
  persistCarried(): void;
  /** The keys a save says they held, bar doors since gone */
  restoreAccess(saved: Pick<persisted.PersistedNpc, "key" | "access">): void;
  /** Gives or takes a door's key — the one way to write `npcToAccess`, so the bar hears */
  setAccess(npcKey: string, gdKey: Geomorph.GmDoorKey, held: boolean): void;
  /** A phaser's hit. Killed stood with no room to fall, they stagger to where there is, then fall — see `withDeath` */
  takeHit(...args: Parameters<import("./NPCs").State["hit"]>): Promise<void>;
  /** Starts taking a runtime decor with `meta.item` off the map — `false` if it is no item, in another room, or they have no room */
  takeItem(npcKey: string, decorKey: string): boolean;
  /** At their limit of guns, the gun in hand they would put down to take one of `kind` */
  swapsFor(npcKey: string, kind: string): undefined | Geomorph.DecorDef;
  /** Lays a palm on the face of `at`, stood, sat or lying, harmlessly — see `npc-touch-face` */
  touchFace(opts: JshCli.TouchOpts): Promise<void>;
  /** Set by `onChangeMap`, consumed by `onBootstrapMap`: this map is not the page's first */
  changingMap: boolean;
  /** When the first map was on screen, its shaders warmed, else `0`. Never reset */
  /** Does `action` as `npcKey`, else as no one, unless `actHook` refuses it — see `npc-act` */
  act(npcKey: null | string, action: JshCli.NpcAction): unknown;
  /** The same, whatever `actHook` says, e.g. as a lockstep replay asks */
  applyAct(npcKey: null | string, action: JshCli.NpcAction): unknown;
  /** Lockstep's: sees each action, which applies unless it returns `false`. Kept over hmr */
  actHook: null | ((npcKey: null | string, action: JshCli.NpcAction) => boolean);
  /** What ends each npc's automatic fire, by npcKey */
  autofires: Map<string, () => void>;
  bootedAt: number;
  /** The map whose arrival has played out, its npcs restored, the veil about to lift. `null` whilst one arrives */
  bootstrappedMapKey: null | string;
  /** Also probes WebRTC, once idle */
  setBooted(): void;
  /** Doable to the npc using it or null */
  doorOpen: { [gmDoorKey: Geomorph.GmDoorKey]: boolean | undefined };
  /** Who is near each door, in its doorway, or lies across it fallen — see `markDoorways` */
  doorToNpcs: {
    [gmDoorKey: Geomorph.GmDoorKey]: { nearby: Set<string>; inside: Set<string>; lying: Set<string> };
  };
  externalNpcs: Set<string>;
  npcToAccess: { [npcKey: string]: { [gdKey: string]: boolean } };
  /** Npcs whose skin's `allAccess` meta opens any door bar a sealed one, e.g. scp-096 */
  npcAllAccess: Set<string>;
  /** The doors each npc is near, in the doorway of, or lies across fallen — see `markDoorways` */
  npcToDoors: {
    [npcKey: string]: {
      inside: null | Geomorph.GmDoorKey;
      nearby: Set<Geomorph.GmDoorKey>;
      lying: Set<Geomorph.GmDoorKey>;
    };
  };
  /** Takes them off every door's lists, as their exit colliders would, and lets those doors close */
  forgetNpcAtDoors(npcKey: string): void;
  /** How skin `skinKey` looks, for an npc to `morph` into. No npc need wear it — see `npc-morph` */
  formOf(skinKey: string, opts?: npcMorph.FormOpts): npcMorph.Form;
  /**
   * Rooms lit BY HAND, shown whatever the player can see — see `setRoomLit`. Distinct from
   * `litRooms`, which is what lit NPCS light, and not gated on `litNpcsEnabled`. Emptied on a map
   * change, a `grKey` meaning nothing to the map coming in
   */
  handLitRooms: Set<Geomorph.GmRoomKey>;
  keyedListener: Map<string, (event: JshCli.Event, world: JshCli.WorldState) => void>;
  /** Run after every npc tick, so whilst the World is unpaused — see `addKeyedTick` */
  keyedTick: Map<string, (world: JshCli.WorldState) => void>;
  /** Turn each wasd step jsh `move` takes, in turn, `null` leaving it be: the last turn is taken, e.g. jsh `dodgem`'s */
  keyedStep: Map<string, (world: JshCli.WorldState, npc: Npc, to: Geom.VectJson) => null | Geom.VectJson>;
  /**
   * How many moves each npc has begun. A move that awaits stops if another has begun meanwhile.
   * Not `last.dst`, which `moveOntoDoable` points back at the doable whilst it walks them beside it
   */
  movesBegun: WeakMap<Npc, number>;
  /** Those moving, by npcKey, as `started-moving` and `stopped-moving` go out: so none need look through every npc */
  moving: Set<string>;
  /** Those with a look, by npcKey, kept by `npc-look`: so its tick visits them alone */
  lookers: Set<string>;
  /**
   * Each npc's count of unsettled `move`s. A move onto a doable counts its walk up to it too.
   * A move outlasts `isMoving()`, e.g. through a fade or a look.
   */
  pendingMoves: WeakMap<Npc, number>;
  /** By npcKey, a walk paused by `pauseMove`: `true` walks it on (`resumeMove`), `false` ends it */
  pausedMoves: Map<string, PromiseWithResolvers<boolean>>;
  /** Game-time timers, run after each npc tick — see `after` */
  timers: Set<{ at: number; fn: () => void }>;
  /** By key, how many rays the rays overlay draws, and how to cancel their clearing — see `showRays` */
  shownRays: Map<string, { count: number; cancel: () => void }>;
  /** The rays overlay's polylines to set or remove, as one redraw — see `queueRays` */
  pendingRays: Map<string, null | Polyline>;
  /**
   * Which rooms each LIT npc lights, by npc key — what `service/fade-rooms` shows on their account.
   * One room, or TWO whilst they stand in a doorway. By npc rather than by room, so one moving or
   * going out is an entry rewritten or dropped
   */
  litRooms: Map<string, Geomorph.GmRoomId[]>;
  /**
   * Lights a room by hand, or puts it out; toggles when `next` is omitted. Takes a `grKey` or a
   * `GmRoomId`, and warns rather than throwing where there is no such room
   */
  setRoomLit(input: Geomorph.GmRoomKey | Geomorph.GmRoomId, next?: boolean): void;
  /** Puts out every room lit by hand, leaving what the player can see and the lit npcs */
  clearHandLitRooms(): void;
  /** Stops drawing `key`'s rays, else every key's — see `showRays` */
  clearRays(key?: string): void;
  dispatchToKeyedListeners(e: JshCli.Event): void;
  /** Lights `npc` or puts them out. Toggles when `next` is omitted */
  setNpcLit(npc: Npc, next?: boolean): void;
  /**
   * Puts `npc` into `litRooms`, or takes them out of it — see `setNpcLit`.
   *
   * Returns `true` iff the rooms shown may have changed: the player, or a lit npc set or deleted.
   * @param alsoAt the far side of the doorway they stand in, if they stand in one
   */
  syncLitRoom(npc: Npc, alsoAt?: Geomorph.GmRoomId): boolean;
  /** Re-derives `litRooms` off every npc, and drops `handLitRooms` the map no longer has */
  syncLitRooms(): void;
  pendingUnreachable: {
    [uid: string]: { resolve(result: WW.UnreachableResult): void; reject(err: Error): void };
  };

  /**
   * Example usage:
   * ```tsx
   * const handled = api.handleStatus({
   *   cleanup: w.e.addFrameCallback(() => { ... }),
   * });
   * ```
   */
  addFrameCallback(cb: () => void): () => void;
  /** Runs `fn` after `secs` of game time, so a pause holds it. Returns a cancel */
  after(secs: number, fn: () => void): () => void;
  /**
   * Can use `key` to avoid duplication
   */
  addKeyedListener(key: string, listener: (event: JshCli.Event, w: JshCli.WorldState) => void): void;
  /** Runs `tick` after every npc tick, e.g. from jsh. Can use `key` to avoid duplication */
  addKeyedTick(key: string, tick: (w: JshCli.WorldState) => void): void;
  canAutoCloseDoor(door: Geomorph.DoorState): boolean;
  /**
   * Whether near enough to fade onto or off a doable, from its front if it needs, with no wall or shut door between.
   * Else they walk the rest. A promise only when it casts a ray
   */
  canFade(
    npc: Npc,
    dst: Geom.VectJson,
    groundPoint: Geom.VectJson,
    doResult: JshCli.FindDoMetaResult,
    far?: boolean,
  ): boolean | Promise<boolean>;
  /** A move short of `dist.shuffleTarget`, from rest and stood, else any with `shuffle`: it shuffles rather than walks */
  canShuffle(npc: Npc, groundPoint: Geom.VectJson, opts: JshCli.MoveOpts): boolean;
  /** `findPath`, spread over as many turns of the event loop as it takes — see `AStar.searchAsync` */
  findPathAsync(
    srcGrKey: Geomorph.GmRoomKey,
    dstGrKey: Geomorph.GmRoomKey,
    opts?: {
      setNodeWeights?(nodes: Graph.GmRoomGraphNode[]): void;
    },
  ): Promise<AStarSearchResult<Graph.GmRoomGraphNode>>;
  /**
   * Asks the worker whether this npc can get from one room node to another, and which shut door
   * would stop them if not — see `worker/room-graph.ts`. Resolves `null` for "they can get there".
   * REJECTS when the question is abandoned — `npc.rejectAll`, a map change, or a worker reload —
   * so the caller abandons the move rather than setting off on an answer nobody waited for
   */
  requestUnreachable(npc: Npc, srcIndex: number, dstIndex: number): Promise<WW.UnreachableResult["blocked"]>;
  /** Fails everything waiting on `requestUnreachable`, e.g. because the map is going */
  rejectPendingUnreachable(err: Error): void;
  getPoint(npcKey: string): Meta<JshCli.GroundPoint>;
  /** Takes them off their doable toward where they face, with no walk after: the hud-toast's "x" */
  getUp(npcKey: string): Promise<void>;
  /** Whoever living is where `npc` falls or lies moves off, the player too. `null` if none — see `anim.inTheWay` */
  makeWayFor(npc: Npc): null | Promise<void>;
  /** Draws `npcKey` `u` of the way to `form`, after their mixer, else `null` their own look back — see `npc-morph` */
  morph(npcKey: string, form: null | npcMorph.Form, u?: number): void;
  move(opts: JshCli.MoveOpts): Promise<void>;
  /** Stops a walk as if arrived, its `move` still pending. `false` if not walking */
  pauseMove(npcKey: string): boolean;
  /** Their walk goes via `via` towards `next`, keeping clear of `off`, then on, as one move. `false` if not walking */
  redirect(npcKey: string, via: Geom.VectJson, next: Geom.VectJson, off: NonNullable<Npc["via"]>["off"]): boolean;
  /** Walks a paused move on to its target. `false` whilst they move, look or have another move pending */
  resumeMove(npcKey: string): boolean;
  /**
   * A navigable point of room `grKey` beside the doable at `at`, the nearest by `besideTurnCost` metres per radian off the way to `toward`.
   * One with no wall or other obstacle between first, then one in sight. Straight out of its front, if `decorKey`'s doable is `meta.front-only`.
   * Given `body`, within `doableLook` of any part of it. Clear of others in the room, bar `exclude`, where it can be
   */
  besideDoable(
    at: Geom.VectJson,
    toward: Geom.VectJson,
    grKey?: Geomorph.GmRoomKey,
    decorKey?: null | string,
    body?: null | CorpseBody,
    exclude?: string | string[],
  ): Promise<null | Geom.VectJson>;
  /**
   * Whether a fade to `dst` keeps to the front of a `meta.front-only` doable it leaves or takes.
   * Else they step off or walk round first. Doable to doable is free
   */
  frontAllows(npc: Npc, dst: Geom.VectJson, doResult: JshCli.FindDoMetaResult): boolean;
  /** The way a `meta.front-only` doable faces: it is taken and left only from in front */
  frontOf(decorKey: undefined | null | string): null | Geom.VectJson;
  /** A move's error: ends it, as idle and `stopped-moving`, and rethrows. A new move owns them, so is swallowed */
  moveFailed(npc: Npc, e: unknown): void;
  /** Onto the doable `dst`: faded on, unless `fades` walking up beside it first. Stops if another move takes over */
  moveOntoDoable(
    npc: Npc,
    dst: Meta<Geom.VectJson>,
    doResult: ReturnType<WorldState["npc"]["findFreeDoMeta"]>,
    fades: boolean,
    opts: JshCli.MoveOpts,
  ): Promise<void>;
  /** As `move`, but throws `move again` if another move takes them over, which `move` ends quietly */
  moveOrThrow(opts: JshCli.MoveOpts): Promise<void>;
  /** Whether a move begun since the one `moveId` names has taken them over */
  moveOverridden(npc: Npc, moveId: number): boolean;
  /** Where `to` is on the ground and the navmesh, and the doable it picks, if any */
  moveTarget(
    npcKey: string,
    to: JshCli.MoveOpts["to"],
    near?: boolean,
  ): {
    groundPoint: Geom.VectJson;
    result: ReturnType<WorldState["npc"]["getClosestPoly"]>;
    doResult: ReturnType<WorldState["npc"]["findFreeDoMeta"]>;
  };
  /** The navigable point nearest `p`, within `within` metres, if any */
  navNear(p: Geom.VectJson, within?: 0.1 | 4): null | Geom.VectJson;
  /** The key of the obstacle a doable stands on or in, e.g. its chair, as `obstacleKey`: a fade onto or off it may pass through it */
  obstacleKeyOf(decorKey: undefined | null | string): null | string;
  /** `npcKey` walks up to `at` and shoves them: they stumble away, or `down` are knocked over — see `npc-shove` */
  shove(opts: JshCli.ShoveOpts): Promise<void>;
  /** Shuffles `npcKey` off `otherKey` to `dist.overlapClear` from them. A failure leaves them be */
  shuffleClear(npcKey: string, otherKey: string): void;
  /** Steps them on the spot to `groundPoint`, a short way, keeping their facing — see `canShuffle` */
  shuffleTo(
    npc: Npc,
    groundPoint: Geom.VectJson,
    result: ReturnType<WorldState["npc"]["getClosestPoly"]>,
  ): Promise<void>;
  /**
   * Takes `npc` off their doable: out of a full room's door, else let go on the navmesh, else faded beside it on the way
   * to `toward` (straight out of its front, if `meta.front-only`). True if faded there, or just past its doorway: no walk follows
   */
  stepOff(npc: Npc, toward: Geom.VectJson): Promise<void | true>;
  /** Walks them to `groundPoint`, else as near a locked door in the way as they can. Interruptible by the next move */
  walkTo(
    npc: Npc,
    groundPoint: Geom.VectJson,
    result: ReturnType<WorldState["npc"]["getClosestPoly"]>,
    opts: JshCli.MoveOpts & { turnFirst?: boolean },
    /** From `getMoveId` in `move`: a newer move ends this one */
    moveId: number,
  ): Promise<void>;
  /** Fades them straight to `to`, as `move=warp` moves, else to a door in the way they can't pass. Over `npc.warpSecs` if set */
  warpTo(npc: Npc, to: MaybeMeta<Geom.VectJson>): Promise<void>;
  /**
   * @param planning asks whether they COULD pass it, rather than whether they could pass it from
   * where they stand — a locked door standing open counts, since walking up to it is what grants
   * them the crossing. For reachability and the like; leave it off to ask about this moment
   */
  npcCanAccess(npcKey: string, gdKey: Geomorph.GmDoorKey, planning?: boolean): boolean;
  /** By grKey: those admitted onto a room's floor (`maxWalkers`) not yet inside. See `admitWalker` */
  roomWalkers: Map<Geomorph.GmRoomKey, Set<string>>;
  /**
   * Whether they may walk on the room's floor: always without `maxWalkers`, else if among its walkers or it has room.
   * Admits them unless not `admit`
   */
  admitWalker(grKey: Geomorph.GmRoomKey, npcKey: string, admit?: boolean): boolean;
  /** Those counted against a room's `maxWalkers`: on its floor, or admitted and on their way in */
  walkersIn(grKey: Geomorph.GmRoomKey): Set<string>;
  /** Outside the room's nearest door they may pass, on the navmesh. With `near`, only within `doableLook` of it */
  closestExitFrom(grKey: Geomorph.GmRoomKey, npc: Npc, near?: Geom.VectJson): null | Geom.VectJson;
  /** A `move` of theirs begins (`1`) or settles (`-1`) — see `pendingMoves` */
  countPendingMoves(npc: Npc, by: 1 | -1): void;
  /** Whether a `move` of theirs is yet to settle — see `pendingMoves` */
  hasPendingMove(npc: Npc): boolean;
  /** Whether another `move` of theirs is pending besides the one under way, e.g. a shove setting off */
  hasNewerMove(npc: Npc): boolean;
  /** Ends their paused move, if any, settling it as interrupted */
  abortPausedMove(npcKey: string): void;
  /** A side of the door is a full room they are not in: its door area is refused them */
  refusesWalker(gdKey: Geomorph.GmDoorKey, npcKey: string): boolean;
  /** Restore this map's npcs, place the player, then maybe run the intro */
  onBootstrapMap(): Promise<void>;
  /** Persist and remove every npc, whilst the outgoing map still exists */
  onChangeMap(): void;
  /**
   * The same map, rebuilt under the npcs standing on it. Run from the world query, so it lands
   * ahead of anything keyed on `w.gmsHash`. The crowd waits on the navmesh — see `"nav-updated"`
   */
  onEditMap(): void;
  /** Drop door-keyed state whose `gdKey` no door answers to */
  syncDoorsState(): void;
  /**
   * Re-adds every agent against the current navmesh, keeping npcs where they stand. A stale
   * corridor's refs still look valid whilst naming other polys, so only re-adding cures it
   */
  reseatAllNpcs(): void;
  /** Stands up anyone whose doable decor an edit removed, onto the nearest navmesh */
  /** The rays overlay: draws `key`'s casts in place of its last, for `raysDebug.secs` of game time */
  showRays(key: string, rays: (null | ShownRay)[]): void;
  standUpStrandedDoers(): void;
  /** Respawn the player, or drop anyone else, when an edit leaves them nowhere to stand */
  strandNpc(npc: Npc): void;
  /** Persist the runtime decor defs for `w.mapKey`, so `restoreDecor` can bring them back */
  persistDecor(): void;
  /** Persist every npc for `w.mapKey`, so `restoreNpcs` can bring them back */
  persistNpcs(): void;
  /** Their gun as saved, if they carry one */
  gunDrawnOf(npcKey: string): undefined | NonNullable<persisted.PersistedNpc["drawn"]>;
  /** Recreate the runtime decor persisted for `w.mapKey` */
  restoreDecor(saved?: null | Geomorph.DecorDef[]): void;
  /** Make runtime decor of this map's layout items not yet made, remove those it lost, and save */
  seedItems(): void;
  /** Adopt another world's npcs, lit rooms and locked doors for `w.mapKey`, and apply them */
  restoreFromWorld(fromWorldKey: string): Promise<void>;
  /** Puts this map in its state saved as `name`: `false` if none */
  restoreMapState(name: string): Promise<boolean>;
  /** Keeps this map's state as `name`, e.g. "pre-lockstep", for the menu's state picker */
  saveMapState(name: string): void;
  /** The names this map's states are kept under */
  mapSaves(): string[];
  /** Forgets this map's state saved as `name` */
  removeMapState(name: string): void;
  /** Forgets what another world left on this map */
  removeWorldMapState(worldKey: string): void;
  /** Whether this map's state is still the stage a lockstep replay left, the same npcs present */
  isStaged(): boolean;
  /** Puts this map in state `saved`, ours from then on. `staged` marks it a lockstep replay's. Its `carried` replaces its npcs' */
  applyMapState(saved: persisted.MapStage, staged?: boolean): Promise<void>;
  /** This map's state as saved now, with what its npcs carry */
  mapState(): persisted.MapStage;
  /** Forget this map's saved state, leaving only the player, spawned near the camera */
  resetWorldState(): Promise<void>;
  /** Respawn the npcs persisted for `w.mapKey`, excluding the player */
  restoreNpcs(saved?: null | persisted.PersistedNpcs): Promise<void>;
  onChangeTheme(): void;
  onEvent(e: JshCli.Event): void;
  onEnterCollider(e: JshCli.EnterColliderEvent, npc: Npc): void;
  /** Opens a menu on the npc, decor or door picked, its Cancel under the press — see `PickMenu` */
  openPickMenu(e: Extract<JshCli.Event, { key: "picked" }>): void;
  /** A press on a door, its switch or its spot: toggles it. A long press undoes a lock or a hold, else locks or holds it */
  onPickDoor(e: Extract<JshCli.Event, { key: "picked" }>, gdKey: Geomorph.GmDoorKey): void;
  onExitCollider(e: JshCli.ExitColliderEvent, npc: Npc): void;
  onNpcEvent(e: Extract<JshCli.Event, { npcKey: string }>): void;
  recomputeNpcRoomRelationships(): void;
  /** Sets or removes the rays overlay's polylines on the next microtask, as one redraw */
  queueRays(entries: [string, null | Polyline][]): void;
  /** `offMap`: `dst` may lie off the map, which the hull's walls close: else it must be in a room or doorway */
  raycast(
    src: MaybeMeta<JshCli.PointAnyFormat>,
    dst: MaybeMeta<JshCli.PointAnyFormat>,
    opts?: RaycastOpts,
  ): Promise<JshCli.RaycastResult>;
  /** Several `raycast`s as one worker request: `null` for each that cannot be cast. A seg's `offMap` and `grKey` (`src`'s room) override */
  raycasts(
    segs: (null | {
      src: Geom.VectJson;
      dst: Geom.VectJson;
      y?: number;
      offMap?: boolean;
      grKey?: Geomorph.GmRoomKey;
    })[],
    opts?: RaycastOpts,
  ): Promise<(null | JshCli.RaycastResult)[]>;
  removeNpcs(...npcKeys: string[]): void;
  /** The npcs skipped, by `opts.verify`, with why */
  spawnMany(opts: JshCli.SpawnManyOpts): Promise<{ npcKey: string; error: string }[]>;
  /**
   * - When an npc is moving its destination should be inside a room.
   * - When the npc is in a room adjacent to the destination room,
   *   and the room is inaccessible (e.g. locked doors) we want to avoid
   *   the crowd system redirecting the npc to the "other side of the wall".
   */
  /**
   * Defaults to the npc's current destination. Rejects if the question is abandoned — see
   * `requestUnreachable`, whose rejection it passes on unchanged
   */
  testTargetUnreachable(npc: Npc, dstGrId?: null | Geomorph.GmRoomId): Promise<null | JshCli.NpcUnreachableResult>;
  toggleDoor(
    gdKey: Geomorph.GmDoorKey,
    opts?: {
      npcKey?: string;
      /**
       * Given `npcIntention` then locked/manual accessible doors will only
       * be opened if npc's intended path intersects the door.
       *
       * Intuitively the NPC flashed their authentication to enter.
       */
      npcIntention?: JshCli.GroundPoint[];
      /** Then hold the door, else let it go — see `w.door.setHeld` */
      held?: boolean;
    } & Geomorph.ToggleDoorOpts,
  ): boolean;
  toggleLock(
    gdKey: Geomorph.GmDoorKey,
    opts: { npcKey?: string; point?: JshCli.PointAnyFormat } & Geomorph.ToggleLockOpts,
  ): boolean;
  /**
   * Snaps open every door an npc is standing in, so none is drawn closed through them — a door
   * starts closed, whereas an npc's saved position can be in a doorway they stopped in
   */
  openDoorwaysWithNpcs(): Promise<void>;
  /** Re-reads which rooms the world is shown in — a door swinging, or the player moving room */
  syncFadeRooms(): void;
  /** By npcKey, the door whose "inside" sensor they are in: its line, and the room to each side — first where `normal` points */
  insideDoorways: Map<
    string,
    { gdKey: Geomorph.GmDoorKey; normal: Geom.VectJson; offset: number; rooms: (null | Geomorph.GmRoomId)[] }
  >;
  /** Notes the door an npc has stepped into, for `syncDoorways` */
  trackDoorway(npcKey: string, gdKey: Geomorph.GmDoorKey): void;
  /** Tall npcs near a door, the only ones `syncDoorwayDuck` looks at: added as they near one */
  doorwayWatched: Set<string>;
  /** The tall npcs stooping, or crouching, in a doorway: its door, the side of its line they came from, and which — see `syncDoorwayDuck` */
  doorwayDucked: Map<string, { gdKey: Geomorph.GmDoorKey; side: number; crouched: boolean }>;
  /** A tall npc stoops in door `gdKey`'s doorway, else crouches if taller still, coming from `side` of its line, so their head clears its lintel. `null` stands them up */
  duckInDoorway(npcKey: string, gdKey: Geomorph.GmDoorKey | null, side?: number): void;
  /** Each tick, stoops tall npcs near a door's line, and stands them again further off — see `doorwayDuck` */
  syncDoorwayDuck(): void;
  /** Whilst in a doorway, their room is whichever is on their side of the door's line */
  syncDoorways(): void;
  /** What follows `w.npc.onTick`: room slots, then whatever draws on the npcs */
  postNpcTick(): void;
  /** The door pressed, its switch or its spot, else `null`. Never a click `pick 1` waits on, nor a spot's right click */
  pressedDoorOf(e: Extract<JshCli.Event, { key: "picked" }>): null | Geomorph.GmDoorKey;
  /** Resolves after `secs` of game time */
  wait(secs: number): Promise<void>;
  /**
   * Waits for their fade under way to end, else a move would cut it off, e.g. each step of a held key off a seat.
   * Whether move `moveId` goes on: they are still there, and no newer move has begun
   */
  waitOutFade(npc: Npc, moveId: number): Promise<boolean>;
  /** Puts every npc in the room they stand in, unless it has yet to arrive — see within */
  syncNpcRoomSlots(): void;
  tryCloseDoor(gdKey: Geomorph.GmDoorKey): void;
  tryPutNpcIntoRoom(npc: Npc): void;
};

type RaycastOpts = { offMap?: boolean; key?: string };

const emptyMeta = {};

/** Metres an edit may nudge a doable whilst its doer stays on it */
const reseatMetres = 0.25;

/** `offMap`: `dst` may lie off the map. `key`: the rays overlay draws each key's last casts, in place of its earlier */
const noDoors: ReadonlySet<Geomorph.GmDoorKey> = new Set();

/** Pipelines settling slower than this were compiled afresh, so the GPU is cold */
const coldSettleMs = 500;

/** Whether a carried item is a gun */
const isGunDef = (def: Geomorph.DecorDef) => isGunKind(def.meta?.item);
