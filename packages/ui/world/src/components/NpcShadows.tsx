import { useStateRef } from "@npc-cli/util";
import { Mat, Poly, Vect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { useContext, useMemo } from "react";
import * as THREE from "three/webgpu";
import { npcShadowRadius } from "../const.npc";
import {
  createShadowResources,
  pocketShadowNodes,
  type ShadowCut,
  type ShadowResources,
  shadowNodes,
} from "../service/npc-shadow.shader";
import type { Npc } from "./npc";
import { bodyCapsule, type Capsule } from "./npc-crawl";
import { WorldContext } from "./world-context";

export default function NpcShadows() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      chests: new WeakMap(),
      pocket: createShadowResources(pocketRenderOrder),
      seats: new WeakMap(),
      shadow: createShadowResources(),
      chestOf(npc) {
        const { group } = npc;
        if (group === null) return undefined;
        if (!state.chests.has(group)) state.chests.set(group, group.getObjectByName("chest"));
        return state.chests.get(group);
      },
      cutsOf(npc) {
        const { x, z } = npc.position;
        const ry = npc.rotation.y;
        const was = state.seats.get(npc);
        if (was?.x === x && was.z === z && was.ry === ry && was.gmsHash === w.gmsHash) return was.cuts;
        const gmId = w.findGmIdContaining({ x, y: z });
        const cuts = gmId === null ? [] : cutsAt(w.gms[gmId], { x, y: z }, ry, npc.widthScale);
        state.seats.set(npc, { x, z, ry, gmsHash: w.gmsHash, cuts });
        return cuts;
      },
      onTick() {
        let [i, j] = [0, 0];
        const pocket = w.portals?.pocket;
        for (const npc of Object.values(w.n)) {
          if (npc.group === null) continue; // its mesh not yet mounted, see `groupRef`
          // in a pocket, seen through its portal: the slot is the portal's
          const portalKey = pocket?.size ? pocket.get(npc.key) : undefined;
          if (portalKey !== undefined) {
            const portal = w.portals.byKey.get(portalKey); // else shut on them: none
            const { x, z } = state.chestOf(npc)?.getWorldPosition(tmpChest) ?? npc.position; // e.g. lying ahead of it
            if (portal !== undefined) state.pocket.write(j++, { x, z, half: 0, ry: 0 }, npc.widthScale, portal.index);
            continue;
          }
          // held, under their chest: leant back from their holder, their hips are pressed against it. Pulled off a bed, under their body
          const chest = npc.anim.attack.pair?.role === "victim" ? state.chestOf(npc) : undefined;
          const at = npc.anim.bodyAt ?? chest?.getWorldPosition(tmpChest) ?? npc.position;
          const body = bodyCapsule(npc, at, tmpCapsule);
          const seated = npc.anim.posture === "sit" && npc.anim.bodyAt === null;
          if (seated) {
            // from their hips to past their feet
            body.half = seatedHalf * npc.widthScale;
            body.x -= Math.sin(body.ry) * body.half;
            body.z -= Math.cos(body.ry) * body.half;
          }
          // lain, none, as the body no longer hides it
          const scale = seated || !npc.isNotStanding() ? npc.widthScale : 0;
          state.shadow.write(i++, body, scale, npc.roomSlot.value, seated ? state.cutsOf(npc) : undefined);
        }
        state.shadow.show(i);
        state.pocket.show(j);
      },
    }),
    { reset: { pocket: true, seats: true, shadow: true } },
  );

  w.shadows = state;

  useMemo(() => {
    Object.assign(state.shadow.mat, shadowNodes(state.shadow, w.view), { needsUpdate: true });
    if (w.portals != null)
      Object.assign(state.pocket.mat, pocketShadowNodes(state.pocket, w.view, w.portals.apertures), {
        needsUpdate: true,
      });
    if (w.n !== null) state.onTick(); // a hot reload's are empty, and whilst paused nothing else fills them
  }, [w.view.fadeRoomsFx.uid]);

  return (
    <>
      <primitive object={state.shadow.mesh} />
      <primitive object={state.pocket.mesh} />
    </>
  );
}

export type State = {
  /** Each npc mesh's chest bone, found once */
  chests: WeakMap<THREE.Object3D, THREE.Object3D | undefined>;
  /** Those of npcs in a pocket, drawn over their portal — see `npc-portal` */
  pocket: ShadowResources;
  /** What cut each npc's shadow when last sat, and where they were */
  seats: WeakMap<Npc, { x: number; z: number; ry: number; gmsHash: number; cuts: ShadowCut[] }>;
  shadow: ShadowResources;
  chestOf(npc: Npc): THREE.Object3D | undefined;
  /** The drop shadows of their seat and the nearest table, which theirs must not darken twice */
  cutsOf(npc: Npc): ShadowCut[];
  onTick(): void;
};

/**
 * Their seat, then the nearest table their shadow reaches. No rectangle fits a `curved` table, which is ignored.
 * A seat with `meta.alcove` has no table, as it stands in a dent of it.
 */
