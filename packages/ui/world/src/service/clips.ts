import * as THREE from "three/webgpu";

/** `clip` mirrored left to right, named `name`: its left and right bones' tracks swap. The rig rests unrotated */
export function mirrorClip(clip: THREE.AnimationClip, name: string) {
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
  const mirrored = new THREE.AnimationClip(name, clip.duration, tracks);
  // a victim half's rest in its attacker's frame, mirrored too
  const pairAt = clip.userData.pairAt as undefined | { x: number; z: number; turn: number };
  if (pairAt !== undefined) mirrored.userData = { pairAt: { x: -pairAt.x, z: pairAt.z, turn: -pairAt.turn } };
  return mirrored;
}

/**
 * Additive: how `drawn`'s first frame turns the torso and head from `calm`'s, e.g. `scp_106_breathe_avoid`.
 * The hips' turn is added at the stomach, so laid over any clip it draws a leaning body up, its legs as they were
 */
export function uprightClip(calm: THREE.AnimationClip, drawn: THREE.AnimationClip) {
  const cached = uprightClips.get(drawn);
  if (cached !== undefined) return cached;
  /** `bone`'s first frame in `clip`, else none */
  const at = (clip: THREE.AnimationClip, bone: string) => {
    const track = clip.tracks.find((t) => t.name === `${bone}.quaternion`);
    return track === undefined ? new THREE.Quaternion() : new THREE.Quaternion().fromArray(track.values).normalize();
  };
  /** The turn from `calm` to `drawn` of `bones` in turn, the first the outermost */
  const turn = (...bones: string[]) => {
    const [from, to] = [calm, drawn].map((clip) =>
      bones.reduce((q, bone) => q.multiply(at(clip, bone)), new THREE.Quaternion()),
    );
    return from.invert().multiply(to);
  };
  const tracks = [
    ["stomach", turn("hips", "stomach")],
    ["chest", turn("chest")],
    ["head", turn("head")],
  ] as const;
  const clip = new THREE.AnimationClip(
    `${drawn.name}_upright`,
    0,
    tracks.map(([bone, q]) => new THREE.QuaternionKeyframeTrack(`${bone}.quaternion`, [0], q.toArray())),
    THREE.AdditiveAnimationBlendMode,
  );
  uprightClips.set(drawn, clip);
  return clip;
}

const uprightClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>();
