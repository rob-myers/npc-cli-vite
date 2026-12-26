import { defaultPlayerKey } from "@npc-cli/ui__world/const.env";
import { defaultNpcLabelColor } from "@npc-cli/ui__world/const.npc";
import { renameSharedMap, sharedMapSlot } from "./shared.service";
import type { SidestepRule } from "./sidestep-debug";

/**
 * Sets and Maps over npcs, by npcKey, kept per map.
 * Most last only whilst the npc does (`forget`), but `sidestep` outlives them.
 */
type Predicates = {
  everPicked: Set<string>;
  /** The latest of `picked`, still picked, else `null`: `$( lastPicked )` moves them */
  lastPicked: null | string;
  picked: Set<string>;
  /** Those a plain pick last replaced, to go back to by the hud-toast */
  pickedBefore: string[];
  player: null | string;
  /** By npcKey, the boundary segment `[x1, y1, z1, x2, y2, z2]` `park` stood them against */
  parked: Map<string, number[]>;
  /** By npcKey, the room `pad` stood them clear by, of walls and doorways, and of everyone else */
  padded: Map<string, { walls: number; npcs: number }>;
  /** By npcKey, their own sidestep over `/shared/sidestep`, kept for a respawn */
  sidestep: Map<string, SidestepRule>;
  /** By npcKey, whether they heed others close ahead, over the default: the player alone (`dodgem heed`) */
  dodgem: Map<string, boolean>;
  /** Those whose skin leans, drawn up for someone close ahead (`npc.leans`). Only those with an agent get a box */
  leaners: Set<string>;
  /** Those crouched, half or full */
  crouchers: Set<string>;
  // ...
};

/**
 * `/shared/pred`, kept per map: a map's predicates outlive a visit to another map, whose
 * npcs they would mean nothing to. A first visit starts with the default player picked
 */
const pred = sharedMapSlot<Predicates>("pred", () => ({
  everPicked: new Set([defaultPlayerKey]),
  lastPicked: defaultPlayerKey,
  picked: new Set([defaultPlayerKey]),
  pickedBefore: [],
  player: null,
  parked: new Map(),
  padded: new Map(),
  sidestep: new Map(),
  dodgem: new Map(),
  leaners: new Set(),
  crouchers: new Set(),
}));

pred.setHandler(function onWorldEvent(e, w) {
  // another map's, so even mid map change
  if (e.key === "map-renamed") return renameSharedMap(e.from, e.to);
  if (w.isMapChanging() === true) return;

  const p = pred.get();
  switch (e.key) {
    case "picked":
      if (w.helper.isNpcPickEvent(e) === false || e.drifted === true || isReading(w) === true) break;
      if (e.longDown === true) {
        makeLastPicked(w, e.meta.npcKey); // their menu opens too
      } else if (e.rightDown === false) {
        // a left click or tap alone: a right click is the npc's menu
        const changed = new Set(onPickNpc(e));
        visualisePredicates(w, changed);
        // their menus' "picked" toggles show it
        for (const npcKey of changed) w.events.next({ key: "npc-toggled", npcKey });
      }
      break;
    case "set-player": {
      const prev = p.player;
      p.player = e.playerKey;
      visualisePredicates(
        w,
        [prev, e.playerKey].filter((x) => typeof x === "string"),
      );
      break;
    }
    case "map-settled": {
      const next = restorePred(w.mapKey);
      next.player = w.player.key; // we ignored "set-player" during map change
      trackAll(next, w);
      visualisePredicates(w);
      break;
    }
    // a respawn unparks, as does a move: `park` and `pad` mark them once they arrive. A first spawn
    // does not: `restoreNpcs` runs off "map-settled", so a restore lands here parked
    case "spawned":
      if (e.spawns > 1) unmark(p, e.npcKey);
      track(tracked.get(w), w.n[e.npcKey]);
      break;
    case "npc-posed":
      track(tracked.get(w), w.n[e.npcKey]);
      break;
    case "started-moving":
      unmark(p, e.npcKey);
      break;
    case "removed-npcs":
      for (const npcKey of e.npcKeys) forget(p, npcKey);
      visualisePredicates(w, [p.lastPicked]); // whoever it is now
      break;
    case "npcs-restored":
      for (const npcKey of [...p.everPicked, ...p.picked, ...p.parked.keys(), ...p.padded.keys()])
        if (w.n[npcKey] === undefined) forget(p, npcKey);
      break;
  }
});

