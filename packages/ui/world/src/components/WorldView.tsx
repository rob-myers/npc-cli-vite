import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { cn, ExhaustiveError, redrawForSnapshotEvent, Tip, useStateRef } from "@npc-cli/util";
import { Vect } from "@npc-cli/util/geom";
import { getRelativePointer, isRMB, isTypingTarget } from "@npc-cli/util/legacy/dom";
import { pause, testNever } from "@npc-cli/util/legacy/generic";
import { PlayIcon } from "@phosphor-icons/react";
import { type MapControlsProps, PerspectiveCamera, Stats } from "@react-three/drei";
import { Canvas, events as createPointerEvents, type RootState, useFrame } from "@react-three/fiber";
import type { DefaultGLProps } from "@react-three/fiber/dist/declarations/src/core/renderer";
import debounce from "debounce";
import { deltaAngle } from "maath/misc";
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useContext, useEffect } from "react";
import useMeasure from "react-use-measure";
import { float, instanceIndex, output, pass, uniform, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import {
  cameraRefAspect,
  cameraSpeed,
  compilingShadersText,
  crosshairY,
  defaultCameraMinDistance,
  defaultCameraMode,
  embodiedSnapArm,
  embodiedSnapCancel,
  embodiedZoomInRate,
  frontierConfig,
  maxCanvasPixels,
  rgbShiftPx,
  roomLabel,
  unfoldDelayMs,
} from "../const.env";
import { WorldPausedPillContext } from "../paused-pill";
import type { WorldUiMeta } from "../schema";
import {
  type CameraControls as BaseCameraControls,
  defaultZoomSettleRate,
  zoomCommitIn,
} from "../service/camera-controls";
import {
  cameraPresetStepByKey,
  distanceOfView,
  getDefaultCameraView,
  getPresetCameraView,
  getZoomStops,
  stepCameraPreset,
} from "../service/camera-view";
import { pipelinesSettled, prepareBootPipelines } from "../service/defer-pipelines";
import { createExtraFx, type ExtraFx, type ExtraFxKey, parseExtraFxKey, warpExtraFxUv } from "../service/extra-fx";
import { computeIntersectionNormal, getTempInstanceMesh } from "../service/geometry";
import {
  applyNpcOutline,
  createNpcMaskMrt,
  type NpcMaskMrt,
  npcOutlineUid,
  syncNpcOutlineWidth,
} from "../service/npc-outline";
import { decodeNpcPickId, decodePick, type NpcBodyPart } from "../service/pick";
import { createPlayerFrontier, type PlayerFrontier } from "../service/player-frontier";
import { createPlayerLight, type PlayerLight } from "../service/player-light";
import { createPostProcessing, type PostProcessing as PostProcessingType } from "../service/post-processing";
import { createRgbShift, type RgbShiftFx } from "../service/rgb-shift";
import { createRoomOutline, type RoomOutline } from "../service/room-outline";
import { createRoomSlots, type RoomSlots } from "../service/room-slots";
import {
  type CameraView,
  getSiteStore,
  getWorldMapStore,
  getWorldStore,
  type PersistedCamera,
  type PersistedNpcs,
} from "../service/storage";
import { selectAs } from "../service/tsl";
import { getWorldFlag, setWorldFlag } from "../service/world-flags";
import { CameraControls, type CameraModeType } from "./CameraControls";
import CrossHair from "./CrossHair";
import {
  createFadeRooms,
  type FadeRooms,
  type FadeRoomsMode,
  MODE_FADE_SECS,
  nextFadeRoomsMode,
  parseFadeRoomsMode,
} from "./fade-rooms";
import LightSweep from "./LightSweep";
import LookMark from "./LookMark";
import type { Npc } from "./npc";
import { WorldContext } from "./world-context";

export function WorldView(props: React.PropsWithChildren) {
  const { uiStoreApi } = useContext(UiContext);
  const w = useContext(WorldContext);
  const PausedPill = useContext(WorldPausedPillContext);

  /** Every setting we persist — see `service/storage.ts`. Memoised per `worldKey` */
  const store = getWorldStore(w.key);
  const saved = store.read();

  const state = useStateRef(
    (): State => ({
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      pixelRatio: { native: 1, used: 1 },
      canvas: null as any,
      pausedEl: null,
      warming: false,
      cameraMode: initialCameraMode(saved.cameraMode, w.touchDevice),
      // `follow` used to be a mode of its own: one stored from before becomes `free` with the
      // follow option ON, which is what it meant
      follow: (saved.cameraMode as string) === "follow" || saved.follow === true,
      embodiedFrom: 0,
      embodiedDragging: false,
      embodiedPeak: 0,
      zoomPan: null,
      zoomCrossEl: null,
      zoomCrossFadeMs: 0,
      zoomInSlow: false,
      clickIds: [],
      cameraView: readCameraView(),
      controls: null as any,
      ctrlOpts: {
        minAzimuthAngle: -Infinity,
        maxAzimuthAngle: +Infinity,
        minPolarAngle: 0,
        maxPolarAngle: Math.PI / 2 - Math.PI / 8,
        // from the saved framing, as `ctrlOpts` is reset on hmr — see `setCameraView`
        ...getZoomStops(readCameraView()),
        panSpeed: 2,
        // touch gestures have far less travel than a mouse drag/wheel, so they need more per-pixel
        rotateSpeed: w.touchDevice ? cameraSpeed.rotate.touch : cameraSpeed.rotate.desktop,
        zoomSpeed: w.touchDevice ? cameraSpeed.zoom.touch : cameraSpeed.zoom.desktop,
      },
      ...openingCamera(
        (uiStoreApi.getUi(w.id)?.meta as undefined | WorldUiMeta)?.cameraOnPlayer === true,
        saved.cameraInitial,
        getWorldMapStore(w.key, w.mapKey).read().npcs,
      ),
      persistedCamera: null,
      lookAtAnimId: 0,
      lookingAt: false,
      lastPointer: {
        downId: -1,
        epochMs: 0,
        longPressTimer: 0,
        longPress: false,
        move: new Vect(),
        down: new Vect(),
        rightPress: false,
        multi: false,
        pick: null,
      },
      pickedAt: null,
      lookMark: null,
      foldNode: uniform(1),
      labelReveal: uniform(1),
      labelRevealAnimId: 0,
      labelZoomFade: uniform(1),
      labelScale: uniform(1),
      objectPick: uniform(0),
      playerLight: createPlayerLight(),
      // by getter: an hmr of the light rebuilds it — see `reset` — and this must follow. A reading
      // asks for a frame, so the camera adapts to a door opening ahead of a player standing still
      playerFrontier: createPlayerFrontier(
        () => state.playerLight,
        () => w.r3f?.invalidate(),
      ),
      frontierMs: 0,
      frontierResumeMs: 0,
      frontierSpeed: 0,
      followMs: 0,
      frontierOffset: { x: 0, z: 0, ...store.read().cameraInitial?.offset },
      frontierHold: false,
      loosePressed: false,
      keysDown: new Set(),
      lastKeyMs: 0,
      fTimer: 0,
      compassPoint: 0,
      wasdSkew: 0,
      wasdHeading: null,
      compassSnap: false,
      wasdAlignMs: null,
      wasdPolledMs: 0,
      postFx: createPostProcessing(),
      scenePass: null,
      rgbShiftFx: createRgbShift(),
      extraFx: createExtraFx(),
      roomOutlineFx: createRoomOutline(),
      fadeRoomsFx: createFadeRooms(parseFadeRoomsMode(saved.fadeRoomsMode)),
      roomSlots: createRoomSlots(),
      pickDoors: uniform(saved.pickDoors === false ? 0 : 1),
      objectPickScale: 0.5, // don't pick walls by default
      pickRT: createPickRT(1),
      npcMaskMrt: null,
      npcOutlineLight: uniform(0),
      busy: null,
      postProcessing: saved.postProcessing,
      npcOutline: saved.npcOutline,
      roomOutline: saved.fadeRoomOutlines,
      rgbShift: saved.rgbShift,
      statsShown: saved.statsShown === true,
      extraFxEnabled: saved.extraFxEnabled === true,
      extraFxKey: parseExtraFxKey(saved.extraFxKey),
      fadeRoomsMode: parseFadeRoomsMode(saved.fadeRoomsMode),
      litNpcsEnabled: uniform(saved.litNpcsEnabled === false ? 0 : 1),
      // each is 0..1, driving a `mix` so 0 is exactly identity
      raycaster: new THREE.Raycaster(),

      computePixelUv(e) {
        // handle fractional device pixel ratio e.g. 2.625 on Pixel
        const glPixelRatio = w.r3f.gl.getPixelRatio();
        const { left, top } = (e.target as HTMLElement).getBoundingClientRect();
        const u = ((e.clientX - left) * glPixelRatio) / state.canvas.width;
        const v = ((e.clientY - top) * glPixelRatio) / state.canvas.height;
        return state.postProcessing === true && state.extraFxEnabled === true
          ? warpExtraFxUv(state.extraFxKey, u, v)
          : { u, v };
      },
      async createRenderer(props) {
        const canvas = props.canvas as HTMLCanvasElement;

        // three seeds its *logical* size from `canvas.width` (see `CanvasTarget`),
        // which otherwise defaults to 300x150. It must not be scaled by the pixel
        // ratio, which `setPixelRatio` applies below i.e. `canvas.width = w * ratio`.
        canvas.width = state.bounds.width;
        canvas.height = state.bounds.height;

        const renderer = new THREE.WebGPURenderer({
          canvas,
          alpha: true,
          antialias: true,
          logarithmicDepthBuffer: true,
          powerPreference: "high-performance",
        });
        renderer.onDeviceLost = (event) => {
          console.warn("WebGPU device lost", event);
        };

        // before `init`, so attachments are created at the drawing buffer size,
        // rather than at 1x whilst the canvas is already scaled. Matches the `dpr`
        // given to `<Canvas>`, so r3f's own `setPixelRatio` is a no-op.
        renderer.setPixelRatio(state.pixelRatio.used);

        await renderer.init();
        return renderer;
      },
      forceUpdate(delta = 0) {
        // in lockstep, a playing World is ticked by its steps alone: a tick between them lands as a frame falls
        const lockstepPlaying = w.gameTime.step !== null && w.disabled === false;
        if (w.npc !== null && lockstepPlaying === false) {
          w.npc.onTick(delta);
          w.e.postNpcTick();
        }
        w.r3f?.invalidate();
        w.update();
      },
      forwardWheel(e) {
        // overlays are siblings of the canvas, so their wheel events never reach the controls
        e.stopPropagation();
        state.canvas.dispatchEvent(new WheelEvent(e.nativeEvent.type, e.nativeEvent));
      },
      forwardPointer(e) {
        e.stopPropagation();
        state.canvas.dispatchEvent(new PointerEvent(e.nativeEvent.type, e.nativeEvent)); // the controls capture it
      },
      async runBusy(text, task) {
        const shownAt = Date.now();
        state.busy = text;
        state.update();
        await awaitPaint(); // the overlay is on screen before the work blocks the thread
        try {
          await task();
        } finally {
          // the work itself is usually a shader compile, which lands in the NEXT frame — so ask for
          // one and wait until it has been painted
          w.r3f?.invalidate();
          await awaitPaint();
          // a quick task would otherwise flicker the overlay, so it stays up a while regardless
          await pause(Math.max(0, busyMinMs - (Date.now() - shownAt)));
          state.busy = null;
          state.update();
        }
      },
      getPickedFromPixel([r, g, b, _a]) {
        // console.log(`pixel`, { r, g, b, a: _a });
        const pick = decodePick(r, g, b);

        if (pick === null) {
          return null;
        }

        switch (pick.type) {
          case "floor": {
            const gmId = pick.instanceId;
            const gm = w.gms[gmId];
            if (!gm) return null;
            return { ...pick, gmId, gmKey: gm.key, floor: true };
          }
          case "ceiling": {
            const gmId = pick.instanceId;
            const gm = w.gms[gmId];
            if (!gm) return null;
            return { ...pick, gmId, gmKey: gm.key, ceiling: true };
          }
          case "wall": {
            const decoded = w.wall.decodeInstanceId(pick.instanceId);
            return { ...pick, wall: true, ...decoded };
          }
          case "obstacle": {
            const decoded = w.obs.decodeInstanceId(pick.instanceId);
            return { ...pick, obstacle: true, ...decoded };
          }
          case "door": {
            const decoded = w.door.decodeInstanceId(pick.instanceId);
            return { ...pick, door: true, ...decoded };
          }
          case "decor":
          case "decorShape":
          case "runtimeDecor":
          case "runtimeDecorShape": {
            // four meshes, each with ids of its own: all are picked as "decor"
            const runtime = pick.type === "runtimeDecor" || pick.type === "runtimeDecorShape";
            const shape = pick.type === "decorShape" || pick.type === "runtimeDecorShape";
            const decoded = w.decor.decodeInstanceId(pick.instanceId, runtime, shape);
            if (!decoded) return null;
            return { ...pick, type: "decor", decor: true, runtime, shape, ...decoded, decorKey: decoded.decorKey };
          }
          case "debugPoint": {
            const decoded = w.debug.decodeDebugPointInstanceId(pick.instanceId);
            if (!decoded) return null;
            return { ...pick, debugPoint: true, ...decoded };
          }
          case "spot": {
            const spot = w.spots.drawn[pick.instanceId];
            if (spot === undefined) return null;
            const decor = spot.decorKey == null ? undefined : w.decor.byKey[spot.decorKey];
            const base = { ...pick, spot: true, spotKey: spot.key } as const;
            // a doable's acts as its decor, a door's toggles its door, any other's walks there
            if (decor !== undefined) return { ...base, ...decor.meta, decorKey: decor.key };
            if (spot.kind === "door") return { ...base, gdKey: spot.gdKey };
            return { ...base, floor: true };
          }
          case "npc": {
            const { pickId, jointIndex } = decodeNpcPickId(pick.instanceId);
            const npc = w.npc.byPickId[pickId];
            if (npc === undefined) return null;
            const bodyPart = npc.skinnedMesh.skeleton.bones[jointIndex]?.name as NpcBodyPart;
            return {
              ...pick,
              instanceId: pickId,
              npcKey: npc.key,
              bodyPart,
              npc: true,
              ...w.npc.npcToRoom.get(npc.key),
            };
          }
          default:
            throw new ExhaustiveError(pick);
        }
      },
      getRaycastIntersection(e, picked) {
        let mesh: THREE.Mesh;

        const uv = state.computePixelUv(e);
        if (uv === null) return null;
        const normalizedDeviceCoords = new THREE.Vector2(-1 + 2 * uv.u, +1 - 2 * uv.v);
        w.view.raycaster.setFromCamera(normalizedDeviceCoords, state.controls?.object ?? w.r3f.camera);

        switch (picked.type) {
          case "floor":
            mesh = getTempInstanceMesh(w.floor.inst as THREE.InstancedMesh, picked.instanceId);
            break;
          case "wall":
            mesh = getTempInstanceMesh(w.wall.inst as THREE.InstancedMesh, picked.instanceId);
            break;
          case "npc": {
            const npc = w.npc.npc[picked.npcKey];
            mesh = npc.skinnedMesh;
            break;
          }
          case "door":
            mesh = getTempInstanceMesh(w.door.inst as THREE.InstancedMesh, picked.instanceId);
            break;
          case "obstacle":
            mesh = getTempInstanceMesh(w.obs.inst, picked.instanceId);
            // a skirt carries its OBSTACLE's pick id, so the ray may have gone through one of those
            // and miss the top — fall back to the top's centre, the obstacle being what was picked
            // either way. `center` is in the geomorph's space, hence the matrix
            if (state.raycaster.intersectObject(mesh).length === 0) {
              const gm = w.gms[picked.gmId];
              const { center, height } = gm.obstacles[picked.obstacleId];
              const at = gm.matrix.transformPoint({ x: center.x, y: center.y });
              const point = new THREE.Vector3(at.x, height, at.y);
              return { distance: point.distanceTo(state.raycaster.ray.origin), point, object: mesh, normal: up };
            }
            break;
          case "ceiling":
            mesh = getTempInstanceMesh(w.ceil.inst as THREE.InstancedMesh, picked.instanceId);
            break;
          case "decor":
            // `Guns` draws one lying about, so it lands on its middle
            if (w.guns?.lying.has(picked.decorKey) === true) {
              const { bounds, meta } = w.decor.byKey[picked.decorKey];
              const point = new THREE.Vector3(bounds.center.x, meta.y ?? 0, bounds.center.y);
              const distance = point.distanceTo(state.raycaster.ray.origin);
              return { distance, point, object: w.guns.gun.mesh, normal: up };
            }
            mesh = getTempInstanceMesh(
              w.decor.batchOf(picked.runtime === true, picked.shape === true).inst,
              picked.instanceId,
            );
            break;
          case "debugPoint":
            mesh = getTempInstanceMesh(w.debug.debugPointsInst as THREE.InstancedMesh, picked.instanceId);
            break;
          case "spot": {
            // its icon stands off the floor, so it lands on the spot itself
            const spot = w.spots.drawn[picked.instanceId];
            if (spot === undefined) return null;
            const point = new THREE.Vector3(spot.x, 0, spot.y);
            return {
              distance: point.distanceTo(state.raycaster.ray.origin),
              point,
              object: w.spots.iconsInst,
              normal: up,
            };
          }
          default:
            throw testNever(picked);
        }

        const [intersection] = state.raycaster.intersectObject(mesh);
        if (!intersection) return null;

        intersection.normal = computeIntersectionNormal(mesh, intersection);
        return intersection;
      },
      isPointDiffDrag(pointA, pointB) {
        return tmpVect.copy(pointA).distanceTo(pointB) > (w.touchDevice === true ? 20 : 5);
      },
      onCameraStart() {
        state.frontierHold = false; // the view is theirs again
        state.loosePressed = true; // `loose` waits whilst it is
      },
      onCameraEnd() {
        state.loosePressed = false;
        if (state.cameraMode === "loose" && state.follow === true && state.controls !== null) {
          // no momentum, so the follow starts on release rather than once a coast runs down
          state.controls.u.panOffset.set(0, 0, 0);
          state.controls.sphericalDelta.set(0, 0, 0);
        }
        // a drag released without momentum dispatches no further change: the compass dial needs a
        // frame to see the release at all — see `detentEmbodiedAzimuth`
        w.r3f?.invalidate();
      },
      persistCamera() {
        // per frame, so it must cost nothing when nothing moved
        if (cameraDidNotChange(state.persistedCamera, state.controls) === true) return;
        const { spherical, target, maxDistance, minDistance } = state.controls;
        if (!Number.isFinite(spherical.radius + target.x + target.z)) return; // else a reload restores it
        const cameraInitial: PersistedCamera = {
          azimuthal: spherical.theta,
          polar: spherical.phi,
          position: { x: target.x, y: spherical.radius, z: target.z },
          stops: [maxDistance, minDistance],
          offset: { ...state.frontierOffset },
        };
        state.persistedCamera = cameraInitial;
        store.patch({ cameraInitial });
      },
      restoreStops(controls) {
        // read as the zoom is seeded: the props' stops reach a new instance after its ref
        if (controls?._zoomSeeded === false) controls.openStops = store.read().cameraInitial?.stops ?? null;
      },
      onZoomWheel(e) {
        const { controls } = state;
        if (controls === null || state.canvas === null) return;
        if (e.target !== state.canvas) return; // e.g. scrolling a card, or an overlay's before `forwardWheel`
        if (state.isEmbodied() === false) {
          // The controls zoom to the cursor themselves, so we only mark its ground point.
          // Not whilst following, when the zoom is the player's.
          if (e.deltaY >= 0 || state.getFollowGoal(tmpGoal) === true) return;
          const rect = state.canvas.getBoundingClientRect();
          tmpNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
          state.raycaster.setFromCamera(tmpNdc, controls.object as THREE.PerspectiveCamera);
          if (state.raycaster.ray.intersectPlane(groundPlane, tmpGroundHit) === null) return;
          state.setCrosshair(tmpGroundHit);
          state.zoomCrossFadeMs = performance.now() + freeCrossHoldMs; // it begins to go then
          w.r3f?.invalidate();
          return;
        }

        // a zoom-in aims at the cursor's ground point and pans towards it, so that it ends up still
        // under the pointer — or CENTRED, following. Aimed once the zoom has COMMITTED:
        // re-aiming then would raycast from the already-panned camera. Before that the camera has
        // barely moved, and the cursor may well have — so a wheel elsewhere re-aims at once, rather
        // than waiting on the settle back out and the crosshair's fade. Only the destination
        // moves, so the pan keeps its progress. It rides the zoom, so it also needs zoom left
        if (e.deltaY >= 0) return;
        if (state.zoomPan !== null && controls.zoomProgress > zoomCommitIn) return;
        if (1 - controls.zoomProgress < zoomPanMinSpan) return;

        const following = state.getFollowGoal(tmpGoal) === true;
        if (following) {
          // following, the zoom is theirs: it heads for them wherever the cursor is
          tmpGroundHit.set(tmpGoal.x, 0, tmpGoal.z);
        } else {
          const rect = state.canvas.getBoundingClientRect();
          tmpNdc.set(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
          state.raycaster.setFromCamera(tmpNdc, controls.object as THREE.PerspectiveCamera);
          if (state.raycaster.ray.intersectPlane(groundPlane, tmpGroundHit) === null) return;

          // a shallow ray meets the ground hundreds of metres out — keep the aim to what is in view
          const maxPan = state.ctrlOpts.maxDistance;
          if (tmpGroundHit.distanceTo(controls.target) > maxPan) {
            tmpGroundHit.sub(controls.target).setLength(maxPan).add(controls.target);
          }
        }

        // the crosshair marks that point. The view shrinks ABOUT it, which is what holds it under the
        // pointer: so the target ends as far short of it as the view will have shrunk
        tmpAim.copy(tmpGroundHit);
        if (following === false) {
          tmpGroundHit.lerp(controls.target, Math.min(1, controls.minDistance / controls.spherical.radius));
        }

        if (state.zoomPan !== null) {
          state.zoomPan.to.copy(tmpGroundHit); // re-aimed, see above
        } else {
          state.zoomPan = {
            from: controls.target.clone(),
            to: tmpGroundHit.clone(),
            lastTarget: controls.target.clone(),
            lastTheta: controls.spherical.theta,
            lastBeta: 0,
            fromProgress: controls.zoomProgress,
          };
        }
        state.zoomInSlow = true; // until the ZOOM finishes, not just the pan
        if (following === false) state.setCrosshair(tmpAim);
        w.r3f?.invalidate();
      },
      getWasdDirection() {
        state.wasdPolledMs = performance.now(); // whatever the keys steer asks every step
        const right = (state.keysDown.has("d") ? 1 : 0) - (state.keysDown.has("a") ? 1 : 0);
        const up = (state.keysDown.has("w") ? 1 : 0) - (state.keysDown.has("s") ? 1 : 0);
        if (state.controls === null) return new Vect(0, 0); // remounting: none yet
        // The w-key heads up the screen, snapped onto a world axis near it
        const heading = state.syncWasdHeading() ?? snapHeading(state.controls.spherical.theta);
        const [sin, cos] = [Math.sin(heading), Math.cos(heading)];
        return new Vect(right * cos - up * sin, -right * sin - up * cos);
      },
      syncWasdHeading() {
        const held = wasdKeys.some((key) => state.keysDown.has(key));
        const { wasdHeading } = state;
        /**
         * Held keys keep the heading, so turning the camera doesn't swerve them.
         * Exception: when `alignWasdAzimuth` turns the view it is read off the view until snap onto world axis.
         */
        const kept = wasdHeading !== null && (isOnAxis(wasdHeading) || state.isWasdDriven() === false);
        state.wasdHeading = held === false ? null : kept ? wasdHeading : snapHeading(state.controls.spherical.theta);
        return state.wasdHeading;
      },
      isWasdDriven() {
        return performance.now() - state.wasdPolledMs < wasdAlign.drivenMs;
      },
      alignWasdAzimuth(spherical) {
        const { controls } = state;
        /** The world axis nearest the view, and how far the view is off it */
        const axis = axisOf(spherical.theta);
        const skew = deltaAngle(axis, spherical.theta);
        if (state.wasdHeading === null || state.isWasdDriven() === false || Math.abs(skew) <= compassSnapRad) {
          // let go, or snapped: the view stays where it got to
          if (state.wasdAlignMs !== null) controls.sphericalDelta.theta = 0;
          state.wasdAlignMs = null;
          return;
        }
        // the user's own turn, or a `lookAt`, comes first
        if (controls.pointers.length > 0 || state.lookAtAnimId !== 0) return;
        const now = performance.now();
        const secs = Math.min(0.1, (now - (state.wasdAlignMs ?? now - 16)) / 1000);
        state.wasdAlignMs = now;
        // just within snapping, slowing as it nears. `update` turns by this times its damping
        const left = deltaAngle(spherical.theta, axis + Math.sign(skew) * (compassSnapRad - wasdAlign.insideRad));
        const speed = THREE.MathUtils.clamp(
          Math.abs(left) / wasdAlign.secs,
          wasdAlign.minRadPerSec,
          wasdAlign.maxRadPerSec,
        );
        controls.sphericalDelta.theta =
          (Math.sign(left) * Math.min(Math.abs(left), speed * secs)) / controls.azimuthalDampingFactor;
        w.r3f?.invalidate();
      },
      getFollowedPlayer() {
        const player = w.player?.get();
        return state.follow === true || state.frontierHold === true ? player : undefined;
      },
      getFollowGoal(out) {
        const player = state.getFollowedPlayer();
        if (player === undefined) return false;
        out.x = player.position.x;
        out.z = player.position.z;
        // held towards the frontier, eased back to none once it is not framed — see `easeFrontier`
        out.x += state.frontierOffset.x;
        out.z += state.frontierOffset.z;
        return true;
      },
      getFrontierOffset(out, max, min) {
        if (state.framesFrontier() === false || state.playerFrontier.ahead(tmpAhead) === false) {
          return false;
        }
        let offsetX = tmpAhead.x * frontierConfig.panFrac;
        let offsetZ = tmpAhead.z * frontierConfig.panFrac;
        const { controls } = state;
        const camera = controls.object;
        const view = camera.matrixWorldInverse;
        /** How much further back the camera will rest, once the zoom lands */
        const back =
          max + (min - max) * controls.zoomProgress + tmpProjected.copy(controls.target).applyMatrix4(view).z;
        // measured off the player, not the target, which need not rest at any particular height
        const player = state.getFollowedPlayer();
        const floorY = player?.position.y ?? controls.target.y;
        /** The top of them in frame: their head, or their label over it */
        const topY = Math.max(floorY + npcDims.height, player?.getLabelPosition(tmpLabel).y ?? -Infinity);
        // shortened until their feet, head and label are in frame. Perspective takes a few passes
        for (let i = 0; i < 4; i++) {
          const x = controls.target.x - offsetX;
          const z = controls.target.z - offsetZ;
          const feet = getOffCentre(tmpProjected.set(x, floorY, z), camera, back);
          const head = getOffCentre(tmpProjected.set(x, topY, z), camera, back);
          const over = Math.max(feet, head) * frontierConfig.margin;
          if (over <= 1) break;
          offsetX /= over;
          offsetZ /= over;
        }
        out.x = offsetX;
        out.z = offsetZ;
        return true;
      },
      getCrosshairPivot() {
        const el = state.zoomCrossEl;
        // not whilst following: the target is the player's, and a slide of it would only be undone
        return state.getFollowedPlayer() === undefined && el !== null && el.visible === true ? el.position : null;
      },
      setCrosshair(at) {
        const el = state.zoomCrossEl;
        if (el === null) return;
        el.position.set(at.x, crosshairY, at.z);
        el.visible = true;
        (el.material as THREE.MeshBasicMaterial).opacity = 1;
        state.zoomCrossFadeMs = 0; // a fresh aim cancels any fade underway
      },
      /**
       * Rebuild the camera about `target` from `spherical` and re-aim it. `update` has already aimed at
       * the target it had BEFORE our writes, so without this each frame renders a new position
       * through the last one's orientation — seen as jitter
       */
      placeCamera(spherical) {
        const { controls } = state;
        tmpLookAtOffset.setFromSpherical(spherical);
        controls.object.position.copy(controls.target).add(tmpLookAtOffset);
        controls.object.lookAt(controls.target);
        controls.object.updateMatrixWorld();
      },
      onCameraFrame(spherical) {
        // outside the mode check, so a fade underway still finishes if the mode changes beneath it
        state.fadeCrosshair();
        // wherever the camera has got to — a gesture's end fires before its damping has, and a
        // follow or a frontier ease has no end at all. The store debounces the write
        state.persistCamera();

        // where the w-key heads: held whilst a move key is down, else up the screen, snapped near an axis
        const heading = state.syncWasdHeading() ?? snapHeading(spherical.theta);
        const quarter = Math.round(heading / halfPi);
        const compassPoint = quarter & 3;
        // the point's true bearing on screen, so the compass never jumps as the w-key snaps. In coarse steps, redrawn a few times a turn
        const wasdSkew = Math.round(deltaAngle(quarter * halfPi, spherical.theta) / compassSkewStep) * compassSkewStep;
        if (compassPoint !== state.compassPoint || wasdSkew !== state.wasdSkew) {
          Object.assign(state, { compassPoint, wasdSkew });
          w.hud?.syncCompass();
        }

        const { controls } = state;
        // the LIVE stops rather than the persisted ones: `easeFrontier` draws both in, and the
        // view is no less zoomed out, or in, for standing at a wall
        const min = controls.minDistance;
        const max = controls.maxDistance;
        /** `0` at the inner zoom stop, `1` at the outer one. A raised phaser's follow can make the stops meet */
        const t = max > min ? clamp01((spherical.radius - min) / (max - min)) : 1;

        // a room label thins out as the view comes in: close in the room speaks for itself and its
        // name is mostly in the way. Its SIZE is left alone — being fixed in metres it grows with
        // the room, which is what keeps it attached to the floor rather than floating over it.
        // Measured off the radius rather than `zoomProgress`, which a free (touch) zoom does not
        // keep. Every mode, unlike what follows
        const u = clamp01((t - roomLabel.fadeFrom) / (1 - roomLabel.fadeFrom));
        const eased = u * u * (3 - 2 * u); // eased, so it neither snaps out nor lingers
        // a follow draws the outer stop in, where a label fixed in metres would loom: it keeps
        // the size on screen it has at the persisted stop, and thins
        const { minDistance: inner, maxDistance: outer } = state.ctrlOpts;
        state.labelScale.value = clamp01(max / outer);
        /** `0` with the outer stop as near as `easeFrontier` draws it, `1` at the persisted one */
        const drawnOut = clamp01(
          ((max - inner) / (outer - inner) - frontierConfig.nearFrac) / (1 - frontierConfig.nearFrac),
        );
        state.labelZoomFade.value =
          (roomLabel.nearAlpha + (roomLabel.farAlpha - roomLabel.nearAlpha) * eased) *
          (roomLabel.drawnInAlpha + (1 - roomLabel.drawnInAlpha) * drawnOut);

        // the channels part less the further out the view is, on the same easing: every mode
        const shiftPx = rgbShiftPx.near + (rgbShiftPx.far - rgbShiftPx.near) * eased;
        state.rgbShiftFx.setAmount(shiftPx / Math.max(1, w.r3f.size.width));

        // following, the camera needs no pan, so one finger moves where the player looks instead.
        // Paused they can't turn, so one finger turns the view about them
        // `loose` keeps one finger's pan, which pauses its follow
        const panLocked = state.follow === true && state.cameraMode !== "loose";
        controls.touchLook = panLocked && w.disabled !== true ? w.player.dragLookTowards : null;
        controls.touches.ONE = panLocked && w.disabled === true ? THREE.TOUCH.ROTATE : THREE.TOUCH.PAN;

        if (state.isEmbodied() === false) {
          // a far look frames the frontier in any mode, and eases back once it ends
          const { frontierOffset: offset, ctrlOpts } = state;
          const drawn = controls.maxDistance !== ctrlOpts.maxDistance || controls.minDistance !== ctrlOpts.minDistance;
          if (state.framesFrontier() || offset.x !== 0 || offset.z !== 0 || drawn) state.easeFrontier();
          return;
        }

        // the aimed zoom-in eases slower, a pan and a tilt riding on it — held until the ZOOM
        // ends rather than the pan, since speeding up for its last few percent is felt as a jolt
        if (state.zoomInSlow === true && controls.zoomProgress >= 1 - zoomOutStopEpsilon) {
          state.zoomInSlow = false;
        }
        controls.zoomSettleRate = state.zoomInSlow === true ? embodiedZoomInRate : defaultZoomSettleRate;
        state.easeFrontier();

        // both angles are the user's own at every zoom, but a turn let go whilst `compassSnap` snaps
        controls.enableRotate = true;
        // whilst aiming, a turn tilts or turns, never both
        controls.lockRotateAxis = controls.lockTouchRotateAxis = state.isAiming();

        state.shapeEmbodiedPolar(spherical); // the tilt is theirs, whatever the zoom
        state.advanceZoomPan(spherical);
        state.detentEmbodiedAzimuth(spherical);
        state.alignWasdAzimuth(spherical);
      },
      /**
       * Room labels in or out, over `ms`. Only the first boot uses it: the world is REVEALED there
       * — shown whole, then faded down to the room the player is in as it rises (see
       * `onBootstrapMap`) — and a name that appears with the ship only to go out again a moment
       * later reads as a fault. So they are held back and brought in once that has settled
       */
      revealRoomLabels(to, ms = 0, delayMs = 0) {
        cancelAnimationFrame(state.labelRevealAnimId);
        const from = state.labelReveal.value;
        const startMs = performance.now() + delayMs;
        const step = () => {
          const elapsed = performance.now() - startMs;
          if (elapsed < 0) {
            state.labelRevealAnimId = requestAnimationFrame(step);
            return; // still waiting for the fade it follows
          }
          const t = ms > 0 ? Math.min(1, elapsed / ms) : 1;
          state.labelReveal.value = from + (to - from) * t;
          state.labelRevealAnimId = t < 1 ? requestAnimationFrame(step) : 0;
          w.r3f?.invalidate();
        };
        step();
      },
      /** The crosshair's fade-out, once whatever raised it has arrived */
      fadeCrosshair() {
        if (state.zoomCrossFadeMs === 0 || state.zoomCrossEl === null) return;
        const ratio = (performance.now() - state.zoomCrossFadeMs) / crosshairFadeMs;
        if (ratio >= 1) {
          state.zoomCrossFadeMs = 0;
          state.zoomCrossEl.visible = false;
          return;
        }
        (state.zoomCrossEl.material as THREE.MeshBasicMaterial).opacity = 1 - Math.max(0, ratio);
        w.r3f?.invalidate();
      },
      /**
       * A `embodied` zoom-in's pan, tilt and height are FUNCTIONS of the zoom's progress, so they
       * arrive exactly when it does and a reversal walks them back. Measured against
       * `zoomPanDoneAlpha`, where we let go, so none of them is left a few percent short
       */
      advanceZoomPan(spherical) {
        const { controls, zoomPan } = state;
        if (zoomPan === null) return;
        const alpha = clamp01((controls.zoomProgress - zoomPan.fromProgress) / (1 - zoomPan.fromProgress));
        const beta = Math.min(1, alpha / zoomPanDoneAlpha);

        const rest = 1 - zoomPan.lastBeta;
        if (state.getFollowGoal(tmpGoal) === true) {
          // following, the aim IS the player, so it goes where they go — and the follow's own move
          // of the target this tick is neither a turn nor a pan, and is simply overwritten below
          zoomPan.to.set(tmpGoal.x, 0, tmpGoal.z);
        } else {
          // a TURN slides the rig about its pivot and a PAN translates it, often in the same frame —
          // a turn's damping runs on long after it — so `theta` changing cannot tell them apart.
          // Where the turn alone would have left the target is what separates them
          tmpTurned.copy(zoomPan.lastTarget);
          const dTheta = spherical.theta - zoomPan.lastTheta;
          if (controls._rotateAimed === true && dTheta !== 0) {
            const pivot = controls.u.rotatePivot;
            // where the target is making for is no longer the pivot itself, so it goes round with the target
            for (const turned of [tmpTurned, zoomPan.to]) {
              const vx = turned.x - pivot.x;
              const vz = turned.z - pivot.z;
              turned.x = pivot.x + vx * Math.cos(dTheta) + vz * Math.sin(dTheta); // see `slideAboutPivot`
              turned.z = pivot.z + vz * Math.cos(dTheta) - vx * Math.sin(dTheta);
            }
          }
          // the pan steers where the zoom is going rather than being overwritten
          tmpDrift.copy(controls.target).sub(tmpTurned);
          if (tmpDrift.lengthSq() > 0) {
            zoomPan.to.add(tmpDrift);
            // the crosshair stays where the zoom was aimed, and begins to go. Not for a turn's rounding
            if (state.zoomCrossFadeMs === 0 && tmpDrift.lengthSq() > panFadesCrossSq) {
              state.zoomCrossFadeMs = performance.now();
            }
          }
          // the rest of the path is redrawn from wherever the target now is, as of the progress it had
          // made. Arrived, `from` no longer matters
          if (rest > 1e-3) {
            zoomPan.from.copy(controls.target).addScaledVector(zoomPan.to, -zoomPan.lastBeta).divideScalar(rest);
          }
        }
        zoomPan.lastTheta = spherical.theta;
        zoomPan.lastBeta = beta;

        controls.target.copy(zoomPan.from).lerp(zoomPan.to, beta);
        state.placeCamera(spherical);
        zoomPan.lastTarget.copy(controls.target); // anything else moving it is a pan, see above

        if (alpha < zoomPanDoneAlpha) {
          if (controls.zoomProgress > zoomPan.fromProgress) {
            return void w.r3f?.invalidate(); // still on its way
          }
          state.zoomInSlow = false; // zoomed back out: let go where it began
        }
        // arrived — the zoom's tail is not worth holding the view unsteerable for — or back out
        state.zoomPan = null;
        // unless a pan had it fading already
        if (state.zoomCrossFadeMs === 0) state.zoomCrossFadeMs = performance.now();
      },
      /**
       * Following, the inner zoom stop is the nearest radius that still shows both the player and
       * their frontier, with `frontierConfig.margin` to spare — the view held between them by `followPlayer`
       * — up to the persisted OUTER stop. The outer stop is that by the persisted stops' ratio. Eased, since the frontier jumps as they turn past a doorway, and eased
       * BACK to the persisted stops whenever the view is not following the player — `holdFrontier`
       * only pans, and a free look is as high as ever. `update` re-derives the radius from the
       * stops each frame, so moving the stop is all that moving the camera takes
       */
      easeFrontier() {
        const { controls } = state;
        const offset = state.frontierOffset;
        // following, held until the world has risen and been read. Before then a reading can be far off
        const unread = w.fold.amount < 1 || state.playerFrontier.ahead(tmpAhead) === false;
        if ((state.follow || state.frontierHold) && unread) {
          state.frontierMs = performance.now();
          return;
        }
        const [wanted, wantedMin] = state.getFrontierStops();
        if (state.getFrontierOffset(tmpOffset, wanted, wantedMin) === false) tmpOffset.x = tmpOffset.z = 0;
        if (Number.isFinite(wanted + wantedMin + tmpOffset.x + tmpOffset.z) === false) return; // a NaN sticks in the camera
        if (state.lookAtAnimId !== 0) {
          // a `lookAt` eases the zoom on its own alpha. The pan it tracks eases calmly, else a turn mid-pan swings it
          const at = performance.now();
          const eased = 1 - Math.exp(-frontierConfig.calmRate * Math.min((at - state.frontierMs) / 1000, 0.1));
          state.frontierMs = at;
          state.frontierSpeed = 0;
          offset.x += (tmpOffset.x - offset.x) * eased;
          offset.z += (tmpOffset.z - offset.z) * eased;
          return;
        }
        // measured in time: a demand frameloop's frame gaps vary
        const now = performance.now();
        // paused, held where it is: a look running out stops with the World. Also whilst a finger steers a far
        // look, else the view swims under it. Either way it eases on again once let go
        if (w.disabled === true || (w.player?.farInForce() != null && controls.isDraggingLook())) {
          state.frontierMs = state.frontierResumeMs = now;
          state.frontierSpeed = 0;
          return;
        }
        const deltaSecs = Math.min((now - state.frontierMs) / 1000, 0.1);
        state.frontierMs = now;
        const remaining = wanted - controls.maxDistance;
        const remainingMin = wantedMin - controls.minDistance;
        const remainingOffset = Math.hypot(tmpOffset.x - offset.x, tmpOffset.z - offset.z);
        if (Math.max(Math.abs(remaining), Math.abs(remainingMin), remainingOffset) < frontierConfig.settleUntil) {
          controls.maxDistance = wanted;
          controls.minDistance = wantedMin;
          offset.x = tmpOffset.x;
          offset.z = tmpOffset.z;
          state.frontierSpeed = 0;
          return;
        }
        const player = w.player?.get();
        /** The frontier's only ease, else the zoom and pan creep on. Gentler off the mesh, or drawing back in once a far look ends */
        const rate =
          player?.agentId === null || player?.isFading() === true
            ? frontierConfig.calmRate
            : remaining < 0 && w.player?.farInForce() == null
              ? frontierConfig.backRate
              : frontierConfig.smoothRate;
        // unpaused, back up to speed: an ease is fastest as it sets off
        const eased = 1 - Math.exp(-rate * resumeOf(state.frontierResumeMs, now) * deltaSecs);
        /** Metres still to go, a metre of zoom counting as `zoomWeight` of pan */
        const travel = Math.max(
          remainingOffset,
          frontierConfig.zoomWeight * Math.max(Math.abs(remaining), Math.abs(remainingMin)),
          1e-6,
        );
        // it gathers speed gradually, so a long look eases in. One alpha keeps the pan straight
        state.frontierSpeed = Math.min(
          (eased * travel) / Math.max(deltaSecs, 1e-6),
          state.frontierSpeed + frontierConfig.glideAccel * deltaSecs,
        );
        const alpha = (state.frontierSpeed * deltaSecs) / travel;
        controls.maxDistance += remaining * alpha;
        controls.minDistance += remainingMin * alpha;
        // eased with the zoom, on the same alpha, so the two keep step either way
        offset.x += (tmpOffset.x - offset.x) * alpha;
        offset.z += (tmpOffset.z - offset.z) * alpha;
        w.r3f?.invalidate(); // still on its way
      },
      getFrontierStops() {
        const { controls } = state;
        const { minDistance: min, maxDistance: outer } = state.ctrlOpts;
        // `holdFrontier` only pans. Nor on touch, where the zoom is the pinch's alone, but for a far look's
        const framed = w.touchDevice === false || w.player?.farInForce() != null;
        const player = state.follow === true && framed ? w.player?.get() : undefined;
        let wanted = outer;
        let wantedMin = min;
        if (player !== undefined && state.playerFrontier.ahead(tmpAhead) === true) {
          // the segment's extent along each screen axis, on the ground — the camera's own x and y
          // axes, which lie flat at birdseye — and the radius at which that fits the frustum
          const camera = controls.object as THREE.PerspectiveCamera;
          const m = camera.matrixWorld.elements;
          const alongX = Math.abs(tmpAhead.x * m[0] + tmpAhead.z * m[2]);
          const alongY = Math.abs(tmpAhead.x * m[4] + tmpAhead.z * m[6]);
          const halfTan = Math.tan((camera.fov * Math.PI) / 360);
          // the view sits `frontierConfig.panFrac` of the way along, so the far end is what must fit
          const far = Math.max(frontierConfig.panFrac, 1 - frontierConfig.panFrac) * frontierConfig.margin;
          const fit = Math.max((alongX * far) / (halfTan * camera.aspect), (alongY * far) / halfTan);
          /** The furthest the inner stop goes. A far look, aiming too, may lie past the outer stop */
          const cap = w.player.farInForce() !== null ? outer * frontierConfig.farOuterScale : outer;
          // zoomed in, a follow is as far out as a free look zoomed out: the fov is too narrow for nearer
          wantedMin = Math.min(cap, Math.max(min + (outer - min) * frontierConfig.nearFrac, fit));
          // zoomed out, further by the persisted stops' own ratio, but no further than without the dot
          wanted = Math.max(wantedMin, Math.min(wantedMin, outer) * (outer / min));
        }
        tmpStops[0] = wanted;
        tmpStops[1] = wantedMin;
        return tmpStops;
      },
      /**
       * ONE tilt, kept across the zoom: zooming neither flattens the view nor tips it back. It is
       * never clamped, so a drag owns the polar at every zoom
       */
      shapeEmbodiedPolar(spherical) {
        if (state.controls.isRotating() === true) {
          state.embodiedPolar = spherical.phi; // theirs whilst they drag
          return;
        }
        if (Math.abs(spherical.phi - state.embodiedPolar) > phiSettledEpsilon) {
          spherical.phi = state.embodiedPolar;
          state.placeCamera(spherical);
          w.r3f?.invalidate();
        }
      },
      /**
       * A turn let go whilst `compassSnap` is a detented compass dial: it advances a point per
       * `embodiedSnapArm` turned, or springs back to the point nearest where it set out
       */
      detentEmbodiedAzimuth(spherical) {
        const { controls } = state;

        if (controls.pointers.length > 0) {
          if (controls.isRotating() === false) return;
          if (state.embodiedDragging === false) {
            state.embodiedFrom = spherical.theta; // a fresh turn
            state.embodiedPeak = 0;
          }
          state.embodiedDragging = true;
          const turning = state.getEmbodiedHeading();
          if (Math.abs(turning) > Math.abs(state.embodiedPeak)) state.embodiedPeak = turning;
          return;
        }
        if (state.embodiedDragging === false) return;
        if (state.lookAtAnimId !== 0) return; // `lookAt` owns the camera whilst it runs
        state.embodiedDragging = false;
        if (state.compassSnap === false) return;

        // decided ON RELEASE ONLY, else measured against a point still being turned to
        const from = state.embodiedFrom / halfPi;
        const turned = state.getEmbodiedHeading();
        // turning back within the same drag is a PEEK, but only within the first point
        const cameBack =
          Math.abs(state.embodiedPeak) < halfPi && Math.abs(state.embodiedPeak) - Math.abs(turned) > embodiedSnapCancel;
        let point = Math.round(from);
        if (cameBack === false && Math.abs(turned) > embodiedSnapArm) {
          // at least one point past where it set out, else however many quarters were turned
          const points = Math.max(1, Math.round(Math.abs(turned) / halfPi));
          point =
            turned > 0 ? Math.floor(from + onCompassEpsilon) + points : Math.ceil(from - onCompassEpsilon) - points;
        }
        // `update` spends the delta with damping, and overwriting it swallows any momentum
        controls.sphericalDelta.theta = deltaAngle(spherical.theta, point * halfPi);
        w.r3f?.invalidate();
      },
      /**
       * How far this turn is from where it set out, measured against where it is HEADING: `update`
       * adds `sphericalDelta.theta` in total, and the damped angle lags a drag badly
       */
      getEmbodiedHeading() {
        const { spherical, sphericalDelta } = state.controls;
        return deltaAngle(state.embodiedFrom, spherical.theta + sphericalDelta.theta);
      },
      onCreated(rootState) {
        w.threeReady = true;
        // used once: later mounts restore the camera saved
        if (state.initial.onPlayer)
          uiStoreApi.setUiMeta(w.id, (draft) => void ((draft as WorldUiMeta).cameraOnPlayer = false));
        // override THREE.WebGPURenderer
        w.r3f = rootState as Omit<typeof rootState, "gl"> as typeof w.r3f;
        w.texFloor.renderer = w.texCeil.renderer = w.texObs.renderer = w.texDoorLabel.renderer = w.r3f.gl;
        prepareBootPipelines(w.r3f.gl, w.r3f.scene, {
          booted: () => (w.e?.bootedAt ?? 0) > 0,
          redraw: () => w.r3f?.invalidate(),
        });
        performance.mark(`${w.key}:warm-textures`);
        state.update(); // shows "compiling shaders" until booted
        w.r3f.gl.domElement.addEventListener(redrawForSnapshotEvent, state.renderForSnapshot);
        // a new GPU context (e.g. Chrome cmd+shift+t double init) has lost their layers, which
        // live only there — three re-uploads the rest from their mirrors, these are redrawn
        if (w.floor?.drawnMapKey != null) {
          w.floor.drawAll();
          w.door?.drawDoorTextures();
          void Promise.all([w.ceil.draw(), w.obs.draw()]).then(() => w.update());
        }
        w.update();
      },
      renderForSnapshot() {
        if (w.r3f) w.r3f.gl.render(w.r3f.scene, w.r3f.camera);
      },
      holdFrontier() {
        if (w.player?.get() === undefined) return;
        // the follow's framing — the player and their frontier — without the follow: held until
        // the camera is next touched, see `onCameraStart`. A `lookAt` takes it there rather than
        // leaving it to the follow, which runs on the world tick — a paused world runs none. It
        // tracks the goal, since they walk, and the goal moves with their frontier
        state.frontierHold = true;
        state.lookAtPlayer();
      },
      onResize: debounce(() => {
        w.menu?.onResize();
        w.speech?.onResize();
      }, 100),
      onBlur() {
        [state.fTimer] = [0, window.clearTimeout(state.fTimer)];
        state.keysDown.clear();
      },
      onKeyDown(e) {
        if (isTypingTarget(e)) return;
        if (e.key === "Escape" && w.rootEl.querySelector(openDropdowns) !== null) return; // closes that alone
        // a focused menu closes
        if (e.key === "Escape" && w.pickMenu?.closeFocused() === true) return;
        if (state.isControlKey(e)) return;
        const key = e.key.toLowerCase();
        if (e.key.startsWith("Arrow")) e.preventDefault(); // an arrow scrolls nothing
        const presetStep = cameraPresetStepByKey[e.key];
        // a move key pressed afresh whilst another is held takes the heading again, from the view as it is now
        if (wasdKeys.includes(key) && e.repeat === false && state.keysDown.has(key) === false) state.wasdHeading = null;
        state.keysDown.add(key);
        state.lastKeyMs = Date.now();
        if (e.key === "Escape") {
          uiStoreApi.setUiMeta(w.id, (draft) => (draft.disabled = true));
        } else if (e.key === "Enter") {
          uiStoreApi.setUiMeta(w.id, (draft) => (draft.disabled = false));
        } else if (e.key === "Tab" && e.target === state.canvas?.closest("[tabindex]")) {
          // forward to the hud-toasts, back to the menu
          if ((e.shiftKey ? w.menu?.focusTrigger() : w.hud?.focusKept()) === true) e.preventDefault();
        } else if (e.key === "0") {
          if (e.repeat === false) {
            w.spots?.toggle();
            w.menu?.update();
          }
        } else if (presetStep !== undefined) {
          // `-` and `+` step the camera's framing through `cameraPresets`
          if (e.repeat === false) {
            state.setCameraView(getPresetCameraView(stepCameraPreset(state.cameraView, presetStep)));
            w.menu?.update();
          }
        } else if (key === "f") {
          // a tap toggles following, a long press follow.aim: see `onKeyUp`
          if (e.repeat === false) {
            window.clearTimeout(state.fTimer);
            state.fTimer = window.setTimeout(() => {
              state.fTimer = 0;
              w.player?.followAim();
            }, fHoldMs);
          }
        } else if (timeScaleStepByCode[e.code] !== undefined && w.client === false) {
          // ] and [ step the time scale, held too. Not a client's, as the menu's slider
          w.gameTime.setScale(Math.round((w.gameTime.scale + (timeScaleStepByCode[e.code] ?? 0)) * 100) / 100);
        }
      },
      onKeyUp(e) {
        state.keysDown.delete(e.key.toLowerCase());
        if (e.key.toLowerCase() === "f" && state.fTimer !== 0) {
          [state.fTimer] = [0, window.clearTimeout(state.fTimer)];
          // in follow.aim, back to followed
          if (state.follow === true && w.player?.gaze === true) w.player.toggleGaze();
          else state.setFollow(!state.follow);
        }
        if (state.wasdHeading !== null) w.r3f?.invalidate(); // a frame, for the compass to drop a held heading
      },
      onPointerCancel(e) {
        state.lastPointer.downId = -1;
        state.onPointerLeave(e);
      },
      onPointerDown(e) {
        const last = state.lastPointer;
        clearTimeout(last.longPressTimer);
        last.downId = e.pointerId;
        w.player.shiftMs = null; // a shift-click is no tap of Shift
        last.down.copy(getRelativePointer(e));
        last.epochMs = Date.now();
        last.longPress = false;
        last.rightPress = isRMB(e.nativeEvent);

        const modifier = e.shiftKey === true || e.ctrlKey === true || e.altKey === true;
        state.canvas.style.cursor = modifier ? "grabbing" : "move";

        last.multi = state.otherPointerDown(e);
        last.pick = null;
        if (last.multi === true) {
          return; // a second finger is the camera being pinched or rotated, never a pick
        }
        last.pick = state.pickAt(e.nativeEvent);

        last.longPressTimer = window.setTimeout(() => {
          last.longPress = true;
          state.pickObject(e, state.isPointDiffDrag(last.down, last.move)); // a drag's is marked `drifted`
        }, 500);
      },
      onPointerLeave(_e) {
        clearTimeout(state.lastPointer.longPressTimer);
        state.lastPointer.longPressTimer = 0;
        state.canvas.style.cursor = "";
      },
      onPointerMove(e) {
        state.lastPointer.move.copy(getRelativePointer(e));
      },
      async onPointerUp(e) {
        const last = state.lastPointer;
        if (e.pointerId !== last.downId) {
          return; // pressed elsewhere, e.g. a tty selection ending over the World
        }
        last.downId = -1;
        clearTimeout(last.longPressTimer);
        last.longPressTimer = 0;
        state.canvas.style.cursor = "";
        e.currentTarget.focus();

        // another finger still down, or this one was never the gesture's first — the camera's, not
        // a pick. A pinch usually lifts one finger before the other, and the first of those ups
        // would otherwise pick wherever the second still rests
        // nor the last finger of several: where it lifts is no pick, e.g. after a look tap
        if (state.otherPointerDown(e) === true || e.isPrimary === false || last.multi === true) {
          return;
        }
        if (last.longPress === true) {
          return; // already picked
        }
        const drifted = state.isPointDiffDrag(last.down, getRelativePointer(e)); // a drag
        if (drifted === false && state.showsPaused() === true && state.isOverPaused(e.nativeEvent) === true) {
          w.setDisabled(false); // the pill passes its presses to the camera — see `forwardPointer`
          return;
        }
        state.pickObject(e, drifted); // a right click's look is the pick's — see `use-world-events`
      },
      isCameraNear(point) {
        const target = state.controls?.target;
        return target !== undefined && Math.hypot(point.x - target.x, point.z - target.z) < respawnPanSkipMetres;
      },
      isControlKey(e) {
        return controlKeys.has(e.key) && e.target !== state.canvas?.closest("[tabindex]");
      },
      focus() {
        // the `Canvas` wrapper, which has the `tabIndex`
        state.canvas?.closest<HTMLElement>("[tabindex]")?.focus({ preventScroll: true });
      },
      framesFrontier() {
        return state.isEmbodied() || w.player?.farInForce() != null;
      },
      isEmbodied(mode = state.cameraMode) {
        return mode === "embodied" || (mode === "loose" && w.touchDevice === false);
      },
      isAiming() {
        return w.guns?.isArmed(w.player.key) === true;
      },
      showsPaused() {
        return w.disabled === true;
      },
      isOverPaused(e) {
        const rect = state.pausedEl?.getBoundingClientRect();
        return (
          rect !== undefined &&
          e.clientX >= rect.left &&
          e.clientX <= rect.right &&
          e.clientY >= rect.top &&
          e.clientY <= rect.bottom
        );
      },
      otherPointerDown(e) {
        return (state.controls?.pointers ?? []).some((p) => p.pointerId !== e.pointerId);
      },
      renderPick(uv) {
        const { gl, scene, camera } = w.r3f;
        const renderer = gl as unknown as THREE.WebGPURenderer;

        const rt = state.pickRT;
        const rtCamera = camera;
        const size = new THREE.Vector2();
        renderer.getDrawingBufferSize(size);
        const x = Math.min(Math.floor(uv.u * size.x), size.x - 1);
        const y = Math.min(Math.floor(uv.v * size.y), size.y - 1);
        rtCamera.setViewOffset(size.x, size.y, x, y, 1, 1);

        /** `1` whilst the debug menu's "view pick" shows the pick colours */
        const shown = state.objectPick.value;
        state.objectPick.value = 1 * state.objectPickScale;
        if (state.lookMark !== null) state.lookMark.visible = false; // not itself picked: shown again next frame
        try {
          // the npc material declares an extra output whilst bordering, so this pass needs the same
          // mrt (and `pickRT` the matching attachment count) or its pipeline won't validate
          renderer.setMRT(state.npcMaskMrt);
          renderer.setRenderTarget(rt);
          renderer.render(scene, rtCamera);
        } finally {
          // whatever the render did: left in pick state, every frame after would be a pick
          state.objectPick.value = shown;
          renderer.setMRT(null);
          renderer.setRenderTarget(null);
          rtCamera.clearViewOffset();
        }

        return renderer.readRenderTargetPixelsAsync(rt, 0, 0, 1, 1);
      },
      warmPipelines(prepare) {
        if (state.warming === true) return Promise.resolve().then(prepare); // the restore must still run
        return state.runBusy(compilingShadersText, async () => {
          const { gl, scene, camera } = w.r3f;
          const renderer = gl as unknown as THREE.WebGPURenderer;
          await pipelinesSettled(renderer); // what is drawn so far shows before frames are held
          state.warming = true;
          state.syncRenderMode();
          await awaitPaint(); // a frame already asked for is drawn before the renderer is touched
          const startMark = performance.mark(`${w.key}:warm`);
          try {
            await prepare?.();
            try {
              // the scene's own pass: a material drawing nothing yet, e.g. a gun's bursts, else compiles on its first draw
              const target = state.postProcessing ? (state.scenePass?.renderTarget ?? null) : null;
              renderer.setMRT(target === null ? null : state.npcMaskMrt);
              renderer.setRenderTarget(target);
              await renderer.compileAsync(scene, camera);
              performance.mark(`${w.key}:warm-scene`);
              // the pick pass has other attachments, so each material needs a second pipeline.
              // Off the main thread, yielding between materials
              renderer.setMRT(state.npcMaskMrt);
              renderer.setRenderTarget(state.pickRT);
              await renderer.compileAsync(scene, camera);
              renderer.setMRT(null);
              renderer.setRenderTarget(null);
              performance.mark(`${w.key}:warm-pick`);
              await state.renderPick({ u: 0.5, v: 0.5 }); // a pipeline's first draw costs too, in the driver
            } catch {
              // a nicety: the first draw or tap builds whatever this did not
            }
          } finally {
            renderer.setMRT(null);
            renderer.setRenderTarget(null);
            state.warming = false;
            state.syncRenderMode();
            performance.measure(`${w.key}:warm`, startMark.name);
            w.e.setBooted();
          }
        });
      },
      async pickAt(e) {
        if (w.isMapChanging() === true || state.warming === true) return null;
        const uv = state.computePixelUv(e);
        if (uv === null) return null; // off the warped frame
        const rgba = await state.renderPick(uv);
        const picked = state.getPickedFromPixel(rgba);
        if (picked === null) return null;
        const intersection = state.getRaycastIntersection(e, picked);
        return intersection === null ? null : { picked, intersection };
      },
      async pickObject(e, drifted = false) {
        const found = await (state.lastPointer.pick ?? state.pickAt(e.nativeEvent));
        if (found === null) return;
        const { picked, intersection } = found;
        const { distance, point } = intersection;
        state.pickedAt = point;
        w.r3f?.invalidate(); // a frame to show it in, see `LookMark`
        // always take 1st -- see `pick` for execution order. Not drifted: only `pick --drift` takes those
        const clickId = drifted ? undefined : state.clickIds.shift();

        // npc might lack gmId
        const gmRoomId = "gmId" in picked ? w.findRoomContaining(point, true) : null;

        const pickEvent: JshCli.PickEvent = {
          key: "picked",
          ...(clickId && { clickId: clickId.id }),
          srcWorld: w.key,
          meta: {
            ...picked,
            ...gmRoomId,
            nav:
              (picked.type === "floor" || picked.type === "decor" || picked.type === "spot") &&
              w.npc.getClosestPoly(point, 0.1).success,
            do:
              // picked decor with meta.do string: kept, e.g. `sit`, as `move` reads it
              ((picked.type === "decor" || picked.type === "spot") &&
                (w.decor.byKey[picked.decorKey]?.meta.do ?? false)) ||
              // picked obstacle with meta.decorIds array
              (picked.type === "obstacle" && !!w.gms[picked.gmId].obstacles[picked.obstacleId].meta.decorIds),
          },
          gmRoomId,

          distance,
          point: point.toArray(), // better for CLI
          faceIndex: intersection.faceIndex,
          normal: intersection.normal,

          longDown: state.lastPointer.longPress,
          rightDown: state.lastPointer.rightPress,
          shiftKey: e.shiftKey,
          drifted,

          ...point, // can provide as point with meta
        };

        w.events.next(pickEvent);
        w.net?.forwardPick(pickEvent);
      },
      syncNpcOutlineLight() {
        state.npcOutlineLight.value = w.getTheme().npcs.outlineLight ** 2.2; // a grey as seen, linear
      },
      syncPickRT() {
        // `RenderTarget` attachments must match what the materials output — see `pickObject`
        const count = state.npcMaskMrt === null ? 1 : 2;
        if (state.pickRT.textures.length !== count) {
          state.pickRT.dispose();
          state.pickRT = createPickRT(count);
        }
      },
      setupDom() {
        if (veiled(w.key) === false) {
          w.rootEl.style.setProperty("--world-veil-duration", "0ms");
          w.rootEl.style.setProperty("--world-veil", "0");
          w.rootEl.style.setProperty("--world-veil-dot", "paused");
        }

        const ro = new ResizeObserver(([entry]) => {
          // only trigger when visible
          entry.contentRect.width && state.onResize();
        });
        ro.observe(w.rootEl);

        // the latest, over hmr
        const onKeyDown = (e: KeyboardEvent) => state.onKeyDown(e);
        const onKeyUp = (e: KeyboardEvent) => state.onKeyUp(e);
        const onZoomWheel = (e: WheelEvent) => state.onZoomWheel(e);
        const onBlur = () => state.onBlur();
        w.rootEl.addEventListener("keydown", onKeyDown);
        // heard anywhere, so a key held as focus leaves the World, e.g. for a jobs panel button, is still let go
        window.addEventListener("keyup", onKeyUp);
        window.addEventListener("blur", onBlur);
        /** Asks before the page closes just after a key over the World, e.g. ctrl or cmd with the w-key. A reload is let through */
        const onBeforeUnload = (e: BeforeUnloadEvent) => {
          if (Date.now() - state.lastKeyMs < closeConfirmMs && state.keysDown.has("r") === false) e.preventDefault();
        };
        window.addEventListener("beforeunload", onBeforeUnload);
        // CAPTURE, so the aim is taken from the zoom progress BEFORE the controls advance it
        w.rootEl.addEventListener("wheel", onZoomWheel, { capture: true, passive: false });

        return () => {
          ro.disconnect();
          w.rootEl?.removeEventListener("keydown", onKeyDown);
          window.removeEventListener("keyup", onKeyUp);
          window.removeEventListener("blur", onBlur);
          window.removeEventListener("beforeunload", onBeforeUnload);
          w.rootEl?.removeEventListener("wheel", onZoomWheel, { capture: true });
        };
      },
      /**
       * With the follow option on — in EITHER mode — the view keeps the player centred: the target
       * eases onto them and the camera is carried by the same amount, so the angle and distance the
       * user chose are kept. `update` derives the spherical from `position - target`, so moving one
       * alone would swing the camera instead of travelling with it.
       *
       * Panning is off whilst it runs (see `enablePan` below), so the target is ours alone: nothing
       * else moves it, and a zoom is always towards the player.
       */
      followPlayer(deltaSecs) {
        const { controls } = state;
        // only the World's tick runs it, so paused the pan holds with the zoom. A gap in its ticks was a pause
        const now = performance.now();
        if (now - state.followMs > followGapMs) state.frontierResumeMs = now;
        state.followMs = now;
        // a `lookAt` owns the target whilst it runs, and tracks the player itself — two of us
        // writing it would fight, and the pan would never arrive
        if (controls === null || state.lookAtAnimId !== 0) return;
        // the player, or part way to their frontier — none when not following nor holding
        if (state.getFollowGoal(tmpGoal) === false) return;
        // `loose` waits whilst a press on the view is down
        const loose = state.cameraMode === "loose" && state.frontierHold === false;
        if (loose && state.loosePressed) return;

        const { target } = controls;
        const dx = tmpGoal.x - target.x;
        const dz = tmpGoal.z - target.z;
        if (Math.hypot(dx, dz) < followUntil) return;

        // exponential approach, so it is frame-rate independent and has no end to overshoot
        const rate = loose ? looseFollowRate : followRate;
        const alpha = 1 - Math.exp(-rate * resumeOf(state.frontierResumeMs, now) * deltaSecs);
        const moveX = dx * alpha;
        const moveZ = dz * alpha;
        target.x += moveX;
        target.z += moveZ;
        controls.object.position.x += moveX;
        controls.object.position.z += moveZ;
        w.r3f?.invalidate();
      },
      setFollow(follow) {
        state.frontierHold = false; // superseded either way
        if (follow === false && w.player?.gaze === true) w.player.toggleGaze(); // follow.aim is followed too
        state.follow = follow; // before the look, whose goal is the follow's
        // to the player at once rather than waiting for them to move, though never in a rush
        if (follow === true) state.lookAtPlayer({ minMs: followTakeoverMs, softLanding: true });
        store.patch({ follow });
        state.set({ follow });
        w.update(); // the follow button shows it
        w.hud?.update();
        w.r3f?.invalidate();
      },
      toggleViewPick() {
        state.objectPick.value = state.objectPick.value === 1 ? 0 : 1;
        state.forceUpdate();
        w.menu?.update(); // its toggle shows it
        w.r3f?.invalidate();
      },
      setCameraMode(cameraMode) {
        if (cameraMode === "embodied" && w.touchDevice) return; // touch's own is `loose`
        const [was, next] = [state.isEmbodied(), state.isEmbodied(cameraMode)];
        if (next && was === false) {
          state.embodiedPolar = state.controls?.spherical.phi ?? state.initial.polar;
        } else if (was && next === false && state.controls !== null) {
          // leaving: give the zoom its own pace back — r3f leaves our direct writes alone, so
          // nothing else would
          state.controls.zoomSettleRate = defaultZoomSettleRate;
          state.controls.lockRotateAxis = true; // only `embodied` ever takes it away
          // see `easeFrontier`, which has been easing both stops
          state.controls.maxDistance = state.ctrlOpts.maxDistance;
          state.controls.minDistance = state.ctrlOpts.minDistance;
          state.frontierOffset.x = state.frontierOffset.z = 0;
          state.zoomPan = null;
          state.zoomCrossFadeMs = 0;
          state.zoomInSlow = false;
          if (state.zoomCrossEl !== null) state.zoomCrossEl.visible = false;
        }
        store.patch({ cameraMode });
        state.set({ cameraMode });
        w.update(); // the menu shows the mode, on its label and on the follow button
        w.r3f?.invalidate();
      },
      onPlayerRespawn() {
        state.playerFrontier.reset();
        if (state.getFollowGoal(tmpGoal) === false) return; // not following
        if (w.disabled === false && state.isCameraNear(tmpGoal)) return; // the follow glides there itself
        state.lookAtPlayer({ minMs: respawnPanMinMs, softLanding: true }); // a pan, eased at both ends
      },
      lookAtPlayer(opts) {
        // a `lookAt` rather than leaving it to the follow, which runs on the world tick — a paused
        // world runs none, and the move onto them would wait until it resumed. This animates on
        // its own frames, paused or not. Tracked, since they walk whilst it pans. And at the
        // follow's own GOAL — the player offset towards their frontier — rather than at them: else
        // it centres them and the follow then slides off to the goal, which reads as two motions
        const track = () => {
          if (state.getFollowGoal(tmpGoal) === true) return { x: tmpGoal.x, y: tmpGoal.z };
          const player = w.player?.get(); // not followed, e.g. touch's follow button: at them
          return player === undefined ? undefined : { x: player.position.x, y: player.position.z };
        };
        const at = track();
        if (at === undefined) return;
        void state.lookAt(at, { animate: true, height: npcDims.height, track, ...opts });
      },
      lookAtNpc(npcKey) {
        const npc = w.n?.[npcKey];
        if (npc === undefined || (state.follow && w.player.is(npcKey))) return; // the followed player is in view already
        // tracked, as they may walk whilst it pans
        const track = () => w.n[npcKey]?.point;
        void state.lookAt(npc.point, { animate: true, height: npcDims.height, track });
      },
      async lookAt(groundPoint, opts = {}) {
        const { controls } = state;
        if (controls === null) {
          return;
        }

        cancelAnimationFrame(state.lookAtAnimId);
        const from = controls.target.clone();
        const to = new THREE.Vector3(groundPoint.x, opts.height ?? 0, groundPoint.y);

        // `update` would clamp it anyway, but then `fromRadius` and the tween would disagree
        const fromRadius = controls.spherical.radius;
        /** How far round it turns, to `opts.theta` */
        const fromTheta = controls.spherical.theta;
        const turn = opts.theta === undefined ? 0 : deltaAngle(fromTheta, opts.theta);
        /** The tilt it eases to, if any, within the controls' own bounds */
        const fromPhi = controls.spherical.phi;
        const toPhi =
          opts.phi === undefined
            ? undefined
            : THREE.MathUtils.clamp(opts.phi, controls.minPolarAngle, controls.maxPolarAngle);
        const toRadius =
          opts.radius === undefined
            ? fromRadius
            : THREE.MathUtils.clamp(opts.radius, controls.minDistance, controls.maxDistance);

        /**
         * Keeps the current orientation, moving the orbit target and (optionally) the zoom.
         * The camera must be carried along explicitly: `update` derives `spherical` from
         * `position - target`, so moving the target alone would swing the camera instead.
         * We don't call `update` ourselves — `CameraControls` does so from a `useFrame` just
         * before the render, and a second call would double its per-call damping.
         */
        const applyTarget = (alpha: number, stepMs = Number.POSITIVE_INFINITY) => {
          // `track` is where the destination is NOW, so a pan onto a walking npc lands on them
          // rather than where they set off from. `from` stays put, so the lerp simply chases —
          // onto an eased destination, else a jump of it (a fresh frontier) jumps the view
          const at = opts.track?.();
          at !== undefined &&
            to.lerp(tmpTracked.set(at.x, opts.height ?? 0, at.y), 1 - Math.exp((-lookAtTrackRate * stepMs) / 1000));

          const on = opts.along?.();
          if (on !== undefined) {
            // eased over from where the view was, else its first frame jumps onto it
            const onto = Math.min(1, alpha / lookAtAlongCatch);
            tmpTracked.set(on.x, opts.height ?? 0, on.y);
            controls.target.copy(from).lerp(tmpTracked, onto * onto * (3 - 2 * onto));
          } else controls.target.copy(from).lerp(to, alpha);
          // live `phi` and `theta`, so a tilt or turn underway still applies mid-pan
          const radius = fromRadius + (toRadius - fromRadius) * alpha;
          const theta = turn === 0 ? controls.spherical.theta : fromTheta + turn * alpha;
          const phi = toPhi === undefined ? controls.spherical.phi : fromPhi + (toPhi - fromPhi) * alpha;
          // `embodied` holds its one tilt every frame, so it must move with the pan's
          if (toPhi !== undefined && state.isEmbodied()) state.embodiedPolar = phi;
          tmpLookAtOffset.setFromSphericalCoords(radius, phi, theta);
          controls.object.position.copy(controls.target).add(tmpLookAtOffset);
          w.r3f?.invalidate();
        };

        try {
          // Nothing to travel — turning follow on whilst already on them, say. Taken as an
          // instant move rather than animated: the taper below would give it a zero duration, and
          // the first frame's `0 / 0` would lerp the target to NaN and take the camera with it
          if (opts.animate !== true || (opts.ms === undefined && from.distanceTo(to) < lookAtUntil)) {
            applyTarget(1);
            controls.update(); // no frame to wait for
            return;
          }

          // a leftover gesture would otherwise keep decaying underneath the pan
          controls.u.panOffset.set(0, 0, 0);
          controls.sphericalDelta.set(0, 0, 0);
          state.lookingAt = true; // the follow button shows it, e.g. a pan nobody can see yet
          w.hud?.update();

          // Further pans take longer, so the apparent speed stays similar. The floor tapers away
          // over the last `lookAtShortUnits`, else a pan onto a player already under the crosshair
          // takes the same beat as one across the map, and reads as the view hesitating
          const distance = from.distanceTo(to);
          const durationMs =
            opts.ms ??
            Math.max(
              opts.minMs ?? 0,
              Math.min(lookAtMaxMs, lookAtMinMs + distance * lookAtMsPerUnit) *
                Math.min(1, distance / lookAtShortUnits),
            );
          let elapsedMs = 0;
          let lastEpochMs = performance.now();
          /** `embodied`'s stops ride the pan — see `easeFrontier` */
          const fromStops = state.isEmbodied() ? [controls.maxDistance, controls.minDistance] : null;

          await new Promise<void>((resolve) => {
            const step = () => {
              if (controls.pointers.length > 0) {
                return resolve(); // interacting: leave the camera where they put it
              }
              // Advanced by the frame rather than read off the clock: a hitch — a shader compiled,
              // a texture uploaded, which is exactly what the pan on load runs amongst — would
              // otherwise be a stretch of the pan nobody saw, and the camera arrives at the far
              // side of it in one step. Capped, the pan simply takes longer than it meant to
              const now = performance.now();
              const stepMs = Math.min(now - lastEpochMs, lookAtMaxStepMs);
              elapsedMs += stepMs;
              lastEpochMs = now;

              const linear = Math.min(1, elapsedMs / Math.max(1, durationMs));
              const ratio = opts.softLanding === true ? linear ** softLandingWarp : linear;
              // smootherstep: unlike smoothstep its acceleration is zero at both ends too
              const alpha = ratio * ratio * ratio * (ratio * (ratio * 6 - 15) + 10);
              if (fromStops !== null) {
                const [max, min] = state.getFrontierStops();
                controls.maxDistance = fromStops[0] + (max - fromStops[0]) * alpha;
                controls.minDistance = fromStops[1] + (min - fromStops[1]) * alpha;
              }
              applyTarget(alpha, stepMs);
              linear < 1 ? (state.lookAtAnimId = requestAnimationFrame(step)) : resolve();
            };
            step();
          });
        } finally {
          // `followPlayer` stands down whilst this is non-zero, so every way out must clear it
          state.lookAtAnimId = 0;
          state.lookingAt = false;
          w.hud?.update();
          // else the next frame's settle would pull the view off the radius just reached
          controls.setZoomFromRadius(controls.spherical.radius);
          // as a gesture's end does: a pan on load is otherwise lost to the next load
          state.persistCamera();
        }
      },
      veilCanvas(opaque, durationMs = veilMs) {
        setVeiled(w.key, opaque); // so a fresh root element can be given it back — see `setupDom`
        w.rootEl?.style.setProperty("--world-veil-duration", `${durationMs}ms`);
        w.rootEl?.style.setProperty("--world-veil", `${opaque ? 1 : 0}`);
        w.rootEl?.style.setProperty("--world-veil-dot", opaque ? "running" : "paused");
        return pause(durationMs);
      },
      setCameraView(next) {
        const view = next ?? getDefaultCameraView();
        state.cameraView = view;
        // `ctrlOpts` reach the controls as props on the render below, and a follow eases from them
        state.ctrlOpts = { ...state.ctrlOpts, ...getZoomStops(view) };
        getSiteStore().patch({ camera: next });
        state.update(); // the camera's fov is a prop too
        w.r3f?.invalidate();
      },
      resetCamera() {
        // first, else the follow would pull the reset view straight back onto the player
        if (state.follow === true) state.setFollow(false);
        state.frontierHold = false;
        const initial = defaultInitialCamera;
        state.initial = initial;
        state.embodiedPolar = initial.polar; // else a reset zoomed out keeps the old tilt
        store.patch({ cameraInitial: initial });
        // a reset view shows nothing in `sight` mode unless the player happens to be in it: the
        // ship comes back, darkened, so there is something to find them by
        if (state.fadeRoomsMode === "sight") state.setFadeRoomsMode("sense");
        if (state.controls) {
          state.controls.target.set(initial.position.x, 0, initial.position.z);
          tmpLookAtOffset.setFromSphericalCoords(initial.position.y, initial.polar, initial.azimuthal);
          state.controls.object.position.copy(state.controls.target).add(tmpLookAtOffset);
          state.controls.setZoomFromRadius(initial.position.y, true);
          state.controls.update();
          w.r3f?.invalidate();
        }
      },
      setFadeRoomsMode(next = nextFadeRoomsMode(state.fadeRoomsMode)) {
        state.fadeRoomsMode = next;
        store.patch({ fadeRoomsMode: next });
        state.setFadeRoomsActive(next);
        // the rooms fade INTO the post pass's backdrop, so asking for them asks for the pass too
        next !== "ship" && state.postProcessing === false ? state.setPostProcessingEnabled(true) : state.forceUpdate();
        w.menu?.update();
      },
      setFadeRoomsActive(mode) {
        // Not `setFadeRoomsMode`, which would persist the answer — this is also how the intro holds
        // the fade off whilst the world arrives, which is a beat rather than a setting.
        // Either way it SYNCS: going back to `ship` sends every room towards fully shown, which is a
        // fade of its own rather than a snap
        state.fadeRoomsFx.mode = mode;
        state.fadeRoomsFx.sync(w);
      },
      async holdBeforeUnfold() {
        const mode = state.fadeRoomsMode;
        if (mode === "sight") {
          // what the player cannot see goes FIRST, off the flat hull, so only their rooms rise
          state.setFadeRoomsActive(mode);
          await pause(Math.max(unfoldDelayMs, MODE_FADE_SECS * 1000));
        } else {
          await pause(unfoldDelayMs);
          state.setFadeRoomsActive(mode);
        }
      },
      setNpcOutlineEnabled(next = !state.npcOutline) {
        state.npcOutline = next;
        store.patch({ npcOutline: next });
        // it is drawn by the post pass, so asking for it asks for that pass as well
        next === true && state.postProcessing === false ? state.setPostProcessingEnabled(true) : state.forceUpdate();
      },
      setRoomOutlineEnabled(next = !state.roomOutline) {
        state.roomOutline = next;
        store.patch({ fadeRoomOutlines: next });
        next === true && state.roomOutlineFx.sync(state.fadeRoomsFx.rooms, w.gms); // the bases are only kept up whilst it shows
        // drawn by the post pass, like the npc borders
        next === true && state.postProcessing === false ? state.setPostProcessingEnabled(true) : state.forceUpdate();
      },
      setPostProcessingEnabled(next = !state.postProcessing) {
        state.postProcessing = next;
        store.patch({ postProcessing: next });
        state.forceUpdate();
      },
      setRgbShiftEnabled(next = !state.rgbShift) {
        state.rgbShift = next;
        store.patch({ rgbShift: next });
        state.forceUpdate();
        // rebuilding the pipeline is `PostProcessing`'s job — this is one of its deps, so it has
        // to be re-rendered for the change to be noticed. It only exists whilst the post pass does,
        // so with that off the choice simply waits
        state.update();
        w.menu?.update();
      },
      setExtraFx(next = !state.extraFxEnabled, key = state.extraFxKey) {
        state.extraFxEnabled = next;
        state.extraFxKey = key;
        store.patch({ extraFxEnabled: next, extraFxKey: key });
        next === true && state.postProcessing === false ? state.setPostProcessingEnabled(true) : state.forceUpdate();
        state.update();
        w.menu?.update();
      },
      setLitNpcsEnabled(next = state.litNpcsEnabled.value !== 1) {
        state.litNpcsEnabled.value = next === true ? 1 : 0;
        store.patch({ litNpcsEnabled: next });
        w.e.syncFadeRooms();
        w.menu?.update();
      },
      setStatsShown(next = !state.statsShown) {
        state.statsShown = next;
        store.patch({ statsShown: next });
        state.update();
        w.menu?.update();
      },
      setupPostProcessing() {
        const { gl, scene, camera } = w.r3f;
        const scenePass = pass(scene, camera);
        state.scenePass = scenePass;

        // the silhouette the npc borders grow from, declared only whilst they are wanted — off, no
        // npc shader writes it. Shared with the pick pass, so both compile the same variant
        state.npcMaskMrt = state.npcOutline === true ? createNpcMaskMrt() : null;
        state.npcMaskMrt !== null && scenePass.setMRT(state.npcMaskMrt);
        state.syncPickRT();
        w.npc?.syncOutlineMask();
        w.roomLabels?.syncOutlineMask();

        state.syncNpcOutlineLight();
        const pipeline = new THREE.RenderPipeline(gl);
        // the pass paints what lies beyond the world, which the MODE decides — see its `beyond`
        const composed = state.postFx.apply(scenePass.getTextureNode("output"), state.fadeRoomsFx.sightNode);
        // then the npc borders over the finished frame — see `service/npc-outline`
        const bordered =
          state.npcMaskMrt === null
            ? composed
            : applyNpcOutline(
                composed,
                scenePass.getTextureNode("npcMask"),
                scenePass.getTextureNode("depth"),
                state.npcOutlineLight,
              );
        // and the debug room outlines over that, from a pass of their own — see `service/room-outline`
        const ringed = state.roomOutline === true ? state.roomOutlineFx.apply(bordered, camera) : bordered;
        const shifted = state.rgbShiftFx.apply(ringed, state.rgbShift);
        pipeline.outputNode = state.extraFx.apply(shifted, state.extraFxEnabled, state.extraFxKey);

        const originalRender = gl.render.bind(gl);
        let inPipeline = false;
        gl.render = (s: THREE.Scene, c: THREE.Camera) => {
          if (!inPipeline && gl.getRenderTarget() === null) {
            inPipeline = true;
            pipeline.render();
            inPipeline = false;
          } else {
            originalRender(s, c);
          }
        };
        w.isReady() && state.forceUpdate();

        return () => {
          gl.render = originalRender;
          pipeline.dispose();
          state.npcMaskMrt = null;
          state.syncPickRT();
          w.npc?.syncOutlineMask();
          w.roomLabels?.syncOutlineMask();
          state.forceUpdate();
        };
      },
      syncRenderMode() {
        if (state.warming === true) {
          w.r3f?.set({ frameloop: "never" }); // see `warmPipelines`
          return "never";
        }
        if (w.disabled === true) {
          w.r3f?.set({ frameloop: "demand" });
          return "demand";
        } else {
          w.r3f?.set({ frameloop: "always" });
          return "always";
        }
      },
      withPickOutput(typeId, forceAlpha) {
        const idx = float(instanceIndex);
        const pickVec = vec4(
          float(typeId).div(255),
          idx.div(256).floor().div(255),
          idx.mod(256).div(255),
          forceAlpha ?? output.a,
        );
        return selectAs(state.objectPick.notEqual(0), pickVec, output);
      },
      withPickOutputId(typeId, idUniform, forceAlpha) {
        const idx = float(idUniform);
        const pickVec = vec4(
          float(typeId).div(255),
          idx.div(256).floor().div(255),
          idx.mod(256).div(255),
          forceAlpha ?? output.a,
        );
        return selectAs(state.objectPick.notEqual(0), pickVec, output);
      },
    }),
    {
      reset: {
        ctrlOpts: true,
        /**
         * ℹ️ can set items below true whilst editing respective systems
         */
        initial: false,
        rgbShiftFx: true,
        extraFx: true,
        roomOutlineFx: true,
        fadeRoomsFx: false,
        playerFrontier: false,
        playerLight: false, // 🔔 `true` causes decor rebuild on hmr
        postFx: false,
      },
    },
  );

  w.view = state;

  // `setupDom` is new on each hmr, so an edit to it re-adds the listeners
  useEffect(() => w.rootEl && state.setupDom(), [w.rootEl, state.setupDom]);

  // the rooms are read off whatever map is up now, and arrived at rather than faded to
  useEffect(() => {
    if (w.gms.length === 0) return;
    state.fadeRoomsFx.snapNext = true;
    state.fadeRoomsFx.sync(w);
  }, [w.gmsHash]);

  const [ref, bounds] = useMeasure({ offsetSize: true }); // integers, as for the canvas below
  state.bounds = bounds;
  state.pixelRatio = getPixelRatio(bounds);

  useEffect(() => void w.menu.update?.(), [state.pixelRatio.used]); // `{}` until WorldMenu mounts

  /** What the busy overlay says. Pipelines compile from the canvas's creation until booted (`prepareBootPipelines`) */
  const booting = w.threeReady === true && !((w.e?.bootedAt ?? 0) > 0);
  const busyText = state.busy ?? (booting ? compilingShadersText : null);

  return (
    <div className="unzoom size-full" ref={ref}>
      <Canvas
        style={{ filter: `brightness(${w.brightness})` }}
        // inherited by the canvas, whose own cursor is set only whilst dragged. Aiming, a click fires
        className={cn("[&_canvas[data-aiming]]:cursor-crosshair", w.player?.gaze === true && "cursor-crosshair")}
        ref={state.ref("canvas")}
        frameloop={state.syncRenderMode()}
        gl={state.createRenderer}
        onCreated={state.onCreated}
        onPointerCancel={state.onPointerCancel}
        onPointerDown={state.onPointerDown}
        onPointerLeave={state.onPointerLeave}
        onPointerMove={state.onPointerMove}
        onPointerUp={state.onPointerUp}
        dpr={state.pixelRatio.used}
        // `offsetSize`: measures with integers avoids rebuilding render target (`RenderTarget.setSize`),
        // which makes the doors flicker, their see-through being a fraction of the MSAA samples
        resize={{ debounce: 0, offsetSize: true }}
        events={createWorldEvents}
        flat // 🔔 hopefully fix sporadic colorspace issues on refresh
        tabIndex={0}
      >
        {state.statsShown && (
          <Stats
            showPanel={0}
            className={cn(w.disabled && "pointer-events-none grayscale-100", "absolute! z-0! left-[unset]! right-0")}
            parent={{ current: w.rootEl }}
          />
        )}

        <PerspectiveCamera
          fov={getCameraFov(bounds.width / bounds.height, state.cameraView.fov)}
          makeDefault
          zoom={1}
        />

        <CameraControls
          ref={state.ref("controls", state.restoreStops)}
          fixedPolar={false}
          // whilst following, the target IS the player, so a zoom about it keeps them centred.
          // Aiming at the pointer instead moves the target, which the follow would only undo —
          // and a pan would do the same, so it is simply off for the duration
          // `embodied` pans onto the cursor point instead, which owns `target` — see `zoomPan`
          zoomToCursor={state.isEmbodied() === false && state.follow === false}
          // a turn goes about the zoom crosshair whilst it shows: what the zoom is heading for
          // stays put. Otherwise, and whilst following, about `target`
          rotateAbout={state.getCrosshairPivot}
          enablePan={state.follow === false || state.cameraMode === "loose"}
          domElement={state.canvas}
          initialAzimuthal={state.initial.azimuthal}
          initialPolar={state.initial.polar}
          initialPosition={state.initial.position}
          minPanDistance={w.touchDevice ? 0.05 : 0}
          // a pinch zooms continuously and keeps whatever distance it is let go at. The wheel has
          // no such gesture, and keeps the two stops
          freeZoom={w.touchDevice}
          onStart={state.onCameraStart}
          onEnd={state.onCameraEnd}
          onFrame={state.onCameraFrame}
          {...state.ctrlOpts}
        />

        <LightSweep />

        <CrossHair />

        <LookMark />

        {state.postProcessing && <PostProcessing />}

        {/* keyed, so a sibling added or removed above never remounts the World's children */}
        <Fragment key="world">{props.children}</Fragment>
      </Canvas>

      {/* sci-fi camera corners */}
      <div className="pointer-events-none absolute inset-0 text-white/30 *:absolute *:size-4">
        <div className="top-1 left-1 border-t border-l border-current" />
        <div className="top-1 right-1 border-t border-r border-current" />
        <div className="bottom-1 left-1 border-b border-l border-current" />
        <div className="right-1 bottom-1 border-r border-b border-current" />
      </div>

      {/* fade between maps */}
      <div className="world-veil" />

      {/* paused indicator, which is also how you resume: the menu's play button is a long way from
          where the eye is whilst playing, and the world's own centre is not */}
      {PausedPill === null ? (
        <Tip content="resume">
          <button
            type="button"
            ref={state.ref("pausedEl")}
            onClick={() => w.setDisabled(false)}
            onWheel={state.forwardWheel}
            // a press is still the camera's, so a pinch begun there still pinches — and no card beneath
            // takes it. The tap that resumes is found by `onPointerUp`
            onPointerDown={state.forwardPointer}
            className={cn(
              indicatorClassName,
              // over npc focus's labels (`z-20`)
              "top-[40%] z-30 transition-opacity duration-500 bg-black/60 rounded-xl touch-none",
              // it stays mounted for the fade out, so it must stop taking clicks the moment it is not
              // paused — else an invisible button sits over the middle of a running world
              state.showsPaused() === false
                ? "pointer-events-none opacity-0"
                : "cursor-pointer opacity-100 hover:text-yellow-100",
            )}
          >
            <PlayIcon className="size-4 shrink-0" weight="fill" />
            paused
          </button>
        </Tip>
      ) : (
        <PausedPill
          w={w}
          paused={state.showsPaused()}
          resumeProps={{
            ref: state.ref("pausedEl"),
            onClick: () => w.setDisabled(false),
            onPointerDown: state.forwardPointer,
            onWheel: state.forwardWheel,
          }}
        />
      )}

      {/* busy indicator: something heavy is running e.g. a shader recompile — see `runBusy`.
          Informative only, so it takes no pointer events */}
      <AnimatePresence>
        {busyText !== null && (
          <motion.div
            className={cn(
              indicatorClassName,
              // its top under both lines of hud-toasts (`noticesHeight`), not centred there; dark to stand out
              "pointer-events-none top-17 translate-y-0 z-70 whitespace-nowrap border border-yellow-200/30 bg-black/60",
            )}
            // at boot frames are few, so no fade in
            initial={booting ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <div className="size-3 shrink-0 rounded-full border-2 border-current border-b-transparent animate-spin" />
            {busyText}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export type State = {
  bounds: Geom.RectJson;
  /** The device's pixel ratio up to `2`, and the one drawn at: lower past `maxCanvasPixels` */
  pixelRatio: { native: number; used: number };
  cameraMode: CameraModeType;
  /** Whether the view follows the player — an option of EITHER mode */
  follow: boolean;
  /** `embodied`'s tilt, the same at every zoom */
  embodiedPolar: number;
  /** The azimuth the current turn set out from */
  embodiedFrom: number;
  /** Whether a turn is underway — the compass dial is decided on its release, once */
  embodiedDragging: boolean;
  /** The furthest this turn has gone from `embodiedFrom`, signed — see `embodiedSnapCancel` */
  embodiedPeak: number;
  /** The pan a `embodied` zoom-in is carrying out, keyed to the zoom's progress */
  zoomPan: null | {
    from: THREE.Vector3;
    to: THREE.Vector3;
    /** The target as WE last left it — anything else that moved it is the user panning */
    lastTarget: THREE.Vector3;
    /** The azimuth as of the last frame — a change is a turn, which slid the target about a pivot */
    lastTheta: number;
    /** How far along the pan was as of the last frame — see `advanceZoomPan` */
    lastBeta: number;
    fromProgress: number;
  };
  /** Marks where a `embodied` zoom-in is heading */
  zoomCrossEl: null | THREE.Mesh;
  /** The crosshair's point whilst it shows, for a turn to go about — see `rotateAbout` */
  getCrosshairPivot(): THREE.Vector3 | null;
  /** Ground direction of the held `wasd` keys: the w-key up the screen, snapped onto a world axis near it. Zero when none or opposites are held */
  getWasdDirection(): Vect;
  /** Shows the pick colours on screen, or stops: the debug menu's "view pick", and `0` */
  toggleViewPick(): void;
  /** The player, whilst the view follows them — or `holdFrontier` holds it on them — and they exist */
  getFollowedPlayer(): Npc | undefined;
  /** Where the follow holds the target, into `out` — `false`, and untouched, whilst not following */
  getFollowGoal(out: { x: number; z: number }): boolean;
  /** Where `easeFrontier` eases `frontierOffset` towards, `false` with no frontier read */
  getFrontierOffset(out: { x: number; z: number }, max: number, min: number): boolean;
  /** When the crosshair began fading out, or `0` whilst it is not */
  zoomCrossFadeMs: number;
  /** Whether an aimed zoom-in is still running, so its slower settle is kept to the end */
  zoomInSlow: boolean;
  canvas: HTMLCanvasElement;
  clickIds: { id: string; blocking: boolean }[];
  controls: BaseCameraControls;
  /** The persisted zoom stops are always given — `easeFrontier` eases the live ones back to them */
  ctrlOpts: MapControlsProps & { minDistance: number; maxDistance: number };
  /** Avoid HMR veil */
  initial: {
    azimuthal: number;
    polar: number;
    position: { x: number; y: number; z: number };
    /** Opened on the player, by `cameraOnPlayer` */
    onPlayer?: true;
  };
  /** What `persistCamera` last stored, so a frame that moved nothing stores nothing */
  persistedCamera: null | PersistedCamera;
  lastPointer: {
    /** The pointer pressed on the World, else `-1`: a release of any other is ignored */
    downId: number;
    epochMs: number;
    longPress: boolean;
    longPressTimer: number;
    move: Geom.Vect;
    down: Geom.Vect;
    rightPress: boolean;
    /** Whether another finger has joined the press: then it is no pick */
    multi: boolean;
    /** What was under the press as it went down: a moving npc has gone on by its release */
    pick: null | Promise<null | PickFound>;
  };
  /** Where the last pick landed — see `LookMark` */
  pickedAt: null | THREE.Vector3;
  lookMark: null | THREE.Mesh;
  pickRT: THREE.RenderTarget;
  /** Non-null whilst the npc borders run, when npc materials write an extra `npcMask` output */
  npcMaskMrt: null | NpcMaskMrt;
  /** A light npc border's grey, linear — see `syncNpcOutlineLight` */
  npcOutlineLight: THREE.UniformNode<"float", number>;
  /** What the busy overlay says, or `null` whilst nothing heavy is running — see `runBusy` */
  busy: null | string;
  /** From the theme's `npcs.outlineLight` */
  syncNpcOutlineLight(): void;
  /** Keeps `pickRT`'s attachment count in step with `npcMaskMrt` */
  syncPickRT(): void;
  raycaster: THREE.Raycaster;
  objectPick: THREE.UniformNode<"float", number>;
  /** What the player can see, swept on the GPU — every material tints itself by it */
  playerLight: PlayerLight;
  /** How far the player can see ahead — see `service/player-frontier` */
  playerFrontier: PlayerFrontier;
  /** When `easeFrontier` last ran, so its ease is measured in time */
  frontierMs: number;
  /** When the World was last paused, as `easeFrontier` saw it: it eases back up to speed after */
  frontierResumeMs: number;
  /** Metres per second the frontier's ease last travelled, so it gathers speed by `frontierConfig.glideAccel` */
  frontierSpeed: number;
  /** When `followPlayer` last ran, so a gap in the World's ticks, i.e. a pause, is seen */
  followMs: number;
  /** How far the follow's goal is held towards the frontier, eased with the zoom — see `easeFrontier` */
  frontierOffset: { x: number; z: number };
  /** Whether `holdFrontier` is holding the view on the player and their frontier, not following */
  frontierHold: boolean;
  /** A press on the view is down: `loose` waits till it lifts */
  loosePressed: boolean;
  /** The keys held down over the world, lowercased — `wasd_delta` reads them */
  keysDown: Set<string>;
  /** When a key last went down over the world, epoch ms */
  lastKeyMs: number;
  /** Pending whilst `f` is down but not yet long: let go before it, following toggles */
  fTimer: number;
  /** The compass point nearest where the w-key heads: `0` north (-z), then west, south, east */
  compassPoint: number;
  /** The w-key's heading whilst a move key is down, as an azimuth, so a turn mid-walk does not swerve them */
  wasdHeading: null | number;
  /** When `alignWasdAzimuth` last turned the view, `performance.now()`: `null` unless turning. It paces the turn, and letting go stops it */
  wasdAlignMs: null | number;
  /** When `getWasdDirection` was last asked, `performance.now()` */
  wasdPolledMs: number;
  /** Whether the keys steer someone: `getWasdDirection` was asked within `wasdAlign.drivenMs` */
  isWasdDriven(): boolean;
  /** Whilst a move key is held and the keys steer someone, eases the view round until the w-key's axis is within `compassSnapRad` of straight up */
  alignWasdAzimuth(spherical: THREE.Spherical): void;
  /** Takes `wasdHeading` as the first move key goes down, and drops it once none is held. Returns it */
  syncWasdHeading(): null | number;
  /** How far the view is turned off `compassPoint`, in radians, in steps of `compassSkewStep` */
  wasdSkew: number;
  /** Whether a turn let go also snaps to a compass point — see `detentEmbodiedAzimuth`. Off: nothing sets it */
  compassSnap: boolean;
  /** Frames the player and their frontier, as the follow would, until the camera is next touched */
  holdFrontier(): void;
  /** Draws `embodied`'s zoom stops in by how little the player sees ahead — see within */
  easeFrontier(): void;
  /** The outer and inner stops `easeFrontier` heads for, in a shared tuple */
  getFrontierStops(): [max: number, min: number];
  /** What the post pass does to the finished frame — see `service/post-processing` */
  postFx: PostProcessingType;
  /** The pass the scene is drawn in, whose target and mrt its pipelines are built for: see `warmPipelines` */
  scenePass: null | ReturnType<typeof pass>;
  /** Hung off the end of it — see `service/rgb-shift` */
  rgbShiftFx: RgbShiftFx;
  /** Last of all, see `service/extra-fx` */
  extraFx: ExtraFx;
  /** Which rooms the world is shown in — see `service/fade-rooms` */
  fadeRoomsFx: FadeRooms;
  /** Which room every part of the world stands in — see `service/room-slots` */
  roomSlots: RoomSlots;
  /**
   * `1` whilst doors take part in picking, `0` whilst they discard themselves out of it — the
   * shader's side of `Debug`'s `pickDoors`, which owns the setting and persists it
   */
  pickDoors: THREE.UniformNode<"float", number>;
  /** `0` (force off), `0.5` (when on ignore walls), `1` (when on pick walls too) */
  objectPickScale: 0 | 0.5 | 1;
  postProcessing: boolean;
  /** Whether the post pass borders the npcs — see `service/npc-outline` */
  npcOutline: boolean;
  /** Whether `rgbShiftFx` runs */
  rgbShift: boolean;
  /** Whether the frame-rate panel shows. Off by default: it redraws every frame */
  statsShown: boolean;
  /** Whether `extraFx` runs */
  extraFxEnabled: boolean;
  extraFxKey: ExtraFxKey;
  /** How much of the world is shown by ROOM — see `service/fade-rooms` */
  fadeRoomsMode: FadeRoomsMode;
  /** Whether the rooms in view are outlined over the finished frame */
  /** Whether being lit shows at all — the shader's side of it, and `service/fade-rooms`' */
  litNpcsEnabled: THREE.UniformNode<"float", number>;
  createRenderer(props: DefaultGLProps): Promise<THREE.WebGPURenderer>;
  forceUpdate(delta?: number): void;
  /** Hands an overlay's wheel event to the canvas, so the camera still zooms beneath it */
  forwardWheel(e: React.WheelEvent): void;
  forwardPointer(e: React.PointerEvent): void;
  /**
   * Runs `task` behind an overlay saying `text`, e.g. a toggle whose shader recompile would
   * otherwise freeze the world unannounced (noticeable on mobile). Pointer events still go through
   */
  runBusy(text: string, task: () => void | Promise<void>): Promise<void>;
  /** Whether a pointer OTHER than `e`'s is down, i.e. the gesture belongs to the camera */
  otherPointerDown(e: React.PointerEvent<HTMLDivElement>): boolean;
  /** Emits a pick of the press, marked `drifted` if the pointer moved: only `pick --drift` takes those */
  pickObject(e: React.PointerEvent<HTMLDivElement>, drifted?: boolean): void;
  /** What is under `e`: picked by colour, then raycast for the point */
  pickAt(e: PointerEvent): Promise<null | PickFound>;
  onCreated(rootState: RootState): void;
  /** Focus lost: a key released meanwhile never reaches `onKeyUp`, so every key is let go */
  onBlur(): void;
  onKeyDown(e: KeyboardEvent): void;
  onKeyUp(e: KeyboardEvent): void;
  /** Pans onto the player, following them as they walk — what turning `follow` on does */
  lookAtPlayer(opts?: { minMs?: number; softLanding?: boolean }): void;
  /** A teleport of the player, e.g. `fadeSpawn`: the frontier is read afresh, and a follow pans there */
  onPlayerRespawn(): void;
  onResize(): void;
  onPointerCancel(e: React.PointerEvent<HTMLDivElement>): void;
  onPointerDown(e: React.PointerEvent<HTMLDivElement>): void;
  onPointerLeave(e: React.PointerEvent<HTMLDivElement>): void;
  onPointerMove(e: React.PointerEvent<HTMLDivElement>): void;
  onPointerUp(e: React.PointerEvent<HTMLDivElement>): void;
  getPickedFromPixel(rgba: THREE.TypedArray | [number, number, number, number]): Picked | null;
  /** Where on the frame a pointer landed, `null` if off it, see `warpExtraFxUv` */
  computePixelUv: (e: PointerEvent) => null | { u: number; v: number };
  /** Renders the pick pass for the pixel at `uv`, resolving to its rgba */
  renderPick(uv: { u: number; v: number }): Promise<THREE.TypedArray>;
  /** Renders a frame at once, without a tick, so a copy in the same task reads it */
  renderForSnapshot(): void;
  /** Whilst an animated `lookAt` runs — the follow button is lit by it */
  lookingAt: boolean;
  /**
   * Runs `prepare`, then compiles the pick pass, with no frame drawn, so the first tap needn't.
   * The first warm boots the World.
   */
  warmPipelines(prepare?: () => Promise<void>): Promise<void>;
  /** Whilst `warmPipelines` runs, when no frame may be drawn */
  warming: boolean;
  getRaycastIntersection: (e: PointerEvent, picked: Picked) => null | THREE.Intersection;
  isPointDiffDrag(pointA: Geom.VectJson, pointB: Geom.VectJson): boolean;
  /** Persists `lastCameraReading` — wired to `<CameraControls onEnd>`, fires on real interaction end */
  /** The camera has been touched: a drag, a pinch or the wheel */
  onCameraStart(): void;
  onCameraEnd(): void;
  /** Keys to the World again e.g. Escape pauses */
  focus(): void;
  /** Whether the camera points within `respawnPanSkipMetres` of `point`, e.g. a step off a seat */
  isCameraNear(point: { x: number; z: number }): boolean;
  /** A key for something else in the World with focus, e.g. an arrow in its menu, which the World leaves be */
  isControlKey(e: KeyboardEvent): boolean;
  /** Whether the view frames the player's frontier: `embodied`, or in any mode a far look */
  framesFrontier(): boolean;
  /** `embodied`, or `loose` on desktop, which is it but for following loosely */
  isEmbodied(mode?: CameraModeType): boolean;
  /** Whether the player's phaser is raised: a turn then keeps to one axis */
  isAiming(): boolean;
  /** Whether the paused indicator shows */
  showsPaused(): boolean;
  /** Whether a pointer is over the paused pill — the resume tap, since the pill forwards its presses */
  isOverPaused(e: PointerEvent): boolean;
  pausedEl: null | HTMLButtonElement;
  /** Saves where the camera is, as the view to restore on load */
  persistCamera(): void;
  /** Opens the controls in the zoom stops the camera was saved in: a follow's are further out than the persisted */
  restoreStops(controls: null | BaseCameraControls): void;
  /** Per rendered frame — in `embodied` mode drives the polar, the detent and any aimed zoom */
  onCameraFrame(spherical: THREE.Spherical): void;
  /** The crosshair's fade-out, once whatever raised it has arrived */
  fadeCrosshair(): void;
  /** Carries a `embodied` zoom-in's pan, tilt, turn and height along with the zoom's progress */
  advanceZoomPan(spherical: THREE.Spherical): void;
  /** `embodied`'s polar: the user's own close in, a function of the zoom further out */
  shapeEmbodiedPolar(spherical: THREE.Spherical): void;
  /** Drives the polar outright: pinning both clamps blocks the drag's polar input with it */
  /** `embodied`'s azimuth: a turn let go whilst `compassSnap` snaps to a compass point (multiple of π/2) */
  detentEmbodiedAzimuth(spherical: THREE.Spherical): void;
  /** How far the current turn is from `embodiedFrom`, as it will come to rest */
  getEmbodiedHeading(): number;
  /** Puts the crosshair on a ground point and shows it at full strength */
  setCrosshair(at: THREE.Vector3): void;
  /** Rebuilds the camera about `target` at `phi` and re-aims it */
  placeCamera(spherical: THREE.Spherical): void;
  /** Aims a `embodied` zoom-in at the cursor's ground point */
  onZoomWheel(e: WheelEvent): void;
  /** Debounced resize + key events */
  setupDom(): () => void;
  setFollow(follow: boolean): void;
  setCameraMode(cameraMode: CameraModeType): void;
  /** Keeps the player framed whilst following — called every tick from `World`, and whilst paused from `onCameraFrame` */
  followPlayer(deltaSecs: number): void;
  /** Where the follow sits relative to the player, in world XZ — a pan is what sets it */
  /** What two fingers do; one finger always pans */
  /** Restores `initial` to its default and immediately re-applies it to the live camera/controls */
  /**
   * Moves the camera's orbit target onto `groundPoint`, preserving its orientation.
   * Resolves on arrival. Zoom is preserved unless `radius` is given, which is tweened alongside.
   */
  lookAt(
    groundPoint: Geom.VectJson,
    opts?: {
      animate?: boolean;
      radius?: number;
      height?: number;
      /** Where it is NOW, re-read each frame, for a destination that moves */
      track?: () => undefined | Geom.VectJson;
      /** The least an animated pan takes, however short */
      minMs?: number;
      /** How long an animated pan takes, whatever its length. Given, a pan of no distance still zooms and turns */
      ms?: number;
      /** The azimuth to turn to as it pans: as near as the compass dial allows */
      theta?: number;
      /** The tilt to ease to as it pans, off straight down */
      phi?: number;
      /** Where the view is NOW, re-read each frame: eased onto early in the pan, then held there */
      along?: () => undefined | Geom.VectJson;
      /** Brakes over more of the pan than it sets off in — see `softLandingWarp` */
      softLanding?: boolean;
    },
  ): Promise<void>;
  /** Pans to them, even whilst paused, unless they are followed already */
  lookAtNpc(npcKey: string): void;
  /** Non-zero whilst `lookAt` is animating */
  lookAtAnimId: number;
  /** `0` the world is folded flat, `1` full height — for anything that folds in its shader */
  foldNode: THREE.UniformNode<"float", number>;
  /** How much of the room labels is shown — the first boot holds them back, see `revealRoomLabels` */
  labelReveal: THREE.UniformNode<"float", number>;
  labelRevealAnimId: number;
  /** Fade the room labels to `to` over `ms`, after waiting `delayMs` */
  revealRoomLabels(to: number, ms?: number, delayMs?: number): void;
  /** How much of a label the ZOOM leaves: `farAlpha` at the outer stop, `nearAlpha` in to `fadeFrom` — see `roomLabel` */
  labelZoomFade: THREE.UniformNode<"float", number>;
  /** A label's size: `1`, less by however far a follow has drawn the outer zoom stop in */
  labelScale: THREE.UniformNode<"float", number>;
  /** Black over the canvas contents, hiding a floor swap — see `world.css` */
  veilCanvas(opaque: boolean, durationMs?: number): Promise<void>;
  resetCamera(): void;
  /** How the camera frames the floor: its fov, and the floor seen at each zoom stop. Site-wide */
  cameraView: CameraView;
  /** Frames the floor so, the zoom stops following, and saves it site-wide. `null` for the defaults */
  setCameraView(next: null | CameraView): void;
  syncRenderMode(): RootState["frameloop"];
  /**
   * TSL node for `outputNode`: when state.objectPick==1, outputs raw unlit pick color;
   * otherwise passes through the standard lit `output`.
   *
   * We include `colorScale` here because scaling colorNode on
   * transparent material broke picking.
   */
  withPickOutput(typeId: number, forceAlpha?: number): THREE.Node;
  /** Like `withPickOutput` but uses a uniform instead of `instanceIndex` (for non-instanced meshes). */
  withPickOutputId(typeId: number, idUniform: THREE.Node<"float">, forceAlpha?: number): THREE.Node;
  setPostProcessingEnabled(next?: boolean): void;
  /** Borders the npcs, turning the post pass itself on if it is off */
  setNpcOutlineEnabled(next?: boolean): void;
  /** debug: whether the rooms in view are ringed over the finished frame — see `service/room-outline` */
  roomOutline: boolean;
  roomOutlineFx: RoomOutline;
  setRoomOutlineEnabled(next?: boolean): void;

  /** Whether the rgb shift runs after the post pass — takes hold whenever that pass is on */
  setRgbShiftEnabled(next?: boolean): void;
  /** Whether an extra fx ends the post pass, and which. Turns that pass on if it is off */
  setExtraFx(next?: boolean, key?: ExtraFxKey): void;
  /** How much of the world is shown by room, cycling round when asked for no mode in particular */
  setFadeRoomsMode(next?: FadeRoomsMode): void;
  /** The beat the first map is held flat for, and the fade brought on: before it in `sight`, else after */
  holdBeforeUnfold(): Promise<void>;
  /** Puts the world into `mode` WITHOUT persisting it — see within */
  setFadeRoomsActive(mode: FadeRoomsMode): void;
  /** Puts the circular fade on or off, which showing by room turns off whilst it is on */
  setupPostProcessing(): () => void;
  /** Whether being lit shows at all — see `setNpcLit` */
  setLitNpcsEnabled(next?: boolean): void;
  setStatsShown(next?: boolean): void;
};

/**
 * `fov` is vertical, so a short wide viewport derives an ever wider horizontal one — 91° at
 * 16:9 but 127° at 3.5:1, where the edges smear. Keep the chosen `fov` up to `cameraRefAspect`,
 * then hold the horizontal angle that implies and close the vertical instead.
 */
function getCameraFov(aspect: number, fov: number) {
  // `false` for the NaN of an unmeasured element, leaving the fov alone
  if (!(aspect > cameraRefAspect)) return fov;
  const halfTan = Math.tan(fov * 0.5 * THREE.MathUtils.DEG2RAD);
  return 2 * Math.atan((halfTan * cameraRefAspect) / aspect) * THREE.MathUtils.RAD2DEG;
}

/** The world axis nearest an azimuth */
const axisOf = (rad: number) => Math.round(rad / halfPi) * halfPi;
/** Whether `heading` is a world axis, as `axisOf` gives one */
const isOnAxis = (heading: number) => heading === axisOf(heading);

/** Where the w-key heads for a view turned `theta`: up the screen, onto the world axis nearest within `compassSnapRad` */
function snapHeading(theta: number) {
  const axis = axisOf(theta);
  return Math.abs(deltaAngle(axis, theta)) <= compassSnapRad ? axis : theta;
}

/** The saved framing, else the default */
function readCameraView() {
  return getSiteStore().read().camera ?? getDefaultCameraView();
}

/** r3f's default `dpr={[1, 2]}`, lowered in quarters to fit `bounds` within `maxCanvasPixels` */
function getPixelRatio(bounds: Geom.RectJson) {
  const native = Math.min(Math.max(1, window.devicePixelRatio), 2);
  const fits = Math.floor(4 * Math.sqrt(maxCanvasPixels / Math.max(1, bounds.width * bounds.height))) / 4;
  return { native, used: Math.max(1, Math.min(native, fits)) };
}

/** How quickly the follow camera closes on the player, and how near counts as arrived */
const followRate = 6;
/** `loose`'s rate: most of the way in about 3s */
const looseFollowRate = 1;
const followUntil = 0.01;
/** Milliseconds without a follow that count as a pause: the World ticks every frame unpaused */
const followGapMs = 250;
/** `0` to `1`: the share of full speed the zoom and pan ease at, `since` a pause ended */
const resumeOf = (since: number, now: number) => Math.min(1, (now - since) / 1000 / frontierConfig.resumeSecs);

/**
 * An animated `lookAt` lasts `lookAtMinMs + distance * lookAtMsPerUnit`, capped — and scaled down
 * within `lookAtShortUnits` of its destination, so a short hop is not held to the full floor
 */
const lookAtMinMs = 700;
const lookAtShortUnits = 2.5;
/** Below this much to travel (metres) a `lookAt` simply arrives, rather than animating */
const lookAtUntil = 0.01;
const lookAtMsPerUnit = 60;
/** The most a single frame may advance a pan, so a stall is a slow pan rather than a jump */
const lookAtMaxStepMs = 50;
/** How fast a tracked destination is eased onto, per second */
const lookAtTrackRate = 10;
/** How far through a pan `along` takes to be eased onto */
const lookAtAlongCatch = 0.3;
const lookAtMaxMs = 2500;
/** The least a respawn's pan takes, so a short hop glides */
const respawnPanMinMs = 900;
/** Metres within which a respawn, whilst unpaused, is left to the follow rather than panned to */
const respawnPanSkipMetres = 2.5;
/** How long `f` is held before it toggles follow.aim, rather than following */
const fHoldMs = 250;
/** The least a follow switched on takes to settle onto them, and the zoom with it */
const followTakeoverMs = 1500;
/** Warps time before the smootherstep, so it brakes over the last ~63% */
const softLandingWarp = 0.7;
/** How long the veil over the canvas takes to fade, either way */
const veilMs = 250;
/** Shared by the paused and busy indicators, which only differ in where they sit */
const indicatorClassName = cn(
  "absolute left-1/2 -translate-x-1/2 -translate-y-1/2 select-none",
  "flex items-center gap-3 bg-black/20 rounded px-5 py-2",
  "font-mono text-yellow-200/80 text-xs uppercase tracking-[0.4em]",
);
/** The least time the busy overlay is shown for, so a quick task does not flicker it */
const busyMinMs = 1000;

/**
 * Whether this world's canvas is veiled — per `worldKey`, since each instance veils its own canvas.
 *
 * Kept in `world-flags` rather than in the state: an hmr can recreate the state AND the root
 * element together, and a plain field would come back `true` — veiled, with nothing left to lift
 * it. The flag resets with the pane (see `clearWorldFlags` in `World`) and on a full reload,
 * which is right, since both genuinely do start behind the veil
 */
function veiled(worldKey: string): boolean {
  return getWorldFlag("unveiled", worldKey) === false;
}
function setVeiled(worldKey: string, next: boolean): void {
  setWorldFlag("unveiled", worldKey, next === false);
}

/** The intro pans from here to the player, via `w.player.panToPlayer` */
/**
 * `MRTNode` maps its entries onto attachments by texture *name* (see `getTextureIndex`), which
 * `PassNode` sets for us but a hand-made target does not — leave them unnamed and the pick colour
 * never reaches attachment 0.
 */
function createPickRT(count: 1 | 2) {
  const renderTarget = new THREE.RenderTarget(1, 1, { format: THREE.RGBAFormat, count });
  renderTarget.textures[0].name = "output";
  if (renderTarget.textures[1] !== undefined) {
    renderTarget.textures[1].name = "npcMask";
  }
  return renderTarget;
}

/** Whether `last` is exactly the reading `persistCamera` would take of `controls` now */
function cameraDidNotChange(last: null | PersistedCamera, { spherical, target }: BaseCameraControls): boolean {
  return (
    last !== null &&
    last.azimuthal === spherical.theta &&
    last.polar === spherical.phi &&
    last.position.x === target.x &&
    last.position.y === spherical.radius &&
    last.position.z === target.z
  );
}

/** Where the camera opens: as saved, else the default. With `onPlayer` (`cameraOnPlayer`), on the map's saved player */
function openingCamera(onPlayer: boolean, saved: null | PersistedCamera, npcs: null | PersistedNpcs) {
  const at = npcs?.npcs.find((npc) => npc.key === npcs.playerKey)?.at;
  const { position } = defaultInitialCamera;
  const initial: State["initial"] = onPlayer
    ? { ...defaultInitialCamera, position: { ...position, ...(at && { x: at.x, z: at.y }) }, onPlayer }
    : (saved ?? defaultInitialCamera);
  return { embodiedPolar: initial.polar, initial };
}

const defaultInitialCamera: State["initial"] = {
  azimuthal: Math.PI / 4,
  polar: Math.PI / 4,
  position: { x: 4, y: defaultCameraMinDistance, z: 4 },
};

/**
 * Sweeps the player's light polygon, once per rendered frame and before the render — a priority
 * under the controls' own `-1`. Its own component rather than part of the tick, which stops
 * whilst the world is paused: the view can still move then, and the light must keep up.
 */
function PostProcessing() {
  const w = useContext(WorldContext);
  // The pipeline captured the effect's node graph, so a rebooted effect needs a fresh pipeline —
  // `reset` gives us one on hmr, and the uids are how we notice. `fadeRoomsFx` too, whose mode node
  // the pass reads. `npcOutlineUid` is a MODULE constant rather than one of ours: an hmr of that
  // file re-runs this one, and `setupPostProcessing` — a function, so `useStateRef` swaps it in
  // whilst rendering — is already the new one by the time this effect looks
  useEffect(
    () => w.view.setupPostProcessing(),
    [
      w.view.postFx.uid,
      w.view.fadeRoomsFx.uid,
      w.view.rgbShiftFx.uid,
      w.view.rgbShift,
      w.view.extraFx.uid,
      w.view.extraFxEnabled,
      w.view.extraFxKey,
      w.view.npcOutline,
      npcOutlineUid,
      w.view.roomOutline,
      w.view.roomOutlineFx.uid,
    ],
  );
  // the border is measured in device pixels, and a window can change screens — see `syncNpcOutlineWidth`
  useFrame(({ gl, camera, size }) => {
    const target = w.view.controls?.target;
    const fov = (camera as THREE.PerspectiveCamera).fov;
    const pxPerMetre =
      target === undefined ? Infinity : (size.height * distanceOfView(1, fov)) / camera.position.distanceTo(target);
    syncNpcOutlineWidth(gl.getPixelRatio(), pxPerMetre);
  }, -2);
  return null;
}

/** Resolves once the browser has painted what is currently pending */
function awaitPaint(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
}

const tmpVect = new Vect();
const tmpLookAtOffset = new THREE.Vector3();
const tmpNdc = new THREE.Vector2();
const tmpDrift = new THREE.Vector3();
const tmpTurned = new THREE.Vector3();
/** From the player to their frontier — see `service/player-frontier` */
const tmpAhead = { x: 0, z: 0 };
/** Where the follow is holding the target — see `getFollowGoal` */
const tmpGoal = { x: 0, z: 0 };
/** See `getFrontierStops` */
const tmpStops: [max: number, min: number] = [0, 0];
/** How far off centre a world point sits with the camera `back` further off, `1` being the screen's edge. Overwrites it */
function getOffCentre(point: THREE.Vector3, camera: THREE.Camera, back: number) {
  point.applyMatrix4(camera.matrixWorldInverse);
  point.z -= back;
  point.applyMatrix4(camera.projectionMatrix);
  return Math.max(Math.abs(point.x), Math.abs(point.y));
}

/** See `getFrontierOffset` */
const tmpOffset = { x: 0, z: 0 };
/** Where a `lookAt`'s `track` is now, before it is eased onto */
const tmpTracked = new THREE.Vector3();
/** The player on screen, were the target at the goal — see `getFollowGoal` */
const tmpProjected = new THREE.Vector3();
/** The player's label, whose height above them `getFrontierOffset` keeps in frame */
const tmpLabel = new THREE.Vector3();
const tmpGroundHit = new THREE.Vector3();
const tmpAim = new THREE.Vector3();
const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);

/** Metres squared the target must be panned in a frame, mid zoom, for the crosshair to fade */
const panFadesCrossSq = 1e-6;

/** In `free`, how long the crosshair stays whole after a wheel in, before it fades */
const freeCrossHoldMs = 500;

/** How long the crosshair takes to fade once the zoom-in has arrived */
const crosshairFadeMs = 450;

/** The zoom headroom a `embodied` zoom-in pan needs, as a fraction of the whole travel */
const zoomPanMinSpan = 0.1;
/** How much of the pan counts as arrived — the zoom's tail is not worth holding the view for */
const zoomPanDoneAlpha = 0.97;
/** Near enough the outer stop to count as fully zoomed out */
const zoomOutStopEpsilon = 0.001;
/** Near enough the polar it is easing to, so no further frame is asked for */
const phiSettledEpsilon = 0.0001;
/** ] and [ step `w.gameTime`'s scale, as media players' speed */
const timeScaleStepByCode: Partial<Record<string, number>> = { BracketRight: 0.2, BracketLeft: -0.2 };
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

const halfPi = Math.PI / 2;
/** Radians off a world axis within which the w-key, heading up the screen, snaps onto it. So doors line up without a square view */
const compassSnapRad = Math.PI / 9;
const compassSkewStep = Math.PI / 36;
const wasdKeys = ["w", "a", "s", "d"];
/** `alignWasdAzimuth`'s turn of the view to within snapping of an axis */
const wasdAlign = {
  /** Within this of the last ask, the keys count as steering someone. Generous, as a slow time scale spaces the asks out */
  drivenMs: 1500,
  /** Radians inside `compassSnapRad` it turns to, so it ends clearly snapped */
  insideRad: Math.PI / 180,
  /** Its speed is what is left over this many seconds, between these radians a second */
  secs: 0.35,
  minRadPerSec: Math.PI / 9,
  maxRadPerSec: (2 * Math.PI) / 3,
} as const;
/** A page closed within this of a key over the world asks first */
const closeConfirmMs = 2000;
/** In quarter turns: a turn from this near a compass point advances past the next one */
const onCompassEpsilon = 0.01;
/** The normal of an obstacle's top, for a pick that landed on it without hitting a face */
const up = new THREE.Vector3(0, 1, 0);

type PickFound = { picked: Picked; intersection: THREE.Intersection };

export type Picked = {
  instanceId: number;
} & (
  | { type: "floor"; floor: true; gmId: number; gmKey: string }
  | { type: "ceiling"; ceiling: true; gmId: number; gmKey: string }
  | ({ type: "door"; door: true } & ReturnType<import("./Doors").State["decodeInstanceId"]>)
  | ({ type: "wall"; wall: true } & ReturnType<import("./Walls").State["decodeInstanceId"]>)
  | ({ type: "obstacle"; obstacle: true } & ReturnType<import("./Obstacles").State["decodeInstanceId"]>)
  // static and runtime decor have same decode format
  | ({ type: "decor"; decor: true } & ReturnType<import("./Decor").State["decodeInstanceId"]>)
  | ({ type: "debugPoint"; debugPoint: true } & ReturnType<import("./Debug").State["decodeDebugPointInstanceId"]>)
  | ({ type: "spot"; spot: true; spotKey: string } & Meta)
  // we require spawn inside room but map might change
  | ({ type: "npc"; npcKey: string; bodyPart: NpcBodyPart } & Partial<Geomorph.GmRoomId>)
);

/** The mode to start in: the saved one if it may be had here, else the device's default. "canonical" is an old "embodied" */
function initialCameraMode(saved: unknown, touch: boolean): CameraModeType {
  const mode = saved === "canonical" ? "embodied" : saved;
  if (mode === "free" || mode === "loose") return mode;
  return touch ? "loose" : mode === "embodied" ? "embodied" : defaultCameraMode;
}

const openDropdowns = "[role=listbox][data-open], [role=menu][data-open]";

/** What a focused control in the World takes for its own: see `isControlKey`. Letters, e.g. wasd, are still the World's */
const controlKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "Enter", " ", "Home", "End", "Escape"]);

/** R3F's pointer events, minus a connect to the div of a Canvas unmounted whilst its renderer was made */
function createWorldEvents(store: Parameters<typeof createPointerEvents>[0]) {
  const manager = createPointerEvents(store);
  return { ...manager, connect: (target: HTMLElement | null) => target && manager.connect?.(target) };
}
