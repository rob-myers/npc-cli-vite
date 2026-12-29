import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { PushPinIcon, SidebarSimpleIcon } from "@phosphor-icons/react";
import { memo, useContext, useEffect } from "react";
import * as THREE from "three/webgpu";
import { doorHeight } from "../const.env";
import { actionClass, cancelClass, markClass, OverlayBounds, offsetUnder, toScreen } from "../service/overlay";
import { labelOf } from "../service/pick-menu";
import { slotOf } from "../service/room-slots";
import { getWorldMapStore, getWorldStore, type WorldSettings } from "../service/storage";
import Fold from "./Fold";
import PickDock from "./PickDock";
import PickMenuRows, { TipButton } from "./PickMenuRows";
import { WorldContext } from "./world-context";

/**
 * A menu on an npc, a decor or a door, pinned beside it until closed: opened by a right click or long
 * press whilst the debug "context menu" is on. Several may be open. Each may collapse to its top row.
 * Else they are docked as tabs, by default on touch: see `PickDock`
 */
export default function PickMenu() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      active: null,
      boxes: new OverlayBounds(() => w.r3f?.invalidate()),
      docked: w.touchDevice || getWorldStore(w.key).read().contextMenuDocked,
      dockSize: getWorldStore(w.key).read().contextMenuSize,
      dockX: getWorldStore(w.key).read().contextMenuX,
      dockY: getWorldStore(w.key).read().contextMenuY,
      el: null,
      folded: false,
      menus: new Map(),
      observer: new ResizeObserver((items) => state.onResize(items)),
      pickers: false,
      restored: false,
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
      choose(menuKey) {
        state.folded = state.getActive()?.menuKey === menuKey && state.folded === false;
        state.active = menuKey;
        state.persist();
        state.update();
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
        state.persist();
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
        entry.drag = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, rect: { ...entry.rect } };
      },
      dragTo(entry, e) {
        if (entry.drag === null || entry.at === null || entry.drag.pointerId !== e.pointerId) return;
        const { drag } = entry;
        // under way, it is no longer the camera's should another finger join
        if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > pickMenuConfig.keepPx)
          state.waiting.delete(e.pointerId);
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
      getActive() {
        return state.menus.get(state.active ?? "") ?? [...state.menus.values()].pop();
      },
      isOpen(target) {
        return state.menus.has(menuKeyOf(target));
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
        if (e.pointerType !== "touch" || state.docked === true) return; // a press on the dock is its own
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
        if (state.docked === false) state.menus.delete(menuKey); // to the front. A tab keeps its place
        // opened again, placed afresh: an npc's beside their label, else its Cancel under the press
        state.menus.set(menuKey, unpin(entry, pressed !== undefined && !("npcKey" in target)));
        entry.picked = pressed === undefined ? null : state.pickedOf(target, pressed);
        entry.version++;
        entry.wantsFocus = w.touchDevice === false && state.docked === false;
        state.active = menuKey;
        state.folded = false;
        state.persist();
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
      persist() {
        if (state.restored === false || w.client === true) return; // else it saves over what is yet to be restored
        const targets = state.docked ? [...state.menus.values()].map(({ target }) => target) : [];
        const { folded } = state;
        getWorldMapStore(w.key, w.mapKey).patch({
          menus: targets.length === 0 ? null : { targets, folded, active: state.getActive()?.menuKey ?? null },
        });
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
      restore() {
        if (state.restored === true) return;
        state.restored = true;
        const { menus } = getWorldMapStore(w.key, w.mapKey).read();
        if (menus === null || state.docked === false || state.menus.size > 0) return;
        for (const target of menus.targets) {
          const gone =
            "npcKey" in target
              ? w.n[target.npcKey] === undefined
              : "decorKey" in target
                ? w.decor.byKey[target.decorKey] === undefined
                : w.door.byKey[target.gdKey] === undefined;
          if (gone === false) state.menus.set(menuKeyOf(target), newEntry(menuKeyOf(target), target));
        }
        Object.assign(state, { active: menus.active, folded: menus.folded });
        state.update();
      },
      setCollapsed(menuKey, next = !collapsedKeys.has(menuKey)) {
        if (next === true) collapsedKeys.add(menuKey);
        else collapsedKeys.delete(menuKey);
        state.update();
      },
      setDocked(next) {
        state.docked = next;
        getWorldStore(w.key).patch({ contextMenuDocked: next });
        state.touches.clear();
        state.waiting.clear();
        for (const entry of state.menus.values()) unpin(entry, false);
        state.persist();
        state.update();
        w.r3f?.invalidate();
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
        // docked, a tab not in view is shown rather than closed
        const shown = state.docked === false || (state.getActive()?.menuKey === menuKey && state.folded === false);
        state.menus.has(menuKey) && shown ? state.close(menuKey) : state.open(target);
      },
      togglePickers() {
        state.pickers = !state.pickers;
        state.touch(...state.menus.keys());
      },
      touch(...menuKeys) {
        const entries = menuKeys.flatMap((menuKey) => state.menus.get(menuKey) ?? []);
        for (const entry of entries) entry.version++;
        // docked, only the tab shown is drawn. The rest are redrawn by their `version` once shown
        const shown =
          state.docked === false || (state.folded === false && entries.includes(state.getActive() as Entry));
        if (entries.length > 0 && shown) state.update();
      },
    }),
  );

  w.pickMenu = state;

  useEffect(() => {
    const sub = w.events.subscribe({
      next(e) {
        if (e.key === "npcs-restored") return state.restore();
        if (e.key === "map-changing") state.restored = false; // the outgoing map keeps its own saved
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
    if (w.npc?.restored === true) state.restore(); // e.g. remounted over hmr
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

  const { docked } = state;
  const floating = state.menus.size > 0 && docked === false;

  useEffect(() => {
    if (floating === false) return;
    // over its anchor in the World's own frame, after the camera has moved
    return w.e.addFrameCallback(() => state.place());
  }, [floating]);

  if (docked === true) return <PickDock />;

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
  const endDrag = (e: React.PointerEvent) => {
    if (entry.drag?.pointerId === e.pointerId) entry.drag = null;
  };
  const grKey = npcMenu ? w.npc.npcToRoom.get(target.npcKey)?.grKey : undefined;
  const close = (
    <TipButton
      tip="close"
      ref={npcMenu ? undefined : pivot}
      className={cancelClass}
      onClick={() => state.close(menuKey)}
    >
      ✕
    </TipButton>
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
          "[--menu-w:15.5rem]",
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
          if ((e.target as Element).closest("[role=listbox]") !== null) return; // scrolls that dropdown alone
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
          <Tip content={"decorKey" in target ? target.decorKey : grKey && `room ${grKey}`} side="right">
            <span className="flex min-w-0">
              <ScrollLabel ref={npcMenu ? pivot : undefined} text={labelOf(target)} />
            </span>
          </Tip>
          <span className="flex-1" />
          <TipButton
            tip={collapsed ? "expand" : "collapse"}
            className={actionClass}
            onClick={() => state.setCollapsed(menuKey)}
          >
            {collapsed ? "▸" : "▾"}
          </TipButton>
          <TipButton
            tip={pinned ? "unpin: back beside it" : "drag it to pin it on screen"}
            className={cn(actionClass, !pinned && "opacity-40")}
            onClick={() => state.resetOffset(menuKey)}
          >
            <PushPinIcon className="size-3" weight={pinned ? "fill" : "regular"} />
          </TipButton>
          <TipButton tip="dock under the toasts" className={actionClass} onClick={() => state.setDocked(true)}>
            <SidebarSimpleIcon className="size-3" />
          </TipButton>
          {npcMenu && close}
        </div>
        {/* eased shut by its height, so its placement follows each frame */}
        <Fold open={collapsed === false} className="flex flex-col items-start gap-1 pt-1">
          <PickMenuRows menuKey={menuKey} target={target} touch={touch} />
        </Fold>
      </div>
    </>
  );
});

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

const menuKeyOf = (target: PickMenuTarget) =>
  "npcKey" in target
    ? `npc:${target.npcKey}`
    : "decorKey" in target
      ? `decor:${target.decorKey}`
      : `door:${target.gdKey}`;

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

const tmpPoint = new THREE.Vector3();

const pickMenuConfig = {
  /** Least opacity, so a menu on one out of view is still usable */
  fadeFloor: 0.75,
  /** Pixels right of its anchor a menu opened without a press goes */
  offPx: 28,
  /** Metres from its anchor a drag may take where its lines meet it, at its anchor's depth */
  maxDragM: 1.5,
  /** Pixels a finger drags one before it is kept from a pinch */
  keepPx: 8,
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
export type Entry = {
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
  /** The finger dragging it, where it began, and its box then */
  drag: null | { pointerId: number; x: number; y: number; rect: Geom.RectJson };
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
  /** The docked tab last chosen: see `getActive` */
  active: null | string;
  /** The canvas and this overlay, as last measured on a resize */
  boxes: OverlayBounds;
  /** Whether they are tabs under the hud-toasts, always so on touch, else each floats beside its target. Saved */
  docked: boolean;
  /** The dock's size, as resized: see `contextMenuSize`. Saved */
  dockSize: WorldSettings["contextMenuSize"];
  /** Pixels from the middle of the World to the dock's, less if it would not fit. Saved */
  dockX: number;
  /** Pixels from the top of the World to the dock, less if it would not fit. Saved */
  dockY: number;
  /** The overlay, else the dock */
  el: null | HTMLDivElement;
  /** Whether the dock is folded down to its tabs */
  folded: boolean;
  /** By menu key, in the order opened: the last is in front */
  menus: Map<string, Entry>;
  /** Measures each menu as it resizes, so `place` reads nothing */
  observer: ResizeObserver;
  /** Whether every npc's pickers are unfolded, e.g. their pose and skin */
  pickers: boolean;
  /** Whether this map's docked menus are back. Until then none are saved */
  restored: boolean;
  /** Fingers down anywhere over the World, by pointerId */
  touches: Set<number>;
  /** A finger down on a menu, kept for the camera should another join it */
  waiting: Map<number, PointerEvent>;
  /** The world point its menu is pinned beside, where it was pressed if so, written to `out`: `null` if it is gone */
  anchorOf(entry: Entry, out: THREE.Vector3): null | THREE.Vector3;
  /** Shows this docked tab, or folds or unfolds it if shown already */
  choose(menuKey: string): void;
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
  /** The docked tab shown: the one last chosen, else the newest */
  getActive(): undefined | Entry;
  isOpen(target: PickMenuTarget): boolean;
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
  /** Saves which menus are docked, by map */
  persist(): void;
  /** Screen pixels a metre spans at `target`'s anchor, as the camera is now */
  pxPerMetre(entry: Entry): number;
  /** `pressed` as an anchor: none on an npc */
  pickedOf(target: PickMenuTarget, pressed: Pressed): Entry["picked"];
  /** Back beside its anchor, e.g. on a double click of its grip */
  resetOffset(menuKey: string): void;
  /** Opens the docked menus this map was left with, bar those whose target is gone */
  restore(): void;
  setCollapsed(menuKey: string, next?: boolean): void;
  /** Docks them, else floats them, and saves which */
  setDocked(next: boolean): void;
  /** Eases it and its marks into place for `settleMs`, e.g. unpinned */
  settle(entry: Entry): void;
  toggle(target: PickMenuTarget): void;
  /** Folds or unfolds every npc's pickers */
  togglePickers(): void;
  /** Renders these menus again, those out of sight in the dock once shown */
  touch(...menuKeys: string[]): void;
};
