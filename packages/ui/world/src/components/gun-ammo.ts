import type { UseStateRef } from "@npc-cli/util";
import { type AmmoKind, ammoCarry, ammoKinds, gunConfig } from "../const.env";
import { type GunKind, isGunKind } from "../service/gun-model";
import { createItemDef } from "../service/storage";
import type { State as WorldState } from "./World";

/** Their gun's rounds, its capacity, and the spares they carry for it. `null` without a gun */
export function roundsOf(w: UseStateRef<WorldState>, npcKey: string): null | GunRounds {
  const def = w.e.gunOf(npcKey);
  const kind = def?.meta?.item;
  if (def === undefined || isGunKind(kind) === false) return null;
  const { capacity, ammo } = gunConfig[kind];
  const rounds = typeof def.meta?.rounds === "number" ? def.meta.rounds : capacity; // a gun never fired is full
  return { kind, ammo, rounds, capacity, spare: w.e.carried[npcKey]?.ammo?.[ammo] ?? 0 };
}

/** One round spent: `false` if their gun is empty or they have none. Infinite ammo spends nothing */
export function spendRound(w: UseStateRef<WorldState>, npcKey: string) {
  const had = roundsOf(w, npcKey);
  if (had === null || had.rounds <= 0) return false;
  if (isInfiniteAmmo(w)) return true;
  setRounds(w, npcKey, had.rounds - 1);
  return true;
}

/** Whether a reload would add any rounds */
export function canReload(w: UseStateRef<WorldState>, npcKey: string) {
  const had = roundsOf(w, npcKey);
  return had !== null && had.rounds < had.capacity && (had.spare > 0 || isInfiniteAmmo(w));
}

/** Fills their gun from their spares, as far as they go: `false` if it took none */
export function loadFromSpare(w: UseStateRef<WorldState>, npcKey: string) {
  const had = roundsOf(w, npcKey);
  if (had === null) return false;
  const infinite = isInfiniteAmmo(w);
  const took = Math.min(had.capacity - had.rounds, infinite ? Number.POSITIVE_INFINITY : had.spare);
  if (!(took > 0)) return false;
  if (infinite === false) setSpare(w, npcKey, had.ammo, had.spare - took);
  setRounds(w, npcKey, had.rounds + took);
  return true;
}

/** Adds up to `count` spare rounds of `ammo`, as far as `ammoCarry` lets them, returning how many */
export function addAmmo(w: UseStateRef<WorldState>, npcKey: string, ammo: AmmoKind, count: number) {
  const had = w.e.carried[npcKey]?.ammo?.[ammo] ?? 0;
  const took = Math.max(0, Math.min(count, ammoCarry[ammo] - had));
  if (took > 0) setSpare(w, npcKey, ammo, had + took);
  return took;
}

/** How many more spare rounds of `ammo` they can carry */
export const roomForAmmo = (w: UseStateRef<WorldState>, npcKey: string, ammo: AmmoKind) =>
  Math.max(0, ammoCarry[ammo] - (w.e.carried[npcKey]?.ammo?.[ammo] ?? 0));

/** Puts all their spare `ammo` down as one case, where an item may go: `false` if none, or nowhere */
export function dropAmmo(w: UseStateRef<WorldState>, npcKey: string, ammo: AmmoKind) {
  const had = w.e.carried[npcKey];
  const count = had?.ammo?.[ammo] ?? 0;
  if (had === undefined || count <= 0) return false;
  let key = "ammo-0";
  for (let i = 1; had.items.some((def) => def.key === key) || key in w.decor.byKey; i++) key = `ammo-${i}`;
  const def = createItemDef("ammo", key, { ammo, count });
  if (w.e.getDropSpot(npcKey, def) === null) return false;
  had.items.push(def);
  had.ammo = { ...had.ammo, [ammo]: 0 };
  return w.e.dropItem(npcKey, key);
}

export const isAmmoKind = (name: unknown): name is AmmoKind => ammoKinds.includes(name as AmmoKind);

/** Whether firing spends nothing: the bar's **ammo** debug */
export const isInfiniteAmmo = (w: UseStateRef<WorldState>) => w.debug?.hudDebugShown.includes("ammo") === true;

function setRounds(w: UseStateRef<WorldState>, npcKey: string, rounds: number) {
  const def = w.e.gunOf(npcKey);
  if (def === undefined) return;
  def.meta = { ...def.meta, rounds };
  w.e.onCarriedChange(npcKey);
}

function setSpare(w: UseStateRef<WorldState>, npcKey: string, ammo: AmmoKind, count: number) {
  const had = (w.e.carried[npcKey] ??= { items: [] });
  had.ammo = { ...had.ammo, [ammo]: Math.max(0, count) };
  w.e.onCarriedChange(npcKey);
}

export type GunRounds = { kind: GunKind; ammo: AmmoKind; rounds: number; capacity: number; spare: number };
