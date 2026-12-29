import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { CaretDownIcon, FireIcon, HeartIcon, PushPinIcon, SkullIcon, TrashIcon } from "@phosphor-icons/react";
import { type ButtonHTMLAttributes, memo, type ReactNode, useContext, useEffect, useRef, useState } from "react";
import * as THREE from "three/webgpu";
import { doorHeight, gunConfig } from "../const.env";
import { npcFxKinds } from "../const.npc";
import { gunKinds } from "../service/gun-model";
import { actionClass, cancelClass, markClass, OverlayBounds, offsetUnder, toScreen } from "../service/overlay";
import { slotOf } from "../service/room-slots";
import BreathControls from "./BreathControls";
import Fold from "./Fold";
import { canReload, roundsOf } from "./gun-ammo";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import SkinParts from "./SkinParts";
import type { State as WorldState } from "./World";
import { WorldContext } from "./world-context";

/**
 * A menu on an npc, a decor or a door, pinned beside it until closed: opened by a right click or long
 * press whilst the debug "context menu" is on. Several may be open. Each may collapse to its top row
 */
export default function PickMenu() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      boxes: new OverlayBounds(() => w.r3f?.invalidate()),
      el: null,
      menus: new Map(),
      observer: new ResizeObserver((items) => state.onResize(items)),
      touches: new Set(),
      waiting: new Map(),

      anchorOf({ target, picked }, out) {
        if ("npcKey" in target) {
          // the bottom of their label as they stand, so it keeps still as they crouch or are held.
          // Sat or lying, where it is: stood on a top bunk, it would be far above it
          const npc = w.n?.[target.npcKey];
          const camera = w.r3f?.camera;
          if (npc === undefined || camera === undefined) return null;
          const stood = npc.anim.labelShiftFor("breathe", npc.anim.headYOf("breathe"));
          return npc.getLabelBase(out, camera, npc.isNotStanding() ? undefined : stood);
        }
        if ("decorKey" in target) {
          const d = w.decor.byKey[target.decorKey];
          if (d === undefined) return null;
          if (picked !== null) return out.copy(picked.local);
          const { x, y } = d.type === "point" ? d : d.center;
          return out.set(x, typeof d.meta.y === "number" ? d.meta.y : 0, y);
        }
        const door = w.door.byKey[target.gdKey];
        if (door === undefined) return null;
        if (picked !== null) return out.copy(picked.local);
        return out.set((door.src.x + door.dst.x) / 2, doorHeight / 2, (door.src.y + door.dst.y) / 2);
      },
      close(...menuKeys) {
        let focused = false;
        for (const menuKey of menuKeys) {
          const entry = state.menus.get(menuKey);
          if (entry === undefined) continue;
          focused ||= entry.el?.contains(document.activeElement) === true;
          state.menus.delete(menuKey);
        }
        if (focused === true) w.view.focus(); // else keys miss the World
        state.update();
      },
      closeAll() {
        state.close(...state.menus.keys());
      },
      closeFocused() {
        const entry = [...state.menus.values()].find(({ el }) => el?.contains(document.activeElement) === true);
        if (entry === undefined) return false;
        state.close(entry.menuKey);
        return true;
      },
      concernedBy(e) {
        const menuKeys = [] as string[];
        if (menuEvents.has(e.key) === false) return menuKeys;
        for (const { menuKey, target } of state.menus.values()) {
          const concerned =
            "npcKey" in target
              ? (npcEvents.has(e.key) &&
                  (("npcKey" in e && e.npcKey === target.npcKey) || ("by" in e && e.by === target.npcKey))) ||
                roomEvents.has(e.key)
              : (e.key === "decor-created" && "decorKey" in target && e.decorKeys.includes(target.decorKey)) ||
                ("gdKey" in e && doorEvents.has(e.key) && e.gdKey === target.gdKey);
          if (concerned === true) menuKeys.push(menuKey);
        }
        return menuKeys;
      },
      dragFrom(entry, e) {
        if (entry.rect === null) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        entry.drag = { x: e.clientX, y: e.clientY, rect: { ...entry.rect } };
      },
      dragTo(entry, e) {
        if (entry.drag === null || entry.at === null) return;
        const { drag } = entry;
        const rect = { ...drag.rect, x: drag.rect.x + e.clientX - drag.x, y: drag.rect.y + e.clientY - drag.y };
        const meet = nearestOnRect(entry.at, rect);
        const [dx, dy] = [meet.x - entry.at.x, meet.y - entry.at.y];
        // no further than `maxDragM` from its anchor, at its anchor's depth
        const scale = Math.min(1, (pickMenuConfig.maxDragM * state.pxPerMetre(entry)) / (Math.hypot(dx, dy) || 1));
        const wasDragged = entry.dragged !== null;
        const pin = { x: (meet.x - rect.x) / (rect.width || 1), y: (meet.y - rect.y) / (rect.height || 1) };
        entry.dragged = { x: dx * scale, y: dy * scale, pin };
        if (wasDragged === false) state.touch(entry.menuKey); // lights its pin
        w.r3f?.invalidate();
      },
      fadeOf(target) {
        const { fadeRoomsFx } = w.view;
        if ("npcKey" in target) {
          const npc = w.n?.[target.npcKey];
          if (npc === undefined) return 1;
          return Math.max(fadeRoomsFx.visibilityOf(npc.roomSlot.value), npc.npcLit.value * w.view.litNpcsEnabled.value);
        }
        if ("decorKey" in target) {
          const { gmId, roomId } = w.decor.byKey[target.decorKey]?.meta ?? {};
          return typeof gmId === "number" && typeof roomId === "number" && roomId >= 0
            ? fadeRoomsFx.visibilityOf(slotOf(gmId, roomId))
            : 1;
        }
        const door = w.door.byKey[target.gdKey];
        if (door === undefined) return 1;
        let shown = 0;
        for (const roomId of door.connector.roomIds) {
          if (roomId !== null) shown = Math.max(shown, fadeRoomsFx.visibilityOf(slotOf(door.gmId, roomId)));
        }
        return shown;
      },
      measure(entry) {
        const { el, pivotEl } = entry;
        if (el === null || pivotEl === null) return;
        entry.size = {
          width: el.offsetWidth,
          height: el.offsetHeight,
          cx: pivotEl.offsetLeft + pivotEl.offsetWidth / 2,
          cy: pivotEl.offsetTop + pivotEl.offsetHeight / 2,
        };
      },
      onResize(items) {
        for (const { target } of items) {
          for (const entry of state.menus.values()) entry.el === target && state.measure(entry);
        }
        w.r3f?.invalidate();
      },
      onTouchDown(e) {
        if (e.pointerType !== "touch") return;
        const onMenu = state.el?.contains(e.target as Node) === true;
        // another finger joins: those on menus are the camera's now, so the two pinch
        if (state.touches.size > 0) {
          for (const waiting of state.waiting.values())
            w.view.canvas.dispatchEvent(new PointerEvent("pointerdown", waiting));
          state.waiting.clear();
          if (onMenu === true) {
            e.stopPropagation(); // not a press on the menu
            w.view.canvas.dispatchEvent(new PointerEvent("pointerdown", e));
          }
        } else if (onMenu === true) {
          state.waiting.set(e.pointerId, e); // the menu's, unless another finger joins
        }
        state.touches.add(e.pointerId);
      },
      onTouchUp(e) {
        state.touches.delete(e.pointerId);
        state.waiting.delete(e.pointerId);
      },
      open(target, pressed) {
        const menuKey = menuKeyOf(target);
        const entry = state.menus.get(menuKey) ?? newEntry(menuKey, target);
        state.menus.delete(menuKey); // to the front
        // opened again, placed afresh: an npc's beside their label, else its Cancel under the press
        state.menus.set(menuKey, unpin(entry, pressed !== undefined && !("npcKey" in target)));
        entry.picked = pressed === undefined ? null : state.pickedOf(target, pressed);
        entry.version++;
        entry.wantsFocus = w.touchDevice === false;
        state.update();
        w.r3f?.invalidate();
      },
      place() {
        const camera = w.r3f?.camera;
        if (camera === undefined) return;
        const { boxes } = state;
        if (boxes.sync(state.el, w.view.canvas ?? null) === false) return;
        const { canvas, box } = boxes;
        camera.updateMatrixWorld(); // as it is this frame, not the last
        const { down } = w.view.lastPointer;
        // nothing is read from the DOM here: sizes come from `measure`, so no write forces a layout
        for (const entry of state.menus.values()) {
          const { el, size } = entry;
          if (el === null || size === null) continue;
          const point = state.anchorOf(entry, tmpPoint);
          el.inert = point === null;
          if (point === null) {
            setStyle(el, "opacity", "0");
            if (entry.originEl !== null) setStyle(entry.originEl, "opacity", "0");
            continue;
          }
          const at = toScreen(point, camera, canvas, box);
          const behind = point.z > 1;
          const { width, height, cx, cy } = size;
          let [mx, my] = [0, 0];
          let meet: Geom.VectJson;
          if (entry.dragged !== null) {
            const { dragged } = entry;
            // dragged: its lines keep their lengths, so it may leave the view
            meet = { x: at.x + dragged.x, y: at.y + dragged.y };
            // the same share of it, e.g. its middle, however it has resized since
            [mx, my] = [meet.x - dragged.pin.x * width, meet.y - dragged.pin.y * height];
          } else {
            // Cancel under the press that opened it, else beside its anchor. Kept in view
            entry.offset ??= entry.atPointer
              ? offsetUnder(down, at, canvas, box)
              : { x: pickMenuConfig.offPx + cx, y: 0 };
            mx = Math.max(0, Math.min(at.x + entry.offset.x - cx, box.width - width));
            my = Math.max(0, Math.min(at.y + entry.offset.y - cy, box.height - height));
            meet = nearestOnRect(at, { x: mx, y: my, width, height });
          }
          const opacity = behind ? "0" : `${Math.max(pickMenuConfig.fadeFloor, state.fadeOf(entry.target)).toFixed(2)}`;
          setStyle(el, "transform", `translate(${px(mx)},${px(my)})`);
          setStyle(el, "opacity", opacity);
          entry.at = at;
          entry.rect = { x: mx, y: my, width, height };
          state.placeOrigin(entry, at, meet, opacity);
        }
      },
      placeOrigin(entry, at, to, opacity) {
        const { originEl } = entry;
        if (originEl === null) return;
        setStyle(originEl, "opacity", opacity);
        const [dot, v, h] = originEl.children as unknown as HTMLElement[];
        setStyle(dot, "transform", `translate(${px(at.x)},${px(at.y)}) translate(-50%,-50%)`);
        setStyle(h, "transform", `translate(${px(Math.min(at.x, to.x))},${px(at.y)})`);
        setStyle(h, "width", px(Math.abs(to.x - at.x)));
        setStyle(v, "transform", `translate(${px(to.x)},${px(Math.min(at.y, to.y))})`);
        setStyle(v, "height", px(Math.abs(to.y - at.y)));
      },
      pickedOf(target, { point }) {
        // an npc's menu hangs from their label, wherever they were pressed
        return "npcKey" in target ? null : { local: new THREE.Vector3().copy(point) };
      },
      pxPerMetre(entry) {
        const camera = w.r3f?.camera;
        const height = state.boxes.canvas?.height;
        const point = state.anchorOf(entry, tmpPoint);
        if (camera === undefined || height === undefined || point === null) return Number.POSITIVE_INFINITY;
        if (camera instanceof THREE.OrthographicCamera) return (height * camera.zoom) / (camera.top - camera.bottom);
        if (!(camera instanceof THREE.PerspectiveCamera)) return Number.POSITIVE_INFINITY;
        const depth = -point.applyMatrix4(camera.matrixWorldInverse).z;
        return height / (2 * Math.max(depth, 0.01) * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2));
      },
      resetOffset(menuKey) {
        const entry = state.menus.get(menuKey);
        if (entry === undefined) return;
        state.settle(unpin(entry, false)); // beside its anchor
        state.touch(menuKey); // dims its pin
        w.r3f?.invalidate();
      },
      setCollapsed(menuKey, next = !collapsedKeys.has(menuKey)) {
        if (next === true) collapsedKeys.add(menuKey);
        else collapsedKeys.delete(menuKey);
        state.update();
      },
      settle(entry) {
        for (const el of [entry.el, entry.originEl]) el?.setAttribute("data-settling", "");
        window.clearTimeout(entry.settleId);
        entry.settleId = window.setTimeout(() => {
          for (const el of [entry.el, entry.originEl]) el?.removeAttribute("data-settling");
        }, pickMenuConfig.settleMs);
      },
      toggle(target) {
        const menuKey = menuKeyOf(target);
        state.menus.has(menuKey) ? state.close(menuKey) : state.open(target);
      },
      touch(...menuKeys) {
        const entries = menuKeys.flatMap((menuKey) => state.menus.get(menuKey) ?? []);
        for (const entry of entries) entry.version++;
        if (entries.length > 0) state.update();
      },
    }),
  );

  w.pickMenu = state;

  useEffect(() => {
    const sub = w.events.subscribe({
      next(e) {
        if (state.menus.size === 0) return;
        if (e.key === "map-changing") return state.closeAll();
        if (e.key === "removed-npcs") state.close(...e.npcKeys.map((npcKey) => menuKeyOf({ npcKey })));
        // not at once: an edit removes the decor it replaces first
        if (e.key === "decor-removed") {
          queueMicrotask(() => {
            const gone = e.decorKeys.filter((decorKey) => !(decorKey in w.decor.byKey));
            if (gone.length > 0) state.close(...gone.map((decorKey) => menuKeyOf({ decorKey })));
          });
        }
        state.touch(...state.concernedBy(e));
      },
    });
    // before the press reaches a menu or the canvas, so a pinch may begin on either
    const ac = new AbortController();
    const opts = { capture: true, signal: ac.signal };
    w.rootEl.addEventListener("pointerdown", (e) => state.onTouchDown(e), opts);
    document.addEventListener("pointerup", (e) => state.onTouchUp(e), opts);
    document.addEventListener("pointercancel", (e) => state.onTouchUp(e), opts);
    return () => {
      sub.unsubscribe();
      ac.abort();
      state.observer.disconnect();
      state.boxes.dispose();
    };
  }, []);

  const open = state.menus.size > 0;

  useEffect(() => {
    if (open === false) return;
    // over its anchor in the World's own frame, after the camera has moved
    return w.e.addFrameCallback(() => state.place());
  }, [open]);

  return (
    <div
      ref={(el) => void (state.el = el)}
      className="unzoom pointer-events-none absolute inset-0 z-20 select-none overflow-hidden"
    >
      {[...state.menus.values()].map((entry) => (
        <Menu key={entry.menuKey} entry={entry} version={entry.version} collapsed={collapsedKeys.has(entry.menuKey)} />
      ))}
    </div>
  );
}

