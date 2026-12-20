import {
  atan,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  cross,
  Discard,
  Fn,
  float,
  hash,
  mix,
  normalize,
  positionLocal,
  smoothstep,
  uniform,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type GunUniforms, type GunView, seenBy } from "./gun.shader";
import type { GunKind } from "./gun-model";
import { varyingAs } from "./tsl";

export const MAX_FLASHES = 32;

export type FlashResources = ReturnType<typeof createFlashResources>;

/** One instance per muzzle flash still showing */
export function createFlashResources() {
  /** Its muzzle, and the game seconds it fired */
  const atData = new Float32Array(MAX_FLASHES * 4);
  /** Its barrel's way, unit, and its size */
  const dirData = new Float32Array(MAX_FLASHES * 4);
  /** Its spikes' pairs, its stretch along and across the barrel, and whether it spins — see `flashLooks` */
  const shapeData = new Float32Array(MAX_FLASHES * 4);
  /** Its room slot, and whether it is lit */
  const roomData = new Float32Array(MAX_FLASHES * 2);
  const attrs = [atData, dirData, shapeData, roomData].map((data) =>
    new THREE.InstancedBufferAttribute(data, data.length / MAX_FLASHES).setUsage(THREE.DynamicDrawUsage),
  );

  const base = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  for (const key of ["position", "normal", "uv"]) geo.setAttribute(key, base.getAttribute(key));
  geo.setIndex(base.getIndex());
  ["flashAt", "flashDir", "flashShape", "flashRooms"].forEach((key, i) => geo.setAttribute(key, attrs[i]));
  geo.instanceCount = 0;

  const mat = new THREE.MeshBasicNodeMaterial({
    name: "gun-flash",
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = +5;
  /** Every flash's colour, deeper over a pale deck — see `Guns.syncTheme` */
  const color = uniform(new THREE.Color(flashConfig.color));

  return { mesh, mat, attrs, atData, dirData, shapeData, roomData, color };
}

type F = THREE.Node<"float">;

/** A star facing the camera, its spikes about a white-hot core, stretched along the barrel as seen, gone in `secs` */
export function flashNodes({ phase, gain }: GunUniforms, view: GunView, color: THREE.Node<"color">) {
  const cfg = flashConfig;
  const at = attribute<"vec4">("flashAt", "vec4");
  const dir = attribute<"vec4">("flashDir", "vec4");
  const shape = attribute<"vec4">("flashShape", "vec4");
  const rooms = attribute<"vec2">("flashRooms", "vec2");
  const age = phase.sub(at.w).div(cfg.secs).clamp(0, 1);

  const way = normalize(dir.xyz.add(vec3(0, 0, 1e-5)));
  const normal = normalize(cameraPosition.sub(at.xyz));
  // its up along the barrel, as seen
  const side = normalize(cross(normal, way).add(vec3(1e-5, 0, 0)));
  const up = cross(side, normal);
  const [long, wide] = [shape.y, shape.z];
  const r = dir.w.mul(cfg.radius);
  // a little ahead of the muzzle, its stretch ahead of that
  const centre = at.xyz.add(way.mul(r.mul(long.sub(1)).add(cfg.ahead)));
  const p = centre.add(
    side
      .mul(positionLocal.x.mul(wide))
      .add(up.mul(positionLocal.y.mul(long)))
      .mul(r),
  );
  const vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));

  const vAt = varyingAs<"vec2">(positionLocal.xy, "vFlashAt");
  const vAge = varyingAs<"float">(age as F, "vFlashAge");
  const vSeen = varyingAs<"float">(seenBy(view)(rooms.x, rooms.y), "vFlashSeen");
  const vSpikes = varyingAs<"float">(shape.x, "vFlashSpikes");
  /** Off the barrel, a spin's at random each shot */
  const vTurn = varyingAs<"float">(hash(at.w.mul(997)).mul(Math.PI).mul(shape.w) as F, "vFlashTurn");

  const colorNode = Fn(() => {
    const d = vAt.length();
    const spikes = cos(atan(vAt.x, vAt.y).mul(vSpikes).add(vTurn)).abs().pow(6);
    const star = smoothstep(1, 0, d.div(mix(float(0.35), float(1), spikes)))
      .max(smoothstep(0.45, 0, d))
      .mul(vAge.oneMinus().pow(2));
    const a = view.objectPick.notEqual(0).select(0, star.mul(gain).min(1).mul(vSeen).mul(view.foldNode));
    Discard(a.lessThan(1 / 512));
    return vec4(mix(color, vec3(1, 1, 0.92), smoothstep(0.4, 0, d)), a);
  })();

  return { vertexNode, colorNode };
}

export const flashConfig = {
  /** Game seconds each lives */
  secs: 0.09,
  /** Metres of its radius before its size, and ahead of the muzzle */
  radius: 0.09,
  ahead: 0.05,
  /** Every flash's colour, whatever its gun's trace */
  color: "#ffc978",
} as const;

/**
 * Each gun's flash: its spikes' pairs, its stretch along and across the barrel, and whether it spins each shot.
 * Its size is `gunLooks[kind].flash`
 */
export const flashLooks: Record<GunKind, { spikes: number; long: number; wide: number; spin: boolean }> = {
  phaser: { spikes: 3, long: 1, wide: 1, spin: false },
  pistol: { spikes: 3, long: 1, wide: 1, spin: false },
  smg: { spikes: 2, long: 1, wide: 1, spin: true },
  shotgun: { spikes: 4, long: 0.8, wide: 1.7, spin: false },
  rifle: { spikes: 1, long: 2.2, wide: 1, spin: false },
  lightning: { spikes: 3, long: 1, wide: 1, spin: false },
};
