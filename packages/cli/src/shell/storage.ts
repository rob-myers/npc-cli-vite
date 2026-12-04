import { jsStringify, restoreFromPersistedJsStringify, warn } from "@npc-cli/util/legacy/generic";
import type { LocalStore } from "@npc-cli/util/local-store";
import { createLocalStore, removeLocalStorageKeys } from "@npc-cli/util/local-store";
import type { ValueSyntax } from "./const";
import type { Ptags } from "./session";

/**
 * Everything a tty persists lives under one key per session, plus one for `/shared`:
 *
 * - `tty:<sessionKey>` e.g. `tty:tty-0`
 * - `tty:shared`
 */
const ttyPrefix = "tty:";

export type TtyState = {
  /** Accepted source lines, capped at `TtyShell.maxLines` */
  history: string[];
  /**
   * `/home` vars as a `jsStringify` expression rather than JSON, so functions survive.
   * Revived by `restoreFromPersistedJsStringify`. `null` means never saved.
   */
  vars: null | string;
  menuY: number;
  menuOpen: boolean;
  /** The menu's buttons under its ellipsis are shown */
  menuKeysOpen: boolean;
  /** How a returned value prints */
  syntax: ValueSyntax;
};

const defaultTtyState: TtyState = {
  history: [],
  vars: null,
  menuY: 0,
  menuOpen: false,
  menuKeysOpen: false,
  syntax: "full",
};

/** `/shared`, one per origin rather than per session */
export type SharedState = {
  /** As `TtyState["vars"]` */
  vars: null | string;
};

const ttyStores = {} as Record<string, LocalStore<TtyState>>;

export function getTtyStore(sessionKey: string) {
  return (ttyStores[sessionKey] ??= createLocalStore(`${ttyPrefix}${sessionKey}`, defaultTtyState));
}

/** Drops a session's saved `PROFILE_KEY` and `WORLD_KEY`, else they win over a new tab's `env` */
export function forgetBootstrapVars(sessionKey: string) {
  const store = getTtyStore(sessionKey);
  try {
    const vars = restoreFromPersistedJsStringify(store.read().vars ?? "{}");
    delete vars.PROFILE_KEY;
    delete vars.WORLD_KEY;
    store.patch({ vars: jsStringify(vars, false, true) });
    store.flush(); // the session is made before the debounce fires
  } catch {
    warn(`forgetBootstrapVars: failed for ${sessionKey}`);
  }
}

/** A process group's ptag overrides, saved under `storageKey` if it has one — see `ProcessTag.ptagsStorageKey` */
export type PtagsOverride = { storageKey?: string; overrides: Ptags };

/** Process groups' ptag overrides in localStorage, each under its `storageKey`. A storage error is warned of and ignored */
export const ptagsOverrideStore = {
  /** Removes the overrides saved under `storageKey` */
  forget(storageKey: string) {
    try {
      localStorage.removeItem(storageKey);
    } catch (e) {
      warn(`ptagsOverrideStore.forget: ${storageKey}: ${e}`);
    }
  },
  /** The overrides saved under `storageKey`, else none */
  load(storageKey: string): PtagsOverride {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as null | PtagsOverride;
      const overrides = typeof saved?.overrides === "object" ? saved.overrides : {};
      return { storageKey, overrides: { ...overrides } };
    } catch (e) {
      warn(`ptagsOverrideStore.load: ${storageKey}: ${e}`);
      return { storageKey, overrides: {} };
    }
  },
  /** Saves the overrides under their `storageKey`, removed if none */
  save({ storageKey, overrides }: PtagsOverride) {
    if (storageKey === undefined) return;
    if (Object.keys(overrides).length === 0) return ptagsOverrideStore.forget(storageKey);
    try {
      localStorage.setItem(storageKey, JSON.stringify({ storageKey, overrides }));
    } catch (e) {
      warn(`ptagsOverrideStore.save: ${storageKey}: ${e}`);
    }
  },
};

let sharedStore: undefined | LocalStore<SharedState>;

export function getSharedStore() {
  return (sharedStore ??= createLocalStore<SharedState>(`${ttyPrefix}shared`, { vars: null }));
}

/**
 * The `history@session-*`, `var@session-*`, `var@shared` and `touch-tty-*`/`tty-menu-y`
 * keys this module replaced. Swept once per page load, rather than migrated.
 */
export function removeLegacyTtyKeys() {
  removeLocalStorageKeys(
    (key) =>
      key.startsWith("history@session-") ||
      key.startsWith("var@") ||
      key === "touch-tty-can-type" ||
      key === "touch-tty-open" ||
      key === "tty-menu-y",
  );
}

removeLegacyTtyKeys();
