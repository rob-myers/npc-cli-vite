import { useStateRef } from "@npc-cli/util";
import { useContext, useMemo } from "react";
import { attribute, cameraProjectionMatrix, cameraViewMatrix, float, positionLocal, vec2, vec3, vec4 } from "three/tsl";
import * as THREE from "three/webgpu";
import { MAX_NPCS } from "../const.env";
import { npcShadowRadius } from "../const.npc";
import { createXzQuad } from "../service/geometry";
import { type Apertures, apertureNodes } from "../service/portal-aperture";
import { selectAs, varyingAs } from "../service/tsl";
import type { Npc } from "./npc";
import { WorldContext } from "./world-context";

export default function NpcShadows() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      chests: new WeakMap(),
      shadow: createShadowResources(w.view.objectPick, w.view.foldNode),
      pocket: createShadowResources(w.view.objectPick, w.view.foldNode, pocketRenderOrder),
      chestOf(npc) {
        const { group } = npc;
        if (group === null) return undefined;
        if (!state.chests.has(group)) state.chests.set(group, group.getObjectByName("chest"));
        return state.chests.get(group);
      },
      onTick() {
        const { xzoData, xzoAttr, geo, mesh } = state.shadow;

        let [i, j] = [0, 0];
        const pocket = w.portals?.pocket;
        for (const npc of Object.values(w.n)) {
          if (npc.group === null) continue; // its mesh not yet mounted, see `groupRef`
          // in a pocket, seen through its portal: the slot is the portal's
          const portalKey = pocket?.size ? pocket.get(npc.key) : undefined;
          if (portalKey !== undefined) {
            const portal = w.portals.byKey.get(portalKey); // else shut on them: none
            const at = state.chestOf(npc)?.getWorldPosition(tmpChest) ?? npc.position; // e.g. lying ahead of it
            if (portal !== undefined) state.pocket.xzoData.set([at.x, at.z, npc.widthScale, portal.index], j++ * 4);
            continue;
          }
          // held, under their chest: leant back from their holder, their hips are pressed against it. Pulled off a bed, under their body
          const chest = npc.anim.attack.pair?.role === "victim" ? state.chestOf(npc) : undefined;
          const at = npc.anim.bodyAt ?? chest?.getWorldPosition(tmpChest) ?? npc.position;
          xzoData[i * 4] = at.x;
          xzoData[i * 4 + 1] = at.z;
          // its size: a smaller npc casts a smaller one. Sat or lain, none, as the body no longer hides it
          xzoData[i * 4 + 2] = npc.isNotStanding() ? 0 : npc.widthScale;
          // a shadow goes where the npc casting it goes, faded room and all
          xzoData[i * 4 + 3] = npc.roomSlot.value;
          i++;
        }
        geo.instanceCount = i;
        mesh.visible = i > 0; // nobody to shade: no draw call at all
        xzoAttr.needsUpdate = true;
        state.pocket.geo.instanceCount = j;
        state.pocket.mesh.visible = j > 0;
        state.pocket.xzoAttr.needsUpdate = j > 0;
      },
    }),
    { reset: { shadow: false } },
  );

  w.shadows = state;

  useMemo(() => {
    // the same fade the npc casting it reads, so the two keep step — except in `sense`, where the npc
    // stays blacked out rather than going, and a shadowless figure reads as floating
    const fade = w.view.fadeRoomsFx.getVisiblity(state.shadow.xzo.w).max(w.view.fadeRoomsFx.sightNode.oneMinus());
    const { vertexNode, colorNode } = shadowNodes(state.shadow, fade);
    state.shadow.mat.vertexNode = vertexNode;
    state.shadow.mat.colorNode = colorNode;
    state.shadow.mat.needsUpdate = true;
    if (w.portals != null)
      Object.assign(state.pocket.mat, pocketNodes(state.pocket, w.portals.apertures, w.view), { needsUpdate: true });
  }, [w.view.fadeRoomsFx.uid]);

  return (
    <>
      <primitive object={state.shadow.mesh} />
      <primitive object={state.pocket.mesh} />
    </>
  );
}

const tmpChest = new THREE.Vector3();

export type State = {
  /** Each npc mesh's chest bone, found once */
  chests: WeakMap<THREE.Object3D, THREE.Object3D | undefined>;
  shadow: ReturnType<typeof createShadowResources>;
  /** Those of npcs in a pocket, `xzo.w` their portal's index, drawn over it — see `npc-portal` */
  pocket: ReturnType<typeof createShadowResources>;
  chestOf(npc: Npc): THREE.Object3D | undefined;
  onTick(): void;
};

