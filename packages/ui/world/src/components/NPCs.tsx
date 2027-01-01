import { isLazyClip, url } from "@npc-cli/media";
import { type UseStateRef, useStateRef } from "@npc-cli/util";
import { devCacheBust, getDevCacheBustQueryParam } from "@npc-cli/util/fetch-parsed";
import { geomService } from "@npc-cli/util/geom-service";
import { entries, hashJson, keys, mapValues } from "@npc-cli/util/legacy/generic";
import { buildGraph, useStore as useReactThreeFiberStore } from "@react-three/fiber";
import { useQuery } from "@tanstack/react-query";
import { deltaAngle } from "maath/misc";
import {
  ANY_QUERY_FILTER,
  createFindNearestPolyResult,
  type FindNearestPolyResult,
  findNearestPoly,
  getNodeByRef,
  type QueryFilter,
} from "navcat";
import { type crowd, crowd as crowdApi } from "navcat/blocks";
import { useContext, useEffect, useMemo } from "react";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
// deep import: the `Addons.js` barrel drags all 268 example modules into the bundle
import * as SkeletonUtils from "three/examples/jsm/utils/SkeletonUtils.js";
import { uniform, uniformArray } from "three/tsl";
import * as THREE from "three/webgpu";
import { AssetsSkinManifestSchema, type AssetsSkinManifestType, type SkinSheetEntry } from "../assets.schema";
import { npcBoxDims, npcDims, skinSliceDims } from "../const.both";

import {
  agentConfig,
  type BreathTune,
  closestPolyByAccuracy,
  crowdConfig,
  deathConfig,
  defaultBreathTune,
  defaultFadeSecs,
  defaultIdleAnimationClipKey,
  fromAnimationClipKey,
  hitFlinchConfig,
  mirroredClips,
  npcConfig,
  npcMaterialConfig,
  npcScale,
  npcSpawnConfig,
  passerConfig,
  poseConfig,
  uprightConfig,
} from "../const.npc";
import type { ShapedBody } from "../service/body-shape";
import { mirrorClip } from "../service/clips";
import { bodyOfMesh, corpseCollider, type Footprint, lowestOfMesh, simplifyHull, toBody } from "../service/corpse-body";
import {
  addBodyPartAttr,
  addEmptyBillboardOffset,
  createSkinnedLabelQuad,
  mergeWithGroupAttr,
} from "../service/geometry";
import { gunUnderside } from "../service/gun-arm";
import { helper } from "../service/helper";
import { npcHot, swapNpcClasses } from "../service/npc-hot";
import { type NpcBoxKinds, npcBoxKinds, npcToBodyKey, runningBoxBit } from "../service/physics-bijection";
import { npcJointToPickGreen } from "../service/pick";
import { neverShownSlot } from "../service/room-slots";
import { drawLoadingSkin, loadSkinSheetsEach, loadSkinSliceSheets } from "../service/skin-sheets";
import { getWorldStore } from "../service/storage";
import { splitVictimClips } from "../service/victim-clips";
import { isDoorAreaId } from "../worker/nav-util";
import type { PhysicsBijection } from "../worker/physics.store";
import { MemoNpcInstance } from "./NpcInstance";
import { Npc, type NpcInit } from "./npc";
import { clipKeyOf, type Death, emptyAnimationClip, type HitOutcome, postureOf } from "./npc-animation";
import { hasArrived, isTargetOccupied } from "./npc-arrive";
import { tickCrawlMode } from "./npc-crawl";
import { coverRising } from "./npc-fall";
import { flinch } from "./npc-flinch";
import { type FxMapKind, NpcFxMaps } from "./npc-fx-maps";
import type { BoxAhead } from "./npc-geometry";
import { createNpcMaterial, type NpcMaterial, setOverlayBackfaces, skinCellPartIds, wornBits } from "./npc-material";
import { removeCorpseCollider } from "./npc-over-body";
import { warnThroughObstacle } from "./npc-through-obstacle";
import { pastVia } from "./npc-walk";
import { wallRestOf } from "./npc-wall-rest";
import useNearbyNpcs from "./use-nearby-npcs";
import { WorldContext } from "./world-context";

