import { type UseStateRef, useStateRef } from "@npc-cli/util";
import { isTypingTarget } from "@npc-cli/util/legacy/dom";
import { error, warn } from "@npc-cli/util/legacy/generic";
import { deltaAngle } from "maath/misc";
import { useEffect } from "react";
import * as THREE from "three/webgpu";
import { defaultPlayerKey, frontierConfig, gunConfig, spawnRoomLabels } from "../const.env";
import { spanBlocksStood } from "../service/spot-sight";
import { drawnStateOf, getWorldMapStore, getWorldStore } from "../service/storage";
import { isDoorAreaId, largestNavPolyCentre } from "../worker/nav-util";
import type { Npc } from "./npc";
import type { State as WorldState } from "./World";

/**
 * The player of a World: which npc they are, where they appear on
 * arriving at a map, and the "intro" i.e. panning the camera onto them.
 *
 * Their per-map position is persisted alongside every other npc — see
 * `w.e.persistNpcs`.
 */
export default function useWorldPlayer(w: UseStateRef<WorldState>) {
  const state = useStateRef(
    (): State => ({
      key: defaultPlayerKey,
      tap: null,
      runTap: { code: "", ms: 0, on: false },
      stopAutofire: null,
      lookAt: null,
      strafeLatch: null,
      look: { base: finiteOrNull(getWorldStore(w.key).read().lookBase), steer: null, far: null },
      lookMarked: true,
      lookCodes: new Set(),
      aimLock: null,
      lockCodes: new Set(),
      lookLetGo: { turn: undefined, ms: -Infinity },
      cancelLook: () => {},
      doingUntil: 0,
      gaze: false,
      gazeYieldUntil: 0,
      strafe: false,
      tapMs: {},
      eTimer: 0,
      qTimer: 0,
      crouchHold: null,
      farCasting: false,
      keepAim: { at: 0, rate: 0, untilRest: false },
      pointerAim: { at: 0, rate: 1, untilRest: false },

      aimAtPointer() {
        const npc = state.get();
        if (npc === undefined) return;
        state.syncLockCursor();
        const { face } = npc.anim;
        if (npc.anim.dead === true) return void (face.aim = null); // dead, nothing turns them
        if (npc.hardPinned === true && npc.posture === "stand") return void (face.aim = null); // stood at a doable, they face it
        // not whilst locked on: the phaser's target is whom they face
        const free = w.guns?.isLocked(state.key) !== true;
        // tethered, an arrow key's lock overrides the pointer
        const locked = state.gaze && state.aimLock !== null ? { x: 0, y: 0, turn: state.aimLock.turn } : null;
        const lookAt = free ? (state.lookAt ?? locked) : null;
        /** Crawling, or about to: gaze mode never turns them */
        const crawls = npc.anim.crawling === true || npc.anim.crawl.pending === true;
        const auto = state.gaze === true;
        // it yields to what they do of their own accord: a reach, a turn, a fade onto a seat (not off one)
        if (
          auto &&
          (w.e.handling.has(state.key) || face.turn !== null || (w.gameTime.now() < state.doingUntil && npc.isFading()))
        )
          state.gazeYieldUntil = w.gameTime.now() + gazeYieldSecs;
        /** Gaze mode, unless it yields */
        const looking = crawls === false && state.gaze && state.isGazeYielding() === false;
        const held = lookAt !== null || (looking && free);
        const { posture } = npc;
        if ((held === false || posture !== "stand") && face.aim === state.pointerAim) face.aim = null;
        // a strafe that ends mid-move goes on until the move keys change, else they turn and walk off
        const keys = [..."wasd"].filter((key) => w.view.keysDown.has(key)).join("");
        const raised = w.guns?.isArmed(state.key) === true || w.guns?.swapping.has(state.key) === true;
        if (raised || (state.strafe && free && posture === "stand")) state.strafeLatch = keys || null;
        // let go, it holds only whilst they come to a stop (`""`): any press then ends it, the same key too
        else if (keys === "" && state.strafeLatch !== null) state.strafeLatch = npc.isMoving() ? "" : null;
        else if (state.strafeLatch !== keys) state.strafeLatch = null;
        /** Strafing, they keep their facing. Never over another's aim e.g. the phaser's */
        const keep = held === false && free && posture === "stand" && (state.strafe || state.strafeLatch !== null);
        if (keep === false && face.aim === state.keepAim) face.aim = null;
        else if (keep === true && face.aim === null) face.aim = state.keepAim;
        if (held === false) {
          state.look.steer = null;
          // a far look follows their facing. Raised, the muzzle's line
          if (state.look.far !== null) state.recastFarLook(state.farBearing(state.farFacing(npc)));
          return;
        }
        if (lookAt?.turn !== undefined) {
          // a look key's bearing, wherever they walk
          const { x, z } = npc.position;
          tmpHit.set(x - Math.sin(lookAt.turn) * lookAlongMetres, 0, z - Math.cos(lookAt.turn) * lookAlongMetres);
        } else if (lookAt !== null) {
          tmpHit.set(lookAt.x, 0, lookAt.y);
        } else {
          // gaze mode keeps their facing whilst the camera is dragged
          if ((w.view.controls?.pointers.length ?? 0) > 0) return;
          // measured on resize, not here: a rect read each tick may force a layout
          const { raycaster, lastPointer, bounds } = w.view;
          const { width, height } = bounds;
          tmpNdc.set((lastPointer.move.x / width) * 2 - 1, 1 - (lastPointer.move.y / height) * 2);
          raycaster.setFromCamera(tmpNdc, w.r3f.camera);
          // armed, at the gun's height: on someone, the pointer then aims through them, not at the floor beyond
          aimPlane.constant = w.guns?.isArmed(state.key) === true ? -w.guns.gunHeight(state.key) : 0;
          if (raycaster.ray.intersectPlane(aimPlane, tmpHit) === null) return;
        }
        tmpLook.x = tmpHit.x;
        tmpLook.y = tmpHit.z;
        const bearing = npc.anim.bearingOf(tmpLook);
        // sat, the pointer behind them is ignored. A tap there turns them as far as `turnTo` lets them
        if (posture === "sit" && lookAt === null && Math.abs(deltaAngle(npc.rotation.y, bearing)) > sitLookMaxRad)
          return;
        const reach = Math.hypot(tmpLook.x - npc.position.x, tmpLook.y - npc.position.z);
        // a tap's look sets the distance. Gaze mode holds it near, unless a far look is on
        if (lookAt !== null) {
          // a max look follows it instead, the focal distance kept for after
          // raised too: the muzzle's line will pass through it, so no waiting for the arm
          if (state.look.far !== null) state.recastFarLook(bearing);
          else if (lookAt.turn === undefined) [state.look.base, state.look.steer] = [reach, null];
        } else {
          state.look.steer = tetherFocusMetres;
          state.recastFarLook(bearing); // a max look follows the pointer too
        }
        w.r3f.invalidate(); // a held key draws nothing of itself
        if (posture === "lie") {
          // lain, they roll over and lift their head to look, held there once let go: armed, they point there instead
          if (w.guns?.isArmed(state.key) === true) return w.guns.pointAt(state.key, tmpLook);
          return void npc.anim.lookLain(tmpLook);
        }
        if (posture === "sit") {
          if (w.guns?.isArmed(state.key) === true) clampBeside(npc, w.npc.near.inReach(npc.key, 0), tmpLook);
          w.guns?.pointAt(state.key, tmpLook); // armed, the arm goes with them
          // sat they do not turn round: their head, and a little of their torso
          return void npc.anim.turnTo(tmpLook);
        }
        // armed, their muzzle's line through it rather than their middle. A snap turn faces it exactly
        state.pointerAim.at =
          lookAt?.turn !== undefined ? bearing : (w.guns?.bearingFor(state.key, tmpLook) ?? bearing);
        // the aim's own ease alone, at rest too: a look for each shift of the pointer stuttered
        face.aim = state.pointerAim;
        if (npc.isMoving() === true) face.turn = null; // else a look landing mid-move idles them
      },
      assign(npcKey, { pan = true } = {}) {
        const prev = state.key;
        const changed = prev !== npcKey;
        state.key = npcKey;
        if (changed === true) {
          // the player's label is drawn bolder than anyone else's — see `Npc.drawLabel`
          w.n?.[prev]?.drawLabel();
          w.n?.[npcKey]?.drawLabel();
        }
        // psi goes with the player, if the new one is granted it
        if (changed === true && w.e.isPsiRaised(prev) === true) {
          w.e.setPsi(false, prev);
          if (w.e.hasItem(npcKey, "psi") === true) w.e.setPsi(true, npcKey);
        }
        w.events.next({ key: "set-player", playerKey: npcKey });
        if (changed === true && pan === true) w.view.onPlayerRespawn(); // one pan onto them, as a respawn is
      },
      async castFarLook(bearing, held) {
        const npc = state.get();
        if (npc === undefined || state.farCasting === true) return;
        const { x, z } = held ?? npc.position;
        const dst = { x: x - Math.sin(bearing) * farLookMetres, y: z - Math.cos(bearing) * farLookMetres };
        state.farCasting = true;
        const [cast] = await w.e
          .raycasts([{ src: { x, y: z }, dst }], { offMap: true, key: `${state.key}/far` })
          .catch(() => [null]);
        state.farCasting = false;
        const { far } = state.look;
        if (far === null) return; // ended meanwhile
        const hit = cast?.hit ?? null;
        /** The nearest obstacle that hides someone stood, e.g. a cargo crate, as the light takes them */
        const crate = cast?.obstacles.find((o) => spanBlocksStood(o.bottom, o.top));
        const wall = Math.min(hit === null ? farLookMetres : Math.hypot(hit.x - x, hit.y - z), crate?.dist ?? Infinity);
        /** Where a hull window lets it out of the ship, if first: nothing to see beyond it */
        const hull = cast?.out ?? Infinity;
        const [reach, out] = [Math.min(wall, hull), hull < wall];
        const doors = cast === null ? [] : cast.hitDoor === null ? cast.doors : [...cast.doors, cast.hitDoor];
        if (held !== undefined && reach <= far.reach) return; // along the line it holds, it only extends
        state.look.far = { ...far, reach, angle: bearing, from: { x, z }, landed: true, doors, out };
        w.r3f?.invalidate();
      },
      chooseGun(i) {
        const def = w.e.gunsOf(state.key)[i];
        if (def === undefined || w.guns?.choose(state.key, def.key) !== true) return;
        w.hud?.update();
        w.view.forceUpdate();
      },
      dragLookTowards(clientX, clientY) {
        state.lookTowards(clientX, clientY);
        state.lookMarked = false;
      },
      async ensure() {
        let restored = true; // already present: they are where we left them
        if (state.exists() === false) {
          // a map keeps its own player position, so returning to it puts them back where they
          // were. A map we have never stood on starts them at one of its spawn points
          restored = await state.restore();
          const placed = restored || (await state.restoreFromSpawnPoint()) || (await state.spawnSomewhere());
          if (placed === false) warn(`player ${state.key}: nowhere to spawn on map ${w.mapKey}`);
        }
        return restored;
      },
      exists() {
        return w.n?.[state.key] !== undefined;
      },
      extendFarLook(gdKey) {
        const { far } = state.look;
        if (far?.doors.includes(gdKey) === true) state.castFarLook(far.angle, far.from);
      },
      farAhead(out) {
        const { far } = state.look;
        if (far === null || far.landed === false) return false;
        const reach = (state.farReach() ?? 0) + frontierConfig.farPadMetres;
        [out.x, out.z] = [-Math.sin(far.angle) * reach, -Math.cos(far.angle) * reach];
        return true;
      },
      farBearing(bearing) {
        return w.guns?.aimOf(state.key)?.bearing ?? bearing;
      },
      farFacing(npc) {
        const { moving, shuffling, strafe, backwards } = npc.anim;
        if (moving === false || shuffling === true) return npc.lookY;
        const [vx, , vz] = npc.agent?.desiredVelocity ?? [0, 0, 0];
        // where a walk is turning them, so the look need not wait for the turn. Else their body's facing
        return strafe.on || backwards || Math.hypot(vx, vz) < farHeadingSpeed ? npc.rotation.y : Math.atan2(-vx, -vz);
      },
      farReach() {
        const { far } = state.look;
        const npc = state.get();
        if (far === null || npc === undefined) return far?.reach ?? null;
        /** How far they have walked along it since it was cast */
        const come =
          -(npc.position.x - far.from.x) * Math.sin(far.angle) - (npc.position.z - far.from.z) * Math.cos(far.angle);
        return Math.max(0, far.reach - come);
      },
      get() {
        return w.n?.[state.key];
      },
      is(npcKey) {
        return npcKey === state.key;
      },
      isDoubleTap(key, ms) {
        const double = ms - (state.tapMs[key] ?? -Infinity) < doubleTapMs;
        state.tapMs[key] = double ? -Infinity : ms; // a third is a fresh first
        return double;
      },
      isGazeYielding() {
        return w.gameTime.now() < state.gazeYieldUntil;
      },
      lookAlong(turn) {
        const npc = state.get();
        if (npc === undefined) return;
        const { x, z } = npc.position;
        const before = state.lookAt;
        state.lookAtPoint(x - Math.sin(turn) * lookAlongMetres, z - Math.cos(turn) * lookAlongMetres);
        // only a look it made: paused, say, the one already up is left be
        if (state.lookAt !== null && state.lookAt !== before) [state.lookAt.turn, state.lookMarked] = [turn, false];
      },
      lookAtPick({ meta, x, z }) {
        if (isLookTarget(meta, state.get()?.posture === "sit")) state.lookAtPoint(x, z);
      },
      lookAtPoint(x, z) {
        const npc = state.get();
        if (npc === undefined || w.client === true || w.disabled === true) return;
        if (Math.hypot(x - npc.position.x, z - npc.position.z) < lookMarkerDeadMetres) return;
        state.lookAt = { x, y: z };
        state.lookMarked = true;
        // held long enough to come round
        state.cancelLook();
        state.cancelLook = w.e.after(lookHoldMs / 1000, () => {
          if (state.lookCodes.size > 0) return state.lookByKeys(); // a look key still held
          state.lookAt = null;
          state.persistLook(); // the distance it set
          w.r3f?.invalidate();
        });
        w.r3f?.invalidate();
      },
      lockAim(code) {
        state.lockCodes.add(code);
        const codes = [...state.lockCodes];
        state.aimLock = { codes, turn: state.turnOfCodes(codes) };
        w.hud?.update();
        w.r3f?.invalidate();
      },
      lookByKeys() {
        if (state.lookCodes.size > 0) state.lookAlong(state.turnOfCodes([...state.lookCodes]));
      },
      turnOfCodes(codes) {
        const turns = codes.map((code) => lookTurnByCode[code] ?? 0);
        // two held look between their axes. Opposite ones cancel, so the latest wins
        const sin = turns.reduce((sum, t) => sum + Math.sin(t), 0);
        const cos = turns.reduce((sum, t) => sum + Math.cos(t), 0);
        const turn = Math.hypot(sin, cos) < 1e-6 ? turns[turns.length - 1] : Math.atan2(sin, cos);
        // where the w-key heads, onto the nearest world axis
        const heading = w.view.syncWasdHeading() ?? w.view.controls.getAzimuthalAngle();
        return Math.round(heading / halfPi) * halfPi + turn;
      },
      unlockAim() {
        if (state.aimLock === null) return;
        state.aimLock = null;
        w.hud?.update();
        w.r3f?.invalidate();
      },
      lookReach() {
        const { base, steer, far } = state.look;
        return far !== null ? state.farReach() : (steer ?? base);
      },
      lookTowards(clientX, clientY) {
        const npc = state.get();
        // paused, the look would run out before they could turn
        if (npc === undefined || w.client === true || w.disabled === true) return;
        if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return; // a NaN look would reach the view
        const rect = w.view.canvas.getBoundingClientRect();
        tmpNdc.set(((clientX - rect.left) / rect.width) * 2 - 1, 1 - ((clientY - rect.top) / rect.height) * 2);
        w.view.raycaster.setFromCamera(tmpNdc, w.r3f.camera);
        const { origin, direction } = w.view.raycaster.ray;
        // on the floor, not at their own height: sat or lain they are off it. Past the horizon there is none: far off the way the tap looks, then
        const reach = direction.y < -1e-3 ? -origin.y / direction.y : lookFarMetres;
        tmpHit.copy(origin).addScaledVector(direction, Math.min(reach, lookFarMetres));
        state.lookAtPoint(tmpHit.x, tmpHit.z);
      },
      crouchKey(repeat) {
        const anim = state.get()?.anim;
        if (anim === undefined) return;
        if (repeat === true) {
          const hold = state.crouchHold;
          if (hold === null || hold.toggled === true) return;
          hold.toggled = true;
          // a long press: crawling, a half crouch. Crouched, down to crawl, else a shake of the head where there is no room
          if (hold.crawling === true) return anim.requestCrouch(1); // `crawl_low_up` ends into it
          return anim.setCrawlPending(true);
        }
        // crawling, or about to, they rise into a full crouch at once
        const crawling = anim.crawling === true || anim.crawl.pending === true;
        if (crawling === true) anim.setCrawlPending(false);
        // standing, a half crouch at once, its release doing nothing. Crouched, a tap stands them
        const hold = { crawling, toggled: false };
        const stood = anim.crouchLevel === 0 && crawling === false;
        state.crouchHold = stood ? null : hold;
        if (stood) anim.requestCrouch(1);
      },
      onKeyDown(e) {
        if (isTypingTarget(e) || w.client === true || w.view.isControlKey(e)) return;
        // `c`'s repeat is its long press
        if (e.code === "KeyC" && !(e.metaKey || e.ctrlKey || e.altKey)) return state.crouchKey(e.repeat);
        // held, `r` keeps saying the rounds
        if (e.code === "KeyR" && !(e.metaKey || e.ctrlKey || e.altKey)) return state.reloadKey(e.repeat);
        if (e.repeat === true) return;
        // twice quickly toggles strafing, whatever else is held
        if (e.key === "Shift") return void (state.isDoubleTap("Shift", e.timeStamp) && state.toggleStrafe());
        if (e.metaKey || e.ctrlKey || e.altKey) return;
        if (e.code === "Space") {
          if (isButtonTarget(e)) return; // a focused button's own
          e.preventDefault();
          // raised, it fires. An automatic or continuous gun fires on whilst it is held
          return void (w.guns?.isArmed(state.key) === true && state.pullTrigger());
        }
        if (e.code === "KeyQ") return state.qKey(true);
        // a hand each: by `code`, so wherever a layout puts the letters
        if (moveCodes.has(e.code) === true) {
          // the same one twice, quickly, runs
          const tap = state.runTap;
          if (e.code === tap.code && e.timeStamp - tap.ms < doubleTapMs) state.setTapRun(true);
          return void Object.assign(tap, { code: e.code, ms: e.timeStamp });
        }
        // tethered, the arrow keys lock the way they face instead
        if (lookTurnByCode[e.code] !== undefined && state.gaze === true) return state.lockAim(e.code);
        if (lookTurnByCode[e.code] !== undefined) {
          if (state.get()?.anim.crawl.pending === true) return; // crawlers ignore look keys
          // last in the set is the latest pressed
          state.lookCodes.delete(e.code);
          state.lookCodes.add(e.code);
          return state.lookByKeys();
        }
        // a weapon slot: the gun in hand holsters, and theirs drawn
        if (gunSlotCodes.has(e.code)) return state.chooseGun(Number(e.code.slice(-1)) - 1);
        if (e.code === "KeyE") state.eKey(true);
      },
      onKeyUp(e) {
        state.lockCodes.delete(e.code);
        if (state.lookCodes.delete(e.code) === true) {
          const { lookAt, lookLetGo: letGo } = state;
          // two let go together keep their diagonal
          const turn = e.timeStamp - letGo.ms < lookLetGoMs ? letGo.turn : lookAt?.turn;
          if (state.lookCodes.size > 0) {
            state.lookLetGo = { turn: lookAt?.turn, ms: e.timeStamp };
            state.lookByKeys();
          } else if (turn !== undefined) state.lookAlong(turn); // held `lookHoldMs`
        }
        if (e.code === "Space") return state.releaseTrigger();
        if (e.code === "KeyQ") return state.qKey(false);
        if (e.code === "KeyE") return state.eKey(false);
        if (e.code === "KeyC") {
          // a tap, crouched, stands them. Crawling, it has already raised them
          const hold = state.crouchHold;
          if (hold?.toggled === false && hold.crawling === false) state.get()?.anim.requestCrouch(0);
          state.crouchHold = null;
        }
      },
      onTouch(e) {
        if (e.type === "touchstart") {
          const [a, b, c] = e.touches; // a second finger begins one, a third ends it
          const onCanvas = a?.target === w.view.canvas && b?.target === w.view.canvas;
          state.tap = onCanvas && c === undefined ? { startMs: e.timeStamp, downs: [a, b] } : null;
          return;
        }
        const { tap } = state;
        if (tap === null) return;
        const strayed = [...e.changedTouches].some((touch) => {
          const down = tap.downs.find((d) => d.identifier === touch.identifier);
          return (
            down === undefined || Math.hypot(touch.clientX - down.clientX, touch.clientY - down.clientY) > lookTapSlopPx
          );
        });
        if (e.type === "touchcancel" || strayed || e.timeStamp - tap.startMs > lookTapMs) {
          state.tap = null;
        } else if (e.touches.length === 0) {
          state.tap = null;
          const [a, b] = tap.downs;
          state.lookTowards((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2);
        }
      },
      async panTo({ animate = true } = {}) {
        const npc = state.get();
        if (npc === undefined) return;

        // no `radius`, so this pans and turns without zooming — `lookAt` keeps the distance it
        // finds, which on load is whatever view we restored
        await w.view.lookAt(npc.point, {
          animate,
          // they walk whilst we pan, and the point of it is to be ON them — a destination fixed at
          // the moment of the press lands behind
          track: () => state.get()?.point,
        });
      },
      persist() {
        w.e.persistNpcs();
        w.e.persistDecor();
      },
      persistLook() {
        getWorldStore(w.key).patch({ lookBase: finiteOrNull(state.look.base) });
      },
      psi(on) {
        w.e.setPsi(on, state.key);
      },
      eKey(down) {
        const press = () => {
          state.toggleArm();
          w.hud?.update();
          w.view.forceUpdate();
        };
        if (down) {
          // an aim held, e.g. by jsh `aim`, waits to see if it is long: that lets go of it and levels, still raised
          if (w.guns?.arms.get(state.key)?.aimAt?.held !== true) return press();
          window.clearTimeout(state.eTimer);
          state.eTimer = window.setTimeout(() => {
            state.eTimer = 0;
            w.guns.tilt(state.key, 0); // levelled, the aim let go
            w.hud?.say("aim let go");
          }, longPressMs);
          return;
        }
        if (state.eTimer === 0) return; // was long, or acted on at once
        [state.eTimer] = [0, window.clearTimeout(state.eTimer)];
        press();
      },
      qKey(down) {
        if (down) {
          // a long press toggles the far look
          window.clearTimeout(state.qTimer);
          state.qTimer = window.setTimeout(() => {
            state.qTimer = 0;
            if (w.disabled === false) state.setFarLook(state.look.far === null);
          }, longPressMs);
          return;
        }
        if (state.qTimer === 0) return; // was long
        // a tap toggles psi
        window.clearTimeout(state.qTimer);
        state.qTimer = 0;
        state.togglePsi();
        w.hud?.update();
        w.view.forceUpdate();
      },
      pullTrigger() {
        const raised = w.guns?.isArmed(state.key) === true;
        w.npcFocus?.target(state.key); // lowered, it is raised
        if (raised === false || w.disabled === true) return;
        if (gunConfig[w.guns.lookOf(state.key).kind].fire !== "single") return state.startAutofire();
        if (w.npcFocus?.fire(state.key) !== true) state.sayNoShot();
      },
      recastFarLook(bearing) {
        const { far } = state.look;
        if (far === null) return;
        const now = performance.now();
        // sampled each `farRecastRad`, so a tick's jitter is no turn
        const step = Math.abs(deltaAngle(far.aim, bearing));
        if (step > farRecastRad) {
          if (step / Math.max((now - far.aimMs) / 1000, 0.001) > frontierConfig.farTurnRate) far.turnedMs = now;
          [far.aim, far.aimMs] = [bearing, now];
        }
        // no cast whilst they turn, so nothing glimpsed mid-turn moves it
        const settled = now - far.turnedMs > frontierConfig.farSettleMs;
        if (settled && Math.abs(deltaAngle(bearing, far.angle)) > farRecastRad) state.castFarLook(bearing);
      },
      releaseTrigger() {
        state.stopAutofire?.();
        state.stopAutofire = null;
      },
      reloadKey(repeat) {
        if (repeat === false) w.guns?.reload(state.key);
        state.sayRounds(); // whilst held, climbing as it reloads
      },
      async restore() {
        const saved = getWorldMapStore(w.key, w.mapKey)
          .read()
          .npcs?.npcs.find((x) => x.key === state.key);
        if (saved === undefined) {
          return false;
        }

        const gunState = drawnStateOf(saved);
        if (gunState === "stowed") w.guns?.stowed.add(state.key); // before they spawn, so no gun shows
        try {
          // the usual spawn, so e.g. colliders are triggered
          await w.npc.spawn({
            npcKey: state.key,
            // the decor meta re-establishes what they were doing e.g. sitting
            at: { ...saved.at, meta: saved.decorKey ? w.decor.byKey[saved.decorKey]?.meta : undefined },
            angle: saved.angle,
            as: saved.skinKey,
          });
          w.e.restoreAccess(saved);
          if (saved.crouch === "crawl") w.n?.[state.key]?.anim.snapCrawl();
          else if (saved.crouch !== undefined)
            w.n?.[state.key]?.anim.requestCrouch(saved.crouch === "full" ? 2 : 1, true);
          if (gunState === "armed") w.guns?.arm(state.key, { snap: true });
          return true;
        } catch (e) {
          error(e); // e.g. no longer placable
          return false;
        }
      },
      async restoreFromSpawnPoint() {
        const points = Object.values(w.decor.byKey).filter(
          (decor): decor is Geomorph.DecorPoint => decor.type === "point" && decor.meta.spawn === true,
        );
        const point = points[Math.floor(Math.random() * points.length)];
        if (point === undefined) {
          return false; // a map without spawn points
        }
        // facing the point's direction, as `determineSpawnedAngle` reads `meta.orient`
        const angle = -(point.orient + 90) * (Math.PI / 180);
        await w.npc.spawn({ npcKey: state.key, at: { x: point.x, y: point.y }, angle });
        return true;
      },
      setDoing(on) {
        state.doingUntil = on ? w.gameTime.now() + doingMaxSecs : 0;
      },
      setFarLook(on) {
        // the cursor a crosshair whilst aiming, written direct: a render of the view would cost more
        w.view.canvas?.toggleAttribute("data-aiming", on && w.guns?.isArmed(state.key) === true);
        const npc = state.get();
        const was = state.look.far !== null;
        if (on === false || npc === undefined) {
          state.look.far = null;
          if (was) {
            state.look.base = farEndMetres;
            state.persistLook();
            w.hud?.update(); // the compass's arc thins
          }
          return void w.r3f?.invalidate();
        }
        if (was) return;
        // its reach as it is until the cast lands
        const reach = state.lookReach() ?? w.view.playerFrontier.reach ?? 0;
        const bearing = state.farBearing(state.farFacing(npc));
        const { x, z } = npc.position;
        state.look.far = {
          reach,
          angle: bearing,
          from: { x, z },
          landed: false,
          aim: bearing,
          aimMs: performance.now(),
          turnedMs: 0,
          doors: [],
          out: false,
        };
        state.castFarLook(bearing);
        w.hud?.update(); // the compass's arc thickens
      },
      setKey(npcKey) {
        if (npcKey === state.key || w.n[npcKey] === undefined) {
          return;
        }
        w.e.setNpcLit(w.n[npcKey], false);
        state.assign(npcKey);
        state.update();
        // retargets the dynamic light, snapping it so it shows whilst paused
        state.persist();
        // a follow has its own pan, begun by `assign`
        if (w.view.getFollowedPlayer() === undefined) void state.panTo(); // as on load
      },
      setTapRun(on) {
        const npc = state.get();
        // never over a run the bar's button began, which is its to end
        if (npc === undefined || on === state.runTap.on || (on === true && npc.anim.hurry === true)) return;
        state.runTap.on = on;
        npc.anim.setHurry(on);
        w.hud?.update();
      },
      setupDom() {
        const el = w.rootEl;
        const onKeyDown = (e: KeyboardEvent) => state.onKeyDown(e); // the latest, over hmr
        const onKeyUp = (e: KeyboardEvent) => state.onKeyUp(e);
        // a key released after focus has gone elsewhere never reaches `onKeyUp`. A far look's end is WorldView's (`keysDown`)
        const onBlur = () => {
          [state.qTimer] = [0, window.clearTimeout(state.qTimer)];
          [state.eTimer] = [0, window.clearTimeout(state.eTimer)];
          state.releaseTrigger();
          state.lookCodes.clear();
          state.lockCodes.clear();
          w.hud?.update();
        };
        const onTouch = (e: TouchEvent) => state.onTouch(e);
        const touchTypes = ["touchstart", "touchend", "touchcancel"] as const;
        el.addEventListener("keydown", onKeyDown);
        el.addEventListener("keyup", onKeyUp);
        el.addEventListener("focusout", onBlur);
        window.addEventListener("blur", onBlur);
        // passive: we only watch, so scrolling and the camera never wait on us
        for (const type of touchTypes) el.addEventListener(type, onTouch, { passive: true });
        return () => {
          el.removeEventListener("keydown", onKeyDown);
          el.removeEventListener("keyup", onKeyUp);
          el.removeEventListener("focusout", onBlur);
          window.removeEventListener("blur", onBlur);
          for (const type of touchTypes) el.removeEventListener(type, onTouch);
          state.cancelLook();
        };
      },
      async spawnSomewhere() {
        // the rooms labelled by `spawnRoomLabels`, judged by their labelling decor point
        const labelled = new Set<string>(
          Object.values(w.decor.byKey).flatMap((decor) =>
            w.helper.isRoomLabel(decor) && spawnRoomLabels.includes(decor.meta.label) ? [decor.meta.grKey] : [],
          ),
        );
        // off doorways, in a labelled room if any. A map may label none, e.g. a bare playground hull
        const at = largestNavPolyCentre(
          w.nav.navMesh,
          (centre, poly) =>
            isDoorAreaId(poly.area) === false &&
            (labelled.size === 0 || labelled.has(w.findRoomContaining(centre)?.grKey ?? "")),
        );
        if (at === null || w.npc.spawnCheck(at, state.key).error !== null) return false;
        await w.npc.spawn({ npcKey: state.key, at });
        return true;
      },
      startAutofire() {
        const fire = () => {
          const gun = w.guns?.isArmed(state.key) === true ? gunConfig[w.guns.lookOf(state.key).kind] : null;
          if (gun === null || gun.fire === "single") {
            state.stopAutofire = null;
            return;
          }
          // empty or reloading, it stops
          if (w.npcFocus?.fire(state.key) !== true && state.sayNoShot() !== "blocked")
            return void (state.stopAutofire = null);
          // on game time: a pause holds it
          state.stopAutofire = w.e.after(gun.everySecs, fire);
        };
        fire();
      },
      sayRounds() {
        const had = w.guns?.roundsOf(state.key);
        if (had == null) return;
        const infinite = w.debug?.hudDebugShown.includes("ammo") === true;
        const progress = w.guns.reloadOf(state.key);
        const loading = Math.min(had.capacity - had.rounds, infinite ? Number.POSITIVE_INFINITY : had.spare);
        const rounds = had.rounds + (progress === null ? 0 : progress * loading);
        const continuous = gunConfig[had.kind].fire === "continuous";
        const count = infinite
          ? "∞"
          : continuous
            ? `${rounds.toFixed(1)}s/${had.capacity}s`
            : `${Math.floor(rounds)}/${had.capacity}`;
        const why =
          progress !== null
            ? "reloading "
            : had.rounds >= had.capacity
              ? "loaded "
              : had.spare <= 0 && !infinite
                ? "no ammo "
                : "";
        w.hud?.say(`${why}${count}`);
      },
      sayNoShot() {
        const why = w.guns?.whyNoShot(state.key) ?? null;
        const by = why === "blocked" ? w.guns?.blockedBy(state.key) : null;
        if (why !== null)
          w.hud?.say(
            why === "blocked" ? `gun blocked${by ? ` by ${by}` : ""}` : why === "empty" ? "empty: n to reload" : why,
          );
        return why;
      },
      syncLockCursor() {
        const el = w.view.canvas;
        if (el == null) return;
        const lock = state.gaze ? state.aimLock : null;
        /** The lock's way on screen, in eighths anticlockwise from up */
        const eighth =
          lock === null ? null : Math.round(deltaAngle(w.view.controls.getAzimuthalAngle(), lock.turn) / (Math.PI / 4));
        const cursor = eighth === null ? "" : lockCursors[((eighth % 8) + 8) % 8];
        if (el.style.cursor !== cursor) el.style.cursor = cursor;
      },
      syncRun() {
        // none held, or opposites: either way they are no longer going anywhere
        if (state.runTap.on === true && w.view.getWasdDirection().length === 0) state.setTapRun(false);
      },
      toggleArm() {
        if (state.exists() === false || w.guns === null) return;
        // holstering needs no phaser
        if (w.guns.isArmed(state.key) === false && w.e.gunOf(state.key) === undefined) return;
        if (w.guns.isLocked(state.key))
          w.guns.arm(state.key); // lets go of them first, still drawn
        else w.guns.toggle(state.key);
      },
      toggleFarLook() {
        state.setFarLook(state.look.far === null);
      },
      togglePsi() {
        if (state.exists() === false) return;
        const on = w.e.isPsiRaised(state.key);
        if (on === false && w.e.hasItem(state.key, "psi") === false) return;
        w.e.setPsi(!on, state.key);
      },
      toggleGaze() {
        state.gaze = !state.gaze;
        if (state.gaze === false) state.unlockAim();
        w.hud?.update(); // on, the bar keeps a notice of it
        w.view.update(); // and the cursor is a crosshair
        w.r3f?.invalidate();
      },
      tether() {
        // already tethered, it stays so, unlocked
        if (state.gaze === true) return state.unlockAim();
        if (w.view.follow === false) w.view.setFollow(true);
        state.toggleGaze();
      },
      toggleRun() {
        const npc = state.get();
        npc?.anim.setHurry(!npc.anim.hurry);
        state.runTap.on = false; // theirs now, to end as they began it
        w.hud?.update();
        w.hud?.say(npc?.anim.hurry === true ? "run" : "walk");
      },
      toggleStrafe() {
        // aiming strafes them regardless. Sat or lain they never do, so it may be turned off but not on
        if (w.guns?.isArmed(state.key) === true) return;
        if (state.strafe === false && state.get()?.posture !== "stand") return;
        state.strafe = !state.strafe;
        w.hud?.update(); // its hud-toast shows it
        w.r3f?.invalidate();
      },
    }),
  );

  w.player = state;

  // `setupDom` is new on each hmr, so an edit to it re-adds the listeners
  useEffect(() => w.rootEl && state.setupDom(), [w.rootEl, state.setupDom]);
}

/** Where the pointer is taken to point: the floor, or the gun's height whilst armed */
const aimPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
const tmpNdc = new THREE.Vector2();
const tmpHit = new THREE.Vector3();
/** Where they look on the floor, this tick */
const tmpLook = { x: 0, y: 0 };
/** A look tap's longest, second finger down to last up, and how far any finger may stray — as `isPointDiffDrag` */
const lookTapMs = 300;
/** A second press of the same move key within this is a double tap, which runs */
const doubleTapMs = 300;
const moveCodes = new Set(["KeyW", "KeyA", "KeyS", "KeyD"]);
const lookTapSlopPx = 20;
/** How long a tap's look is held */
const lookHoldMs = 1200;
const halfPi = Math.PI / 2;
/** The arrow keys look as the w, s, a and d keys head: radians anticlockwise from above */
const lookTurnByCode: Partial<Record<string, number>> = {
  ArrowUp: 0,
  ArrowDown: Math.PI,
  ArrowLeft: halfPi,
  ArrowRight: -halfPi,
};
/** Metres off the point a look key looks at: any beyond `lookDeadMetres` */
const lookAlongMetres = 2;
/** Two look keys let go within this keep their diagonal */
const lookLetGoMs = 150;
/** Game seconds from `npc-pre-do` after which they are taken to have given up, should `npc-do` never come */
const doingMaxSecs = 3;
/** Game seconds gaze mode waits after they are done with what it yielded to */
const gazeYieldSecs = 0.8;
/** Metres from them within which a tap gives no direction to look */
const lookMarkerDeadMetres = 0.05;
/** Metres off that a tap past the horizon is taken to be */
const lookFarMetres = 500;
/** How far off their facing one sat may look, over a shoulder */
const sitLookMaxRad = (2 * Math.PI) / 3;
/** Sat and armed, how far they may turn towards a corpse sat beside them, within `besideMetres` */
const [sitBesideRad, besideMetres] = [Math.PI / 3, 0.9];
/** Cursors by eighth of a turn, anticlockwise from screen up: a lock's way */
const lockCursors = [
  "n-resize",
  "nw-resize",
  "w-resize",
  "sw-resize",
  "s-resize",
  "se-resize",
  "e-resize",
  "ne-resize",
];
/** Metres ahead tethered focuses at, unless a far look is on */
const tetherFocusMetres = 1;
/** Metres ahead a far look ending focuses at */
const farEndMetres = 1.5;
/** The furthest a far look casts */
const farLookMetres = 40;
/** How far a max look swings before it casts again. Moving, it never does */
const farRecastRad = Math.PI / 90;
/** Metres per second of desired velocity below which a walk's heading is not trusted */
const farHeadingSpeed = 0.1;
/** How long `q` or `e` is held to be a long press */
const longPressMs = 250;

/** A max look: its last cast, the way they turn, and the doors that stopped it or let it through. `out` it left the ship by a hull window */
type FarLook = {
  /** Metres the last cast reached, the look's own until it lands */
  reach: number;
  /** The way it was cast */
  angle: number;
  /** Where it was cast from: walking along it shortens it, so its far end stays put */
  from: { x: number; z: number };
  /** Whether a cast has landed: until then the frontier is the light's */
  landed: boolean;
  /** The way they face, sampled each `farRecastRad` it turns */
  aim: number;
  /** When `aim` was sampled */
  aimMs: number;
  /** When a sample found them turning faster than `frontierConfig.farTurnRate` */
  turnedMs: number;
  doors: Geomorph.GmDoorKey[];
  out: boolean;
};

export type State = {
  /** Key of the npc we consider the player — spawned on arrival if absent */
  key: string;

  /** Place the player if absent, then track them. `false` if they are not where the save left them */
  ensure(): Promise<boolean>;
  /** Whilst `gaze` is on, they face where the pointer meets the floor: or `lookAt`, whilst it is set. Each tick */
  aimAtPointer(): void;
  /** Gaze mode: they face the pointer. Tethered, a long press of `f` toggles it */
  gaze: boolean;
  /** Game time until which they are about to sit or lie: gaze mode yields to their fade onto it */
  doingUntil: number;
  /** From `npc-pre-do` until `npc-do`, or `doingMaxSecs` should that never come */
  setDoing(on: boolean): void;
  /** Game time until which gaze mode yields to what they do themselves, e.g. putting a box down */
  gazeYieldUntil: number;
  /** Gaze mode is yielding: see `gazeYieldUntil` */
  isGazeYielding(): boolean;
  /** Whilst on they keep their facing, so a move strafes, at a walk. A double tap of Shift toggles it */
  strafe: boolean;
  /**
   * The move keys held whilst strafing, by `strafe` or the phaser. Once it ends they strafe on until those change.
   * `""` once let go, until they stop
   */
  strafeLatch: null | string;
  /** When each key last went down, for its double tap */
  tapMs: Record<string, number>;
  /** Pending whilst `e` is down over a held aim, not yet long: let go before it, as a tap */
  eTimer: number;
  /** `e` toggles the gun. Over a held aim, a long press lets go of it instead, levelling the gun */
  eKey(down: boolean): void;
  /** Pending whilst `q` is down but not yet long: let go before it, psi toggles */
  qTimer: number;
  /** A long press of `q` toggles the far look. A tap toggles psi */
  qKey(down: boolean): void;
  /**
   * `c` held down from crouched or crawling. Crouched, let go untoggled they stand, and a long press crawls.
   * Crawling, they rise into a full crouch at once, and a long press half
   */
  crouchHold: null | { crawling: boolean; toggled: boolean };
  /** Whether a press at `ms` follows one of the same key within `doubleTapMs` */
  isDoubleTap(key: string, ms: number): boolean;
  /** The aim strafing gives the player: at `rate` `0` it turns them not at all. Ours alone to clear, so kept over hmr */
  keepAim: { at: number; rate: number; untilRest: boolean };
  /** The aim `aimAtPointer` gives the player. Ours alone to clear, so kept over hmr */
  pointerAim: { at: number; rate: number; untilRest: boolean };
  /** Two fingers down on the canvas that may yet be a look tap: since when, and where */
  tap: null | { startMs: number; downs: [Touch, Touch] };
  /** The move key last pressed and when, and whether a double tap of one has them running */
  runTap: { code: string; ms: number; on: boolean };
  /** Starts or ends the run a double tap of `w`, `a`, `s` or `d` gives */
  setTapRun(on: boolean): void;
  /** Ends that run once its keys are let go, or cancel out. Each tick */
  syncRun(): void;
  /** Tethered, the way an arrow key locked them to face, overriding the pointer: `codes` the arrows */
  aimLock: null | { codes: string[]; turn: number };
  /** Tethered, the arrow keys held, so two lock a diagonal */
  lockCodes: Set<string>;
  /** Tethered, an arrow key down locks their facing that way. A long press of `f` unlocks */
  lockAim(code: string): void;
  /** Locked, the cursor points the lock's way on screen, else the class's */
  syncLockCursor(): void;
  /** The world bearing look keys `codes` head: two between their axes */
  turnOfCodes(codes: string[]): number;
  unlockAim(): void;
  /**
   * The floor point a look is at, for `lookHoldMs` — see `LookMark`.
   * `turn` is a look key's bearing, faced whilst walking, keeping their look's reach
   */
  lookAt:
    | null
    | (Geom.VectJson & {
        /** A look key's bearing */
        turn?: number;
      });
  /**
   * How far they look, which caps their frontier: `base` a tap's, kept; `steer` only whilst gaze mode is on;
   * `far` only whilst a far look is on, which extends it instead. The first of `far`, `steer` and `base` is in force
   */
  look: { base: null | number; steer: null | number; far: null | FarLook };
  /** The distance in force: see `look` */
  lookReach(): null | number;
  /** Casts the far look again along the line it holds, if door `gdKey` stopped it, e.g. once it opens. Only a longer reach is taken */
  extendFarLook(gdKey: Geomorph.GmDoorKey): void;
  /** Casts the far look again along `bearing` once it swings far enough, and their turn has settled. Each tick whilst a far look is on */
  recastFarLook(bearing: number): void;
  /** Whether `LookMark` shows `lookAt`: not whilst a finger drags it */
  lookMarked: boolean;
  /** The look keys held (`lookTurnByCode`), latest last, so two at once look diagonally */
  lookCodes: Set<string>;
  /** The look when a look key was let go with another still held */
  lookLetGo: { turn: undefined | number; ms: number };
  /** Looks as the held look keys head, renewed whilst any is held */
  lookByKeys(): void;
  /** Looks along bearing `turn` for `lookHoldMs`, as a tap's look but with no cross. Kept whilst they walk */
  lookAlong(turn: number): void;
  /** Ends the look hold early, a game-time timer */
  cancelLook(): void;
  /** A two-finger tap on the canvas is a look where it lands */
  onTouch(e: TouchEvent): void;
  /** The player's npc, once they are spawned */
  get(): undefined | JshCli.Npc;
  exists(): boolean;
  /** Whether `npcKey` is the player */
  is(npcKey: string): boolean;
  /** Has them look where a point of the viewport meets the floor, as gaze mode does the pointer */
  lookTowards(clientX: number, clientY: number): void;
  /** The same, unmarked: a finger dragged whilst following is already on the spot */
  dragLookTowards(clientX: number, clientY: number): void;
  /** The same, to a right click's pick, unless it is a press of its own: see `isLookTarget` */
  lookAtPick(e: Extract<JshCli.Event, { key: "picked" }>): void;
  /** The same, to a world point */
  lookAtPoint(x: number, z: number): void;

  /** The player's controls: `q` psi, `e` held their phaser, a move key twice to run — the view's own keys are WorldView's */
  onKeyDown(e: KeyboardEvent): void;
  /** `c` down, or its repeat: standing it crouches half. See `crouchHold` */
  crouchKey(repeat: boolean): void;
  /** Their `i`th gun drawn in place of the one in hand, raised if it was */
  chooseGun(i: number): void;
  /** `r` down reloads, and whilst held its repeat keeps saying the rounds */
  reloadKey(repeat: boolean): void;
  /** Says on the bar their gun's rounds and clip size, as `r` held does: climbing whilst it reloads */
  sayRounds(): void;
  /** Says on the bar why no shot left, and returns it: blocked, empty or reloading */
  sayNoShot(): null | "blocked" | "empty" | "reloading";
  /** Space let go ends an autofire. `q` let go before long toggles psi. `c` let go untoggled stands them */
  onKeyUp(e: KeyboardEvent): void;
  /** Raised, fires at whom its line crosses, else along it. Lowered, raises it instead, e.g. from the bar's fire button */
  pullTrigger(): void;
  /** An automatic or continuous gun's: fires now, then every `gunConfig[kind].everySecs` until `releaseTrigger` */
  startAutofire(): void;
  /** Ends an autofire, whilst it runs */
  stopAutofire: null | (() => void);
  /** Ends an autofire, if any */
  releaseTrigger(): void;
  /** Arms them, unlocks them if locked on, else disarms them — arming needs a phaser */
  toggleArm(): void;
  /** A long press of `q`: a look as far as sight goes along their facing, which extends their frontier. In gaze mode along the pointer. Raised, along the muzzle's line, the cursor a crosshair */
  setFarLook(on: boolean): void;
  /** The bearing a far look casts along: raised, the muzzle's line, else `bearing` */
  farBearing(bearing: number): number;
  /** The far look's reach, less how far they have walked along it since its cast. `null` without one */
  farReach(): null | number;
  /** Their head's facing. In a gait, where it heads them, as every gait sways the head. Strafing or backwards, their body's */
  farFacing(npc: JshCli.Npc): number;
  /** Casts the far look along `bearing` from where they stand, one cast at a time. Else from `held`, the line it holds, which it only extends */
  castFarLook(bearing: number, held?: { x: number; z: number }): Promise<void>;
  /** The vector a far look reaches along, padded past its end, into `out`. `false` until its first cast lands */
  farAhead(out: { x: number; z: number }): boolean;
  /** A far look's cast is under way */
  farCasting: boolean;
  /** A far look on, else off: touch's compass, which has no `q` */
  toggleFarLook(): void;
  /** Gaze mode on or off: the bar's notice shows it */
  toggleGaze(): void;
  /** Tethered on, following too. Already tethered, it unlocks the arrow keys' lock: a long press of `f` */
  tether(): void;
  /** Run or walk — their `anim.hurry` — saying so */
  toggleRun(): void;
  /** Psi off, else on — on needs psi */
  togglePsi(): void;
  /** Strafing or not, saying so. Not whilst aiming, which strafes them */
  toggleStrafe(): void;
  /** Pans the camera onto the player, or snaps when `animate` is false */
  panTo(opts?: { animate?: boolean }): Promise<void>;
  /** Saves every npc for `w.mapKey` — see `w.e.persistNpcs` */
  persist(): void;
  /** Saves the look's base distance for the next load */
  persistLook(): void;
  /** Psi on or off, granted or not. See `Psi` */
  psi(on: boolean): void;
  /** Respawns the player where they were on this map — `false` if we couldn't */
  restore(): Promise<boolean>;
  /** Spawns the player at one of the map's `meta.spawn` decor points, at random — `false` if it has none */
  restoreFromSpawnPoint(): Promise<boolean>;
  /** Make `npcKey` the player, retargeting the dynamic light and panning. No-op if absent */
  /** Make them the player, telling everyone — the bare act, without `setKey`'s lit, persist and pan */
  assign(npcKey: string, opts?: { pan?: boolean }): void;
  setKey(npcKey: string): void;
  /** Listens on the World's root for the player's keys and taps, returning the cleanup */
  setupDom(): () => void;
  /** Spawns the player at the largest navmesh poly's centre, in a `spawnRoomLabels` room if any. `false` if not placable */
  spawnSomewhere(): Promise<boolean>;
};

/** Whether a key went to something Space presses, e.g. the paused pill's chevron */
const isButtonTarget = (e: KeyboardEvent) =>
  e.target instanceof Element && e.target.closest("button, [role=button], a[href], summary") !== null;

/** What a right click looks at: never an npc. Stood, not a spot or a doable, each a press of its own */
function isLookTarget(meta: Meta, sat: boolean) {
  return meta.type !== "npc" && (sat || (meta.type !== "spot" && typeof meta.do !== "string"));
}

/** `n` if a real number, else `null`, e.g. a saved look's reach */
function finiteOrNull(n: null | number) {
  return Number.isFinite(n) ? n : null;
}

/** The keys picking a weapon slot, by `code`: `1` to `9` */
const gunSlotCodes = new Set(Array.from({ length: 9 }, (_, i) => `Digit${i + 1}`));

/** Sat and armed beside a corpse sat up, `at` brought round to within `sitBesideRad` of their facing that way */
function clampBeside(npc: Npc, others: Npc[], at: Geom.VectJson) {
  const { position: p, rotation } = npc;
  const ry = rotation.y;
  const [rx, rz] = [Math.cos(ry), -Math.sin(ry)];
  /** Radians they may turn to their right (negative) and left */
  let [lo, hi] = [-Math.PI, Math.PI];
  for (const other of others) {
    if (other.anim.dead !== true || other.anim.posture !== "sit") continue;
    const [dx, dz] = [other.position.x - p.x, other.position.z - p.z];
    const [across, along] = [dx * rx + dz * rz, -dx * Math.sin(ry) - dz * Math.cos(ry)];
    if (Math.hypot(dx, dz) > besideMetres || Math.abs(along) > Math.abs(across)) continue; // not beside them
    if (across > 0) lo = -sitBesideRad;
    else hi = sitBesideRad;
  }
  const off = deltaAngle(ry, npc.anim.bearingOf(at));
  const turn = THREE.MathUtils.clamp(off, lo, hi);
  if (turn === off) return;
  const reach = Math.hypot(at.x - p.x, at.y - p.z);
  [at.x, at.y] = [p.x - Math.sin(ry + turn) * reach, p.z - Math.cos(ry + turn) * reach];
}
