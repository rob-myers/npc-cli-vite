import { AlertDialog } from "@base-ui/react/alert-dialog";
import { Menu } from "@base-ui/react/menu";
import { Menubar } from "@base-ui/react/menubar";
import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { FlashlightIcon, MonitorIcon, SquaresFourIcon, TrashIcon } from "@phosphor-icons/react";
import type React from "react";
import { type ReactNode, useContext } from "react";
import { SkipNetContext, type State } from "../context";
import { frontOf } from "./windows";

/**
 * SkipNet's toolbar: Show All, Show Desktop, distraction-free, Clear, and the ◆ menu, portalled into SkipNet.
 * It drags along its edge, as GlobalMenu does along its own.
 */
export function Toolbar() {
  const state = useContext(SkipNetContext);
  const { windows, worldKey } = state.meta;
  const front = frontOf(windows);
  /** Distraction-free has nothing to show: no front window, or it is folded */
  const frontFolded = front === undefined || front.shadedH !== undefined;

  const bar = useStateRef(
    (): ToolbarState => ({
      dragged: false,
      el: null,
      menuOpen: false,

      onClickCapture(e) {
        if (bar.dragged === false) return;
        bar.dragged = false;
        e.preventDefault();
        e.stopPropagation();
      },
      onPointerDown(e) {
        bar.dragged = false;
        const [el, root] = [bar.el, state.rootEl];
        if (e.button !== 0 || el === null || root === null) return;
        const free = root.getBoundingClientRect().width - 2 * edgePx - el.getBoundingClientRect().width;
        const [startX, from] = [e.clientX, toolbarAtOf(state)];
        let at = from;
        const onMove = (e: PointerEvent) => {
          const dx = e.clientX - startX;
          if (bar.dragged === false && Math.abs(dx) < dragThresholdPx) return;
          if (bar.dragged === false) bar.set({ dragged: true, menuOpen: false });
          at = free > 0 ? Math.min(Math.max(from + dx / free, 0), 1) : from;
          Object.assign(el.style, placeOf(at));
        };
        const onUp = () => {
          window.removeEventListener("pointermove", onMove);
          window.removeEventListener("pointerup", onUp);
          window.removeEventListener("pointercancel", onUp);
          if (bar.dragged) state.setToolbarAt(at);
        };
        window.addEventListener("pointermove", onMove);
        window.addEventListener("pointerup", onUp);
        window.addEventListener("pointercancel", onUp);
      },
      setMenuOpen(menuOpen) {
        if (bar.dragged === false || menuOpen === false) bar.set({ menuOpen });
      },
    }),
  );

  return (
    <>
      <Menubar
        ref={bar.ref("el")}
        className={cn(toolbarClass, state.narrow ? stackedClass : "top-1")}
        style={placeOf(toolbarAtOf(state))}
        onPointerDown={bar.onPointerDown}
        onClickCapture={bar.onClickCapture}
      >
        {!state.narrow && (
          <Tip content="show all windows (`), Escape ends it" side="bottom">
            <button
              type="button"
              className={cn(barButtonClass, state.showAll && "bg-mac-select text-mac-on-select")}
              disabled={windows.length === 0}
              onClick={() => state.toggleShowAll()}
            >
              <SquaresFourIcon weight="bold" className="size-4" />
            </button>
          </Tip>
        )}
        <Tip content="show desktop: hides every window. Escape ends it" side={state.narrow ? "top" : "bottom"}>
          <button
            type="button"
            className={cn(barButtonClass, state.showDesktop && "bg-mac-select text-mac-on-select")}
            disabled={windows.length === 0}
            onClick={() => state.toggleShowDesktop()}
          >
            <MonitorIcon weight="bold" className="size-4" />
          </button>
        </Tip>
        <Tip
          content="distraction-free: dims all but the front window. Escape, or a press on the desk, ends it"
          side="bottom"
        >
          <button
            type="button"
            className={cn(barButtonClass, state.distractionFree && "bg-mac-select text-mac-on-select")}
            disabled={frontFolded}
            onClick={() => state.toggleDistractionFree()}
          >
            <FlashlightIcon weight="bold" className="size-4" />
          </button>
        </Tip>
        {/* asks first, in a classic alert box */}
        <Tip content="clear the desktop" side="bottom">
          <button
            type="button"
            className={barButtonClass}
            disabled={windows.length === 0}
            onClick={() => state.setClearAsked(true)}
          >
            <TrashIcon weight="bold" className="size-4" />
          </button>
        </Tip>
        <BarMenu label="◆" open={bar.menuOpen} side={state.narrow ? "top" : "bottom"} onOpenChange={bar.setMenuOpen}>
          <Menu.Item className={itemClass} disabled>
            SkipNet · {worldKey}
          </Menu.Item>
        </BarMenu>
      </Menubar>
      <ClearAlert />
    </>
  );
}

