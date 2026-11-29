import { ExhaustiveError } from "@npc-cli/util";
import { gmFloorExtraScale, worldToSguScale } from "../const.env";

/**
 * - Object pick red amounts (0 ≤ r ≤ 255).
 * - Spaced out for visual debug.
 */
export const OBJECT_PICK_KEY_TO_RED = {
  floor: 25,
  ceiling: 50,
  door: 75,
  wall: 100,
  obstacle: 125,
  npc: 150,
  decor: 175,
  /** Static rects and circles, whose instance ids are their own */
  decorShape: 190,
  /** Decor points optionally shown via <Debug> */
  debugPoint: 200,
  /** The spots overlay, by index into `w.spots.drawn` */
  spot: 210,
  /** Runtime decor can be added or removed */
  runtimeDecor: 225,
  runtimeDecorShape: 240,
} as const;

export type ObjectPickKey = keyof typeof OBJECT_PICK_KEY_TO_RED;

type ObjectPickRedNumber = (typeof OBJECT_PICK_KEY_TO_RED)[keyof typeof OBJECT_PICK_KEY_TO_RED];

const objectPickRedToKey = Object.fromEntries(Object.entries(OBJECT_PICK_KEY_TO_RED).map(([k, v]) => [v, k])) as Record<
  ObjectPickRedNumber,
  keyof typeof OBJECT_PICK_KEY_TO_RED
>;

/** An npc's pick `g` is their joint, spaced out and shuffled to tell apart in debug; `b` is their pick id */
export function npcJointToPickGreen(jointIndex: number) {
  return reverse4Bits(jointIndex) * 17;
}

export type NpcBodyPart =
  | "head"
  | "chest"
  | "stomach"
  | "hips"
  | `${"left" | "right"}${"arm" | "forearm" | "thigh" | "shin" | "foot"}`;

/** An npc's pick id, and the joint drawn — see `npcJointToPickGreen` */
export function decodeNpcPickId(instanceId: number) {
  return { pickId: instanceId & 255, jointIndex: reverse4Bits(Math.round((instanceId >> 8) / 17)) };
}

/** Its own inverse: neighbouring joints land far apart */
function reverse4Bits(n: number) {
  return ((n & 1) << 3) | ((n & 2) << 1) | ((n & 4) >> 1) | ((n & 8) >> 3);
}

/**
 * Decode RGBA pixel to `{ type, instanceId }` or `null`.
 */
export function decodePick(r: number, g: number, b: number) {
  const type = objectPickRedToKey[r as ObjectPickRedNumber];
  if (!type) return null;
  const instanceId = (g << 8) | b;
  switch (type) {
    case "ceiling":
      return { type, instanceId };
    case "floor":
      return { type, instanceId };
    case "door":
      return { type, instanceId };
    case "wall":
      return { type, instanceId };
    case "obstacle":
      return { type, instanceId };
    case "npc":
      return { type, instanceId };
    case "decor":
      return { type, instanceId };
    case "debugPoint":
      return { type, instanceId };
    case "spot":
      return { type, instanceId };
    case "runtimeDecor":
      return { type, instanceId };
    case "decorShape":
      return { type, instanceId };
    case "runtimeDecorShape":
      return { type, instanceId };
    default:
      throw new ExhaustiveError(type);
  }
}

const worldToCanvas = worldToSguScale * gmFloorExtraScale;

/** Look up roomId from world-space local position using room canvas in gmsData */
export function pickRoomId(
  gmData: Geomorph.GmData,
  localX: number,
  localY: number,
  bounds: Geom.RectJson,
): number | null {
  const ct = gmData.roomHitCt;
  if (!ct) return null;
  const cx = Math.floor((localX - bounds.x) * worldToCanvas);
  const cy = Math.floor((localY - bounds.y) * worldToCanvas);
  if (cx < 0 || cy < 0 || cx >= ct.canvas.width || cy >= ct.canvas.height) return null;
  const pixel = ct.getImageData(cx, cy, 1, 1).data;
  const roomId = pixel[0] - 1;
  return roomId >= 0 ? roomId : null;
}