export default function NPCs() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      clips: mapValues(fromAnimationClipKey, () => emptyAnimationClip),
      headYByPose: mapValues(fromAnimationClipKey, () => 0),
      footprints: {},
      riseHeads: {},
      riseStands: {},
      shapeCache: new Map(),
      drawnSheets: new WeakMap(),
      shapedBy: new Map(),
      fxMaps: new NpcFxMaps(),
      crowd: crowdApi.create(npcDims.maxAgentRadius),
      // a hot reload adds it after spawns: those with an agent have a body
      bodies: new Set(Object.values(w.n ?? {}).flatMap((npc) => (npc.agentId === null ? [] : npc.key))),
      fold: true,
      defaultSkinKey: "medic-0",
      breathTune: { ...defaultBreathTune, ...getWorldStore(w.key).read().breathTune },
      // ONE uniform every npc material reads, so the slider is a value write rather than a rebuild
      dimNode: uniform(w.npcBrightness),
      ambientNode: uniform(w.getTheme().npcs.ambient),
      sameRoomNode: uniform(w.getTheme().npcs.sameRoom),
      gameSecsNode: uniform(0),
      skinCellParts: uniformArray(skinCellPartIds, "float"),
      skinWorn: uniformArray(new Array<number>(maxSkinLayers).fill(0), "float"),
      playerRoom: neverShownSlot,
      gltf: null,
      gltfHash: 0,
      restored: false,
      lazyClipsFor: null,
      lazyClipsLoading: null,
      lazyClipsSuppressed: false,
      skin: {
        manifest: { byKey: {} } as AssetsSkinManifestType,
        entries: [] as SkinSheetEntry[],
      },

      byAgentId: {},
      byPickId: {},
      config: npcConfig,
      doableToNpc: {},
      near: null as any, // set below
      nextPickId: 0,
      npc: {},
      npcToDoable: {},
      npcToRoom: new Map(),
      physics: { positions: [], bodyKeyToUid: {}, bodyUidToKey: {} },
      postedBodies: new Set(),
      postCrowdTickEvents: [],
      roomToNpcs: [],
      loweredFor: new Map(),
      boxes: new Map(),
      wallCasts: new Map(),
      tickResolvers: [],

      clearMomentum(npc) {
        if (npc.agentId === null) {
          return;
        }
        const result = state.getClosestPoly(npc.point, 0.5);
        if (result.success === true) {
          // a fresh agent at the same spot has no velocity, so nothing carries over
          state.placeNpcAt(npc, result, npc.point);
        }
      },
      compactPickIds() {
        state.byPickId = {};
        state.nextPickId = 0;
        for (const npc of Object.values(state.npc)) {
          const pickId = state.nextPickId++;
          state.byPickId[pickId] = npc;
          if (npc.pickId === pickId) continue;
          npc.pickIdUniform.value = pickId; // `pickId` and `labelLayerIndex` both read off it
          npc.drawLabel(); // into its new layer
        }
      },
      configureCrowd() {
        // improve initial path accuracy
        state.crowd.quickSearchIterations = crowdConfig.quickSearchIterations;
      },
      createMaterials(pickId, skinIndex) {
        const { ambientNode: ambient, dimNode: dim, sameRoomNode: sameRoom, gameSecsNode: gameSecs } = state;
        const fxMap = (kind: FxMapKind) => state.fxMaps.node(kind);
        const fxReady = (kind: FxMapKind) => state.fxMaps.ready(kind);
        const { skinCellParts, skinWorn } = state;
        const mat = createNpcMaterial(w, pickId, skinIndex, {
          ambient,
          dim,
          sameRoom,
          gameSecs,
          fxMap,
          fxReady,
          skinCellParts,
          skinWorn,
        });
        setOverlayBackfaces(mat, state.getSkinMeta(state.getSkinKeyBySkinIndex(skinIndex) ?? ""));
        return mat;
      },
      addBody(npc, position = npc.position) {
        if (w.client === true || state.bodies.has(npc.key)) return;
        state.bodies.add(npc.key);
        const { x, y, z } = position;
        w.physics.worker.postMessage({
          type: "add-physics-npcs",
          npcs: [{ npcKey: npc.key, position: { x, y, z } }],
        } satisfies WW.MsgToWorker);
      },
      buildNpcMesh() {
        // the clone brings its own skeleton; the label and marks ride in the geometry
        const clone = SkeletonUtils.clone((state.gltf as GLTF).scene);
        const graph = buildGraph(clone);
        const skinnedMesh = graph.nodes.root as THREE.SkinnedMesh;
        addEmptyBillboardOffset(skinnedMesh.geometry);
        const geometry = addBodyPartAttr(
          // two quads, their corners placed by the material: the label, then the marks at their feet
          mergeWithGroupAttr(skinnedMesh.geometry, createSkinnedLabelQuad(0, 0), createSkinnedLabelQuad(0, 0)),
          npcJointToPickGreen,
        );
        return { geometry, graph, skinnedMesh };
      },
      createNpc(
        opts: Pick<NpcInit, "key" | "graph" | "geometry" | "position" | "rotation" | "skinnedMesh"> & {
          pickId: number;
          skinIndex: number;
        },
      ) {
        const npc = new Npc(w, {
          key: opts.key,
          graph: opts.graph,
          geometry: opts.geometry,
          position: opts.position,
          rotation: opts.rotation,
          skinnedMesh: opts.skinnedMesh,
          ...state.createMaterials(opts.pickId, opts.skinIndex),
        });

        npc.init();
        npc.drawLabel();

        state.npc[opts.key] = npc;
        state.byPickId[npc.pickId] = npc;
        return npc;
      },
      determineSpawnedAngle(opts) {
        let angle = opts.angle;

        if (typeof opts.meta.orient === "number") {
          angle = -(opts.meta.orient + 90) * (Math.PI / 180);
        } else if (opts.facing) {
          const parsed = helper.parseGroundPoint(opts.facing);
          angle = geomService.getThreeRotationY(parsed.y - opts.groundPoint.y, parsed.x - opts.groundPoint.x);
        } else if (angle !== undefined) {
          // absorb errors else npc disappears
          angle = Number(angle) || 0;
        }

        return typeof angle === "number" ? angle : (opts.npc?.rotation.y ?? 0);
      },
      devHotReload() {
        // every refetch gives a new gltf OBJECT, so compare the file instead
        const hash = state.gltf === null ? 0 : hashJson(state.gltf.parser.json, false);
        const newGltf = hash !== state.gltfHash;
        state.gltfHash = hash;
        // a field added since: `tickBreath` reads it as it is, with no defaults under it
        state.breathTune = { ...defaultBreathTune, ...state.breathTune };

        /**
         * Don't create but instead mutate existing npcs, thereby avoiding stale references in ongoing code.
         * - we update the prototypes and add fields (`swapNpcClasses`)
         * - we update the materials
         * - we update epochMs
         * - BUT currently don't support add/remove/change other properties
         */
        swapNpcClasses(Object.values(state.npc));
        if (newGltf === true) state.shapeCache.clear();
        Object.setPrototypeOf(state.fxMaps, NpcFxMaps.prototype); // bakes by the latest code
        state.fxMaps.reset(w);
        for (const npc of Object.values(state.npc)) {
          // `NpcInstance` carries their position and rotation over to the new mesh
          if (newGltf === true) Object.assign(npc, state.buildNpcMesh(), { epochMs: Date.now() });
          const meta = JSON.stringify(state.getSkinMeta(npc.skinKey ?? ""));
          if (newGltf === true || state.shapedBy.get(npc.key) !== meta) npc.syncSkinShape(); // e.g. `headTop` edited
          state.shapedBy.set(npc.key, meta);

          state.resetMaterials(npc); // can overwrite materials while debugging
          npc.init();
          npc.drawLabel();

          if (npc.agent !== null) {
            const {
              radius,
              height,
              collisionQueryRange,
              boundaryQueryRange,
              obstacleAvoidance,
              pathOptimizationRange,
            } = getAgentParams();
            Object.assign(npc.agent, {
              radius: npc.agentRadius ?? radius,
              height,
              collisionQueryRange,
              boundaryQueryRange,
              obstacleAvoidance,
              pathOptimizationRange,
            });
          }
        }

        state.update();
      },
      findFreeDoMeta(meta, npcKey, near) {
        const currentDecorKey = state.npcToDoable[npcKey] ?? null;
        const { cannotDo } = state.npc[npcKey] ?? {};

        if (typeof meta.do === "string") {
          if (cannotDo?.has(meta.do)) throw Error("not doable");
          const otherNpcKey = state.doableToNpc[meta.decorKey] ?? null;
          return otherNpcKey !== null && otherNpcKey !== npcKey
            ? { type: "occupied", meta }
            : { type: meta.decorKey === currentDecorKey ? "use-current" : "next-free", meta };
        }

        if (meta.obstacle === true && Array.isArray(meta.decorIds) === true) {
          const gm = w.gms[meta.gmId];
          const ds = (meta.decorIds as number[]).map((decorId) => gm.decor[decorId] as Geomorph.DecorPoint);
          const found = state.findFreeDoPoint(ds, npcKey, near);
          if (cannotDo?.has(found?.meta.do)) throw Error("not doable");
          return found === null
            ? { type: "occupied", meta }
            : { type: found.meta.decorKey === currentDecorKey ? "use-current" : "next-free", meta: found.meta };
        }

        return currentDecorKey !== null && meta.npcKey === npcKey && state.npcToDoable[npcKey] !== null
          ? // can respawn onto self whilst doing
            { type: "use-current", meta: w.decor.byKey[currentDecorKey].meta }
          : // not the picked meta, e.g. a switch's `y` and `decorKey`, which would be taken for a doable's
            { type: "none", meta: emptyMeta };
      },
      findFreeDoPoint(points, npcKey, near) {
        const free = points.filter((d) => {
          const otherNpcKey = state.doableToNpc[d.key] ?? null;
          return otherNpcKey === null || otherNpcKey === npcKey;
        });
        if (near === undefined) return free.find((d) => d.key === state.npcToDoable[npcKey]) ?? free[0] ?? null;
        const distSq = (d: Geomorph.DecorPoint) => (d.x - near.x) ** 2 + (d.y - near.y) ** 2;
        return free.reduce<null | Geomorph.DecorPoint>(
          (best, d) => (best === null || distSq(d) < distSq(best) ? d : best),
          null,
        );
      },
      hit(npcKey, part, impact) {
        const npc = state.npc[npcKey];
        const dir = impact && new THREE.Vector3().subVectors(impact.at, impact.from).normalize();
        if (npc === undefined || part === null) return;
        // a kill's clip as the shot worked it out — see `withDeath`
        const clip = impact?.death !== undefined ? impact.death.key : npc.anim.hitClipFor(part, impact?.outcome, dir);
        if (clip !== null) {
          npc.rejectAll(new Error("hit")); // a move's own catch idles them, onto the clip
          npc.anim.setHurt(clip, impact && dir && { ...impact, part, at: impact.at.clone(), dir });
        } else if (
          impact !== undefined &&
          dir !== undefined &&
          impact.flinched !== true &&
          !npc.ignoreHits.has(impact.outcome)
        ) {
          flinch(npc.anim, part, impact.at, dir, hitFlinchConfig); // a hit plays no clip
        }
        if (impact?.outcome === "wounded" && dir !== undefined && npc.anim.dead !== true)
          npc.anim.setWounded({ part, at: impact.at.clone(), dir, outcome: "wounded" });
        w.events.next({ key: "npc-hit", npcKey, part, clip });
      },
      get(npcKey) {
        const npc = state.npc[npcKey];
        if (npc === undefined) {
          throw Error(`npc "${npcKey}" does not exist`);
        }
        return npc;
      },
      getClosestPoly(targetPos, accuracy = 0.005, queryFilter = ANY_QUERY_FILTER) {
        const targetTuple = helper.groundPointToTuple(helper.parseGroundPoint(targetPos));
        const { halfExtents, distance } = closestPolyByAccuracy[accuracy];
        const result = findNearestPoly(
          createFindNearestPolyResult(),
          w.nav.navMesh,
          targetTuple,
          halfExtents,
          queryFilter,
        );
        if (result.success === true) {
          // 🔔 force fail when XZ distance exceeds half extent
          const dist = Math.hypot(result.position[0] - targetTuple[0], result.position[2] - targetTuple[2]);
          result.success = dist <= distance;
        }
        return result;
      },
      findSkinKey(prefix = state.defaultSkinKey) {
        const keys = state.skin.entries.map((entry) => entry.key);
        // an exact key first, else `medic-1` could give `medic-10`
        return keys.find((key) => key === prefix) ?? keys.find((key) => key.startsWith(prefix)) ?? state.defaultSkinKey;
      },
      setBreathTune(partial) {
        Object.assign(state.breathTune, partial);
        getWorldStore(w.key).patch({ breathTune: { ...state.breathTune } });
      },
      getSkinIndexBySkinKey(skinKey) {
        return state.skin.entries.findIndex((entry) => entry.key === skinKey);
      },
      getSkinKeyBySkinIndex(skinIndex) {
        return state.skin.entries[skinIndex]?.key ?? null;
      },
      getSkinMeta(skinKey: string) {
        return state.skin.manifest.byKey[skinKey]?.meta ?? {};
      },
      hasDoMeta(meta) {
        return typeof meta.do === "string" || (meta.obstacle === true && Array.isArray(meta.decorIds));
      },
      idleYieldsToIdle(npc, other) {
        const [a, b] = [npc.last.idleTime, other.last.idleTime];
        return a === b ? npc.key > other.key : a > b;
      },
      inDoorArea(point) {
        const poly = state.getClosestPoly(point, 0.1);
        return poly.success === true && isDoorAreaId(getNodeByRef(w.nav.navMesh, poly.nodeRef).area);
      },
      nextTick() {
        return new Promise<void>((resolve) => state.tickResolvers.push(resolve));
      },
      onTick(delta) {
        // in lockstep, a redraw whilst paused moves no one: the crowd parts those touching whatever `delta` is
        const redraw = w.gameTime.step !== null && w.disabled === true;
        if (w.client === false && redraw === false) crowdApi.update(state.crowd, w.nav.navMesh, delta);
        const { positions } = state.physics;
        const worldSeconds = w.gameTime.now();
        state.gameSecsNode.value = worldSeconds;

        /** Those held, ticked after their holders, whose place and clip they take — see `tickHeld` */
        let held: undefined | Npc[];
        for (const npc of Object.values(state.npc)) {
          if (npc.anim.attack.pair?.role === "victim") {
            (held ??= []).push(npc);
            continue;
          }
          npc.anim.tick(delta);
          if (import.meta.env.DEV) warnThroughObstacle(w, npc);

          if (npc.agentId === null) {
            // a corpse's physics body goes where it lies, so a doorway it lies in is not clear, and stays open
            if (npc.anim.fall != null) state.pushBody(npc, fallLead(npc));
            continue;
          }

          const agent = state.crowd.agents[npc.agentId];
          const { crawl } = npc.anim;
          if (npc.anim.inCrawl === true || crawl.pending === true) tickCrawlMode(npc, delta);
          if (npc.leans != null) state.syncWallAhead(npc); // turning or pinned too, for `tickLean`
          if (npc.hardPinned === true) {
            agent.updateFlags = 0; // neither steered nor separated: see `setHardPin`
            // back from where the crowd's collisions pushed them, so a walker gives way instead
            agent.position[0] = npc.position.x;
            agent.position[2] = npc.position.z;
            if (npc.isMoving() === true) npc.setHardPin(true); // a walk begun whilst pinned ends at once
            coverRising(npc.anim);
            npc.anim.speed = 0;
            // moved by hand, e.g. stumbling, their body follows into a doorway's sensor
            state.pushBody(npc);
            continue;
          }
          // ignore obstacles when nearly arrived to avoid slow-down near nav-edges
          const arriving = npc.via == null && crowdApi.isAgentAtTarget(state.crowd, npc.agentId, agent.radius * 2);
          agent.updateFlags = arriving === true ? arrivingUpdateFlags : movingUpdateFlags;
          agent.obstacleAvoidanceQuery.fold = state.fold;

          npc.position.x = agent.position[0];
          npc.position.z = agent.position[2];
          const [vx, , vz] = agent.velocity;
          const speed = Math.hypot(vx, vz);
          // paces the gait, after arriving too whilst it fades out
          // moving, by their headway: the navmesh's edges and the crowd's pushes hold back some of `speed`
          const moving = npc.isMoving();
          npc.anim.speed = moving === true ? Math.min(speed, updateHeadway(npc, worldSeconds)) : speed;

          if (npc.isLooking() === true) {
            continue;
          }

          state.lowerNearWalls(npc); // half crouched, a wall close ahead

          if (!moving) {
            if (speed < 0.05) {
              // cannot immediately else walk -> idle slides
              agent.maxAcceleration = agentConfig.maxAcceleration.idleSeparating;
            }
            state.repinPushed(npc, worldSeconds);
            // whatever their speed: pressed against another, the crowd's push never settles
            state.updateIdleOverlap(npc, delta);
            continue;
          }

          // their facing, for the next tick: turning as fast as they walk, and not at all when
          // creeping — a stuck npc's velocity swings about, and turning to face each swing looks
          // like a jerk
          npc.anim.face.rate =
            speed > 0.05 && npc.anim.strafe.on !== true ? Math.min(1, speed / agentConfig.maxSpeed.walk) : 0; // strafing holds it
          const [dvx, , dvz] = agent.desiredVelocity;
          // pushed back against their way, e.g. by a walker met head-on, they keep their facing
          if (speed > 0.05 && vx * dvx + vz * dvz >= 0) {
            const along = Math.atan2(vx, vz);
            /** Their way, else where they go */
            const way = Math.hypot(dvx, dvz) > 0.05 ? Math.atan2(dvx, dvz) : along;
            const max = npcConfig.angle.swerveFace;
            const off = THREE.MathUtils.clamp(deltaAngle(way, along), -max, max);
            // backing away they face whence they go
            npc.anim.face.target = way + off + (npc.anim.backwards === true ? 0 : Math.PI);
          }

          const { via } = npc;
          if (via != null && pastVia(npc, via)) {
            crowdApi.requestMoveTarget(state.crowd, npc.agentId, via.on.ref, via.on.position);
            npc.endVia();
          }

          const [tx, , tz] = agent.targetPosition;
          const targetDist = Math.hypot(tx - npc.position.x, tz - npc.position.z);
          const stuck = updateStuck(npc, delta, worldSeconds, targetDist);
          if (import.meta.env.DEV && stuck === "still") console.warn(`[on the spot] ${npc.key}: stuck walking`);

          if (npc.anim.fast === true) {
            // to arrive they walk in — see `walkIn`; gliding through, they keep running
            const { walkIn } = agentConfig;
            const t =
              npc.anim.arrive === true && npc.via == null ? (targetDist - walkIn.to) / (walkIn.from - walkIn.to) : 1;
            // strafing, as fast as this heading allows
            const strafing = npc.anim.strafe.shown === true;
            const walk = strafing ? npc.anim.strafe.top.walk : npc.anim.walkSpeed();
            const run = strafing ? npc.anim.strafe.top.run : npc.anim.runSpeed();
            agent.maxSpeed = (walk + (run - walk) * Math.max(0, Math.min(1, t))) * npc.anim.arriveScale();
          } else if (npc.anim.exact === true && npc.anim.strafe.on === false) {
            agent.maxSpeed = npc.anim.maxSpeedFor() * npc.anim.arriveScale();
          }

          // circling is stuck when another npc stands on the target — see `docs/npc-debug-notes.md`
          if (stuck === "still" || (stuck === "circling" && isTargetOccupied(agent, state.crowd))) {
            npc.rejectAll(new Error("stuck"));
          } else if (hasArrived(npc, state.crowd, arriving === true, speed, worldSeconds)) {
            // arrived
            npc.anim.startIdle();
            state.postCrowdTickEvents.push({ key: "stopped-moving", npcKey: npc.key });
          }

          state.pushBody(npc);
        }

        for (const npc of held ?? []) {
          npc.anim.tick(delta);
          state.pushBody(npc); // their doorways and rooms follow
        }

        // idle ones with boxes too, as they may turn
        for (const npc of Object.values(state.npc)) {
          if (!state.postedBodies.has(npc.bodyUid) && state.boxKindsOf(npc) !== 0) state.pushBody(npc);
        }

        if (positions.length > 0) {
          w.physics.postPositions(positions);
          positions.length = 0;
          state.postedBodies.clear();
        }

        for (const event of state.postCrowdTickEvents) w.events.next(event);
        state.postCrowdTickEvents.length = 0;
        for (const resolve of state.tickResolvers) resolve();
        state.tickResolvers.length = 0;
      },
      placeNpcAt(npc, closePolyResult, override) {
        const groundPoint = helper.parseGroundPoint(override ?? closePolyResult.position);

        if (w.client === true) {
          // mirror npcs get no crowd agent or physics body — the server world drives them
          state.removeAgents([npc], { keepPhysics: true });
          npc.position.x = groundPoint.x;
          npc.position.z = groundPoint.y;
          return;
        }

        if (!closePolyResult.success) {
          // do not throw in case of hot reload with changing geometry
          state.removeAgents([npc]);
          npc.position.x = groundPoint.x;
          npc.position.z = groundPoint.y;
          return;
        }

        if (npc.agentId !== null) {
          // - must remove agent so can teleport without issues
          // - re-adding changes the npc.agentId ATOW
          state.removeAgents([npc], { keepPhysics: true });
        } else {
          state.addBody(npc, helper.groundPointToVector3(groundPoint));
        }

        npc.agentId = crowdApi.addAgent(state.crowd, w.nav.navMesh, helper.groundPointToTuple(groundPoint), {
          ...getAgentParams(),
          radius: npc.agentRadius ?? npcDims.agentRadius, // undefined on an npc from before hmr
        });
        state.byAgentId[npc.agentId] = npc;
        npc.agent = state.crowd.agents[npc.agentId];
        npc.agent.crowdless = npc.crowdless === true; // a new agent, e.g. teleported: undefined before hmr

        npc.pinTo(closePolyResult, groundPoint);

        // might have spawned into a sensor
        state.pushBody(npc, groundPoint);
        // } else if (type === "navigable") {
        //   throw Error("not placable");
      },
      removeAgents(npcs, { keepPhysics = false } = {}) {
        for (const npc of npcs) {
          if (npc.agentId === null) continue;
          crowdApi.removeAgent(state.crowd, npc.agentId);
          delete state.byAgentId[npc.agentId];
          npc.agentId = null;
          npc.agent = null;
        }

        if (keepPhysics === true) return;

        for (const npc of npcs) {
          removeCorpseCollider(npc.anim);
          state.bodies.delete(npc.key);
        }
        // physics worker will fire exit colliders
        w.physics.worker.postMessage({
          type: "remove-physics-bodies",
          bodyKeys: npcs.map((npc) => npcToBodyKey(npc.key)),
        } satisfies WW.MsgToWorker);
      },
      rawSpawn(opts) {
        let npc = w.n[opts.npcKey];
        // a respawn undoes death and hurt at once
        if (npc?.anim.hurt != null) npc.anim.setHurt(null, undefined, { snap: true });
        npc?.reviveFx?.();

        // a doable's own point, not where it was picked: one on the navmesh keeps their agent
        const closePolyResult =
          opts.closePolyResult ?? state.getClosestPoly(opts.doResult?.meta.groundPoint ?? opts.groundPoint);
        const positionY = opts.doResult?.meta.y ?? 0;
        const rotationY = state.determineSpawnedAngle({
          groundPoint: opts.groundPoint,
          meta: opts.doResult.meta ?? emptyMeta,
          angle: opts.angle,
          facing: opts.facing,
          npc,
        });

        if (!npc) {
          const { compactPickIdsAt } = npcSpawnConfig;
          if (state.nextPickId > compactPickIdsAt && Object.keys(state.npc).length < compactPickIdsAt) {
            state.compactPickIds();
          }

          const { geometry, graph, skinnedMesh } = state.buildNpcMesh();
          skinnedMesh.rotation.y = rotationY;

          npc = state.createNpc({
            key: opts.npcKey,
            geometry,
            graph,
            pickId: state.nextPickId++,
            position: helper.groundPointToVector3(opts.groundPoint).setY(positionY),
            rotation: skinnedMesh.rotation,
            skinnedMesh,
            skinIndex: state.getSkinIndexBySkinKey(opts.as ?? state.defaultSkinKey),
          });
        }

        const decorKey = opts.doResult?.meta.decorKey;
        if (typeof decorKey === "string") {
          const overrideGroundPoint = opts.doResult.meta.groundPoint;
          state.placeNpcAt(npc, closePolyResult, overrideGroundPoint);
          npc.anim.idleClip = npc.clips[metaToIdleAnimationClipKey(opts.doResult.meta)];
          state.setNpcDo(opts.npcKey, decorKey);
        } else {
          const overrideGroundPoint =
            opts.groundPoint.meta?.npcKey === opts.npcKey ? helper.parseGroundPoint(npc.position) : undefined;
          state.placeNpcAt(npc, closePolyResult, overrideGroundPoint);
          npc.anim.idleClip = npc.clips[defaultIdleAnimationClipKey]; // their skin's, if it has one
          state.setNpcDo(opts.npcKey, null);
        }

        // for respawn
        npc.position.setY(positionY);
        npc.rotation.y = rotationY;
        npc.anim.face.rate = 0;
        // a spawn is a rest: else a look made on the move turns them where they land e.g. in bed
        if (npc.anim.face.aim?.untilRest === true) npc.anim.face.aim = null;

        return npc;
      },
      loadLazyClips() {
        const { gltf } = state;
        if (gltf === null || state.lazyClipsSuppressed) return Promise.resolve();
        if (state.lazyClipsFor === gltf) return state.lazyClipsLoading ?? Promise.resolve();
        state.lazyClipsFor = gltf;
        return (state.lazyClipsLoading = (async () => {
          try {
            // DEV's gltf has them, held back from `clips` so they load as in production
            const dev = getModelUrl() === url.currentGltf;
            const { animations } = await (dev ? gltf : new GLTFLoader().loadAsync(devCacheBust(url.currentLazyGlb)));
            if (state.gltf !== gltf || state.lazyClipsFor !== gltf) return; // a newer model, or suppressed
            const clips = {} as Record<AnimationClipKey, THREE.AnimationClip>;
            for (const clip of animations) if (isLazyClip(clip.name)) clips[clip.name as AnimationClipKey] = clip;
            for (const [key, from] of entries(mirroredClips))
              if (from !== undefined && from in clips) clips[key] = mirrorClip(clips[from], key, gltf.scene);
            Object.assign(state.clips, clips);
            Object.assign(state.headYByPose, headYByPoseOf(gltf.scene, clips));
            state.resyncSkinClips();
          } catch (e) {
            state.lazyClipsFor = null;
            console.error("[NPCs] current-lazy.glb failed to load", e);
          }
        })());
      },
      repinPushed({ agent, agentId, last }, now) {
        if (agentId === null || agent?.targetRef == null || now - last.idleTime < npcConfig.time.rest) return;
        if (agent.maxSpeed === 0) return; // about to walk: their target is where to
        const { corridor, position: at, targetPosition: pin } = agent;
        if (Math.max(Math.abs(pin[0] - at[0]), Math.abs(pin[2] - at[2])) > npcConfig.dist.repin)
          crowdApi.requestMoveTarget(state.crowd, agentId, corridor.path[0], at);
      },
      resyncSkinClips() {
        const fade = w.disabled ? 0 : defaultFadeSecs; // a fade never moves whilst paused
        for (const npc of Object.values(state.npc)) {
          const prev = npc.clips;
          npc.syncSkinClips();
          if (npc.group === null || npc.clips[npc.anim.pose] === prev[npc.anim.pose]) {
            if (npc.clips !== prev) w.events.next({ key: "npc-posed", npcKey: npc.key }); // e.g. now leaning
            continue;
          }
          // `setPose` fades out only clips of their new set
          const kept = new Set(Object.values(npc.clips));
          for (const clip of Object.values(prev)) {
            const action = kept.has(clip) ? null : npc.anim.mixer.existingAction(clip);
            if (action === null) continue;
            if (fade === 0) action.stop();
            else action.fadeOut(fade);
          }
          npc.anim.setPose(npc.anim.pose, { fade, force: true });
          npc.anim.poseNow();
        }
        w.r3f?.invalidate();
      },
      suppressLazyClips(suppressed) {
        state.lazyClipsSuppressed = suppressed;
        if (suppressed === false) return void state.loadLazyClips();
        state.lazyClipsFor = null;
        state.lazyClipsLoading = null;
        for (const key of keys(state.clips)) if (isLazyClip(key)) state.clips[key] = emptyAnimationClip;
        state.resyncSkinClips();
      },
      liftBunkLabels() {
        const lies = Object.values(w.decor.byKey).filter(
          (d): d is Geomorph.DecorPoint => d.type === "point" && d.meta.do === "lie",
        );
        const { labelHalfHeight } = npcMaterialConfig;
        const floors = new Map<string, number>();
        for (const npc of Object.values(state.npc)) {
          const decorKey = state.npcToDoable[npc.key];
          const at = typeof decorKey === "string" ? w.decor.byKey[decorKey] : undefined;
          // the lie point straight above theirs, i.e. a top bunk
          const above =
            at?.type === "point" && at.meta.do === "lie"
              ? lies
                  .filter((d) => d.meta.y > at.meta.y && Math.hypot(d.x - at.x, d.y - at.y) < sameBunkMetres)
                  .sort((a, b) => a.meta.y - b.meta.y)[0]
              : undefined;
          if (above === undefined) continue;
          // theirs just above the bunk, and its occupant's above that: the labels in the order of the bunks
          const floor = above.meta.y + bunkLabelClearMetres;
          floors.set(npc.key, floor);
          const occupant = state.doableToNpc[above.key] ?? null;
          if (occupant !== null) floors.set(occupant, floor + 2 * labelHalfHeight + labelGapMetres);
        }
        for (const npc of Object.values(state.npc)) npc.setLabelFloor?.(floors.get(npc.key) ?? null);
      },
      setNpcDo(npcKey, decorKey) {
        const currentDecorKey = state.npcToDoable[npcKey];
        if (typeof currentDecorKey === "string") {
          state.doableToNpc[currentDecorKey] = null;
        }
        if (typeof decorKey === "string") {
          state.doableToNpc[decorKey] = npcKey;
        }
        state.npcToDoable[npcKey] = decorKey;
        const npc = state.npc[npcKey];
        npc?.setHardPin(decorKey !== null); // at a doable on the navmesh, they keep their place
        const left = typeof currentDecorKey === "string" ? w.decor.byKey[currentDecorKey] : undefined;
        if (npc && decorKey === null && left) leaveDoableIdle(npc, left.meta); // e.g. walking off a shower
        w.events.next({ key: "npc-do", npcKey, decorKey });
        // only a bed, left or taken, can change whose label clears a bunk
        const isBed = (key: unknown) => typeof key === "string" && w.decor.byKey[key]?.meta.do === "lie";
        if (isBed(currentDecorKey) || isBed(decorKey)) state.liftBunkLabels();
      },
      resetMaterials(npc) {
        const mat = state.createMaterials(npc.pickId, npc.skinIndex);
        mat.npcLit.value = npc.lit === true ? 1 : 0;
        mat.dotScreen.value = npc.dotScreen?.value ?? 0; // undefined on an npc from before hmr
        mat.stipple.value = npc.stipple?.value ?? 0;
        mat.rise.value = npc.rise?.value ?? 0;
        mat.solid.value = npc.solid?.value ?? 0;
        mat.down.value = npc.down?.value ?? 0;
        mat.outlineLight.value = npc.outlineLight?.value ?? 0;
        mat.roomLit.value = npc.roomLit?.value ?? 0;
        mat.roomSlot.value = npc.roomSlot.value; // fresh uniforms, but they stand where they did
        mat.labelYShiftUniform.value = npc.labelYShiftUniform.value; // ...and their label sits where it did
        if (npc.labelXZUniform !== undefined) mat.labelXZUniform.value.copy(npc.labelXZUniform.value); // undefined from before hmr
        mat.labelRectUniform.value.copy(npc.labelRectUniform.value);
        mat.eyesUniform.value = npc.eyesUniform.value;
        mat.fxKind.value = npc.fxKind?.value ?? 0; // undefined on an npc from before hmr
        mat.fxAmount.value = npc.fxAmount?.value ?? 1;
        mat.fxDitherSkin.value = npc.fxDitherSkin?.value ?? 0;
        if (npc.fxOrigin !== undefined) mat.fxOrigin.value.copy(npc.fxOrigin.value);
        if (npc.markUniforms !== undefined) {
          const { under, over, layers } = npc.markUniforms; // undefined from before hmr
          mat.markUniforms.under.value.copy(under.value);
          mat.markUniforms.over.value.copy(over.value);
          mat.markUniforms.layers.value.copy(layers.value);
        }
        Object.assign(npc, mat);
        npc.syncSkinPatches?.(); // fresh uniforms, but their patches stay
        npc.epochMs = Date.now(); // invalidate React.Memo
      },
      async spawn({ npcKey, at, as: skinPrefix, angle, facing, dead = false }) {
        // NOT resolved when none is given: `findSkinKey` would give the default, and a respawn re-dress them in it
        const as = skinPrefix === undefined ? undefined : state.findSkinKey(skinPrefix);
        if (typeof npcKey !== "string" || !npcSpawnConfig.keyPattern.test(npcKey)) {
          throw Error(`opts.npcKey must match: ${npcSpawnConfig.keyPattern}`);
        }
        if (!at) {
          throw Error("opts.at must exist");
        }
        if (typeof dead === "string" && !(dead in state.clips)) {
          throw Error(`opts.dead: unknown clip: ${dead}`);
        }

        const groundAt = helper.parseGroundPoint(at);

        // test early to avoid creating unspawnable npc
        const { doResult, error, gmRoomId, ...check } = state.spawnCheck(at, npcKey);
        let { closePolyResult } = check;
        if (error === "not placable" && dead !== false && closePolyResult !== undefined) {
          // a corpse lies where it is put, out of the crowd
          closePolyResult = { ...closePolyResult, success: false, position: helper.groundPointToTuple(groundAt) };
        } else if (error !== null) throw Error(error);
        if (gmRoomId === null) throw Error("must be in some room");

        const playerExisted = w.player.exists();

        const npc = state.rawSpawn({ npcKey, doResult, groundPoint: groundAt, angle, as, closePolyResult, facing });
        Object.assign(npc.last, { idleTime: w.gameTime.now(), overlapAt: null }); // at rest from now, e.g. for `idleYieldsToIdle`

        w.shadows?.onTick(); // ensure shadow visible even when paused
        w.rings?.onTick();

        if (npc.spawns++ === 0) {
          await new Promise<string>((resolve) => {
            npc.resolve.spawn = resolve; // the mount shows the idle — see `groupRef`
            state.update();
          });
        } else {
          if (as) npc.setSkin(as);
          npc.anim.snapStill(); // else a walk cut short fades out here, its feet held where it stopped
          w.view.forceUpdate(0.01);
        }
        if (dead !== false) npc.anim.restoreDead(dead === true ? undefined : (dead as AnimationClipKey));

        if (!playerExisted && w.client === false) {
          w.player.assign(npcKey);
          await w.player.ensure();
        }

        w.events.next({ key: "spawned", npcKey, gmRoomId, spawns: npc.spawns });
      },
      spawnCheck(at, npcKey) {
        const groundAt = helper.parseGroundPoint(at);
        const doResult = state.findFreeDoMeta(at.meta ?? {}, npcKey, groundAt);
        const closePolyResult = doResult.type === "none" ? state.getClosestPoly(groundAt, 0.5) : undefined;
        const gmRoomId = closePolyResult ? w.findRoomContaining(at, true) : helper.maybeGmRoomId(doResult.meta);
        /** Off the navmesh, or its nearest point lies across a wall */
        const offMesh =
          closePolyResult !== undefined &&
          (!closePolyResult.success || w.findRoomContaining(closePolyResult.position, true)?.grKey !== gmRoomId?.grKey);
        const error =
          doResult.type === "occupied"
            ? "occupied"
            : offMesh
              ? "not placable"
              : gmRoomId
                ? null
                : "must be in some room";
        return { closePolyResult, doResult, error, gmRoomId };
      },
      setAmbient(next, sameRoom) {
        state.ambientNode.value = next;
        state.sameRoomNode.value = sameRoom;
        w.r3f?.invalidate();
      },
      setBrightness(next) {
        state.dimNode.value = next;
        w.r3f?.invalidate(); // a uniform write draws nothing by itself, the frameloop being on demand
      },
      syncCorpseColliders() {
        for (const npc of Object.values(state.npc)) {
          const body = npc.anim.fall?.body;
          if (body != null) w.physics.worker.postMessage(corpseCollider(npc.key, body));
        }
      },
      boxKindsOf(npc) {
        return npc.agentId === null ? 0 : (state.boxes.get(npc.key) ?? 0);
      },
      boxesAhead(npc) {
        const [kinds, running] = [state.boxKindsOf(npc), npc.anim.moving && npc.anim.fast];
        return npcBoxKinds.flatMap((kind, i) => {
          if ((kinds & (1 << i)) === 0) return [];
          const { from, to, side, runAhead } = npcBoxDims[kind];
          const facing = kind === "heed" ? state.headingOf(npc) : npc.rotation.y;
          return [{ kind, from, to: running ? to + runAhead : to, side, facing }];
        });
      },
      headingOf(npc) {
        const [vx, , vz] = npc.agent?.desiredVelocity ?? [0, 0, 0];
        return npc.anim.moving && Math.hypot(vx, vz) > 0.05 ? Math.atan2(-vx, -vz) : npc.rotation.y;
      },
      pushBody(npc, at) {
        const { x, z } = npc.position;
        const kinds = state.boxKindsOf(npc);
        const bits = kinds !== 0 && npc.anim.moving && npc.anim.fast ? kinds | runningBoxBit : kinds;
        const heading = kinds === 0 ? 0 : state.headingOf(npc);
        state.physics.positions.push(npc.bodyUid, at?.x ?? x, 0, at?.y ?? z, npc.rotation.y, heading, bits);
        state.postedBodies.add(npc.bodyUid);
      },
      lowerFor(npc) {
        if (npc.anim.crouchLevel !== 1 && !state.loweredFor.has(npc.key)) return;
        if (wallRestOf(npc) !== undefined) return; // a crouch would end their lean
        npc.anim.requestCrouch(2);
        state.loweredFor.set(npc.key, w.gameTime.now());
      },
      lowerNearWalls(npc) {
        const { anim, key } = npc;
        // crouched half or stood by another since: no longer ours to undo
        if (anim.crouchLevel !== 2) state.loweredFor.delete(key);
        const lastSeen = state.loweredFor.get(key);
        if ((lastSeen === undefined && anim.crouchLevel !== 1) || wallRestOf(npc) !== undefined) return;
        const now = w.gameTime.now();
        if (state.wallAhead(npc)) {
          anim.requestCrouch(2);
          state.loweredFor.set(key, lastSeen ?? -Infinity); // a wall holds them only whilst there
        } else if (lastSeen !== undefined && now - lastSeen > passerConfig.backSecs) {
          state.loweredFor.delete(key);
          anim.requestCrouch(1);
        }
      },
      whoStandsInBox(npc, kind) {
        if (npc.crowdless === true) return undefined;
        /** A half-crouched gun's underside. Whoever is lower, off what they are on, is in no one's way */
        const low = gunUnderside(npc, w.guns?.arms.get(npc.key), state.headYByPose.crouch_half * npc.heightScale);
        for (const otherKey of w.physics.boxHits.get(`${kind} ${npc.key}`) ?? noKeys) {
          const o = state.npc[otherKey];
          if (o === undefined || o.anim.dead === true || o.crowdless === true) continue; // the crowdless pass through
          if (o.bodyOver(o.position.y + low) !== null) return o;
        }
      },
      wallAhead(npc) {
        // raised, the arm's cast says what is ahead, so no ray is cast: low cover a half-crouched gun clears is none
        return w.guns?.wallAhead(npc, passerConfig.wallRoom) ?? state.roomAheadOf(npc) < passerConfig.wallRoom;
      },
      roomAheadOf(npc) {
        const { wallCast, wallSecs, wallMoved, wallTurned } = passerConfig;
        const { key, nodeRef, point, rotation } = npc;
        if (nodeRef === null) return Infinity;
        const now = w.gameTime.now();
        /** Doors near them open now: one closing (or opening) makes them cast again at once */
        let doors = 0;
        for (const gdKey of w.e.npcToDoors[key]?.nearby ?? []) if (w.door.byKey[gdKey]?.open === true) doors++;
        const cast = state.wallCasts.get(key);
        const still =
          cast?.room !== undefined && // unset before hmr
          cast.doors === doors &&
          (now - cast.at < wallSecs ||
            (Math.hypot(point.x - cast.x, point.y - cast.y) < wallMoved &&
              Math.abs(deltaAngle(cast.ry, rotation.y)) < wallTurned));
        if (still === true) return cast.room;
        const facing = { x: -Math.sin(rotation.y), y: -Math.cos(rotation.y) };
        const { room } = npc.roomAhead(point, nodeRef, wallCast, facing, facing, npc.openDoorsFilter);
        const next = { x: point.x, y: point.y, ry: rotation.y, at: now, doors, room };
        if (cast === undefined) state.wallCasts.set(key, next);
        else Object.assign(cast, next);
        return room;
      },
      syncWallAhead(npc) {
        const { leans } = npc;
        if (leans !== null && state.roomAheadOf(npc) < uprightConfig.wallRoom * npc.heightScale) {
          leans.until = w.gameTime.now() + poseConfig.holdSecs;
        }
      },
      syncOutlineMask() {
        // a material mrt *replaces* the colour output unless the scene pass declares one too, so
        // this must follow `w.view.npcMaskMrt` exactly — see `WorldView.setupPostProcessing`, the
        // only caller. UNCONDITIONALLY, since it is also how a material compiled against the last
        // pipeline's pass is recompiled against this one's, and the node it holds is the same
        // object either way
        for (const npc of Object.values(state.npc)) {
          npc.material.mrtNode = w.view.npcMaskMrt === null ? null : npc.maskMrt;
          npc.material.needsUpdate = true;
        }
      },
      async turnBeforeMoving(npc, always = false) {
        if (npc.isMoving() === true || npc.anim.strafe.on === true) {
          return; // mid-path a turn reads as steering; strafing keeps their facing
        }

        const { agent } = npc;
        if (agent === null || (agent.neis.length === 0 && always === false)) {
          return; // only turn if there's an agent nearby
        }

        await state.nextTick(); // the crowd's quick search fills `agent.corners`
        const [corner] = agent.corners;
        if (corner === undefined) return;

        const at = { x: corner.position[0], y: corner.position[2] };
        if (npc.anim.backwards === true) {
          // backs onto it: faces the point opposite
          Object.assign(at, { x: 2 * npc.position.x - at.x, y: 2 * npc.position.z - at.y });
        }
        const target = geomService.getThreeRotationY(at.y - npc.position.z, at.x - npc.position.x);
        if (Math.abs(deltaAngle(npc.rotation.y, target)) > npcConfig.angle.turnBeforeMove) {
          await npc.look({ at });
        }
      },
      async untilLazyClips() {
        if (state.lazyClipsSuppressed) throw Error("lazy clips suppressed");
        await state.loadLazyClips();
        if (state.gltf === null || state.lazyClipsFor !== state.gltf) throw Error("lazy clips failed to load");
      },
      updateIdleOverlap(npc, delta) {
        const { last } = npc;
        const { overlap } = npcConfig.dist;
        const other =
          // Alone, as most are, it allocates nothing. Fading, e.g. off a doable, a shuffle would cut them short
          npc.agent?.neis.length === 0 || npc.isFading() === true
            ? undefined
            : w.npc.near
                .beside(npc.key, overlap)
                .find((x) => x.npc.isMoving() === false && state.idleYieldsToIdle(npc, x.npc));
        if (other === undefined) {
          last.overlapAccum = 0; // not `Object.assign`, which allocates each tick
          last.overlapAt = null;
          return;
        }
        // once per spell, unless they have since moved away
        if (last.overlapAt !== null && npc.distanceTo(last.overlapAt) < overlap) return;
        if ((last.overlapAccum += delta) < npcConfig.time.overlapDuration) return;
        Object.assign(last, { overlapAccum: 0, overlapAt: npc.point });
        state.postCrowdTickEvents.push({ key: "npc-overlap", npcKey: npc.key, otherKey: other.npc.key });
      },
      warmCrowd() {
        if (w.client === true) return; // clients never path-find
        const rooms = w.gmRoomGraph.nodesArray.filter((node) => node.type === "room");
        if (rooms.length < 2 || Object.keys(state.crowd.agents).length > 0) {
          return;
        }

        const from = state.getClosestPoly(rooms[0].astar.centroid, 0.5);
        const to = state.getClosestPoly(rooms[rooms.length - 1].astar.centroid, 0.5);
        if (from.success === false || to.success === false) {
          return;
        }

        const agentId = crowdApi.addAgent(state.crowd, w.nav.navMesh, from.position, getAgentParams());
        crowdApi.requestMoveTarget(state.crowd, agentId, to.nodeRef, to.position);
        // enough updates to carry the search through its quick pass and into the sliced one, which
        // is where the cost lives
        for (let i = 0; i < crowdConfig.warmTicks; i++) {
          crowdApi.update(state.crowd, w.nav.navMesh, 1 / 60);
        }
        crowdApi.removeAgent(state.crowd, agentId);
      },
    }),
    { reset: { config: true } },
  );

  w.npc = state;
  w.n = state.npc;
  state.near = useNearbyNpcs(w);

  const queryData =
    useQuery({
      // the shareable half — gltf, sheet images, manifest — one query for every world. The
      // per-world half (drawing skins into `w.texSkin`, slices into `w.texSkinSlices`) lives in the memo below.
      // The epoch changes the key on the post-HMR re-render, so the refetch runs the NEW queryFn
      queryKey: ["skins-and-gltf", import.meta.hot?.data.__NPCS_HMR_EPOCH__ ?? 0],
      queryFn: async () => {
        const cacheBust = getDevCacheBustQueryParam();
        const [gltf, skinManifest] = await Promise.all([
          // busted too, so a devtools reset reloads the model — it is self-contained
          new GLTFLoader().loadAsync(devCacheBust(getModelUrl())).then((gltf) => (splitVictimClips(gltf), gltf)),
          fetch(`/skin/manifest.json${cacheBust}`).then(async (r) => AssetsSkinManifestSchema.parse(await r.json())),
        ]);
        const sheetImages = loadSkinSheetsEach(w.sheets, skinManifest, cacheBust);
        await sheetImages[0]; // the skins worn at boot: nothing waits for the rest
        const sliceImages = await loadSkinSliceSheets(w.sheets, skinManifest, cacheBust, sheetImages);
        return { gltf, sheetImages, sliceImages, skinManifest };
      },
      enabled: !!w.sheets,
      gcTime: 0,
    }).data ?? null;

  useMemo(() => {
    // draw the skins into THIS world's texture array
    if (!queryData) return;
    const { width: tw, height: th } = w.texSkin.opts;
    const { ct } = w.texSkin;
    ct.imageSmoothingEnabled = false;
    const skins = Object.values(w.sheets.skin);
    /** Each skin of one sheet into its layer, else a black body whilst its sheet loads */
    const drawSheet = (sheetId: number, image: CanvasImageSource | null) =>
      skins.forEach(({ sheetId: id, rect }, i) => {
        if (id !== sheetId) return;
        ct.clearRect(0, 0, tw, th);
        if (image === null) drawLoadingSkin(ct, tw, th);
        else ct.drawImage(image, rect.x, rect.y, rect.width, rect.height, 0, 0, tw, th);
        w.texSkin.updateIndex(i);
      });
    const drawn = state.drawnSheets.get(w.texSkin) ?? new Set<number>();
    state.drawnSheets.set(w.texSkin, drawn);
    queryData.sheetImages.forEach((loading, sheetId) => {
      if (sheetId > 0 && !drawn.has(sheetId)) drawSheet(sheetId, null);
      loading.then((image) => {
        drawSheet(sheetId, image);
        drawn.add(sheetId);
      });
    });

    // ...and each skin's slices into its layer of the slices' — see `docs/skin-slices.md`
    const { cell } = skinSliceDims;
    /** The array's own layers, as a hot reload keeps the array made with an older `maxSkins` */
    const maxSkins = w.texSkinSlices.opts.numTextures;
    const sliceCt = w.texSkinSlices.ct;
    sliceCt.imageSmoothingEnabled = false;
    Object.values(w.sheets.skin).forEach(({ key }, i) => {
      if (i >= maxSkins) return console.warn(`${key}: no slices, beyond ${maxSkins} skins`);
      const entry = w.sheets.skinSlices[key];
      sliceCt.clearRect(0, 0, cell, cell);
      if (entry !== undefined) {
        const { x, y, width, height } = entry.rect;
        sliceCt.drawImage(queryData.sliceImages[entry.sheetId], x, y, width, height, 0, 0, cell, cell);
      }
      w.texSkinSlices.updateIndex(i);
    });
  }, [queryData]);

  useMemo(() => {
    state.configureCrowd();

    if (!queryData) return;

    state.gltf = queryData.gltf;

    const anims = queryData.gltf.animations.filter(({ name }) => !isLazyClip(name)); // see `loadLazyClips`
    const clips = mapValues(
      fromAnimationClipKey,
      (_, clipName) => anims.find((c) => c.name === clipName) ?? emptyAnimationClip,
    );
    // every clip of the glTF too: one new to it plays after a refetch, before its key reaches this module
    for (const anim of anims) (clips as Record<string, THREE.AnimationClip>)[anim.name] ??= anim;
    for (const [key, from] of entries(mirroredClips))
      if (from !== undefined) clips[key] = mirrorClip(clips[from], key, queryData.gltf.scene);
    // only their bend from rest, added over any gait
    for (const key of ["duck", "squeeze_left", "squeeze_right"] as const)
      clips[key] = THREE.AnimationUtils.makeClipAdditive(clips[key].clone());
    const pairedClips = keys(clips).map((clipName) => [state.clips[clipName], clips[clipName]] as const);
    Object.assign(state.clips, clips);
    state.headYByPose = headYByPoseOf(queryData.gltf.scene, clips);
    Object.assign(state, footprintsOf(queryData.gltf.scene, clips));

    const staleClips = pairedClips.flatMap(([oldClip, clip]) =>
      oldClip === clip || oldClip === undefined ? [] : [oldClip],
    );
    /** on new clips show the pose afresh: carrying each old action over revives one caught fading out */
    for (const npc of Object.values(state.npc)) {
      npc.anim.moveClip = clips[clipKeyOf(npc.anim.moveClip)] ?? clips.walk;
      npc.anim.idleClip = clips[clipKeyOf(npc.anim.idleClip)] ?? clips[defaultIdleAnimationClipKey];
      npc.syncSkinClips?.(); // their skin's clips, from the new ones
      if (staleClips.length === 0 || npc.group === null) continue; // unmounted: the mount shows it
      const posed = staleClips.find((clip) => clip.name === npc.anim.pose);
      const { time = 0, paused = false, timeScale = 1 } = (posed && npc.anim.mixer.existingAction(posed)) ?? {};
      npc.anim.mixer.stopAllAction();
      for (const oldClip of staleClips) npc.anim.mixer.uncacheClip(oldClip);
      npc.anim.setPose(npc.anim.pose, { fade: 0, force: true });
      // where it was, e.g. a corpse held at the end of their fall, rather than played again
      const action = npc.anim.mixer.existingAction(clips[npc.anim.pose]);
      if (action !== null) Object.assign(action, { time, paused, timeScale });
      // at once: stopping left the bind pose, and no tick comes whilst paused
      npc.anim.poseNow();
    }

    // an added skin shifts the indices, so each npc keeps theirs by key
    const skinKeys = Object.values(state.npc).map((npc) => [npc, state.getSkinKeyBySkinIndex(npc.skinIndex)] as const);
    state.skin = { entries: Object.values(w.sheets.skin), manifest: queryData.skinManifest };
    for (const [i, { key }] of state.skin.entries.entries()) state.skinWorn.array[i] = wornBits(state.getSkinMeta(key));
    for (const [npc, skinKey] of skinKeys) {
      if (skinKey === null) continue;
      npc.setSkin(skinKey);
      npc.syncSkinClips?.(); // their skin's meta may have changed, its key not
      npc.syncSkinPatches?.(); // the skins' layers may have moved
    }
    w.setNextPending({ gltf: false, skins: false });
  }, [queryData]);

  w.r3fStore = useReactThreeFiberStore();
  if (import.meta.env.DEV) npcHot.npcs = () => Object.values(state.npc); // for a hot update React misses

  useEffect(
    () => void (import.meta.env.DEV && state.devHotReload()),
    // `const.npc`'s hmr gives a NEW object: without it the materials keep their baked numbers
    [queryData?.gltf, w.view.playerLight.uid, w.view.fadeRoomsFx.uid, npcMaterialConfig],
  );

  return (
    state.gltf &&
    Object.values(state.npc).map((npc) => <MemoNpcInstance key={npc.key} npc={npc} epochMs={npc.epochMs} />)
  );
}

