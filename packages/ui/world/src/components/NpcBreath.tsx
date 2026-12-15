import { useStateRef } from "@npc-cli/util";
import { useContext } from "react";
import * as THREE from "three/webgpu";
import { createBreathGhost } from "../service/breath-ghost";
import { WorldContext } from "./world-context";

/** The lungs and diaphragm of every npc breathing, in one draw call — see `docs/npc-breath.md` */
export default function NpcBreath() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      ghost: createBreathGhost(w.view.objectPick),
      onTick() {
        const { mesh, nowData, nowAttr, upData, upAttr } = state.ghost;
        let i = 0;
        for (const npcKey in w.n) {
          const npc = w.n[npcKey];
          const { breath } = npc.anim;
          if (!(breath.amount > 0)) continue; // nearly everyone, nearly always
          if (w.portals?.pocket.has(npcKey) === true) continue; // beyond a wall, unmasked
          // faded with their room, as their body is, unless lit
          const lit = npc.npcLit.value * w.view.litNpcsEnabled.value;
          const seen = Math.max(w.view.fadeRoomsFx.visibilityOf(npc.roomSlot.value), lit);
          if (seen === 0) continue;
          breath.chest ??= npc.group?.getObjectByName("chest") ?? null;
          if (breath.chest === null) continue;
          // this frame's, which the render has yet to work out
          breath.chest.updateWorldMatrix(true, false);
          mesh.setMatrixAt(i, breath.chest.matrixWorld);
          // the bone's own `y` in the world
          tmpUp
            .setFromMatrixColumn(breath.chest.matrixWorld, 1)
            .normalize()
            .toArray(upData, i * 3);
          const shown = breath.amount * breath.amount * (3 - 2 * breath.amount);
          nowData[i * 4] = breath.full;
          nowData[i * 4 + 1] = breath.drive;
          nowData[i * 4 + 2] = breath.glow * shown * seen;
          nowData[i * 4 + 3] = breath.reach;
          i++;
        }
        mesh.count = i;
        mesh.visible = i > 0; // nobody breathing: no draw call at all
        if (i === 0) return; // nor anything sent
        // only the instances in use, not the room for every npc there could be
        for (const [attr, size] of [
          [mesh.instanceMatrix, 16],
          [nowAttr, 4],
          [upAttr, 3],
        ] as const) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(0, i * size);
          attr.needsUpdate = true;
        }
      },
    }),
    { reset: { ghost: true } },
  );

  w.breaths = state;

  return <primitive object={state.ghost.mesh} />;
}

const tmpUp = new THREE.Vector3();

export type State = {
  ghost: ReturnType<typeof createBreathGhost>;
  /** One instance per npc breathing, on their chest — after the npcs' own tick has posed them */
  onTick(): void;
};
