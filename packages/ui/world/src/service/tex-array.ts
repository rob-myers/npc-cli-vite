import { debug, hashJson, warn } from "@npc-cli/util/legacy/generic";
import * as THREE from "three";
import type { WebGPURenderer } from "three/webgpu";

interface TexArrayOpts {
  numTextures: number;
  /** Minimum `1` */
  width: number;
  /** Minimum `1` */
  height: number;
  /** key for cached canvas context */
  ctKey: string;
  type?: typeof THREE.UnsignedByteType | typeof THREE.FloatType;
  force?: boolean;
  /**
   * Above `1` this samples smoothly with mipmaps, so a texture seen edge-on stops crawling —
   * the fix for a decor screen viewed from the side. Costs a mip chain per layer, and lets
   * neighbours in an atlas bleed into each other at the coarsest levels.
   */
  anisotropy?: number;
  /**
   * Whether the texels carry sRGB-encoded COLOUR, decoded into the linear working space on
   * sampling. Off by default, since an array holding DATA must arrive exactly as written —
   * but without it a colour authored as `#444` is lifted to about `#8d` by the pipeline's
   * own sRGB encode, having never taken the matching decode
   */
  srgb?: boolean;
  /**
   * Write each layer by copying the canvas GPU-side, rather than reading its pixels back and
   * keeping a CPU mirror. For the big arrays: at the floor's size `getImageData` and the copy
   * into the mirror were hundreds of ms of the boot. Needs `renderer` before the first
   * `updateIndex`. The layers then live only on the GPU: `update` cannot re-upload them, and
   * `tex.image.data` is `null`, so the mirror's memory is never taken
   */
  gpu?: boolean;
}

export interface TextureItem {
  tex: THREE.CanvasTexture;
  ct: CanvasRenderingContext2D;
}

/**
 * Based on:
 * https://discourse.threejs.org/t/how-can-i-color-the-plane-with-different-colors-as-squares-in-the-same-face/53418/8
 */
export class TexArray {
  opts: TexArrayOpts;
  ct: CanvasRenderingContext2D;
  tex: THREE.DataArrayTexture;
  hash = 0;
  /** The canvas as a texture, the source of a `gpu` copy */
  src: null | THREE.CanvasTexture = null;
  /** Set once there is one, for `gpu` */
  renderer: null | WebGPURenderer = null;

  constructor(opts: TexArrayOpts) {
    if (opts.numTextures === 0) {
      throw Error(`${"TexArray"}: numTextures cannot be 0`);
    }

    this.opts = opts;
    // a `gpu` canvas is never read back, and GPU-backed the browser can blit it to the texture
    this.ct = getContext2d(opts.ctKey, { willReadFrequently: opts.gpu !== true });

    // 🔔 avoid overwrite named canvas dimensions via `opts.width === opts.height === 1`
    // - can happen during hot-reload of World useStateRef
    this.ct.canvas.width = opts.width === 1 ? this.ct.canvas.width || 1 : opts.width;
    this.ct.canvas.height = opts.height === 1 ? this.ct.canvas.height || 1 : opts.height;

    this.tex = new THREE.DataArrayTexture(this.createMirror(), opts.width, opts.height, opts.numTextures);
    this.applyOpts();

    this.hash = hashJson(opts);
  }

  /** The CPU copy of every layer. A `gpu` array has none: its layers are copied in on the GPU */
  createMirror(force = false) {
    const { numTextures, width, height, type, gpu } = this.opts;
    if (gpu === true && force === false) return null;
    const length = numTextures * 4 * width * height;
    return type === THREE.FloatType ? new Float32Array(length) : new Uint8Array(length);
  }

  /** Shared by the constructor and `recreate`, since a source is bound to the canvas's size */
  createSrc() {
    const src = new THREE.CanvasTexture(this.ct.canvas);
    src.flipY = false; // top row first, as `getImageData` gave the mirror
    src.generateMipmaps = false;
    src.minFilter = THREE.NearestFilter;
    src.magFilter = THREE.NearestFilter;
    src.colorSpace = this.tex.colorSpace; // the same texel format, so the copy is exact
    return src;
  }