/** One open menu, rendered again only when it changes: see `touch` */
const Menu = memo(function Menu({ entry, collapsed }: { entry: Entry; version: number; collapsed: boolean }) {
  const w = useContext(WorldContext);
  const state = w.pickMenu;
  const { target, menuKey } = entry;
  const touch = () => state.touch(menuKey);
  /** An npc's Cancel goes last and their label keeps still. Others' Cancel goes first, under the press */
  const npcMenu = "npcKey" in target;
  const pinned = entry.dragged !== null;
  const pivot = (el: HTMLElement | null) => void (entry.pivotEl = el);
  const endDrag = () => void (entry.drag = null);
  const grKey = npcMenu ? w.npc.npcToRoom.get(target.npcKey)?.grKey : undefined;
  /** An npc's condition, shown whole beside their key unless `normal` */
  const condition = npcMenu ? w.n?.[target.npcKey]?.anim.condition : undefined;
  const close = (
    <Tip content="close">
      <Button ref={npcMenu ? undefined : pivot} className={cancelClass} onClick={() => state.close(menuKey)}>
        ✕
      </Button>
    </Tip>
  );

  return (
    <>
      {/* where it is pinned: a dot, then a line across, then up or down to where they meet it */}
      <div ref={(el) => void (entry.originEl = el)} style={{ opacity: 0 }} className="group/origin absolute inset-0">
        <div className={cn(originClass, "size-1.5 rounded-full bg-white/70")} />
        <div className={cn(originClass, "w-0 border-l border-dashed border-white/50")} />
        <div className={cn(originClass, "h-0 border-t border-dashed border-white/50")} />
      </div>
      <div
        ref={(el) => {
          if (entry.el !== el) {
            if (entry.el !== null) state.observer.unobserve(entry.el);
            if (el !== null) state.observer.observe(el);
          }
          entry.el = el;
          if (el === null || entry.wantsFocus === false) return;
          entry.wantsFocus = false;
          el.focus({ preventScroll: true });
        }}
        // focused, Escape closes it. The World's keys still reach it
        tabIndex={0}
        style={{ opacity: 0 }} // until placed
        className={cn(
          markClass,
          "flex w-max max-w-72 touch-none flex-col items-start rounded font-mono text-[11px] text-white outline-none focus:ring-1 focus:ring-sky-300/60",
          "pointer-events-auto cursor-grab bg-black/40 p-1 active:cursor-grabbing", // dragged by its background
          "will-change-[transform,opacity]", // moved without a repaint
          // eased into place for a moment, e.g. unpinned, else it lags whom it follows
          "data-settling:transition-[opacity,transform] data-settling:duration-150",
        )}
        onPointerDown={(e) => {
          e.stopPropagation();
          if (onBackground(e)) state.dragFrom(entry, e);
        }}
        onPointerMove={(e) => state.dragTo(entry, e)}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onLostPointerCapture={endDrag} // e.g. a pinch took the finger
        onDoubleClick={(e) => onBackground(e) && state.resetOffset(menuKey)}
        onContextMenu={(e) => e.preventDefault()} // not the browser's
        // the camera still zooms beneath it
        onWheel={(e) => {
          // a dropdown's list is portalled out, though React bubbles its wheel here: it scrolls the list alone
          if (e.currentTarget.contains(e.target as Node) === false) return;
          // a sideways scroll over its label scrolls the label
          const sideways = Math.abs(e.deltaX) > Math.abs(e.deltaY) || e.shiftKey;
          if (sideways && (e.target as Element).closest("[data-scroll-x]") !== null) return;
          w.view.forwardWheel(e);
        }}
        // the menu takes the focus, not a row: Space must not press one. A slider needs its own
        onMouseDown={(e) => {
          if (e.target instanceof HTMLInputElement) return;
          e.preventDefault();
          entry.el?.focus({ preventScroll: true });
        }}
      >
        <div className="flex items-center gap-1 self-stretch">
          {!npcMenu && close}
          <Tip content={grKey && `room ${grKey}`} side="right">
            <span className="flex min-w-0">
              <ScrollLabel ref={npcMenu ? pivot : undefined} text={labelOf(target)} />
            </span>
          </Tip>
          {condition !== undefined && condition !== "normal" && (
            <span className="shrink-0 whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 text-white/70 italic">
              {condition}
            </span>
          )}
          {npcMenu && (
            <DeleteButton label="remove" onDelete={() => (w.e.removeNpcs(target.npcKey), w.r3f?.invalidate())} />
          )}
          <span className="flex-1" />
          <Tip content={collapsed ? "expand" : "collapse"}>
            <Button className={actionClass} onClick={() => state.setCollapsed(menuKey)}>
              {collapsed ? "▸" : "▾"}
            </Button>
          </Tip>
          <Tip content={pinned ? "unpin: back beside it" : "drag it to pin it on screen"}>
            <Button className={cn(actionClass, !pinned && "opacity-40")} onClick={() => state.resetOffset(menuKey)}>
              <PushPinIcon className="size-3" weight={pinned ? "fill" : "regular"} />
            </Button>
          </Tip>
          {npcMenu && close}
        </div>
        {/* eased shut by its height, so its placement follows each frame */}
        <Fold open={collapsed === false} className="flex flex-col items-start gap-1 pt-1">
          {npcMenu && <NpcRows menuKey={menuKey} npcKey={target.npcKey} touch={touch} />}
          {"decorKey" in target && <DecorRows decorKey={target.decorKey} />}
          {"gdKey" in target && target.gdKey !== undefined && <DoorRows gdKey={target.gdKey} touch={touch} />}
        </Fold>
      </div>
    </>
  );
});

