import type { State as WorldState } from "./World";

/** Where a menu's dropdowns mount: inside a floating menu, so they move with it. The dock would clip them */
export function dropdownContainer(w: WorldState, menuKey: string) {
  const { docked, menus } = w.pickMenu;
  return (docked ? null : menus.get(menuKey)?.el) ?? w.rootEl;
}

/** Whether a dropdown would close by the World being pressed, or taking the focus */
export function isWorldPress(w: WorldState, { reason, event }: { reason: string; event: Event }) {
  if (worldReasons.has(reason) === false) return false;
  const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
  return target instanceof Node && w.view.canvas?.closest("[tabindex]")?.contains(target) === true;
}

/** `cancel-open` is the first lift of a finger after a tap opened it */
const worldReasons = new Set(["outside-press", "focus-out", "cancel-open"]);
