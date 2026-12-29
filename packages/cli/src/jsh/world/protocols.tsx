import { cn, tw } from "@npc-cli/util";
import { type ComponentType, createElement, useState, useSyncExternalStore } from "react";

/**
 * Shows `part`, one command's pane, in the World's **protocols** SkipNet window, mounting it if need be.
 * Each command adds its own whilst on, e.g. jsh `sidestep`, `trauma`
 */
export function addProtocol(w: JshCli.WorldState, part: ProtocolPart) {
  const store = storeOf(w);
  store.set(order.flatMap((key) => (key === part.key ? [part] : store.parts.filter((x) => x.key === key))));
  // its Component is the same each time, so the window stays mounted: only its tabs change
  w.skipNet?.add({ key: protocolsKey, title: "protocols", Component: store.Component });
}

/** Takes `key`'s pane out of the window, removing the window once none is left */
export function removeProtocol(w: JshCli.WorldState, key: ProtocolPart["key"]) {
  const store = storeOf(w);
  store.set(store.parts.filter((x) => x.key !== key));
  if (store.parts.length === 0) w.skipNet?.remove(protocolsKey);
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
    Component: () => createElement(ProtocolsPane, { store: s }),
  };
  byWorld.set(w, (store = s));
  return store;
}

/** A tab per command on, each showing its own pane */
function ProtocolsPane({ store }: { store: Store }) {
  const parts = useSyncExternalStore(store.subscribe, () => store.parts);
  const [tab, setTab] = useState(lastTab);
  /** Remounts a pane reset, so its inputs show the defaults */
  const [resets, setResets] = useState(0);
  /** The tab whose reset awaits a second press */
  const [asked, setAsked] = useState<string | null>(null);
  const part = parts.find((x) => x.key === tab) ?? parts[0];
  if (part === undefined) return null;
  const confirming = asked === part.key;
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
            title={title}
            onClick={() => {
              setTab((lastTab = key));
              setAsked(null);
            }}
          >
            {key}
          </button>
        ))}
      </div>
      <part.Component key={`${part.key} ${resets}`} />
      <button
        type="button"
        className={cn(resetClass, confirming && resetAskedClass)}
        title={confirming ? "press again to reset" : "back to defaults"}
        onBlur={() => setAsked(null)}
        onClick={() => {
          if (!confirming) return setAsked(part.key);
          part.reset();
          setAsked(null);
          setResets((n) => n + 1);
        }}
      >
        {`reset ${part.key}`}
      </button>
    </div>
  );
}

/** One command's pane in the window */
export type ProtocolPart = {
  key: (typeof order)[number];
  title: string;
  Component: ComponentType;
  /** Puts its settings back to the defaults */
  reset(): void;
};

/** A World's panes shown, replaced as a whole on each change, so a snapshot is stable */
type Store = {
  parts: ProtocolPart[];
  set(parts: ProtocolPart[]): void;
  subscribe(onChange: () => void): () => void;
  /** The item's, one per World */
  Component: ComponentType;
};

/** By World, the panes shown, so each command adds or removes its own */
const byWorld = new WeakMap<JshCli.WorldState, Store>();
/** The SkipNet item's key, as an article's `<Item itemKey="protocols" />` takes it */
const protocolsKey = "protocols";
const order = ["sidestep", "separate", "dodgem", "trauma"] as const;
/** The tab last chosen, kept across remounts */
let lastTab: string = order[0];

const paneClass = tw("flex flex-col gap-2");
const tabsClass = tw("flex flex-wrap gap-x-1 border-b border-mac-edge px-1 font-mono text-xs");
const tabClass = tw("cursor-pointer rounded-t px-2 py-0.5 text-mac-muted hover:text-mac-text");
const tabOnClass = tw("bg-mac-text/[0.07] text-mac-text");
const resetClass = tw(
  "mx-1 mb-1 cursor-pointer self-end rounded border border-mac-edge px-2 py-0.5 font-mono text-xs text-mac-muted hover:bg-mac-select/15 hover:text-mac-text",
);
const resetAskedClass = tw("text-red-500 hover:text-red-500 dark:text-red-300 dark:hover:text-red-300");
