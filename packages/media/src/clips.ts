/** A clip `current.glb` leaves to `current-lazy.glb`: an SCP's own, or an attack's, loaded once needed */
export function isLazyClip(name: string) {
  return (isScpClipPrefix(name) || isAttackClip(name)) && !lazyEagerClips.has(name);
}

/** An attack's clip, or a skin's own e.g. `scp_610_infect`, whose victim rig's keys are a clip of their own — see `victimClipOf` */
export function isAttackClip(name: string) {
  return name.startsWith("attack_") || isScpClipPrefix(name);
}

/** Whether a skin's `clips` prefix names clips in `current-lazy.glb` */
export function isScpClipPrefix(prefix: string) {
  return prefix.startsWith("scp_");
}

/** The main rig's bone a node of the victim rig keys, e.g. `head` for `victim_head`, else `null` */
export function victimBoneOf(nodeName: string) {
  return nodeName.startsWith(victimPrefix) ? nodeName.slice(victimPrefix.length) : null;
}

/** The victim's half of the paired clip `name`, e.g. `attack_stumble_back_victim` */
export function victimClipOf(name: string) {
  return `${name}_victim`;
}

/** Lazy clips kept in `current.glb`: a statue must never be seen breathing */
const lazyEagerClips = new Set(["scp_173_breathe"]);

/** The victim rig's bones are the main rig's, so prefixed */
const victimPrefix = "victim_";

/** Each rig's root bone, which a clip's travel keys */
export const rootBone = "skeleton-root";
export const victimRootBone = `${victimPrefix}${rootBone}`;
