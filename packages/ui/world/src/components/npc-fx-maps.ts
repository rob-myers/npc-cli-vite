import {
  attribute,
  clamp,
  dot,
  float,
  min,
  mix,
  select,
  texture as tslTexture,
  uniform,
  uv,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { burningConfig, decayConfig, nervesConfig } from "../const.npc";
import { varyingAs } from "../service/tsl";
import type { State as WorldState } from "./World";

/**
 * Npc effects painted on the body as bound, each baked into a texture in the skin's uv layout.
 * A kind is drawn once, when an npc first shows it, so nothing is drawn or compiled before.
 */
export class NpcFxMaps {
  baked = new Set<FxMapKind>();
  baking = new Set<FxMapKind>();
  /** Kinds whose bake failed: never tried again, so their wearers show without the effect */
  failed = new Set<FxMapKind>();
  /** Each kind's texture node, shared by every npc material, read at `uv()` */
  nodes = new Map<FxMapKind, THREE.TextureNode>();
  /** Each kind's `1` once baked, `-1` if its bake failed: until baked its wearers are hidden, else seen without it */
  readies = new Map<FxMapKind, THREE.UniformNode<"float", number>>();
  /** Each kind's target, drawn into before any material reads it, else three remakes its texture under them */
  targets = new Map<FxMapKind, THREE.RenderTarget>();

  /** Bakes `kind` unless done or under way. Cheap, so `setFx` may call it every tick */
  ensure(kind: FxMapKind, w: WorldState) {
    if (!this.baked.has(kind) && !this.baking.has(kind) && !this.failed.has(kind)) void this.bake(kind, w);
  }

  /** Bakes `kind` off the main thread's critical path: its pipeline is compiled asynchronously */
  async bake(kind: FxMapKind, w: WorldState) {
    this.baking.add(kind);
    const def: FxMapDef = fxMapDefs[kind];
    const material = new THREE.MeshBasicNodeMaterial({
      name: `npc-fx-map-${kind}`,
      side: THREE.DoubleSide,
      blending: THREE.NoBlending,
      depthTest: false,
      depthWrite: false,
    });
    let source: THREE.CanvasTexture | undefined;
    try {
      // until booted a draw whose pipeline is not ready is skipped (`deferPipelines`), so the bake would draw nothing
      while (!((w.e?.bootedAt ?? 0) > 0)) await new Promise((resolve) => requestAnimationFrame(resolve));
      const renderer = await soon(() => w.r3f?.gl as THREE.WebGPURenderer | undefined);
      const geometry = await soon(
        () => (w.npc?.gltf?.scene.getObjectByProperty("isSkinnedMesh", true) as THREE.Mesh | undefined)?.geometry,
      );
      source = def.source === undefined ? undefined : await loadSource(def.source, def.size);
      material.vertexNode = vec4(uv().x.mul(2).sub(1), uv().y.oneMinus().mul(2).sub(1), 0, 1); // v down, as a texture's rows
      const bind = varyingAs<"vec3">(attribute<"vec3">("position", "vec3"), "vFxBind");
      material.fragmentNode = def.paint(bind, source === undefined ? undefined : tslTexture(source));
      // a scene of its own, so compile and draw share a cache key, else the draw makes its pipeline again, synchronously
      const scene = new THREE.Scene().add(Object.assign(new THREE.Mesh(geometry, material), { frustumCulled: false }));
      const camera = new THREE.OrthographicCamera();
      /** Runs `fn` drawing into the target, restoring the renderer's at once, so no frame of the World's lands in it */
      const intoTarget = <T>(fn: () => T) => {
        const [before, face, level, mrt] = [
          renderer.getRenderTarget(),
          renderer.getActiveCubeFace(),
          renderer.getActiveMipmapLevel(),
          renderer.getMRT(),
        ];
        renderer.setMRT(null);
        renderer.setRenderTarget(this.target(kind));
        try {
          return fn();
        } finally {
          renderer.setRenderTarget(before, face, level);
          renderer.setMRT(mrt);
        }
      };
      await intoTarget(() => renderer.compileAsync(scene, camera)); // for the target, read as it starts
      intoTarget(() => renderer.render(scene, camera));
      this.node(kind).value = this.target(kind).texture; // the same texture on a re-bake
      this.ready(kind).value = 1;
      this.baked.add(kind);
      w.r3f?.invalidate();
    } catch (e) {
      // never hidden for good: its wearers show without it
      console.warn(`npc fx map ${kind}: bake failed`, e);
      this.failed.add(kind);
      this.ready(kind).value = -1;
      w.r3f?.invalidate();
    } finally {
      material.dispose();
      source?.dispose();
      this.baking.delete(kind);
    }
  }

  node(kind: FxMapKind) {
    let node = this.nodes.get(kind);
    // its own 1px stand-in until baked: kinds sharing one would share one binding, each reading the first baked
    if (node === undefined) this.nodes.set(kind, (node = tslTexture(createTarget(1).texture)));
    return node;
  }

  ready(kind: FxMapKind) {
    let ready = this.readies.get(kind);
    if (ready === undefined) this.readies.set(kind, (ready = uniform(0)));
    return ready;
  }

  /** What each channel of `kind`'s map does in the npc material, for the debug menu's **npc maps** */
  channelsOf(kind: FxMapKind) {
    return fxMapDefs[kind].channels;
  }

  /** Bakes again whatever was baked, into the same targets, e.g. from a new model */
  reset(w: WorldState) {
    const kinds = [...this.baked];
    this.baked.clear();
    for (const kind of kinds) this.ensure(kind, w);
  }

  target(kind: FxMapKind) {
    let target = this.targets.get(kind);
    if (target === undefined) this.targets.set(kind, (target = createTarget(fxMapDefs[kind].size)));
    return target;
  }
}

export function isFxMapKind(kind: string): kind is FxMapKind {
  return kind in fxMapDefs;
}

export type FxMapKind = keyof typeof fxMapDefs;

/** Rgba of `burning`: flame noise in tall tongues, char noise, noise to make its spread ragged, a flicker phase */
function paintBurning(bind: THREE.Node<"vec3">): THREE.Node<"vec4"> {
  const { flame, charScale } = burningConfig;
  const tall = bind.div(vec3(flame.across, flame.up, flame.across));
  const tongues = valueNoise(tall)
    .mul(0.65)
    .add(valueNoise(tall.mul(2.3).add(7.7)).mul(0.35));
  const char = valueNoise(bind.div(charScale).add(31.1))
    .mul(0.6)
    .add(valueNoise(bind.div(charScale * 2.5).add(3.3)).mul(0.4));
  return vec4(tongues, char, valueNoise(bind.div(0.12).add(53.9)), valueNoise(bind.div(0.07).add(91.3)));
}

/** Rgba of `decay`: stain noise, grime noise with pits in its top half, half the distance to a crack in widths, hole noise */
function paintDecay(bind: THREE.Node<"vec3">): THREE.Node<"vec4"> {
  const { cracks, rot } = decayConfig;
  const q = bind.div(rot.scale);
  const noise = (scale: number, offset: number) => valueNoise(q.mul(scale).add(offset));
  const n = noise(1, 0).mul(0.55).add(noise(2.1, 17.1).mul(0.3)).add(noise(4.7, 5.3).mul(0.15));
  const low = min(noise(0.45, 41.7), 0.98);
  const pit = select(hash3(bind.div(rot.texel).floor()).lessThan(rot.pits), float(1), float(0));
  const crackOf = (scale: number, width: number) =>
    noise(scale, 11.3 * scale)
      .sub(0.5)
      .abs()
      .div(width);
  const crack = min(crackOf(cracks.scale, cracks.width), crackOf(cracks.scale * 2.7, cracks.width * cracks.fine));
  const h = noise(0.8, 73.1).mul(0.7).add(n.mul(0.3));
  return vec4(n, low.add(pit).mul(0.5), min(crack.mul(0.5), 1), h);
}

/** Rgba of `nerves`: when they reach here, the drawing's alpha, its kind in quarters (sheath, core, muscle, striation), `1` */
function paintNerves(bind: THREE.Node<"vec3">, drawn?: THREE.Node<"vec4">): THREE.Node<"vec4"> {
  const { reach, ragged } = nervesConfig;
  const spine = vec3(0, clamp(bind.y, 0.75, 1.55), 0);
  const spread = bind
    .distance(spine)
    .div(reach)
    .mul(1 - ragged)
    .add(valueNoise(bind.div(0.15)).mul(ragged));
  const [r, g] = [drawn?.r ?? float(0), drawn?.g ?? float(0)];
  const nerve = select(r.greaterThan(0.5), float(1), float(0));
  const flesh = select(g.greaterThan(0.45), float(3), float(2));
  return vec4(min(spread, 1), drawn?.a ?? 0, select(g.greaterThan(0.25), flesh, nerve).add(0.5).div(4), 1);
}

/** An image drawn `size` square, e.g. an svg, as a texture in the skin's uv layout */
async function loadSource(url: string, size: number) {
  const image = new Image();
  image.src = import.meta.env.DEV ? `${url}?t=${Date.now()}` : url; // redrawn in DEV, so never cached
  await image.decode();
  const canvas = Object.assign(document.createElement("canvas"), { width: size, height: size });
  canvas.getContext("2d")?.drawImage(image, 0, 0, size, size);
  const texture = new THREE.CanvasTexture(canvas);
  texture.flipY = false; // as the model's uvs, from glTF
  texture.minFilter = texture.magFilter = THREE.NearestFilter;
  texture.generateMipmaps = false;
  return texture;
}

function createTarget(size: number) {
  const target = new THREE.RenderTarget(size, size, { depthBuffer: false });
  target.texture.minFilter = target.texture.magFilter = THREE.NearestFilter;
  return target;
}

/** A random number in `[0, 1)` for each point, without `sin` */
function hash3(p: THREE.Node<"vec3">) {
  const f = p.mul(0.1031).fract();
  const r = f.add(dot(f, f.zyx.add(31.32)));
  return r.x.add(r.y).mul(r.z).fract();
}

/** Smooth noise in `[0, 1)`, a hash at each whole point */
function valueNoise(p: THREE.Node<"vec3">) {
  const [i, f] = [p.floor(), p.fract()];
  const hash = (o: [number, number, number]) => hash3(i.add(vec3(...o)));
  const s = f.mul(f).mul(f.mul(-2).add(3));
  const plane = (z: number) =>
    mix(mix(hash([0, 0, z]), hash([1, 0, z]), s.x), mix(hash([0, 1, z]), hash([1, 1, z]), s.x), s.y);
  return mix(plane(0), plane(1), s.z);
}

type FxMapDef = {
  size: number;
  /** What each channel does in the npc material (`fxMapped`) */
  channels: Record<"r" | "g" | "b" | "a", string>;
  /** An image drawn into the map, read by `paint` at `uv()` */
  source?: string;
  paint: (bind: THREE.Node<"vec3">, drawn?: THREE.Node<"vec4">) => THREE.Node<"vec4">;
};

const fxMapDefs = {
  burning: {
    size: 256,
    paint: paintBurning,
    channels: {
      r: "Flame noise in tall tongues. Over burn.from, shifted by a rising flicker, a flame shows where the fire has reached.",
      g: "Char noise. Where the fire has reached, the skin under char.cover is black, else darkened.",
      b: "Noise making the spread ragged. The fire reaches as far from fxOrigin as fxAmount, by default climbing from the feet.",
      a: "Flicker phase, so neighbouring flames flicker apart.",
    },
  },
  decay: {
    size: 256,
    paint: paintDecay,
    channels: {
      r: "Stain noise. Below fxAmount × cover the skin is stained, with a dark rim at the edge and lesions deepest in.",
      g: "Grime noise, darkening the skin and tinting stains from mould to bruise. Its top half marks pits, dark specks in a stain.",
      b: "Half the distance to a crack, in crack widths. Below half of fxAmount a crack is drawn.",
      a: "Hole noise. Below fxAmount × share the skin is cut away, with a charred rim just above it.",
    },
  },
  nerves: {
    size: 256,
    source: "/fx/nerves.svg",
    paint: paintNerves,
    channels: {
      r: "Spread from the spine, ragged by noise. Below fxAmount the drawing shows, so it reaches outward as the effect grows.",
      g: "The drawing's alpha: how much of it covers the skin here.",
      b: "What the drawing is here, by quarters: nerve sheath, nerve core, muscle, striation. Each takes its colour from nervesConfig.",
      a: "Unused, always 1.",
    },
  },
} as const satisfies Record<string, FxMapDef>;

/** `get`'s value once defined, checked each frame for `soonFrames` frames, else it throws */
async function soon<T>(get: () => T | undefined): Promise<T> {
  for (let i = 0; i < soonFrames; i++) {
    const value = get();
    if (value !== undefined) return value;
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  throw Error("not ready in time");
}

/** Frames a bake waits for the renderer and model, about 10s */
const soonFrames = 600;
