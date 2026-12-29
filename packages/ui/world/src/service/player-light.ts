import { Mat, Vect } from "@npc-cli/util/geom";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import {
  abs,
  atan,
  attributeArray,
  Break,
  Continue,
  cos,
  Fn,
  float,
  If,
  instanceIndex,
  int,
  Loop,
  mix,
  positionWorld,
  sin,
  smoothstep,
  uniform,
  vec2,
  vec3,
  vec4,
} from "three/tsl";
import * as THREE from "three/webgpu";
import { MODE_FADE_SECS } from "../components/fade-rooms";
import { npcDims } from "../const.both";
import { MAX_DOORS } from "../const.env";
import type DerivedGmsData from "./DerivedGmsData";
import { arrivedAt, morphAt, retarget } from "./morph";
import { blocksStood } from "./spot-sight";

/**
 * The player's light polygon: what can be seen from where they stand, bounded by the walls and by
 * the closed part of each possibly-partially open door.
 *
 * Rather than asking that question per fragment, a compute pass answers it once per frame for
 * `lightAngles` directions, writing the distance to the nearest occluder into a polar table.
 * Any material then reads an entry of that table to know whether it is lit.
 *
 * The table is built once and never rebuilt, so the materials reading it survive a map change —
 * only the occluder buffers (which only the sweep looks at) are refilled.
 */
