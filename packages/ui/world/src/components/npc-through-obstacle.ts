import type { UseStateRef } from "@npc-cli/util";
import { Mat } from "@npc-cli/util/geom/mat";
import type { Poly } from "@npc-cli/util/geom/poly";
import * as THREE from "three/webgpu";
import { bodyPart } from "../service/phaser-beam";
import { obstacleBottom } from "../service/spot-sight";
import type { Npc } from "./npc";
import { isMorphed } from "./npc-morph";
import type { State as WorldState } from "./World";

/** DEV: warns `[through obstacle]` once a clip, when an attacker's head or chest goes into an obstacle. Not mid-morph, e.g. within another */
export function warnThroughObstacle(w: UseStateRef<WorldState>, npc: Npc) {
  const { pose } = npc.anim;
  if (!pose.startsWith("attack_")) return void warned.delete(npc);
  if (warned.get(npc) === pose || isMorphed(npc)) return;
  const gmId = w.npc.npcToRoom.get(npc.key)?.gmId;
  const gm = gmId === undefined ? undefined : w.gms[gmId];
  if (gm === undefined) return;
  for (const part of ["head", "chest"]) {
    const found = bodyPart(npc, part);
    if (found === null) continue;
    found.bone.updateWorldMatrix(true, false);
    const p = found.bone.localToWorld(found.box.getCenter(tmpPoint));
    const local = gm.inverseMatrix.transformPoint({ x: p.x, y: p.z });
    const hit = slabsOf(gm).find((s) => p.y > s.bottom && p.y < s.top && s.poly.contains(local));
    if (hit === undefined) continue;
    warned.set(npc, pose);
    return console.warn(
      `[through obstacle] ${npc.key}: ${part} in obstacle ${hit.id} (${hit.symKey}), playing ${pose}`,
    );
  }
}

/** Each obstacle of `gm` in its own frame, with its underside and top */
function slabsOf(gm: Geomorph.LayoutInstance) {
  let slabs = slabsByGm.get(gm);
  if (slabs === undefined) {
    slabs = gm.obstacles.map(({ origPoly, transform, height, meta }, id) => ({
      id,
      symKey: meta.symKey,
      poly: origPoly.clone().applyMatrix(new Mat(transform)),
      bottom: obstacleBottom(height, meta),
      top: height,
    }));
    slabsByGm.set(gm, slabs);
  }
  return slabs;
}

/** The clip each npc was last warned of, so a clip warns once */
const warned = new WeakMap<Npc, string>();
const slabsByGm = new WeakMap<
  Geomorph.LayoutInstance,
  { id: number; symKey: unknown; poly: Poly; bottom: number; top: number }[]
>();
const tmpPoint = new THREE.Vector3();
