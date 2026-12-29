import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cn, Tip } from "@npc-cli/util";
import { CaretDownIcon, CaretUpIcon, PictureInPictureIcon, PlusIcon } from "@phosphor-icons/react";
import {
  type CSSProperties,
  memo,
  type PointerEvent as ReactPointerEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { actionClass } from "../service/overlay";
import { dockZoomOf, labelOf, menuItemClass, menuPopupClass } from "../service/pick-menu";
import { dockSize, dockTopPx, getWorldStore } from "../service/storage";
import DockScroll from "./DockScroll";
import Fold from "./Fold";
import type { Entry, State } from "./PickMenu";
import PickMenuRows, { Button, TipButton } from "./PickMenuRows";
import { WorldContext } from "./world-context";

/**
 * The open menus docked under the hud-toasts: a tab each, the chosen one's rows below.
 * The caret, or a press of the chosen tab, folds it up to its tabs. Its tab row and its blank parts drag it
 */
export default function PickDock() {
  const w = useContext(WorldContext);
  const state = w.pickMenu;
  const active = state.getActive();
  const zoom = dockZoomOf(w.touchDevice);
  const tabRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const tabsRef = useRef<HTMLDivElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  /** The press on its tabs or a blank part, a drag once it has `moved`. Kept when done, to swallow its click */
  const press = useRef<null | Press>(null);
  const resize = useRef<null | Resize>(null);

  useEffect(() => {
    void tabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); // a promise in newer browsers
  }, [active?.menuKey]);

  const shown = active !== undefined;
  useEffect(() => {
    if (shown === false) return;
    const { rootEl } = w;
    // else the browser takes the drag for a scroll, or for a pinch with a finger on the World.
    // Not passive, so not by React
    const onTouchMove = (e: TouchEvent) => {
      const { current: drag } = press;
      if (e.cancelable && (drag?.blank || drag?.moved === true)) e.preventDefault();
    };
    rootEl.addEventListener("touchmove", onTouchMove, { passive: false });
    return () => rootEl.removeEventListener("touchmove", onTouchMove);
  }, [shown]);

  /** Moves and sizes it as `state` says, without a render */
  const place = () => {
    for (const [key, value] of Object.entries(boxStyle(state, zoom))) boxRef.current?.style.setProperty(key, value);
    spacerRef.current?.style.setProperty("--dock-y", `${state.dockY}px`);
    boxRef.current?.toggleAttribute("data-over", isOver(state.dockY));
  };

  /** Moved by a transform, so without a layout, until let go */
  const dragTo = (e: PointerEvent) => {
    const [drag, box] = [press.current, boxRef.current];
    if (drag === null || box === null || drag.moved === "done" || drag.pointerId !== e.pointerId) return;
    if (drag.moved === false) {
      const [dx, dy] = [e.clientX - drag.x, e.clientY - drag.y];
      if (Math.hypot(drag.scrolls ? 0 : dx, dy) < dockConfig.dragPx) return;
      drag.moved = true;
      // from here, else it jumps by what a browser holds back of a finger's first moves
      if (e.pointerType === "touch") Object.assign(drag, { x: e.clientX, y: e.clientY });
      state.el?.setPointerCapture(e.pointerId);
    }
    const { from, to, scale } = drag;
    to.x = Math.max(drag.leftmost, Math.min(from.x + (e.clientX - drag.x) / scale, drag.rightmost));
    to.y = Math.max(dockConfig.minPx, Math.min(from.y + (e.clientY - drag.y) / scale, drag.lowest));
    box.style.transform = `translate(${(to.x - from.x) / zoom}px, ${(to.y - from.y) / zoom}px)`;
    box.toggleAttribute("data-over", isOver(to.y));
  };
  const endDrag = (e: PointerEvent) => {
    const [drag, box] = [press.current, boxRef.current];
    if (drag !== null && drag.pointerId !== e.pointerId) return; // another finger's
    window.removeEventListener("pointermove", dragTo);
    window.removeEventListener("pointerup", endDrag);
    window.removeEventListener("pointercancel", endDrag);
    if (drag?.moved !== true) return void (press.current = null);
    drag.moved = "done";
    const snaps = Math.abs(drag.to.x) < dockConfig.snapPx;
    state.dockX = snaps ? 0 : drag.to.x;
    state.dockY = drag.to.y;
    place();
    box?.style.removeProperty("transform");
    if (snaps) box?.animate([{ transform: `translateX(${drag.to.x / zoom}px)` }, { transform: "none" }], 150);
    getWorldStore(w.key).patch({ contextMenuX: state.dockX, contextMenuY: state.dockY });
  };

  const startDrag = (e: ReactPointerEvent<HTMLElement>) => {
    if (press.current?.moved === true && e.isPrimary === false) return; // another finger joins a drag
    press.current = null;
    const [target, area, dock] = [e.target as Element, areaRef.current, state.el];
    if (e.button !== 0 || e.isPrimary === false || area === null || dock === null) return;
    if (dock.contains(target) === false) return; // a dropdown's, which React bubbles here
    const blank = tabsRef.current?.contains(target) === false;
    if (blank ? target.closest(notBlank) !== null : target.closest("[aria-haspopup]") !== null) return;
    const [areaRect, rect, strip] = [area.getBoundingClientRect(), dock.getBoundingClientRect(), tabsRef.current];
    const scale = areaRect.height / area.offsetHeight; // the page may be zoomed
    const spare = (areaRect.width - rect.width) / scale / 2;
    const from = { x: (rect.left - areaRect.left) / scale - spare, y: spacerRef.current?.offsetHeight ?? 0 };
    press.current = {
      pointerId: e.pointerId,
      x: e.clientX,
      y: e.clientY,
      from,
      to: { ...from },
      leftmost: dockConfig.minPx - spare,
      rightmost: spare - dockConfig.gripPx,
      lowest: area.offsetHeight - rect.height / scale,
      scale,
      moved: false,
      blank,
      scrolls: blank === false && e.pointerType === "touch" && isWide(strip?.firstElementChild),
    };
    // over the window: a fast mouse leaves the dock before it is a drag
    window.addEventListener("pointermove", dragTo);
    window.addEventListener("pointerup", endDrag);
    window.addEventListener("pointercancel", endDrag);
  };

  /** Sizes it from a drag of its grip, which stays under the pointer: in the middle it widens both ways, else to the right */
  const resizeTo = (e: ReactPointerEvent<HTMLElement>) => {
    const [from, area, tabs, rows] = [
      resize.current,
      areaRef.current,
      tabsRef.current,
      bodyRef.current?.firstElementChild,
    ];
    if (from?.pointerId !== e.pointerId || area === null || tabs === null || !rows) return;
    const { scale } = from;
    const { gripPx } = dockConfig;
    const widest = (area.offsetWidth - gripPx - Math.max(from.left ?? 0, gripPx)) / zoom;
    const dx = e.clientX - from.x;
    // its own width, until dragged sideways
    const width =
      state.dockSize.width === null && Math.abs(dx) < dockConfig.dragPx
        ? null
        : Math.max(dockConfig.minWidth, Math.min(from.width + ((from.left === null ? 2 : 1) * dx) / scale, widest));
    const height = Math.max(dockConfig.minHeight, from.height + (e.clientY - from.y) / scale);
    const tallest = (tabs.getBoundingClientRect().height + rows.getBoundingClientRect().height) / scale;
    state.dockSize = { width, height: height < tallest ? height : null };
    if (from.left !== null && width !== null) state.dockX = from.left + (width * zoom - area.offsetWidth) / 2;
    place();
  };
  const setSize = (size: typeof state.dockSize) => {
    state.dockSize = size;
    getWorldStore(w.key).patch({ contextMenuSize: size, contextMenuX: state.dockX });
  };

  if (active === undefined) return null;
  return (
    <div
      ref={areaRef}
      // over the paused pill (`z-30`), under its own dropdowns
      className="pointer-events-none absolute inset-x-0 top-0 bottom-2 z-40 flex flex-col items-center"
    >
      {/* gives way before the dock does, as far as `dockTopPx`, so more of it stays in view */}
      <div
        ref={spacerRef}
        className="shrink-[1000000] basis-(--dock-y)"
        style={{ "--dock-y": `${state.dockY}px`, minHeight: `min(var(--dock-y), ${dockTopPx}px)` } as CSSProperties}
      />
      <div
        ref={boxRef}
        style={{ zoom, ...boxStyle(state, zoom) }}
        data-over={isOver(state.dockY) ? "" : undefined}
        className="group/dock relative flex max-h-(--dock-h) min-h-0 w-(--dock-w) flex-col will-change-transform"
      >
        <div
          ref={(el) => void (state.el = el)}
          className={cn(
            "pointer-events-auto flex min-h-0 cursor-grab select-none flex-col active:cursor-grabbing",
            "overflow-hidden rounded border border-white/15 bg-black/40 font-mono text-[11px] text-white",
            "transition-colors group-data-over/dock:bg-black/90", // else the hud-toasts show through
          )}
          onPointerDown={startDrag}
          onClickCapture={(e) => {
            if (press.current?.moved === true) return; // another finger's
            if (press.current?.moved === "done" && e.detail > 0) e.stopPropagation();
            press.current = null;
          }}
          onContextMenu={(e) => e.preventDefault()}
          // the World keeps the focus, and with it the keys
          onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
        >
          <div
            // sideways, a finger scrolls the tabs
            ref={tabsRef}
            className="flex shrink-0 touch-pan-x items-stretch"
          >
            <div className="flex min-w-0 flex-1 touch-pan-x overflow-x-auto [scrollbar-width:none]">
              {[...state.menus.values()].map(({ menuKey, target }) => {
                const chosen = menuKey === active.menuKey;
                return (
                  <div
                    key={menuKey}
                    ref={chosen ? tabRef : undefined}
                    className={cn(
                      "flex shrink-0 items-center border-white/15 border-r",
                      chosen ? "bg-white/15 text-white" : "text-white/50",
                    )}
                  >
                    <Tip content={"decorKey" in target ? target.decorKey : undefined}>
                      <Button
                        aria-expanded={chosen && state.folded === false}
                        className="max-w-[12ch] cursor-pointer truncate py-1.5 pl-2 hover:text-white"
                        onClick={() => state.choose(menuKey)}
                      >
                        {labelOf(target)}
                      </Button>
                    </Tip>
                    <Button
                      aria-label={`close ${labelOf(target)}`}
                      className="cursor-pointer px-2 py-1.5 text-white/50 hover:text-red-300"
                      onClick={() => state.close(menuKey)}
                    >
                      ✕
                    </Button>
                  </div>
                );
              })}
            </div>
            <AddNpc />
            {w.touchDevice === false && (
              <TipButton tip="float beside them" className={dockButtonClass} onClick={() => state.setDocked(false)}>
                <PictureInPictureIcon className="size-3.5" />
              </TipButton>
            )}
            <TipButton
              tip={state.folded ? "expand" : "collapse"}
              className={dockButtonClass}
              onClick={() => state.choose(active.menuKey)}
            >
              {state.folded ? <CaretDownIcon className="size-3.5" /> : <CaretUpIcon className="size-3.5" />}
            </TipButton>
          </div>
          <DockScroll bodyRef={bodyRef}>
            <Fold open={state.folded === false}>
              <Body key={active.menuKey} entry={active} version={active.version} />
            </Fold>
          </DockScroll>
        </div>
        {state.folded === false && (
          <TipButton
            tip="drag to resize, double click to reset"
            side="right"
            aria-label="resize"
            // mostly outside its corner, so it covers no row
            className={cn(
              "group/grip pointer-events-auto absolute cursor-nwse-resize touch-none",
              w.touchDevice ? "-right-6 -bottom-6 size-8" : "-right-3 -bottom-3 size-5",
            )}
            onPointerDown={(e) => {
              const [area, dock] = [areaRef.current, state.el];
              if (e.button !== 0 || resize.current !== null || area === null || dock === null) return;
              const areaRect = area.getBoundingClientRect();
              const scale = (zoom * areaRect.height) / area.offsetHeight;
              const { left, width, height } = dock.getBoundingClientRect();
              const { pointerId, clientX: x, clientY: y } = e;
              resize.current = {
                pointerId,
                x,
                y,
                left: state.dockX === 0 ? null : ((left - areaRect.left) * zoom) / scale,
                width: width / scale,
                height: height / scale,
                scale,
              };
              e.currentTarget.setPointerCapture(pointerId);
            }}
            onPointerMove={resizeTo}
            onLostPointerCapture={(e) => {
              if (resize.current?.pointerId !== e.pointerId) return;
              resize.current = null;
              setSize(state.dockSize);
            }}
            onMouseDown={(e) => e.preventDefault()} // the World keeps the focus
            onDoubleClick={() => {
              setSize(dockSize);
              state.update();
            }}
          >
            <span className="absolute top-0 left-0 size-3 rounded-br border-white/50 border-r-2 border-b-2 group-hover/grip:border-white" />
          </TipButton>
        )}
      </div>
    </div>
  );
}