export type AnimationClipKey = keyof typeof fromAnimationClipKey;

export type State = {
  clips: Record<AnimationClipKey, THREE.AnimationClip>;
  /** Metres of the head bone's pivot above an npc's feet, per pose at its start — see `Psi` */
  headYByPose: Record<AnimationClipKey, number>;
  /** Per fall clip, where its body lies and its head's path down, from the npc's feet as they faced — see `bodyFits` */
  footprints: Partial<Record<AnimationClipKey, Footprint>>;
  /** Per get-up clip, its head's path up, from their hips as they lay, in their frame — see `riseFrom` */
  riseHeads: Partial<Record<AnimationClipKey, Footprint["heads"]>>;
  /** Per get-up clip, where it stands them, from their hips as they lay, in their frame — see `riseFrom` */
  riseStands: Partial<Record<AnimationClipKey, Geom.VectJson>>;
  /** The bind pose and each body shape's positions, shared by every npc — see `setBodyShape` */
  shapeCache: Map<string, ShapedBody>;
  /** By npc key, the skin meta they were last reshaped by in `devHotReload`: an edited one reshapes its wearers alone */
  shapedBy: Map<string, string>;
  /** By skin texture array, the sheets drawn into it: drawn again, e.g. hot reloaded, none shows black whilst loading */
  drawnSheets: WeakMap<object, Set<number>>;
  /** Effects baked on first use, e.g. `decay` — see `NpcFxMaps` */
  fxMaps: NpcFxMaps;
  crowd: crowdApi.Crowd;
  /** Keys of npcs with a physics body: a physics rebuild restores just these */
  bodies: Set<string>;
  /** Whether walkers fold round whom they touch: jsh `sidestep` turns it off, making way itself (`docs/navcat.md`) */
  fold: boolean;
  /** The skin an npc wears unless given another */
  readonly defaultSkinKey: string;
  /** How the player breathes, persisted — see `setBreathTune` */
  breathTune: BreathTune;
  /** How much of their skin every npc keeps — see `setBrightness`, and `w.npcBrightness` behind it */
  dimNode: THREE.UniformNode<"float", number>;
  /** The least exposure an npc has, from `theme.npcs.ambient` — a light theme has no dark to stand in */
  ambientNode: THREE.UniformNode<"float", number>;
  /** The exposure added to those in the player's room, from `theme.npcs.sameRoom` */
  sameRoomNode: THREE.UniformNode<"float", number>;
  /** Seconds of game time, set each tick, so a shader animating by it holds whilst paused, e.g. flames, embers */
  gameSecsNode: THREE.UniformNode<"float", number>;
  /** Each 4px cell of the skin layout's part, shared by every npc material — see `skinCellPartIds` */
  skinCellParts: ReturnType<typeof uniformArray<"float">>;
  /** Each skin layer's worn parts, not flesh — see `wornBits` */
  skinWorn: ReturnType<typeof uniformArray<"float">>;
  /** The player's room slot, so those in it are lit more — see `syncNpcRoomSlots` and `NpcAnimation.tickRoomLit` */
  playerRoom: number;
  gltf: GLTF | null;
  /** DEV: hash of the gltf the npc meshes were built from — see `devHotReload` */
  gltfHash: number;
  /** The model whose lazy clips are loaded or loading — see `loadLazyClips` */
  lazyClipsFor: GLTF | null;
  /** DEV: whether lazy clips stay unloaded — see `suppressLazyClips` */
  lazyClipsSuppressed: boolean;
  /** The lazy clips' load under way or done, for the model `lazyClipsFor` — see `untilLazyClips` */
  lazyClipsLoading: null | Promise<void>;
  /** Whether this map's saved npcs are back. Until then a save would overwrite them with fewer — see `persistNpcs` */
  restored: boolean;
  skin: {
    manifest: AssetsSkinManifestType;
    entries: SkinSheetEntry[];
  };

  byAgentId: Record<string, Npc>;
  byPickId: Record<number, Npc>;
  /** `const.npc`'s tuning, for World hooks, which must not import it */
  config: typeof npcConfig;
  doableToNpc: { [decorKey: string]: string | null };
  /** Nearby-npc lookups */
  near: UseStateRef<import("./use-nearby-npcs").State>;
  nextPickId: number;
  npc: Record<string, Npc>;
  npcToDoable: { [npcKey: string]: string | null };
  /**
   * Relates `npcKey` to current room.
   */
  npcToRoom: Map<string, Geomorph.GmRoomId>;
  physics: { positions: number[] } & PhysicsBijection;
  /** Bodies in `physics.positions` this tick */
  postedBodies: Set<number>;
  postCrowdTickEvents: JshCli.Event[];
  /**
   * The "inverse" of npcToRoom i.e. `roomToNpc[gmId][roomId]` is a set of `npcKey`s
   */
  roomToNpcs: { [roomId: number]: Set<string> }[];
  /** Who is lowered for someone or a wall close ahead, by npcKey: when someone was last there, `-Infinity` if only a wall */
  loweredFor: Map<string, number>;
  /** By npcKey, a bit per box in front of them, ordered as `npcBoxKinds`, as jsh `dodgem` sets: none without */
  boxes: Map<string, number>;
  /** Each half crouched npc's last wall cast, by npcKey: where they stood and faced, when, doors near them open, and the wall */
  wallCasts: Map<string, { x: number; y: number; ry: number; at: number; doors: number; room: number }>;
  tickResolvers: (() => void)[];

  /** A fresh mesh cloned from `gltf`, with its own skeleton and the label quad merged in */
  /** Gives them a physics body, unless they have one */
  addBody(npc: Npc, position?: THREE.Vector3Like): void;
  buildNpcMesh(): Pick<NpcInit, "geometry" | "graph" | "skinnedMesh">;
  /** Leaves `npc` exactly where it is, at rest — a moving agent would otherwise slide on */
  clearMomentum(npc: Npc): void;
  configureCrowd(): void;
  /** Sets `ambientNode`'s and `sameRoomNode`'s values — called by `onChangeTheme` */
  setAmbient(next: number, sameRoom: number): void;
  /** Sets `dimNode`'s value — called by `WorldMenu`'s slider, never `.value` directly */
  setBrightness(next: number): void;
  /** Puts back corpses' sensors, e.g. once the physics world is rebuilt */
  syncCorpseColliders(): void;
  /** A bit per box in front of them the worker looks in, ordered as `npcBoxKinds`: `boxes`, none off the navmesh */
  boxKindsOf(npc: Npc): number;
  /** The way they are going, as `rotation.y`: else their facing, at rest. They may still be turning to it */
  headingOf(npc: Npc): number;
  /** Their boxes in front, each reaching its kind's `runAhead` further whilst they mean to run */
  boxesAhead(npc: Npc): (BoxAhead & { kind: NpcBoxKinds })[];
  /** Queues their body's place and facing for the worker, with their boxes. At `at`, e.g. placed, else where they stand */
  pushBody(npc: Npc, at?: Geom.VectJson): void;
  /** Half crouched or lowered, a full crouch for someone close ahead — jsh `dodgem` */
  lowerFor(npc: Npc): void;
  /** Half crouched, a full crouch for a wall close in front. Clear, half again, after `backSecs` if lowered for someone */
  lowerNearWalls(npc: Npc): void;
  /** Someone in their `kind` of box, as the worker last found, neither dead, downed nor lying */
  whoStandsInBox(npc: Npc, kind: NpcBoxKinds): undefined | Npc;
  /** Metres of floor in front before a wall, jamb or shut door, up to `wallCast`: a ray cast again once moved or turned, every `wallSecs` */
  roomAheadOf(npc: Npc): number;
  /** Whether a wall, jamb or shut door is close in front: by their raised arm's cast, else `roomAheadOf` */
  wallAhead(npc: Npc): boolean;
  /** Notes whether a wall or a shut door is close ahead (`leans.until`), for `tickLean`. Someone is jsh `dodgem`'s */
  syncWallAhead(npc: Npc): void;
  /** Keeps every npc's `mrtNode` in step with `w.view.npcMaskMrt` */
  syncOutlineMask(): void;
  /** Their material and uniforms — see `service/npc-material` */
  createMaterials(pickId: number, skinIndex: number): NpcMaterial;
  /**
   * Renumbers every npc's `pickId` from `0`, closing the gaps removals leave — so `nextPickId`,
   * and the label texture array it indexes, stay small
   */
  compactPickIds(): void;
  /** Fresh materials for `npc`, carrying over the uniforms that hold live state. Bumps `epochMs` */
  setNpcDo(npcKey: string, decorKey: string | null): void;
  /** Lifts the label of each npc lain beneath a top bunk clear of it, and that of whoever lies on it above theirs */
  liftBunkLabels(): void;
  /** Loads the lazy clips `current.glb` leaves out, once per model, then gives each npc theirs */
  loadLazyClips(): Promise<void>;
  /** At rest, pushed over `dist.repin` from their pin, they are pinned where they stand: else they slide back with no gait */
  repinPushed(npc: Npc, now: number): void;
  /** Each npc's skin clips again, re-posing those whose clip changed */
  resyncSkinClips(): void;
  /** DEV: lazy clips stay unloaded whilst suppressed, as on a slow network */
  suppressLazyClips(suppressed: boolean): void;
  resetMaterials(npc: Npc): void;
  determineSpawnedAngle(opts: {
    /** Spawn destination */
    groundPoint: JshCli.GroundPoint;
    /** Meta of spawn destination */
    meta: Meta<Record<string, any>>;
    /** Desired angle, if any */
    angle?: number;
    /** Target to look at, if any */
    facing?: JshCli.PointAnyFormat;
    /** Non-existent on 1st spawn */
    npc?: Npc;
  }): number;
  createNpc(opts: {
    key: string;
    geometry: THREE.BufferGeometry;
    graph: ReturnType<typeof buildGraph>;
    pickId: number;
    position: THREE.Vector3;
    rotation: THREE.Euler;
    skinnedMesh: THREE.SkinnedMesh;
    skinIndex: number;
  }): Npc;
  /**
   * We override when:
   * - placing npc off-mesh at decor point
   * - when respawning into self
   */
  placeNpcAt(npc: Npc, closePolyResult: FindNearestPolyResult, override?: JshCli.GroundPoint): void;
  devHotReload(): void;
  /**
   * - Instantiated decor point with meta.do has groundPoint, orient, y.
   * - It is enriched with `decorKey` in <Decor>.
   * - Returns `null` if `meta` is not doable.
   * - Throws if `meta` is doable but not free.
   */
  findFreeDoMeta(meta: Meta, npcKey: string, near?: Geom.VectJson): JshCli.FindDoMetaResult;
  /** Of `points`, the free one nearest `near`, e.g. the point picked, theirs included: without it, theirs, else the first free */
  findFreeDoPoint(points: Geomorph.DecorPoint[], npcKey: string, near?: Geom.VectJson): null | Geomorph.DecorPoint;
  getClosestPoly(
    targetPos: JshCli.PointAnyFormat,
    accuracy?: 0.005 | 0.1 | 0.5 | 4,
    queryFilter?: QueryFilter,
  ): FindNearestPolyResult;
  get(npcKey: string): Npc;
  /** A phaser's beam reached `part` of them, at `impact.at` from `impact.from`: stops them, and plays its clip if it has one */
  hit(
    npcKey: string,
    part: null | string,
    impact?: {
      at: THREE.Vector3;
      from: THREE.Vector3;
      outcome: HitOutcome;
      /** Metres a `hit` staggers them back, by whom */
      push?: number;
      by?: string;
      /** Already flinched, e.g. as they sprang off a seat */
      flinched?: boolean;
      /** A kill's clip and fall, worked out once for the shot — see `withDeath` */
      death?: Death;
    },
  ): void;
  /** The skin of that key, else the first whose key begins with it, else `defaultSkinKey` */
  findSkinKey(prefix?: string): string;
  getSkinIndexBySkinKey(skinKey: string): number;
  getSkinKeyBySkinIndex(skinIndex: number): string | null;
  getSkinMeta(skinKey: string): Meta;
  hasDoMeta(meta: Meta): boolean;
  /** Both idle and overlapping, whether `npc` makes way for `other`: whoever came to rest later */
  idleYieldsToIdle(npc: Npc, other: Npc): boolean;
  /** Whether `point` is on the navmesh in a door's area, which a locked door or a full room refuses */
  inDoorArea(point: JshCli.PointAnyFormat): boolean;
  /** Resolves at the end of the next tick, i.e. once the crowd has been updated */
  nextTick(): Promise<void>;
  onTick(delta: number): void;
  removeAgents(npcs: Npc[], opts?: { keepPhysics?: boolean }): void;
  rawSpawn(opts: {
    npcKey: string;
    groundPoint: Meta<JshCli.GroundPoint>;
    doResult: JshCli.FindDoMetaResult;
    angle?: number;
    /** Skin to use */
    as?: string;
    /** Defaults to `state.getClosestPoly(groundAt)` */
    closePolyResult?: FindNearestPolyResult;
    /**
     * Position to look towards
     * - overrides `angle`
     * - overriden by `meta.orient`
     */
    facing?: JshCli.PointAnyFormat;
  }): Npc;
  setBreathTune(partial: Partial<BreathTune>): void;
  spawn(opts: JshCli.SpawnOpts): Promise<void>;
  spawnCheck(at: MaybeMeta<JshCli.PointAnyFormat>, npcKey: string): JshCli.SpawnCheck;
  /**
   * Shuffle round before walking off, when the first leg is well behind them AND someone stands
   * near: avoidance can hold a walker near-still beside an idle npc, and facing follows velocity
   * (see `onTick`), so the opening turn would otherwise be spent spinning on the spot. `always` turns them anyway
   */
  turnBeforeMoving(npc: Npc, always?: boolean): Promise<void>;
  /** Once the lazy clips are loaded, starting their load if need be: an attack's, whoever the attacker */
  untilLazyClips(): Promise<void>;
  /** Both idle, `npc` overlapping another for `overlapDuration` makes way if it yields: `npc-overlap`, once per spell */
  updateIdleOverlap(npc: Npc, delta: number): void;
  /** Walks a throwaway agent whilst the map loads, so nobody pays for a cold search — see within */
  warmCrowd(): void;
};

