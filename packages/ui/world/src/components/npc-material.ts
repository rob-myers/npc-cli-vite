import {
  attribute,
  cameraPosition,
  cameraProjectionMatrix,
  cameraViewMatrix,
  colorSpaceToWorking,
  dot,
  Fn,
  float,
  frontFacing,
  If,
  int,
  Loop,
  mix,
  modelWorldMatrix,
  mrt,
  normalGeometry,
  normalWorld,
  output,
  positionGeometry,
  positionLocal,
  positionView,
  positionWorld,
  screenCoordinate,
  select,
  sin,
  smoothstep,
  step,
  texture as tslTexture,
  uniform,
  uniformArray,
  uv,
  vec2,
  vec3,
  vec4,
  workingToColorSpace,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { skinSliceDims } from "../const.both";
import {
  burningConfig,
  decayConfig,
  eyesConfig,
  ghostConfig,
  maxSkinPatches,
  nervesConfig,
  npcFxKinds,
  npcMaterialConfig,
  npcScale,
  type SkinPart,
  shroudConfig,
  skinPartGroups,
  skinParts,
} from "../const.npc";
import { noirTone } from "../service/extra-fx";
import { type NpcMarkLayer, npcMarkHalf } from "../service/npc-marks";
import { OBJECT_PICK_KEY_TO_RED } from "../service/pick";
import { type Apertures, apertureNodes } from "../service/portal-aperture";
import { alwaysShownSlot } from "../service/room-slots";
import { bayer4, selectAs } from "../service/tsl";
import { keepInDarkOf } from "./fade-rooms";
import type { FxMapKind } from "./npc-fx-maps";
import type { State as WorldState } from "./World";

/** An npc's uniforms: their values are written, so the material is never rebuilt */
export type NpcUniforms = {
  colorScale: THREE.UniformNode<"float", number>;
  dotScreen: THREE.UniformNode<"float", number>;
  eyesUniform: THREE.UniformNode<"float", number>;
  /** How much of their effect shows, from `0` to `1` */
  fxAmount: THREE.UniformNode<"float", number>;
  /** Where on them their fire spreads from, in bind-pose model units: their feet unless set — see `npc.setFx` */
  fxOrigin: THREE.UniformNode<"vec3", THREE.Vector3>;
  /** Burning, the share of their body dithered out wherever no flame shows, e.g. scp-457, made of fire */
  fxDitherSkin: THREE.UniformNode<"float", number>;
  /** Their effect, an index of `npcFxKinds` */
  fxKind: THREE.UniformNode<"float", number>;
  labelRectUniform: THREE.UniformNode<"vec4", THREE.Vector4>;
  labelYShiftUniform: THREE.UniformNode<"float", number>;
  /** Their label's offset across their model's xz, e.g. over their body as they are pulled off a bed */
  labelXZUniform: THREE.UniformNode<"vec2", THREE.Vector2>;
  /** Each mark's colour, its opacity as `w`, and the layers of `w.texNpcBase` shown `under` then `over` — see `npc.setMark` */
  markUniforms: Record<NpcMarkLayer, THREE.UniformNode<"vec4", THREE.Vector4>> & {
    layers: THREE.UniformNode<"vec2", THREE.Vector2>;
  };
  npcLit: THREE.UniformNode<"float", number>;
  /** `1` to show the head overlay's sides from within too — see `setOverlayBackfaces` */
  overlayBackfaces: THREE.UniformNode<"float", number>;
  pickIdUniform: THREE.UniformNode<"float", number>;
  /** `1` in the player's room, eased — see `NpcAnimation.tickRoomLit` */
  roomLit: THREE.UniformNode<"float", number>;
  roomSlot: THREE.UniformNode<"float", number>;
  skinIndexUniform: THREE.UniformNode<"float", number>;
  skinPatchCount: THREE.UniformNode<"float", number>;
  /** Each skin patch's layer, the share of its pixels shown, and the offset its region is read from */
  skinPatchFrom: SkinPatchArray;
  /** Each skin patch's region of their skin, `[x, y, width, height]` as shares of it — see `npc.remapSkin` */
  skinPatchRects: SkinPatchArray;
  /** How much of a stipple a ghost shot has made them — see `NpcGhost` */
  stipple: THREE.UniformNode<"float", number>;
  /** Their body below this bind-pose height is dropped, dithered, e.g. engulfed from the feet. `0` none */
  rise: THREE.UniformNode<"float", number>;
  /** Their body below this bind-pose height is never stippled, e.g. scp-017 darkening from the feet. `0` none */
  solid: THREE.UniformNode<"float", number>;
  /** `1` turns `rise` and `solid` round: above the height, from the head down */
  down: THREE.UniformNode<"float", number>;
  /** `1` if their border is light, else `0` dark — see `service/npc-outline` */
  outlineLight: THREE.UniformNode<"float", number>;
};

export type NpcMaterial = NpcUniforms & {
  material: THREE.MeshStandardNodeMaterial;
  maskMrt: THREE.MRTNode;
};

type World = import("@npc-cli/util").UseStateRef<WorldState>;

type SkinPatchArray = ReturnType<typeof uniformArray<"vec4">>;
type FloatArray = ReturnType<typeof uniformArray<"float">>;

/** Uniforms every npc's material reads, so a theme or slider change is a value write */
type NpcShared = {
  ambient: THREE.Node<"float">;
  dim: THREE.Node<"float">;
  sameRoom: THREE.Node<"float">;
  /** Seconds of game time, held whilst paused, e.g. for a flame's flicker */
  gameSecs: THREE.Node<"float">;
  /** A baked effect's texture node — see `NpcFxMaps` */
  fxMap: (kind: FxMapKind) => THREE.Node<"vec4">;
  /** `1` once that map is baked, else its effect is skipped */
  fxReady: (kind: FxMapKind) => THREE.Node<"float">;
  /** Each 4px cell of the skin layout's part and layer, as an id from `1`, else `0` — see `skinCellPartIds` */
  skinCellParts: FloatArray;
  /** Each skin layer's worn parts, a bit per id — see `wornBits` */
  skinWorn: FloatArray;
};

/**
 * An npc's material and its uniforms: their body, their label and the marks at their feet in the same draw.
 * `shared` is every npc's — see `NPCs`' `ambientNode`, `dimNode` and `sameRoomNode`
 */
export function createNpcMaterial(w: World, pickId: number, skinIndex: number, shared: NpcShared): NpcMaterial {
  const u = createUniforms(pickId, skinIndex);

  // - has value 1 iff lit and lighting shown
  // - lit npcs will not be faded with their rooms
  const litAmount = u.npcLit.mul(w.view.litNpcsEnabled);
  const roomFade = w.view.fadeRoomsFx.getVisiblity(u.roomSlot);
  // every mode drains the colour over the room's fade, leaving a black figure we can still
  // watch move about — a lit npc keeps theirs
  const bodyTint = roomFade.max(litAmount);
  // An npc keeps its height whilst a map changes over, darkening and fading out together
  // as the world folds around it — see `setWorldFold`
  const fold = w.view.foldNode;

  // Per-vertex groupId: 0=body, 1=label, 2=marks
  const groupIdAttr = attribute<"float">("groupId", "float");
  const isLabel = groupIdAttr.equal(1);
  const isMarks = groupIdAttr.equal(2);
  const isMain = groupIdAttr.lessThan(0.5);
  const isPickMode = w.view.objectPick.notEqual(0);

  const { skinTex, skinRgb, layer, at } = skinColor(w, u);
  // ADDED rather than multiplied, so it lights the body rather than tinting whatever the
  // skin happened to be — a dark uniform takes a rim as readily as a pale one
  const fx = fxMapped(u, shared, skinRgb, layer, at);
  const litRgb = shrouded(u, fx.rgb)
    .mul(exposure(w, litAmount, u.roomLit, shared, fold))
    .add(vec3(...npcMaterialConfig.rim.color).mul(rim(fold)))
    .add(flameGlow(u, fx.a));
  // `alphaTestNode` below gives way with this, or the body would be discarded whole the
  // moment its alpha started dropping
  const mainColor = vec4(
    mix(vec3(0).mul(positionLocal.y), mix(litRgb, dotScreen(litRgb), staticAmount(u)), u.colorScale),
    bodyAlpha(shared, isPickMode, at, skinTex.a, fx.a)
      .mul(ditherSkin(u, isPickMode, fx.a))
      .mul(fold)
      .mul(shownFace(u))
      .mul(stippled(u, isPickMode, bodyTint.max(keepInDarkOf(w.view.fadeRoomsFx)))),
  );

  // a label is a caption rather than a part of them: it fades over the WHOLE of its room's
  // fade, well before and after the body's own share of it, and eased at both ends
  const labelFade = smoothstep(float(0), float(1), roomFade).max(litAmount);
  const label = w.view.fadeRoomsFx.applyFadeRgba(
    w.view.fadeRoomsFx.applyFadeAlpha(labelColor(w, u, isPickMode, fold), labelFade),
    labelFade,
  );

  const marks = marksColor(w, u, isPickMode, labelFade.mul(fold));

  // Output node: the pick's `g` is the joint drawn — see `npcJointToPickGreen`
  const bodyPart = attribute<"float">("bodyPart", "float").round(); // interpolated, if all alike
  const npcPickId = bodyPart.mul(256).add(u.pickIdUniform);
  const npcPick = w.view.withPickOutputId(OBJECT_PICK_KEY_TO_RED.npc, npcPickId, 1); // opaque, else blended

  const material = new THREE.MeshStandardNodeMaterial({
    name: "npc",
    transparent: true,
    depthWrite: true,
    side: THREE.FrontSide, // DoubleSide only if `setOverlayBackfaces` asks
    forceSinglePass: true, // one draw call either way
    // - keep these fixed or they'll effect label quad
    // - could add metalness map but we'll handle via SVG edit instead
    metalness: 0,
    roughness: 1,
  });
  // - label/body fade in during unfold
  // - label fades in/out with room, whereas the body is cut away rather than faded
  // - the body's 0.9 is copied by the Blockbench plugin `npc-preview` (`cutAlpha`)
  material.alphaTestNode = selectAs(
    isMain,
    float(0.9).mul(fold),
    selectAs(isLabel, float(0.1).mul(fold).mul(roomFade), float(0.01)),
  );
  material.vertexNode = vertexPosition(u, isLabel, isMarks);
  material.colorNode = w.view.fadeRoomsFx.dropPickWhenHidden(
    (select as any)(isMain, mainColor, selectAs(isLabel, label, marks)), // `bodyTint` is applied at the output, below
    roomFade,
    w.view.objectPick,
  );
  // blacked out at the OUTPUT: `colorNode` is only the albedo, and a standard material still
  // adds specular off the scene lights to an albedo of zero
  const beauty = selectAs(
    isMain,
    vec4(w.view.fadeRoomsFx.fadeRgb(graded(u, output.rgb), bodyTint), output.a),
    selectAs(isMarks, marks, output),
  ); // unlit
  material.outputNode = selectAs(isPickMode, npcPick, beauty);

  // The silhouette the border is grown from — see `service/npc-outline`. The BODY only: the
  // label is a billboard, and a border around it would read as a box floating overhead.
  // PREMULTIPLIED, against an alpha of `1` — which under the blend is a replace, and the npc
  // must replace rather than accumulate: an arm passing over the torso writes the mask twice,
  // and blending would sum it. `bodyTint` takes the border with it as they black out, and it
  // reaches `0` before the wipe does, so nothing outlines a figure that is no longer there
  const { near, far, least } = npcMaterialConfig.outlineFade;
  /** `0` near, `1` far: their border fades, and a light one darkens */
  const farness = smoothstep(near, far, positionView.z.negate());
  const maskAmount = u.colorScale
    .mul(fold)
    .mul(bodyTint)
    .mul(mix(1, least, farness));
  // The label writes no silhouette — it is not part of the figure — but marks itself in `g`
  // as a caption the border may not paint over: it sits a few pixels above the head, well
  // inside the border's reach. Keyed to the label's OWN alpha, so a faded one protects
  // nothing; that alpha also scales `r` back under it, which only ever costs mask the
  // caption is covering anyway
  const maskMrt = mrt({
    npcMask: selectAs(
      isMain,
      vec4(maskAmount, 0, maskAmount.mul(u.outlineLight).mul(farness.oneMinus()), 1),
      selectAs(isLabel, vec4(0, 1, 0, label.a), vec4(0)),
    ),
  });
  // attached only whilst the scene pass declares the extra output — see `syncOutlineMask`
  material.mrtNode = w.view.npcMaskMrt === null ? null : maskMrt;

  return { ...u, material, maskMrt };
}

function createUniforms(pickId: number, skinIndex: number): NpcUniforms {
  return {
    colorScale: uniform(1),
    dotScreen: uniform(0),
    eyesUniform: uniform(0),
    fxAmount: uniform(1),
    fxKind: uniform(0),
    fxDitherSkin: uniform(0),
    fxOrigin: uniform(new THREE.Vector3()),
    // the text's own box in the label's uv, set by `drawLabel`
    labelRectUniform: uniform(new THREE.Vector4(0, 0, 1, 1)),
    labelYShiftUniform: uniform(0, "float"),
    labelXZUniform: uniform(new THREE.Vector2()),
    markUniforms: {
      // zeroes, as a `Vector4`'s `w` is else `1`: here, shown
      under: uniform(new THREE.Vector4(0, 0, 0, 0)),
      over: uniform(new THREE.Vector4(0, 0, 0, 0)),
      layers: uniform(new THREE.Vector2()),
    },
    npcLit: uniform(0),
    overlayBackfaces: uniform(0),
    // ONE uniform for both uses, so renumbering is a value write rather than a rebuilt material
    pickIdUniform: uniform(pickId),
    roomLit: uniform(0),
    roomSlot: uniform(alwaysShownSlot, "float"),
    skinIndexUniform: uniform(skinIndex),
    skinPatchCount: uniform(0),
    skinPatchFrom: uniformArray(
      Array.from({ length: maxSkinPatches }, () => new THREE.Vector4()),
      "vec4",
    ),
    skinPatchRects: uniformArray(
      Array.from({ length: maxSkinPatches }, () => new THREE.Vector4()),
      "vec4",
    ),
    stipple: uniform(0),
    rise: uniform(0),
    solid: uniform(0),
    down: uniform(0),
    outlineLight: uniform(0),
  };
}

/**
 * Shows the head overlay's sides from within too, if a skin's meta has `overlayHeadBackfaces`.
 * Its material is double-sided only then: other back faces are discarded (`shownFace`).
 */
export function setOverlayBackfaces(target: Pick<NpcMaterial, "material" | "overlayBackfaces">, meta: Meta) {
  const on = meta.overlayHeadBackfaces === true;
  target.overlayBackfaces.value = on ? 1 : 0;
  const side = on ? THREE.DoubleSide : THREE.FrontSide;
  if (target.material.side !== side) {
    target.material.side = side;
    target.material.needsUpdate = true;
  }
}

/** How much of a dot screen they are: a static shot's, else their `static` effect's */
function staticAmount(u: NpcUniforms) {
  return u.dotScreen.max(select(u.fxKind.equal(staticKind), u.fxAmount, 0));
}

/** Their lit colour, else graded as the World's frame would be, by their `noir` effect */
function graded(u: NpcUniforms, rgb: THREE.Node<"vec3">) {
  const toDisplay = (c: THREE.Node<"vec3">) =>
    (workingToColorSpace(vec4(c, 1), THREE.SRGBColorSpace) as unknown as THREE.Node<"vec4">).rgb;
  const toWorking = (c: THREE.Node<"vec3">) =>
    (colorSpaceToWorking(vec4(c, 1), THREE.SRGBColorSpace) as unknown as THREE.Node<"vec4">).rgb;
  return Fn(() => {
    const out = vec3(rgb).toVar();
    If(u.fxKind.equal(noirKind), () => {
      out.assign(mix(rgb, toWorking(vec3(noirTone(toDisplay(rgb)))), u.fxAmount));
    });
    return out;
  })();
}

/** Their skin, else the cloth of their `shroud` effect */
function shrouded(u: NpcUniforms, rgb: THREE.Node<"vec3">) {
  return mix(rgb, vec3(...shroudConfig.color), select(u.fxKind.equal(shroudKind), u.fxAmount, 0));
}

/** `1`, except on a back face outside the head overlay's sides (u 0.5..1, v 0.125..0.25) */
function shownFace(u: NpcUniforms) {
  const inHeadSides = step(0.5, uv().x).mul(step(0.125, uv().y)).mul(step(uv().y, 0.25));
  return mix(u.overlayBackfaces.mul(inHeadSides), float(1), float(frontFacing));
}

/** Billboard expansion for the label, the ground at their feet for their marks, standard skinned MVP otherwise */
function vertexPosition(u: NpcUniforms, isLabel: THREE.Node<"bool">, isMarks: THREE.Node<"bool">) {
  const { labelHalfWidth, labelHalfHeight } = npcMaterialConfig;
  const sign = attribute<"vec2">("billboardOffset", "vec2");
  const anchor = vec4(
    positionLocal.x.add(u.labelXZUniform.x),
    positionLocal.y.add(u.labelYShiftUniform),
    positionLocal.z.add(u.labelXZUniform.y),
    1,
  );
  const viewCtr = cameraViewMatrix.mul(modelWorldMatrix.mul(anchor));
  const labelPos = cameraProjectionMatrix.mul(
    viewCtr.add(vec4(sign.x.mul(labelHalfWidth), sign.y.mul(labelHalfHeight), 0, 0)),
  );
  // never skinned, and of no size without a mark
  const half = select(hasMarks(u), float(npcMarkHalf / npcScale), float(0));
  const marksAt = vec3(sign.x.mul(half), marksLift, sign.y.mul(half).negate());
  const local = selectAs<"vec3">(isMarks, marksAt, positionLocal);
  const stdPos = cameraProjectionMatrix.mul(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(local, 1))));
  return selectAs(isLabel, labelPos, stdPos);
}