/** The chosen menu's rows, rendered again only when it changes: see `touch` */
const Body = memo(function Body({ entry }: { entry: Entry; version: number }) {
  const w = useContext(WorldContext);
  const { menuKey, target } = entry;
  return (
    <div ref={(el) => void (entry.el = el)} className="flex flex-col items-start gap-1 p-1 [--menu-w:100%]">
      <PickMenuRows menuKey={menuKey} target={target} touch={() => w.pickMenu.touch(menuKey)} />
    </div>
  );
});

/** Opens a tab for another npc */
function AddNpc() {
  const w = useContext(WorldContext);
  /** Read as it opens, not on each render */
  const [npcKeys, setNpcKeys] = useState<string[]>([]);
  return (
    <BaseMenu.Root
      modal={false}
      onOpenChange={(open) => {
        if (open) setNpcKeys(Object.keys(w.n ?? {}).filter((npcKey) => w.pickMenu.isOpen({ npcKey }) === false));
      }}
    >
      <Tip content="add an npc">
        <BaseMenu.Trigger aria-label="add an npc" className={dockButtonClass}>
          <PlusIcon className="size-3.5" />
        </BaseMenu.Trigger>
      </Tip>
      <BaseMenu.Portal container={w.rootEl}>
        <BaseMenu.Positioner side="bottom" align="end" sideOffset={4} className="z-50">
          <BaseMenu.Popup
            style={{ zoom: dockZoomOf(w.touchDevice) }}
            className={cn(menuPopupClass, "max-h-60 overflow-y-auto")}
          >
            {npcKeys.length === 0 && <div className="px-3 py-1 text-white/50">no others</div>}
            {npcKeys.map((npcKey) => (
              <BaseMenu.Item key={npcKey} className={menuItemClass} onClick={() => w.pickMenu.open({ npcKey })}>
                {npcKey}
              </BaseMenu.Item>
            ))}
          </BaseMenu.Popup>
        </BaseMenu.Positioner>
      </BaseMenu.Portal>
    </BaseMenu.Root>
  );
}

