import { ExhaustiveError, type UseStateRef, useStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { pause, warn } from "@npc-cli/util/legacy/generic";
import { useEffect } from "react";
import shortUuid from "short-uuid";
import * as THREE from "three/webgpu";
import {
  decorCuboidHeight,
  defaultPlayerKey,
  doorConfig,
  doorwayDuck,
  floorFadeDelayMs,
  type ItemKind,
  inventoryConfig,
  MAX_NPCS,
  mapVeilMs,
  roomLabel,
  sguToWorldScale,
} from "../const.env";
import type { AStarSearchResult } from "../pathfinding/AStar";
import { bodyOf, type CorpseBody, toBody } from "../service/corpse-body";
import { pipelinesSettled } from "../service/defer-pipelines";
import { MODE_FADE_SECS, roomsInViewFrom } from "../service/fade-rooms";
import { helper } from "../service/helper";
import { probeWebRtcWhenIdle } from "../service/net-signaling";
import { alwaysShownSlot, neverShownSlot, slotOf } from "../service/room-slots";
import * as persisted from "../service/storage";
import type { Polyline } from "./Debug";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import type { State as WorldState } from "./World";

export default function useWorldEvents(w: UseStateRef<WorldState>) {
  const state = useStateRef(
    (): State => ({
      bootedAt: 0,
      carried: structuredClone(persisted.getWorldStore(w.key).read().carried), // the default is shared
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
      litRooms: new Map(),
      movesBegun: new WeakMap(),
      pendingMoves: new WeakMap(),
      timers: new Set(),
      shownRays: new Map(),
      pendingRays: new Map(),
      npcToAccess: {},
      npcToDoors: {},
      pendingUnreachable: {},
      roomWalkers: new Map(),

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
        /** Those on its floor, or at a doable tagged `as-walker`, e.g. a shower. Others at a doable are held still */
        const walkers = new Set(
          w.npc.near.inRooms([room]).flatMap(({ key }) => {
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
        if (walkers.has(npcKey) === false && walkers.size >= room.maxWalkers) return false;
        if (admit === true) state.roomWalkers.set(grKey, (admitted ?? new Set()).add(npcKey));
        return true;
      },
      after(secs, fn) {
        const timer = { at: w.gameTime.now() + secs, fn };
        state.timers.add(timer);
        return () => void state.timers.delete(timer);
      },
      async besideDoable(at, toward, grKey, decorKey = null, body = null) {
        const ahead = Math.atan2(toward.y - at.y, toward.x - at.x);
        const { doableLook } = w.npc.config.dist;
        const front = state.frontOf(decorKey);
        const own = [state.obstacleKeyOf(decorKey)];
        /** Their body seen from above, along their side then ahead */
        const rect = body === null ? null : tmpBox2.setFromPoints(body.hull);
        /** How far `p` is from their body, else from `at` */
        const away = (p: Geom.VectJson) =>
          body === null || rect === null
            ? Math.hypot(p.x - at.x, p.y - at.y)
            : rect.distanceToPoint(toBody(p.x - body.x, p.y - body.z, body.ry, tmpVec2));
        /** Rays reach `doableLook` past their body, e.g. beyond their feet lying down */
        const reach = doableLook + Math.max(0, ...(body?.hull.map((v) => v.length()) ?? []));
        /** Along each way, the first point in their room */
        const tried: { p: Geom.VectJson; cost: number }[] = [];
        for (let k = 0; k < besideRays; k++) {
          const turn = (2 * Math.PI * Math.min(k, besideRays - k)) / besideRays;
          const angle = ahead + (2 * Math.PI * k) / besideRays;
          for (let s = besideStep; s <= reach; s += besideStep) {
            const p = state.navNear({ x: at.x + Math.cos(angle) * s, y: at.y + Math.sin(angle) * s }, besideStep);
            const d = p === null ? Infinity : away(p);
            if (
              p !== null &&
              d <= doableLook &&
              (front === null || inFront(p, at, front)) &&
              w.findRoomContaining(p, true)?.grKey === grKey
            ) {
              tried.push({ p, cost: d + besideTurnCost * turn });
              break;
            }
          }
        }
        const casts = await state.raycasts(tried.map(({ p }) => ({ src: p, dst: at })));
        return leastBlocked(tried, casts, own);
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
        if (npc.distanceTo(groundPoint) > w.npc.config.dist.doableLook) return false;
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
      canShuffle(npc, groundPoint, { fast, backwards, shuffle }) {
        const { anim, position } = npc;
        if (shuffle === false || npc.agent === null || anim.dragged === true || anim.crouched === true) return false;
        if (shuffle === true) return true;
        const manhattan = Math.abs(groundPoint.x - position.x) + Math.abs(groundPoint.y - position.z);
        // from rest: one walking walks on, e.g. wasd's steps clamped short by a wall
        if (npc.isMoving() === true || manhattan >= w.npc.config.dist.shuffleTarget) return false;
        return fast !== true && backwards !== true;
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
              : [node.astar.centroid.clone().addScaled(normal, side === 1 ? doorwayOut : -doorwayOut)];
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
      dropItem(npcKey, name) {
        const had = state.carried[npcKey];
        if (had === undefined) return false;
        if (name === "psi") {
          if (had.psi !== true) return false;
          delete had.psi;
          state.setPsi(false, npcKey);
          state.onCarriedChange(npcKey);
          return true;
        }
        const def = had.items.find((def) => def.key === name || def.meta?.item === name);
        const npc = w.n?.[npcKey];
        if (def === undefined || npc === undefined) return false;
        // onto a surface in reach — else a point goes on the floor, unless sat or lain: those are not on it
        let spot = state.getDropSpot(npcKey, def);
        if (spot === null && def.type !== "quad" && w.npc.npcToDoable[npcKey] == null) {
          // where their hand comes down, so it is taken up again from where they stand — else at their feet
          const { x, y } = npc.point;
          const ry = npc.rotation.y;
          const ahead = {
            x: x - Math.sin(ry) * inventoryConfig.standOff,
            y: y - Math.cos(ry) * inventoryConfig.standOff,
          };
          spot = { ...(w.npc.getClosestPoly(ahead, 0.1).success === true ? ahead : { x, y }), y3d: 0 };
        }
        if (spot === null) return false;
        state.handle(npcKey, async () => {
          /** Out of the hand it is in */
          const gun = def.meta?.item === "phaser";
          const put = () => {
            const items = state.carried[npcKey]?.items ?? [];
            const index = items.indexOf(def);
            if (index === -1) return; // gone meanwhile
            items.splice(index, 1);
            w.decor.create(state.getItemDefAt(def, spot));
            state.onCarriedChange(npcKey);
            const kind = String(def.meta?.item);
            w.events.next({ key: "item-handled", npcKey, kind, taken: false, floor: spot.y3d === 0 });
          };
          /** Its top, as it is taken from: so the arm goes out the same either way */
          const top = { ...spot, y3d: spot.y3d + (Number(def.meta?.h) || 0) };
          await state.reachFor(npc, "drop", top, put, gun === true ? "right" : undefined);
        });
        return true;
      },
      findPathAsync(srcGrKey, dstGrKey, opts) {
        return w.gmRoomGraph.findPathAsync(srcGrKey, dstGrKey, {
          setNodeWeights: opts?.setNodeWeights,
        });
      },
      forgetNpcAtDoors(npcKey) {
        const doors = state.npcToDoors[npcKey];
        if (doors === undefined) return;
        delete state.npcToDoors[npcKey];
        const gdKeys = new Set(doors.nearby);
        if (doors.inside !== null) gdKeys.add(doors.inside);
        for (const gdKey of gdKeys) {
          state.doorToNpcs[gdKey]?.nearby.delete(npcKey);
          state.doorToNpcs[gdKey]?.inside.delete(npcKey);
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
        const [npc, room] = [w.n?.[npcKey], w.npc.npcToRoom.get(npcKey)];
        if (npc === undefined || room === undefined) return null;
        const { reach, surface, sitReach } = inventoryConfig;
        const { x: px, y: py } = npc.point;
        /** Half its footprint: along the edge it is laid by, and in from it */
        const [halfW, halfH] = halfSizeOf(w.sheets, def);
        const inset = halfH + surface.margin;
        const items = Object.values(w.decor.runtime.byKey).filter((d) => d.meta.item !== undefined);
        const tables = [...(w.decor.byRoom[room.gmId]?.[room.roomId] ?? [])]
          .filter((d) => d.meta.surface === true && d.meta.refinedOutline !== undefined)
          .map((d) => ({ outline: d.meta.refinedOutline as Geom.VectJson[], y3d: Number(d.meta.y) || 0 }));

        const sat = npc.anim.pose === "sit";
        /** No further than it could be taken back from */
        const within = sat ? reach.seated : reach.raised;
        const ry = npc.rotation.y;
        /** The nearest to this wins: them — or sat, where their hand comes down, further onto the table */
        const goal = sat ? { x: px - Math.sin(ry) * sitReach.at, y: py - Math.cos(ry) * sitReach.at } : npc.point;
        /** How far in from an edge is tried: sat, as far as that hand */
        const deepest = sat ? sitReach.at : 0;
        let [best, bestDist] = [null as null | DropSpot, Number.POSITIVE_INFINITY];
        for (const { outline, y3d } of tables) {
          /** Tables are often several obstacles abutting, as one top: it may lie across them */
          const onTop = (p: Geom.VectJson) =>
            tables.some((t) => t.y3d === y3d && geomService.outlineProperlyContains(t.outline, p));
          const edges = outline.map((a, i) => [a, outline[(i + 1) % outline.length]]);
          /** Which way round it runs: its inside is to that side of every edge, concave or not */
          const side = Math.sign(edges.reduce((sum, [a, b]) => sum + a.x * b.y - b.x * a.y, 0)) || 1;
          for (const [a, b] of edges) {
            const near = geomService.getClosestOnSeg(npc.point, a, b);
            const length = Math.hypot(b.x - a.x, b.y - a.y);
            if (near.dst > within || length === 0) continue;
            const [tx, ty] = [(b.x - a.x) / length, (b.y - a.y) / length];
            const [nx, ny] = [-ty * side, tx * side]; // inwards
            // slid along the edge: the nearest place that is all on a table, and on no other item
            for (let deep = inset; deep <= inset + deepest; deep += 2 * surface.step)
              for (let along = -surface.span; along <= surface.span; along += surface.step) {
                const [x, y] = [near.x + tx * along + nx * deep, near.y + ty * along + ny * deep];
                const dist = Math.hypot(x - goal.x, y - goal.y);
                if (dist >= bestDist || Math.hypot(x - px, y - py) > within) continue;
                const corners = [-halfW, halfW].flatMap((u) =>
                  [-halfH, halfH].map((v) => ({ x: x + u * tx + v * nx, y: y + u * ty + v * ny })),
                );
                const box = Rect.fromPoints(...corners).inset(0.01); // they may touch
                if (corners.every(onTop) === false || items.some((d) => d.bounds.intersects(box))) continue;
                // squared up to the edge, its image the right way up for whoever stands there: turned, never mirrored
                [best, bestDist] = [{ x, y, y3d, linear: [-tx * side, -ty * side, -nx, -ny] }, dist];
              }
          }
        }
        return best;
      },
      getHeldDoors(npcKey) {
        const held = Object.entries(state.npcToAccess[npcKey] ?? {}).flatMap(([gdKey, has]) =>
          has === true ? gdKey : [],
        );
        return held.length === 0 ? undefined : (held as Geomorph.GmDoorKey[]);
      },
      getItemDefAt(def, at) {
        const kind = String(def.meta?.item);
        let key = def.key;
        for (let i = 1; key in w.decor.byKey; i++) key = `${kind}-${i}`;
        if (def.type !== "quad") {
          return { ...def, key, x: at.x, y: at.y, y3d: at.y3d || undefined, transform: undefined } as Geomorph.DecorDef;
        }
        // a quad's transform starts at its image's corner
        const [halfW, halfH] = halfSizeOf(w.sheets, def);
        const [a, b, c, d] = at.linear ?? def.transform ?? [1, 0, 0, 1];
        const transform: Geom.SixTuple = [a, b, c, d, at.x - (a * halfW + c * halfH), at.y - (b * halfW + d * halfH)];
        return { ...def, key, transform, y3d: at.y3d + (def.meta?.h ?? decorCuboidHeight) }; // its top: stood on it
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
      giveItem(npcKey, name, extra) {
        const had = (state.carried[npcKey] ??= { items: [] });
        if (name === "psi") {
          had.psi = true;
        } else {
          if (state.hasRoomFor(npcKey, name) === false) return false;
          let key = `${name}-0`;
          for (let i = 1; had.items.some((def) => def.key === key); i++) key = `${name}-${i}`;
          had.items.push(persisted.createItemDef(name, key, extra));
        }
        state.onCarriedChange(npcKey);
        return true;
      },
      handle(npcKey, run) {
        if (state.handling.has(npcKey)) return; // one thing at a time
        state.handling.add(npcKey);
        void run().finally(() => state.handling.delete(npcKey));
      },
      hasItem(npcKey, name) {
        const had = state.carried[npcKey];
        return name === "psi" ? had?.psi === true : had?.items.some((def) => def.meta?.item === name) === true;
      },
      hasPendingMove(npc) {
        return (state.pendingMoves.get(npc) ?? 0) > 0;
      },
      hasRoomFor(npcKey, kind) {
        const items = state.carried[npcKey]?.items ?? [];
        if (kind === "phaser") return items.every((def) => def.meta?.item !== "phaser");
        return items.filter((def) => def.meta?.item !== "phaser").length < inventoryConfig.maxCarried;
      },
      isPsiRaised(npcKey = w.player.key) {
        const arm = w.n?.[npcKey]?.anim.upperLeft;
        return arm?.key === "psi" && arm.target === 1;
      },
      makeWayFor(npc) {
        for (const { npc: other, to } of npc.anim.inTheWay())
          void state.move({ npcKey: other.key, to, fast: true, near: true }).catch(() => {}); // else they stay put
      },
      async move(opts) {
        if (w.client === true) throw Error("mirrored"); // the server moves them
        const { npcKey, to, near, shove, far } = opts;
        const npc = w.npc.get(npcKey);
        const { hurt } = npc.anim;

        if (hurt !== null && (shove !== true || (hurt.key !== "pacified" && npc.anim.dragged === false))) {
          throw Error("hurt");
        }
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
        npc.rejectAll(new Error("move again"));
        state.countPendingMoves(npc, 1);
        try {
          const fades = await state.canFade(npc, dst, groundPoint, doResult, far);
          if (state.moveOverridden(npc, moveId)) return;

          // doable overrides navigable
          if (doResult.type !== "none") {
            return state.moveOntoDoable(npc, dst, doResult, fades, opts);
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
            : ((await state.besideDoable(dst, npc.point, grKey, doResult.meta.decorKey)) ??
              // nowhere beside it: from outside its room's door, rather than from wherever they are
              (inRoom || grKey === undefined ? null : state.closestExitFrom(grKey, npc)));
        if (npc.last.dst !== dst) return;
        /** Up to it first, on their side, else to its room's doorway */
        const via = doorway ?? (refused && !inRoom ? state.closestExitFrom(grKey, npc) : beside);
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
        // only if npc has been granted access
        return !!state.npcToAccess[npcKey]?.[door.gdKey];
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
        if (had !== undefined && had.items.length === 0 && had.psi !== true) delete state.carried[npcKey];
        state.persistCarried();
        w.hud?.update();
        w.events.next({ key: "carried", npcKey });
      },
      onChangeMap() {
        w.settledMapKey = null; // changing from here to "map-settled" — see `isMapChanging`
        state.changingMap = true;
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
        w.npcBrightness = persisted.getSiteStore().read().npcBrightnessByTheme[w.themeKey] ?? npcs.brightness;
        w.npc?.setBrightness(w.npcBrightness);
        for (const npc of Object.values(w.n ?? {})) npc.drawLabel(); // their colour is the theme's
        w.phasers?.syncTheme();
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
        // nearby with no path, e.g. just spawned, only an auto door opens for them
        if (e.type === "inside" || (e.type === "nearby" && (path !== null || door.auto === true))) {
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
            state.syncFadeRooms();
            w.player?.refreshFarLook(e.gdKey); // it may see further now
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
            w.player?.refreshFarLook(e.gdKey);
            break;
          case "door-closing": {
            const door = w.d[e.gdKey];
            if (w.client === false)
              for (const gdKey of door?.partners ?? []) w.e.toggleDoor(gdKey, { open: false, access: true });
            break;
          }
          case "removed-npcs": {
            for (const npcKey of e.npcKeys) {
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
            /** A press held whilst armed, on touch: a finger readying the phaser — see `onFireTouch` */
            const firing = w.touchDevice && w.phasers?.isArmed(w.player.key) === true;
            // one of ours opens a menu on an npc, decor or door
            const menu =
              contextPress &&
              ours &&
              firing === false &&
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
            // a long press is how you get at an npc: they say "...", its npcKey in the history the
            // handle onto everything else — see `WorldSpeech`. Clients skip: the pick is
            // forwarded, and the server's mirrored speech comes back instead
            if (
              e.longDown === true &&
              firing === false &&
              e.meta.type === "npc" &&
              typeof e.meta.npcKey === "string" &&
              w.client === false
            ) {
              w.speech.say(e.meta.npcKey, "...");
            }
            // a right click elsewhere has the player look there, as a tap of fingers does on touch. Not at themself
            if (e.rightDown === true && ours && !menu && e.meta.type !== "npc" && e.meta.type !== "spot")
              w.player?.lookAtPoint(e.x, e.z);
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
          case "phasers":
          case "phaser-fired":
          case "phaser-struck":
            break;
          case "update-faded-rooms":
            if (w.view.roomOutline === true) w.view.roomOutlineFx.sync(w);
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
              (state.doorToNpcs[e.meta.gdKey] ??= { inside: new Set(), nearby: new Set() }).nearby.add(npc.key);
              (state.npcToDoors[e.npcKey] ??= { inside: null, nearby: new Set() }).nearby.add(e.meta.gdKey);
              if ((npc.heightScale ?? 1) > doorwayDuck.heightScale) state.doorwayWatched.add(npc.key);
            }
            if (e.type === "inside") {
              (state.doorToNpcs[e.meta.gdKey] ??= { inside: new Set(), nearby: new Set() }).inside.add(npc.key);
              (state.npcToDoors[e.npcKey] ??= { inside: null, nearby: new Set() }).inside = e.meta.gdKey;
              state.trackDoorway(npc.key, e.meta.gdKey);
            }
            // a corpse's own body lies on its sensor
            if (typeof e.meta.corpse === "string" && e.meta.corpse !== npc.key)
              npc.anim.overBody?.on.add(e.meta.corpse);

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

            break;
          }
          case "npc-overlap":
            state.shuffleClear(e.npcKey, e.otherKey);
            break;
          case "started-moving": {
            const nearbyGdKeys = state.npcToDoors[e.npcKey]?.nearby ?? emptySet;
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
            if (w.phasers?.isArmed(e.npcKey)) w.phasers.disarm(e.npcKey);
            if (w.player.is(e.npcKey)) w.player.setDoing(true);
            break;
          case "npc-do":
            if (e.decorKey !== null && w.phasers?.isArmed(e.npcKey)) w.phasers.disarm(e.npcKey);
            if (w.player.is(e.npcKey)) w.player.setDoing(false);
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
          case "npc-hit":
          case "npc-hurt":
          case "npc-shot":
          case "psi-action":
          case "sidestep":
          case "speech":
          case "speech-heard":
          case "speech-repeat":
          case "stopped-moving":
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
        if (e.longDown !== true) return void state.toggleDoor(gdKey);
        if (door === undefined) return;
        // a long press undoes a lock or a hold, keyless. Both: the hold if open, else the lock
        if (door.locked && (door.held === false || door.open === false)) state.toggleLock(gdKey, {});
        else if (door.held) w.door.setHeld(door, false);
        // neither: it locks a shut door, or the door itself. A switch or spot holds an open one
        else if (e.meta.type === "door" || door.open === false) state.toggleLock(gdKey, {});
        else w.door.setHeld(door, true);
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
      persistCarried() {
        if (w.client === true) return;
        persisted.getWorldStore(w.key).patch({ carried: structuredClone(state.carried) });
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
              phaser: state.phaserStateOf(npc.key),
            })),
          },
        });
      },
      phaserStateOf(npcKey) {
        if (w.phasers === null || state.hasItem(npcKey, "phaser") === false) return undefined;
        return w.phasers.isArmed(npcKey) ? "armed" : w.phasers.stowed.has(npcKey) ? "stowed" : "disarmed";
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
        w.phasers?.onTick();
        w.shields?.onTick();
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
          const grKey = seg === null ? undefined : w.findRoomContaining(seg.src, true)?.grKey;
          if (seg === null || grKey === undefined) return -1;
          if (offMap === false && w.findRoomContaining(seg.dst, true) === null) return -1;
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
      async reachFor(npc, clip, at, act, side) {
        // turned to it, unless it is at their own feet
        if (npc.distanceTo(at) > 0.05) await npc.look({ at }).catch(() => {});
        const { anim, key } = npc;
        /** Sat or lain: no stepping up to it, so their right arm goes out to it */
        const seated = w.npc.npcToDoable[key] != null;
        if (seated) side ??= "right";
        // the free hand: not the one with a gun in it, nor one at their temple — else each in turn
        side ??=
          w.phasers?.holds(key) === true
            ? "left"
            : anim.upperLeft.target === 1 || state.reachedRight.delete(key) === false
              ? (state.reachedRight.add(key), "right")
              : "left";
        /** Down to the floor for it, unless off it themselves */
        const crouch = (at.y3d ?? 0) < inventoryConfig.reach.raisedFrom && seated === false;
        /** Sat, their hand rests under the table: a clip that brings it out and round the edge */
        const sat = seated && side === "right" && anim.pose === "sit";
        const shown = sat ? "sit_reach" : (`${crouch ? "crouch" : clip}${side === "left" ? "_left" : ""}` as const);
        /** What that hand was doing e.g. psi, which it goes back to */
        const u = anim.upperOf(side);
        const before = u.target === 1 ? u.key : null;
        if (crouch) anim.setPose(shown);
        anim.setUpper(shown, { side, played: sat });
        const aim =
          seated && side === "right"
            ? {
                at: new THREE.Vector3(at.x, at.y3d ?? 0, at.y),
                from: reachFrom,
                weight: sat ? 0 : reachAimWeight,
                head: sat ? 0 : undefined,
                maxRad: Math.PI,
              }
            : null;
        if (aim !== null) anim.upper.aim = aim;
        // an aim is let go only now, so the arm goes from it straight to the reach. Sat or lain, it is raised again after
        const rearm = side === "right" ? (w.phasers?.lowerAwhile(key) ?? null) : null;
        const { sitReach } = inventoryConfig;
        const start = w.gameTime.now();
        /** Held whilst paused */
        const wait = async (secs: number) => {
          for (let t = w.gameTime.now() - start; t < secs; t = w.gameTime.now() - start) {
            if (sat && aim !== null) easeSitAim(aim, t);
            await w.npc.nextTick();
          }
        };
        await wait(sat ? sitReach.outSecs : inventoryConfig[crouch ? "crouchSecs" : "reachSecs"]);
        if (w.n[key] === npc) act();
        w.view.forceUpdate();
        // their hand home, before the arm is let go. To raise the phaser again, only until the reach's aim is out
        if (sat) await wait(rearm === null ? sitReach.homeSecs : sitReach.aimOut[1]);
        // back as they were, unless something else has moved them on
        if (anim.pose === shown) anim.setPose(anim.idleClip.name as AnimationClipKey);
        if (u.key === shown) anim.setUpper(before, { side });
        // let go with the arm, unless another pose takes it over at once
        if (before !== null && anim.upper.aim === aim) anim.upper.aim = null;
        if (w.n[key] === npc) rearm?.();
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
          npc.anim.mixer.stopAllAction();
          npc.material.dispose();
          npc.geometry.dispose();
          delete w.npc.byPickId[npc.pickId];
          delete w.n[npc.key];
          w.npc.setNpcDo(npc.key, null);
          state.litRooms.delete(npc.key);
          state.insideDoorways.delete(npc.key); // their exit colliders come too late
          state.forgetNpcAtDoors(npc.key); // ...else a door they were near stays open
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
        for (const [index, node] of nodes.entries()) {
          if (node.type !== "door") continue;
          // a full room's door is as locked to them, keys or not, and never open to slip through
          const refused = state.refusesWalker(node.gdKey, npc.key);
          locked[index] = w.d[node.gdKey]?.locked === true || refused ? 1 : 0;
          open[index] = w.d[node.gdKey]?.open === true && !refused ? 1 : 0;
        }

        const uid = shortUuid.generate();
        w.navWorker.post(
          {
            type: "request-unreachable",
            uid,
            srcIndex,
            dstIndex,
            // likewise: an npc holds few keys, read afresh each time
            accessDoorIndices: Object.entries(state.npcToAccess[npc.key] ?? {}).flatMap(([gdKey, granted]) =>
              granted === true && state.refusesWalker(gdKey as Geomorph.GmDoorKey, npc.key) === false
                ? (w.gmRoomGraph.getNode(gdKey as Geomorph.GmDoorKey)?.index ?? [])
                : [],
            ),
            locked,
            open,
          } satisfies WW.MsgToNavWorker,
          "fast",
          [locked.buffer, open.buffer],
        );

        let cancel = (_e: Error): void => {};
        try {
          const result = await new Promise<WW.UnreachableResult>((resolve, reject) => {
            state.pendingUnreachable[uid] = { resolve, reject };
            npc.reject.worker = cancel = reject;
          });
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
      async resetWorldState() {
        w.door.resetLocks(); // back to the map's own `meta.locked`
        w.view.setPostProcessingEnabled(true);

        state.removeNpcs(...Object.keys(w.n));
        w.decor.remove(...Object.keys(w.decor.runtime.byKey));
        persisted.getWorldMapStore(w.key, w.mapKey).patch({ npcs: null, decor: null, seeded: null });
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
        // ours from now on, so a reload keeps it
        persisted.getWorldMapStore(w.key, w.mapKey).patch(saved);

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
        w.view.forceUpdate();
      },
      async restoreNpcs(saved = persisted.getWorldMapStore(w.key, w.mapKey).read().npcs) {
        for (const { key, at, angle, skinKey, decorKey, lit, access, dead, phaser } of saved?.npcs ?? []) {
          if (key === w.player.key || w.n[key] !== undefined) {
            continue;
          }
          if (phaser === "stowed") w.phasers?.stowed.add(key); // before they spawn, so no gun shows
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
            if (phaser === "armed") w.phasers?.arm(key);
            state.restoreAccess({ key, access });
          } catch (e) {
            warn(`${key}: could not restore`, e); // e.g. no longer placable
          }
        }
        w.events.next({ key: "npcs-restored" });
      },
      revokeItem(npcKey, name) {
        if (name === "psi") return state.dropItem(npcKey, name);
        const items = state.carried[npcKey]?.items ?? [];
        const index = items.findIndex((def) => def.meta?.item === name);
        if (index === -1) return false;
        items.splice(index, 1);
        if (name === "phaser") w.phasers?.disarm(npcKey);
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
          if (active === false) w.npcFocus?.unfocus(npcKey);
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
      shuffleClear(npcKey, otherKey) {
        const [npc, other] = [w.n[npcKey], w.n[otherKey]];
        if (npc === undefined || other === undefined) return;
        // never over a move of theirs, e.g. between its fade off a doable and its walk
        if (npc.isMoving() === true || state.hasPendingMove(npc) === true) return;
        const [dx, dz] = [npc.position.x - other.position.x, npc.position.z - other.position.z];
        // on the spot: any way off
        const angle = Math.hypot(dx, dz) > 0.01 ? Math.atan2(dz, dx) : Math.random() * 2 * Math.PI;
        const reach = w.npc.config.dist.overlapClear;
        const to = { x: other.position.x + reach * Math.cos(angle), y: other.position.z + reach * Math.sin(angle) };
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
            Math.hypot(toward.x - at.x, toward.y - at.y) < 2 * doorwayOut
          ) {
            // one in its doorway, just past it: a door's area is refused to walkers whilst the room is full
            await npc.fadeSpawn({ at: w.npc.inDoorArea(toward) ? at : toward, facing: ahead });
            return true;
          }
          return void (await npc.fadeSpawn({ at, facing: toward }));
        }
        if (npc.agentId !== null) return void w.npc.setNpcDo(npc.key, null); // on the navmesh already: they walk off
        const beside =
          (await state.besideDoable(npc.point, toward, grKey, w.npc.npcToDoable[npc.key], bodyOf(npc))) ??
          (grKey === undefined ? null : state.closestExitFrom(grKey, npc)); // nowhere in the room: out of its door
        if (beside === null) throw Error("not navigable");
        await npc.fadeSpawn({ at: beside, facing: toward });
      },
      strandNpc(npc) {
        // nowhere to stand, and no "map-settled" follows an edit to put the player back
        if (npc.key !== w.player.key) return void state.removeNpcs(npc.key);
        void w.player.restoreFromSpawnPoint().then((ok) => ok || w.player.spawnSomewhere());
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
              distToSegment(head, door.src, door.dst) > leave;
            if (done) state.duckInDoorway(npcKey, null);
            continue;
          }
          for (const gdKey of nearby) {
            const door = w.door.byKey[gdKey];
            if (door === undefined || distToSegment(head, door.src, door.dst) >= reach) continue;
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
        // Every npc, not just the player: an npc MOVES between rooms, so where they stand is a
        // uniform of their own rather than an attribute fixed when the map loaded
        for (const npc of Object.values(w.n)) {
          const at = w.npc.npcToRoom.get(npc.key);
          const next = at === undefined ? alwaysShownSlot : slotOf(at.gmId, at.roomId);
          if (next === npc.roomSlot.value) continue;
          // Somebody walking INTO a room that is still arriving keeps the room they came from,
          // which is all there — else they would dim on the threshold, waiting on a room they are
          // already standing in. They take the new one the moment it lands, which is why this runs
          // on the tick as well as on the events that move people between rooms
          if (fx.isArriving(next) === true && fx.hasArrived(npc.roomSlot.value) === true) continue;
          npc.roomSlot.value = next;
        }
        // those in the player's room are lit more
        if (w.npc != null) w.npc.playerRoom = w.n[w.player.key]?.roomSlot.value ?? neverShownSlot;
      },
      async takeHit(npcKey, part, impact) {
        const npc = w.n[npcKey];
        if (npc === undefined || npc.anim.staggering === true) return; // killed already
        const dir = impact && new THREE.Vector3().subVectors(impact.at, impact.from).normalize();
        const clip = impact?.outcome === "kill" ? npc.anim.hitClipFor(part, impact.outcome, dir) : null;
        const to = npc.anim.staggerSpot(clip, dir)?.at;
        const from = npc.position.clone();
        const ry = npc.rotation.y;
        /** Ahead of them, the fall slides them there instead, hidden by its stumble — see `anim.fitDeath` */
        const behind = to !== undefined && (to.x - from.x) * -Math.sin(ry) + (to.y - from.z) * -Math.cos(ry) < 0;
        let hit = impact;
        if (to !== undefined && behind && impact !== undefined) {
          npc.anim.staggering = true;
          await state.move({ npcKey, to, backwards: true }).catch(() => {}); // stopped short, they fall where they are
          npc.anim.staggering = false;
          if (w.n[npcKey] !== npc) return; // removed meanwhile
          const moved = npc.position.clone().sub(from);
          hit = { ...impact, at: impact.at.clone().add(moved), from: impact.from.clone().add(moved) };
        }
        w.npc.hit(npcKey, part, hit);
        state.makeWayFor(npc);
      },
      takeItem(npcKey, decorKey) {
        const def = w.decor.runtime.defByKey[decorKey];
        const kind = def?.meta?.item as ItemKind;
        const npc = w.n?.[npcKey];
        if (def === undefined || npc === undefined || inventoryConfig.kinds.includes(kind) === false) return false;
        if (def.type !== "quad" && def.type !== "point") return false;
        if (state.hasRoomFor(npcKey, kind) === false) {
          if (npcKey === w.player.key) w.hud?.say(kind === "phaser" ? "already have one" : "inventory full");
          return false;
        }
        const { bounds, meta } = w.decor.runtime.byKey[decorKey];
        const room = w.npc.npcToRoom.get(npcKey);
        if (room?.gmId !== meta.gmId || room?.roomId !== meta.roomId) return false; // not through a wall
        const at = { ...bounds.center, y3d: Number(def.y3d) || 0 };
        state.handle(npcKey, () =>
          state.reachFor(npc, "pick_up", at, () => {
            // still there, and still room for it
            if (w.decor.runtime.defByKey[decorKey] !== def || state.hasRoomFor(npcKey, kind) === false) return;
            (state.carried[npcKey] ??= { items: [] }).items.push(structuredClone(def));
            w.decor.remove(decorKey);
            state.onCarriedChange(npcKey);
            w.events.next({ key: "item-handled", npcKey, kind, taken: true, floor: at.y3d === 0 });
          }),
        );
        return true;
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
            .addScaled(door.normal, doorwayOut * (indexOfRoomId === 0 ? 1 : -1)), // out of the way of the door
        };
      },
      toggleDoor(gdKey, opts = {}) {
        const door = w.door.byKey[gdKey];
        if (!door) {
          warn(`${gdKey}: toggleDoor: no such door`); // e.g. onchange map, or a stale pick
          return false;
        }
        // clear if closed or no npc "inside" collider
        opts.clear ??= door.open === false || !(state.doorToNpcs[gdKey]?.inside.size > 0);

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
          if (ducked.crouched) npc.anim.setCrouch(0);
          else npc.anim.setDuck(false);
          return;
        }
        // the tallest crouch, as a stoop deep enough would bend them double
        const crouched = npc.heightScale > doorwayDuck.crouchAbove && npc.anim.crouchLevel === 0;
        if (crouched) npc.anim.setCrouch(2);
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
      async walkTo(npc, groundPoint, result, { arrive = true, fast, backwards, backstep, strafe, turnFirst }, moveId) {
        const { config } = w.npc;

        await npc.ensureLegalPosition();

        try {
          // navigation unreachable relative to locked doors?
          const unreachableResult = await state.testTargetUnreachable(npc, w.findRoomContaining(groundPoint));
          // else this move's resolver replaces the newer one's, which never settles
          if (state.moveOverridden(npc, moveId)) return;
          npc.last.unreachableResult = unreachableResult;

          let blocked: null | "locked" | "room full" = null;
          if (unreachableResult !== null) {
            // they get no further than its door: into a full room, else locked to them
            blocked = state.refusesWalker(unreachableResult.blockingGdKey, npc.key) ? "room full" : "locked";
            if (npc.distanceTo(unreachableResult.nearbyPoint) < config.dist.blockedLook) {
              // too close: look instead of walk. At a full room, they shake their head at once
              if (blocked === "room full") throw state.roomFull(npc);
              await npc.look({ at: unreachableResult.nearbyPoint, minMs: config.time.look * 1000 });
              throw Error(blocked);
            }
            // change destination to point near eventual locked door
            const nearDoor = w.npc.getClosestPoly(unreachableResult.nearbyPoint);
            groundPoint = helper.parseGroundPoint(nearDoor.position);
          }

          // an aim held until rest, e.g. a sidestep's, gives way to a new move
          if (strafe !== true && npc.anim.face.aim?.untilRest === true) npc.anim.face.aim = null;
          // collapsed, they scoot back-first and turn as they go. Else aiming, they strafe unless told not to
          const { dragged } = npc.anim;
          npc.anim.strafe = dragged === false && (strafe ?? Boolean(npc.anim.face.aim));
          npc.anim.strafeFollowsAim = dragged === false && strafe === undefined; // so an npc armed mid-move strafes at once
          npc.anim.backwards =
            dragged ||
            (npc.anim.strafe === false && (backwards ?? (backstep === true && isBackStep(npc, groundPoint, config))));
          if (fast !== undefined) npc.anim.hurry = fast;
          npc.anim.aimAt({ groundPoint, result });
          if (dragged === false) await w.npc.turnBeforeMoving(npc, turnFirst); // a look throws "hurt"
          if (state.moveOverridden(npc, moveId)) return;
          npc.anim.startMoving(arrive);

          w.npc.postCrowdTickEvents.push({ key: "started-moving", npcKey: npc.key });

          await new Promise<string>((resolve, reject) => {
            npc.resolve.move = resolve;
            npc.reject.move = reject;
          });
          if (blocked !== null) throw blocked === "room full" ? state.roomFull(npc) : Error(blocked);
        } catch (e) {
          state.moveFailed(npc, e);
        }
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

/** Metres between the points `besideDoable` tries, the ways it tries round the doable, and metres a radian off costs */
const [besideStep, besideRays, besideTurnCost] = [0.1, 16, 0.3] as const;
const [tmpBox2, tmpVec2] = [new THREE.Box2(), new THREE.Vector2()];
/**
 * The least blocked of `tried`, the cheapest of those, by its ray to the doable `casts[i]`. Blocked by another obstacle,
 * e.g. boxed in by desks, beats a wall or shut door, e.g. behind a cubicle's partition
 */
function leastBlocked(
  tried: { p: Geom.VectJson; cost: number }[],
  casts: (null | JshCli.RaycastResult)[],
  own: (null | string)[],
) {
  /** What stands between it and the doable: 0 nothing, 1 another obstacle e.g. a desk, 2 a wall or shut door */
  const blockOf = (cast: null | JshCli.RaycastResult) =>
    cast === null ? 0 : cast.hit !== null || cast.hitDoor !== null ? 2 : passesOther(cast, own) ? 1 : 0;
  let best = null as null | { p: Geom.VectJson; cost: number; block: number };
  tried.forEach(({ p, cost }, i) => {
    const block = blockOf(casts[i]);
    if (best === null || block < best.block || (block === best.block && cost < best.cost)) best = { p, cost, block };
  });
  return best?.p ?? null;
}

/** Whether a ray passed an obstacle besides those keyed `own`, e.g. a desk between a seat and the floor */
function passesOther(cast: JshCli.RaycastResult, own: (null | string)[]) {
  return cast.obstacles.some((o) => own.includes(obstacleKey(o.gmId, o.obstacleId)) === false);
}

/** An obstacle's key across the map, e.g. `0:7` */
const obstacleKey = (gmId: number, obstacleId: number) => `${gmId}:${obstacleId}`;

/** Whether `p` is in front of `of`, which faces `front` */
const inFront = (p: Geom.VectJson, of: Geom.VectJson, front: Geom.VectJson) =>
  (p.x - of.x) * front.x + (p.y - of.y) * front.y > 0;

/** Half a quad's or point's width and height in metres, as its image has them: nought for anything else */
function halfSizeOf(sheets: WorldState["sheets"], def: Geomorph.DecorDef) {
  const entry = def.type === "quad" || def.type === "point" ? sheets.decor[def.img ?? ""] : undefined;
  const scale = (sguToWorldScale / 2) * (def.type === "point" ? (def.scale ?? 1) : 1);
  return [entry?.originalWidth ?? 0, entry?.originalHeight ?? 0].map((x) => x * scale);
}

/** Where an item is put down: its middle, how high what it stands on is, and how a quad is turned */
type DropSpot = Geom.VectJson & { y3d: number; linear?: [number, number, number, number] };

export type State = {
  /** A carried keycard's `meta.door` joins their keys, and the card is gone — only on the map it is of */
  chainKey(npcKey: string, itemKey: string): boolean;
  /** A door's key comes off their keys as a keycard they carry — `false` if they have no room */
  unchainKey(npcKey: string, gdKey: Geomorph.GmDoorKey): boolean;
  /** By npcKey, what each has — persisted per World, so it goes with them between maps. See `docs/inventory.md` */
  carried: Record<string, persisted.Carried>;
  /** Starts putting an item of theirs (by its key, or the first of a kind) down, a drawn phaser put away first — or revokes `psi`. `false` with no surface in reach that it fits, bar a point which may lie at their feet */
  dropItem(npcKey: string, name: string): boolean;
  /** The doors they hold keys to, if any */
  getHeldDoors(npcKey: string): undefined | Geomorph.GmDoorKey[];
  /** Those putting something down or picking something up right now */
  handling: Set<string>;
  /** Where they could put that item down: on a `meta.surface` obstacle in reach, in their room, all of it fitting and squared up to the edge */
  getDropSpot(npcKey: string, def: Geomorph.DecorDef): null | DropSpot;
  /** A carried def as it would stand at the spot, under a key no decor has */
  getItemDefAt(def: Geomorph.DecorDef, at: DropSpot): Geomorph.DecorDef;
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
  /** One phaser, and `inventoryConfig.maxCarried` of the rest */
  hasRoomFor(npcKey: string, kind: ItemKind): boolean;
  onCarriedChange(npcKey: string): void;
  persistCarried(): void;
  /** The keys a save says they held, bar doors since gone */
  restoreAccess(saved: Pick<persisted.PersistedNpc, "key" | "access">): void;
  /** Gives or takes a door's key — the one way to write `npcToAccess`, so the bar hears */
  setAccess(npcKey: string, gdKey: Geomorph.GmDoorKey, held: boolean): void;
  /** A phaser's hit. Killed stood with no room to fall, they stagger to where there is, then fall — see `anim.staggerSpot` */
  takeHit(...args: Parameters<import("./NPCs").State["hit"]>): Promise<void>;
  /** Starts taking a runtime decor with `meta.item` off the map — `false` if it is no item, in another room, or they have no room */
  takeItem(npcKey: string, decorKey: string): boolean;
  /** Set by `onChangeMap`, consumed by `onBootstrapMap`: this map is not the page's first */
  changingMap: boolean;
  /** When the first map was on screen, its shaders warmed, else `0`. Never reset */
  bootedAt: number;
  /** Also probes WebRTC, once idle */
  setBooted(): void;
  /** Doable to the npc using it or null */
  doorOpen: { [gmDoorKey: Geomorph.GmDoorKey]: boolean | undefined };
  doorToNpcs: { [gmDoorKey: Geomorph.GmDoorKey]: { nearby: Set<string>; inside: Set<string> } };
  externalNpcs: Set<string>;
  npcToAccess: { [npcKey: string]: { [gdKey: string]: boolean } };
  npcToDoors: { [npcKey: string]: { inside: null | Geomorph.GmDoorKey; nearby: Set<Geomorph.GmDoorKey> } };
  /** Takes them off every door's lists, as their exit colliders would, and lets those doors close */
  forgetNpcAtDoors(npcKey: string): void;
  /**
   * Rooms lit BY HAND, shown whatever the player can see — see `setRoomLit`. Distinct from
   * `litRooms`, which is what lit NPCS light, and not gated on `litNpcsEnabled`. Emptied on a map
   * change, a `grKey` meaning nothing to the map coming in
   */
  handLitRooms: Set<Geomorph.GmRoomKey>;
  keyedListener: Map<string, (event: JshCli.Event, world: JshCli.WorldState) => void>;
  /** Run after every npc tick, so whilst the World is unpaused — see `addKeyedTick` */
  keyedTick: Map<string, (world: JshCli.WorldState) => void>;
  /**
   * How many moves each npc has begun. A move that awaits stops if another has begun meanwhile.
   * Not `last.dst`, which `moveOntoDoable` points back at the doable whilst it walks them beside it
   */
  movesBegun: WeakMap<Npc, number>;
  /**
   * Each npc's count of unsettled `move`s. A move onto a doable counts its walk up to it too.
   * A move outlasts `isMoving()`, e.g. through a fade or a look.
   */
  pendingMoves: WeakMap<Npc, number>;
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
  /** Whoever living is where `npc` falls dead steps aside, the player too — see `anim.inTheWay` */
  makeWayFor(npc: Npc): void;
  move(opts: JshCli.MoveOpts): Promise<void>;
  /**
   * A navigable point of room `grKey` beside the doable at `at`, the nearest by `besideTurnCost` metres per radian off the way to `toward`.
   * One with no wall or other obstacle between first, then one in sight. In front, if `decorKey`'s doable is `meta.front-only`.
   * Given `body`, within `doableLook` of any part of it
   */
  besideDoable(
    at: Geom.VectJson,
    toward: Geom.VectJson,
    grKey?: string,
    decorKey?: null | string,
    body?: null | CorpseBody,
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
   * to `toward` (in front, if `meta.front-only`). True if faded there, or just past its doorway: no walk follows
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
  /** Outside the room's nearest door they may pass, on the navmesh. With `near`, only within `doableLook` of it */
  closestExitFrom(grKey: Geomorph.GmRoomKey, npc: Npc, near?: Geom.VectJson): null | Geom.VectJson;
  /** A `move` of theirs begins (`1`) or settles (`-1`) — see `pendingMoves` */
  countPendingMoves(npc: Npc, by: 1 | -1): void;
  /** Whether a `move` of theirs is yet to settle — see `pendingMoves` */
  hasPendingMove(npc: Npc): boolean;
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
  /** Their phaser as saved, if they carry one */
  phaserStateOf(npcKey: string): undefined | NonNullable<persisted.PersistedNpc["phaser"]>;
  /** Recreate the runtime decor persisted for `w.mapKey` */
  restoreDecor(saved?: null | Geomorph.DecorDef[]): void;
  /** Make runtime decor of this map's layout items not yet made, remove those it lost, and save */
  seedItems(): void;
  /** Adopt another world's npcs, lit rooms and locked doors for `w.mapKey`, and apply them */
  restoreFromWorld(fromWorldKey: string): Promise<void>;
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
  /** Several `raycast`s as one worker request: `null` for each that cannot be cast */
  raycasts(
    segs: (null | { src: Geom.VectJson; dst: Geom.VectJson; y?: number })[],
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
  /** Puts every npc in the room they stand in, unless it has yet to arrive — see within */
  syncNpcRoomSlots(): void;
  tryCloseDoor(gdKey: Geomorph.GmDoorKey): void;
  tryPutNpcIntoRoom(npc: Npc): void;
};

const emptySet = new Set<Geomorph.GmDoorKey>();

/**
 * How far CLEAR of a door an npc it cannot pass is kept: their own radius, and a margin on top.
 * Their body would otherwise stand through the panel, and reach far enough to trip its inside sensor
 */

const emptyMeta = {};
/** Sat, the arm's aim waits for the hand to clear the table, and lets go before it comes back under; the head only glances, the whole way */
function easeSitAim(aim: { weight: number; head?: number }, t: number) {
  const { smoothstep } = THREE.MathUtils;
  const { aimIn, aimOut, look, homeSecs } = inventoryConfig.sitReach;
  aim.weight = reachAimWeight * smoothstep(t, ...aimIn) * (1 - smoothstep(t, ...aimOut));
  aim.head = look * smoothstep(t, 0, aimIn[1]) * (1 - smoothstep(t, aimOut[0], homeSecs));
}

/** Their hand, down the forearm that an aimed reach lines up on its target — model units */
const reachFrom = new THREE.Vector3(0, -0.3, 0);
/** How far of the way an aimed reach swings: short of all of it, else the arm lies flat back */
const reachAimWeight = 0.75;
/** Metres from a door's centre to its doorway outside, past its door area */
const doorwayOut = 0.6;

/** Metres an edit may nudge a doable whilst its doer stays on it */
const reseatMetres = 0.25;

/** Is `to` close behind `npc`, where stepping back beats turning round? */
function isBackStep(npc: Npc, to: Geom.VectJson, config: import("./NPCs").State["config"]) {
  const [dx, dz] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = Math.hypot(dx, dz);
  const ahead = -dx * Math.sin(npc.rotation.y) - dz * Math.cos(npc.rotation.y);
  return dist < config.dist.backStep && ahead < dist * Math.cos(config.angle.backStep);
}

/** `offMap`: `dst` may lie off the map. `key`: the rays overlay draws each key's last casts, in place of its earlier */
type RaycastOpts = { offMap?: boolean; key?: string };

/** A cast the rays overlay draws, `y` metres up, from `from` metres along it */
type ShownRay = {
  src: Geom.VectJson;
  dst: Geom.VectJson;
  result: null | JshCli.RaycastResult;
  y?: number;
  from?: number;
};

/** The rays overlay: how long each shows, its default height, and its look as `sees --debug`'s */
const raysDebug = {
  secs: 2,
  /** Just off the floor, clear of what lies on it */
  y: 0.1,
  style: { width: 0.008, opacity: 0.6, discRadius: 0.012, startDisc: 0.025, arrow: 0.06 },
  /** By what stopped it */
  color: { wall: "#e04040", door: "#f0a030", none: "#40d080", failed: "#808080" },
} as const;

/** A ray from its start, through each crossing, to where it stopped: coloured by what stopped it */
function rayPolyline({ src, dst, result, y = raysDebug.y, from = 0 }: ShownRay): Polyline {
  const { color, style } = raysDebug;
  const len = Math.hypot(dst.x - src.x, dst.y - src.y) || 1;
  const along = (m: number): [number, number, number] => [
    src.x + ((dst.x - src.x) * m) / len,
    src.y + ((dst.y - src.y) * m) / len,
    y,
  ];
  const end = result?.hit ?? dst;
  /** Where it is drawn from: never past where it stopped */
  const start = Math.min(from, Math.hypot(end.x - src.x, end.y - src.y));
  const points: [number, number, number][] = [
    along(start),
    ...(result?.debug?.crossings ?? []).filter((m) => m > start).map(along),
    [end.x, end.y, y],
  ];
  const stoppedBy =
    result === null ? "failed" : result.hit === null ? "none" : result.hitDoor !== null ? "door" : "wall";
  return { ...style, points, color: color[stoppedBy] };
}

/** Metres from `p` to the segment from `a` to `b` */
function distToSegment(p: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** Their head's pivot in plan, as last drawn. Else where they stand */
function headPointOf(npc: Npc): Geom.VectJson {
  const bone = npc.anim.upperHead.entry?.bone;
  if (bone === undefined) return npc.point;
  const { x, z } = tmpVec3.setFromMatrixPosition(bone.matrixWorld);
  return { x, y: z };
}
const tmpVec3 = new THREE.Vector3();

/** Signed metres from `p` to the door's line, positive where its `normal` points */
function sideOfDoor(p: Geom.VectJson, door: { src: Geom.VectJson; normal: Geom.VectJson }) {
  return (p.x - door.src.x) * door.normal.x + (p.y - door.src.y) * door.normal.y;
}

/** Whether a moving npc's path, from where they stand through their next corners, crosses the segment from `a` to `b` */
function pathCrosses(npc: import("./npc").Npc, a: Geom.VectJson, b: Geom.VectJson) {
  if (npc.isMoving() === false || npc.agent === null) return false;
  let from = npc.point;
  for (const { position } of npc.agent.corners) {
    const to = { x: position[0], y: position[2] };
    if (segmentsCross(from, to, a, b)) return true;
    from = to;
  }
  return false;
}

/** Whether segments `p`–`q` and `a`–`b` cross */
function segmentsCross(p: Geom.VectJson, q: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson) {
  const side = (o: Geom.VectJson, s: Geom.VectJson, t: Geom.VectJson) =>
    (s.x - o.x) * (t.y - o.y) - (s.y - o.y) * (t.x - o.x);
  return side(p, q, a) * side(p, q, b) <= 0 && side(a, b, p) * side(a, b, q) <= 0;
}

const noDoors: ReadonlySet<Geomorph.GmDoorKey> = new Set();

/** Pipelines settling slower than this were compiled afresh, so the GPU is cold */
const coldSettleMs = 500;
