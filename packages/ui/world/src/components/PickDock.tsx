import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cn, Tip } from "@npc-cli/util";
import { CaretDownIcon, CaretUpIcon, PictureInPictureIcon, PlusIcon } from "@phosphor-icons/react";
import { type CSSProperties, memo, useContext, useEffect, useRef, useState } from "react";
import { actionClass } from "../service/overlay";
import { dockZoomOf, labelOf, menuItemClass, menuPopupClass } from "../service/pick-menu";
import { dockTopPx, getWorldStore } from "../service/storage";
import Fold from "./Fold";
import type { Entry } from "./PickMenu";
import PickMenuRows, { Button, TipButton } from "./PickMenuRows";
import { WorldContext } from "./world-context";

/**
 * The open menus docked under the hud-toasts: a tab each, the chosen one's rows below.
 * The caret, or a press of the chosen tab, folds it up to its tabs. Its tab row drags it up or down
 */
export default function PickDock() {
  const w = useContext(WorldContext);
  const state = w.pickMenu;
  const active = state.getActive();
  const zoom = dockZoomOf(w.touchDevice);
  const tabRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const spacerRef = useRef<HTMLDivElement>(null);
  /** The press on the tab row, a drag once it has `moved`. Kept when done, to swallow its click */
  const press = useRef<null | Press>(null);

  useEffect(() => {
    void tabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); // a promise in newer browsers
  }, [active?.menuKey]);

  const dragTo = (e: PointerEvent) => {
    const { current: drag } = press;
    if (drag === null || drag.moved === "done") return;
    const dy = e.clientY - drag.y;
    if (drag.moved === false) {
      if (Math.abs(dy) < dockConfig.dragPx) return;
      drag.moved = true;
      drag.row.setPointerCapture(e.pointerId);
    }
    state.dockY = Math.max(dockConfig.minPx, Math.min(drag.from + dy / drag.scale, drag.lowest));
    areaRef.current?.style.setProperty("--dock-y", `${state.dockY}px`);
  };
  const endDrag = () => {
    window.removeEventListener("pointermove", dragTo);
    if (press.current?.moved !== true) return void (press.current = null);
    press.current.moved = "done";
    getWorldStore(w.key).patch({ contextMenuY: state.dockY });
  };

  if (active === undefined) return null;
  return (
    <div
      ref={areaRef}
      style={{ "--dock-y": `${state.dockY}px` } as CSSProperties}
      // over the paused pill (`z-30`), under its own dropdowns
      className="pointer-events-none absolute inset-x-0 top-0 bottom-2 z-40 flex flex-col items-center"
    >
      {/* gives way as the dock grows, so all of it stays in view */}
      <div ref={spacerRef} className="shrink basis-(--dock-y)" style={{ minHeight: dockMinTop }} />
      <div
        ref={(el) => void (state.el = el)}
        style={{
          zoom,
          maxWidth: `calc(100% - ${(2 * dockConfig.sidePx) / zoom}px)`,
          maxHeight: `calc(100% - ${dockMinTop} / ${zoom})`,
        }}
        className={cn(
          "pointer-events-auto flex w-64 shrink-0 select-none flex-col",
          "overflow-hidden rounded border border-white/15 bg-black/40 font-mono text-[11px] text-white",
        )}
        onContextMenu={(e) => e.preventDefault()}
        // the World keeps the focus, and with it the keys
        onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
      >
        <div
          // sideways, a finger scrolls the tabs
          className="flex shrink-0 cursor-grab touch-pan-x items-stretch active:cursor-grabbing"
          onPointerDown={(e) => {
            press.current = null;
            if (e.button !== 0 || e.isPrimary === false) return;
            if ((e.target as Element).closest("[aria-haspopup]") !== null) return; // opens as it is pressed
            const [area, dock] = [areaRef.current, state.el];
            if (area === null || dock === null) return;
            const scale = area.getBoundingClientRect().height / area.offsetHeight; // the page may be zoomed
            press.current = {
              y: e.clientY,
              from: spacerRef.current?.offsetHeight ?? 0,
              lowest: area.offsetHeight - dock.getBoundingClientRect().height / scale,
              scale,
              moved: false,
              row: e.currentTarget,
            };
            // over the window: a fast mouse leaves the row before it is a drag
            window.addEventListener("pointermove", dragTo);
            window.addEventListener("pointerup", endDrag, { once: true });
            window.addEventListener("pointercancel", endDrag, { once: true });
          }}
          onClickCapture={(e) => {
            if (press.current?.moved === "done" && e.detail > 0) e.stopPropagation();
            press.current = null;
          }}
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
          <TipButton tip="float beside them" className={dockButtonClass} onClick={() => state.setDocked(false)}>
            <PictureInPictureIcon className="size-3.5" />
          </TipButton>
          <TipButton
            tip={state.folded ? "expand" : "collapse"}
            className={dockButtonClass}
            onClick={() => state.choose(active.menuKey)}
          >
            {state.folded ? <CaretDownIcon className="size-3.5" /> : <CaretUpIcon className="size-3.5" />}
          </TipButton>
        </div>
        <div className="min-h-0 overflow-y-auto overscroll-contain [scrollbar-width:none]">
          <Fold open={state.folded === false}>
            <Body key={active.menuKey} entry={active} version={active.version} />
          </Fold>
        </div>
      </div>
    </div>
  );
}

/** The chosen menu's rows, rendered again only when it changes: see `touch` */
const Body = memo(function Body({ entry }: { entry: Entry; version: number }) {
  const w = useContext(WorldContext);
  const { menuKey, target } = entry;
  return (
    <div ref={(el) => void (entry.el = el)} className="flex flex-col items-start gap-1 p-1">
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
  /** The nearest the top it may be dragged */
  minPx: 4,
  /** How far a press moves before it is a drag */
  dragPx: 4,
  /** Clear of the World menu and speech, on either side */
  sidePx: 53,
};

/** Grown past the bottom, the dock moves up as far as this */
const dockMinTop = `min(var(--dock-y), ${dockTopPx}px)`;

const dockButtonClass = cn(actionClass, "flex shrink-0 items-center rounded-none bg-transparent px-2");

type Press = {
  /** Where it began, and the dock's top then */
  y: number;
  from: number;
  /** The furthest down the dock may go */
  lowest: number;
  /** Screen pixels to one of the dock's */
  scale: number;
  moved: boolean | "done";
  row: HTMLElement;
};