/** `touch` renders their menu again, the change announced or not, e.g. a gift */
function NpcRows({ menuKey, npcKey, touch }: { menuKey: string; npcKey: string; touch(): void }) {
  const w = useContext(WorldContext);
  const { press, held } = useHeld(touch);
  const npc = w.n?.[npcKey];
  if (npc === undefined) return null;
  const isPlayer = npcKey === w.player?.key;
  /** An item they carry or not, given or taken away */
  const itemBadge = (name: "psi" | (typeof gunKinds)[number]): Badge => {
    const had = w.e.hasItem(npcKey, name);
    return {
      label: name,
      title: `${had ? "take away" : "give"} ${name}`,
      on: had,
      toggle: () => (had ? w.e.revokeItem(npcKey, name) : w.e.giveItem(npcKey, name)),
    };
  };
  /** A gun given is drawn, so the last picked is in hand. Carried, its rounds show */
  const guns = gunKinds.map((kind): Badge => {
    const badge = itemBadge(kind);
    if (badge.on === true) return { ...badge, title: `${roundsLabel(w, npcKey, kind)} rounds: ${badge.title}` };
    return {
      ...badge,
      toggle() {
        if (w.e.giveItem(npcKey, kind) === false) return;
        const def = w.e.gunsOf(npcKey).find((gun) => gun.meta?.item === kind);
        const drawn = def !== undefined && w.e.act(npcKey, { type: "draw", gunKey: def.key }) === true;
        // already the one in hand, e.g. their only gun: out of its holster
        if (drawn === false && w.guns.isStowed(npcKey)) w.e.act(npcKey, { type: "unstow" });
      },
    };
  });
  const carried = gunKinds.filter((kind) => w.e.hasItem(npcKey, kind));
  const hasGun = w.e.gunOf(npcKey) !== undefined;
  /** The gun in hand's rounds, spares and reloading */
  const inHand = roundsOf(w, npcKey);
  /** Above their guns: reload, its spares in its tooltip, and more spares */
  const reloadRow = inHand !== null && (
    <div className="flex items-center gap-1 px-3 py-1">
      <Tip content={`${inHand.spare} spare ${inHand.ammo}`} side="right">
        <Button
          className={cn(actionClass, "border border-white/20 opacity-100 disabled:cursor-default disabled:opacity-40")}
          disabled={!canReload(w, npcKey)}
          onClick={() => (w.e.act(npcKey, { type: "reload" }), touch())}
        >
          reload
        </Button>
      </Tip>
      <Tip content={`give ${inHand.capacity} spare ${inHand.ammo}`} side="right">
        <Button
          className={cn(actionClass, "text-white/60 opacity-100 hover:text-white")}
          onClick={() => (w.e.act(npcKey, { type: "ammo", ammo: inHand.ammo, count: inHand.capacity }), touch())}
        >
          +{inHand.capacity}
        </Button>
      </Tip>
    </div>
  );
  const { dead } = npc.anim;
  /** Revive undoes any other condition */
  const normal = npc.anim.condition === "normal";
  const strafes = isPlayer ? w.player.strafe : npc.anim.strafe.always;
  /** Respawned where they are, so stood up at once */
  const respawn = () => {
    const near = w.npc.getClosestPoly(npc.point, 0.5);
    const at = near.success ? { x: near.position[0], y: near.position[2] } : npc.point;
    void w.npc.spawn({ npcKey, at }).catch(() => {});
  };
  const badges: Badge[] = [
    itemBadge("psi"),
    {
      label: "sight",
      title: "their gun's laser dot",
      on: hasGun && w.npcFocus.lasers.has(npcKey),
      disabled: !hasGun,
      hidden: isPlayer,
      toggle: () => w.npcFocus.setLaser(npcKey),
    },
    {
      label: "hurry",
      title: npc.anim.hurry ? "walk" : "run",
      on: npc.anim.hurry,
      toggle: () => w.e.act(npcKey, { type: "hurry", on: !npc.anim.hurry }),
    },
    {
      label: "strafe",
      title: strafes ? "face their way as they move" : "keep their facing as they move",
      on: strafes,
      toggle: () => w.e.act(npcKey, { type: "strafe", on: !strafes }),
    },
    {
      label: "breath",
      title: `${npc.anim.breath.on ? "stop" : "start"} breathing`,
      on: npc.anim.breath.on,
      toggle: () => npc.anim.setBreathing(!npc.anim.breath.on),
    },
    { label: "lit", on: npc.lit, hidden: isPlayer, toggle: () => w.e.setNpcLit(npc) },
    // the speech menu's added items e.g. picked
    ...w.speech.menuItems.map((item) => ({
      label: item.text,
      on: item.on?.(npcKey) ?? false,
      toggle: () => item.action(npcKey),
    })),
  ];
  const fxKind = npcFxKinds[npc.fxKind?.value ?? 0] ?? "none";
  /** The clip their pose plays, e.g. `brain_dead_breathe` for `breathe` */
  const played = npc.clips[npc.anim.pose]?.name ?? npc.anim.pose;

  return (
    <>
      {/* one row that never wraps: their pose, and what to do to them */}
      <div className="flex max-w-64 items-center gap-1">
        <Picker
          value={npc.anim.pose}
          options={sortedClipKeys(npc.clips)}
          title={played === npc.anim.pose ? "anim" : `anim: ${played}`}
          className="pointer-events-auto min-w-0 border-white/20 bg-black/60 text-white"
          popupClassName="font-mono"
          onChange={(next) => {
            if (w.n[npcKey] === undefined) return;
            w.n[npcKey].anim.showClip(next);
            touch();
          }}
        />
        <BadgeMenu menuKey={menuKey} label="prop" className="shrink-0" badges={badges} touch={touch} />
        {/* revive, kill and fire, as one */}
        <div className="flex shrink-0 overflow-hidden rounded border border-white/20">
          <Tip content="revive, held: respawn" side="left">
            <Button
              aria-label="revive"
              disabled={normal}
              className={cn(actionClass, iconActionClass)}
              {...held(respawn)}
              onClick={() => press.long || (npc.revive(), touch())}
            >
              <HeartIcon className="size-3.5" />
            </Button>
          </Tip>
          <Tip content="kill" side="left">
            <Button
              aria-label="kill"
              disabled={dead}
              className={cn(actionClass, iconActionClass, "border-l")}
              onClick={() => (void npc.kill(), touch())}
            >
              <SkullIcon className="size-3.5" weight="duotone" />
            </Button>
          </Tip>
          <Tip content="fire" side="left">
            <Button
              aria-label="fire"
              disabled={!hasGun || dead}
              className={cn(actionClass, iconActionClass, "border-l")}
              onClick={() => (fireOnce(w, npcKey), touch())}
            >
              <FireIcon className="size-3.5" weight="duotone" />
            </Button>
          </Tip>
        </div>
      </div>
      {/* one row: their skin, how low they are, and their guns */}
      <div className="flex max-w-56 items-center gap-1">
        <Picker
          value={npc.skinKey ?? ""}
          options={w.npc.skin.entries.map((entry) => entry.key)}
          title="skin"
          // whatever the row leaves, so a change of skin never moves the rest
          className="pointer-events-auto min-w-0 flex-1 justify-between border-white/20 bg-black/60 text-white"
          popupClassName="font-mono"
          onChange={(next) => {
            const amount = w.n[npcKey]?.fxAmount.value;
            w.n[npcKey]?.setSkin(next);
            w.n[npcKey]?.setFx(fxKind, amount); // the fx picked stays
            w.view.forceUpdate(); // shown even paused
            touch();
          }}
        />
        <Picker
          value={lownessOf(npc.anim)}
          options={[...lownesses]}
          title="stand, crouch or crawl"
          className="pointer-events-auto shrink-0 border-white/20 bg-black/60 text-white"
          popupClassName="font-mono"
          onChange={(next) => {
            const anim = w.n[npcKey]?.anim;
            if (anim !== undefined) setLowness(anim, next);
            touch();
          }}
        />
        <BadgeMenu
          menuKey={menuKey}
          label={carried.length === 0 ? "guns" : carried.join(" ")}
          title={inHand === null ? undefined : `${inHand.kind} ${roundsLabel(w, npcKey, inHand.kind)} rounds`}
          dim={carried.length === 0}
          header={reloadRow}
          badges={guns}
          touch={touch}
        />
      </div>
      <SkinParts
        npc={npc}
        onChange={touch}
        after={
          <Picker
            value={fxKind}
            options={npcFxKinds.map((kind) => (kind === "none" ? { value: kind, label: "fx" } : kind))}
            // looks off until chosen
            className={cn(
              "pointer-events-auto shrink-0 border-white/20 bg-black/60 text-white",
              fxKind === "none" && "opacity-50",
            )}
            popupClassName="font-mono"
            onChange={(next) => {
              w.n[npcKey]?.setFx(next);
              w.r3f?.invalidate(); // shown even paused
              touch();
            }}
          />
        }
      />
      {npcKey === w.player?.key && <BreathControls w={w} />}
    </>
  );
}

