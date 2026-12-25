import type { UseStateRef } from "@npc-cli/util";
import { followConfig } from "../const.npc";
import { nextTickOr } from "./npc-attack";
import { lineClear } from "./npc-shove";
import { retarget } from "./npc-walk";
import type { State as WorldState } from "./World";

/**
 * `npcKey` walks after `at`, knowing where they are, its walk re-aimed as they move. Within `gap` with a clear line it waits, facing them.
 * Until `until()` holds, `signal` aborts, or either is removed or dies
 */
export async function follow(
  w: UseStateRef<WorldState>,
  { npcKey, at, gap = followConfig.gap, fast, until, signal }: JshCli.FollowOpts,
) {
  const [npc, target] = [w.npc.get(npcKey), w.npc.get(at)];
  if (npc === target) throw Error("cannot follow themself");
  const { resumeBy, reaimBy, reaimSecs, retrySecs } = followConfig;
  /** Its own walk under way, else `null` */
  let walk: null | Promise<unknown> = null;
  /** When its walk was last aimed */
  let aimedAt = -Infinity;
  /** When it may set off again, after a walk was blocked */
  let retryAt = -Infinity;
  /** Whether it waits beside them, until they get `resumeBy` further off */
  let waiting = false;
  while (until?.() !== true) {
    await nextTickOr(w, signal);
    if ([npc, target].some((n) => w.n[n.key] !== n || n.anim.dead)) return;
    if (walk === null && w.e.hasPendingMove(npc)) continue; // another's move, e.g. a step aside
    const [now, to, dist] = [w.gameTime.now(), target.point, npc.distanceTo(target.point)];
    if (dist <= gap && lineClear(npc, target)) {
      if (walk !== null) npc.rejectAll(Error("follow stopped")); // `move` idles them
      if (!waiting) void npc.look({ at: target.key }).catch(() => {});
      [walk, waiting] = [null, true];
      continue;
    }
    if (waiting && dist <= gap + resumeBy) continue;
    waiting = false;
    if (walk !== null) {
      // by where it heads now: a paused walk resumes towards its first target
      const { dst } = npc.last;
      const due = Math.hypot(to.x - dst.x, to.y - dst.y) >= reaimBy && now - aimedAt >= reaimSecs;
      if (due && retarget(w, npc, to)) aimedAt = now;
      continue; // else its walk goes on, e.g. bending round someone
    }
    if (now < retryAt) continue;
    aimedAt = now;
    const move = w.e.move({ npcKey, to: { x: to.x, y: to.y }, fast, near: true, auto: true });
    walk = move;
    void move
      .catch(() => walk === move && (retryAt = w.gameTime.now() + retrySecs)) // e.g. stuck or locked out: tried again
      .finally(() => walk === move && (walk = null));
  }
}
