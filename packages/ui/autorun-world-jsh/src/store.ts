import { sessionApi } from "@npc-cli/cli";
import { useMemo } from "react";
import { create } from "zustand";
import { createJSONStorage, persist } from "zustand/middleware";
import { defaultEntries, defaultIds } from "./defaults";

/** A command to run in a tty before its World first plays */
export type AutorunEntry = {
  /** The SkipNet example it came from, e.g. `npc-controls#abc/0` */
  id: string;
  articleKey: string;
  /** Unset, e.g. for a default, it runs in its World's first tty */
  sessionKey?: `tty-${number}`;
  /** A copy, so it still runs after its article changes */
  src: string;
  /** Its comment lines, joined */
  comment: string;
};

/** A World's autorun. Read from `useAutorun` or `autorunApi.entries`, its `entries` include the defaults */
export type WorldAutorun = {
  /** Whether the World runs its commands on load */
  autorun: boolean;
  /** Those toggled on, in that order */
  entries: AutorunEntry[];
  /** The defaults toggled off */
  off?: string[];
  /** Each command's replacements by its id, applied as it runs, e.g. `{ rob: "sue" }`. A SkipNet fence sets them */
  subs?: Record<string, Record<string, string>>;
};

type AutorunState = { byWorld: Record<string, WorldAutorun> };

/** Saved as `jsh-prelude` before the package was renamed: carried over once */
const legacy = localStorage.getItem("jsh-prelude");
if (legacy !== null) {
  if (localStorage.getItem("autorun-world-jsh") === null) localStorage.setItem("autorun-world-jsh", legacy);
  localStorage.removeItem("jsh-prelude");
}

export const autorunStore = create<AutorunState>()(
  persist((): AutorunState => ({ byWorld: {} }), {
    name: "autorun-world-jsh",
    storage: createJSONStorage(() => localStorage),
  }),
);

export const autorunApi = {
  /** What runs: the defaults not toggled off, then those toggled on */
  entries(worldKey: string): AutorunEntry[] {
    return withDefaults(autorunApi.get(worldKey));
  },
  /** As saved, without the defaults */
  get(worldKey: string): WorldAutorun {
    return autorunStore.getState().byWorld[worldKey] ?? emptyAutorun;
  },
  patch(worldKey: string, part: Partial<WorldAutorun>) {
    autorunStore.setState(({ byWorld }) => ({
      byWorld: { ...byWorld, [worldKey]: { ...autorunApi.get(worldKey), ...part } },
    }));
  },
  /** Stops it running, a default by turning it off, forgetting its replacements and saved ptag overrides */
  remove(worldKey: string, id: string) {
    const { entries, off = [] } = autorunApi.get(worldKey);
    const subs = subsWith(worldKey, id, {});
    sessionApi.forgetPtagsStorage(ptagsStorageKeyOf(worldKey, id));
    defaultIds.has(id)
      ? autorunApi.patch(worldKey, { off: [...off.filter((x) => defaultIds.has(x)), id], subs })
      : autorunApi.patch(worldKey, { entries: entries.filter((x) => x.id !== id), subs });
  },
  setAutorun(worldKey: string, autorun: boolean) {
    autorunApi.patch(worldKey, { autorun });
  },
  /** Sets the command's replacements, or forgets them if none */
  setSubs(worldKey: string, id: string, subs: Record<string, string>) {
    autorunApi.patch(worldKey, { subs: subsWith(worldKey, id, subs) });
  },
  /** Removes it if it runs, else adds it, a default by no longer turning it off. Its replacements go with it */
  toggle(worldKey: string, entry: AutorunEntry, subs: Record<string, string> = {}) {
    if (autorunApi.entries(worldKey).some((x) => x.id === entry.id)) {
      return autorunApi.remove(worldKey, entry.id);
    }
    const { entries, off = [] } = autorunApi.get(worldKey);
    const withSubs = subsWith(worldKey, entry.id, subs);
    defaultIds.has(entry.id)
      ? autorunApi.patch(worldKey, { off: off.filter((x) => x !== entry.id), subs: withSubs })
      : autorunApi.patch(worldKey, { entries: [...entries, entry], subs: withSubs });
  },
};

/** Where an entry's process group saves its ptag overrides — see `ProcessTag.ptagsStorageKey` */
export function ptagsStorageKeyOf(worldKey: string, id: string) {
  return `autorun-ptags:${worldKey}:${id}`;
}

/** The World's replacements with `id`'s set to `subs`, or forgotten if none, so one patch saves both */
function subsWith(worldKey: string, id: string, subs: Record<string, string>) {
  const { [id]: _, ...rest } = autorunApi.get(worldKey).subs ?? {};
  return Object.keys(subs).length === 0 ? rest : { ...rest, [id]: subs };
}

/** The World's autorun as it changes, its `entries` those `autorunApi.entries` gives */
export function useAutorun(worldKey: string): WorldAutorun {
  const saved = autorunStore((s) => s.byWorld[worldKey] ?? emptyAutorun);
  return useMemo(() => ({ ...saved, entries: withDefaults(saved) }), [saved]);
}

/** The defaults not turned off, then those toggled on. A default once toggled on by hand stays a default */
function withDefaults({ entries, off = [] }: WorldAutorun): AutorunEntry[] {
  const skip = new Set(off);
  return [...defaultEntries.filter((x) => !skip.has(x.id)), ...entries.filter((x) => !defaultIds.has(x.id))];
}

const emptyAutorun: WorldAutorun = { autorun: true, entries: [] };

/**
 * `text` with each whole word or key of `subs` replaced by its value, in one pass, e.g. `rob` but not `rob-2`.
 * A word is letters, digits, `_` and `-`, as an npc's key.
 */
export function substitute(text: string, subs: undefined | Record<string, string>) {
  const pattern = subsPattern(subs);
  return pattern === null ? text : text.replace(pattern, (k) => subs?.[k] ?? k);
}

/** Matches the whole words `substitute` replaces, those `subs` changes, else `null`. Built once per `subs` */
export function subsPattern(subs: undefined | Record<string, string>) {
  if (subs === undefined) return null;
  let pattern = patternBySubs.get(subs);
  if (pattern === undefined) {
    const keys = Object.keys(subs).filter((k) => subs[k] !== k);
    const alternatives = keys.map((k) => k.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    pattern = keys.length === 0 ? null : new RegExp(`(?<![\\w-])(?:${alternatives})(?![\\w-])`, "g");
    patternBySubs.set(subs, pattern);
  }
  return pattern;
}

const patternBySubs = new WeakMap<Record<string, string>, null | RegExp>();