/** Badges that toggle under `label`, the popup kept open for them, e.g. their props or guns */
function BadgeMenu({
  menuKey,
  label,
  dim,
  className,
  title,
  header,
  badges,
  touch,
}: {
  menuKey: string;
  label: string;
  title?: string;
  dim?: boolean;
  className?: string;
  /** Above the badges, set apart by a line */
  header?: ReactNode;
  badges: Badge[];
  touch(): void;
}) {
  const w = useContext(WorldContext);
  const [open, setOpen] = useState(false);
  const { press, held } = useHeld(touch);
  const item = ({ label, title, on, disabled, hidden, toggle, onLong }: Badge) =>
    hidden !== true && (
      <Tip key={label} content={title} side="right">
        {on === undefined ? (
          <BaseMenu.Item
            className={menuItemClass}
            disabled={disabled}
            closeOnClick={false}
            {...held(onLong)}
            onClick={() => press.long || (toggle(), touch())}
          >
            {label}
          </BaseMenu.Item>
        ) : (
          <BaseMenu.CheckboxItem
            className={cn(menuItemClass, "text-white/50 data-checked:text-amber-200")}
            checked={on}
            disabled={disabled}
            closeOnClick={false}
            onCheckedChange={() => (toggle(), touch())}
          >
            {label}
          </BaseMenu.CheckboxItem>
        )}
      </Tip>
    );
  return (
    <BaseMenu.Root
      modal={false}
      open={open}
      onOpenChange={(next, { reason, event }) => {
        const toWorld = (reason === "outside-press" || reason === "focus-out") && isWorldEvent(w, event);
        if (next === true || toWorld === false) setOpen(next);
      }}
    >
      <Tip content={open ? undefined : title}>
        <BaseMenu.Trigger
          className={cn(
            actionClass,
            "flex min-w-0 items-center gap-1 border border-white/20 opacity-100",
            dim === true && "text-white/50",
            className,
          )}
        >
          <span className="truncate">{label}</span>
          <CaretDownIcon className="size-3 shrink-0 text-white/50" />
        </BaseMenu.Trigger>
      </Tip>
      {/* inside its menu, so it moves with it */}
      <BaseMenu.Portal container={w.pickMenu.menus.get(menuKey)?.el ?? w.rootEl}>
        <BaseMenu.Positioner side="bottom" align="start" sideOffset={4} className="z-50">
          <BaseMenu.Popup className="pointer-events-auto select-none rounded border border-white/20 bg-black/80 py-1 font-mono text-[11px] text-white shadow-lg outline-none">
            {header && (
              <>
                {header}
                <BaseMenu.Separator className="my-1 border-t border-white/20" />
              </>
            )}
            {badges.map(item)}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

/** Their `kind` of gun's rounds of its capacity, e.g. `4/5`: blank if they carry none */
function roundsLabel(w: WorldState, npcKey: string, kind: (typeof gunKinds)[number]) {
  const def = w.e.gunsOf(npcKey).find((gun) => gun.meta?.item === kind);
  if (def === undefined) return "";
  const { capacity } = gunConfig[kind];
  return `${typeof def.meta?.rounds === "number" ? Math.round(def.meta.rounds) : capacity}/${capacity}`;
}

/** Fires once, raised first if lowered. Gives up if drawn in, or not raised within `raiseTries` */
function fireOnce(w: WorldState, npcKey: string, tries = raiseTries) {
  if (w.guns.isRaised(npcKey)) return void w.e.act(npcKey, { type: "fire", once: true });
  if (w.guns.isDrawnIn(npcKey) || tries <= 0) return;
  if (tries === raiseTries) w.npcFocus.target(npcKey); // raises it
  w.e.after(raisePollSecs, () => fireOnce(w, npcKey, tries - 1));
}

/** A press held `longPressMs` runs `onLong` in place of a click, which checks `press.long` */
function useHeld(touch: () => void) {
  const press = useRef({ timer: 0, long: false }).current;
  const release = () => window.clearTimeout(press.timer);
  const held = (onLong?: () => void) =>
    onLong && {
      onPointerDown: () => {
        press.long = false;
        press.timer = window.setTimeout(() => ((press.long = true), onLong(), touch()), longPressMs);
      },
      onPointerUp: release,
      onPointerLeave: release,
      onPointerCancel: release,
    };
  return { press, held };
}

/** Static decor shows what it is. Runtime decor may also be shown or hidden, or deleted */
function DecorRows({ decorKey }: { decorKey: string }) {
  const w = useContext(WorldContext);
  const d = w.decor.byKey[decorKey];
  if (d === undefined) return null;
  const def = w.decor.runtime.defByKey[decorKey];
  const meta = Object.entries(d.meta).filter(([k]) => hiddenMeta.has(k) === false);

  return (
    <>
      {/* one wrapping row: what it is, then its meta */}
      <div className="flex max-w-64 flex-wrap gap-1">
        <Info label="type">{d.type}</Info>
        {typeof d.meta.img === "string" && <Info label="img">{d.meta.img}</Info>}
        <Info label="room">{String(d.meta.grKey ?? "none")}</Info>
        {meta.map(([k, v]) => (
          <Info key={k} label={k}>
            {typeof v === "string" ? v : JSON.stringify(v)}
          </Info>
        ))}
      </div>
      {def !== undefined && (
        <div className="flex flex-wrap gap-1">
          {def.type !== "quad" && (
            <Toggle
              on={def.meta?.shown === true}
              onClick={() => void w.decor.create({ ...def, meta: { ...def.meta, shown: def.meta?.shown !== true } })}
            >
              shown
            </Toggle>
          )}
          <DeleteButton onDelete={() => w.decor.remove(decorKey)} />
        </div>
      )}
    </>
  );
}

function DoorRows({ gdKey, touch }: { gdKey: Geomorph.GmDoorKey; touch(): void }) {
  const w = useContext(WorldContext);
  const door = w.door.byKey[gdKey];
  if (door === undefined) return null;
  /** A game master's press: keyless, through `act` so lockstep records it */
  const doorAct = (op: Extract<JshCli.NpcAction, { type: "door" }>["op"]) =>
    void w.e.act(null, { type: "door", gdKey, op, keyless: true });
  const rows: [string, boolean, () => void][] = [
    ["open", door.open, () => doorAct(door.open ? "close" : "open")],
    ["held", door.held, () => doorAct(door.held ? "letGo" : "hold")],
    ["locked", door.locked, () => doorAct("toggleLock")],
    ["auto", door.auto, () => w.door.setFlag(door, "auto", !door.auto)],
    ["proximity", door.proximity, () => w.door.setFlag(door, "proximity", !door.proximity)],
  ];

  return (
    <div className="flex flex-wrap gap-1">
      {door.sealed === true && <Info label="door">sealed</Info>}
      {rows.map(([text, on, fn]) => (
        <Toggle key={text} on={on} disabled={door.sealed} onClick={() => (fn(), touch())}>
          {text}
        </Toggle>
      ))}
    </div>
  );
}

/** Whether `event` presses the World, or moves focus to it */
function isWorldEvent(w: WorldState, event: Event) {
  const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
  return target instanceof Node && w.view.canvas?.closest("[tabindex]")?.contains(target) === true;
}

/** A menu's button, out of the tab order: the menu takes the focus */
function Button(props: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: React.Ref<HTMLButtonElement> }) {
  return <button type="button" tabIndex={-1} {...props} />;
}

/** A menu's button: amber whilst `on`, dim whilst off, plain if neither */
function Toggle({ on, className, ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return (
    <Button
      className={cn(
        actionClass,
        "opacity-100 disabled:cursor-default disabled:opacity-40",
        on === true && "text-amber-200 ring-1 ring-amber-300/60",
        on === false && "text-white/50 hover:text-white/80",
        className,
      )}
      {...props}
    />
  );
}

/** A trash can deleting on a second press, made within `confirmMs`. Grey, it is red between them */
function DeleteButton({ label = "delete", onDelete }: { label?: string; onDelete(): void }) {
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (confirming === false) return;
    const timeoutId = window.setTimeout(() => setConfirming(false), confirmMs);
    return () => window.clearTimeout(timeoutId);
  }, [confirming]);

  return (
    <Tip content={label}>
      <Button
        aria-label={label}
        className={cn(
          actionClass,
          "flex items-center px-1 py-1 opacity-100",
          confirming ? "text-red-400" : "text-white/50 hover:text-white/80",
        )}
        onClick={() => (confirming ? onDelete() : setConfirming(true))}
      >
        <TrashIcon className="size-3.5" weight="bold" />
      </Button>
    </Tip>
  );
}

