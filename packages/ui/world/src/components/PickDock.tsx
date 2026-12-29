import { Menu as BaseMenu } from "@base-ui/react/menu";
import { cn, Tip } from "@npc-cli/util";
import { CaretDownIcon, CaretUpIcon, PictureInPictureIcon, PlusIcon } from "@phosphor-icons/react";
import { memo, useContext, useEffect, useRef, useState } from "react";
import { actionClass } from "../service/overlay";
import { dockZoomOf, labelOf, menuItemClass, menuPopupClass } from "../service/pick-menu";
import Fold from "./Fold";
import type { Entry } from "./PickMenu";
import PickMenuRows, { Button, NpcTools, TipButton } from "./PickMenuRows";
import { WorldContext } from "./world-context";

/**
 * The open menus docked under the hud-toasts: a tab each, the chosen one's rows below.
 * The caret, or a press of the chosen tab, folds it up to its tabs
 */
export default function PickDock() {
  const w = useContext(WorldContext);
  const state = w.pickMenu;
  const active = state.getActive();
  const zoom = dockZoomOf(w.touchDevice);
  const tabRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    void tabRef.current?.scrollIntoView({ block: "nearest", inline: "nearest" }); // a promise in newer browsers
  }, [active?.menuKey]);

  if (active === undefined) return null;
  return (
    <div
      ref={(el) => void (state.el = el)}
      style={{
        zoom,
        top: dockConfig.topPx / zoom,
        maxWidth: `calc(100% - ${(2 * dockConfig.sidePx) / zoom}px)`,
        maxHeight: `calc(100% - ${(dockConfig.topPx + 8) / zoom}px)`,
      }}
      className={cn(
        // over the paused pill (`z-30`), under its own dropdowns
        "pointer-events-auto absolute inset-x-0 z-40 mx-auto flex w-64 select-none flex-col",
        "overflow-hidden rounded border border-white/15 bg-black/40 font-mono text-[11px] text-white",
      )}
      onContextMenu={(e) => e.preventDefault()}
      // the World keeps the focus, and with it the keys
      onMouseDown={(e) => e.target instanceof HTMLInputElement || e.preventDefault()}
    >
      <div className="flex shrink-0 items-stretch">
        <div className="flex min-w-0 flex-1 overflow-x-auto [scrollbar-width:none]">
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
                <Button
                  aria-expanded={chosen && state.folded === false}
                  className="max-w-[12ch] cursor-pointer truncate py-1.5 pl-2 hover:text-white"
                  onClick={() => state.choose(menuKey)}
                >
                  {labelOf(target)}
                </Button>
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
  );
}

/** The chosen menu's rows, rendered again only when it changes: see `touch` */
const Body = memo(function Body({ entry }: { entry: Entry; version: number }) {
  const w = useContext(WorldContext);
  const { menuKey, target } = entry;
  const npcKey = "npcKey" in target ? target.npcKey : undefined;
  return (
    <div ref={(el) => void (entry.el = el)} className="flex flex-col items-start gap-1 p-1">
      {npcKey !== undefined && (
        <div className="flex items-center gap-1 self-stretch">
          <span className="min-w-0 flex-1 truncate px-1 text-white/50">{w.npc.npcToRoom.get(npcKey)?.grKey}</span>
          <NpcTools npcKey={npcKey} />
        </div>
      )}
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
  /** Under both lines of hud-toasts */
  topPx: 72,
  /** Clear of the World menu and speech, on either side */
  sidePx: 53,
};

const dockButtonClass = cn(actionClass, "flex shrink-0 items-center rounded-none bg-transparent px-2");