export function createPlayerLight(): PlayerLight {
  /** Where the light stands in world XZ */
  const origin = uniform(new THREE.Vector2());
  /** How high the player is off the floor e.g. on a bunk: their lamp goes up with them */
  const originY = uniform(0);
  /**
   * How black an unseen fragment goes: the mode's tint whilst there is a player, `0` otherwise. The
   * two are folded into one uniform, so every material is exactly identity with the light off and
   * none of them multiplies a constant by a uniform per fragment
   */
  const unlitAmount = uniform(0);
  const shade = uniform(new THREE.Color("#000"));
  const unlitScale = uniform(1);
  const coneAmount = uniform(defaultConeAmount);
  /** Metres the light reaches, at most `lightRadius` — see `setVeil` */
  const reach = uniform(lightRadius);
  /** `1` lights all within reach alike: no occluders, cone or facing — see `setVeil` */
  const plain = uniform(0);
  /** How far the unseen goes towards full black, over the mode's tint — see `setVeil` */
  let veilDark = 0;
  /** Whether the light is on — `unlitAmount` folds it in, a caller taking an AMOUNT cannot */
  const strength = uniform(0);
  /**
   * That tint on its way between modes. On the CPU, since it ends in a uniform either way and
   * `createPlayerLight` runs before there is a `sightNode` to hang it off
   */
  const tintMorph = arrivedAt(unlitTintOther, nowSecs());

  /** Look direction in world XZ — the light falling outside this cone is dimmed a bit */
  const facing = uniform(new THREE.Vector2(1, 0));

  // The occluders. Fixed capacity, so the compute node never has to be rebuilt — the counts say
  // how much of each is real, and the loops stop there.
  // Every wall in the world, kept on the CPU: the sweep only ever sees the ones within reach
  let sourceWalls = new Float32Array(0);
  let sourceCount = 0;
  const wallValues = new Float32Array(maxLightSegs * 4);
  const wallSegs = attributeArray(wallValues, "vec4");
  const wallCount = uniform(0);
  /** Where the light stood when that subset was last chosen, and whether it must be chosen again */
  const culledAt = { x: Number.NaN, z: Number.NaN };
  let cullDirty = true;
  /** How many times the table has been written — `0` until it has, when an unchanged frame still needs one */
  let sweeps = 0;
  /** The renderer `update` last ran with, which `readTable` reads through, or `null` whilst off */
  let sweeper: null | THREE.WebGPURenderer = null;
  /** ONE readback buffer, kept: a fresh one per read was sixty allocations a second whilst walking */
  const readback = new THREE.ReadbackBuffer(lightAngles * 4);
  let reading = false;

  // a door is a fixed line with a moving gap, so only its open ratio changes per frame
  const doorValues = new Float32Array(MAX_DOORS * 4);
  const doorSegs = attributeArray(doorValues, "vec4");
  /** Per door: `1` when its gap opens towards `dst`, else `0` — see `Doors`' `gapAtHighLambda` */
  const doorGapValues = new Float32Array(MAX_DOORS);
  const doorGaps = attributeArray(doorGapValues, "float");
  const doorOpenValues = new Float32Array(MAX_DOORS);
  const doorOpen = attributeArray(doorOpenValues, "float");
  const doorCount = uniform(0);

  /** Distance to the nearest occluder, per angle — what the sweep writes and materials read */
  const table = attributeArray(new Float32Array(lightAngles), "float");

  /**
   * Nearest hit along `dir` from the light, over one segment `(a, b)`. Standard 2D ray-segment
   * intersection: the ray reaches `t` along itself and `u` along the segment, and the hit counts
   * whilst `u` lies within it. A near-parallel segment divides by nearly nothing, so the guard is
   * on `denom` rather than on the results
   */
  const hitSegment = Fn(
    ([dirX, dirY, ax, ay, bx, by, nearest]: [
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
      THREE.Node<"float">,
    ]) => {
      const ex = bx.sub(ax);
      const ey = by.sub(ay);
      const denom = dirX.mul(ey).sub(dirY.mul(ex));
      const safe = abs(denom).lessThan(parallelUntil).select(float(1), denom);
      const ox = ax.sub(origin.x);
      const oy = ay.sub(origin.y);
      const t = ox.mul(ey).sub(oy.mul(ex)).div(safe);
      const u = ox.mul(dirY).sub(oy.mul(dirX)).div(safe);

      const closer = abs(denom)
        .greaterThanEqual(parallelUntil)
        .and(t.greaterThan(0))
        .and(t.lessThan(nearest))
        .and(u.greaterThanEqual(0))
        .and(u.lessThanEqual(1));
      return closer.select(t, nearest);
    },
  );

  const sweep = Fn(() => {
    const angle = float(instanceIndex).mul((2 * Math.PI) / lightAngles);
    const dirX = cos(angle);
    const dirY = sin(angle);
    const nearest = float(lightRadius).toVar();

    Loop(maxLightSegs, ({ i }: { i: THREE.Node<"int"> }) => {
      If(i.toFloat().greaterThanEqual(wallCount), () => {
        Break();
      });
      const seg = wallSegs.element(i);
      // Cheap reject before the intersection: a segment whose midpoint is further than the light
      // reaches, by more than its own half length, cannot be hit. Six operations against a dozen,
      // and it covers whatever the culling left in that is out of reach from this angle
      const midX = seg.x.add(seg.z).mul(0.5);
      const midY = seg.y.add(seg.w).mul(0.5);
      const halfLen = vec2(seg.z.sub(seg.x), seg.w.sub(seg.y)).length().mul(0.5);
      const toMid = vec2(midX.sub(origin.x), midY.sub(origin.y)).length();
      If(toMid.sub(halfLen).lessThanEqual(lightRadius), () => {
        nearest.assign(hitSegment(dirX, dirY, seg.x, seg.y, seg.z, seg.w, nearest));
      });
    });

    Loop(MAX_DOORS, ({ i }: { i: THREE.Node<"int"> }) => {
      If(i.toFloat().greaterThanEqual(doorCount), () => {
        Break();
      });
      const seg = doorSegs.element(i);
      // the same reject the walls get: a door whose midpoint is out of reach by more than its own
      // half length cannot be hit, and only a handful are ever within reach
      const doorMidX = seg.x.add(seg.z).mul(0.5);
      const doorMidY = seg.y.add(seg.w).mul(0.5);
      const doorHalfLen = vec2(seg.z.sub(seg.x), seg.w.sub(seg.y)).length().mul(0.5);
      const toDoorMid = vec2(doorMidX.sub(origin.x), doorMidY.sub(origin.y)).length();
      If(toDoorMid.sub(doorHalfLen).greaterThan(lightRadius), () => {
        Continue();
      });

      const ratio = doorOpen.element(i);
      // the CLOSED part of the door is what casts a shadow, and it shrinks from whichever end the
      // gap opens at — mirroring the `inGap` test in `Doors`. A fully open door collapses to a
      // point, whose zero-length edge the parallel guard above throws away
      const gapAtHigh = doorGaps.element(i).greaterThan(0.5);
      const lowX = mix(seg.x, seg.z, ratio);
      const lowY = mix(seg.y, seg.w, ratio);
      const highX = mix(seg.x, seg.z, ratio.oneMinus());
      const highY = mix(seg.y, seg.w, ratio.oneMinus());
      const ax = gapAtHigh.select(seg.x, lowX);
      const ay = gapAtHigh.select(seg.y, lowY);
      const bx = gapAtHigh.select(highX, seg.z);
      const by = gapAtHigh.select(highY, seg.w);
      nearest.assign(hitSegment(dirX, dirY, ax, ay, bx, by, nearest));
    });

    table.element(instanceIndex).assign(nearest);
  })().compute(lightAngles);

  /**
   * How lit a world XZ is: `1` where the light reaches it, `0` where it does not, with the penumbra
   * in between. Full strength until `edgeFalloffShare` of `reach` short of it, then dying away to
   * nothing there — where the sweep's own cap ends the polygon, which would otherwise be a hard
   * circle. Taken as an argument rather than read off `positionWorld`, so that anything holding a
   * world position can ask
   */
  function litAt(worldXZ: THREE.Node<"vec2">, outset = 0) {
    const away = worldXZ.sub(origin);
    // asked about a point pulled `outset` nearer, which grows the polygon outwards. Branched in js
    // rather than in the shader, so the usual case emits no subtract at all
    return litFrom(away, outset === 0 ? away.length() : away.length().sub(outset));
  }

  /**
   * The same, for a caller that has already worked out where it stands relative to the light —
   * `applyLight` has, for the cone, and recomputing the pair here cost it a vec2 subtract and a
   * `length` per fragment in every material that lights anything
   */
  function litFrom(away: THREE.Node<"vec2">, dist: THREE.Node<"float">) {
    // The angle, as a position along the table. The sweep writes index `i` for `2π i / N`, so
    // index 0 is angle 0 — and `atan` gives `[-π, π]`, whose negative half must WRAP to the top of
    // the table rather than being shifted into its bottom, which would turn the polygon 180°
    const at = atan(away.y, away.x)
      .mul(1 / (2 * Math.PI))
      .add(1)
      .fract()
      .mul(lightAngles);
    const lower = at.floor();
    const index = int(lower);
    const along = at.sub(lower);
    const near = table.element(index.mod(int(lightAngles)));
    const far = table.element(index.add(1).mod(int(lightAngles)));

    // How far apart two neighbouring angles are HERE — the error the table can be out by, growing
    // with distance, which is why the far end of a room shimmers whilst the near end does not. The
    // boundary is SOFTENED over it rather than tested against: a hard edge can only land on one of
    // the angles the table holds, so it snaps by an arc as the light moves, and no bias hides that
    const width = dist
      .mul((2 * Math.PI) / lightAngles)
      .mul(penumbraArcs)
      .add(lightBias);

    // The two ANSWERS are blended, never the two distances: where the samples straddle a shadow
    // edge they belong to different surfaces and a distance halfway between lies on neither. A
    // surface the light grazes — a door being walked PAST — is that case along its whole length,
    // which is why choosing between the samples there flickered as the angles slid beneath it
    const shadowed = mix(
      smoothstep(near.sub(width), near.add(width), dist).oneMinus(),
      smoothstep(far.sub(width), far.add(width), dist).oneMinus(),
      along,
    );
    // and the falloff at the edge — see above
    const edge = reach.max(minReach);
    return mix(shadowed, float(1), plain).mul(smoothstep(edge.mul(1 - edgeFalloffShare), edge, dist).oneMinus());
  }

  /**
   * How much of the cone they are looking down lights this fragment: `1` on the line they look along, falling off to
   * `0` at `beamHalfWidth` either side of it, and `0` beyond the cone. So the way they face shows.
   *
   * The cone's edge is softened over `coneSoftDeg` either side rather than cut: a hard one is a
   * straight line drawn across the floor, and it crawls as they turn
   */
  function coneAt(away: THREE.Node<"vec2">, fromPlayer: THREE.Node<"float">) {
    // The dot BEFORE the divide: `dot(v / d, f)` is `dot(v, f) / d`, and one scalar divide is
    // cheaper than a vec2 one. `max` guards it — at their very feet `d` is nought, and what comes
    // out is a NaN that nothing downstream swallows
    const ahead = away.dot(facing).div(fromPlayer.max(parallelUntil));
    /** Metres off the line they look along: `facing` is a unit vector */
    const off = away.x.mul(facing.y).sub(away.y.mul(facing.x)).abs();
    return smoothstep(float(coneOuterCos), float(coneInnerCos), ahead).mul(
      smoothstep(float(0), float(beamHalfWidth), off).oneMinus(),
    );
  }

  /**
   * How much of the light a surface with unit outward normal `outwardXZ` takes: `1` facing it, `0`
   * facing away, softened so a face seen edge-on does not flicker as the light slides past
   */
  function facingAt(outwardXZ: THREE.Node<"vec2">, away: THREE.Node<"vec2">, fromPlayer: THREE.Node<"float">) {
    // the dot before the divide, as `coneAt` does, and guarded the same way
    const towards = outwardXZ.dot(away).div(fromPlayer.max(parallelUntil)).negate();
    return smoothstep(float(-backSoft), float(backSoft), towards);
  }

  /**
   * A FIGURE's share, by a real N·L off a lamp hung ahead of the player along `facing`: whoever
   * stands on the light has no bearing from it, and the player always does
   */
  function facingBody(normalWorld: THREE.Node<"vec3">) {
    const lampXZ = origin.add(facing.mul(bodyLightAhead));
    const toLight = vec3(lampXZ.x, originY.add(bodyLightY), lampXZ.y).sub(positionWorld);
    // half Lambert: a figure is curved, and `backSoft`'s terminator seams down their flank
    const towards = normalWorld.normalize().dot(toLight.normalize());
    return mix(towards.mul(0.5).add(0.5), float(1), plain);
  }

  /** How much of the light reaches a fragment `away` from the origin, before any normal */
  function shadeAt(away: THREE.Node<"vec2">, fromPlayer: THREE.Node<"float">) {
    // What is not ahead of them is DIMMED, though not within `coneFrom`: close in a fragment's
    // bearing swings about wildly, and dimming there reads as a shadow they are standing in
    const cone = coneAt(away, fromPlayer);
    const held = smoothstep(float(0), float(coneFrom), fromPlayer);
    return litFrom(away, fromPlayer).mul(float(1).sub(cone.oneMinus().mul(held).mul(coneAmount).mul(plain.oneMinus())));
  }

  function applyLight(color: THREE.Node<"vec3">, outwardXZ: null | THREE.Node<"vec2"> = null, lift = 0) {
    // asked about a point lifted off the face, branched in js so most materials emit nothing of it
    const at = outwardXZ === null || lift === 0 ? positionWorld.xz : positionWorld.xz.add(outwardXZ.mul(lift));
    const away = at.sub(origin);
    const fromPlayer = away.length();
    const lit = shadeAt(away, fromPlayer);
    // and none at all on a face turned away — branched in js, so a caller with no normal to give
    // emits nothing of this
    const shaded = outwardXZ === null ? lit : lit.mul(mix(facingAt(outwardXZ, away, fromPlayer), float(1), plain));
    return mix(color, shade, unlitAmount.mul(unlitScale).min(1).mul(shaded.oneMinus()));
  }

  /**
   * Copies the walls within reach of `(x, z)` into the buffer the sweep reads, by distance from
   * the segment rather than from its ends, so a long wall running past the light is kept. The
   * margin is what lets the light move `cullRebuildDist` before this has to be done again.
   */
  function cullWalls(x: number, z: number) {
    const reach = lightRadius + cullMargin;
    let count = 0;

    for (let i = 0; i < sourceCount && count < maxLightSegs; i++) {
      const ax = sourceWalls[i * 4 + 0];
      const ay = sourceWalls[i * 4 + 1];
      const bx = sourceWalls[i * 4 + 2];
      const by = sourceWalls[i * 4 + 3];
      const ex = bx - ax;
      const ey = by - ay;
      const lengthSq = ex * ex + ey * ey;
      const along = lengthSq === 0 ? 0 : Math.max(0, Math.min(1, ((x - ax) * ex + (z - ay) * ey) / lengthSq));
      if (Math.hypot(x - (ax + along * ex), z - (ay + along * ey)) > reach) continue;

      wallValues[count * 4 + 0] = ax;
      wallValues[count * 4 + 1] = ay;
      wallValues[count * 4 + 2] = bx;
      wallValues[count * 4 + 3] = by;
      count++;
    }

    wallCount.value = count;
    wallSegs.value.needsUpdate = true;
    culledAt.x = x;
    culledAt.z = z;
    cullDirty = false;
  }

  return {
    uid: crypto.randomUUID(),
    shade,
    unlitScale,
    coneAmount,

    litAt,
    applyLight,

    applyLightRgba(color, outwardXZ, lift) {
      return vec4(applyLight(color.rgb, outwardXZ, lift), color.a);
    },

    litBody(normalWorld) {
      const away = positionWorld.xz.sub(origin);
      // `1` whilst the light is off, so a world with no player is simply lit rather than black
      return mix(float(1), shadeAt(away, away.length()).mul(facingBody(normalWorld)), strength);
    },

    getSweeps() {
      return sweeper === null ? 0 : sweeps;
    },
    readTable(into) {
      if (sweeper === null || sweeps === 0 || reading === true) return null;
      reading = true;
      return sweeper
        .getArrayBufferAsync(table.value, readback)
        .then(() => {
          // copied out whilst mapped: the mapping is only ours until `release`
          into.set(new Float32Array(readback.buffer as ArrayBuffer, 0, lightAngles));
        })
        .finally(() => {
          readback.release();
          reading = false;
        });
    },

    setVeil(reachShare, dark, plainShare = 0) {
      reach.value = lightRadius * reachShare;
      plain.value = plainShare;
      veilDark = dark;
    },

    applyUnlitRgba(color) {
      // the same tint the unseen parts of the world take, so a dark ceiling matches a dark room
      // rather than being its own shade of black — and identity whilst the light is off
      return vec4(mix(color.rgb, shade, unlitAmount.mul(unlitScale).min(1)), color.a);
    },

    syncWalls(gms, gmsData) {
      // light passes through glass — but not out through the hull, where a window looks onto
      // nothing the light has any business reaching
      const hullWindowSegs = gms.map((gm) => gm.windows.filter((x) => x.meta.hull === true).flatMap(toHullWindowSegs));
      // and those obstacles that hide someone stood, e.g. a cargo container, as sight takes them
      const obstacleSegs = gms.map((gm) =>
        gm.obstacles.flatMap(({ origPoly, transform, height, meta }) =>
          blocksStood(height, meta) ? origPoly.clone().applyMatrix(new Mat(transform)).lineSegs : [],
        ),
      );
      const total = gms.reduce(
        (sum, gm, gmId) =>
          sum + gmsData.byKey[gm.key].wallSegs.length + hullWindowSegs[gmId].length + obstacleSegs[gmId].length,
        0,
      );
      if (sourceWalls.length < total * 4) sourceWalls = new Float32Array(total * 4);

      let count = 0;
      const mat = new Mat();
      const u = new Vect();
      const v = new Vect();
      const push = (seg: [Geom.Vect, Geom.Vect]) => {
        // in the layout's own space, and every instance of a layout shares them — so they are
        // copied out before being transformed, never transformed in place
        mat.transformPoint(u.copy(seg[0]));
        mat.transformPoint(v.copy(seg[1]));
        sourceWalls[count * 4 + 0] = u.x;
        sourceWalls[count * 4 + 1] = u.y;
        sourceWalls[count * 4 + 2] = v.x;
        sourceWalls[count * 4 + 3] = v.y;
        count++;
      };

      for (const [gmId, gm] of gms.entries()) {
        mat.setMatrixValue(gm.transform);
        for (const { seg } of gmsData.byKey[gm.key].wallSegs) push(seg);
        for (const seg of hullWindowSegs[gmId]) push(seg);
        for (const seg of obstacleSegs[gmId]) push(seg);
      }

      sourceCount = count;
      cullDirty = true;
    },

    update(renderer, at, rotationY, doors, openRatios, sight) {
      // the WebGL fallback runs "compute" through transform feedback, which this sweep's storage
      // buffers are not going to survive — better an unlit world than a broken one
      if ((renderer.backend as { isWebGPUBackend?: boolean }).isWebGPUBackend !== true) {
        unlitAmount.value = strength.value = 0;
        sweeper = null;
        return;
      }
      if (at === null) {
        unlitAmount.value = strength.value = 0;
        sweeper = null;
        return;
      }
      sweeper = renderer;
      strength.value = 1;
      // eased rather than switched, or the mode change lands as a flash
      const now = nowSecs();
      retarget(tintMorph, sight === true ? unlitTintSight : unlitTintOther, MODE_FADE_SECS, now);
      const scale = Math.max(unlitScale.value, 1e-6);
      const tint = Math.min(morphAt(tintMorph, MODE_FADE_SECS, now), maxUnlit / scale);
      // as far as `min(1)` lets it go, whatever the theme scales it by
      unlitAmount.value = tint + (1 / scale - tint) * veilDark;

      const moved = Math.hypot(at.x - origin.value.x, at.z - origin.value.y);
      origin.value.set(at.x, at.z);
      originY.value = at.y ?? 0;
      // three's rotation-Y back to a direction in world XZ — the inverse of `getThreeRotationY`.
      // A direction rather than an angle, so the test above is a dot rather than another `atan`
      const lookAngle = -rotationY - Math.PI / 2;
      facing.value.set(Math.cos(lookAngle), Math.sin(lookAngle));

      // Only the walls the light could possibly reach are handed to the sweep, which otherwise
      // loops every wall in the world for every angle. Re-chosen when the light has wandered far
      // enough that the margin no longer covers it, rather than every frame
      // Re-chosen too when the walls themselves have changed — a new map — which must reach the
      // table whether or not the light has moved
      const reculled = cullDirty === true || Math.hypot(at.x - culledAt.x, at.z - culledAt.z) > cullRebuildDist;
      if (reculled === true) {
        cullWalls(at.x, at.z);
      }

      let count = 0;
      let doorsMoved = false;
      for (const gdKey in doors) {
        if (count >= MAX_DOORS) break;
        const door = doors[gdKey];
        const ratio = openRatios[door.instanceId] ?? 0;
        doorsMoved ||= doorOpenValues[count] !== ratio || doorValues[count * 4] !== door.src.x;
        doorValues[count * 4 + 0] = door.src.x;
        doorValues[count * 4 + 1] = door.src.y;
        doorValues[count * 4 + 2] = door.dst.x;
        doorValues[count * 4 + 3] = door.dst.y;
        doorGapValues[count] = door.gapAtHighLambda === true ? 1 : 0;
        // by the door's own instance id, which is what `openRatioArray` is indexed by
        doorOpenValues[count] = ratio;
        count++;
      }

      const doorsChanged = doorsMoved === true || doorCount.value !== count;
      doorCount.value = count;
      if (doorsChanged === true) {
        doorSegs.value.needsUpdate = true;
        doorGaps.value.needsUpdate = true;
        doorOpen.value.needsUpdate = true;
      }

      // the table only depends on where the light stands and what the doors are doing, so with
      // both still it already holds the answer — and standing still is the common case
      if (sweeps > 0 && doorsChanged === false && reculled === false && moved < Number.EPSILON) {
        return;
      }
      sweeps++;

      renderer.compute(sweep);
    },
  };
}

