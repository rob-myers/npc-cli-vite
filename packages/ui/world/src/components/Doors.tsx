import { useStateRef } from "@npc-cli/util";
import { Mat, Vect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { useContext, useEffect, useMemo } from "react";
import {
  attribute,
  color,
  Discard,
  Fn,
  float,
  lights,
  mix,
  normalWorld,
  positionLocal,
  screenCoordinate,
  smoothstep,
  texture,
  uniform,
  uv,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { doorConfig, doorHeight, doorPanelDepth, MAX_DOORS } from "../const.env";
import { createDoorBox } from "../service/geometry";
import { helper } from "../service/helper";
import { OBJECT_PICK_KEY_TO_RED } from "../service/pick";
import { alwaysShownSlot, neverShownSlot, slotOf } from "../service/room-slots";
import { type DoorFlags, getWorldMapStore } from "../service/storage";
import { doorPanelMark, drawDoorLabelLayer, setDoorInks } from "../service/texture";
import { WorldContext } from "./world-context";

export default function Doors() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      animTargets: new Map(),
      box: createDoorBox(),
      brightnessNode: uniform(1),
      opacityNode: uniform(doorConfig.opacity),
      labelOpacityNode: uniform(doorConfig.opacity),
      dissolveNode: uniform(0),
      builtMapKey: null,
      builtGmsHash: 0,
      byKey: {},
      labelToLayer: new Map(),
      labelsKey: "",
      lastHmr: 0,

      inst: null,
      instanceCount: 0,
      toInstanceId: [],
      fromInstanceId: {},
      openRatioArray: new Float32Array(MAX_DOORS),
      // both rooms a door joins, so it is shown at the fuller of the two. Unused instances stand in
      // no room at all — they carry a zero matrix and draw nothing, and must keep doing so
      roomSlotsArray: new Float32Array(MAX_DOORS * 2).fill(alwaysShownSlot),
      seenChanges: 0,
      /** Per-instance `[slideSign, frontLayer, backLayer, isHull]` */
      doorMetaArray: new Float32Array(MAX_DOORS * doorMetaSize),
      /** Does this door's +z face show its BACK label? Cpu-only, so the shader needs no swap */
      flipped: new Uint8Array(MAX_DOORS),

      buildByKey() {
        // `gdKey` is positional, so another map's doors wear the same keys: carrying their live
        // state over would lock doors nobody locked, and `persistLocks` would then save that.
        // The GEOMORPHS decide that, not the map key alone — `w.mapKey` changes as soon as the
        // menu picks a map, whilst `w.gms` still describe the old one, so a build lands in
        // between with the new key over the old doors. Keying on both keeps it out of the next
        const stale = state.builtMapKey !== w.mapKey || state.builtGmsHash !== w.gmsHash;
        const prevByKey = stale === true ? {} : state.byKey;
        /** The same map's doors rebuilt, e.g. a symbol saved: each stays open if it was */
        const wasOpen = state.builtMapKey === w.mapKey ? state.byKey : {};
        state.builtMapKey = w.mapKey;
        state.builtGmsHash = w.gmsHash;
        state.byKey = {};
        const { doorLocks: saved, doorHolds, doorFlags } = getWorldMapStore(w.key, w.mapKey).read();
        const savedLocked = saved === null ? null : new Set(saved);
        const savedHeld = new Set(doorHolds ?? []);

        for (const [gmId, gm] of w.gms.entries()) {
          for (const [doorId, connector] of gm.doors.entries()) {
            const [u, v] = connector.seg;
            tmpMat.setMatrixValue(gm.transform);
            const ut = tmpMat.transformPoint(tmpV1.copy(u));
            const vt = tmpMat.transformPoint(tmpV2.copy(v));

            const gdKey = `g${gmId}d${doorId}` as const;
            const hull = gm.isHullDoor(doorId);
            const prev = prevByKey[gdKey];
            const sealed =
              hull === true ? w.gmGraph.getDoorNodeById(gmId, doorId).sealed : connector.meta.sealed === true;
            const src = ut.json;
            const dst = vt.json;
            const normal = tmpMat.transformSansTranslate(connector.normal.clone()).json;
            const flags = { ...mapFlagsOf({ hull, connector }), ...doorFlags?.[gdKey] };

            state.byKey[gdKey] = {
              gdKey,
              gmId,
              doorId,
              instanceId: state.encodeGmDoorId(gmId, doorId),
              connector,

              auto: prev?.auto ?? flags.auto,
              axisAligned: connector.normal.x === 0 || connector.normal.y === 0,
              // live state wins on rebuild (e.g. hmr), then the previous session, then the map
              locked:
                sealed === true ? true : (prev?.locked ?? savedLocked?.has(gdKey) ?? connector.meta.locked === true),
              open: prev?.open ?? wasOpen[gdKey]?.open === true,
              sealed,
              held: sealed === false && (prev?.held ?? savedHeld.has(gdKey)),
              proximity: prev?.proximity ?? flags.proximity,
              hull,

              src,
              dst,
              normal,
              innerSegs: [
                [
                  { x: src.x + 0.2 * normal.x, y: src.y + 0.2 * normal.y },
                  { x: dst.x + 0.2 * normal.x, y: dst.y + 0.2 * normal.y },
                ],
                [
                  { x: src.x - 0.2 * normal.x, y: src.y - 0.2 * normal.y },
                  { x: dst.x - 0.2 * normal.x, y: dst.y - 0.2 * normal.y },
                ],
              ],

              gapAtHighLambda: false,
              partners: [],
            };
          }
        }
        state.linkPartners();
        // their closes went with the old doors: each shuts in its usual time, unless somebody is in it
        for (const door of Object.values(state.byKey)) {
          if (door.open === true) w.events.next({ key: "try-close-door", gdKey: door.gdKey });
        }
      },
      buildInstanceIds() {
        state.animTargets.clear(); // keyed by the old instance ids
        state.seenChanges++;
        state.toInstanceId = [];
        state.fromInstanceId = {};
        let nextId = 0;
        for (const [gmId, gm] of w.gms.entries()) {
          state.toInstanceId[gmId] = [];
          for (const [doorId] of gm.doors.entries()) {
            state.toInstanceId[gmId][doorId] = nextId;
            state.fromInstanceId[nextId] = helper.getGmDoorId(gmId, doorId);
            nextId++;
          }
        }
        if (nextId > MAX_DOORS) {
          console.warn(`Doors: ${nextId} doors exceeds MAX_DOORS (${MAX_DOORS}); extra doors will not render`);
        }
        return (state.instanceCount = Math.min(nextId, MAX_DOORS));
      },
      cancelClose(door) {
        door.cancelClose?.();
        delete door.cancelClose;
      },
      decodeInstanceId(instanceId) {
        const { gmId, doorId, gdKey } = state.fromInstanceId[instanceId];
        const gm = w.gms[gmId];
        const { seg, hull } = w.gmsData.byKey[gm.key].doorSegs[doorId];
        const { meta, roomIds } = gm.doors[doorId];
        return { gmId, doorId, gdKey, seg, hull, roomIds, ...meta };
      },
      doesPathIntersectDoor(path, door) {
        if (path.length === 0) {
          return false;
        }

        // sign -1 means normal is pointing towards our current room i.e. inside `door.connector.roomIds[0]`
        const roomIdsIndex =
          Math.sign((door.src.x - path[0].x) * door.normal.x + (door.src.y - path[0].y) * door.normal.y) === -1 ? 0 : 1;

        const [src, dst] = door.innerSegs[roomIdsIndex]; // closer than door.{src,dst}

        const intersects = path.some(
          (p, i) => i > 0 && geomService.getLineSegsIntersection(p, path[i - 1], src, dst) !== null,
        );

        return intersects;
      },
      drawDoorTextures() {
        // layer 0 is the door without a label; each distinct label gets its own layer after it
        state.labelToLayer.clear();
        setDoorInks(w.getTheme().doors.panel);
        drawDoorLabelLayer(w.texDoorLabel, LAYER_PLAIN, "");
        state.labelToLayer.set("", LAYER_PLAIN);

        let nextLabelIdx = LAYER_PLAIN + 1;
        const count = state.instanceCount;
        for (let i = 0; i < count; i++) {
          state.doorMetaArray[i * doorMetaSize + FRONT_LAYER] = LAYER_PLAIN;
          state.doorMetaArray[i * doorMetaSize + BACK_LAYER] = LAYER_PLAIN;
        }

        /** A face shows its label if it has one, else the plain panel */
        const applyFace = (instanceId: number, metaOffset: number, label: undefined | string) => {
          if (label === undefined) {
            return; // already `LAYER_PLAIN`
          }
          if (!state.labelToLayer.has(label)) {
            state.labelToLayer.set(label, nextLabelIdx);
            drawDoorLabelLayer(w.texDoorLabel, nextLabelIdx++, label);
          }
          state.doorMetaArray[instanceId * doorMetaSize + metaOffset] = state.labelToLayer.get(label) ?? LAYER_PLAIN;
        };

        for (const { instanceId, connector, hull, gmId, doorId } of Object.values(state.byKey)) {
          const { label, backLabel } = connector.meta as Record<string, undefined | string>;
          // resolve which physical face is which here, so the shader never has to swap
          const swap = state.flipped[instanceId] === 1;

          applyFace(instanceId, swap ? BACK_LAYER : FRONT_LAYER, typeof label === "string" ? label : undefined);

          if (hull) {
            // its back is its twin's front, which the next geomorph draws. Left undrawn, the two never fight
            const twinned = w.gmGraph.getAdjacentRoomCtxt(gmId, doorId) !== null;
            if (twinned) state.doorMetaArray[instanceId * doorMetaSize + (swap ? FRONT_LAYER : BACK_LAYER)] = NO_FACE;
            continue;
          }
          applyFace(instanceId, swap ? FRONT_LAYER : BACK_LAYER, typeof backLabel === "string" ? backLabel : undefined);
        }
      },
      encodeGmDoorId(gmId: number, doorId: number) {
        return state.toInstanceId[gmId]?.[doorId] ?? -1;
      },
      forceDoor(gmId, doorId, open) {
        const instanceId = state.encodeGmDoorId(gmId, doorId);
        const animTarget = state.animTargets.get(instanceId);
        // use animation target when in progress so reversals aren't suppressed by the mid-animation ratio
        const isOpen = animTarget !== undefined ? animTarget > doorOpenTest : state.isOpen(gmId, doorId);
        if (typeof open === "boolean" && open === isOpen) {
          return;
        }
        const shouldOpen = open === undefined ? !isOpen : open;
        state.animTargets.set(instanceId, shouldOpen ? doorOpenTarget : 0);
        state.seenChanges++;
        w.events.next({
          key: shouldOpen ? "door-opening" : "door-closing",
          open: isOpen,
          ...state.decodeInstanceId(instanceId),
        });
      },
      isOpen(gmId, doorId) {
        return state.openRatioArray[state.encodeGmDoorId(gmId, doorId)] > doorOpenTest;
      },
      isHeadedOpen(door) {
        const target = state.animTargets.get(door.instanceId);
        return target === undefined ? door.open : target > doorOpenTest;
      },
      isSeenThrough(gdKey) {
        const door = state.byKey[gdKey];
        if (door === undefined) return false;
        return door.open === true || state.animTargets.has(state.encodeGmDoorId(door.gmId, door.doorId));
      },
      linkPartners() {
        const doors = Object.values(state.byKey);
        const meet = (p: Geom.VectJson, q: Geom.VectJson) => Math.hypot(p.x - q.x, p.y - q.y) < partnerMeetMetres;
        for (const [i, a] of doors.entries()) {
          if (a.hull === true) {
            // its twin, the next geomorph's copy
            const adj = w.gmGraph.getAdjacentRoomCtxt(a.gmId, a.doorId);
            if (adj !== null) a.partners.push(adj.adjGdKey);
            continue;
          }
          // a double door's other half: in line, and meeting it end to end
          for (const b of doors.slice(i + 1)) {
            if (b.hull === true || a.gmId !== b.gmId) continue;
            if (Math.abs(a.normal.x * b.normal.y - a.normal.y * b.normal.x) > 0.01) continue;
            if (!(meet(a.src, b.src) || meet(a.src, b.dst) || meet(a.dst, b.src) || meet(a.dst, b.dst))) continue;
            a.partners.push(b.gdKey);
            b.partners.push(a.gdKey);
          }
        }
      },
      onDoorChanged(instanceId, target) {
        state.openRatioArray[instanceId] = target;
        state.animTargets.delete(instanceId);
        const open = target > doorOpenTest;
        const { gdKey } = state.decodeInstanceId(instanceId);
        state.byKey[gdKey].open = open;
        state.seenChanges++;
        w.events.next({ key: open ? "door-open" : "door-closed", open, ...state.decodeInstanceId(instanceId) });
      },
      onTick(delta: number) {
        if (state.animTargets.size === 0) return;
        const ratios: { [gdKey: string]: number } = {};
        for (const [instanceId, target] of state.animTargets) {
          const cur = state.openRatioArray[instanceId];
          const next = cur + Math.sign(target - cur) * delta * doorSpeed;
          if ((target - cur) * (target - next) <= 0) {
            state.onDoorChanged(instanceId, target);
          } else {
            state.openRatioArray[instanceId] = next;
          }
          ratios[state.fromInstanceId[instanceId].gdKey] = state.openRatioArray[instanceId];
        }
        const attr = state.box.getAttribute("openRatio") as THREE.BufferAttribute | undefined;
        if (attr) attr.needsUpdate = true;
        w.navWorker.post({ type: "set-door-ratios", ratios } satisfies WW.MsgToNavWorker, "fast");
      },
      openHeld() {
        const open = getWorldMapStore(w.key, w.mapKey).read().doorsHeldOpen ?? [];
        for (const door of Object.values(state.byKey)) if (door.held && open.includes(door.gdKey)) state.snapOpen(door);
      },
      setRatios(ratios) {
        for (const [gdKey, ratio] of Object.entries(ratios)) {
          const door = state.byKey[gdKey as Geomorph.GmDoorKey];
          if (door === undefined) continue;
          state.cancelClose(door);
          const moving = state.animTargets.delete(door.instanceId);
          if (moving || state.openRatioArray[door.instanceId] !== ratio) state.onDoorChanged(door.instanceId, ratio);
        }
        const attr = state.box.getAttribute("openRatio") as THREE.BufferAttribute | undefined;
        if (attr) attr.needsUpdate = true;
        w.navWorker.post({ type: "set-door-ratios", ratios } satisfies WW.MsgToNavWorker, "fast");
      },
      snapOpen(door) {
        if (door.sealed === true || door.open === true) return false;
        state.animTargets.delete(door.instanceId);
        state.onDoorChanged(door.instanceId, doorOpenTarget);
        const attr = state.box.getAttribute("openRatio") as THREE.BufferAttribute | undefined;
        if (attr) attr.needsUpdate = true;
        const ratios = { [door.gdKey]: doorOpenTarget };
        w.navWorker.post({ type: "set-door-ratios", ratios } satisfies WW.MsgToNavWorker, "fast");
        return true;
      },
      positionInstances() {
        const { inst } = state;
        if (!inst) return;

        const count = state.instanceCount;
        inst.count = count; // draw only the real doors; buffers stay at MAX_DOORS capacity
        state.openRatioArray.fill(0);

        // zero-scale all instances so unused slots are invisible; reset slideSign default (1)
        zeroMat4.makeScale(0, 0, 0);
        for (let i = 0; i < count; i++) {
          inst.setMatrixAt(i, zeroMat4);
          state.doorMetaArray[i * doorMetaSize + SLIDE_SIGN] = 1;
          state.flipped[i] = 0;
        }

        for (let gmId = 0; gmId < w.gms.length; gmId++) {
          const gm = w.gms[gmId];
          const { key: gmKey, transform, determinant } = gm;
          tmpMat.setMatrixValue(transform);
          const doorSegs = w.gmsData.byKey[gmKey].doorSegs;

          for (let localId = 0; localId < doorSegs.length; localId++) {
            const door = doorSegs[localId];
            if (!("seg" in door)) continue;
            const {
              seg: [u, v],
              hull,
            } = door;
            if (determinant > 0) {
              tmpV1.copy(v);
              tmpV2.copy(u);
            } else {
              tmpV1.copy(u);
              tmpV2.copy(v);
            }
            tmpMat.transformPoint(tmpV1);
            tmpMat.transformPoint(tmpV2);

            const dx = tmpV2.x - tmpV1.x;
            const dz = tmpV2.y - tmpV1.y;
            const len = tmpV1.distanceTo(tmpV2);
            const nx = len > 0 ? dx / len : 1;
            const nz = len > 0 ? dz / len : 0;
            /** Short of the doorway, so its ends never fight the jambs */
            const span = len - doorEndGap;
            const mx = (tmpV1.x + tmpV2.x) / 2;
            const mz = (tmpV1.y + tmpV2.y) / 2;
            const depth = doorPanelDepth[hull === true ? "hull" : "nonHull"];

            const instanceId = state.encodeGmDoorId(gmId, localId);

            // a HULL door's other side lies in the neighbouring geomorph, which draws its own copy
            // of the same door — so both read the same pair and black out together
            const adj = hull === true ? w.gmGraph.getAdjacentRoomCtxt(gmId, localId) : null;
            const adjSlot = adj === null ? null : slotOf(adj.adjGmId, adj.adjRoomId);
            // a side missing even then is `neverShownSlot`, NOT `alwaysShownSlot`: the pair is read
            // as a max, so an always-shown side would win outright
            const [roomA, roomB] = (gm.doors[localId]?.roomIds ?? []).map((x) =>
              typeof x === "number" ? slotOf(gmId, x) : adjSlot,
            );
            state.roomSlotsArray[instanceId * 2] = roomA ?? neverShownSlot;
            state.roomSlotsArray[instanceId * 2 + 1] = roomB ?? neverShownSlot;
            state.doorMetaArray[instanceId * doorMetaSize + IS_HULL] = hull === true ? 1 : 0;

            const sd = gm.doors[localId]?.meta?.slide;
            if (Array.isArray(sd)) {
              tmpV1.set(sd[0], sd[1]);
              tmpMat.transformSansTranslate(tmpV1);
              state.doorMetaArray[instanceId * doorMetaSize + SLIDE_SIGN] = tmpV1.x * nx + tmpV1.y * nz >= 0 ? 1 : -1;
            }

            // biome-ignore format: matrix layout
            tmpMat4.set(
              span * nx, 0,           -depth * nz,  mx,
              0,         doorHeight,   0,            doorHeight / 2,
              span * nz, 0,            depth * nx,   mz,
              0,         0,            0,            1,
            );

            inst.setMatrixAt(instanceId, tmpMat4);

            // box local -z maps to world 2D (nz, -nx); flip when door.normal points the other way
            const ds = state.byKey[helper.getGmDoorKey(gmId, localId)];
            state.flipped[instanceId] = ds.normal.x * nz - ds.normal.y * nx < 0 ? 1 : 0;
            ds.gapAtHighLambda = determinant > 0 === state.doorMetaArray[instanceId * doorMetaSize + SLIDE_SIGN] > 0;

            // A door that WAS open is put back open
            if (ds.open === true) state.openRatioArray[instanceId] = doorOpenTarget;
          }
        }

        inst.computeBoundingSphere();
      },
      setDissolve(next) {
        state.dissolveNode.value = next ? 1 : 0;
      },
      setOpacity(next, label = next) {
        state.opacityNode.value = next;
        state.labelOpacityNode.value = label;
      },
      setBrightness(next) {
        state.brightnessNode.value = next;
      },
      persistLocks() {
        // exhaustive, so an unlocked door which `meta.locked` would lock stays unlocked;
        // sealed doors are always locked, so they'd only bloat it
        const doorLocks = Object.values(state.byKey).flatMap((d) => (d.sealed === false && d.locked ? d.gdKey : []));
        const doorHolds = Object.values(state.byKey).flatMap((d) => (d.held ? d.gdKey : []));
        const doorsHeldOpen = doorHolds.filter((gdKey) => state.isHeadedOpen(state.byKey[gdKey]));
        const doorFlags: Record<string, DoorFlags> = {};
        for (const door of Object.values(state.byKey)) {
          const map = mapFlagsOf(door);
          if (door.auto !== map.auto) (doorFlags[door.gdKey] ??= {}).auto = door.auto;
          if (door.proximity !== map.proximity) (doorFlags[door.gdKey] ??= {}).proximity = door.proximity;
        }
        getWorldMapStore(w.key, w.mapKey).patch({ doorLocks, doorHolds, doorsHeldOpen, doorFlags });
      },
      applyLocks(gdKeys, heldKeys = [], flags = {}) {
        const locked = new Set(gdKeys);
        const held = new Set(heldKeys);
        for (const door of Object.values(state.byKey)) {
          door.locked = door.sealed === true || locked.has(door.gdKey);
          door.held = door.sealed === false && held.has(door.gdKey);
          Object.assign(door, mapFlagsOf(door), flags[door.gdKey]);
        }
        state.syncLockTints();
      },
      resetLocks() {
        for (const door of Object.values(state.byKey)) {
          door.locked = door.sealed === true || door.connector.meta.locked === true;
          door.held = false;
          Object.assign(door, mapFlagsOf(door));
        }
        state.syncLockTints();
        // persisted rather than cleared, so a reload agrees with what we just applied
        state.persistLocks();
      },
      setHeld(door, held) {
        if (door.sealed === true || door.held === held) return;
        door.held = held;
        if (held)
          state.cancelClose(door); // else a close already due shuts it
        else if (door.open) w.events.next({ key: "try-close-door", gdKey: door.gdKey });
        state.syncLockTint(door);
        state.persistLocks();
        w.events.next({ key: "door-toggled", gdKey: door.gdKey, what: "held", on: held });
        for (const gdKey of door.partners) state.setHeld(state.byKey[gdKey], held);
      },
      setFlag(door, flag, next) {
        if (door.sealed === true || door[flag] === next) return;
        door[flag] = next;
        // no longer kept open by those near
        if (flag === "proximity" && next === false && door.open)
          w.events.next({ key: "try-close-door", gdKey: door.gdKey });
        state.persistLocks();
        w.events.next({ key: "door-toggled", gdKey: door.gdKey, what: flag, on: next });
        for (const gdKey of door.partners) state.setFlag(state.byKey[gdKey], flag, next);
      },
      syncLockTint(door) {
        const associatedDecorKeys = w.decor.static.gdKeyToDecorKeys?.[door.gdKey];
        if (associatedDecorKeys) {
          const { tint } = doorConfig;
          // biome-ignore format: succint
          w.decor.tintDecor(door.held ? (door.locked ? tint.heldLocked : tint.held) : door.locked ? tint.locked : tint.unlocked, ...associatedDecorKeys);
        }
      },
      syncLockTints() {
        for (const door of Object.values(state.byKey)) {
          state.syncLockTint(door);
        }
      },
      sendToRaycast() {
        const doors = Object.values(state.byKey).map(
          ({ gdKey, gmId, src, dst, gapAtHighLambda, connector, instanceId }): WW.RayDoor => ({
            gdKey,
            src,
            dst,
            gapAtHighLambda,
            grKeys: connector.roomIds.map((roomId) => (roomId === null ? null : helper.getGmRoomKey(gmId, roomId))),
            ratio: state.openRatioArray[instanceId],
          }),
        );
        w.navWorker.post({ type: "set-raycast-doors", doors } satisfies WW.MsgToNavWorker, "fast");
      },
      sendDataToGpu() {
        if (state.inst) state.inst.instanceMatrix.needsUpdate = true;
        const openRatioAttr = state.box.getAttribute("openRatio");
        const doorMetaAttr = state.box.getAttribute("doorMeta");
        const roomSlotsAttr = state.box.getAttribute("roomSlots");
        if (openRatioAttr) openRatioAttr.needsUpdate = true;
        if (doorMetaAttr) doorMetaAttr.needsUpdate = true;
        if (roomSlotsAttr) roomSlotsAttr.needsUpdate = true;
      },
      toggleDoor(door, opts = {}) {
        if (door.sealed === true) {
          return false;
        }

        if (opts.access === false) {
          return false; // No access
        }

        state.cancelClose(door); // Cancel any pending close

        if (door.open === true) {
          // was open
          if (opts.open === true) {
            // reverse any in-progress close animation
            state.forceDoor(door.gmId, door.doorId, true);
            w.events.next({
              key: "try-close-door",
              gdKey: door.gdKey,
            });
            return true;
          }
          if (opts.clear !== true) {
            return false; // cannot close or toggle
          }
        } else {
          // was closed
          if (opts.close === true) {
            return true;
          }
        }

        // Actually open/close door
        const opening = !door.open;
        state.forceDoor(door.gmId, door.doorId, opening);
        if (door.held) state.persistLocks(); // held, it stays so after a reload

        if (opening === true) {
          w.events.next({
            key: "try-close-door",
            gdKey: door.gdKey,
          });
        }

        return true;
      },
      toggleLock(door, opts = {}) {
        if (door.sealed === true) {
          return false;
        }

        if (opts.access === false) {
          return false; // No access
        }

        if (door.locked === true) {
          if (opts.lock === true) return true; // Already locked
        } else {
          if (opts.unlock === true) return true; // Already unlocked
        }

        // Actually lock/unlock door
        door.locked = !door.locked;

        state.syncLockTint(door);
        state.persistLocks();

        w.events.next({
          key: door.locked ? "door-locked" : "door-unlocked",
          ...state.decodeInstanceId(door.instanceId),
          // after the spread, whose map meta may hold its own `locked`
          locked: door.locked,
        });
        for (const gdKey of door.partners) {
          state.toggleLock(state.byKey[gdKey], door.locked ? { lock: true } : { unlock: true });
        }

        return true;
      },
    }),
  );

  w.door = state;
  w.d = w.door.byKey;

  // dense instanceIds (0..instanceCount-1), rebuilt whenever the set of doors can change;
  // instanceCount must stay <= MAX_DOORS since attribute buffers are allocated at that fixed size
  const instanceCount = useMemo(() => state.buildInstanceIds(), [w.mapKey, w.hash]);

  // BoxGeometry groups: 0 +x, 1 -x, 2 +y, 3 -y, 4 +z (front), 5 -z (back)
  const materials = useMemo(() => {
    // `alphaToCoverage` for the same reason the panels have it, and so its own fade can be seen:
    // an opaque material ignores opacity outright
    const edge = new THREE.MeshStandardNodeMaterial({
      name: "door-edges",
      color: doorEdgeColor,
      alphaToCoverage: true,
    });

    // see-through by COVERAGE rather than by blending: doors are one instanced mesh, so three can
    // only sort them as a single object, and blended panels would draw in instance order and show
    // through each other wrongly. Coverage needs no sorting — the material stays opaque and keeps
    // writing depth, and MSAA turns each fragment's alpha into a fraction of its samples. The pass
    // is already multisampled (`antialias: true` gives `renderer.samples = 4`), so this is free
    const panelOpts = {
      metalness: 0.5,
      roughness: 0.25,
      side: THREE.FrontSide,
      transparent: false,
      depthWrite: true,
      alphaToCoverage: true,
    };
    const front = new THREE.MeshStandardNodeMaterial({ ...panelOpts, name: "door-fronts" });
    const back = new THREE.MeshStandardNodeMaterial({ ...panelOpts, name: "door-backs" });

    const openRatio = attribute<"float">("openRatio", "float");
    const doorMeta = attribute<"vec4">("doorMeta", "vec4");
    const slideSign = doorMeta.x;
    const isHull = doorMeta.w;
    const cs = float(1).sub(openRatio);
    const collapsedX = positionLocal.x.mul(cs).add(slideSign.mul(openRatio).mul(0.5));

    // a door belongs to the rooms on both sides, and is shown at the fuller of the two. Declared
    // ahead of the materials: the `Fn` below reads it, and tsl may run that body straight away
    const fade = w.view.fadeRoomsFx.fadeAtPair(attribute<"vec2">("roomSlots", "vec2"));
    // `sight` alone fades a door out. `fade` is the fuller of its two rooms, so this only reaches 0
    // when both are hidden — and never for a HULL door, which merely blacks out. Nothing is drawn
    // behind one, so its coverage reaching zero flips the pixel from the dark behind the world to
    // the page beyond it in a single frame: the flash at either end of a mode change
    const sight = w.view.fadeRoomsFx.sightNode;
    const alphaFade = mix(float(1), fade, sight.mul(isHull.oneMinus()));
    // Dissolving, a door goes pixel by pixel in an order fixed on the screen, its coverage left
    // alone: coverage has only as many levels as samples, and fading through them flickers on a
    // light page. Interleaved gradient noise, even enough that any share of it gone looks even
    const grain = screenCoordinate.xy.dot(vec2(0.06711056, 0.00583715)).fract().mul(52.9829189).fract();
    const dissolved = w.view.objectPick
      .equal(0)
      .and(state.dissolveNode.greaterThan(0.5))
      .and(alphaFade.lessThanEqual(grain));
    const coverFade = mix(alphaFade, float(1), state.dissolveNode);

    for (const mat of [edge, front, back]) {
      mat.positionNode = vec3(collapsedX, positionLocal.y, positionLocal.z);
      mat.outputNode = Fn(() => {
        // out of the pick pass altogether whilst doors are unpickable, so a pick reaches whatever
        // stands behind them. A discard rather than a transparency: the pick target is not
        // multisampled, so the coverage the panels see through by does nothing there
        // and whilst its rooms are hidden, so a click reaches the floor behind it
        Discard(
          w.view.objectPick.notEqual(0).and(
            w.view.pickDoors
              .equal(0)
              // `sight` only, as `dropPickWhenHidden` — `sense` leaves a hidden door pickable
              .or(fade.lessThan(0.5).and(w.view.fadeRoomsFx.sightNode.greaterThan(0.5))),
          ),
        );
        Discard(dissolved);
        if (mat !== edge) Discard((mat === front ? doorMeta.y : doorMeta.z).lessThan(0)); // a twinned hull door's back
        const lit = w.view.withPickOutput(OBJECT_PICK_KEY_TO_RED.door) as THREE.Node<"vec4">;
        // a HULL door keeps its coverage, so in `sight` it goes by colour — HERE, past the lighting,
        // which a faded albedo alone still shows through
        const hidden = w.view.objectPick.equal(0).select(fade.oneMinus().mul(sight).mul(isHull), float(0));
        return vec4(w.view.fadeRoomsFx.fadeRgb(lit.rgb, hidden.oneMinus()), lit.a);
      })();
    }

    // opaque by default, so it needs its own or the frame is left behind
    edge.opacityNode = w.view.objectPick.equal(0).select(coverFade, float(1));

    const frontOffset = slideSign.negate().greaterThan(0).select(openRatio, float(0));
    const backOffset = slideSign.greaterThan(0).select(openRatio, float(0));

    // `doorMeta` carries each face's layer already oriented, so there is no swap here
    // each tinted by what the player can see from where they stand — see `service/player-light`
    // black whilst its rooms are hidden rather than transparent — see `applyFadeRgba`
    const frontTexel = texture(w.texDoorLabel.tex, vec2(uv().x.mul(cs).add(frontOffset), uv().y)).depth(
      doorMeta.y.toInt(),
    );
    const backTexel = texture(w.texDoorLabel.tex, vec2(uv().x.mul(cs).add(backOffset), uv().y)).depth(
      doorMeta.z.toInt(),
    );
    for (const [mat, texel] of [
      [front, frontTexel],
      [back, backTexel],
    ] as const) {
      // a marked panel is a shade under full alpha, and its label is not — see `doorPanelMark`
      const isLabel = smoothstep(float(doorPanelMark), float(1), texel.a);
      const opacity = mix(state.opacityNode, state.labelOpacityNode, isLabel);
      // full whilst picking, else a door could be picked through the samples coverage drops
      mat.opacityNode = w.view.objectPick.equal(0).select(opacity.mul(coverFade), float(1));
    }
    // its faces lie just proud of the door's own occluder: asked about further off, else they flicker as the light moves
    const outward = normalWorld.xz.normalize();
    front.colorNode = w.view.fadeRoomsFx.applyFadeRgba(
      w.view.playerLight.applyLightRgba(frontTexel.mul(vec3(state.brightnessNode)), outward, doorLightLift),
      fade,
    );
    back.colorNode = w.view.fadeRoomsFx.applyFadeRgba(
      w.view.playerLight.applyLightRgba(backTexel.mul(vec3(state.brightnessNode)), outward, doorLightLift),
      fade,
    );
    edge.colorNode = w.view.fadeRoomsFx.fadeRgb(w.view.playerLight.applyLight(color(doorEdgeColor).rgb), fade);

    // only 3 groups in door box
    const output = [edge, front, back];
    // directional lights potentially costly due to dynamic openRatio + instancing
    const lightsNode = lights([new THREE.AmbientLight(0xffffff, 0.4)]);
    output.forEach((material) => (material.lightsNode = lightsNode));
    return output;
    // `TexArray.resize` recreates `tex`, disposing the one these nodes captured — so the
    // materials must be rebuilt when it does, as `Decor.tsx` does via its query key
  }, [w.view.playerLight.uid, w.view.fadeRoomsFx.uid]);

  useEffect(() => {
    if (import.meta.hot?.data.__JUST_HMR_DOORS__ === true) {
      import.meta.hot.data.__JUST_HMR_DOORS__ = false;
      state.set({ lastHmr: Date.now() }); // re-run, the mesh having been recreated beneath us
      return;
    }
    state.buildByKey();
    state.positionInstances();
    state.openHeld();
    state.sendToRaycast();
    const labelsKey = `${w.gmsHash} ${w.hash} ${w.themeKey} ${state.lastHmr}`;
    if (labelsKey !== state.labelsKey) {
      state.labelsKey = labelsKey;
      state.drawDoorTextures();
    }
    state.sendDataToGpu();
    state.syncLockTints();
    state.update();
    // `w.gmsHash`: the geomorphs arrive after the map key changes, and the doors are theirs
  }, [w.mapKey, w.gmsHash, w.hash, w.themeKey, state.lastHmr, w.decor.ready]);

  return (
    <instancedMesh
      name="doors"
      ref={state.ref("inst")}
      args={[state.box, undefined, MAX_DOORS]}
      material={materials}
      renderOrder={4}
      visible={instanceCount > 0}
    >
      <instancedBufferAttribute attach="geometry-attributes-openRatio" args={[state.openRatioArray, 1]} />
      <instancedBufferAttribute attach="geometry-attributes-doorMeta" args={[state.doorMetaArray, doorMetaSize]} />
      <instancedBufferAttribute attach="geometry-attributes-roomSlots" args={[state.roomSlotsArray, 2]} />
    </instancedMesh>
  );
}

