/**
 * Which browser tab saves each World: the one holding its Web Lock. Every other tab with
 * the same world key is read-only, until it takes over.
 */

/** Asks for `worldKey`'s lock, holding it till released. Resolves whether this tab saves */
function hold(worldKey: string, steal: boolean) {
  return new Promise<boolean>((resolve) => {
    const done = (saves: boolean) => {
      setReadOnly(worldKey, !saves);
      resolve(saves);
    };
    navigator.locks
      .request(lockNameOf(worldKey), steal ? { steal: true } : { ifAvailable: true }, (lock) => {
        if (lock === null) return done(false);
        return new Promise<void>((release) => {
          saveLocks.held.set(worldKey, { release, releaseTimer: 0 });
          done(true);
        });
      })
      .catch(() => {
        // another tab took it over
        saveLocks.held.delete(worldKey);
        done(false);
      });
  });
}

/** This tab saves `worldKey`, unless another tab already does */
export async function claimSaves(worldKey: string) {
  const held = saveLocks.held.get(worldKey);
  if (held !== undefined) return void window.clearTimeout(held.releaseTimer);
  if (navigator.locks !== undefined) await hold(worldKey, false); // else e.g. an insecure context
}

/** This tab may save `worldKey` */
export function canSave(worldKey: string) {
  return saveLocks.readOnly.has(worldKey) === false;
}

/** Gives up `worldKey`'s lock soon, unless claimed again meanwhile, e.g. by a remount */
export function releaseSaves(worldKey: string) {
  const held = saveLocks.held.get(worldKey);
  if (held === undefined) return;
  window.clearTimeout(held.releaseTimer);
  held.releaseTimer = window.setTimeout(() => {
    if (saveLocks.held.get(worldKey) === held) saveLocks.held.delete(worldKey);
    held.release();
  }, releaseDelayMs);
}

function setReadOnly(worldKey: string, readOnly: boolean) {
  if (canSave(worldKey) !== readOnly) return;
  if (readOnly) saveLocks.readOnly.add(worldKey);
  else saveLocks.readOnly.delete(worldKey);
  saveLocks.onChange.get(worldKey)?.();
}

/** Calls `onChange` whenever `worldKey` turns read-only or back */
export function subscribeSaves(worldKey: string, onChange: () => void) {
  saveLocks.onChange.set(worldKey, onChange);
  return () => void saveLocks.onChange.delete(worldKey);
}

/** Takes `worldKey`'s lock from whichever tab holds it */
export function takeOverSaves(worldKey: string) {
  if (navigator.locks === undefined || saveLocks.held.has(worldKey)) return Promise.resolve(true);
  return hold(worldKey, true);
}

const lockNameOf = (worldKey: string) => `npc-cli:world:${worldKey}`;

/** Long enough for a World's remount to claim its lock again */
const releaseDelayMs = 1000;

type SaveLocks = {
  held: Map<string, { release(): void; releaseTimer: number }>;
  readOnly: Set<string>;
  /** One World per key on a page */
  onChange: Map<string, () => void>;
};

/** Kept over a hot reload, as the locks are. A new field gets its default */
const saveLocks: SaveLocks = {
  held: new Map(),
  readOnly: new Set(),
  onChange: new Map(),
  ...import.meta.hot?.data.saveLocks,
};

if (import.meta.hot) import.meta.hot.data.saveLocks = saveLocks;