/** Capped by the initial distance, so a short move need not start arrived */
/**
 * `"still"` once barely moving for `stuckDuration`; `"circling"` once close to the target yet no
 * nearer for as long — given once per such spell, so the caller tests why only then
 */
/**
 * A walker's headway, `last.headway`, measured over each `stuckWindow` of game time since `last.pointSecs`, not each frame.
 * So a jitter back and forth, e.g. on a navmesh vertex, is still. Past `stuckGrace`, still windows add up.
 */
function updateHeadway(npc: Npc, worldSeconds: number) {
  const { position, last } = npc;
  const { stuckGrace, stuckWindow } = npcConfig.time;
  const secs = worldSeconds - last.pointSecs;
  if (secs >= stuckWindow) {
    last.headway = Math.hypot(position.x - last.point.x, position.z - last.point.y) / secs;
    [last.point.x, last.point.y, last.pointSecs] = [position.x, position.z, worldSeconds];
    const { shuffleStill, walkStill } = agentConfig.maxSpeed;
    // grace whilst accelerating away from standstill
    const graced = worldSeconds - last.moveTime < stuckGrace;
    if (!graced && last.headway < (npc.anim.shuffling ? shuffleStill : walkStill)) last.stuckAccum += secs;
  }
  return last.headway;
}