/** Their skin, and their eyes: one slice of their skin's, over the face — see `docs/skin-slices.md` */
function skinColor(w: World, u: NpcUniforms) {
  // one texture fetch, patched or not
  const { layer, at } = patched(u);
  const skinTex = tslTexture(w.texSkin.tex, at).depth(layer);
  const { face } = eyesConfig;
  const faceUv = uv().sub(vec2(face.x, face.y)).div(face.size);
  const inFace = step(0, faceUv.x)
    .mul(step(faceUv.x, float(1)))
    .mul(step(0, faceUv.y))
    .mul(step(faceUv.y, float(1)));
  const slicesPerRow = skinSliceDims.cell / skinSliceDims.slice;
  const eyes = tslTexture(
    w.texSkinSlices.tex,
    vec2(u.eyesUniform.mod(slicesPerRow), u.eyesUniform.div(slicesPerRow).floor())
      .add(faceUv.clamp(0, 0.999))
      .div(slicesPerRow),
  ).depth(layer);
  return { skinTex, skinRgb: mix(skinTex.rgb, eyes.rgb, eyes.a.mul(inFace)), layer, at };
}

/**
 * Their skin's layer and uv here, else the last skin patch over it: another skin's, perhaps another of its regions.
 * Dithered in by its share. A uniform branch: an npc without patches skips it — see `npc.remapSkin`
 */
