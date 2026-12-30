import {
  attribute,
  cameraProjectionMatrix,
  cameraViewMatrix,
  cross,
  Discard,
  Fn,
  float,
  fwidth,
  If,
  int,
  mix,
  normalize,
  normalLocal,
  output,
  positionLocal,
  smoothstep,
  uniform,
  uniformArray,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { keepInDarkOf } from "../components/fade-rooms";
import { type GunUniforms, type GunView, seenBy } from "./gun.shader";
import { type GunPart, gunBoxes, gunColors, gunKinds, gunParts, maxGunBoxes } from "./gun-model";
import { OBJECT_PICK_KEY_TO_RED } from "./pick";
import { bayer4, selectAs, varyingAs } from "./tsl";

export const MAX_GUNS = 256;

export type GunResources = ReturnType<typeof createGunResources>;

/** One instance per gun shown: `maxGunBoxes` unit cubes, each shaped by its kind's box in that slot */
export function createGunResources() {
  /** Where it is, and its scale by its eased presence: negative if deactivated. Then its quaternion, `w > 0` if armed */
  const gunData = new Float32Array(MAX_GUNS * 4);
  const quatData = new Float32Array(MAX_GUNS * 4);
  /** Its room slot, whether lit, its kind's index in `gunKinds`, and `1` if scoped */
  const roomData = new Float32Array(MAX_GUNS * 4);
  /** Its beam's colour. Then, lying about, its decor's instance id plus one, by which it is picked */
  const tintData = new Float32Array(MAX_GUNS * 4);
  const attrs = [gunData, quatData, roomData, tintData].map((data) =>
    new THREE.InstancedBufferAttribute(data, 4).setUsage(THREE.DynamicDrawUsage),
  );

  const geo = new THREE.InstancedBufferGeometry();
  const { position, normal, slot, index } = slotCubes();
  geo.setAttribute("position", new THREE.BufferAttribute(position, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  geo.setAttribute("gunSlot", new THREE.BufferAttribute(slot, 1));
  geo.setIndex(index);
  ["gunPose", "gunQuat", "gunRooms", "gunTint"].forEach((key, i) => geo.setAttribute(key, attrs[i]));
  geo.instanceCount = 0;

  // opaque, else drawn after the walls and over them
  const mat = new THREE.MeshBasicNodeMaterial({ name: "gun-model" });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = +5;

  return { mesh, mat, attrs, gunData, quatData, roomData, tintData, paleLift: uniform(1) };
}

/** `maxGunBoxes` unit cubes, corners `0` to `1`, each face its own four corners so its normal is flat */
function slotCubes() {
  const position: number[] = [];
  const normal: number[] = [];
  const slot: number[] = [];
  const index: number[] = [];
  /** Each face's axis across it, then the two along it */
  const axes = [
    [0, 1, 2],
    [1, 2, 0],
    [2, 0, 1],
  ] as const;
  for (let s = 0; s < maxGunBoxes; s++)
    for (const [a, b, c] of axes)
      for (const side of [0, 1]) {
        const at = position.length / 3;
        for (const [u, v] of [
          [0, 0],
          [1, 0],
          [1, 1],
          [0, 1],
        ]) {
          const p = [0, 0, 0];
          [p[a], p[b], p[c]] = [side, u, v];
          const n = [0, 0, 0];
          n[a] = side === 1 ? 1 : -1;
          position.push(...p);
          normal.push(...n);
          slot.push(s);
        }
        // `b` then `c` turns anticlockwise about `+a`, so the far side is wound as is, the near one reversed
        index.push(
          ...(side === 1 ? [at, at + 1, at + 2, at, at + 2, at + 3] : [at, at + 2, at + 1, at, at + 3, at + 2]),
        );
      }
  return {
    position: new Float32Array(position),
    normal: new Float32Array(normal),
    slot: new Float32Array(slot),
    index,
  };
}

/** Per kind and slot, two `vec4`s: its box's `min` and tone, then its `max` and part's index, `-1` for none */
function boxTable() {
  const out: THREE.Vector4[] = [];
  for (const kind of gunKinds)
    for (let s = 0; s < maxGunBoxes; s++) {
      const box = gunBoxes[kind][s];
      if (box === undefined) out.push(new THREE.Vector4(0, 0, 0, 0), new THREE.Vector4(0, 0, 0, -1));
      else out.push(new THREE.Vector4(...box.min, box.tone), new THREE.Vector4(...box.max, gunParts.indexOf(box.part)));
    }
  return out;
}

const colorOf = (hex: string) => {
  const c = new THREE.Color(hex);
  return vec3(c.r, c.g, c.b);
};

/** The guns, each held along its forearm */
export function gunNodes({ paleLift }: GunResources, { gain }: GunUniforms, view: GunView) {
  const { edgePx, edgeDarken, accentArmed } = gunShaderConfig;
  const table = uniformArray(boxTable(), "vec4");
  const kindColors = uniformArray(
    gunKinds.map((kind) => {
      const c = new THREE.Color(gunColors.kinds[kind]);
      return new THREE.Vector4(c.r, c.g, c.b, 1);
    }),
    "vec4",
  );
  const gun = attribute<"vec4">("gunPose", "vec4");
  const quat = attribute<"vec4">("gunQuat", "vec4");
  const rooms = attribute<"vec4">("gunRooms", "vec4");
  const tint = attribute<"vec4">("gunTint", "vec4");
  const slot = attribute<"float">("gunSlot", "float");
  /** `v` turned by the forearm's quaternion */
  const turned = (v: THREE.Node<"vec3">) => {
    const inner = cross(quat.xyz, v).add(v.mul(quat.w)) as THREE.Node<"vec3">;
    return v.add(cross(quat.xyz, inner).mul(2)) as THREE.Node<"vec3">;
  };

  const at = int(rooms.z.mul(maxGunBoxes).add(slot).mul(2));
  const lo = table.element(at) as unknown as THREE.Node<"vec4">;
  const hi = table.element(at.add(1)) as unknown as THREE.Node<"vec4">;
  const part = hi.w;
  const is = (key: GunPart) => part.equal(gunParts.indexOf(key)).select(1, 0) as THREE.Node<"float">;
  /** `0` for a slot its kind leaves empty, or a scope unfitted, collapsed to nothing */
  const shown = part
    .greaterThanEqual(0)
    .and(is("scope").equal(0).or(rooms.w.greaterThan(0.5)))
    .select(1, 0);
  const local = lo.xyz.add(hi.xyz.sub(lo.xyz).mul(positionLocal)) as THREE.Node<"vec3">;
  const p = gun.xyz.add(turned(local.mul(gun.w.abs()).mul(shown) as THREE.Node<"vec3">));
  const vertexNode = cameraProjectionMatrix.mul(cameraViewMatrix.mul(vec4(p, 1)));

  // a box's colour is the same all over it, so worked out per vertex
  const armed = quat.w.greaterThan(0).select(1, 0) as THREE.Node<"float">;
  const dead = gun.w.lessThan(0).select(1, 0) as THREE.Node<"float">;
  const beam = tint.xyz.mul(gain.min(1));
  const tone = lo.w;
  const body = (kindColors.element(int(rooms.z)) as unknown as THREE.Node<"vec4">).xyz.mul(paleLift);
  const base = body
    .mul(is("body"))
    .add(colorOf(gunColors.dark).mul(is("dark").add(is("scope"))))
    .add(colorOf(gunColors.metal).mul(is("metal")))
    .add(colorOf(gunColors.wood).mul(is("wood")))
    .add(colorOf(gunColors.accent).mul(is("accent")))
    .mul(tone);
  const emitter = mix(mix(colorOf(gunColors.emitter), colorOf(gunColors.dead), dead).mul(tone), beam, armed);
  const accent = mix(base, beam, armed.mul(dead.oneMinus()).mul(accentArmed));
  const color = mix(mix(base, accent, is("accent")), emitter, is("emitter"));
  const vColor = varyingAs<"vec3">(color as THREE.Node<"vec3">, "vGunColor");

  /** Lit from above, so its faces tell apart */
  const lit = turned(normalLocal as THREE.Node<"vec3">).dot(normalize(vec3(0.3, 1, 0.2)));
  const vMisc = varyingAs<"vec4">(vec4(seenBy(view)(rooms.x, rooms.y), lit.mul(0.3).add(0.7), tint.w, 0), "vGunMisc");
  const [vSeen, vShade] = [vMisc.x, vMisc.y];
  const pickId = vMisc.z.round();
  /** Where on its cube, and the axis its face is across: its edges are where either other one reaches `0` or `1` */
  const vUnit = varyingAs<"vec3">(positionLocal as THREE.Node<"vec3">, "vGunUnit");
  const vAcross = varyingAs<"vec3">(normalLocal.abs() as THREE.Node<"vec3">, "vGunAcross");

  const colorNode = Fn(() => {
    const isPick = view.objectPick.notEqual(0);
    const a = isPick.select(0, vSeen.mul(view.foldNode));
    /** Kept as its room fades in `sense`, as their body is, though darkened by `a` */
    const drawn = vSeen.max(keepInDarkOf(view.fadeRoomsFx)).mul(view.foldNode);
    /** Only one lying about is picked, and not whilst its room is hidden */
    const kept = isPick.select(pickId.greaterThan(0).and(drawn.greaterThan(0.5)).select(1, 0), drawn);
    // dithered away as its room fades, as their body is: a whole gun's branch, so shown it costs nothing
    If(kept.lessThan(1), () => {
      Discard(kept.oneMinus().greaterThan(bayer4()));
    });
    /** Pixels to the face's nearest edge along one axis: none along the axis it is across */
    const toEdge = (u: THREE.Node<"float">, across: THREE.Node<"float">) =>
      u.min(u.oneMinus()).div(fwidth(u).max(1e-6)).add(across.mul(1e6)) as THREE.Node<"float">;
    const fromEdge = toEdge(vUnit.x, vAcross.x).min(toEdge(vUnit.y, vAcross.y)).min(toEdge(vUnit.z, vAcross.z));
    const edge = smoothstep(float(edgePx).sub(0.5), float(edgePx).add(0.5), fromEdge).oneMinus();
    // opaque, so it fades to black as the body does
    const shaded = vColor.mul(vShade).mul(edge.mul(edgeDarken).oneMinus());
    return vec4(shaded.mul(a), 1);
  })();

  const id = pickId.sub(1);
  const outputNode = selectAs<"vec4">(
    view.objectPick.notEqual(0),
    vec4(OBJECT_PICK_KEY_TO_RED.runtimeDecor / 255, id.div(256).floor().div(255), id.mod(256).div(255), 1),
    output,
  );

  return { vertexNode, colorNode, outputNode };
}

export const gunShaderConfig = {
  /** Pixels of darker line along each box's edges, and how far it darkens */
  edgePx: 1,
  edgeDarken: 0.6,
  /** How much of the beam's colour an accent takes whilst armed */
  accentArmed: 0.45,
} as const;
