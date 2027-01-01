import { useStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { pause } from "@npc-cli/util/legacy/generic";
import { useFrame } from "@react-three/fiber";
import debounce from "debounce";
import { createNavMeshHelper, type DebugObject as NavMeshHelperObject } from "navcat/three";
import { useContext, useEffect, useMemo } from "react";
import { attribute, float, select, smoothstep, texture, uv, vec2 } from "three/tsl";
import * as THREE from "three/webgpu";
import { sguToWorldScale, shotOutcomes } from "../const.env";
import { createFloorGrid } from "../service/floor-grid";
import { createArrowGeo, createXzQuad, embedXZMat4 } from "../service/geometry";
import { OBJECT_PICK_KEY_TO_RED } from "../service/pick";
import { getWorldStore } from "../service/storage";
import { selectAs } from "../service/tsl";
import { MemoizedDebugPhysicsColliders } from "./DebugPhysicsColliders";
import { DecorInspector } from "./DecorInspector";
import { DoablePolys } from "./DoablePolys";
import { Falls } from "./Falls";
import { Navpaths } from "./Navpaths";
import { boxAheadOutline } from "./npc-geometry";
import { SolidGridDebug } from "./SolidGridDebug";
import { SpotOverlay } from "./SpotOverlay";
import { WorldContext } from "./world-context";

export function Debug() {
  const w = useContext(WorldContext);
  const quad = useMemo(() => createXzQuad(), []);
  const polylinesGeo = useMemo(() => {
    const geo = createXzQuad();
    // -1 for a disc, -2 an arrowhead, -3 a ring, else a segment's dash-and-gap repeats, 0 if solid — see `materials.polylines`
    geo.setAttribute("shape", new THREE.InstancedBufferAttribute(new Float32Array(maxPolylineInstances), 1));
    // rgb, then opacity
    geo.setAttribute("lineColor", new THREE.InstancedBufferAttribute(new Float32Array(maxPolylineInstances * 4), 4));
    return geo;
  }, []);
  const decorPointsGeo = useMemo(() => {
    const geo = createXzQuad();
    geo.setAttribute("uvOffsets", new THREE.InstancedBufferAttribute(new Float32Array(maxDecorPoints * 2), 2));
    geo.setAttribute("uvDimensions", new THREE.InstancedBufferAttribute(new Float32Array(maxDecorPoints * 2), 2));
    geo.setAttribute("uvTextureIds", new THREE.InstancedBufferAttribute(new Uint32Array(maxDecorPoints), 1));
    return geo;
  }, []);

  const state = useStateRef(
    (): State => ({
      arrowGeo: createArrowGeo(),
      // the instanced meshes, via `state.ref`
      boundaryInst: null as unknown as THREE.InstancedMesh,
      polylinesInst: null as unknown as THREE.InstancedMesh,
      debugPointsInst: null as unknown as THREE.InstancedMesh,
      doorNormalsInst: null as unknown as THREE.InstancedMesh,
      navPathInst: null as unknown as THREE.InstancedMesh,
      debugPointInstanceIdToDecorId: [],
      localBoundary: [] as XZSeg[],
      polylines: new Map(),
      decorShown: getWorldStore(w.key).read().decorShown,
      navpaths: null,
      falls: null,
      doablePolys: null,
      solidGrid: null,
      raysShown: getWorldStore(w.key).read().raysShown ?? false,
      doorNormalsShown: false,
      gridShown: getWorldStore(w.key).read().gridShown,
      logGPUInfo: false,
      navMeshHelper: null,
      navMeshShown: false,
      doPointsShown: false,
      originShown: false,
      pickGdkeyOpensDoors: getWorldStore(w.key).read().pickOpenDoors,
      pickDoors: getWorldStore(w.key).read().pickDoors,
      contextMenu: getWorldStore(w.key).read().contextMenu,
      gunToastShown: getWorldStore(w.key).read().gunToastShown ?? false,
      infiniteAmmo: getWorldStore(w.key).read().infiniteAmmo ?? false,
      hudLayout: getWorldStore(w.key).read().hudLayout,
      forceShot: shotOutcomes.find((outcome) => outcome === getWorldStore(w.key).read().forceShot) ?? "hit",
      shotAuto: getWorldStore(w.key).read().shotAuto ?? false,

      physicsLines: new THREE.BufferGeometry(),
      physicsColliders: [] as (WW.PhysicDebugItem & { parsedKey: WW.PhysicsParsedBodyKey })[],
      physicsCollidersShown: false,
      dynamicKeys: new Set(),

      decodeDebugPointInstanceId(instanceId) {
        const entry = state.debugPointInstanceIdToDecorId[instanceId];
        if (!entry) return null;
        const item = w.gms[entry.gmId]?.decor[entry.decorId];
        return item ? { ...item.meta } : null;
      },
      drawDynamicColliders() {
        const body = state.physicsColliders.find((x) => x.userData.type === "npc")?.userData;
        const radius = body?.type === "npc" ? body.radius : undefined;
        const next = new Map<string, Polyline>();
        for (const npc of Object.values(state.physicsCollidersShown ? (w.n ?? {}) : {})) {
          const { x, z } = npc.position;
          if (radius !== undefined) {
            next.set(`collider npc ${npc.key}`, {
              points: [[x, z, dynamicHeight]],
              color: dynamicLooks.npc,
              discRadius: radius,
              opacity: 0.4,
              ring: true,
            });
          }
          for (const { kind, ...box } of w.npc.boxesAhead(npc)) {
            next.set(`collider ${kind} ${npc.key}`, {
              points: boxAheadOutline(npc, box).map(([px, pz]) => [px, pz, dynamicHeight]),
              color: w.physics.boxHits.has(`${kind} ${npc.key}`) ? dynamicLooks.hit : dynamicLooks[kind],
              discRadius: 0,
              opacity: 0.5,
            });
          }
        }
        const gone = [...state.dynamicKeys].filter((key) => next.has(key) === false).map((key) => [key, null] as const);
        if (next.size === 0 && gone.length === 0) return;
        state.setPolylines([...next, ...gone]);
        state.dynamicKeys = new Set(next.keys());
      },
      onPhysicsDebugData(e) {
        if (e.data.type !== "physics-debug-data-response") return;
        state.physicsColliders = e.data.items;
        state.physicsLines.dispose();
        state.physicsLines = new THREE.BufferGeometry();
        state.physicsLines.setAttribute("position", new THREE.BufferAttribute(new Float32Array(e.data.lines), 3));
        state.update();
        w.view.forceUpdate();
      },
      showPhysicsColliders(shouldShow = !state.physicsCollidersShown) {
        state.set({
          physicsCollidersShown: shouldShow,
          physicsColliders: [],
          physicsLines: new THREE.BufferGeometry(),
        });
        // the listener and the first request are the effect's, below
        if (shouldShow === false) {
          state.drawDynamicColliders();
          pause().then(() => w.view.forceUpdate());
        }
      },
      updateDoorNormals() {
        const inst = state.doorNormalsInst;
        if (!inst) return;
        let count = 0;
        for (const door of Object.values(w.door?.byKey ?? [])) {
          if (count >= maxDoorNormals) break;
          const mid = { x: (door.src.x + door.dst.x) / 2, y: (door.src.y + door.dst.y) / 2 };
          const n = door.normal;
          embedXZMat4(
            { a: n.x * arrowLen, b: n.y * arrowLen, c: -n.y * arrowWidth, d: n.x * arrowWidth, e: mid.x, f: mid.y },
            { yHeight: doorNormalHeight, mat4: tmpMat4 },
          );
          inst.setMatrixAt(count++, tmpMat4);
        }
        inst.count = count;
        inst.instanceMatrix.needsUpdate = true;
      },
      updateDecorPoints() {
        const inst = state.debugPointsInst;
        if (!inst || !w.sheets || !w.decor.ready) return;
        const uvOffs = decorPointsGeo.getAttribute("uvOffsets");
        const uvDims = decorPointsGeo.getAttribute("uvDimensions");
        const uvTexIds = decorPointsGeo.getAttribute("uvTextureIds");
        state.debugPointInstanceIdToDecorId.length = 0;
        let count = 0;
        for (let gmId = 0; gmId < w.gms.length; gmId++) {
          const gm = w.gms[gmId];
          for (let decorId = 0; decorId < gm.decor.length; decorId++) {
            const decor = gm.decor[decorId];
            // 🔔 only showing decor points with meta.on
            if (decor.type !== "point" || decor.meta.on !== true) continue;
            const imgKey = w.decor.getDecorImgKey(decor);
            const entry = w.sheets.decor[imgKey];
            const dims = entry && w.sheets.maxDecorSheetDim;
            if (!entry || !dims) {
              count++;
              continue;
            }
            (uvOffs.array as Float32Array).set([entry.rect.x / dims.width, entry.rect.y / dims.height], count * 2);
            // biome-ignore format: succint
            (uvDims.array as Float32Array).set([entry.rect.width / dims.width, entry.rect.height / dims.height], count * 2);
            (uvTexIds.array as Uint32Array)[count] = entry.sheetId;
            const pw = entry.originalWidth * sguToWorldScale;
            const ph = entry.originalHeight * sguToWorldScale;
            const angle = decor.orient * (Math.PI / 180);
            const cos = Math.cos(angle),
              sin = Math.sin(angle);
            const a = cos * pw,
              b = sin * pw,
              c = -sin * ph,
              d = cos * ph;
            embedXZMat4(
              { a, b, c, d, e: decor.x - (a + c) * 0.5, f: decor.y - (b + d) * 0.5 },
              { yScale: onPointHeight, yHeight: (decor.meta.y ?? 0) + 0.01, mat4: tmpMat4 },
            );
            inst.setMatrixAt(count, tmpMat4);
            state.debugPointInstanceIdToDecorId[count] = { gmId, decorId };
            if (++count >= maxDecorPoints) break;
          }
          if (count >= maxDecorPoints) break;
        }
        inst.count = count;
        inst.instanceMatrix.needsUpdate = true;
        uvOffs.needsUpdate = uvDims.needsUpdate = uvTexIds.needsUpdate = true;
      },
      setLocalBoundary(segs) {
        state.localBoundary = segs;
        state.drawBoundary();
      },
      setPolyline(key, polyline) {
        state.polylines.set(key, polyline);
        state.drawPolylines();
      },
      setPolylines(entries) {
        for (const [key, polyline] of entries) {
          if (polyline === null) state.polylines.delete(key);
          else state.polylines.set(key, polyline);
        }
        state.drawPolylines();
      },
      removePolyline(key) {
        if (state.polylines.delete(key) === true) state.drawPolylines();
      },
      drawBoundary() {
        // written straight through the ref, nothing rendering — the caller asks for a frame if it
        // needs one. Rarely changes, and shares nothing with `drawPolylines`
        writeSegmentInstances(state.boundaryInst, state.localBoundary, debugSegHeight);
        if (state.boundaryInst) state.boundaryInst.visible = state.boundaryInst.count > 0; // empty, it is not drawn
      },
      drawPolylines() {
        const inst = state.polylinesInst;
        if (!inst) return;
        const shape = polylinesGeo.getAttribute("shape").array as Float32Array;
        const lineColor = polylinesGeo.getAttribute("lineColor").array as Float32Array;
        let offset = 0;
        for (const {
          points,
          color,
          opacity = 1,
          width = pathWidth,
          discRadius = polylineDiscRadius,
          dash = 0,
          arrow = 0,
          startDisc = discRadius,
          ring = false,
        } of [...state.polylines.values()].sort((a, b) => raisedOf(a) - raisedOf(b))) {
          const ps = points.slice(0, Math.floor((maxPolylineInstances - offset + 1) / 2));
          if (ps.length === 0) continue;
          tmpColor.set(color);
          /** A disc per point, the last an arrowhead if asked, else none: lines alone */
          const discs = discRadius > 0 || startDisc > 0 || arrow > 0 ? ps.length : 0;
          for (const [i, [x, z, y]] of ps.slice(0, discs).entries()) {
            const head = arrow > 0 && i > 0 && i === ps.length - 1;
            if (head) writeArrowInstance(inst, offset + i, ps[i - 1], ps[i], arrow);
            else writeDiscInstance(inst, offset + i, x, z, i === 0 ? startDisc : discRadius, y);
            shape[offset + i] = head ? -2 : ring ? -3 : -1;
          }
          const segs = ps.slice(1).map((q, i) => [ps[i], q] as const);
          for (const [i, [p, q]] of segs.entries()) {
            writeSegmentInstance(inst, offset + discs + i, p, q, width);
            shape[offset + discs + i] = dash > 0 ? Math.hypot(q[0] - p[0], q[1] - p[1]) / (2 * dash) : 0;
          }
          inst.count = offset + discs + segs.length;
          for (let i = 0; i < discs + segs.length; i++) {
            tmpColor.toArray(lineColor, (offset + i) * 4);
            lineColor[(offset + i) * 4 + 3] = opacity;
          }
          offset += discs + segs.length;
        }
        inst.count = offset;
        inst.visible = offset > 0; // empty, it is not drawn
        inst.instanceMatrix.needsUpdate = true;
        polylinesGeo.getAttribute("shape").needsUpdate = true;
        polylinesGeo.getAttribute("lineColor").needsUpdate = true;
      },
      setInfiniteAmmo(on) {
        state.set({ infiniteAmmo: on });
        getWorldStore(w.key).patch({ infiniteAmmo: on });
        w.hud?.update();
      },
      setShot(shot) {
        state.set(shot);
        getWorldStore(w.key).patch(shot);
        w.hud?.update();
      },
      toggleDecor() {
        const decorShown = !state.decorShown;
        state.set({ decorShown });
        getWorldStore(w.key).patch({ decorShown });
        w.decor.setupRuntimeInstances(); // decor not meant to show is drawn whilst decorating
        w.view.forceUpdate();
      },
      toggleGrid() {
        const gridShown = !state.gridShown;
        state.set({ gridShown });
        getWorldStore(w.key).patch({ gridShown });
        w.r3f?.invalidate();
      },
      toggleGunToast(shown = !state.gunToastShown) {
        state.set({ gunToastShown: shown, forceShot: shown ? state.forceShot : "hit" });
        getWorldStore(w.key).patch({ gunToastShown: shown, forceShot: state.forceShot });
        w.hud?.update();
      },
    }),
    {
      reset: { arrowGeo: false },
    },
  );

  w.debug = state;

  useFrame((root) => {
    const gl = root.gl as unknown as THREE.WebGPURenderer;
    gl.info.autoReset = false;
    if (state.logGPUInfo) {
      console.log(gl.info.render);
      state.logGPUInfo = false;
    }
    gl.info.reset();
    if (state.physicsCollidersShown) state.drawDynamicColliders();
  });

  useEffect(() => {
    state.updateDoorNormals();
    state.updateDecorPoints();
    state.update();
  }, [w.hash, w.gmsData, w.decor?.ready, state.doPointsShown]);

  // "colliders": refetched whenever the worker's bodies change, e.g. a corpse's
  useEffect(() => {
    const worker = w.physics?.worker;
    if (state.physicsCollidersShown === false || !worker) return;
    const onMessage = (e: MessageEvent<WW.MsgFromWorker>) =>
      e.data.type === "bodies-changed" ? refetch() : state.onPhysicsDebugData(e);
    const refetch = debounce(
      () => worker.postMessage({ type: "get-physics-debug-data" } satisfies WW.MsgToWorker),
      100,
    );
    worker.addEventListener("message", onMessage);
    refetch();
    return () => {
      worker.removeEventListener("message", onMessage);
      refetch.clear();
    };
  }, [state.physicsCollidersShown, w.physics?.worker]);

  useEffect(() => {
    const navMeshHelper = createNavMeshHelper(w.nav?.navMesh);

    // hide during object-picking
    const meshOrLines = [] as (THREE.Mesh | THREE.Line)[];
    // biome-ignore format: succint
    navMeshHelper.object.traverse((object) => (object instanceof THREE.Mesh || object instanceof THREE.Line) && meshOrLines.push(object));
    // biome-ignore format: succint
    meshOrLines.forEach(child => {
      const material = child.material as THREE.MeshBasicMaterial | THREE.LineBasicMaterial;
      material.transparent = true;
      material.opacityNode = select(w.view.objectPick.greaterThan(0), 0, 0.1)
    });

    state.set({ navMeshHelper });
    return navMeshHelper.dispose();
  }, [w.nav?.navMesh]);

  const floorGrid = useMemo(() => createFloorGrid(), []);

  const materials = useMemo(() => {
    // none of these are pickable, so they all vanish during object-picking. `alphaTest` discards
    // the fragment outright, rather than trusting a zero alpha to blend away
    const hideWhenPicking = (opacity: THREE.Node<"float">) =>
      selectAs<"float">(w.view.objectPick.notEqual(0), float(0), opacity);
    const create = (color: THREE.ColorRepresentation, opacity: THREE.Node<"float">, depthTest = true) => {
      // biome-ignore format: succint
      const mat = new THREE.MeshBasicNodeMaterial({ name: "debug", color, side: THREE.DoubleSide, forceSinglePass: true, transparent: true, depthTest, alphaTest: 0.01 });
      mat.opacityNode = hideWhenPicking(opacity);
      return mat;
    };
    // a disc is cut out of the quad, rather than given a geometry of its own
    const disc = smoothstep(0.45, 0.5, uv().sub(0.5).length()).oneMinus();
    const ring = disc.mul(smoothstep(0.36, 0.4, uv().sub(0.5).length()));
    /** How far inside a triangle cut out of the quad, its tip at the far end: `0` on its two sides */
    const inside = uv().x.oneMinus().sub(uv().y.sub(0.5).abs().mul(2));
    /** An open arrowhead: a band along the triangle's two sides */
    const arrowhead = selectAs<"float">(
      inside.greaterThanEqual(0).and(inside.lessThan(arrowStroke)),
      float(1),
      float(0),
    );
    const shape = attribute<"float">("shape", "float");
    const lineColor = attribute<"vec4">("lineColor", "vec4"); // each polyline its own
    // a dashed segment's gaps are the second half of each repeat along it. A solid one's 0 has none
    const line = selectAs<"float">(uv().x.mul(shape).fract().greaterThan(0.5), float(0), float(1));
    const polylineAlpha = selectAs<"float">(
      shape.lessThan(-2.5),
      ring,
      selectAs<"float">(shape.lessThan(-1.5), arrowhead, selectAs<"float">(shape.lessThan(0), disc, line)),
    );
    const polylines = create("white", polylineAlpha.mul(lineColor.w), false);
    polylines.colorNode = lineColor.xyz;
    return {
      navPath: create("rgb(255, 50, 0)", float(1)),
      origin: create("red", float(0.1)),
      boundary: create(boundaryColor, float(1), false),
      polylines,
      doorNormals: create("green", float(1)),
      grid: Object.assign(create("white", floorGrid.opacityNode), { colorNode: floorGrid.colorNode }),
    };
  }, []);

  /** The grid's quad: the map's bounds, and a cell beyond for the far edges' coordinates */
  const gridRect = useMemo(() => floorGrid.setBounds(Rect.fromRects(...w.gms.map((gm) => gm.gridRect))), [w.gmsHash]);

  const decorPointsMaterial = useMemo(() => {
    // const mat = new THREE.MeshBasicNodeMaterial({ color: "red", side: THREE.DoubleSide });
    const uvDims = attribute<"vec2">("uvDimensions", "vec2");
    const uvOffs = attribute<"vec2">("uvOffsets", "vec2");
    const uvTexIds = attribute<"uint">("uvTextureIds", "uint");
    const transformedUv = vec2(uv().x, uv().y.oneMinus()).mul(uvDims).add(uvOffs);
    const texNode = texture(w.texDecor.tex, transformedUv);
    texNode.depthNode = uvTexIds;
    const mat = new THREE.MeshBasicNodeMaterial({
      name: "debug-decor",
      side: THREE.DoubleSide,
      forceSinglePass: true,
      transparent: true,
      alphaTest: 0.5,
    });
    mat.colorNode = texNode;
    mat.outputNode = w.view.withPickOutput(OBJECT_PICK_KEY_TO_RED.debugPoint);
    return { material: mat, uid: crypto.randomUUID() };
  }, [state.doPointsShown]);

  return (
    <>
      <mesh name="origin" position={[0, 5, 0]} visible={state.originShown} material={materials.origin}>
        <boxGeometry args={[0.05, 10, 0.05]} />
      </mesh>

      <mesh
        name="floor-grid"
        geometry={quad}
        material={materials.grid}
        position={[gridRect.x, gridLift, gridRect.y]}
        scale={[gridRect.width, 1, gridRect.height]}
        visible={state.gridShown}
        renderOrder={-2}
      />

      {/* an npc's local navmesh boundary, as `park` sees it — see `drawBoundary` */}
      <instancedMesh
        ref={state.ref("boundaryInst")}
        args={[quad, materials.boundary, maxBoundarySegs]}
        count={0}
        visible={false}
        frustumCulled={false}
        renderOrder={-6}
      />

      {/* polylines e.g. an npc's corners: a disc per point joined by lines — see `drawPolylines` */}
      <instancedMesh
        ref={state.ref("polylinesInst")}
        args={[polylinesGeo, materials.polylines, maxPolylineInstances]}
        count={0}
        visible={false}
        frustumCulled={false}
        renderOrder={-5}
      />

      <instancedMesh
        ref={state.ref("doorNormalsInst")}
        args={[state.arrowGeo, materials.doorNormals, maxDoorNormals]}
        frustumCulled={false}
        visible={state.doorNormalsShown}
        renderOrder={-4}
      />

      {state.physicsColliders.length > 0 && (
        <group name="static-colliders" visible={state.physicsColliders.length > 0}>
          {/* <lineSegments geometry={state.physicsLines}>
            <lineBasicMaterial name="debug-lines" color="green" />
          </lineSegments> */}
          <MemoizedDebugPhysicsColliders staticColliders={state.physicsColliders} w={w} />
        </group>
      )}

      <instancedMesh
        key={decorPointsMaterial.uid}
        ref={state.ref("debugPointsInst")}
        args={[decorPointsGeo, decorPointsMaterial.material, maxDecorPoints]}
        frustumCulled={false}
        visible={state.doPointsShown}
        renderOrder={-5}
      />

      <SpotOverlay />

      <Navpaths />

      <Falls />

      <DoablePolys />

      <SolidGridDebug />

      {state.navMeshShown && state.navMeshHelper && <primitive object={state.navMeshHelper.object} />}

      {state.decorShown && <DecorInspector />}
    </>
  );
}

const pathWidth = 0.02;
const maxBoundarySegs = 64;
/** How "colliders" draws what moves: an npc's body, a box in front of them, and one the worker sees someone in */
const dynamicLooks = { npc: "#4cf", upright: "white", passer: "yellow", heed: "lime", hit: "red" };
const dynamicHeight = 0.04;
/** Across every polyline: a disc per point, plus the lines joining them */
const maxPolylineInstances = 1024;
const maxDecorPoints = 1024;
const maxDoorNormals = 512;
const polylineDiscRadius = 0.04;
/** An arrowhead's width, as a share of its length */
const arrowAspect = 0.7;
/** An arrowhead's stroke, as a share of its length */
const arrowStroke = 0.22;
const debugSegHeight = 0.02;
const onPointHeight = 0.005;
const arrowLen = 0.5;
const arrowWidth = 0.25;
const doorNormalHeight = 0.05;
/** How far the grid lies off the floor, clear of its z-fighting */
const gridLift = 0.003;
const boundaryColor = new THREE.Color("red");
const tmpMat4 = new THREE.Matrix4();
const tmpColor = new THREE.Color();

/** A ground segment `[x1, z1, x2, z2]` */
type XZSeg = [number, number, number, number];
/** A ground point `[x, z]` */
export type XZPoint = [number, number];
/** A polyline's point `[x, z]`, else `[x, z, height]` off the floor */
export type PolylinePoint = XZPoint | [number, number, number];

export type Polyline = {
  points: PolylinePoint[];
  color: THREE.ColorRepresentation;
  /** Each defaults to the usual: opaque, `pathWidth` wide, discs `polylineDiscRadius`. No discs nor arrow: lines alone */
  opacity?: number;
  width?: number;
  discRadius?: number;
  /** Metres of each dash, and of each gap between: solid without */
  dash?: number;
  /** Metres long, an open arrowhead at the last point in place of its disc */
  arrow?: number;
  /** The first point's disc radius, else `discRadius` */
  startDisc?: number;
  /** Its discs are unfilled rings */
  ring?: boolean;
};

/** A disc of radius `r` centred on `(x, z)` — the quad's disc is cut out by its material */
function writeDiscInstance(inst: THREE.InstancedMesh, i: number, x: number, z: number, r: number, y = debugSegHeight) {
  embedXZMat4({ a: r * 2, b: 0, c: 0, d: r * 2, e: x - r, f: z - r }, { yHeight: y, mat4: tmpMat4 });
  inst.setMatrixAt(i, tmpMat4);
}

/** A quad for an arrowhead `length` long, its tip at `q`, pointing away from `p`, level at `q`'s height */
function writeArrowInstance(inst: THREE.InstancedMesh, i: number, p: PolylinePoint, q: PolylinePoint, length: number) {
  const [[x1, z1], [x2, z2, y = debugSegHeight]] = [p, q];
  const d = Math.hypot(x2 - x1, z2 - z1) || 1;
  const [nx, nz] = [(x2 - x1) / d, (z2 - z1) / d];
  writeSegmentInstance(inst, i, [x2 - nx * length, z2 - nz * length, y], [x2, z2, y], length * arrowAspect);
}

/** `1` if any point of `polyline` has a height, else `0`: those on the floor are drawn first, raised ones over them */
function raisedOf(polyline: Polyline) {
  return polyline.points.some((p) => p.length === 3) ? 1 : 0;
}

/** A thin quad from `p` to `q`, `width` across and centred on it, level with the floor: sloped when their heights differ */
function writeSegmentInstance(inst: THREE.InstancedMesh, i: number, p: PolylinePoint, q: PolylinePoint, width: number) {
  const [[x1, z1, y1 = debugSegHeight], [x2, z2, y2 = debugSegHeight]] = [p, q];
  const [dx, dz] = [x2 - x1, z2 - z1];
  const len = Math.hypot(dx, dz);
  const [nx, nz] = len > 0 ? [dx / len, dz / len] : [1, 0];
  // the unit quad's x along the segment, its z across it, from half a width to one side
  const [ox, oz] = [(width * nz) / 2, (-width * nx) / 2];
  tmpMat4.set(dx, 0, -width * nz, x1 + ox, y2 - y1, 1, 0, y1, dz, 0, width * nx, z1 + oz, 0, 0, 0, 1);
  inst.setMatrixAt(i, tmpMat4);
}

/** One thin quad per segment, `yHeight` off the floor, written from instance `offset` on */
function writeSegmentInstances(inst: THREE.InstancedMesh | null, segs: XZSeg[], yHeight: number, offset = 0) {
  if (inst === null) return;
  inst.count = offset + segs.length;
  for (const [i, [x1, z1, x2, z2]] of segs.entries()) {
    const dx = x2 - x1;
    const dz = z2 - z1;
    const len = Math.hypot(dx, dz);
    const nx = len > 0 ? dx / len : 1;
    const nz = len > 0 ? dz / len : 0;
    // centred on the segment, from half a width to one side
    const [e, f] = [x1 + (pathWidth * nz) / 2, z1 - (pathWidth * nx) / 2];
    embedXZMat4({ a: dx, b: dz, c: -pathWidth * nz, d: pathWidth * nx, e, f }, { yHeight, mat4: tmpMat4 });
    inst.setMatrixAt(offset + i, tmpMat4);
  }
  inst.instanceMatrix.needsUpdate = true;
}

export type State = {
  arrowGeo: THREE.BufferGeometry;
  /** The instanced meshes: each is `null` until mounted, despite the type */
  boundaryInst: THREE.InstancedMesh;
  polylinesInst: THREE.InstancedMesh;
  debugPointsInst: THREE.InstancedMesh;
  doorNormalsInst: THREE.InstancedMesh;
  navPathInst: THREE.InstancedMesh;
  debugPointInstanceIdToDecorId: { gmId: number; decorId: number }[];
  /** An npc's local navmesh boundary, drawn whilst non-empty — see `debug_boundary` */
  localBoundary: XZSeg[];
  /** By key, drawn as a disc per point joined by lines — see `debug_corners` */
  polylines: Map<string, Polyline>;
  /** Decorating: every runtime decor is drawn, labelled and opens its card — see `DecorInspector` */
  decorShown: boolean;
  /** The navpaths overlay, once mounted — see `Navpaths` */
  navpaths: null | import("./Navpaths").State;
  /** The falls overlay, once mounted — see `Falls` */
  falls: null | import("./Falls").State;
  /** The "doable polys" overlay, once mounted */
  doablePolys: null | import("./DoablePolys").State;
  /** The "solid grid" overlay, once mounted */
  solidGrid: null | import("./SolidGridDebug").State;
  /** The rays overlay: each raycast drawn a moment — see `w.e.showRays` */
  raysShown: boolean;
  doorNormalsShown: boolean;
  gridShown: boolean;
  logGPUInfo: boolean;
  navMeshHelper: null | NavMeshHelperObject;
  navMeshShown: boolean;
  doPointsShown: boolean;
  originShown: boolean;
  /** Whether a press on a door, its switch or its spot toggles it — see `w.e.onPickDoor` */
  pickGdkeyOpensDoors: boolean;
  /** Whether the doors are drawn during object-picking, and so can be picked — see `pickObject` */
  pickDoors: boolean;
  /** Whether a right click or long press on an npc, decor or door opens its menu — see `PickMenu` */
  contextMenu: boolean;
  /** Whether the debug gun toast shows over the player's bar: how shots end, and infinite ammo — see `WorldHud` */
  gunToastShown: boolean;
  /** Whether firing spends nothing, for every npc */
  infiniteAmmo: boolean;
  /** The player's bar along the bottom, or a column on either side: the "hud layout" select — see `WorldHud` */
  hudLayout: import("../service/storage").HudLayout;
  /** How every phaser shot at someone ends: set by the hud's debug badge */
  forceShot: JshCli.ShotOutcome;
  /** Whether `w.guns.decide`, e.g. jsh `trauma`, decides shots whilst the badge is shown: its **auto** button */
  shotAuto: boolean;
  physicsLines: THREE.BufferGeometry<THREE.NormalBufferAttributes, THREE.BufferGeometryEventMap>;
  physicsColliders: (WW.PhysicDebugItem & {
    parsedKey: WW.PhysicsParsedBodyKey;
  })[];
  physicsCollidersShown: boolean;
  /** The polylines `drawDynamicColliders` drew last */
  dynamicKeys: Set<string>;
  /** Draws npc bodies and the boxes before them whilst "colliders" shows, else removes them */
  drawDynamicColliders(): void;
  decodeDebugPointInstanceId(instanceId: number): Meta<Geomorph.GmRoomId> | null;
  updateDoorNormals(): void;
  updateDecorPoints(): void;
  /** Takes the worker's colliders, ignoring its other messages */
  onPhysicsDebugData(e: MessageEvent<WW.MsgFromWorker>): void;
  showPhysicsColliders(shouldShow?: boolean): void;
  setLocalBoundary(segs: XZSeg[]): void;
  setPolyline(key: string, polyline: Polyline): void;
  /** Sets each, or with `null` removes it, then redraws once: for many at a time */
  setPolylines(entries: Iterable<readonly [string, null | Polyline]>): void;
  removePolyline(key: string): void;
  /** Writes `localBoundary` into its mesh */
  drawBoundary(): void;
  /** Writes every shown polyline's discs and joining lines into the one mesh */
  drawPolylines(): void;
  /** Sets whether firing spends nothing, saved per World */
  setInfiniteAmmo(on: boolean): void;
  /** Sets the shot debug badge's choice, saved */
  setShot(shot: Partial<Pick<State, "forceShot" | "shotAuto">>): void;
  /** Starts or stops decorating, saved */
  toggleDecor(): void;
  /** Shows or hides the floor's grid, saved */
  toggleGrid(): void;
  /** Shows or hides the gun toast, saved. Hiding it resets shots to `hit`, and leaves infinite ammo */
  toggleGunToast(shown?: boolean): void;
};
