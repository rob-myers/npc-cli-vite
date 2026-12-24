/**
 * `npcKey`, a statue wearing scp-650's skin, is at once behind `at`, facing their back, frozen in the wind-up of an attack it
 * never makes, chosen at random. It holds the pose until it next moves
 */
export async function loom(w: JshCli.WorldState, { npcKey, at }: LoomOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot loom over themself");
  const secs = loomConfig.poses[Math.floor(w.gameTime.random() * loomConfig.poses.length)];
  const { ry, to } = placeBehind(w, victim);
  await w.npc.spawn({ npcKey: by.key, at: to, angle: ry });
  by.anim.attack.statue = { key: clip, secs };
  by.anim.setPose(clip, { force: true, fade: 0 });
  by.pinTo(w.npc.getClosestPoly(by.point, 0.1)); // softly, so its next move is not refused
}

/** Where it stands behind `victim`, facing as they do: right behind them if on the navmesh, else the nearest way round. Else throws */
function placeBehind(w: JshCli.WorldState, victim: JshCli.Npc) {
  for (const off of [0, 1, -1, 2, -2].map((i) => (i * Math.PI) / 6)) {
    const ry = victim.rotation.y + off;
    // their front is -z, so behind them is +z
    const to = { x: victim.point.x + loomConfig.gap * Math.sin(ry), y: victim.point.y + loomConfig.gap * Math.cos(ry) };
    const near = w.e.navNear(to, 0.1);
    if (near !== null && Math.hypot(near.x - to.x, near.y - to.y) < 0.05) return { ry, to };
  }
  throw Error("no room behind them");
}

type LoomOpts = { npcKey: string; at: string; signal?: AbortSignal };

const clip: JshCli.AnimationClipKey = "scp_650_loom";

const loomConfig = {
  /** Metres behind them it stands, near enough to strike */
  gap: 0.7,
  /** Its frozen wind-ups, a frame each of `scp_650_loom`: claws raised, reaching for the throat, cocked to strike */
  poses: [0, 1, 2],
};