  /** Shared by the constructor and `recreate`, whose settings would otherwise drift apart */
  applyOpts() {
    const { tex, opts } = this;
    tex.format = THREE.RGBAFormat;
    tex.type = opts.type ?? THREE.UnsignedByteType;
    tex.colorSpace = opts.srgb === true ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.anisotropy = opts.anisotropy ?? THREE.Texture.DEFAULT_ANISOTROPY;

    if (tex.anisotropy > 1) {
      // a `DataArrayTexture` is nearest-filtered with no mipmaps by default, and WebGPU ignores
      // anisotropy unless every filter is linear — so asking for it brings both along
      tex.magFilter = THREE.LinearFilter;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.generateMipmaps = true;
    }

    this.src?.dispose();
    this.src = opts.gpu === true ? this.createSrc() : null;
    if (this.src !== null) {
      // until an upload is asked for three stands in a 1x1, so ask now: it is then created at
      // full size on first use, from its dimensions alone — there is no mirror to send up
      tex.source.dataReady = false;
      tex.needsUpdate = true;
    }
  }

  dispose() {
    // We don't `this.ct.canvas.{width,height} = 0`,
    // because context is cached under `opts.ctKey`.
    this.tex.dispose();
    this.src?.dispose();
  }

  refresh() {
    // currently unused
    this.ct = getContext2d(this.opts.ctKey, {
      willReadFrequently: this.opts.gpu !== true,
      force: true,
      width: this.opts.width,
      height: this.opts.height,
    });
  }

  recreate() {
    this.ct.canvas.width = this.opts.width;
    this.ct.canvas.height = this.opts.height;

    this.tex.dispose();
    this.tex = new THREE.DataArrayTexture(
      this.createMirror(),
      this.opts.width,
      this.opts.height,
      this.opts.numTextures,
    );
    this.applyOpts();
    this.hash = hashJson(this.opts);
  }

  /**
   * - Resize if needed i.e. if "dimension" or "number of textures" has changed.
   * - This recreates `THREE.DataArrayTexture`.
   */
  resize(opts: Omit<TexArrayOpts, "ctKey">) {
    if (
      this.ct.canvas.width !== 0 &&
      opts.width === this.opts.width &&
      opts.height === this.opts.height &&
      opts.numTextures === this.opts.numTextures &&
      !opts.force
    ) {
      return; // resize not needed
    }

    // expected at boot: arrays start small until the map is known
    !opts.force &&
      debug("resizing texture array", this.opts.ctKey, {
        width: opts.width,
        height: opts.height,
        numTextures: opts.numTextures,
      });

    Object.assign(this.opts, opts);

    this.recreate();
  }

  /** Re-upload every layer from the mirror. A `gpu` array has no mirror: its owner must redraw */
  update() {
    if (this.src !== null) return;
    for (let i = 0; i < this.opts.numTextures; i++) {
      this.tex.addLayerUpdate(i); // fix double draw on Cmd+Shift+T in Chrome
    }
    this.tex.needsUpdate = true;
  }

  updateIndex(index: number, data?: Uint8Array | Float32Array, rowOffset = 0) {
    if (this.src !== null && data === undefined) {
      if (this.renderer === null) {
        warn("gpu copy needs a renderer, so read back instead", this.opts.ctKey);
      } else {
        this.src.needsUpdate = true; // the canvas has been drawn on since its last upload
        this.renderer.copyTextureToTexture(this.src, this.tex, null, dstLayer.set(0, 0, index));
        return;
      }
    }

    if (this.tex.image.data === null) {
      // a `gpu` array read back after all, so it needs the mirror it went without
      this.tex.image.data = this.createMirror(true);
      this.tex.source.dataReady = true;
    }

    const offset = index * (4 * this.opts.width * this.opts.height) + rowOffset * 4 * this.opts.width;
    const imageData = data ?? this.ct.getImageData(0, 0, this.opts.width, this.opts.height).data;
    (this.tex.image.data as Uint8Array | Float32Array).set(imageData, offset);

    // three.js clears these layers after next render
    this.tex.addLayerUpdate(index);
    // 🚧 we're marking the ones this update applies to in previous line
    this.tex.needsUpdate = true;
  }
}

/** Browser only i.e. `document.createElement` */
export function getContext2d(
  key: string,
  opts?: CanvasRenderingContext2DSettings & { force?: boolean; width?: number; height?: number },
) {
  const canvas = opts?.force || !canvasLookup[key] ? document.createElement("canvas") : canvasLookup[key];
  if (opts?.width) canvas.width = opts.width;
  if (opts?.height) canvas.height = opts.height;
  return canvas.getContext("2d", opts) as CanvasRenderingContext2D;
}

/** Reused: only `z`, the layer, changes */
const dstLayer = new THREE.Vector3();

/** Cache to avoid re-creation on HMR */
const canvasLookup: Record<string, HTMLCanvasElement> = {};

export const emptyTexArray = new TexArray({ ctKey: "empty", width: 0, height: 0, numTextures: 1 });