/** Its text, at most 10 characters wide: longer, it scrolls sideways and fades at an edge with more beyond */
function ScrollLabel({ text, ref }: { text: string; ref?(el: HTMLSpanElement | null): void }) {
  return (
    <span
      ref={(el) => {
        ref?.(el);
        if (el !== null) fadeEdges(el);
      }}
      data-scroll-x=""
      onScroll={(e) => fadeEdges(e.currentTarget)}
      onWheel={(e) => {
        // Shift and a wheel scrolls it, as a trackpad's sideways swipe does
        if (e.shiftKey && e.deltaX === 0) e.currentTarget.scrollLeft += e.deltaY;
      }}
      className="pointer-events-auto max-w-[calc(10ch+0.75rem)] touch-pan-x overflow-x-auto whitespace-nowrap rounded bg-black/60 px-1.5 py-0.5 [scrollbar-width:none]"
    >
      {text}
    </span>
  );
}

/** Whether a press is on a menu's background, not on a control */
const onBackground = (e: React.PointerEvent | React.MouseEvent) =>
  (e.target as Element).closest("button, input, select, textarea, [role]") === null;

/** Fades each edge of `el` with more of it scrolled beyond */
function fadeEdges(el: HTMLElement) {
  const before = el.scrollLeft > 0;
  const after = el.scrollLeft + el.clientWidth < el.scrollWidth - 1;
  el.style.maskImage =
    before || after
      ? `linear-gradient(to right, ${before ? "transparent, black 1em" : "black"}, ${after ? "black calc(100% - 1em), transparent" : "black"})`
      : "";
}

