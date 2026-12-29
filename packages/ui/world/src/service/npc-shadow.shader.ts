import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cos,
  float,
  fwidth,
  instanceIndex,
  int,
  ivec2,
  max,
  min,
  positionLocal,
  sin,
  textureLoad,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { MAX_NPCS } from "../const.env";
import { npcShadowRadius } from "../const.npc";
import { createXzQuad } from "./geometry";
import { type Apertures, apertureNodes } from "./portal-aperture";
import { TexArray } from "./tex-array";
import { selectAs, varyingAs } from "./tsl";

export type ShadowResources = ReturnType<typeof createShadowResources>;

/**
 * An obstacle's shape on the floor, e.g. a seat's: a rectangle with its four corners sliced off.
 * A rectangular chair's slices are next to nothing. A round one's make it an octagon.
 */
export type ShadowCut = {
  /** Its centre */
  x: number;
  z: number;
  /** Half its size along `angle` */
  halfW: number;
  /** Half its size across `angle` */
  halfD: number;
  /** Radians from the world's x axis to its width */
  angle: number;
  /** Metres each corner's slice takes off the width. Never `0`, as the slice needs a direction */
  sliceW: number;
  /** Metres it takes off the depth, likewise */
  sliceD: number;
};

/** One quad per npc, on which `shadowNodes` draws a circle, or a capsule if stretched */
export function createShadowResources(renderOrder = 0) {
  const base = createXzQuad();
  const pos = base.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, (pos.getX(i) - 0.5) * npcShadowRadius * 2);
    pos.setZ(i, (pos.getZ(i) - 0.5) * npcShadowRadius * 2);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", pos);
  geo.setIndex(base.getIndex());
  geo.instanceCount = 0;

  /** World `x` and `z`, its size, and the slot of its npc's room */
  const at = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NPCS * 4), 4);
  /** Half the capsule's straight length, the facing it lies along */
  const seg = new THREE.InstancedBufferAttribute(new Float32Array(MAX_NPCS * 2), 2);
  geo.setAttribute("shadowAt", at);
  geo.setAttribute("shadowSeg", seg);

  /** What each shadow leaves out. Layer `i` is shadow `i`'s, laid out by `cutTexels` */
  const cuts = new TexArray({
    ctKey: "npc-shadow-cuts",
    numTextures: MAX_NPCS,
    width: 2 * MAX_CUTS,
    height: 1,
    type: THREE.FloatType,
  });
  /** The cuts each layer holds, so one is uploaded only on a change */
  const held: ShadowCut[][] = [];

  const mat = new THREE.MeshBasicNodeMaterial({
    name: "npc-shadows",
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    // Darkens what is there, keeping its alpha: the floor is part see-through, and must stay so
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;

  return {
    cuts,
    mat,
    mesh,
    /** Writes shadow `i`, less any of it within the first `MAX_CUTS` of `less` */
    write(
      i: number,
      body: { x: number; z: number; half: number; ry: number },
      scale: number,
      slot: number,
      less: ShadowCut[] = noCuts,
    ) {
      at.setXYZW(i, body.x, body.z, scale, slot);
      seg.setXY(i, body.half, body.ry);
      if (held[i] === less) return;
      held[i] = less;
      cuts.updateIndex(i, cutTexels(less));
    },
    /** Shows the first `count` written */
    show(count: number) {
      geo.instanceCount = count;
      mesh.visible = count > 0; // none: no draw call at all
      if (count > 0) at.needsUpdate = seg.needsUpdate = true;
    },
  };
}

/**
 * One shadow's layer of the `cuts` texture: a row of 4 float texels, 2 per cut.
 *
 * | texel | r       | g        | b        | a       |
 * | ----- | ------- | -------- | -------- | ------- |
 * | `2k`  | `x`     | `z`      | `halfW`  | `halfD` |
 * | `2k+1`| `angle` | `sliceW` | `sliceD` | unused  |
 *
 * Cut `k` is `cuts[k]`: their seat, then their table. A missing one is written as `noCut`.
 * `cutNodes` reads them back.
 */
function cutTexels(cuts: ShadowCut[]) {
  return new Float32Array(
    Array.from({ length: MAX_CUTS }, (_, i) => {
      const { x, z, halfW, halfD, angle, sliceW, sliceD } = cuts[i] ?? noCut;
      return [x, z, halfW, halfD, angle, sliceW, sliceD, 0];
    }).flat(),
  );
}

/** Someone's seat, and the table they sit at */
const MAX_CUTS = 2;

const noCuts: ShadowCut[] = [];

/** Nothing is within it, as its size is negative */
const noCut: ShadowCut = { x: 0, z: 0, halfW: -1, halfD: -1, angle: 0, sliceW: 1, sliceD: 1 };

/** What a shadow's nodes read of the view */
export type ShadowView = {
  objectPick: THREE.UniformNode<"float", number>;
  foldNode: THREE.UniformNode<"float", number>;
  fadeRoomsFx: {
    getVisiblity(slot: THREE.Node<"float">): THREE.Node<"float">;
    sightNode: { oneMinus(): THREE.Node<"float"> };
  };
};

/** The shadows of npcs in the World's rooms */
export function shadowNodes({ cuts }: ShadowResources, view: ShadowView) {
  const { at, vertexNode, alpha } = capsuleNodes(cuts, view);
  // fades with its npc, except in `sense`, where they stay, drawn black
  const fade = view.fadeRoomsFx.getVisiblity(at.w).max(view.fadeRoomsFx.sightNode.oneMinus());
  return { vertexNode, colorNode: vec4(0, 0, 0, alpha.mul(fade)) };
}

/** Those of npcs in a pocket, `slot` their portal's index: on the corridor's floor through it, and nowhere else */
export function pocketShadowNodes({ cuts }: ShadowResources, view: ShadowView, apertures: Apertures) {
  const { at, world, vertexNode, alpha } = capsuleNodes(cuts, view);
  const aperture = apertureNodes(
    apertures,
    varyingAs<"float">(at.w, "vShadowSlot"),
    world,
    varyingAs<"float">(cameraViewMatrix.mul(vec4(world, 1)).z, "vShadowViewZ"),
  );
  const fade = view.fadeRoomsFx.getVisiblity(aperture.roomSlot);
  const shown = selectAs<"float">(aperture.hidden, float(0), alpha.mul(fade));
  return { vertexNode, colorNode: vec4(0, 0, 0, shown), depthNode: aperture.depth };
}

/** Each quad laid along its capsule, and how much each fragment darkens, before any fade */
function capsuleNodes(cuts: TexArray, { objectPick, foldNode }: ShadowView) {
  const at = attribute<"vec4">("shadowAt", "vec4");
  const seg = attribute<"vec2">("shadowSeg", "vec2");
  const [scale, half] = [at.z, seg.x];

  /** Metres along the capsule, and across it */
  const lx = positionLocal.x.mul(scale).add(positionLocal.x.sign().mul(half));
  const lz = positionLocal.z.mul(scale);
  const [s, c] = [sin(seg.y), cos(seg.y)];
  const y = selectAs<"float">(cutNodes(cuts, 0).cut.z.greaterThan(0), float(shadowY.cut), float(shadowY.whole));
  const laid = vec3(at.x.add(lx.mul(s)).sub(lz.mul(c)), y, at.y.add(lx.mul(c)).add(lz.mul(s)));
  const world = varyingAs<"vec3">(laid, "vShadowWorld");
  const local = varyingAs<"vec2">(vec2(lx, lz), "vShadowLocal");

  /** From the capsule's straight part, `1` at its edge */
  const dist = vec2(local.x.abs().sub(half).max(0), local.y).length().div(scale.mul(npcShadowRadius));
  const soft = float(1).sub(dist).div(shadowLook.edge).clamp(0, 1);

  const kept = Array.from({ length: MAX_CUTS }, (_, i) => keptBy(cuts, i, world)).reduce((a, b) => min(a, b));

  const alpha = soft.mul(kept).mul(shadowLook.alpha).mul(foldNode);
  return {
    at,
    world,
    vertexNode: cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(laid, 1))),
    alpha: selectAs<"float">(objectPick.notEqual(0), float(0), alpha),
  };
}

