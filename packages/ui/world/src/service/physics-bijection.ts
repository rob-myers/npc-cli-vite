import { hashText } from "@npc-cli/util/legacy/generic";
import type { PhysicsBijection } from "../worker/physics.store";

/**
 * Convert physics `bodyKey` into a number i.e. `bodyUid`,
 * for "more efficient" messaging between worker and main thread.
 *
 * We also record the correspondence in two dictionaries.
 * @param {WW.PhysicsBodyKey} bodyKey
 * @param {PhysicsBijection} lookups
 * @returns {number}
 */
export function addBodyKeyUidRelation(bodyKey: WW.PhysicsBodyKey, lookups: PhysicsBijection) {
  const bodyUid = hashText(bodyKey);
  lookups.bodyKeyToUid[bodyKey] = bodyUid;
  lookups.bodyUidToKey[bodyUid] = bodyKey;
  return bodyUid;
}

/** A fallen npc's rect sensor, for others to step over */
export function corpseColliderKey(npcKey: string) {
  return `corpse-${npcKey}`;
}

/** The corpse's npcKey a collider's key is for, else `null` */
export function corpseOf(colliderKey: string) {
  return colliderKey.startsWith("corpse-") ? colliderKey.slice("corpse-".length) : null;
}

/** An item on the floor's rect sensor, for others to step over */
export function itemColliderKey(decorKey: string) {
  return `item-${decorKey}`;
}

/** The item's decorKey a collider's key is for, else `null` */
export function itemOf(colliderKey: string) {
  return colliderKey.startsWith("item-") ? colliderKey.slice("item-".length) : null;
}

export function npcToBodyKey(npcKey: string) {
  return `npc ${npcKey}` as const;
}

/**
 * Format:
 * - `['npc', npcKey]`
 * - `['circle', decorKey]`
 * - `['rect', decorKey]`
 * - `['nearby', gmDoorKey]`
 * - `['inside', gmDoorKey]`
 */
export function parsePhysicsBodyKey(bodyKey: WW.PhysicsBodyKey): WW.PhysicsParsedBodyKey {
  return bodyKey.split(" ") as WW.PhysicsParsedBodyKey;
}

/** The boxes in front of an npc, along their facing, that the physics worker finds others in. A bit each, in this order */
export const npcBoxKinds = ["upright", "passer", "heed"] as const;

/** A bit after the kinds, set whilst they run: each box reaches its kind's `runAhead` further */
export const runningBoxBit = 1 << npcBoxKinds.length;

export type NpcBoxKinds = (typeof npcBoxKinds)[number];
