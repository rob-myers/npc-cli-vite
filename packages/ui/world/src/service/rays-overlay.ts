import type { Polyline } from "../components/Debug";

/** The rays overlay: how long each shows, its default height, and its look as `sees --debug`'s */
export const raysDebug = {
  secs: 2,
  /** Just off the floor, clear of what lies on it */
  y: 0.1,
  style: { width: 0.008, opacity: 0.6, discRadius: 0.012, startDisc: 0.025, arrow: 0.06 },
  /** By what stopped it */
  color: { wall: "#e04040", door: "#f0a030", none: "#40d080", failed: "#808080" },
} as const;

/** A ray from its start, through each crossing, to where it stopped: coloured by what stopped it */
export function rayPolyline({ src, dst, result, y = raysDebug.y, from = 0 }: ShownRay): Polyline {
  const { color, style } = raysDebug;
  const len = Math.hypot(dst.x - src.x, dst.y - src.y) || 1;
  const along = (m: number): [number, number, number] => [
    src.x + ((dst.x - src.x) * m) / len,
    src.y + ((dst.y - src.y) * m) / len,
    y,
  ];
  const end = result?.hit ?? dst;
  /** Where it is drawn from: never past where it stopped */
  const start = Math.min(from, Math.hypot(end.x - src.x, end.y - src.y));
  const points: [number, number, number][] = [
    along(start),
    ...(result?.debug?.crossings ?? []).filter((m) => m > start).map(along),
    [end.x, end.y, y],
  ];
  const stoppedBy =
    result === null ? "failed" : result.hit === null ? "none" : result.hitDoor !== null ? "door" : "wall";
  return { ...style, points, color: color[stoppedBy] };
}

/** A cast the rays overlay draws, `y` metres up, from `from` metres along it */
export type ShownRay = {
  src: Geom.VectJson;
  dst: Geom.VectJson;
  result: null | JshCli.RaycastResult;
  y?: number;
  from?: number;
};
