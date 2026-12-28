import type { UseStateRef } from "@npc-cli/util";
import { createContext } from "react";
import type { SkipNetContent, SkipNetUiMeta, SkipNetWindow } from "./schema";

export type State = {
  /** What jsh mounted on our World */
  items: JshCli.SkipNetItem[];
  meta: SkipNetUiMeta;
  /** The panel is narrower than `narrowPx`, so its left column is an overlay */
  narrow: boolean;
  rootEl: null | HTMLDivElement;
  /** Shows its tab */
  bringToFront(id: string): void;
  close(id: string): void;
  /** Opens a tab, else shows the one it has */
  open(content: SkipNetContent): void;
  /** Patches how the columns are left */
  setColumns(patch: SkipNetUiMeta["columns"]): void;
  /** Its root's ref, returning its cleanup */
  setupRoot(el: null | HTMLDivElement): void | (() => void);
  setWindow(id: string, patch: Partial<SkipNetWindow>): void;
  setWindows(windows: SkipNetWindow[]): void;
};

export const SkipNetContext = createContext<UseStateRef<State>>(null as never);

/** A place in the bar above its document, e.g. for its session picker */
export const TitleSlotContext = createContext<null | HTMLElement>(null);