function patched(u: NpcUniforms) {
  const out = Fn(() => {
    const own = vec3(u.skinIndexUniform, uv()).toVar();
    If(u.skinPatchCount.greaterThan(0), () => {
      const [p, dither] = [uv(), bayer4()];
      Loop(maxSkinPatches, ({ i }) => {
        const [r, from] = [u.skinPatchRects.element(i), u.skinPatchFrom.element(i)];
        // half-open, so a face's neighbour never takes its edge
        const inX = step(r.x, p.x).mul(step(r.x.add(r.z), p.x).oneMinus());
        const inY = step(r.y, p.y).mul(step(r.y.add(r.w), p.y).oneMinus());
        const on = inX
          .mul(inY)
          .mul(step(dither, from.y))
          .mul(step(float(i), u.skinPatchCount.sub(1)));
        own.assign(mix(own, vec3(from.x, p.add(from.zw)), on));
      });
    });
    return own;
  })();
  return { layer: out.x, at: out.yz };
}

/** Their skin as rgb and alpha, with an effect baked by `NpcFxMaps`. A uniform branch. Burning, alpha over `1` is a flame's share */
function fxMapped(
  u: NpcUniforms,
  shared: NpcShared,
  rgb: THREE.Node<"vec3">,
  layer: THREE.Node<"float">,
  at: THREE.Node<"vec2">,
) {
  const { fxMap, fxReady, gameSecs } = shared;
  return Fn(() => {
    const out = vec4(rgb, 1).toVar();
    const t = u.fxAmount;
    If(u.fxKind.equal(decayKind).and(fxReady("decay").greaterThan(0)), () => {
      const { age, cracks, holes, rot } = decayConfig;
      const m = fxMap("decay");
      const lum = dot(rgb, vec3(0.2126, 0.7152, 0.0722));
      const g = m.g.mul(2);
      const pit = step(0.99, g);
      const low = g.sub(pit);
      const aged = mix(mix(rgb, vec3(lum), t.mul(rot.drain)), vec3(0.3), t.mul(age.fade))
        .mul(float(1).sub(low.mul(t).mul(age.grime)))
        .toVar();
      const share = t.mul(rot.cover);
      const inStain = step(m.r, share);
      const stain = mix(vec3(...rot.mould), vec3(...rot.bruise), low).mul(lum.mul(2 * rot.show).add(1 - rot.show));
      aged.assign(mix(aged, stain, inStain));
      aged.assign(mix(aged, vec3(...rot.rimColor), inStain.mul(step(share.sub(rot.rim), m.r))));
      aged.assign(mix(aged, vec3(...rot.deepColor), step(m.r, share.mul(rot.deep)).max(inStain.mul(pit))));
      aged.assign(mix(aged, vec3(...cracks.color), step(m.b, t.mul(0.5))));
      aged.assign(mix(aged, vec3(...holes.color), step(m.a, t.mul(holes.share + holes.rim))));
      out.assign(mix(vec4(aged, step(t.mul(holes.share), m.a)), vec4(rgb, 1), wornAt(shared, layer, at)));
    })
      .ElseIf(u.fxKind.equal(burningKind).and(fxReady("burning").greaterThan(0)), () => {
        const m = fxMap("burning");
        const { edge, char, burn, height, ragged } = burningConfig;
        /** How far out from where it started, as a share of their height, made ragged */
        const spread = positionGeometry
          .distance(u.fxOrigin)
          .div(height)
          .mul(1 - ragged)
          .add(m.b.mul(ragged));
        const reached = t
          .min(1)
          .mul(1 + edge)
          .sub(spread)
          .div(edge)
          .clamp(0, 1);
        const charred = mix(rgb.mul(char.keep), vec3(...char.color), step(m.g, char.cover));
        const flicker = sin(
          gameSecs
            .mul(burn.speed)
            .sub(positionGeometry.y.div(height).mul(burn.waves))
            .add(m.a.mul(2 * Math.PI)),
        ).mul(burn.flicker);
        /** Past `1` the flames die down, shrinking, gone by `2` */
        const dying = t.sub(1).clamp(0, 1);
        const flame = smoothstep(burn.from, burn.to, m.r.add(flicker).sub(dying.mul(burn.die))).mul(reached);
        const burnt = sepia(mix(rgb, charred, reached), reached.mul(burningConfig.sepia));
        out.assign(vec4(burnt.mul(flame.oneMinus()), flame.add(1))); // its colour is its glow
      })
      .ElseIf(u.fxKind.equal(nervesKind).and(fxReady("nerves").greaterThan(0)), () => {
        const m = fxMap("nerves");
        const { sheath, core, flesh } = nervesConfig;
        const kind = m.b.mul(4);
        const drawn = vec3(...sheath).toVar();
        for (const [k, color] of [core, flesh[0], flesh[1]].entries())
          drawn.assign(mix(drawn, vec3(...color), step(k + 1, kind)));
        out.assign(
          vec4(
            mix(
              rgb,
              drawn,
              step(m.r, t)
                .mul(m.g)
                .mul(wornAt(shared, layer, at).oneMinus()),
            ),
            1,
          ),
        );
      })
      .ElseIf(unbaked(u, fxReady), () => {
        out.assign(vec4(rgb, 0)); // hidden till its map is baked, so never seen without it unless its bake failed
      });
    return out;
  })();
}

