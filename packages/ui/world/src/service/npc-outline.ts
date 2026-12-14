import { color, Fn, float, mix, mrt, output, screenSize, screenUV, step, uniform, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";

export type NpcMaskMrt = ReturnType<typeof mrt>;

/** Changes when this module is replaced, so an hmr of it rebuilds the pipeline that captured its nodes */
export const npcOutlineUid = crypto.randomUUID();

/**
 * The scene pass's extra output, whence the borders — npcs write their coverage into `r`, and that
 * times `outlineLight` into `b`, everyone else writes nothing — bar an npc's own label, which marks
 * itself in `g` as a caption the border may not paint over (see `NPCs.createMaterials`).
 *
 * BLENDED, which no MRT output but `output` itself is by default: unblended each fragment REPLACES
 * what is there and the walls, drawn after the npcs, simply wiped them. Blended, everything else
 * scales the mark under it by `1 - opacity` instead — which is what shows a border through a wall,
 * dimmed by however much of the npc it lets through.
 */
export function createNpcMaskMrt(): NpcMaskMrt {
  const maskMrt = mrt({ output, npcMask: vec4(0, 0, 0, output.a) }).setBlendMode(
    "npcMask",
    new THREE.BlendMode(THREE.NormalBlending),
  );
  // three's `merge` puts the merged blend modes on `blendings`, which nothing reads — `getBlendMode`
  // looks at `blendModes` — so every material with an `mrtNode` of its own would lose the blend
  const merge = maskMrt.merge.bind(maskMrt);
  maskMrt.merge = (other: THREE.MRTNode) => {
    const merged = merge(other);
    merged.blendModes = { ...maskMrt.blendModes, ...other.blendModes };
    return merged;
  };
  return maskMrt;
}

/**
 * Lays a border just outside every npc's silhouette over the finished frame. The silhouette comes
 * from `npcMask` rather than from edge-detecting the colour buffer, which cannot tell an npc from a
 * similarly coloured wall behind them.
 *
 * Wrapped in a `Fn`, because the `var`s below need a function scope to be assigned in — outside
 * one the assignments are dropped silently and no border appears at all. A NULLARY one closing over
 * the arguments: typing them as a tuple parameter instead blows the compiler's union budget (2590)
 *
 * @param npcMask `r` is how much npc is here, after anything see-through in front of them, and
 * `g` how much caption — which the border must leave alone
 * @param sceneDepth raw depth, only ever compared — never linearized
 */
export function applyNpcOutline(
  frame: THREE.Node<"vec4">,
  npcMask: THREE.TextureNode,
  sceneDepth: THREE.TextureNode,
  /** A light border's grey, linear */
  light: THREE.Node<"float">,
): THREE.Node<"vec4"> {
  return Fn(() => {
    const onePx = vec2(1, 1).div(screenSize);

    // How much npc is HERE. A door sees through by dithered COVERAGE rather than by blending, so
    // it leaves the mask a pixel-wide checker rather than dimming it — and every hole in that
    // checker would take a border of its own. So a hole is filled: npc on BOTH sides of it, where
    // the pixel just outside a silhouette has it on one — dilating that one too left a gap between
    // them and their border, which a light floor shows
    const here = npcMask.r.toVar();
    const sides: THREE.Node<"float">[] = [];
    // …and how much CAPTION: a label is drawn over the npcs as a caption on them, so a border
    // creeping onto it reads as the text being scribbled on. Dilated alongside `here`, which also
    // keeps the border from hugging the label's edge
    const caption = npcMask.g.toVar();
    for (const [dx, dy] of crossTaps) {
      const tap = npcMask.sample(screenUV.add(onePx.mul(vec2(dx, dy))));
      sides.push(tap.r);
      caption.assign(caption.max(tap.g));
    }
    // `crossTaps` is right, left, up, down
    here.assign(here.max(sides[0].min(sides[1])).max(sides[2].min(sides[3])));

    // The most npc within reach, unrolled so no loop reaches the shader. A tap is IGNORED where
    // what is drawn here is nearer than the npc it found: we are in front of them, so the boundary
    // is our occluder's rather than theirs. Decor and obstacles draw before the npcs and depth-
    // write, holing the mask; a wall writes no depth and dims it instead
    const strength = float(0).toVar();
    /** Whether the border is light: that of the one npc it borders, so two never blend */
    const white = float(0).toVar();
    /** The depth of that npc's tap */
    const nearest = float(1).toVar();
    for (const [dx, dy] of ringTaps) {
      const at = screenUV.add(onePx.mul(outlineWidth).mul(vec2(dx, dy)));
      const depth = sceneDepth.sample(at).r;
      const behindNpc = step(depth.sub(depthBias), sceneDepth.r);
      const tap = npcMask.sample(at);
      const found = tap.r.mul(behindNpc);
      // its npc wins if clearly stronger, else if as strong and nearer
      const wins = step(strength.add(tieMargin), found).max(
        step(strength.sub(tieMargin), found).mul(step(depth, nearest)),
      );
      white.assign(mix(white, tap.b.div(tap.r.max(maskFloor)), wins.mul(step(maskFloor, found))));
      nearest.assign(mix(nearest, depth, wins));
      strength.assign(strength.max(found));
    }

    // Npc beside us and next to none here — RELATIVE, so it survives whatever scaled the mask down.
    // The difference of the values instead reads every step as a silhouette, and a half-opaque wall
    // crossing an npc puts one along its own edge; a fixed threshold reads any floor under the mask
    // as npc everywhere and draws nothing
    const outside = step(here.div(strength.max(maskFloor)), relativeCut);
    /** Over another npc, a lighter npc's border wins */
    const lighter = step(npcMask.b.div(npcMask.r.max(maskFloor)).add(lighterBy), white).mul(step(maskFloor, strength));
    const rim = outside.max(lighter);
    // `strength` again for the alpha: the border dims exactly as the npc does, and stays away where
    // there is no npc within reach — `rim` being 1 out there
    const amount = rim.mul(strength).mul(outlineAlpha).mul(caption.oneMinus());
    const border = mix(outlineColor, vec3(light), white.min(1));
    return vec4(mix(frame.rgb, border, amount), frame.a);
  })();
}

/**
 * The border's width in device px. Scaled by `pixelRatio`, else a 1x screen wears twice the border of a 2x one.
 * Thinner where npcs are small on screen, e.g. a phone zoomed out.
 */
export function syncNpcOutlineWidth(pixelRatio: number, pxPerMetre: number): void {
  const px = Math.max(outlineMinPx, outlineWidthPx * Math.min(1, pxPerMetre / outlineFullPxPerMetre));
  outlineWidth.value = px * pixelRatio;
}

const outlineColor = /* @__PURE__ */ color("#000");
/** How opaque the border is — part-transparent, so what it sits on still reads through it */
const outlineAlpha = 0.8;
/** Half-width (CSS px) of the border, i.e. how far out we look for npc pixels */
const outlineWidthPx = 2;
/** The least half-width (CSS px) */
const outlineMinPx = 1;
/** CSS px per metre at which the border is full width */
const outlineFullPxPerMetre = 100;
/** In device px */
const outlineWidth = /* @__PURE__ */ uniform(outlineWidthPx);
/** How much lighter a nearby npc's border must be than this pixel's npc's, to be drawn over it */
const lighterBy = 0.05;
/** Coverage within which two npcs' taps are as strong, so the nearer one's colour is taken */
const tieMargin = 0.05;
/** How much fainter the mask must be here than nearby to count as outside an npc */
const relativeCut = 0.25;
/** Guards that ratio where there is no npc within reach */
const maskFloor = 1e-4;
/** Guards the depth comparison where two surfaces nearly touch */
const depthBias = 0.00002;

/** The four immediate neighbours, in opposite pairs — see `here` */
const crossTaps = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];
/** Eight neighbours, diagonals shortened so the border keeps an even width */
const diag = Math.SQRT1_2;
const ringTaps = [...crossTaps, [diag, diag], [diag, -diag], [-diag, diag], [-diag, -diag]];
