import { tw } from "@npc-cli/util";
import type { PickMenuTarget } from "../components/PickMenu";

/** What a menu is called, e.g. on its tab */
export const labelOf = (target: PickMenuTarget) =>
  "npcKey" in target ? target.npcKey : "decorKey" in target ? target.decorKey : target.gdKey;

/** The docked menus are larger than the floating ones, more so under a finger */
export const dockZoomOf = (touch: boolean) => (touch ? 1.35 : 1.2);

/** A row of a menu's dropdown */
export const menuItemClass = tw(
  "flex cursor-pointer items-center px-3 py-1 outline-none data-highlighted:bg-white/10 data-disabled:cursor-default data-disabled:opacity-40",
);

/** A menu's dropdown */
export const menuPopupClass = tw(
  "pointer-events-auto select-none rounded border border-white/20 bg-black/80 py-1 font-mono text-[11px] text-white shadow-lg outline-none",
);