/** Whether their effect is one baked by `NpcFxMaps`, not yet baked: `0`, where a failed bake is `-1` */
function unbaked(u: NpcUniforms, fxReady: NpcShared["fxReady"]) {
  return u.fxKind
    .equal(decayKind)
    .and(fxReady("decay").equal(0))
    .or(u.fxKind.equal(burningKind).and(fxReady("burning").equal(0)))
    .or(u.fxKind.equal(nervesKind).and(fxReady("nerves").equal(0)));
}

/** `1` where the skin shown names this part `worn`, e.g. scp-035's mask, own or remapped: not flesh, so a flesh effect leaves it */
/**
 * Their skin's alpha, times their effect's. Picked, their body is solid, so a hole, e.g. scp-457's rings or a rotted one,
 * lets no click through. An overlay keeps its own shape
 */
function bodyAlpha(
  { skinCellParts }: NpcShared,
  isPickMode: THREE.Node<"bool">,
  at: THREE.Node<"vec2">,
  skinA: THREE.Node<"float">,
  fxA: THREE.Node<"float">,
) {
  return Fn(() => {
    const alpha = skinA.mul(fxA.min(1)).toVar();
    // a uniform branch, so a frame drawn as usual never reads the cell
    If(isPickMode, () => {
      const cell = at.mul(16).floor().clamp(0, 15);
      /** A cell's id is odd on a base layer: `1 + 2 × part + overlay` */
      const base = int(skinCellParts.element(int(cell.y.mul(16).add(cell.x))))
        .bitAnd(1)
        .equal(1);
      alpha.assign(selectAs<"float">(base, float(1), skinA));
    });
    return alpha;
  })();
}

