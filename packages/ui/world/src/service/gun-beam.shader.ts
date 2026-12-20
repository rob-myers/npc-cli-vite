import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import {
  abs,
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  Discard,
  Fn,
  float,
  floor,
  fract,
  hash,
  max,
  mix,
  mod,
  normalize,
  positionLocal,
  screenSize,
  sin,
  smoothstep,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { type GunUniforms, type GunView, seenBy } from "./gun.shader";
import { varyingAs } from "./tsl";

export const MAX_BEAM_SEGMENTS = 512;

export type BeamResources = ReturnType<typeof createBeamResources>;

/** One instance per beam segment shown, from its start to its end, with its ball there */
export function createBeamResources() {
  const { sides, segments } = beamShaderConfig;
  /** Its start and eased shown, its end and eased locked: `2` for a tracer fading, held at its end */
  const srcData = new Float32Array(MAX_BEAM_SEGMENTS * 4);
  const dstData = new Float32Array(MAX_BEAM_SEGMENTS * 4);
  /** Each end's npc's room slot, then whether they are lit — they fade with it as the npcs do */
  const roomData = new Float32Array(MAX_BEAM_SEGMENTS * 4);
  /** Its style's index in `beamStyles`, its seed, metres of a tracer's dash, and `1` if its end is lit */
  const lookData = new Float32Array(MAX_BEAM_SEGMENTS * 4);
  /** Its colour, and its width's scale */
  const colorData = new Float32Array(MAX_BEAM_SEGMENTS * 4);
  const attrs = [srcData, dstData, roomData, lookData, colorData].map((data) =>
    new THREE.InstancedBufferAttribute(data, data.length / MAX_BEAM_SEGMENTS).setUsage(THREE.DynamicDrawUsage),
  );

  /** A ribbon: `x` across it, `y + 0.5` how far along the beam */
  const beam = new THREE.PlaneGeometry(1, 1, 1, segments);
  const ball = new THREE.SphereGeometry(1, sides * 2, sides);
  const base = mergeGeometries([beam, ball], true); // a group apiece: beam, then ball

  const geo = new THREE.InstancedBufferGeometry();
  for (const key of ["position", "normal", "uv"]) geo.setAttribute(key, base.getAttribute(key));
  geo.setIndex(base.getIndex());
  for (const { start, count, materialIndex } of base.groups) geo.addGroup(start, count, materialIndex);
  ["beamSrc", "beamDst", "beamRooms", "beamLook", "beamColor"].forEach((key, i) => geo.setAttribute(key, attrs[i]));
  geo.instanceCount = 0;

  // additive, glowing over a dark floor — `Guns.syncTheme` lays them over a pale one instead
  const glowOpts = { depthWrite: false, forceSinglePass: true, blending: THREE.AdditiveBlending };
  const mats = [
    new THREE.MeshBasicNodeMaterial({
      name: "gun-beam-glow",
      transparent: true,
      ...glowOpts,
      side: THREE.DoubleSide,
    }),
    // seen through whomever it is in, e.g. a body part targeted from their far side
    new THREE.MeshBasicNodeMaterial({ name: "gun-beam-core", transparent: true, ...glowOpts, depthTest: false }),
  ];
  const mesh = new THREE.Mesh(geo, mats);
  mesh.frustumCulled = false;
  mesh.renderOrder = +5;

  return { mesh, mats, attrs, srcData, dstData, roomData, lookData, colorData };
}

type F = THREE.Node<"float">;

/** The beam's nodes, else with `tip` its end's ball */
export function beamNodes({ phase, gain }: GunUniforms, view: GunView, tip: boolean) {
  const cfg = beamShaderConfig;
  const src = attribute<"vec4">("beamSrc", "vec4");
  const dst = attribute<"vec4">("beamDst", "vec4");
  const [shown, locked] = [src.w, dst.w.min(1)];
  const fading = dst.w.greaterThan(1.5).select(1, 0) as F;
  const look = attribute<"vec4">("beamLook", "vec4");
  const tint = attribute<"vec4">("beamColor", "vec4");
  const t = tip ? float(1) : (positionLocal.y.add(0.5) as F);
  const d = dst.xyz.sub(src.xyz);
  const len = d.length();

  /** `1` if its style is `beamStyles[k]`, else `0` */
  const is = (k: number) => abs(look.x.sub(k)).lessThan(0.5).select(1, 0) as F;
  const jagged = is(1).add(is(2)); // lightning, tesla
  const crackling = is(3);
  const bolted = is(4);
  const tracing = is(5);
  /** Redrawn `hz` times a game second: wrapped, so a float keeps it exact */
  const tickOf = (hz: number) => mod(floor(phase.mul(hz)), 4096) as F;

  let p: THREE.Node<"vec3">;
  if (tip) {
    const side = normalize(vec3(d.z.negate(), 0, d.x).add(vec3(1e-4, 0, 0)));
    const normal = normalize(cross(side, d));
    const across = side.mul(positionLocal.x).add(normal.mul(positionLocal.z));
    const r = locked
      .mul(cfg.tipRadius)
      .mul(look.w)
      .mul(tint.w)
      .mul(mix(float(1), float(cfg.tracerTip), tracing));
    p = dst.xyz.add(across.add(normalize(d).mul(positionLocal.y)).mul(r).mul(shown)) as THREE.Node<"vec3">;
  } else {
    const c = mix(src.xyz, dst.xyz, t);
    const dir = normalize(d.add(vec3(0, 1e-5, 0)));
    /** Across the beam as seen, so the ribbon faces the camera */
    const side = normalize(cross(dir, cameraPosition.sub(c)).add(vec3(1e-5, 0, 0)));

    // lightning: a sideways offset, piecewise linear between hashed knots, pinned at both ends
    const seed = look.y.mul(1009).add(tickOf(cfg.jagHz).mul(7919));
    const noise = (knots: number, salt: number) => {
      const n = t.mul(knots);
      const i = floor(n);
      return mix(hash(seed.add(i).add(salt)), hash(seed.add(i).add(salt + 1)), fract(n)).sub(0.5);
    };
    const amp = len
      .mul(cfg.jagPerMetre)
      .min(cfg.jagMax)
      .mul(sin(t.mul(Math.PI)));
    const jag = noise(cfg.jagKnots, 0).add(noise(cfg.segments, 50000).mul(0.35)).mul(amp).mul(jagged);

    // static: its width flickers along it
    const flick = hash(floor(t.mul(cfg.segments)).add(tickOf(cfg.staticHz).mul(131)).add(look.y.mul(17)));
    const crackle = mix(float(1), flick.mul(1.4).add(0.3), crackling);
    const thin = mix(mix(float(1), float(cfg.jagWidth), jagged), float(cfg.tracerWidth), tracing);

    /** Pixels per metre across it, where it is */
    const clip = (q: THREE.Node<"vec3">) => cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(q, 1)));
    const [a0, a1] = [clip(c as THREE.Node<"vec3">), clip(c.add(side) as THREE.Node<"vec3">)];
    const pxPerMetre = a1.xy.div(a1.w).sub(a0.xy.div(a0.w)).mul(screenSize).mul(0.5).length();
    /** Its core's half-width: scaled by style, never under `minCorePx` across */
    /** Never under `minCorePx` across, scaled too */
    const least = tint.w.mul(cfg.minCorePx / 2).div(pxPerMetre.max(1e-3));
    const core = max(tint.w.mul(cfg.radius).mul(crackle).mul(thin), least);
    const across = positionLocal.x.mul(2).mul(core).mul(cfg.span);
    p = c.add(side.mul(jag.add(across)).mul(shown)) as THREE.Node<"vec3">;
  }
  const vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));

  const rooms = attribute<"vec4">("beamRooms", "vec4");
  const seen = seenBy(view);
  const name = (key: string) => (tip ? `vBall${key}` : `vBeam${key}`);
  /** As their npcs are: the ball the target, the beam each end nearer it */
  const vSeen = varyingAs<"float">(
    tip ? seen(rooms.y, rooms.w) : mix(seen(rooms.x, rooms.z), seen(rooms.y, rooms.w), t.mul(locked)),
    name("Seen"),
  );
  const vShown = varyingAs<"float">(shown, name("Shown"));
  const vLocked = varyingAs<"float">(locked, name("Locked"));
  const along = varyingAs<"float">(t, name("T"));
  const vColor = varyingAs<"vec3">(tint.xyz, name("Color"));
  /** Metres short of the end, where the beam meets the body part */
  const toEnd = varyingAs<"float">(t.oneMinus().mul(len), name("ToEnd"));
  /** `-1` to `1` across the ribbon */
  const vAcross = varyingAs<"float">(positionLocal.x.mul(2), name("Across"));
  const vSeed = varyingAs<"float">(look.y, name("Seed"));
  /** Fading, how far along a tracer's tail has gone: from the gun first */
  const vTail = varyingAs<"float">(
    shown.oneMinus().mul(cfg.tailRate).mul(fading).mul(tracing).sub(fading.mul(tracing).oneMinus()) as F,
    name("Tail"),
  );
  const vDash = varyingAs<"float">(look.z.max(0.05), name("Dash"));
  /** Its style, one-hot: jagged, crackling, bolted, tracing */
  const vStyle = varyingAs<"vec4">(vec4(jagged, crackling, bolted, tracing), name("Style"));
  /** Its length in metres */
  const vLen = varyingAs<"float">(len as F, name("Len"));
  /** Lightning's brightness, flickering as it is redrawn: the same along the segment */
  const vFlash = varyingAs<"float">(
    hash(look.y.add(tickOf(cfg.jagHz).mul(31)))
      .mul(0.3)
      .add(0.7)
      .mul(cfg.solid) as F,
    name("Flash"),
  );

  const colorNode = Fn(() => {
    /** A pulse, brightest at its head */
    const plain = mix(float(cfg.pulseBack), float(1), along).mul(cfg.solid);
    const crackleA = plain.mul(
      hash(floor(toEnd.mul(12)).add(tickOf(cfg.staticHz).mul(37)).add(vSeed))
        .mul(0.9)
        .add(0.3),
    );
    const { period, speed, dash, boltBase } = cfg;
    const boltT = fract(toEnd.div(period).add(phase.mul(speed / period)));
    const boltA = mix(
      float(boltBase),
      float(cfg.solid),
      smoothstep(0, 0.05, boltT).mul(smoothstep(dash, dash - 0.1, boltT)),
    );
    // a tracer: its dash's head at its end, the shot's front, a faint trail behind
    const behind = toEnd;
    const dashA = smoothstep(-0.01, 0.01, behind).mul(smoothstep(vDash, vDash.mul(0.6), behind));
    const trailA = smoothstep(0, vDash, behind)
      .mul(cfg.tracerTrail)
      .mul(toEnd.div(vLen.max(1e-3)).oneMinus());
    const tracerA = max(dashA.mul(cfg.solid), trailA);
    const others = vStyle.x.add(vStyle.y).add(vStyle.z).add(vStyle.w);
    const styled = plain
      .mul(others.oneMinus())
      .add(vFlash.mul(vStyle.x))
      .add(crackleA.mul(vStyle.y))
      .add(boltA.mul(vStyle.z))
      .add(tracerA.mul(vStyle.w));
    /** A solid core with a halo falling off to its edges */
    const off = abs(vAcross);
    const coreEdge = 1 / cfg.span;
    const profile = max(smoothstep(coreEdge * 1.3, coreEdge * 0.7, off), off.oneMinus().pow(2).mul(cfg.halo));
    // a tracer's dash is bright as it races out, before the shot has locked on
    const body = tip ? float(cfg.solid) : styled.mul(mix(vLocked, float(1), vStyle.w)).mul(profile);
    const bright = body.mul(gain).min(1);
    // its back end fades in, so it never ends abruptly in the air behind the front
    const back = tip ? float(1) : smoothstep(0, cfg.backSoft, along);
    const front = smoothstep(vTail, vTail.add(cfg.tailSoft), along).mul(back);
    const a = view.objectPick.notEqual(0).select(0, vShown.mul(vSeen).mul(bright).mul(front).mul(view.foldNode));
    Discard(a.lessThan(1 / 512));
    return vec4(vColor, a);
  })();

  return { vertexNode, colorNode };
}