/** A label and its value, cut short if long */
function Info({ label, children }: { label: string; children: ReactNode }) {
  return (
    <span className="max-w-full truncate rounded bg-black/40 px-1.5 py-0.5 text-white/80">
      <span className="text-white/50">{label} </span>
      {children}
    </span>
  );
}

const menuKeyOf = (target: PickMenuTarget) =>
  "npcKey" in target
    ? `npc:${target.npcKey}`
    : "decorKey" in target
      ? `decor:${target.decorKey}`
      : `door:${target.gdKey}`;

const labelOf = (target: PickMenuTarget) =>
  "npcKey" in target ? target.npcKey : "decorKey" in target ? target.decorKey : target.gdKey;

const newEntry = (menuKey: string, target: PickMenuTarget): Entry => ({
  menuKey,
  target,
  picked: null,
  atPointer: false,
  version: 0,
  offset: null,
  dragged: null,
  at: null,
  rect: null,
  size: null,
  drag: null,
  el: null,
  pivotEl: null,
  originEl: null,
  settleId: 0,
  wantsFocus: false,
});

/** Undoes any drag, so it is placed afresh. `atPointer`: its Cancel goes under the last press */
const unpin = (entry: Entry, atPointer: boolean) => Object.assign(entry, { atPointer, offset: null, dragged: null });