function BarMenu({
  children,
  label,
  side,
  ...root
}: Pick<Menu.Root.Props, "open" | "onOpenChange"> & { children: ReactNode; label: string; side: "top" | "bottom" }) {
  const state = useContext(SkipNetContext);
  return (
    <Menu.Root {...root}>
      <Menu.Trigger className="px-2.5 text-sm font-bold cursor-default outline-none data-popup-open:bg-mac-select data-popup-open:text-mac-on-select">
        {label}
      </Menu.Trigger>
      <Menu.Portal container={state.rootEl}>
        <Menu.Positioner className="z-3000" positionMethod="absolute" side={side} align="end" sideOffset={2}>
          <Menu.Popup className="min-w-40 py-0.5 bg-mac-window text-mac-text text-xs border border-mac-edge shadow-[1px_1px_0_var(--color-mac-shadow)] outline-none">
            {children}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

/** A classic alert box, asking before every window closes */
function ClearAlert() {
  const state = useContext(SkipNetContext);
  return (
    <AlertDialog.Root open={state.clearAsked} onOpenChange={(open) => state.setClearAsked(open)}>
      <AlertDialog.Portal container={state.rootEl}>
        <AlertDialog.Backdrop className="absolute inset-0 z-3000 bg-black/20" />
        <AlertDialog.Popup className="absolute z-3001 left-1/2 top-12 -translate-x-1/2 w-72 p-0.75 bg-mac-window text-mac-text text-xs border border-mac-edge shadow-[2px_2px_0_var(--color-mac-shadow)] outline-none">
          <div className="flex flex-col gap-3 p-3 border-2 border-mac-edge">
            <AlertDialog.Title className="font-bold">Clear the desktop?</AlertDialog.Title>
            <AlertDialog.Description>Every window closes. Their sessions keep running.</AlertDialog.Description>
            <div className="flex justify-end gap-3">
              <AlertDialog.Close className={alertButtonClass}>Cancel</AlertDialog.Close>
              <button
                type="button"
                className={cn(alertButtonClass, "outline-2 outline-offset-1 outline-mac-edge")}
                onClick={state.clear}
              >
                Clear
              </button>
            </div>
          </div>
        </AlertDialog.Popup>
      </AlertDialog.Portal>
    </AlertDialog.Root>
  );
}

type ToolbarState = {
  /** The last press dragged it, so its click is dropped */
  dragged: boolean;
  el: null | HTMLDivElement;
  /** The ◆ menu is open */
  menuOpen: boolean;
  onClickCapture(e: React.MouseEvent): void;
  /** Drags it along its edge once moved `dragThresholdPx`, saving its place on release */
  onPointerDown(e: React.PointerEvent): void;
  setMenuOpen(menuOpen: boolean): void;
};

/** Its saved place along its edge, else top-right, or centred when stacked */
function toolbarAtOf({ meta, narrow }: State) {
  return narrow ? (meta.toolbarAt?.stack ?? 0.5) : (meta.toolbarAt?.desk ?? 1);
}

/** At `at` of the free span between its edge margins, so it keeps its place as SkipNet resizes */
function placeOf(at: number) {
  return { left: `calc(${edgePx}px + ${at} * (100% - ${2 * edgePx}px))`, transform: `translateX(${-100 * at}%)` };
}

/** Its margin from SkipNet's sides */
const edgePx = 4;
/** How far a press moves before it drags, as GlobalMenu's */
const dragThresholdPx = 3;

/** Floats over the desk's top, above every window. Stacked, in the last bar: see `stackedClass` */
const toolbarClass = tw(
  "absolute z-2000 flex items-stretch h-7 bg-mac-window text-mac-text border border-mac-edge shadow-[1px_1px_0_var(--color-mac-shadow)] select-none touch-none",
);
/** Stacked, in the last bar, often folded. A mouse's bar is shorter */
const stackedClass = isTouchDevice() ? "bottom-[9px]" : "bottom-px h-6";

/** A toolbar button: Show All, as macOS's Mission Control, or Clear */
const barButtonClass = tw(
  "px-2.5 grid place-items-center cursor-pointer outline-none disabled:text-mac-muted disabled:cursor-default",
);

const itemClass = tw(
  "flex items-center gap-1 px-3 py-0.5 cursor-default outline-none data-highlighted:bg-mac-select data-highlighted:text-mac-on-select data-disabled:text-mac-muted",
);
const alertButtonClass = tw(
  "min-w-16 px-3 py-0.5 rounded-full border border-mac-edge bg-mac-window cursor-pointer active:bg-mac-select active:text-mac-on-select",
);
