import { tw } from "@npc-cli/util";

/** A SkipNet pane jsh mounts, e.g. `sidestep`'s or `separate`'s: boxes in a column, in SkipNet's greys */
export const rootClass = tw(
  "flex flex-col gap-3 w-full max-w-60 p-1 font-mono text-xs text-mac-text @sm:max-w-[34rem]",
);
export const sectionClass = tw("flex flex-col gap-1.5");
export const boxClass = tw("flex flex-col gap-1.5 rounded border border-mac-edge p-1.5");
export const headingClass = tw(
  "flex items-center gap-1 pb-0.5 border-b border-mac-edge text-left text-[10px] uppercase tracking-widest text-mac-muted",
);
export const gridClass = tw("grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 pl-3 mb-1");
export const labelClass = tw("text-mac-muted");
export const pickerClass = tw("justify-self-end border-mac-edge bg-mac-window text-mac-text hover:bg-mac-select/15");
/** As SkipNet's title pickers' popups */
export const pickerPopupClass = tw(
  "font-mono rounded-none! border-mac-edge! bg-mac-window! text-mac-text! [&_[data-selected]]:font-bold [&_[data-highlighted]]:bg-mac-select/15!",
);
export const inputClass = tw(
  "w-12 rounded border border-mac-edge bg-mac-window px-1 text-right text-mac-text outline-none focus:border-mac-select [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none",
);
