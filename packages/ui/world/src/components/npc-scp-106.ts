import type { UseStateRef } from "@npc-cli/util";
import { scp106Config, slashConfig } from "../const.npc";
import type { Npc } from "./npc";
import { nextTickOr, strikeNow, whileActing } from "./npc-attack";
import { pairOf } from "./npc-pair";
import { exitPortal, haulIn, portalEdge } from "./npc-portal";
import { canBeShoved, shoveNow } from "./npc-shove";
import type { WallFace } from "./Portals";
import type { State as WorldState } from "./World";

/**
 * `npcKey`, wearing scp-106's skin, slashes `at`, opens a portal on a wall near them and shoves them through it.
 * It follows, shuts it on them, and comes out of another. Paused before the shove lands, it begins again. After, it follows once resumed
 */
export async function pocketAttack(w: UseStateRef<WorldState>, { npcKey, at, signal }: JshCli.PocketAttackOpts) {
  const pocketed = w.portals.pocket.get(at);
  if (pocketed !== undefined) {
    if (w.portals.byKey.has(pocketed) === false) throw Error(`${at}: lost already`);
    const by = w.npc.get(npcKey);
    return whileActing(by.anim, followIn(w, by, at, pocketed, signal)); // resumed after the shove
  }
  const [by, victim] = await pairOf(w, npcKey, at, "slash", { pull: true, signal });
  await whileActing(by.anim, pocketNow(w, by, victim, signal), victim);
}

/** From the slash to them falling in, then `followIn` */
async function pocketNow(w: UseStateRef<WorldState>, by: Npc, victim: Npc, signal?: AbortSignal) {
  const reach = by.agentRadius + victim.agentRadius + slashConfig.reachGap;
  /** Where it strikes from, its push, and the place it pushes them at */
  const stand = await standFor(w, by, victim, reach, signal);
  let portalKey: null | string = null;
  /** Whether the shove has played out, fall and all */
  let ended = false;
  const onHit = () => {
    w.events.next({ key: "npc-slashed", npcKey: victim.key, by: by.key });
    if (stand !== null) portalKey = w.portals.make({ near: victim.point, face: stand.face, transient: true });
  };
  const { at: from, dir: along } = stand ?? {};
  try {
    await strikeNow(w, by, victim, { clip: "attack_slash", ...slashConfig, from, along, onHit }, signal);
    if (portalKey === null) return console.warn(`[npc-scp-106] ${victim.key}: no wall to push them at`);
    await until(w, () => canBeShoved(victim), scp106Config.recoverSecs, signal); // a flinch, else hurt
    await victim.look({ at: by.key }).catch(() => {}); // so they fall backwards
    const opts = {
      npcKey: by.key,
      at: victim.key,
      down: false,
      kill: false,
      wait: false,
      by: 1,
      into: portalKey,
      along,
    };
    const { done } = await shoveNow(w, by, victim, opts, signal);
    void done.finally(() => (ended = true)).catch(() => {});
  } catch (e) {
    if (portalKey !== null) void w.portals.close(portalKey);
    throw e;
  }
  const key: string = portalKey;
  /** Fallen through it, lying there */
  const fallen = () => w.portals.pocket.get(victim.key) === key && !w.portals.passing.has(victim.key);
  /** Stopped short of the portal: the shove played out, and they are not in it */
  const short = () => ended && w.portals.pocket.get(victim.key) !== key;
  // the push stops short at whom they meet, or where they are once paused or killed: the portal shuts
  const stopped = await until(w, () => fallen() || short(), scp106Config.fallWaitSecs, signal).then(
    () => (short() ? Error(`${victim.key}: shoved short of ${key}`) : null),
    (e: unknown) => e,
  );
  if (stopped !== null) {
    void w.portals.close(key);
    throw stopped;
  }
  await followIn(w, by, victim.key, key, signal);
}

/** It walks into portal `key` after `victimKey`, hauls them into its dark, and shuts it. Then it comes out of another nearby */
async function followIn(w: UseStateRef<WorldState>, by: Npc, victimKey: string, key: string, signal?: AbortSignal) {
  const entry = portalEdge(w, key);
  try {
    await haulIn(w, { npcKey: by.key, at: key, victimKey, signal });
  } catch (e) {
    if (signal?.reason instanceof Error && signal.reason.message === "killed") void w.portals.close(key);
    throw e; // paused, it follows once resumed
  }
  if (w.portals.pocket.get(by.key) !== key) return void w.portals.close(key); // sent elsewhere meanwhile

  if (w.portals.byKey.has(key)) await w.portals.close(key); // else shut as it hauled them
  await w.e.wait(scp106Config.pocketSecs);
  const { emergeReach: reach, emergeMin: min } = scp106Config;
  const face = w.portals.placeNear(entry, { reach, awayFrom: { at: entry, min } }) ?? w.portals.placeNear(entry);
  const out = w.portals.make({ near: entry, face, transient: true });
  await exitPortal(w, { npcKey: by.key, at: out });
  await w.portals.close(out);
}

/** Resolves once `test` holds, or after `secs` of game time */
async function until(w: UseStateRef<WorldState>, test: () => boolean, secs: number, signal?: AbortSignal) {
  const t0 = w.gameTime.now();
  while (!test() && w.gameTime.now() - t0 < secs) await nextTickOr(w, signal);
}

/**
 * Where `by` may stand `reach` from `victim`, on the navmesh with a clear line, to push them square at a place a portal fits.
 * Each clear place on the walls near them is tried, a few walls a tick. The nearest push wins, then the shortest walk there. Else `null`
 */
async function standFor(w: UseStateRef<WorldState>, by: Npc, victim: Npc, reach: number, signal?: AbortSignal) {
  const { x: vx, y: vy } = victim.point;
  const { squareCos, wallsPerTick, walkCost } = scp106Config;
  let [best, bestCost] = [null as null | Stand, Infinity];
  let walls = 0;
  for (const face of w.portals.placesNear(victim.point, { reach: scp106Config.wallReach })) {
    if (face === null) {
      if (++walls % wallsPerTick === 0) await nextTickOr(w, signal);
      continue;
    }
    const { edge, front } = face;
    const len = Math.hypot(edge.x - vx, edge.y - vy) || 1;
    const dir = { x: (edge.x - vx) / len, y: (edge.y - vy) / len };
    if (-(front.x * dir.x + front.y * dir.y) < squareCos) continue;
    const at = { x: vx - dir.x * reach, y: vy - dir.y * reach };
    const cost = len + walkCost * by.distanceTo(at);
    if (cost >= bestCost || !reaches(victim, at) || !reaches(victim, edge)) continue;
    [best, bestCost] = [{ at, dir, face }, cost];
  }
  return best;
}

/** Whether `npc` could slide straight to `to` on the navmesh */
function reaches(npc: Npc, to: Geom.VectJson) {
  const slide = npc.getSlideResult({ x: to.x - npc.point.x, y: to.y - npc.point.y }, npc.queryFilter);
  return slide !== null && Math.hypot(slide.groundPoint.x - to.x, slide.groundPoint.y - to.y) <= 0.05;
}

/** Where scp-106 strikes from, its push, and the place a portal opens */
type Stand = {
  at: Geom.VectJson;
  dir: Geom.VectJson;
  face: WallFace;
};