function cutsAt(gm: Geomorph.LayoutInstance, hips: Geom.VectJson, ry: number, scale: number): ShadowCut[] {
  const ahead = seatedHalf * scale;
  const middle = { x: hips.x - Math.sin(ry) * ahead, y: hips.y - Math.cos(ry) * ahead };
  const [localHips, localMiddle] = [hips, middle].map((p) => gm.inverseMatrix.transformPoint({ ...p }));

  const shadowed = gm.obstacles.flatMap(({ origPoly, transform, meta }) =>
    meta["no-shadow"] ? [] : [{ meta, poly: origPoly.clone().applyMatrix(tmpMat.setMatrixValue(transform)) }],
  );
  const under = shadowed.filter(({ poly }) => poly.contains(localHips));
  const seat = under.find((o) => !isTable(o.meta)) ?? under[0]; // a table may reach over their seat
  /** Metres from its middle to its furthest */
  const reach = (seatedHalf + npcShadowRadius) * scale;
  let table: Geom.Poly | undefined;
  if (seat?.meta.alcove !== true) {
    let nearest = reach;
    for (const o of shadowed) {
      if (o === seat || !isTable(o.meta) || o.meta.curved === true) continue;
      const dist = distToPoly(localMiddle, o.poly);
      if (dist < nearest) [table, nearest] = [o.poly, dist];
    }
  }
  // a box round the whole of e.g. a U-shaped desk would cover their chair too
  if (table !== undefined && !isConvex(table.outline)) table = partWithin(table, localMiddle, reach);
  return [seat?.poly, table].flatMap((poly) =>
    poly === undefined ? [] : [cutOf(poly.outline.map((p) => gm.matrix.transformPoint(Vect.from(p))))],
  );
}

function isConvex(outline: Geom.Vect[]) {
  return outline.every((a, i) => {
    const normal = Vect.from(outline[(i + 1) % outline.length])
      .sub(a)
      .rotate(Math.PI / 2)
      .normalize();
    const outs = outline.map((p) => normal.x * (p.x - a.x) + normal.y * (p.y - a.y));
    return Math.max(...outs) < onLine || Math.min(...outs) > -onLine;
  });
}

/** The part of `poly` nearest `p`, within a square about `p` lined up with its longest edge */
function partWithin(poly: Geom.Poly, p: Geom.VectJson, reach: number): Geom.Poly | undefined {
  const angle = longestEdgeAngle(poly.outline);
  const square = [
    [1, 1],
    [-1, 1],
    [-1, -1],
    [1, -1],
  ].map(([x, y]) => new Vect(x * reach, y * reach).rotate(angle).translate(p.x, p.y));
  const parts = Poly.intersect([poly], [new Poly(square)]);
  return parts.sort((a, b) => distToPoly(p, a) - distToPoly(p, b))[0]?.cleanFinalReps();
}

function longestEdgeAngle(outline: Geom.Vect[]) {
  const edges = outline.map((p, i) => Vect.from(outline[(i + 1) % outline.length]).sub(p));
  return edges.reduce((long, edge) => (edge.length > long.length ? edge : long)).angle;
}

/** Metres from `p` to `poly`, `0` if inside */
function distToPoly(p: Geom.VectJson, poly: Geom.Poly) {
  if (poly.contains(p)) return 0;
  const { outline } = poly;
  return Math.min(
    ...outline.map((a, i) => geomService.getDistanceToSeg(p.x, p.y, a, outline[(i + 1) % outline.length])),
  );
}

/** A counter to sit at has `surface` alone */
function isTable(meta: Meta) {
  return meta.table === true || meta.surface === true;
}

/**
 * Encodes `outline` as the box round it, lined up with its longest edge, less its corners.
 * The edge that slices most off a corner stands for all four, e.g. a toilet's front, as no shadow reaches its back.
 */
function cutOf(outline: Geom.Vect[]): ShadowCut {
  const edges = outline.map((p, i) => Vect.from(outline[(i + 1) % outline.length]).sub(p));
  const angle = longestEdgeAngle(outline);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const us = outline.map((p) => p.x * cos + p.y * sin);
  const vs = outline.map((p) => p.y * cos - p.x * sin);
  const [u0, u1, v0, v1] = [Math.min(...us), Math.max(...us), Math.min(...vs), Math.max(...vs)];
  const [u, v, halfW, halfD] = [(u0 + u1) / 2, (v0 + v1) / 2, (u1 - u0) / 2, (v1 - v0) / 2];

  let [sliceW, sliceD] = [minSlice, minSlice];
  for (const [i, edge] of edges.entries()) {
    /** Across the edge, along the box's axes */
    const normal = new Vect(edge.y * cos - edge.x * sin, -edge.x * cos - edge.y * sin).normalize();
    const outs = us.map((_, k) => normal.x * (us[k] - us[i]) + normal.y * (vs[k] - vs[i]));
    // an edge of its hull alone, with the whole outline to one side
    if (Math.max(...outs) > onLine && Math.min(...outs) < -onLine) continue;
    const [nu, nv] = [Math.abs(normal.x), Math.abs(normal.y)];
    if (Math.min(nu, nv) < onLine) continue; // along a side
    /** From the edge's line to the corner of the box it faces */
    const by = nu * halfW + nv * halfD - Math.abs(normal.x * (us[i] - u) + normal.y * (vs[i] - v));
    const [w, d] = [by / nu, by / nv];
    if (w * d > sliceW * sliceD) [sliceW, sliceD] = [w, d];
  }
  return { x: u * cos - v * sin, z: u * sin + v * cos, halfW, halfD, angle, sliceW, sliceD };
}

/** Metres within which a point is on a line */
const onLine = 0.01;

/** Metres sliced off a square corner: too little to see */
const minSlice = 0.001;

/** Half the straight length of a default npc's shadow, sat */
const seatedHalf = 0.09;

/** After portals, which they are seen through, and before the npcs in them */
const pocketRenderOrder = 4.55;

const tmpCapsule: Capsule = { x: 0, z: 0, half: 0, ry: 0 };
const tmpChest = new THREE.Vector3();
const tmpMat = new Mat();