export type PlayerLight = {
  /**
   * Changes whenever the light is rebuilt. Materials capture its nodes when they are constructed,
   * so anything holding one must rebuild when this does — put it in the deps that make the
   * material, and an hmr of this file reaches the screen. See `WorldView`'s `reset`
   */
  uid: string;
  /** What the unseen is tinted towards, from `theme.lights.unlitTint` */
  shade: THREE.UniformNode<"color", THREE.Color>;
  /** How much of that tint the theme keeps, from `theme.lights.unlit` */
  unlitScale: THREE.UniformNode<"float", number>;
  /** How much of the light what is not ahead of them loses, from `theme.lights.cone` */
  coneAmount: THREE.UniformNode<"float", number>;
  /**
   * Tints `color` towards `shade` wherever the fragment cannot be seen from the light. Identity
   * whilst the light is off, so a material can wrap its colour unconditionally.
   * @param outwardXZ unit outward normal in world XZ: a face turned away takes none of the light.
   * Omit it for anything horizontal, or whose normal means nothing — a billboard
   * @param lift metres along `outwardXZ` the light is asked about, so a face just proud of its own occluder never shadows itself
   */
  applyLight(color: THREE.Node<"vec3">, outwardXZ?: null | THREE.Node<"vec2">, lift?: number): THREE.Node<"vec3">;
  /**
   * How lit a world XZ is, `0` to `1` — the polygon itself, for anything that has a world position
   * and wants to ask. Ignores whether the light is on, so a caller decides what an unlit light
   * means for itself.
   * @param outset grows the polygon by this many metres. It is star-shaped about the light, so
   * asking about a point pulled that much nearer is exactly a dilation
   */
  litAt(worldXZ: THREE.Node<"vec2">, outset?: number): THREE.Node<"float">;
  /** The same, for a material whose colour carries alpha — which is left alone */
  applyLightRgba(color: THREE.Node<"vec4">, outwardXZ?: null | THREE.Node<"vec2">, lift?: number): THREE.Node<"vec4">;
  /**
   * How much light a FIGURE takes, `0` to `1` — for a material adding up its own exposure rather
   * than taking a tint `unlitTint` caps (see `NPCs`). `1` with the light off
   * @param normalWorld their world normal, which need not be unit
   */
  litBody(normalWorld: THREE.Node<"vec3">): THREE.Node<"float">;
  /**
   * Tints as though nothing were ever lit, for a surface the light has no business reaching — the
   * ceiling, which the sweep would otherwise light through the room below it
   */
  applyUnlitRgba(color: THREE.Node<"vec4">): THREE.Node<"vec4">;
  /**
   * Reads the sweep's table back off the GPU into `into`, of `lightAngles`: the distance to the
   * nearest occluder in each direction, `lightRadius` where there is none. `null` whilst the light
   * is off, has yet to sweep, or a read is already in flight. See `service/player-frontier`
   */
  readTable(into: Float32Array): null | Promise<void>;
  /** How many sweeps the table has had, `0` whilst the light is off — a reader need only read after a new one */
  getSweeps(): number;
  /**
   * Draws the light in to `reachShare` of `lightRadius`, and takes the unseen `dark` of the way to black.
   * `plain` of `1` lights all within reach alike. `(1, 0, 0)` is the usual light. Applied by the next `update`
   */
  setVeil(reachShare: number, dark: number, plain?: number): void;
  /** Re-reads the walls, which never move. Call on map change */
  syncWalls(gms: Geomorph.LayoutInstance[], gmsData: DerivedGmsData): void;
  /**
   * Where the light stands, which way it looks, and how open each door is, then the sweep itself.
   * Call once per rendered frame, before the render. `origin` of `null` turns the light off.
   * @param rotationY three's, as `npc.rotation.y` gives it — what is not ahead of it is dimmed
   */
  update(
    renderer: THREE.WebGPURenderer,
    origin: null | { x: number; z: number; y?: number },
    rotationY: number,
    doors: Record<string, Geomorph.DoorState>,
    openRatios: Float32Array,
    /** Whether `fade-rooms` is in `sight`, which goes darker outside the light */
    sight: boolean,
  ): void;
};

