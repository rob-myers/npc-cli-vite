import { cn } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { type ComponentProps, useContext } from "react";
import { dockZoomOf } from "../service/pick-menu";
import { dropdownContainer, isWorldPress } from "./pick-dropdown";
import { WorldContext } from "./world-context";

/** A picker in a menu. It stays open as one is chosen or the World is pressed, so several may be tried */
export default function MenuPicker<T extends string>({
  menuKey,
  className,
  ...props
}: Omit<
  ComponentProps<typeof Picker<T>>,
  "popupClassName" | "staysOpen" | "container" | "movesWithContainer" | "popupZoom"
> & { menuKey: string }) {
  const w = useContext(WorldContext);
  const { docked } = w.pickMenu;
  return (
    <Picker
      {...props}
      className={cn("pointer-events-auto border-white/20 bg-black/60 text-white", className)}
      popupClassName="font-mono"
      container={() => dropdownContainer(w, menuKey)}
      movesWithContainer={docked === false}
      popupZoom={docked ? dockZoomOf(w.touchDevice) : undefined}
      staysOpen={(details) => details.reason === "item-press" || isWorldPress(w, details)}
    />
  );
}
