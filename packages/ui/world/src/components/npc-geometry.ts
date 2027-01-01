import { geomService } from "@npc-cli/util/geom-service";
import * as THREE from "three/webgpu";
import type { State as NPCsState } from "./NPCs";
import type { Npc } from "./npc";

/** The point `metres` ahead of where they face, in plan */
export function aheadOf(npc: Npc, metres: number): Geom.VectJson {
  const { point, rotation } = npc;
  return { x: point.x - Math.sin(rotation.y) * metres, y: point.y - Math.cos(rotation.y) * metres };
}

/** The way they face in plan, a unit vector */
export function facingOf({ rotation }: Npc): Geom.VectJson {
  return { x: -Math.sin(rotation.y), y: -Math.cos(rotation.y) };
}

/** Their head's pivot in plan, as last drawn. Else where they stand */
export function headPointOf(npc: Npc): Geom.VectJson {
  const bone = npc.anim.upperHead.entry?.bone;
  if (bone === undefined) return npc.point;
  const { x, z } = tmpVec3.setFromMatrixPosition(bone.matrixWorld);
  return { x, y: z };
}

/** Is `to` close behind `npc`, where stepping back beats turning round? */
export function isBackStep(npc: Npc, to: Geom.VectJson, config: NPCsState["config"]) {
  const [dx, dz] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = Math.hypot(dx, dz);
  const ahead = -dx * Math.sin(npc.rotation.y) - dz * Math.cos(npc.rotation.y);
  return dist < config.dist.backStep && ahead < dist * Math.cos(config.angle.backStep);
}

/** Whether a moving npc's path, from where they stand through their next corners, crosses the segment from `a` to `b` */
export function pathCrosses(npc: Npc, a: Geom.VectJson, b: Geom.VectJson) {
  if (npc.isMoving() === false || npc.agent === null) return false;
  let from = npc.point;
  for (const { position } of npc.agent.corners) {
    const to = { x: position[0], y: position[2] };
    if (geomService.getLineSegsIntersection(from, to, a, b) !== null) return true;
    from = to;
  }
  return false;
}

/** Signed metres from `p` to the door's line, positive where its `normal` points */
export function sideOfDoor(p: Geom.VectJson, door: { src: Geom.VectJson; normal: Geom.VectJson }) {
  return (p.x - door.src.x) * door.normal.x + (p.y - door.src.y) * door.normal.y;
}

/** A box in front of an npc: `from` to `to` metres along their facing, `side` either side */
/** `facing` is the way it points, as `rotation.y` */
export type BoxAhead = { from: number; to: number; side: number; facing: number };

/** The corners of `box` in front of them, as they stand now, closed */
export function boxAheadOutline(npc: Npc, { from, to, side, facing }: BoxAhead): [number, number][] {
  const { x, z } = npc.position;
  const [fx, fz] = [-Math.sin(facing), -Math.cos(facing)];
  const at = (along: number, across: number): [number, number] => [
    x + fx * along - fz * across,
    z + fz * along + fx * across,
  ];
  return [at(from, -side), at(to, -side), at(to, side), at(from, side), at(from, -side)];
}

const tmpVec3 = new THREE.Vector3();
