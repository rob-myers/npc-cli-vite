import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  Discard,
  Fn,
  float,
  fract,
  mix,
  positionLocal,
  pow,
  sin,
  smoothstep,
  uniform,
  varying,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import type { FadeRooms } from "../components/fade-rooms";
import { selectAs } from "./tsl";

export const MAX_PORTALS = 64;

/** Floats a portal: `portalEnds`, `portalFx`, four each */
export const portalStride = 8;

export type PortalResources = ReturnType<typeof createPortalResources>;

export function createPortalResources() {
  const data = new Float32Array(MAX_PORTALS * portalStride);
  const buffer = new THREE.InstancedInterleavedBuffer(data, portalStride).setUsage(THREE.DynamicDrawUsage);
  /** `x` runs along it and `y` up it, each `0` to `1` */
  const base = new THREE.PlaneGeometry(1, 1).translate(0.5, 0.5, 0);
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", base.getAttribute("position"));
  geo.setIndex(base.getIndex());
  ["portalEnds", "portalFx"].forEach((key, i) =>
    geo.setAttribute(key, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)),
  );
  geo.instanceCount = 0;

  const mat = new THREE.MeshBasicNodeMaterial({
    name: "portal",
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    side: THREE.FrontSide, // which faces out of its wall: none is seen from beyond it
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.visible = false;
  mesh.renderOrder = 4.5; // over the walls it stands before

  return {
    mesh,
    mat,
    data,
    buffer,
    /** Game seconds, for anything of it that moves */
    time: uniform(0),
  };
}

type PortalView = {
  objectPick: THREE.UniformNode<"float", number>;
  foldNode: THREE.UniformNode<"float", number>;
  fadeRoomsFx: FadeRooms;
};

/**
 * A portal, by instance: its ends `a` then `b` in the plan; its room's slot, how open it is, its height and a seed.
 * An oval with a bold outline, through which a dark corridor runs back into the wall: faked, by where each pixel's
 * line of sight would meet the corridor's floor, walls, ceiling or far end
 */
export function portalNodes(res: PortalResources, view: PortalView) {
  const c = shaderConfig;
  const { time } = res;
  const ends = attribute<"vec4">("portalEnds", "vec4");
  const fx = attribute<"vec4">("portalFx", "vec4");

  const [dx, dz]: THREE.Node<"float">[] = [ends.z.sub(ends.x), ends.w.sub(ends.y)];
  const length: THREE.Node<"float"> = dx.mul(dx).add(dz.mul(dz)).sqrt();
  const along: THREE.Node<"float"> = positionLocal.x.mul(length);
  const up: THREE.Node<"float"> = positionLocal.y.mul(fx.z);
  const [wx, wy, wz]: THREE.Node<"float">[] = [
    ends.x.add(dx.mul(positionLocal.x)),
    up,
    ends.y.add(dz.mul(positionLocal.x)),
  ];
  const vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(wx, wy, wz, 1)));

  // floats apiece: a vector of them is TS2590, "too complex to represent"
  const vAlong = varying(along, "vPortalAlong");
  const vUp = varying(up, "vPortalUp");
  const vLength = varying(length, "vPortalLength");
  const vHeight = varying(fx.z, "vPortalHeight");
  const vOpen = varying(fx.y, "vPortalOpen");
  /** How much its hatching shows: fading out and back in, each portal in its own time */
  const vHatch = varying(
    sin(
      time
        .div(c.hatchFadeSecs)
        .add(fx.w)
        .mul(Math.PI * 2),
    )
      .mul(0.5)
      .add(0.5),
    "vPortalHatch",
  );
  const vSeen = varying(view.fadeRoomsFx.getVisiblity(fx.x), "vPortalSeen");
  const [vWx, vWy, vWz] = [wx, wy, wz].map((n, i) => varying(n, `vPortalWorld${i}`));
  /** The unit way along it, from `a` to `b` */
  const [vUx, vUz] = [dx.div(length), dz.div(length)].map((n, i) => varying(n, `vPortalDir${i}`));

  const colorNode = Fn(() => {
    // its shape, as if fully open: an oval, squarer by `squareness`, square below. Metres out of it
    const open = vOpen.max(0.001);
    const ay: THREE.Node<"float"> = vHeight.sub(c.padTop + c.padBottom).mul(0.5);
    const ax: THREE.Node<"float"> = vLength.mul(0.5);
    const cy = ay.add(c.padBottom);
    const [nx, ny] = [abs(vAlong.sub(ax).div(open).div(ax)), abs(vUp.sub(cy).div(open).div(ay))];
    const power: number = c.squareness;
    // an oval needs multiplies alone, where `pow` is a log and an exp
    const rn: THREE.Node<"float"> =
      power === 2 ? nx.mul(nx).add(ny.mul(ny)).sqrt() : pow(pow(nx, power).add(pow(ny, power)), 1 / power);
    const [gx, gy]: THREE.Node<"float">[] =
      power === 2 ? [nx.div(ax), ny.div(ay)] : [pow(nx, power - 1).div(ax), pow(ny, power - 1).div(ay)];
    const steep = gx.mul(gx).add(gy.mul(gy)).sqrt();
    const grad = power === 2 ? steep.div(rn.max(0.001)) : pow(rn.max(0.001), 1 - power).mul(steep);
    // square below its middle: there, metres out of a box
    const box = nx.sub(1).mul(ax).max(ny.sub(1).mul(ay));
    const dist = selectAs<"float">(vUp.lessThan(cy), box, rn.sub(1).div(grad.max(0.001))).mul(open);
    const aa = c.aa;
    const inside = smoothstep(aa, -aa, dist);
    const outline = smoothstep(-c.outline - aa, -c.outline + aa, dist);

    // the line of sight: along it, up, and into the wall
    const [vx, vy, vz] = [vWx.sub(cameraPosition.x), vWy.sub(cameraPosition.y), vWz.sub(cameraPosition.z)];
    const du = vx.mul(vUx).add(vz.mul(vUz));
    const dd = vx.mul(vUz).sub(vz.mul(vUx)).max(1e-4);
    /** Its sign kept, never too near `0` to divide by */
    const nonZero = (n: THREE.Node<"float">) => selectAs<"float">(n.lessThan(0), n.min(-1e-4), n.max(1e-4));
    const [su, sy] = [nonZero(du), nonZero(vy)];

    // the corridor is the oval's box, `depth` deep: where the line first leaves it
    const tu = selectAs<"float">(su.greaterThan(0), vLength, float(0)).sub(vAlong).div(su);
    const ty = selectAs<"float">(sy.greaterThan(0), vHeight, float(0)).sub(vUp).div(sy);
    const tFar = float(c.depth).div(dd);
    const t = tu.min(ty).min(tFar);
    const [hu, hy, hd] = [vAlong.add(du.mul(t)), vUp.add(vy.mul(t)), dd.mul(t)];
    const [onSide, onFar] = [tu.lessThanEqual(ty.min(tFar)), tFar.lessThanEqual(tu.min(ty))];
    const onFloor = onSide.or(onFar).not().and(sy.lessThan(0));

    // flat colours a face, and bold lines along its edges and across every `seam` metres
    const [floorColor, wallColor, ceilColor, lineColor, rimColor] = [
      c.floor,
      c.wall,
      c.ceiling,
      c.line,
      c.outlineColor,
    ].map((hex) => vec3(...new THREE.Color(hex).toArray()));
    const face = selectAs<"vec3">(onSide, wallColor, selectAs<"vec3">(onFloor, floorColor, ceilColor));
    const toEdge = selectAs<"float">(
      onSide,
      hy.min(vHeight.sub(hy)),
      selectAs<"float">(onFar, hu.min(vLength.sub(hu)).min(hy.min(vHeight.sub(hy))), hu.min(vLength.sub(hu))),
    );
    const seam = fract(hd.div(c.seam));
    const toSeam = selectAs<"float">(onFar, float(1), seam.min(seam.oneMinus()).mul(c.seam));
    const lined = smoothstep(c.lineWidth + aa, c.lineWidth - aa, toEdge.min(toSeam));
    // darker going back, black by `darkAt`
    const shade = smoothstep(0, c.darkAt, hd).oneMinus();
    const corridor = mix(face, lineColor, lined).mul(shade);

    // slanted hatching laid over it, as a shield's, faint
    const slant = fract(vAlong.add(vUp).div(c.hatchGap));
    const hatched = smoothstep(c.hatchWidth / c.hatchGap + 0.01, c.hatchWidth / c.hatchGap, slant.min(slant.oneMinus()))
      .mul(c.hatchAlpha)
      .mul(vHatch);
    const hatchColor = vec3(...new THREE.Color(c.hatchColor).toArray());

    const a = view.objectPick.notEqual(0).select(0, vSeen.mul(inside).mul(view.foldNode));
    Discard(a.lessThan(1 / 512));
    return vec4(mix(mix(corridor, hatchColor, hatched), rimColor, outline), a);
  })();

  return { vertexNode, colorNode };
}

export const shaderConfig = {
  /** Flat colours: its outline, and the corridor's floor, walls, ceiling and lines, bluish */
  outlineColor: "#111315",
  floor: "#1d2a3c",
  wall: "#16202e",
  ceiling: "#0f1620",
  line: "#30475f",
  /** Metres: its outline's width, and the soft edge of anything drawn */
  outline: 0.05,
  aa: 0.004,
  /** Its shape: `2` an oval, higher a rounder rect */
  squareness: 4,
  /** Metres it stops short of the ceiling, and of the floor: little there, or a foot passes its edge */
  padTop: 0.15,
  padBottom: 0.02,
  /** Its hatching: metres between slanted lines, their half width, how strong and what colour */
  hatchGap: 0.14,
  hatchWidth: 0.009,
  hatchAlpha: 0.08,
  /** …seconds to fade out and back in */
  hatchFadeSecs: 4,
  hatchColor: "#5f676e",
  /** The corridor: metres deep, between seams, and its lines' half width */
  depth: 6,
  seam: 1,
  lineWidth: 0.015,
  /** …black by these metres back, where those in its pocket wait */
  darkAt: 4.5,
} as const;
