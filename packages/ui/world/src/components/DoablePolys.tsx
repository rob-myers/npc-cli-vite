import { useStateRef } from "@npc-cli/util";
import { getNodeByRef, type NavMesh, type NodeRef } from "navcat";
import { useContext, useEffect, useMemo } from "react";
import { float, select } from "three/tsl";
import * as THREE from "three/webgpu";
import { getNavDoables } from "../service/worker-data";
import { WorldContext } from "./world-context";

/**
 * The "doable polys" overlay: each doable's polygons in its own colour, a line to each, and a cross at each stand.
 * A red cross is a doable with none. It is `w.debug.doablePolys` — see `docs/npc-placement.md`
 */
export function DoablePolys() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      shown: false,

      toggle() {
        state.set({ shown: !state.shown });
        w.view.forceUpdate();
      },
    }),
  );

  w.debug.doablePolys = state;

  const { navMesh, doableSides } = w.nav;
  const geos = useMemo(
    () => (state.shown ? createGeos(navMesh, doableSides ?? {}, getNavDoables(w.gms)) : null),
    [state.shown, navMesh, doableSides],
  );
  useEffect(() => () => [geos?.fill, geos?.lines].forEach((geo) => geo?.dispose()), [geos]);

  const materials = useMemo(() => {
    const opacity = (value: number) => select(w.view.objectPick.notEqual(0), float(0), float(value));
    const opts = {
      name: "debug-doable-polys",
      vertexColors: true,
      transparent: true,
      depthTest: false,
      alphaTest: 0.01,
    };
    const fill = new THREE.MeshBasicNodeMaterial({ ...opts, side: THREE.DoubleSide, forceSinglePass: true });
    fill.opacityNode = opacity(0.3);
    const lines = new THREE.LineBasicNodeMaterial(opts);
    lines.opacityNode = opacity(0.9);
    return { fill, lines };
  }, []);

  return (
    geos !== null && (
      <>
        <mesh geometry={geos.fill} material={materials.fill} frustumCulled={false} renderOrder={-5} />
        <lineSegments geometry={geos.lines} material={materials.lines} frustumCulled={false} renderOrder={-4} />
      </>
    )
  );
}

function createGeos(navMesh: NavMesh, sides: WW.DoableSides, doables: WW.NavDoable[]) {
  const [fill, lines] = [new Colored(), new Colored()];
  for (const [i, { key, x, y }] of doables.entries()) {
    const side = sides[key];
    if (side === undefined) {
      lines.cross({ x, y }, 0.15, noneColor);
      continue;
    }
    const color = new THREE.Color().setHSL((i * goldenRatio) % 1, 1, 0.6);
    for (const ref of side.refs) {
      const outline = outlineOf(navMesh, ref);
      for (let j = 2; j < outline.length; j++) fill.add(color, outline[0], outline[j - 1], outline[j]);
      outline.forEach((p, j) => lines.add(color, p, outline[(j + 1) % outline.length]));
      const { length } = outline;
      const centre = outline.reduce((sum, p) => ({ x: sum.x + p.x / length, y: sum.y + p.y / length }), { x: 0, y: 0 });
      lines.add(color, { x, y }, centre);
    }
    for (const p of side.stands) if (p !== null) lines.cross(p, 0.04, color);
  }
  return { fill: fill.toGeo(), lines: lines.toGeo() };
}

/** A polygon's vertices on the ground */
function outlineOf(navMesh: NavMesh, ref: NodeRef): Geom.VectJson[] {
  const { tileId, polyIndex } = getNodeByRef(navMesh, ref);
  const { polys, vertices } = navMesh.tiles[tileId];
  return polys[polyIndex].vertices.map((v) => ({ x: vertices[3 * v], y: vertices[3 * v + 2] }));
}

/** Coloured ground points, for a geometry */
class Colored {
  positions: number[] = [];
  colors: number[] = [];

  add(color: THREE.Color, ...ps: Geom.VectJson[]) {
    for (const { x, y } of ps) {
      this.positions.push(x, height, y);
      this.colors.push(color.r, color.g, color.b);
    }
  }
  cross({ x, y }: Geom.VectJson, r: number, color: THREE.Color) {
    this.add(color, { x: x - r, y: y - r }, { x: x + r, y: y + r }, { x: x - r, y: y + r }, { x: x + r, y: y - r });
  }
  toGeo() {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(this.positions, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(this.colors, 3));
    return geo;
  }
}

/** Metres off the floor */
const height = 0.02;
/** Spreads hues, so doables side by side differ */
const goldenRatio = 0.618;
const noneColor = new THREE.Color("red");

export type State = {
  shown: boolean;
  toggle(): void;
};