function updateStuck(npc: Npc, delta: number, worldSeconds: number, targetDist: number): false | "still" | "circling" {
  const { last } = npc;
  const { stuckEpsilon, circling } = npcConfig.dist;
  const { stuckGrace, stuckDuration } = npcConfig.time;

  // held still going down or up: the grace starts once done
  if (npc.anim.crawl.transition !== null) {
    last.moveTime = worldSeconds;
    return false;
  }
  // grace whilst accelerating away from standstill
  if (worldSeconds - last.moveTime < stuckGrace) {
    return false;
  }
  if (last.stuckAccum > stuckDuration) return "still";

  if (targetDist <= circling) {
    if (last.nearest - targetDist > stuckEpsilon) {
      last.nearest = targetDist;
      last.nearestAccum = 0;
    } else if ((last.nearestAccum += delta) > stuckDuration) {
      last.nearestAccum = 0;
      return "circling";
    }
  }

  return false;
}

/** The glb in production. DEV loads the gltf, or the glb given `?glb` in the page's url */
function getModelUrl() {
  const glb = !import.meta.env.DEV || new URLSearchParams(location.search).has("glb");
  return glb ? url.currentGlb : url.currentGltf;
}

/** Pose a spare copy in each clip at its start, and read the head bone's height — once per model */
function headYByPoseOf(scene: THREE.Object3D, clips: Record<AnimationClipKey, THREE.AnimationClip>) {
  const model = SkeletonUtils.clone(scene);
  const head = model.getObjectByName("head");
  const mixer = new THREE.AnimationMixer(model);
  return mapValues(clips, (clip) => {
    mixer.stopAllAction(); // the rest pose, bar what this clip moves
    mixer.clipAction(clip).play();
    mixer.update(0);
    return (head?.getWorldPosition(tmpVector3).y ?? 0) * npcScale;
  });
}

