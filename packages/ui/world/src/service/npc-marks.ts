import { keys } from "@npc-cli/util/legacy/generic";
import { TexArray } from "./tex-array";

/** Metres from an npc's feet to the edge of their marks, for one of the usual width */
export const npcMarkHalf = 0.41;

/** What may be painted at an npc's feet. `over` is painted on top of `under`, and an npc shows one of each at most */
export const npcMarks = { compass: "over", circle: "under" } as const;

/** A key's index here is its layer of `w.texNpcBase` */
export const npcMarkKeys = keys(npcMarks);

export type NpcMarkKey = keyof typeof npcMarks;
export type NpcMarkLayer = (typeof npcMarks)[NpcMarkKey];
/** `null` as the colour takes the mark away */
export type NpcMark = { key: NpcMarkKey; color?: null | string; opacity?: number };

/** Each mark in white, tinted by each npc's material */
export function createNpcMarksTex() {
  const tex = new TexArray({
    ctKey: "npc-marks",
    width: sizePx,
    height: sizePx,
    numTextures: npcMarkKeys.length,
    anisotropy: 4,
  });
  const { ct } = tex;
  for (const [i, key] of npcMarkKeys.entries()) {
    ct.setTransform(1, 0, 0, 1, 0, 0);
    ct.clearRect(0, 0, sizePx, sizePx);
    // drawn in metres about their feet
    const scale = sizePx / (2 * npcMarkHalf);
    ct.setTransform(scale, 0, 0, scale, sizePx / 2, sizePx / 2);
    Object.assign(ct, { strokeStyle: "#fff", lineJoin: "round", lineCap: "round" });
    ct.beginPath();
    draw[key](ct);
    ct.stroke();
    tex.updateIndex(i);
  }
  ct.setTransform(1, 0, 0, 1, 0, 0);
  return tex;
}

const sizePx = 256;

const draw: Record<NpcMarkKey, (ct: CanvasRenderingContext2D) => void> = {
  /** A small open one ahead, behind and either side, pointing away, on the band of their select ring */
  compass(ct) {
    ct.lineWidth = 0.015;
    for (let i = 0; i < 4; i++) {
      ct.moveTo(0.34, -0.045);
      ct.lineTo(0.394, 0);
      ct.lineTo(0.34, 0.045);
      ct.rotate(Math.PI / 2);
    }
  },
  /** Just inside their select ring */
  circle(ct) {
    ct.lineWidth = 0.03;
    ct.arc(0, 0, 0.28, 0, 2 * Math.PI);
  },
};