export type State = {
  animTargets: Map<number, number>;
  box: THREE.BoxGeometry;
  brightnessNode: THREE.UniformNode<"float", number>;
  /** How solid a panel is, from `theme.doors.opacity` — dithered, so part-solid stipples on a light page */
  opacityNode: THREE.UniformNode<"float", number>;
  /** …and its label, from `theme.doors.labelOpacity` */
  labelOpacityNode: THREE.UniformNode<"float", number>;
  /** `1` where a door fades by dissolving, not by coverage — from `theme.doors.dissolve` */
  dissolveNode: THREE.UniformNode<"float", number>;
  /** Which map `byKey` describes, so a rebuild knows whether its live state still applies */
  builtMapKey: null | string;
  /** And which geomorphs, the map key alone changing a beat before they do */
  builtGmsHash: number;
  byKey: { [gmDoorKey in Geomorph.GmDoorKey]: Geomorph.DoorState };
  inst: null | THREE.InstancedMesh;
  /** Total number of doors across all `w.gms`; also the InstancedMesh's instance count */
  instanceCount: number;
  /** `toInstanceId[gmId][doorId]` is the dense instanceId */
  toInstanceId: number[][];
  /** Inverse of `toInstanceId`, keyed by instanceId */
  fromInstanceId: Record<number, Geomorph.GmDoorId>;
  /** Label or iconKey. */
  labelToLayer: Map<string, number>;
  /** What the labels were last drawn from, so a boot draws them once */
  labelsKey: string;
  /** Bumped by an hmr of this file, so the effect below re-runs — see `__JUST_HMR_DOORS__` */
  lastHmr: number;
  openRatioArray: Float32Array;
  /** Per instance, the slots of the two rooms it joins — see `service/room-slots` */
  roomSlotsArray: Float32Array;
  /** Bumped whenever a door may become seen through or not */
  seenChanges: number;
  /** Per-instance `[slideSign, frontLayer, backLayer, isHull]` */
  doorMetaArray: Float32Array;
  /** Does this door's +z face show its BACK label? Cpu-only, so the shader needs no swap */
  flipped: Uint8Array;
  /**
   * Where a line crosses the band of traffic through `door` — the band a body walking through
   * would need, rather than the doorway itself. Points on the line are `a + d·t` with `d` a unit
   * vector, so `t` is a distance along it from `a`. Returns the range `[tLo, tHi]` of those points
   * in the band — every point of the line between them is, none outside — or `null` if none is.
   * `park` uses this on each wall segment to cut out the stretch a door's traffic needs
   */
  buildByKey: () => void;
  /** (Re)builds `toInstanceId`/`fromInstanceId`/`instanceCount`; returns `instanceCount` */
  buildInstanceIds: () => number;
  cancelClose: (door: Geomorph.DoorState) => void;
  decodeInstanceId: (instanceId: number) => Geomorph.GmDoorId & {
    seg: [Geom.Vect, Geom.Vect];
    hull: boolean;
  };
  /**
   * For example `path` could be corners of agent.
   */
  doesPathIntersectDoor(path: Geom.VectJson[], door: Geomorph.DoorState): boolean;
  drawDoorTextures: () => void;
  encodeGmDoorId: (gmId: number, doorId: number) => number;
  isOpen: (gmId: number, doorId: number) => boolean;
  /** Open, or on its way open: where it will rest. `door.open` changes only once it gets there */
  isHeadedOpen: (door: Geomorph.DoorState) => boolean;
  /** Open, or on its way either way: seen through from the moment it starts to open, until it has shut */
  isSeenThrough: (gdKey: Geomorph.GmDoorKey) => boolean;
  /** Toggles when `open` is `undefined`. */
  forceDoor: (gmId: number, doorId: number, open?: boolean) => void;
  /** Sets each door's `partners`: a hull door's twin, or a double door's other half */
  linkPartners: () => void;
  onDoorChanged: (instanceId: number, target: number) => void;
  onTick: (delta: number) => void;
  /** Snaps open each held door saved open, e.g. after a reload, paused or not */
  openHeld: () => void;
  positionInstances: () => void;
  /** Sets doors straight to these open ratios, by gdKey, ending any animation or pending close, e.g. for `lockstep` */
  setRatios: (ratios: { [gdKey: string]: number }) => void;
  /**
   * Opens the door with no animation, as though it had always been open — for a door that must
   * already be open on the first drawn frame. Returns `false` for a sealed or already open door
   */
  snapOpen: (door: Geomorph.DoorState) => boolean;
  /** Sets `brightnessNode`'s value — called by `onChangeTheme` (see `use-world-events.ts`), never `.value` directly */
  setBrightness: (next: number) => void;
  /** Sets `opacityNode`'s value, and the label's — its own, else the same. Called by `onChangeTheme` */
  setOpacity: (next: number, label?: number) => void;
  /** Sets `dissolveNode`'s value — called by `onChangeTheme` */
  setDissolve: (next: boolean) => void;
  /** Save which doors are locked and held, and their `auto` and `proximity`, for `w.mapKey`. `buildByKey` restores them */
  persistLocks: () => void;
  /** Lock and hold exactly these doors, e.g. having restored them from another world. `flags` override the map's */
  applyLocks: (gdKeys: string[], heldKeys?: string[], flags?: Record<string, DoorFlags>) => void;
  /** Lock exactly the doors the map itself asks for, hold none, and take its `auto` and `proximity` */
  resetLocks: () => void;
  sendDataToGpu: () => void;
  /** Every door, with its open ratio, to the nav worker's raycasts */
  sendToRaycast: () => void;
  toggleDoor: (door: Geomorph.DoorState, opts?: Geomorph.ToggleDoorOpts) => boolean;
  toggleLock: (door: Geomorph.DoorState, opts?: Geomorph.ToggleLockOpts) => boolean;
  /** Hold the door as it is, open or shut, else let it go, and save it. Only a press or a holder then changes it */
  setHeld: (door: Geomorph.DoorState, held: boolean) => void;
  /** Sets and saves `auto` (opens to an npc coming by) or `proximity` (stays open whilst anyone is near) */
  setFlag: (door: Geomorph.DoorState, flag: keyof DoorFlags, next: boolean) => void;
  /** Tint this door's switches to match `door.locked` and `door.held` */
  syncLockTint: (door: Geomorph.DoorState) => void;
  /** Re-apply every door's switch tint, e.g. once decor has been rebuilt */
  syncLockTints: () => void;
};

