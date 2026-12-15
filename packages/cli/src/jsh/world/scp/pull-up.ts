import { glide, pullOff, unpin } from "@npc-cli/ui__world/actions";
import { pullConfig } from "@npc-cli/ui__world/const.npc";
import * as THREE from "three/webgpu";

/** `by` pulls `victim` off their seat or bed, stepping in to `gap` as they get up, so its attack follows on */
export async function pullUp(
  w: JshCli.WorldState,
  by: JshCli.Npc,
  victim: JshCli.Npc,
  gap: number,
  signal?: AbortSignal,
) {
  const onStand = (to: Geom.VectJson) =>
    void glide(w, by, { position: new THREE.Vector3(to.x, 0, to.y) }, gap, pullConfig.standSecs, signal).catch(() =>
      unpin(w, by),
    );
  await pullOff(w, by, victim, signal, { onStand, settle: false });
}

/** Whether `by` already stands `gap` from `victim`, e.g. stepped in as they stood: then it needs no glide */
export function placedAt(by: JshCli.Npc, victim: JshCli.Npc, gap: number) {
  return Math.abs(by.distanceTo(victim.point) - gap) < 0.05;
}