export const beamShaderConfig = {
  /** Metres of half-width of the beam's core, and radius of the ball at its end */
  radius: 0.01,
  tipRadius: 0.035,
  /** The ribbon is `span` times its core's width, the rest a halo at most `halo` alpha */
  span: 3,
  halo: 0.35,
  /** Pixels across its core at least, however far */
  minCorePx: 2,
  /** The beam's alpha at its head, and the share of it at its back */
  solid: 0.9,
  pulseBack: 0.55,
  /** Lightning: redrawn `jagHz` times a second, kinked at `jagKnots` along it, aside by `jagPerMetre` of its length up to `jagMax` */
  jagHz: 16,
  jagKnots: 16,
  jagPerMetre: 0.06,
  jagMax: 0.2,
  jagWidth: 0.7,
  /** Static: its flicker's rate */
  staticHz: 30,
  /** Bolts: metres apart, metres a second, the share of each period lit, and the alpha between */
  period: 0.5,
  speed: 20,
  dash: 0.35,
  boltBase: 0.12,
  /** Tracer: its width and ball as multiples, and its faint trail's alpha. Its dash is per gun (`gunLooks`) */
  tracerWidth: 0.45,
  tracerTip: 0.35,
  tracerTrail: 0.18,
  /** Tracer fading: how fast its tail sweeps from the gun, done by this share of the fade, and how soft its edge */
  tailRate: 1.6,
  tailSoft: 0.15,
  /** The share of a segment its back end fades in over */
  backSoft: 0.35,
  /** The ball's sides, and the ribbon's lengthways segments: a multiple of `jagKnots` */
  sides: 6,
  segments: 48,
} as const;
