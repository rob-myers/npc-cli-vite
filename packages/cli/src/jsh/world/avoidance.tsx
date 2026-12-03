import { cn, tw } from "@npc-cli/util";
import { type ComponentType, createElement, useState, useSyncExternalStore } from "react";

/**
 * Shows `part`, one command's pane, in the World's **avoidance** SkipNet window, mounting it if need be.
 * Each command adds its own whilst on, e.g. jsh `sidestep`, `separate`
 */
export function addAvoidance(w: JshCli.WorldState, part: AvoidancePart) {
  const store = storeOf(w);
  store.set(order.flatMap((key) => (key === part.key ? [part] : store.parts.filter((x) => x.key === key))));
  // its Component is the same each time, so the window stays mounted: only its tabs change
  w.skipNet?.add({ key: avoidanceKey, title: "avoidance", Component: store.Component });
}

/** Takes `key`'s pane out of the avoidance window, removing the window once none is left */
export function removeAvoidance(w: JshCli.WorldState, key: AvoidancePart["key"]) {
  const store = storeOf(w);
  store.set(store.parts.filter((x) => x.key !== key));
  if (store.parts.length === 0) w.skipNet?.remove(avoidanceKey);
}

/** The World's panes shown, which its window subscribes to */
function storeOf(w: JshCli.WorldState) {
  let store = byWorld.get(w);
  if (store !== undefined) return store;
  const listeners = new Set<() => void>();
  const s: Store = {
    parts: [],
    set(parts) {
      s.parts = parts;
      for (const fn of listeners) fn();
    },
    subscribe(fn) {
      listeners.add(fn);
      return () => void listeners.delete(fn);
    },
    Component: () => createElement(AvoidancePane, { store: s }),
  };
  byWorld.set(w, (store = s));
  return store;
}

/** A tab per command on, each showing its own pane */
function AvoidancePane({ store }: { store: Store }) {
  const parts = useSyncExternalStore(store.subscribe, () => store.parts);
  const [tab, setTab] = useState(lastTab);
  const part = parts.find((x) => x.key === tab) ?? parts[0];
  if (part === undefined) return null;
  return (
    <div className={paneClass}>
      <div className={tabsClass} role="tablist">
        {parts.map(({ key, title }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={key === part.key}
            className={cn(tabClass, key === part.key && tabOnClass)}
            title={`debug: ${title}`}
            onClick={() => setTab((lastTab = key))}
          >
            {key}
          </button>
        ))}
      </div>
      <part.Component />
    </div>
  );
}

/** One command's pane in the avoidance window */
export type AvoidancePart = { key: "sidestep" | "separate"; title: string; Component: ComponentType };

/** A World's panes shown, replaced as a whole on each change, so a snapshot is stable */
type Store = {
  parts: AvoidancePart[];
  set(parts: AvoidancePart[]): void;
  subscribe(onChange: () => void): () => void;
  /** The avoidance item's, one per World */
  Component: ComponentType;
};

/** By World, the panes shown, so each command adds or removes its own */
const byWorld = new WeakMap<JshCli.WorldState, Store>();
/** The SkipNet item's key, as an article's `<Item itemKey="avoidance" />` takes it */
const avoidanceKey = "avoidance";
const order: AvoidancePart["key"][] = ["sidestep", "separate"];
/** The tab last chosen, kept across remounts */
let lastTab: string = order[0];

const paneClass = tw("flex flex-col gap-2");
const tabsClass = tw("flex gap-1 border-b border-mac-edge px-1 font-mono text-xs");
const tabClass = tw("cursor-pointer rounded-t px-2 py-0.5 text-mac-muted hover:text-mac-text");
const tabOnClass = tw("bg-mac-text/[0.07] text-mac-text");
