import * as THREE from "three/webgpu";
import type { State as WorldState } from "./World";

/** Where `ray` crosses door `gdKey`, and metres along it: else `null` */
export function crossingOf(w: WorldState, gdKey: Geomorph.GmDoorKey, ray: THREE.Ray) {
  const door = w.door.byKey[gdKey];
  if (door === undefined) return null;
  const { origin: o, direction: v } = ray;
  const [ex, ez] = [door.dst.x - door.src.x, door.dst.y - door.src.y];
  const den = v.x * ez - v.z * ex;
  if (Math.abs(den) < 1e-9) return null;
  const [qx, qz] = [door.src.x - o.x, door.src.y - o.z];
  const [t, s] = [(qx * ez - qz * ex) / den, (qx * v.z - qz * v.x) / den];
  return t < 0 || s < 0 || s > 1 ? null : { dist: t, at: ray.at(t, new THREE.Vector3()) };
}

/** Whether door `gdKey` blocks a shot crossing it at `at`, as it slides now: as the ray cast's `inGap` */
export function doorShut(w: WorldState, gdKey: Geomorph.GmDoorKey, at: THREE.Vector3) {
  const door = w.door.byKey[gdKey];
  if (door === undefined) return false;
  const ratio = w.door.openRatioArray[door.instanceId];
  if (ratio === 0) return true;
  const [dx, dy] = [door.dst.x - door.src.x, door.dst.y - door.src.y];
  const lambda = ((at.x - door.src.x) * dx + (at.z - door.src.y) * dy) / (dx ** 2 + dy ** 2);
  return (door.gapAtHighLambda ? lambda >= 1 - ratio : lambda <= ratio) === false;
}