function createShadowResources(
  objectPick: THREE.UniformNode<"float", number>,
  fold: THREE.UniformNode<"float", number>,
  renderOrder = 0,
) {
  const base = createXzQuad();
  const pos = base.getAttribute("position") as THREE.BufferAttribute;
  const quadSide = npcShadowRadius * 2;
  for (let i = 0; i < pos.count; i++) {
    pos.setX(i, (pos.getX(i) - 0.5) * quadSide);
    pos.setZ(i, (pos.getZ(i) - 0.5) * quadSide);
  }
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute("position", pos);
  geo.setAttribute("uv", base.getAttribute("uv"));
  geo.setIndex(base.getIndex());
  // per instance: world `xz`, its size (`0` hides it), then the slot of the room its npc stands in
  const xzoData = new Float32Array(MAX_NPCS * 4);
  const xzoAttr = new THREE.InstancedBufferAttribute(xzoData, 4);
  geo.setAttribute("shadowXZO", xzoAttr);
  geo.instanceCount = 0;

  const xzo = attribute<"vec4">("shadowXZO", "vec4");

  const mat = new THREE.MeshBasicNodeMaterial({
    name: "npc-shadows",
    transparent: true,
    depthWrite: false,
    side: THREE.FrontSide,
    // A shadow DARKENS what is already there and contributes nothing of its own. Normal blending
    // over black does the darkening well enough — `dst * (1 - a)` — but it writes the ALPHA channel
    // too, and the floor is only part opaque (`floor.hullFill` carries its own alpha). The shadow
    // would then fill that transparency in, reading as a solid disc laid on a see-through floor
    // rather than a shadow cast upon it.
    //
    // So: rgb multiplied down by the coverage, and the destination's alpha left exactly as it was.
    // Where nothing was drawn at all, `dst` is already nought and this leaves it there — the
    // shadow cannot stain the backdrop beyond the hull
    blending: THREE.CustomBlending,
    blendSrc: THREE.ZeroFactor,
    blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor,
    blendDstAlpha: THREE.OneFactor,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = renderOrder;

  return { geo, mat, mesh, xzoData, xzoAttr, xzo, objectPick, fold };
}

/** Metres off the floor: above a dropped point decor's top (0.01), which it darkens, and below the rings (0.02) */
const shadowY = 0.015;

/**
 * What the shadow draws, given how much of its npc's room is shown — it simply goes with them.
 *
 * Rebuilt whenever `fade-rooms` is, since it captures that service's nodes — hence a function
 * rather than something settled once with the geometry
 */
function shadowNodes(shadow: ReturnType<typeof createShadowResources>, fade: THREE.Node<"float">) {
  const { xzo, objectPick, fold } = shadow;
  const scale = xzo.z;
  const worldPos = vec4(positionLocal.x.mul(scale).add(xzo.x), shadowY, positionLocal.z.mul(scale).add(xzo.y), 1.0);

  // plain circle, solid out to (radius - edgeSoftness) then a thin fade
  const distToCenter = vec2(positionLocal.x, positionLocal.z).length();
  const edgeSoftness = npcShadowRadius * 0.2;
  const baseAlpha = float(1)
    .sub(distToCenter.sub(npcShadowRadius - edgeSoftness).div(edgeSoftness))
    .clamp(0, 1)
    .mul(npcShadowAlphaFactor);
  const alpha = selectAs<"float">(objectPick.notEqual(0), float(0), baseAlpha);

  return {
    vertexNode: cameraProjectionMatrix.mul(cameraViewMatrix.mul(worldPos)),
    colorNode: vec4(0, 0, 0, alpha.mul(fold).mul(fade)),
  };
}

/**
 * How much of what lies beneath a shadow it takes away — see the blending above, which makes this
 * a share of what is there rather than an amount of black laid over it
 */
const npcShadowAlphaFactor = 0.5;

/** After portals, which they are seen through, and before the npcs in them */
const pocketRenderOrder = 4.55;

/** A pocketed npc's shadow: on the corridor's floor through its portal, and nowhere else */
function pocketNodes(
  shadow: ReturnType<typeof createShadowResources>,
  ap: Apertures,
  view: { fadeRoomsFx: { getVisiblity(slot: THREE.Node<"float">): THREE.Node<"float"> } },
) {
  const { xzo } = shadow;
  const world = vec3(positionLocal.x.mul(xzo.z).add(xzo.x), shadowY, positionLocal.z.mul(xzo.z).add(xzo.y));
  const aperture = apertureNodes(
    ap,
    varyingAs<"float">(xzo.w, "vPocketShadowSlot"),
    varyingAs<"vec3">(world, "vPocketShadowWorld"),
    varyingAs<"float">(cameraViewMatrix.mul(vec4(world, 1)).z, "vPocketShadowViewZ"),
  );
  const { vertexNode, colorNode } = shadowNodes(shadow, view.fadeRoomsFx.getVisiblity(aperture.roomSlot));
  return {
    vertexNode,
    colorNode: colorNode.mul(vec4(1, 1, 1, selectAs<"float">(aperture.hidden, float(0), float(1)))),
    depthNode: aperture.depth,
  };
}
