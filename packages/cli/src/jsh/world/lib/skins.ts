/** Who an npc is, by skin meta and their remap: shared by jsh modules, e.g. `trauma`, `sounds` */

/** Skin `prefix`es of academics, e.g. postdocs and research assistants: more easily scared */
export const academicPrefixes = ["postdoc", "ra"];

export function prefixOf(w: JshCli.WorldState, skinKey: string) {
  return String(w.npc.getSkinMeta(skinKey).prefix ?? "");
}

export function isAcademic(w: JshCli.WorldState, skinKey: string) {
  return academicPrefixes.includes(prefixOf(w, skinKey));
}

export function isHelmet(w: JshCli.WorldState, skinKey: string) {
  return w.npc.getSkinMeta(skinKey).helmet === true;
}

export function isRobot(w: JshCli.WorldState, skinKey: string) {
  return prefixOf(w, skinKey) === "robot";
}

export function isScp(w: JshCli.WorldState, skinKey: string) {
  return skinKey.startsWith("scp-") || prefixOf(w, skinKey) === "scp";
}

/** A human with any robot part remapped onto them */
export function isCyborg(w: JshCli.WorldState, npc: JshCli.Npc) {
  return npc.skinPatches.some((p) => isRobot(w, p.skinKey));
}

/** Whether the skin their head or its overlay shows is a helmet */
export function isHelmeted(w: JshCli.WorldState, npc: JshCli.Npc) {
  return headSkinsOf(npc).some((skinKey) => isHelmet(w, skinKey));
}

/** The skins their head and its overlay show, after any remap */
export function headSkinsOf(npc: JshCli.Npc) {
  return (["base", "overlay"] as const).map(
    (layer) =>
      npc.skinPatches.findLast((p) => p.part === "all" || (p.part === "head" && p.layer === layer))?.skinKey ??
      npc.skinKey ??
      "",
  );
}
