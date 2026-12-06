/** A clip `current.glb` leaves to `current-scp.glb`, loaded once an SCP's skin is worn */
export function isScpLazyClip(name: string) {
  return isScpClipPrefix(name) && !scpEagerClips.has(name);
}

/** Whether a skin's `clips` prefix names clips in `current-scp.glb` */
export function isScpClipPrefix(prefix: string) {
  return prefix.startsWith("scp_");
}

/** SCP clips kept in `current.glb`: a statue must never be seen breathing */
const scpEagerClips = new Set(["scp_173_breathe"]);