/**
 * How many directions the sweep resolves. A shadow edge lands within one of these of the truth.
 * - Still some flicker but 2048 + 1024 would fix it
 */
// const lightAngles = 1024 + 512;
export const lightAngles = 2048 + 1024;
/** Cap on the walls handed to the sweep at once — the largest geomorph has under 400 */
const maxLightSegs = 4096;

/** A curved window's `seg` is its AABB's midline, which cuts across the bay — follow its centre line instead */
function toHullWindowSegs(window: Geomorph.Connector): [Geom.Vect, Geom.Vect][] {
  if (window.meta.curved !== true) return [window.seg];
  const line = curvedMidline(window.poly.outline);
  return line.slice(1).map((p, i) => [line[i], p]);
}

/** Split at the two furthest-apart vertices, then pair the halves up by arc length */
function curvedMidline(outline: Geom.Vect[]): Vect[] {
  const n = outline.length;
  let [from, to, best] = [0, 0, -1];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const d = outline[i].distanceTo(outline[j]);
      if (d > best) [from, to, best] = [i, j, d];
    }
  }
  const one = outline.slice(from, to + 1);
  const other = outline
    .slice(to)
    .concat(outline.slice(0, from + 1))
    .reverse();
  const count = Math.max(1, Math.ceil(n / 2));
  return Array.from({ length: count + 1 }, (_, k) => {
    const [p, q] = [alongPolyline(one, k / count), alongPolyline(other, k / count)];
    return new Vect((p.x + q.x) / 2, (p.y + q.y) / 2);
  });
}