/** Pose a spare copy in each fall clip, and fit a body round it at points through it, as a corpse's — once per model */
/** Falling, where their head is over the floor: it reaches a door first, so its sensor opens in time. Landed, `undefined` */
function fallLead(npc: Npc): undefined | Geom.VectJson {
  const head = npc.anim.upperHead.entry?.bone;
  if (npc.anim.fall?.landed === true || head === undefined) return undefined;
  const e = head.matrixWorld.elements;
  return { x: e[12], y: e[14] };
}

function footprintsOf(scene: THREE.Object3D, clips: Record<AnimationClipKey, THREE.AnimationClip>) {
  const model = SkeletonUtils.clone(scene);
  model.scale.setScalar(npcScale);
  let mesh = null as null | THREE.SkinnedMesh;
  model.traverse((o) => void (mesh ??= (o as THREE.SkinnedMesh).isSkinnedMesh ? (o as THREE.SkinnedMesh) : null));
  if (mesh === null) return {};
  const mixer = new THREE.AnimationMixer(model);
  const falls: AnimationClipKey[] = [
    deathConfig.die.back,
    deathConfig.die.forward,
    deathConfig.sideDie,
    deathConfig.sitDie,
    deathConfig.sitDieForward,
    deathConfig.sitDieSide,
  ];
  const bases = [...falls, ...falls.flatMap((key) => deathConfig.tucked[key] ?? [])];
  const mirrors = entries(mirroredClips).flatMap(([key, from]) => (from && bases.includes(from) ? [key] : []));
  const head = model.getObjectByName("head");
  const footprints: Partial<Record<AnimationClipKey, Footprint>> = {};
  for (const key of [...bases, ...mirrors]) {
    const clip = clips[key];
    if (clip === undefined || clip === emptyAnimationClip || head === undefined) continue;
    const poseAt = poserOf(mixer, model, clip);
    const heads = deathConfig.footprint.headAt.map((u) => {
      poseAt(u);
      const at = crownOf(head, tmpVector3);
      const { x, y } = toBody(at.x, at.z, 0, new THREE.Vector2());
      return { x, y, h: at.y };
    });
    const { lifts: count } = deathConfig.footprint;
    const lows = Array.from({ length: count }, (_, i) => {
      poseAt(i / (count - 1));
      return lowestOfMesh(mesh as THREE.SkinnedMesh);
    });
    /** How far below where it comes to rest the body reaches, each time */
    const lifts = lows.map((low) => Math.max(0, lows[count - 1] - low));
    poseAt(1);
    const body = bodyOfMesh(mesh as THREE.SkinnedMesh, 0, 0, 0);
    if (body !== null) footprints[key] = { hull: simplifyHull(body.hull, deathConfig.footprint.points), heads, lifts };
  }
  const riseHeads: Partial<Record<AnimationClipKey, Footprint["heads"]>> = {};
  const riseStands: Partial<Record<AnimationClipKey, Geom.VectJson>> = {};
  const hips = model.getObjectByName("hips");
  const rises = new Set(Object.values(deathConfig.getUp) as AnimationClipKey[]);
  for (const key of rises) {
    if (mirroredClips[key] !== undefined) continue; // its original's, flipped, below
    const clip = clips[key];
    if (clip === undefined || clip === emptyAnimationClip || head === undefined || hips === undefined) continue;
    const poseAt = poserOf(mixer, model, clip);
    poseAt(0);
    const lay = hips.getWorldPosition(new THREE.Vector3());
    riseHeads[key] = deathConfig.riseScoot.headAt.map((u) => {
      poseAt(u);
      const at = crownOf(head, tmpVector3);
      const { x, y } = toBody(at.x - lay.x, at.z - lay.z, 0, new THREE.Vector2());
      return { x, y, h: at.y };
    });
    poseAt(1);
    const end = hips.getWorldPosition(tmpVector3);
    const { x, y } = toBody(end.x - lay.x, end.z - lay.z, 0, new THREE.Vector2());
    riseStands[key] = { x, y };
  }
  for (const key of rises) {
    const from = mirroredClips[key] as AnimationClipKey;
    const [heads, stand] = [riseHeads[from], riseStands[from]];
    if (heads !== undefined) riseHeads[key] = heads.map((v) => ({ ...v, x: -v.x })); // across their middle
    if (stand !== undefined) riseStands[key] = { ...stand, x: -stand.x };
  }
  return { footprints, riseHeads, riseStands };
}

