import * as THREE from "three/webgpu";
import { gunLook } from "./gun.shader";
import { type GunKind, gunKinds } from "./gun-model";

/** The beam's styles, in the shader's order (`beamLook.x`) */
export const beamStyles = ["plain", "lightning", "tesla", "static", "bolts"] as const;
type BeamStyle = (typeof beamStyles)[number];

/** Which gun, and how its beam looks: its item's meta, overridden by jsh `give` */
export type GunLook = {
  kind: GunKind;
  style: BeamStyle;
  /** Any css colour three reads, e.g. `#4cf` or `orange` */
  color: string;
};

export const defaultLook: GunLook = { kind: "phaser", style: "plain", color: gunLook.color };

/** Writes into `out` the look from item meta (`gun`, `beam`, `beam-color`) and an override. A bad meta value is ignored */
export function resolveLook(meta: undefined | Meta, override: undefined | Partial<GunLook>, out: GunLook) {
  out.style = override?.style ?? (beamStyles.includes(meta?.beam) ? meta?.beam : defaultLook.style);
  out.color = override?.color ?? (isColor(meta?.["beam-color"]) ? meta?.["beam-color"] : defaultLook.color);
  out.kind = override?.kind ?? (gunKinds.includes(meta?.gun) ? meta?.gun : defaultLook.kind);
  return out;
}

/** Throws on any field `look` sets badly, naming it */
export function checkLook(look: Partial<GunLook>) {
  if (look.style !== undefined && !beamStyles.includes(look.style))
    throw Error(`beam: expected one of ${beamStyles.join(", ")}`);
  if (look.color !== undefined && !isColor(look.color)) throw Error("color: expected e.g. #4cf or orange");
  if (look.kind !== undefined && !gunKinds.includes(look.kind))
    throw Error(`gun: expected one of ${gunKinds.join(", ")}`);
}

/** The colour a beam is drawn in: over a pale deck its hue, fully saturated at `paleLightness` */
export function beamRgb(color: string, pale: boolean) {
  let pair = rgbs.get(color);
  if (pair === undefined) {
    const paled = new THREE.Color(color);
    const { h } = paled.getHSL({ h: 0, s: 0, l: 0 }, THREE.SRGBColorSpace);
    paled.setHSL(h, 1, gunLook.paleLightness, THREE.SRGBColorSpace);
    rgbs.set(color, (pair = [new THREE.Color(color), paled]));
  }
  return pair[pale ? 1 : 0];
}

/** By colour: its rgb over a dark deck, then a pale one */
const rgbs = new Map<string, [THREE.Color, THREE.Color]>();

/** One of a shotgun's rays: metres on the ground it goes before it stops, and where its bounce ends, if any */
export type SpreadRay = { dist: number; legEnd: null | THREE.Vector3 };

/** One straight piece of a beam, drawn as an instance. `ball`: its end is lit. `width` scales its width */
export type BeamSegment = { from: THREE.Vector3; to: THREE.Vector3; ball: boolean; width: number };

/**
 * The segments of a beam from `from` to `end` as `look` has it: a shotgun's spread, else tesla's forks, else one.
 * `spread`: per ray of a shotgun, metres on the ground it goes before it stops, and where its bounce ends.
 * `ownLeg`: where the shot's own line bounced on to, for the ray that is it.
 * Reused: read them before the next call
 */
export function beamSegments(
  look: GunLook,
  from: THREE.Vector3,
  end: THREE.Vector3,
  spread: null | readonly SpreadRay[],
  ownLeg?: null | THREE.Vector3,
): readonly BeamSegment[] {
  let k = rays(look, from, end, spread);
  // then each ray's bounce from where it ended: its own, else the shot's own line's
  for (let i = 0; i < rayCount(look.kind) && k < segments.length; i++) {
    const ray = segments[i];
    const own = look.kind === "shotgun" ? shotgunRays.angles[i] === 0 : true;
    const leg = spread?.[i]?.legEnd ?? (own ? ownLeg : null);
    if (leg == null) continue;
    set(segments[k++], ray.to, tmpEnd.set(leg.x, ray.to.y, leg.z), true, ray.width);
  }
  out.length = k;
  for (let i = 0; i < k; i++) out[i] = segments[i];
  return out;
}