/** The point a fraction `t` of the way along `line` */
function alongPolyline(line: Geom.Vect[], t: number): Geom.VectJson {
  const lengths = line.slice(1).map((p, i) => p.distanceTo(line[i]));
  let rest = t * lengths.reduce((sum, x) => sum + x, 0);
  for (const [i, length] of lengths.entries()) {
    if (rest <= length && length > 0) {
      const s = rest / length;
      return { x: line[i].x + s * (line[i + 1].x - line[i].x), y: line[i].y + s * (line[i + 1].y - line[i].y) };
    }
    rest -= length;
  }
  return line[line.length - 1];
}
/**
 * How far the light may wander before the walls within reach are chosen again, and the margin the
 * choice is made with — the second must exceed the first, or a wall can come into range unseen
 */
const cullRebuildDist = 2;
const cullMargin = 3;

/** How far the light reaches (metres) — the sweep stops there, and so does the polygon */
export const lightRadius = 8;
/** Over what share of its reach, at the edge, the light dies away to nothing — see `litAt` */
const edgeFalloffShare = 0.35;
/** The least reach the falloff is worked out over, as a `smoothstep` of no width is undefined */
const minReach = 1e-3;

/** How black an unseen fragment goes: `sight` hides it, the other two keep it legible */
const unlitTintSight = isTouchDevice() ? 0.8 : 0.6;
const unlitTintOther = 0.4;
/** The most an unseen fragment is tinted once the theme has scaled it, so its texture still shows */
const maxUnlit = 0.85;

