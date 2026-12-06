import { screenCoordinate, select, varying } from "three/tsl";
import type * as THREE from "three/webgpu";

/**
 * tsl's `select`, returning the node type named: `selectAs<"vec4">(cond, a, b)`, else an untyped node.
 * Its own overloads union every node type, which is TS2590, "too complex to represent"
 */
export const selectAs = select as <T extends string = never>(
  cond: THREE.Node<"bool">,
  whenTrue: THREE.Node,
  whenFalse: THREE.Node,
) => [T] extends [never] ? THREE.Node : THREE.Node<T>;

/**
 * tsl's `varying`, its node type named rather than inferred: `varyingAs<"vec3">(node, name)`.
 * Inferring it from deep TSL types is TS2590, depending on the order files are checked in
 */
export const varyingAs = varying as <T extends string>(node: THREE.Node, name?: string) => THREE.Node<T>;

/** A 4x4 ordered dither's threshold at this screen pixel, in `(0, 1)`: half of them below `0.5` in a checkerboard */
export function bayer4() {
  const p = screenCoordinate.xy.floor();
  const bayer2 = (q: THREE.Node<"vec2">) => q.x.mul(2).add(q.y.mul(3)).mod(4);
  const fine = bayer2(p.mod(2));
  const coarse = bayer2(p.div(2).floor().mod(2));
  return fine.mul(4).add(coarse).add(0.5).div(16);
}
