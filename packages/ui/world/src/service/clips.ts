import * as THREE from "three/webgpu";

/** `clip` mirrored left to right, named `name`: its left and right bones' tracks swap. `rig` is the model at rest, unrotated */
export function mirrorClip(clip: THREE.AnimationClip, name: string, rig: THREE.Object3D) {
  const tracks = clip.tracks.map((track) => {
    const [bone, prop] = track.name.split(".");
    const out = track.clone();
    out.name = `${bone.replace(/^(left|right)/, (side) => (side === "left" ? "right" : "left"))}.${prop}`;
    const { values } = out;
    const size = out.getValueSize();
    for (let i = 0; i < values.length; i += size)
      if (prop === "quaternion") [values[i + 1], values[i + 2]] = [-values[i + 1], -values[i + 2]];
      else if (prop === "position") values[i] = -values[i];
    return out;
  });
  const mirrored = new THREE.AnimationClip(name, clip.duration, centreLegs(tracks, rig));
  // a victim half's rest in its attacker's frame, mirrored too
  const pairAt = clip.userData.pairAt as undefined | { x: number; z: number; turn: number };
  if (pairAt !== undefined) mirrored.userData = { pairAt: { x: -pairAt.x, z: pairAt.z, turn: -pairAt.turn } };
  return mirrored;
}

/**
 * Mirrored `tracks` with each leg bone moved, so it turns about the mirror of the other leg's joint.
 * The rig's thigh joints are off centre, though its legs are not
 */
function centreLegs(tracks: THREE.KeyframeTrack[], rig: THREE.Object3D) {
  const xOf = (bone: string) => rig.getObjectByName(bone)?.position.x ?? 0;
  /** From the mirrored joint to the leg's own: the same for both legs */
  const off = xOf("leftthigh") + xOf("rightthigh");
  if (Math.abs(off) < 1e-5) return tracks;
  const moved = new Map<string, THREE.KeyframeTrack>();
  for (const side of ["left", "right"])
    for (const part of ["thigh", "shin", "foot"]) {
      const bone = `${side}${part}`;
      const rest = rig.getObjectByName(bone)?.position;
      const turn = tracks.find((t) => t.name === `${bone}.quaternion`);
      if (rest === undefined || turn === undefined) continue;
      const own = tracks.find((t) => t.name === `${bone}.position`);
      const times = [...new Set([...turn.times, ...(own?.times ?? [])])].sort((a, b) => a - b);
      const [turnAt, ownAt] = [sampler(turn), own && sampler(own)];
      const values = times.flatMap((time) => {
        const at = new THREE.Vector3(off, 0, 0).applyQuaternion(new THREE.Quaternion().fromArray(turnAt(time)));
        if (ownAt === undefined) at.add(rest).setX(at.x - off);
        else at.add(new THREE.Vector3().fromArray(ownAt(time))).setX(at.x - (part === "thigh" ? 0 : off));
        return at.toArray();
      });
      const name = `${bone}.position`;
      moved.set(name, new THREE.VectorKeyframeTrack(name, times, values, turn.getInterpolation()));
    }
  return [...tracks.filter((t) => !moved.has(t.name)), ...moved.values()];
}

/** `track`'s value by time */
function sampler(track: THREE.KeyframeTrack) {
  const { times, values } = track;
  const make = track as unknown as { createInterpolant(): { evaluate(time: number): ArrayLike<number> } };
  const interpolant = times.length > 1 ? make.createInterpolant() : null;
  return (time: number) => Array.from(interpolant?.evaluate(time) ?? values);
}

/**
 * Additive: how `drawn`'s first frame turns the torso and head from `calm`'s, e.g. `scp_106_breathe_avoid`.
 * The hips' turn is added at the stomach, so laid over any clip it draws a leaning body up, its legs as they were
 */
export function uprightClip(
  calm: THREE.AnimationClip,
  drawn: THREE.AnimationClip,
  /** Radians further back, the arms held as `drawn`'s too, in step with `calm` */
  back?: { torso: number; arms: number },
) {
  const cached = uprightClips.get(drawn);
  if (cached !== undefined) return cached;
  const trackOf = (clip: THREE.AnimationClip, bone: string) => clip.tracks.find((t) => t.name === `${bone}.quaternion`);
  /** `bone`'s frame `i` in `clip`, else none */
  const at = (clip: THREE.AnimationClip, bone: string, i = 0) =>
    new THREE.Quaternion().fromArray(trackOf(clip, bone)?.values ?? [0, 0, 0, 1], i * 4).normalize();
  const turnX = (radians = 0) => new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), radians);
  /** The turn from `calm` to `drawn` of `bones` in turn, the first the outermost */
  const turn = (...bones: string[]) => {
    const [from, to] = [calm, drawn].map((clip) =>
      bones.reduce((q, bone) => q.multiply(at(clip, bone)), new THREE.Quaternion()),
    );
    return from.invert().multiply(to);
  };
  const tracks = [
    ["stomach", turn("hips", "stomach").multiply(turnX(back?.torso))],
    ["chest", turn("chest")],
    ["head", turn("head")],
  ] as const;
  const arms = (back === undefined ? [] : ["leftarm", "leftforearm", "rightarm", "rightforearm"]).map((bone) => {
    const times = Array.from(trackOf(calm, bone)?.times ?? [0]);
    const to = at(drawn, bone);
    if (!bone.endsWith("forearm")) to.premultiply(turnX(-(back?.arms ?? 0))); // they hang, so the other way
    const values = times.flatMap((_, i) => at(calm, bone, i).invert().multiply(to).toArray());
    return new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, times, values);
  });
  const clip = new THREE.AnimationClip(
    `${drawn.name}_upright`,
    calm.duration,
    [...tracks.map(([bone, q]) => new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, [0], q.toArray())), ...arms],
    THREE.AdditiveAnimationBlendMode,
  );
  uprightClips.set(drawn, clip);
  return clip;
}

/**
 * Additive: how `clip` differs from `calm`'s first frame, for laying over `calm`. A bone `calm` leaves be is as `rig` rests.
 * `mirrored`, it is from `calm` mirrored, so a planted foot stays planted. `upper`, it is a breath: from its own middle, in full, without the root and legs
 */
export function addedClip(
  clip: THREE.AnimationClip,
  calm: THREE.AnimationClip,
  rig: THREE.Object3D,
  as?: "mirrored" | "upper",
) {
  let added = addedClips.get(clip);
  if (added === undefined) {
    const base = as === "mirrored" ? mirrorClip(calm, calm.name, rig) : as === "upper" ? clip : calm;
    // without these, their positions would be added whole
    const rests = clip.tracks.flatMap(({ name }) => {
      const [bone, prop] = name.split(".");
      const rest = rig.getObjectByName(bone)?.position;
      if (prop !== "position" || rest === undefined || base.tracks.some((t) => t.name === name)) return [];
      return [new THREE.VectorKeyframeTrack(name, [0], rest.toArray())];
    });
    const from = new THREE.AnimationClip(base.name, base.duration, [...base.tracks, ...rests]);
    added = THREE.AnimationUtils.makeClipAdditive(clip.clone(), as === "upper" ? (clip.duration / 2) * 30 : 0, from);
    if (as === "upper") added.tracks = added.tracks.filter((t) => !/^skeleton-root|thigh|shin|foot/.test(t.name));
    added.name = `${clip.name}_added`;
    addedClips.set(clip, added);
  }
  return added;
}

/** By `clip` */
const addedClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>();

/** By `drawn` */
const uprightClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>();
