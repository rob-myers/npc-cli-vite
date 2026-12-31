import { useStateRef } from "@npc-cli/util";
import { useContext, useEffect, useMemo } from "react";
import { float, select } from "three/tsl";
import * as THREE from "three/webgpu";
import type { Occluder, SegGrid } from "../service/seg-grid";
import { WorldContext } from "./world-context";

/** The "solid grid" overlay: `w.e.solidGrid`, coloured by kind. It is `w.debug.solidGrid` */
export function SolidGridDebug() {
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

  w.debug.solidGrid = state;

  const grid = w.e.solidGrid;
  const geo = useMemo(() => (state.shown ? createGeo(grid) : null), [state.shown, grid]);
  useEffect(() => () => geo?.dispose(), [geo]);

  const material = useMemo(() => {
    const mat = new THREE.LineBasicNodeMaterial({
      name: "debug-solid-grid",
      vertexColors: true,
      transparent: true,
      depthTest: false,
      alphaTest: 0.01,
    });
    mat.opacityNode = select(w.view.objectPick.notEqual(0), float(0), float(1));
    return mat;
  }, []);

  return geo !== null && <lineSegments geometry={geo} material={material} frustumCulled={false} renderOrder={-4} />;
}

function createGeo(grid: SegGrid) {
  const positions: number[] = [];
  const colors: number[] = [];
  for (const { a, b, kind } of grid.occluders()) {
    const color = colorOf[kind];
    positions.push(a.x, height, a.y, b.x, height, b.y);
    colors.push(...color.toArray(), ...color.toArray());
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  return geo;
}

/** Metres off the floor */
const height = 0.02;
/** `low` is under `sightConfig.standBlockHeight`, and `obstacle` at least it */
const colorOf: Record<Occluder["kind"], THREE.Color> = {
  wall: new THREE.Color("white"),
  door: new THREE.Color("lime"),
  low: new THREE.Color("orange"),
  obstacle: new THREE.Color("red"),
  window: new THREE.Color("cyan"),
  decor: new THREE.Color("magenta"), // none so far
};

export type State = {
  shown: boolean;
  toggle(): void;
};
