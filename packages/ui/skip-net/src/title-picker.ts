import { tw } from "@npc-cli/util";

/** A small picker in a title bar, in SkipNet's greys over `Picker`'s own. Hovered, it is faintly tinted */
export const titlePickerClass = tw(
  "h-3.5 py-0 rounded-none border-0 bg-mac-title text-mac-text text-[11px] leading-none [&_svg]:text-current hover:bg-mac-select/15 data-popup-open:bg-mac-select/15",
);

/** A title bar picker's popup, in SkipNet's greys over `Picker`'s own, its scrollbar thin and faint */
export const titlePickerPopupClass = tw(
  "scrollbar-thin [--color-scrollbar:rgb(128_128_128/0.25)] rounded-none! border-mac-edge! bg-mac-window! text-mac-text! [&_[data-selected]]:text-mac-text! [&_[data-selected]]:font-bold [&_[data-highlighted]]:bg-mac-select/15!",
);