const dockConfig = {
  /** The nearest the top or left it may be dragged */
  minPx: 4,
  /** The least it may be resized to */
  minWidth: 190,
  minHeight: 80,
  /** Let go this near the middle, it is centred */
  snapPx: 8,
  /** How far a press moves before it is a drag */
  dragPx: 4,
  width: 256,
  /** Until widened, clear of the World menu and speech on either side */
  sidePx: 53,
  /** Left clear on its right, to reach its grip */
  gripPx: 20,
};

/** What a press uses or scrolls, so never drags the dock */
const notBlank = "button, input, [role], [data-scroll-x], [data-slider]";

const dockButtonClass = cn(actionClass, "flex shrink-0 items-center rounded-none bg-transparent px-2");

/** Whether the dock covers the hud-toasts, at `y` */
const isOver = (y: number) => y < dockTopPx;

/** Whether it scrolls sideways */
const isWide = (el: null | undefined | Element) => !!el && el.scrollWidth > el.clientWidth;

/** The dock's place and size, kept in view, e.g. as the World narrows */
const boxStyle = ({ dockX, dockSize: { width, height } }: Pick<State, "dockX" | "dockSize">, zoom: number) => {
  const { minPx, gripPx, sidePx } = dockConfig;
  const px = (n: number) => `${n / zoom}px`;
  const spare = "(100% - var(--dock-w)) / 2";
  return {
    "--dock-w":
      width === null
        ? `min(${dockConfig.width}px, 100% - ${px(2 * sidePx)})`
        : `min(${width}px, 100% - ${px(2 * gripPx)})`,
    "--dock-h": height === null ? "100%" : `${height}px`,
    left: `clamp(${px(minPx)} - ${spare}, ${px(dockX)}, ${spare} - ${px(gripPx)})`,
  };
};

/** A drag of its grip: where it began, and the dock's size then */
type Resize = {
  pointerId: number;
  x: number;
  y: number;
  /** Its left edge, unless it is in the middle */
  left: null | number;
  width: number;
  height: number;
  /** Screen pixels to one within the dock, which is zoomed */
  scale: number;
};

type Press = {
  pointerId: number;
  /** Where it began */
  x: number;
  y: number;
  /** The dock from the middle then, and its top */
  from: Geom.VectJson;
  /** The same as it is dragged */
  to: Geom.VectJson;
  /** The furthest the dock may go */
  leftmost: number;
  rightmost: number;
  lowest: number;
  /** Screen pixels to one of the dock's */
  scale: number;
  moved: boolean | "done";
  /** Began on a blank part, not its tabs */
  blank: boolean;
  /** Sideways, it scrolls the tabs instead */
  scrolls: boolean;
};