function wornAt({ skinCellParts, skinWorn }: NpcShared, layer: THREE.Node<"float">, at: THREE.Node<"vec2">) {
  const cell = at.mul(16).floor().clamp(0, 15);
  const id = skinCellParts.element(int(cell.y.mul(16).add(cell.x)));
  const bits = skinWorn.element(int(layer));
  // in ints: a float `bits / 2^id` may fall just short, e.g. 8 / 8 as 0.99999
  return float(int(bits).shiftRight(int(id)).bitAnd(1));
}

/**
 * `0` on the screen pixels dropped, else `1`: a ghost's share, or their room's fade, all of them once it is dark.
 * A uniform branch. None are dropped when picking: its few pixels could all be dropped ones.
 */
function stippled(u: NpcUniforms, isPickMode: THREE.Node<"bool">, bodyTint: THREE.Node<"float">) {
  return Fn(() => {
    const shown = float(1).toVar();
    const isGhost = u.fxKind.equal(ghostKind);
    const dropping = isGhost
      .or(u.stipple.greaterThan(0))
      .or(bodyTint.lessThan(1))
      .or(u.rise.greaterThan(0))
      .or(u.down.greaterThan(0));
    If(isPickMode.not().and(dropping), () => {
      const amount = u.stipple.max(select(isGhost, u.fxAmount, 0));
      const height = positionGeometry.y.add(bayer4().mul(npcMaterialConfig.riseBand));
      const down = u.down.greaterThan(0);
      const risen = select(u.rise.equal(0), float(1), select(down, step(height, u.rise), step(u.rise, height))); // `0` none, either way
      const solid = select(down, step(u.solid, height), step(height, u.solid));
      const dropped = amount.mul(ghostConfig.stipple).mul(solid.oneMinus()).max(bodyTint.oneMinus());
      shown.assign(step(dropped, bayer4()).mul(risen));
    });
    return shown;
  })();
}