/** The two texels of cut `i`, from this shadow's own layer: see `cutTexels` */
function cutNodes(cuts: TexArray, i: number) {
  const [cut, slice] = [0, 1].map((j) => textureLoad(cuts.tex, ivec2(2 * i + j, 0)).depth(int(instanceIndex)));
  return { cut, slice };
}

/** `0` within cut `i`, else `1`, over about a pixel */
function keptBy(cuts: TexArray, i: number, world: THREE.Node<"vec3">): THREE.Node<"float"> {
  const { cut, slice } = cutNodes(cuts, i);
  const rel = world.xz.sub(cut.xy);
  const [s, c] = [sin(slice.x), cos(slice.x)];
  /** Metres past its sides, negative within them */
  const past = vec2(rel.dot(vec2(c, s)), rel.dot(vec2(s.negate(), c)))
    .abs()
    .sub(cut.zw);
  // the line from `sliceD` down the side to `sliceW` along the front
  const pastSlice = past.dot(slice.zy).add(slice.y.mul(slice.z)).div(slice.yz.length());
  const outside = max(max(past.x, past.y), pastSlice) as THREE.Node<"float">;
  return outside.div(fwidth(outside).max(1e-6)).add(0.5).clamp(0, 1);
}

const shadowLook = {
  /** The share it takes away of what lies beneath */
  alpha: 0.5,
  /** The share of its radius its edge fades over */
  edge: 0.2,
};

/** Metres off the floor */
const shadowY = {
  /** Above a dropped point decor's top (0.01), which it darkens, and below the rings (0.02) */
  whole: 0.015,
  /** All but on the floor, else it slides off the shadow it meets as the view tilts */
  cut: 0.001,
};