/**
 * The cone they see best down — see `coneAt`. How much of the light is lost outside it, and how far
 * out the dimming takes hold: nearer than that the ground they stand on keeps its light whichever
 * way they turn
 */
const defaultConeAmount = 0.7;
const coneFrom = lightRadius * 0.2;
/** Its half angle, and how many degrees either side that is softened over — enough to antialias */
const coneHalfDeg = 60;
const coneSoftDeg = 3;
const coneInnerCos = Math.cos(((coneHalfDeg - coneSoftDeg) * Math.PI) / 180);
/** Metres either side of the line they look along that the cone's light falls off over */
const beamHalfWidth = 1.5;
const coneOuterCos = Math.cos(((coneHalfDeg + coneSoftDeg) * Math.PI) / 180);
/** The cosine either side of edge-on a face turning away from the light is softened over */
const backSoft = 0.15;
/** Where a figure's lamp hangs on the player — head height, so the FAR side darkens, not the crown */
const bodyLightY = npcDims.height;
const bodyLightAhead = 0.5;
/**
 * Lets a fragment sit exactly on the surface that occludes it without shadowing itself: a fixed
 * part, and a part that grows with the arc between two angles, which is where the error lives
 */
const lightBias = 0.02;
/** How many arcs wide the shadow boundary is softened over — under 1 it starts to snap again */
const penumbraArcs = 1.5;
/** Below this the ray and the segment are parallel, and the intersection means nothing */
const parallelUntil = 1e-6;

/** The tint morph's own clock, only ever compared with itself */
function nowSecs() {
  return performance.now() / 1000;
}