/** Writes its rays into `segments`, giving how many */
function rays(look: GunLook, from: THREE.Vector3, end: THREE.Vector3, spread: null | readonly SpreadRay[]) {
  set(segments[0], from, end, true, 1);
  if (look.kind === "shotgun") return shotgun(from, end, spread);
  if (look.style !== "tesla") return 1;
  // forks arc from the muzzle to either side, short of the end
  const { reach, spread: aside, maxSpread, width } = teslaForks;
  const dx = end.x - from.x;
  const dz = end.z - from.z;
  const flat = Math.hypot(dx, dz) || 1;
  const off = Math.min(aside * from.distanceTo(end), maxSpread);
  for (const i of [1, 2]) {
    const side = i === 1 ? off : -off;
    const { to } = set(segments[i], from, tmpEnd.lerpVectors(from, end, reach[i - 1]), false, width);
    to.x += (-dz / flat) * side;
    to.z += (dx / flat) * side;
  }
  return 3;
}

/** How many rays a gun fires */
export const rayCount = (kind: GunKind) => (kind === "shotgun" ? shotgunRays.angles.length : 1);

/**
 * A gun's `i`th ray from `from` along the shot's `way`, written to `out`: a shotgun's fanned by bearing.
 * `middle`: it is the shot's own line
 */
export function shotRay(
  kind: GunKind,
  i: number,
  from: THREE.Vector3,
  way: THREE.Vector3,
  out: { origin: THREE.Vector3; dir: THREE.Vector3; middle?: boolean },
) {
  const angle = kind === "shotgun" ? shotgunRays.angles[i] : 0;
  out.origin.copy(from);
  out.dir.copy(way).applyAxisAngle(up, angle);
  out.middle = angle === 0;
  return out;
}

/** Rays fanned about the beam's way: the middle one to the end, the others to their own walls (`spread`) */
function shotgun(from: THREE.Vector3, end: THREE.Vector3, spread: null | readonly SpreadRay[]) {
  const { angles, width } = shotgunRays;
  const length = from.distanceTo(end);
  /** Metres along the beam per metre on the ground */
  const slope = length / (Math.hypot(end.x - from.x, end.z - from.z) || 1);
  const way = tmpWay.subVectors(end, from).normalize();
  /** Where a ray pitched down meets the floor */
  const floor = way.y < 0 ? from.y / -way.y : Infinity;
  for (const [i, angle] of angles.entries()) {
    // only the middle ray is the shot: the others go on to their own walls, else as far as it
    const reach = angle === 0 ? length : Math.min((spread?.[i]?.dist ?? length / slope) * slope, floor);
    tmpEnd.copy(way).applyAxisAngle(up, angle).multiplyScalar(reach).add(from);
    set(segments[i], from, tmpEnd, true, angle === 0 ? 1 : width);
  }
  return angles.length;
}

function set(seg: BeamSegment, from: THREE.Vector3, to: THREE.Vector3, ball: boolean, width: number) {
  seg.from.copy(from);
  seg.to.copy(to);
  seg.ball = ball;
  seg.width = width;
  return seg;
}

/** Tesla's two forks: how far along the beam each reaches, how far aside per metre of it, and how thick */
const teslaForks = { reach: [0.8, 0.65], spread: 0.08, maxSpread: 0.4, width: 0.6 };

/** A shotgun's rays: radians off the way, by bearing, and how thick */
export const shotgunRays = { angles: [-0.07, -0.035, 0, 0.035, 0.07], width: 0.6 } as const;

const up = new THREE.Vector3(0, 1, 0);
const [tmpWay, tmpEnd] = Array.from({ length: 2 }, () => new THREE.Vector3());

/** Its rays, at most 5, and a bounce apiece */
const segments: BeamSegment[] = Array.from({ length: 10 }, () => ({
  from: new THREE.Vector3(),
  to: new THREE.Vector3(),
  ball: true,
  width: 1,
}));
const out: BeamSegment[] = [];

function isColor(color: unknown): color is string {
  return typeof color === "string" && (/^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(color) || color in THREE.Color.NAMES);
}