/** The point of `rect` nearest `p`: `p` itself if inside */
function nearestOnRect(p: Geom.VectJson, rect: Geom.RectJson): Geom.VectJson {
  return {
    x: Math.max(rect.x, Math.min(p.x, rect.x + rect.width)),
    y: Math.max(rect.y, Math.min(p.y, rect.y + rect.height)),
  };
}

/** A mark of where a menu is pinned, eased with it whilst it settles */
const originClass = tw(
  "absolute top-0 left-0 will-change-transform group-data-settling/origin:transition-[transform,width,height] group-data-settling/origin:duration-150",
);

/** Writes `el.style[prop]`, unless that is what was last written */
function setStyle(el: HTMLElement, prop: "transform" | "opacity" | "width" | "height", value: string) {
  let last = written.get(el);
  if (last === undefined) written.set(el, (last = {}));
  if (last[prop] === value) return;
  el.style[prop] = last[prop] = value;
}
/** What `setStyle` last wrote, by element */
const written = new WeakMap<HTMLElement, Record<string, string>>();
/** Pixels, to a tenth: finer than that is no change */
const px = (n: number) => `${n.toFixed(1)}px`;

/** By menu key, those collapsed: kept for the session, over hmr too */
const collapsedKeys = new Set<string>();

/** Events about an npc which may change their menu */
const npcEvents = new Set<string>([
  "carried",
  "enter-room",
  "gun-empty",
  "gun-fired",
  "gun-reload",
  "npc-hit",
  "npc-hurt",
  "npc-posed",
  "npc-toggled",
] satisfies JshCli.Event["key"][]);
/** Events after which any npc's room may differ */
const roomEvents = new Set<string>(["nav-updated", "requested-physics"] satisfies JshCli.Event["key"][]);
/** Events about a door which may change its menu, or its switch's */
const doorEvents = new Set<string>([
  "door-closed",
  "door-locked",
  "door-open",
  "door-toggled",
  "door-unlocked",
] satisfies JshCli.Event["key"][]);
/** Any event which may change a menu */
const menuEvents = new Set([...npcEvents, ...roomEvents, ...doorEvents, "decor-created"]);

/** Meta shown elsewhere, or only of use within */
const hiddenMeta = new Set([
  ...["decor", "decorKey", "decorId", "gmId", "roomId", "grKey", "gridMin", "gridMax"],
  ...["point", "rect", "circle", "quad", "img"],
]);
const confirmMs = 3000;

const tmpPoint = new THREE.Vector3();

const pickMenuConfig = {
  /** Least opacity, so a menu on one out of view is still usable */
  fadeFloor: 0.75,
  /** Pixels right of its anchor a menu opened without a press goes */
  offPx: 28,
  /** Metres from its anchor a drag may take where its lines meet it, at its anchor's depth */
  maxDragM: 1.5,
  /** Milliseconds a menu eases into place, e.g. unpinned */
  settleMs: 200,
} as const;

export type PickMenuTarget =
  | { npcKey: string }
  | { decorKey: string; gdKey?: Geomorph.GmDoorKey }
  | { gdKey: Geomorph.GmDoorKey };

/** Where a menu was opened by a press: the world point, and on an npc their part */
type Pressed = { point: THREE.Vector3Like; part?: string };