/** `1` shown, else `0`: burning, `fxDitherSkin` of their body is dithered out wherever no flame shows. `a` packs a flame's share over `1` */
function ditherSkin(u: NpcUniforms, isPickMode: THREE.Node<"bool">, a: THREE.Node<"float">) {
  return Fn(() => {
    const shown = float(1).toVar();
    If(isPickMode.not().and(u.fxDitherSkin.greaterThan(0)).and(u.fxKind.equal(burningKind)), () => {
      shown.assign(step(u.fxDitherSkin.mul(a.sub(1).max(0).oneMinus()), bayer4()));
    });
    return shown;
  })();
}

/** `rgb` toned `share` of the way to sepia, muting it */
function sepia(rgb: THREE.Node<"vec3">, share: THREE.Node<"float">) {
  const toned = vec3(
    dot(rgb, vec3(0.393, 0.769, 0.189)),
    dot(rgb, vec3(0.349, 0.686, 0.168)),
    dot(rgb, vec3(0.272, 0.534, 0.131)),
  );
  return mix(rgb, toned, share);
}

/** A burning npc's flame light, whatever the light: red, then orange, then yellow at its hottest. `a` packs its share over `1` */
function flameGlow(u: NpcUniforms, a: THREE.Node<"float">) {
  return Fn(() => {
    const glow = vec3(0).toVar();
    If(u.fxKind.equal(burningKind), () => {
      const share = a.sub(1).max(0);
      const [red, orange, yellow] = burningConfig.colors.map((c) => vec3(...c));
      const color = mix(mix(red, orange, smoothstep(0.2, 0.6, share)), yellow, smoothstep(0.6, 1, share));
      glow.assign(sepia(color, float(burningConfig.sepia)).mul(share.mul(burningConfig.glow)));
    });
    return glow;
  })();
}