/**
 * ensure `/shared/pred` has the right type in case user modified it
 */
function restorePred(mapKey: string) {
  const p = pred.restore(mapKey);
  if (p.everPicked instanceof Set === false) p.everPicked = new Set();
  if (p.picked instanceof Set === false) p.picked = new Set();
  if (Array.isArray(p.pickedBefore) === false) p.pickedBefore = [];
  if (p.padded instanceof Map === false) p.padded = new Map();
  if (p.parked instanceof Map === false) p.parked = new Map();
  if (p.sidestep instanceof Map === false) p.sidestep = new Map();
  syncLastPicked(p);
  if (typeof p.player !== "string") p.player = null;
  return p;
}

/**
 * Show the predicates on `npcKeys`, by default every npc:
 * - picked have selector ring
 * - player has white label
 * - lastPicked has square brackets
 */
function visualisePredicates(w: JshCli.WorldState, npcKeys: Iterable<null | string> = Object.keys(w.n)) {
  const { picked, player, lastPicked } = pred.get();
  for (const npcKey of npcKeys) {
    const npc = npcKey === null ? undefined : w.n[npcKey];
    if (npc === undefined) continue;
    npc.labelStyle.color = npc.key === player ? "#fff" : defaultNpcLabelColor;
    npc.labelStyle.bracketed = npc.key === lastPicked;
    npc.setRing(picked.has(npc.key) ? "#99f" : undefined); // draws the label too
  }
  w.hud?.update(); // its toast going back
}

/** Neither parked nor padded */
function unmark(p: Predicates, npcKey: string) {
  p.parked.delete(npcKey);
  p.padded.delete(npcKey);
}

/** No trace of them, as they no longer exist */
function forget(p: Predicates, npcKey: string) {
  unmark(p, npcKey);
  p.leaners?.delete(npcKey);
  p.crouchers?.delete(npcKey);
  p.picked.delete(npcKey);
  p.pickedBefore = p.pickedBefore.filter((x) => x !== npcKey);
  p.everPicked.delete(npcKey);
  syncLastPicked(p);
}

/** A Set keeps insertion order, so its last is the latest picked */
function syncLastPicked(p: Predicates) {
  p.lastPicked = [...p.picked].at(-1) ?? null;
}

/** Notes whether `npc` leans or crouches */
function track(p: Pick<Predicates, "leaners" | "crouchers">, npc: JshCli.Npc | undefined) {
  if (npc === undefined) return;
  if (npc.leans !== null) p.leaners.add(npc.key);
  else p.leaners.delete(npc.key);
  if (npc.anim.crouchLevel > 0) p.crouchers.add(npc.key);
  else p.crouchers.delete(npc.key);
}

function trackAll(p: Predicates, w: JshCli.WorldState) {
  [p.leaners, p.crouchers] = [new Set(), new Set()];
  for (const npc of Object.values(w.n)) track(p, npc);
}

/** Who leans and who crouches, kept by events. Filled on first use, e.g. after a hot reload */
export const tracked = {
  get(w: JshCli.WorldState) {
    const p = pred.get();
    if (p.leaners instanceof Set === false || p.crouchers instanceof Set === false) trackAll(p, w);
    return p as Pick<Predicates, "leaners" | "crouchers">;
  },
};

/** `sidestep`'s per-npc rules on this map. An object, so no shell function is made of it */
export const sidestepRules = {
  get: () => pred.get().sidestep,
};

/** `dodgem heed`'s overrides */
export const dodgemRules = {
  get() {
    const p = pred.get();
    if (p.dodgem instanceof Map === false) p.dodgem = new Map(); // e.g. a map visited before it held them
    return p.dodgem;
  },
};