/** Poses `model` at a share `u` of `clip`, played once by `mixer` */
function poserOf(mixer: THREE.AnimationMixer, model: THREE.Object3D, clip: THREE.AnimationClip) {
  mixer.stopAllAction();
  const action = mixer.clipAction(clip).setLoop(THREE.LoopOnce, 1).play();
  action.clampWhenFinished = true;
  return (u: number) => {
    action.time = u * clip.duration;
    mixer.update(0);
    model.updateWorldMatrix(true, true);
  };
}

/** The top of `head`, which meets a chair or table first: `footprint.crown` metres along its up from the bone's pivot */
function crownOf(head: THREE.Object3D, out: THREE.Vector3) {
  const up = tmpUp.set(0, 1, 0).applyQuaternion(head.getWorldQuaternion(tmpCrownQuat));
  return head.getWorldPosition(out).addScaledVector(up, deathConfig.footprint.crown);
}

const tmpVector3 = new THREE.Vector3();
const tmpUp = new THREE.Vector3();
const tmpCrownQuat = new THREE.Quaternion();

/**
 * Has the gait finished fading in? Arriving before then would cut it off, looking jerky. Walk and
 * run together, so a crossfade between them near the target does not hold the arrival up
 */
/**
 * Avoidance is what makes npcs part around each other, and what spoils an arrival.
 * No separation whilst walking: with one neighbour in range it is a fixed 1 m/s shove, on or off at
 * `collisionQueryRange`, blind to walls — at a corner it argues with avoidance, and the walker
 * wavers. Avoidance plans round the neighbour anyway
 */