/** An open menu */
type Entry = {
  menuKey: string;
  target: PickMenuTarget;
  /** Where it was pressed to open it, in the world: `null` on an npc, whose menu hangs from their label */
  picked: null | { local: THREE.Vector3 };
  /** Opened by a press: its Cancel goes under it */
  atPointer: boolean;
  /** Bumped by `touch`: it renders again only then */
  version: number;
  /** Pixels from its anchor its Cancel is, fixed on its first frame. Until dragged */
  offset: null | Geom.VectJson;
  /**
   * Pixels from its anchor to where its lines meet it, once dragged. Turning the World keeps them.
   * `pin` is that point on it, as a share of its width and height
   */
  dragged: null | (Geom.VectJson & { pin: Geom.VectJson });
  /** Its anchor, and its own box, as last placed in overlay pixels */
  at: null | Geom.VectJson;
  rect: null | Geom.RectJson;
  /** Its size, and its pivot's centre within it, as last measured on a resize */
  size: null | { width: number; height: number; cx: number; cy: number };
  /** Where a drag began, and its box then */
  drag: null | { x: number; y: number; rect: Geom.RectJson };
  el: null | HTMLDivElement;
  /** What keeps still as it resizes: its Cancel, else an npc's label */
  pivotEl: null | HTMLElement;
  /** Its origin's marks: a dot on its anchor, and the lines to it */
  originEl: null | HTMLDivElement;
  /** Ends its `settle` */
  settleId: number;
  /** Desktop: take the focus once mounted, e.g. having just opened */
  wantsFocus: boolean;
};

export type State = {
  /** The canvas and this overlay, as last measured on a resize */
  boxes: OverlayBounds;
  el: null | HTMLDivElement;
  /** By menu key, in the order opened: the last is in front */
  menus: Map<string, Entry>;
  /** Measures each menu as it resizes, so `place` reads nothing */
  observer: ResizeObserver;
  /** Fingers down anywhere over the World, by pointerId */
  touches: Set<number>;
  /** A finger down on a menu, kept for the camera should another join it */
  waiting: Map<number, PointerEvent>;
  /** The world point its menu is pinned beside, where it was pressed if so, written to `out`: `null` if it is gone */
  anchorOf(entry: Entry, out: THREE.Vector3): null | THREE.Vector3;
  close(...menuKeys: string[]): void;
  closeAll(): void;
  /** Closes the menu holding the focus: `false` if none does */
  closeFocused(): boolean;
  /** The menus `e` may change */
  concernedBy(e: JshCli.Event): string[];
  /** Starts a drag of it by its background */
  dragFrom(entry: Entry, e: React.PointerEvent<HTMLElement>): void;
  /** Moves it by the drag so far */
  dragTo(entry: Entry, e: React.PointerEvent<HTMLElement>): void;
  /** How shown `target` is, by its room's fade */
  fadeOf(target: PickMenuTarget): number;
  measure(entry: Entry): void;
  onResize(items: ResizeObserverEntry[]): void;
  /** A finger down over the World. Joining another, any on a menu go to the camera, so they pinch */
  onTouchDown(e: PointerEvent): void;
  onTouchUp(e: PointerEvent): void;
  /** Opens `target`'s menu, or brings it to the front placed afresh. `pressed`: its Cancel under the press, bar an npc's */
  open(target: PickMenuTarget, pressed?: Pressed): void;
  /** Each frame: pins each menu beside its anchor, faded with its room */
  place(): void;
  /** Marks where `entry` is pinned: a dot at `at`, and axis-aligned lines to `to`, where they meet it */
  placeOrigin(entry: Entry, at: Geom.VectJson, to: Geom.VectJson, opacity: string): void;
  /** Screen pixels a metre spans at `target`'s anchor, as the camera is now */
  pxPerMetre(entry: Entry): number;
  /** `pressed` as an anchor: none on an npc */
  pickedOf(target: PickMenuTarget, pressed: Pressed): Entry["picked"];
  /** Back beside its anchor, e.g. on a double click of its grip */
  resetOffset(menuKey: string): void;
  setCollapsed(menuKey: string, next?: boolean): void;
  /** Eases it and its marks into place for `settleMs`, e.g. unpinned */
  settle(entry: Entry): void;
  toggle(target: PickMenuTarget): void;
  /** Renders these menus again */
  touch(...menuKeys: string[]): void;
};

/** How low they are, as the menu's picker shows it: crawling once they want to */
function lownessOf(anim: Npc["anim"]): Lowness {
  if (anim.crawling === true || anim.crawl.pending === true) return "crawl";
  return lownesses[anim.crouchLevel];
}

/** Sets how low they are */
function setLowness(anim: Npc["anim"], next: Lowness) {
  if (next === "crawl") return anim.setCrawlPending(true);
  anim.setCrawlPending(false);
  anim.requestCrouch(lownesses.indexOf(next) as 0 | 1 | 2);
}

const lownesses = ["stand", "half", "crouch", "crawl"] as const;
type Lowness = (typeof lownesses)[number];

/** The clip keys of an npc's set, sorted, kept until the set changes */
function sortedClipKeys(clips: Record<AnimationClipKey, unknown>) {
  const cached = sortedClipKeysCache.get(clips);
  if (cached !== undefined) return cached;
  const sorted = (Object.keys(clips) as AnimationClipKey[]).sort();
  sortedClipKeysCache.set(clips, sorted);
  return sorted;
}
const sortedClipKeysCache = new WeakMap<object, AnimationClipKey[]>();

/** An action, or a badge if `on` is given */
type Badge = {
  label: string;
  title?: string;
  on?: boolean;
  disabled?: boolean;
  hidden?: boolean;
  toggle(): void;
  onLong?(): void;
};

/** Game seconds between checks that a gun is raised, and how many before giving up */
const raisePollSecs = 0.05;
const raiseTries = 40;

/** Milliseconds an action is held for its `onLong` */
const longPressMs = 500;

/** An icon button in a group of them, as tall as a picker */
const iconActionClass = tw(
  "flex shrink-0 items-center rounded-none border-white/20 px-1.5 py-[3px] opacity-100 disabled:cursor-default disabled:opacity-40",
);

const menuItemClass = tw(
  "flex cursor-pointer items-center px-3 py-1 outline-none data-highlighted:bg-white/10 data-disabled:cursor-default data-disabled:opacity-40",
);