/** Ambient, plus the player's light, plus more whilst lit or in the player's room: the light takes what the ambient leaves */
function exposure(
  w: World,
  litAmount: THREE.Node<"float">,
  roomLit: THREE.Node<"float">,
  { ambient, dim, sameRoom }: NpcShared,
  fold: THREE.Node<"float">,
) {
  const { ambient: least, ambientInSight, litAmbient, faceShade, faceShadeDir } = npcMaterialConfig;
  const toLight = new THREE.Vector3(...faceShadeDir).normalize();
  const ambientNow = mix(float(least), float(ambientInSight), w.view.fadeRoomsFx.sightNode).max(ambient);
  return (
    ambientNow
      .add(w.view.playerLight.litBody(normalWorld).mul(ambientNow.oneMinus()))
      .add(litAmount.mul(litAmbient))
      .add(roomLit.mul(sameRoom))
      .clamp(0, 1)
      // flat-shaded from `faceShadeDir`, half-Lambert: whatever the light, and steady as the camera turns
      .mul(
        normalWorld
          .dot(vec3(toLight))
          .mul(faceShade / 2)
          .add(1 - faceShade / 2),
      )
      .mul(fold)
      .mul(dim)
  );
}

/**
 * Rim shading where the body turns away from the view: `1 - N·V` is largest exactly along the silhouette.
 * Eased off as the camera climbs overhead, where nearly every surface is a flank turned edge-on
 */
function rim(fold: THREE.Node<"float">) {
  const { rim: config } = npcMaterialConfig;
  const toEye = cameraPosition.sub(positionWorld).normalize();
  const facing = normalWorld.dot(toEye).clamp(0, 1);
  // `toEye.y` is how much of the view is straight down
  const overhead = smoothstep(float(config.overheadFrom), float(config.overheadTo), toEye.y);
  const bright = mix(float(config.amount), float(config.overheadAmount), overhead);
  /** `0` on a cuboid's end caps, which a bent joint bares edge-on */
  const notCap = normalGeometry.y.abs().oneMinus();
  return facing.oneMinus().pow(config.power).mul(bright).mul(notCap).mul(fold);
}

/** `rgb` as a dot screen, its dots fixed on the screen, white where it is bright — see `NpcGhost` */
function dotScreen(rgb: THREE.Node<"vec3">) {
  const { angle, scale, gain } = ghostConfig.dots;
  const [cos, sinA] = [Math.cos(angle) * scale, Math.sin(angle) * scale];
  const px = screenCoordinate.xy;
  const dots = sin(px.x.mul(cos).sub(px.y.mul(sinA))).mul(sin(px.x.mul(sinA).add(px.y.mul(cos))));
  const grey = rgb.x.add(rgb.y).add(rgb.z).div(3);
  return vec3(smoothstep(0.45, 0.55, grey.mul(gain).add(dots.mul(0.5))));
}

/** Their label's text, never picked: it would be in the way of npcs and the World. It fades WITH the body */
function labelColor(w: World, u: NpcUniforms, isPickMode: THREE.Node<"bool">, fold: THREE.Node<"float">) {
  const labelTex = tslTexture(w.texNpcLabel.tex, uv()).depth(u.pickIdUniform);
  const alpha = selectAs<"float">(isPickMode, float(0), labelTex.a);
  return vec4(labelTex.rgb, alpha.mul(u.colorScale).mul(fold));
}

