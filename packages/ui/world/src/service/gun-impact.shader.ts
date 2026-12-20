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
  floor,
  fract,
  hash,
  mod,
  normalize,
  positionLocal,
  sin,
  smoothstep,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type GunUniforms, type GunView, seenBy } from "./gun.shader";
import { varyingAs } from "./tsl";

export const MAX_IMPACTS = 64;

export type ImpactResources = ReturnType<typeof createImpactResources>;

/** One instance per impact still fading: sparks where a shot landed */
export function createImpactResources() {
  /** Where it landed, and the game seconds it did */
  const atData = new Float32Array(MAX_IMPACTS * 4);
  /** Its colour, and its size */
  const lookData = new Float32Array(MAX_IMPACTS * 4);
  /** Its room slot, whether it is lit, and its sparks' thickness */
  const roomData = new Float32Array(MAX_IMPACTS * 4);
  const attrs = [atData, lookData, roomData].map((data) =>
    new THREE.InstancedBufferAttribute(data, data.length / MAX_IMPACTS).setUsage(THREE.DynamicDrawUsage),
  );

  const base = new THREE.PlaneGeometry(2, 2);
  const geo = new THREE.InstancedBufferGeometry();
  for (const key of ["position", "normal", "uv"]) geo.setAttribute(key, base.getAttribute(key));
  geo.setIndex(base.getIndex());
  ["impactAt", "impactLook", "impactRooms"].forEach((key, i) => geo.setAttribute(key, attrs[i]));
  geo.instanceCount = 0;

  // as the beams: added over a dark deck, laid over a pale one. Depth tested, drawn towards the camera
  const mat = new THREE.MeshBasicNodeMaterial({
    name: "gun-impact",
    transparent: true,
    depthWrite: false,
    forceSinglePass: true,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = +5;

  return { mesh, mat, attrs, atData, lookData, roomData };
}

type F = THREE.Node<"float">;

/** Sparks out from where it landed every way, some foreshortened, slowing and fading. Each impact's own by its seed */
export function impactNodes({ phase, gain }: GunUniforms, view: GunView) {
  const cfg = impactShaderConfig;
  const at = attribute<"vec4">("impactAt", "vec4");
  const look = attribute<"vec4">("impactLook", "vec4");
  const rooms = attribute<"vec4">("impactRooms", "vec4");
  /** `0` as it lands, `1` as it is gone: `phase` is game seconds */
  const age = phase.sub(at.w).div(cfg.secs).clamp(0, 1);

  const normal = normalize(cameraPosition.sub(at.xyz));
  const side = normalize(cross(normal, vec3(0, 1, 0)).add(vec3(1e-5, 0, 0)));
  const up = cross(side, normal);
  // drawn towards the camera along the view ray, so whom it met never hides it
  const centre = at.xyz.add(normal.mul(cfg.forward));
  const p = centre.add(side.mul(positionLocal.x).add(up.mul(positionLocal.y)).mul(look.w.mul(cfg.reach)));
  const vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));

  const vAt = varyingAs<"vec2">(positionLocal.xy, "vImpactAt");
  const vAge = varyingAs<"float">(age as F, "vImpactAge");
  const vSeen = varyingAs<"float">(seenBy(view)(rooms.x, rooms.y), "vImpactSeen");
  const vThick = varyingAs<"float">(rooms.z.max(0.1), "vImpactThick");
  const vColor = varyingAs<"vec3">(look.xyz, "vImpactColor");
  /** Its own, by where it is, so no two match, e.g. a shotgun's */
  const vSeed = varyingAs<"float">(
    hash(at.x.mul(12.9898).add(at.z.mul(78.233)).add(at.y.mul(37.719)).add(fract(at.w).mul(17.3))) as F,
    "vImpactSeed",
  );

  const colorNode = Fn(() => {
    const fade = vAge.oneMinus();
    /** Out fast, then slowing: as far as any spark's head */
    const out = fade.pow(2).oneMinus();
    // beyond every head, no spark reaches yet
    const width = vThick.mul(cfg.sparkWidth);
    Discard(vAt.length().greaterThan(out.add(width)));
    // a spark to each slice of the turn: this pixel tests its own slice's and its neighbours', whatever their number
    const turn = atan(vAt.y, vAt.x)
      .div(2 * Math.PI)
      .add(vSeed);
    const slice = floor(turn.mul(cfg.sparks));
    let sparks = float(0) as F;
    for (const k of [-1, 0, 1]) {
      const nth = slice.add(k);
      /** One hash a spark: its stray in its slice, foreshortening, pace and whether it is thrown, from its fractions */
      const h = hash(vSeed.add(mod(nth, cfg.sparks).mul(7.13)));
      const [depth, pace, kept] = [fract(h.mul(7.31)), fract(h.mul(13.7)), fract(h.mul(31.3))];
      const angle = nth
        .add(0.5)
        .add(h.sub(0.5).mul(cfg.sparkJitter))
        .div(cfg.sparks)
        .sub(vSeed)
        .mul(2 * Math.PI);
      const [c, s] = [cos(angle), sin(angle)];
      const along = vAt.x.mul(c).add(vAt.y.mul(s));
      const across = vAt.x.mul(s).sub(vAt.y.mul(c));
      /** Shorter as if thrown towards or away from the camera, and its own pace */
      const head = out
        .mul(depth.mul(1 - cfg.sparkNear).add(cfg.sparkNear))
        .mul(pace.mul(cfg.sparkPace).add(1 - cfg.sparkPace));
      const off = vec2(along.sub(along.clamp(head.mul(cfg.sparkTail), head)), across).length();
      sparks = sparks.max(smoothstep(width, 0, off).mul(kept.greaterThan(cfg.sparkSkip).select(1, 0))) as F;
    }
    const bright = sparks.mul(fade.pow(1.5)).mul(cfg.sparkAlpha).mul(gain).min(1);
    const a = view.objectPick.notEqual(0).select(0, bright.mul(vSeen).mul(view.foldNode));
    Discard(a.lessThan(1 / 512));
    return vec4(vColor, a);
  })();

  return { vertexNode, colorNode };
}

export const impactShaderConfig = {
  /** Game seconds each lives */
  secs: 0.45,
  /** Metres its sparks reach, before its size */
  reach: 0.2,
  /** Metres it is drawn towards the camera, more than a body is thick */
  forward: 0.2,
  /**
   * Its sparks: how many, how far each strays in its slice, the chance each is skipped, the least share of its length
   * seen end on, how much its pace varies, its back end's share of its length, its half-width, and their alpha
   */
  sparks: 24,
  sparkJitter: 0.7,
  sparkSkip: 0.3,
  sparkNear: 0.3,
  sparkPace: 0.5,
  sparkTail: 0.4,
  sparkWidth: 0.045,
  sparkAlpha: 0.2,
} as const;

/** Its size on someone */
export const impactSize = { onNpc: 1.5 } as const;