const movingUpdateFlags =
  crowdApi.CrowdUpdateFlags.ANTICIPATE_TURNS |
  crowdApi.CrowdUpdateFlags.OBSTACLE_AVOIDANCE |
  crowdApi.CrowdUpdateFlags.OPTIMIZE_VIS;

const arrivingUpdateFlags = crowdApi.CrowdUpdateFlags.ANTICIPATE_TURNS | crowdApi.CrowdUpdateFlags.SEPARATION;

function getAgentParams(): crowd.AgentParams {
  return {
    radius: npcDims.agentRadius,
    height: npcDims.height,
    maxAcceleration: agentConfig.maxAcceleration.walk,
    maxSpeed: agentConfig.maxSpeed.idle,
    collisionQueryRange: crowdConfig.collisionQueryRange,
    boundaryQueryRange: crowdConfig.boundaryQueryRange,
    separationWeight: agentConfig.separationWeight.idle,
    updateFlags: movingUpdateFlags,
    obstacleAvoidance: {
      ...crowdApi.DEFAULT_OBSTACLE_AVOIDANCE_PARAMS,
      weightCurVel: crowdConfig.avoidanceWeightCurVel,
    },
    // with OPTIMIZE_VIS fixes occasional corners appearing behind walker moving around idle npc
    pathOptimizationRange: 0.75,
    queryFilter: ANY_QUERY_FILTER,
  };
}

/** A doable's rest clip: its `meta.idle` if a clip of the same posture, e.g. `do=sit idle=sit_toilet` */
function metaToIdleAnimationClipKey(meta: Meta): AnimationClipKey {
  const base = meta.do === "sit" ? "sit" : meta.do === "lie" ? "lie" : meta.do === "stand" ? "breathe" : null;
  if (base === null) return defaultIdleAnimationClipKey;
  const { idle } = meta;
  return isClipKey(idle) && postureOf(idle) === postureOf(base) ? idle : base;
}

function isClipKey(key: unknown): key is AnimationClipKey {
  return typeof key === "string" && key in fromAnimationClipKey;
}

/** Back to the default idle on leaving a doable, unless their idle has changed since, e.g. drawn. Sat or lain, always: e.g. rolled to look */
function leaveDoableIdle(npc: Npc, meta: Meta) {
  const idle = npc.anim.idleClip;
  if (idle === npc.clips[metaToIdleAnimationClipKey(meta)] || postureOf(clipKeyOf(idle)) !== "stand") {
    npc.anim.idleClip = npc.clips[defaultIdleAnimationClipKey];
  }
}

const emptyMeta = {};
/** Lie points nearer than this, one over the other, are bunks */
const sameBunkMetres = 0.05;
/** How far above an empty top bunk the label of whoever lies beneath hangs */
const bunkLabelClearMetres = 0.55;
/** The gap between their label and that of whoever lies on the bunk above, which hangs over theirs */
const labelGapMetres = 0.05;

import.meta.hot?.on("vite:beforeUpdate", (payload) => {
  const updatedThisFile = payload.updates.some((update) => update.path.endsWith("NPCs.tsx"));
  if (import.meta.hot && updatedThisFile) {
    // a fresh epoch changes the query key on the post-HMR re-render, so the refetch runs the
    // NEW queryFn — no stale first invoke to guard against
    import.meta.hot.data.__NPCS_HMR_EPOCH__ = ((import.meta.hot.data.__NPCS_HMR_EPOCH__ ?? 0) as number) + 1;
  }
});

/** Each box in front of an npc, by kind */
/** None in a box, shared rather than made afresh each tick */
const noKeys: readonly string[] = [];

/** The most skin layers whose worn parts the npc material reads */
const maxSkinLayers = 256;