/** Whether either mark shows at all */
function hasMarks({ markUniforms: { under, over } }: NpcUniforms) {
  return under.w.add(over.w).greaterThan(0);
}

/** The marks at their feet, one painted over the other, never picked. A uniform branch: an npc with none reads no texture */
function marksColor(w: World, u: NpcUniforms, isPickMode: THREE.Node<"bool">, fade: THREE.Node<"float">) {
  const { under, over, layers } = u.markUniforms;
  return Fn(() => {
    const out = vec4(0).toVar();
    If(isPickMode.not().and(hasMarks(u)), () => {
      const underA = tslTexture(w.texNpcBase.tex, uv()).depth(layers.x).a.mul(under.w);
      const overA = tslTexture(w.texNpcBase.tex, uv()).depth(layers.y).a.mul(over.w);
      const alpha = overA.add(underA.mul(overA.oneMinus()));
      const rgb = mix(under.xyz, over.xyz, overA.div(alpha.max(0.001)));
      out.assign(vec4(rgb, alpha.mul(u.colorScale).mul(fade)));
    });
    return out;
  })();
}

/** Model units above their feet, clearing their select ring */
const marksLift = 0.02;

const staticKind = npcFxKinds.indexOf("static");
const noirKind = npcFxKinds.indexOf("noir");
const ghostKind = npcFxKinds.indexOf("ghost");
const shroudKind = npcFxKinds.indexOf("shroud");
const burningKind = npcFxKinds.indexOf("burning");
const decayKind = npcFxKinds.indexOf("decay");
const nervesKind = npcFxKinds.indexOf("nerves");

/** The skin layout's parts, bar `all`, whose order gives their ids */
const fxParts = (Object.keys(skinParts) as SkinPart[]).filter((part) => part !== "all");

/** Each 4px cell of the 64px skin layout's part and layer, as an id from `1` (`1 + 2 × part + overlay`), else `0`. A face covers its head */
export const skinCellPartIds = (() => {
  const ids = new Array<number>(256).fill(0);
  for (const [i, part] of fxParts.entries())
    for (const [j, layer] of (["base", "overlay"] as const).entries()) {
      const [x, y, w, h] = skinParts[part][layer] ?? [0, 0, 0, 0];
      for (let cy = y / 4; cy < (y + h) / 4; cy++)
        for (let cx = x / 4; cx < (x + w) / 4; cx++) ids[cy * 16 + cx] = 1 + 2 * i + j;
    }
  return ids;
})();

/** A skin's worn parts, not flesh, from its `worn` meta, e.g. `face+` or `head,arms-`: a bit per id of `skinCellPartIds` */
export function wornBits(meta: Meta) {
  const names = typeof meta.worn === "string" ? meta.worn.split(",") : [];
  let bits = 0;
  for (const [i, part] of fxParts.entries())
    for (const [j, layer] of (["base", "overlay"] as const).entries())
      if (
        names.some((token) => {
          const [, name, which] = token.match(/^(\w+)([-+])?$/) ?? [];
          const group: readonly string[] = skinPartGroups[name as keyof typeof skinPartGroups] ?? [name];
          const named = name === "all" || group.includes(part) || (name === "head" && part === "face"); // the face is the head's front
          return named && (which === undefined || (which === "-") === (layer === "base"));
        })
      )
        bits |= 1 << (1 + 2 * i + j);
  return bits;
}

/**
 * Whilst in a portal, `slot` its index: seen only through its oval, drawn as if just behind its panel, with no label.
 * `null` gives back their usual material. Its nodes are made once, on first use
 */
export function setPortalView(material: THREE.MeshStandardNodeMaterial, ap: Apertures, slot: null | number) {
  const view: PortalViewNodes = (material.userData.portalView ??= createPortalView(material, ap));
  if (slot !== null) view.slot.value = slot;
  const on = material.alphaTestNode === view.alphaTest;
  if (on === (slot !== null)) return;
  if (slot === null) [material.alphaTestNode, material.depthNode] = [view.base, null];
  else [view.base, material.alphaTestNode, material.depthNode] = [material.alphaTestNode, view.alphaTest, view.depth];
  material.needsUpdate = true;
}

type PortalViewNodes = ReturnType<typeof createPortalView>;

function createPortalView(material: THREE.MeshStandardNodeMaterial, ap: Apertures) {
  const slot = uniform(0);
  const { hidden, depth } = apertureNodes(ap, slot, positionWorld, positionView.z);
  // their label too, which is placed by the vertex shader where this cannot tell
  const isLabel = attribute<"float">("groupId", "float").greaterThan(0.5);
  return {
    slot,
    base: material.alphaTestNode,
    alphaTest: selectAs<"float">(hidden.or(isLabel), float(2), material.alphaTestNode ?? float(0)),
    depth,
  };
}