/** `park`'s and `pad`'s side — objects, so no shell function is made of them. One or the other */
export const parked = {
  get: () => pred.get().parked,
  mark(npcKey: string, seg: number[]) {
    unmark(pred.get(), npcKey);
    pred.get().parked.set(npcKey, seg);
  },
};
export const padded = {
  get() {
    const p = pred.get();
    // e.g. a Set from before it held each npc's room, or one edited by hand
    if (p.padded instanceof Map === false) p.padded = new Map();
    return p.padded;
  },
  mark(npcKey: string, by: { walls: number; npcs: number }) {
    unmark(pred.get(), npcKey);
    padded.get().set(npcKey, by);
  },
};

/** @returns the npcs whose visuals may have changed */
function onPickNpc(e: JshCli.NpcPickEvent) {
  const { npcKey } = e.meta;
  const p = pred.get();
  const changed = [...p.picked, npcKey];

  p.everPicked.add(npcKey);

  // a plain pick selects them alone; with shift held it adds them, or takes them out again
  if (e.shiftKey === false) {
    if (p.picked.size > 0 && isPickedAlone(p, [npcKey]) === false) p.pickedBefore = [...p.picked];
    p.picked = new Set([npcKey]);
  } else if (p.picked.has(npcKey) === true) {
    p.picked.delete(npcKey);
  } else {
    p.picked.add(npcKey);
  }
  syncLastPicked(p);

  return changed;
}

/** Whether exactly `npcKeys` are picked */
function isPickedAlone(p: Predicates, npcKeys: string[]) {
  return npcKeys.length === p.picked.size && npcKeys.every((npcKey) => p.picked.has(npcKey));
}

/** Picks again those a plain pick last replaced, remembering whom they replace: the hud-toast's arrow */
function pickBefore(w: JshCli.WorldState) {
  const p = pred.get();
  const changed = [...p.picked, ...p.pickedBefore];
  [p.picked, p.pickedBefore] = [new Set(p.pickedBefore), [...p.picked]];
  syncLastPicked(p);
  visualisePredicates(w, changed);
  for (const npcKey of changed) w.events.next({ key: "npc-toggled", npcKey });
}

/** The hud-toast going back to `pickedBefore`, whilst others are picked */
function pickedBeforeToast(w: JshCli.WorldState) {
  const p = pred.get();
  if (p.pickedBefore.length === 0 || isPickedAlone(p, p.pickedBefore)) return null;
  return {
    label: "prev pick",
    title: p.pickedBefore.map((npcKey) => `\`${npcKey}\``).join(", "),
    end: () => pickBefore(w),
    icon: "back" as const,
    external: true,
  };
}

/** Whether `inventory` takes a press on an npc for psi to read. A raised phaser still picks them */
function isReading(w: JshCli.WorldState) {
  return w.e.keyedListener.has("inventory") === true && w.e.isPsiRaised();
}

/** A picked npc becomes `lastPicked`, e.g. by a long press */
function makeLastPicked(w: JshCli.WorldState, npcKey: string) {
  const p = pred.get();
  const before = p.lastPicked;
  if (before === npcKey || p.picked.delete(npcKey) === false) return;
  p.picked.add(npcKey); // a Set's last is the latest
  syncLastPicked(p);
  visualisePredicates(w, [npcKey, before]);
}

/** In or out again, as a shift-click does */
function togglePicked(w: JshCli.WorldState, npcKey: string) {
  const p = pred.get();
  p.everPicked.add(npcKey);
  const before = p.lastPicked;
  if (p.picked.delete(npcKey) === false) p.picked.add(npcKey);
  syncLastPicked(p);
  visualisePredicates(w, [npcKey, before, p.lastPicked]);
  w.events.next({ key: "npc-toggled", npcKey });
}

/**
 * `predicates` is idempotent and must be invoked to commence tracking.
 */
export function predicates(ct: JshCli.RunArg) {
  const p = restorePred(ct.w.mapKey);
  p.player = ct.w.player.key;
  trackAll(p, ct.w);
  visualisePredicates(ct.w);
  ct.w.e.addKeyedListener("pred", pred.handle);
  // picking is otherwise a click on the npc alone, which the speech UI has no way to do
  ct.w.speech.addMenuItem({
    key: "pred-toggle-picked",
    text: "picked",
    on: (npcKey) => pred.get().picked.has(npcKey),
    action: (npcKey) => togglePicked(ct.w, npcKey),
  });
  ct.w.hud?.addToast("pred-picked-before", () => pickedBeforeToast(ct.w));
}