/** The door's rim, dark against its lit faces */
const doorEdgeColor = "#333333";
const doorSpeed = 4;
const doorOpenTarget = 0.98;
const doorOpenTest = 0.8;
/** How many floats each instance has in `doorMetaArray` */
const doorMetaSize = 4;
/** Metres apart two doors' ends may be and still meet, as a double door's halves */
const partnerMeetMetres = 0.05;
/** Offsets within each instance's `doorMetaArray` entry */
const SLIDE_SIGN = 0;
/** These are the +z and -z faces, already oriented — see `state.flipped` */
const FRONT_LAYER = 1;
const BACK_LAYER = 2;
/** `1` for a hull door, which never alpha-fades — see `alphaFade` */
const IS_HULL = 3;
/** Layers of `w.texDoorLabel` which every door shares */
const LAYER_PLAIN = 0;
/** A face left undrawn: a twinned hull door's back, which its twin's front covers */
const NO_FACE = -1;
const tmpMat = new Mat();
const tmpV1 = new Vect();
const tmpV2 = new Vect();
/** Metres a door is short of its doorway, along it */
const doorEndGap = 0.01;
/** Metres off its face a door asks the player light about: past its own occluder by more than the light's softening */
const doorLightLift = 0.12;
const tmpMat4 = new THREE.Matrix4();
const zeroMat4 = new THREE.Matrix4();

/** A door's `auto` and `proximity` as its map has them. Every hull door is auto */
function mapFlagsOf({ hull, connector }: Pick<Geomorph.DoorState, "hull" | "connector">): Required<DoorFlags> {
  const auto = hull === true || connector.meta.auto === true;
  return { auto, proximity: connector.meta.proximity ?? auto };
}

import.meta.hot?.on("vite:beforeUpdate", (payload) => {
  const updatedThisFile = payload.updates.some((update) => update.path.endsWith("Doors.tsx"));
  if (import.meta.hot && updatedThisFile) {
    import.meta.hot.data.__JUST_HMR_DOORS__ = true;
  }
});
