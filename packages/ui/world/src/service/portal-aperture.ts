import {
  abs,
  cameraFar,
  cameraNear,
  cameraPosition,
  float,
  pow,
  uniformArray,
  viewZToLogarithmicDepth,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { MAX_PORTALS, shaderConfig } from "./portal-shader";
import { selectAs } from "./tsl";

/** Every portal's ends `a` then `b` in the plan, then its height, its room's slot and how open, by its index — see `Portals.sync` */
export function createApertures() {
  const [endsOf, sizesOf] = [0, 0].map(() => Array.from({ length: MAX_PORTALS }, () => new THREE.Vector4()));
  return { endsOf, sizesOf, ends: uniformArray(endsOf, "vec4"), sizes: uniformArray(sizesOf, "vec4") };
}

export type Apertures = ReturnType<typeof createApertures>;

/**
 * Of a point `world` beyond portal `slot`, at view depth `viewZ`: whether it is `hidden`, being behind its plane
 * yet not seen through its oval; and the `depth` it is drawn at, just behind its panel, in front of all beyond
 */
export function apertureNodes(
  ap: Apertures,
  slot: THREE.Node<"float">,
  world: THREE.Node<"vec3">,
  viewZ: THREE.Node<"float">,
) {
  const ends = ap.ends.element(slot) as unknown as THREE.Node<"vec4">;
  const size = ap.sizes.element(slot) as unknown as THREE.Node<"vec4">;
  const [ax, az]: THREE.Node<"float">[] = [ends.x, ends.y];
  const [dx, dz]: THREE.Node<"float">[] = [ends.z.sub(ax), ends.w.sub(az)];
  const length: THREE.Node<"float"> = dx.mul(dx).add(dz.mul(dz)).sqrt().max(1e-4);
  const [ux, uz]: THREE.Node<"float">[] = [dx.div(length), dz.div(length)];
  const height: THREE.Node<"float"> = size.x;
  /** Its oval shrinks to its middle as it shuts, as the portal draws it */
  const open: THREE.Node<"float"> = size.z.max(0.001);
  /** How far into the wall, along its normal */
  const into = (x: THREE.Node<"float">, z: THREE.Node<"float">): THREE.Node<"float"> => x.mul(uz).sub(z.mul(ux));

  const behind = into(world.x.sub(ax), world.z.sub(az)).greaterThan(0);
  // where the line of sight to it crosses the plane, as a share of the way
  const ray = world.sub(cameraPosition);
  const t = into(ax.sub(cameraPosition.x), az.sub(cameraPosition.z)).div(into(ray.x, ray.z).max(1e-4));
  const hit = cameraPosition.add(ray.mul(t));
  // within the oval, inside its outline
  const along = hit.x.sub(ax).mul(ux).add(hit.z.sub(az).mul(uz));
  const nx = along
    .div(length.mul(0.5))
    .sub(1)
    .div(float(1).sub(apertureRim.div(length.mul(0.5))))
    .div(open);
  const halfHigh = height.sub(shaderConfig.padTop + shaderConfig.padBottom).mul(0.5);
  const ny = hit.y.sub(halfHigh.add(shaderConfig.padBottom)).div(halfHigh.sub(apertureRim)).div(open);
  // its shape, as the portal draws it
  const power: number = shaderConfig.squareness;
  const rounded = power === 2 ? nx.mul(nx).add(ny.mul(ny)) : pow(abs(nx), power).add(pow(abs(ny), power));
  const outside = selectAs<"float">(ny.lessThan(0), abs(nx).max(abs(ny)), rounded).greaterThan(1); // square below

  // their own depths squashed, so kept in order
  const squash = selectAs<"float">(behind, t.add(t.oneMinus().mul(apertureSquash)).add(1e-4), float(1));
  return {
    hidden: behind.and(outside),
    depth: viewZToLogarithmicDepth(viewZ.mul(squash), cameraNear, cameraFar),
    roomSlot: size.y,
  };
}

/** Metres of a portal's outline, which hides what is beyond too */
const apertureRim = float(0.05);
/** The share of their true depth behind a panel they keep */
const apertureSquash = 0.01;
