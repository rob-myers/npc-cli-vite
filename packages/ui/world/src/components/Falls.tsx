import { useStateRef } from "@npc-cli/util";
import { useContext, useEffect } from "react";
import type * as THREE from "three/webgpu";
import type { CorpseBody } from "../service/corpse-body";
import { getWorldStore } from "../service/storage";
import type { Polyline } from "./Debug";
import { nearBlockers } from "./lie-floor";
import type { AnimationClipKey } from "./NPCs";
import { crawlChecks } from "./npc-crawl";
import { bodyBlocker, type Fall } from "./npc-fall";
import { WorldContext } from "./world-context";

/**
 * The "low npcs" overlay: the hull of everyone lying, dead or down, and what each crawler tests. A fall's outline as
 * fitted is dashed, its head's path down a disc per point at its height. It is `w.debug.falls` — see `docs/deaths.md`
 */
export function Falls() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      drawn: [],
      eased: new Map(),
      easing: false,
      shown: getWorldStore(w.key).read().fallsShown ?? false,

      fit(npcKey, dir) {
        return w.n[npcKey].anim.deathOf("head", dir).fall;
      },
      onTick() {
        if (state.shown === false) return;
        let redraw = state.easing;
        for (const npcKey of w.e.moving) {
          const anim = w.n[npcKey]?.anim;
          redraw ||= anim?.inCrawl === true || anim?.crawl.pending === true;
        }
        if (redraw === true) state.sync(Math.min(w.gameTime.delta(), 0.1));
      },
      sync(delta) {
        const polylines = new Map<string, Polyline>();
        state.easing = false;
        if (state.shown === true)
          for (const npc of Object.values(w.n ?? {})) {
            const { fall: f, hurt } = npc.anim;
            const fitted = f == null || hurt === null ? undefined : w.npc.footprints[hurt.key];
            if (f != null && fitted !== undefined) {
              const [x, z, ry] = [f.start.x + f.shift.x, f.start.y + f.shift.y, f.ry + f.turn];
              const points = worldHull({ x, z, ry, hull: fitted.hull }, npc.widthScale);
              // biome-ignore format: succint
              polylines.set(`falls:${npc.key}:fit`, { points: [...points, points[0]], color: fittedColor, width, discRadius: 0, dash });
              const heads = worldHull({ x, z, ry, hull: fitted.heads }, npc.widthScale);
              // biome-ignore format: succint
              polylines.set(`falls:${npc.key}:heads`, { points: heads.map(([hx, hz], i): [number, number, number] => [hx, hz, fitted.heads[i].h * npc.heightScale]), color: fittedColor, width, discRadius: headDisc });
            }
            const { crawl } = npc.anim;
            if (npc.anim.inCrawl === true || crawl.pending === true)
              state.easing = drawCrawlTests(npc, polylines, state.eased, delta) || state.easing;
            const body = f?.body ?? npc.anim.lying;
            if (body == null) continue;
            const points = worldHull(body);
            polylines.set(`falls:${npc.key}`, {
              points: [...points, points[0]],
              color: hullColor,
              width,
              discRadius: 0,
            });
          }
        if (polylines.size === 0 && state.drawn.length === 0) return;
        const gone = state.drawn.filter((key) => !polylines.has(key));
        w.debug?.setPolylines([...gone.map((key) => [key, null] as const), ...polylines]);
        state.drawn = [...polylines.keys()];
        for (const key of state.eased.keys()) if (polylines.has(key) === false) state.eased.delete(key);
        if (delta === undefined) w.r3f?.invalidate();
      },
      toggle() {
        const shown = !state.shown;
        state.set({ shown });
        getWorldStore(w.key).patch({ fallsShown: shown });
        state.sync();
      },
      why(npcKey, clip, turn, under = false, from) {
        const { anim } = w.n[npcKey];
        return bodyBlocker(anim, nearBlockers(anim), clip, anim.npc.rotation.y + turn, from ?? anim.npc.point, under);
      },
    }),
  );

  w.debug.falls = state;

  useEffect(() => {
    state.sync();
    if (state.shown === false) return;
    // a body is laid once its fall ends, so it looks again every so often
    const id = window.setInterval(state.sync, syncMs);
    return () => window.clearInterval(id);
  }, [state.shown]);

  return null;
}

/**
 * Adds what `npc` tests crawling: the body's lines to the navmesh's edge, a disc where each stops, and the corpse strip.
 * Each disc eases to where it was last tested, over `delta` seconds. Whether one is still easing
 */
function drawCrawlTests(
  npc: Parameters<typeof crawlChecks>[0],
  lines: Map<string, Polyline>,
  eased: Map<string, number>,
  delta?: number,
) {
  const { lines: tested, strip } = crawlChecks(npc);
  let easing = false;
  for (const { name, ...line } of tested) {
    const color = line.clear ? clearColor : shortColor;
    const key = `falls:${npc.key}:${name}`;
    const shown = eased.get(key) ?? line.t;
    const t = shown + (line.t - shown) * (1 - Math.exp(-(delta ?? 0) / easeSecs));
    eased.set(key, t);
    easing ||= Math.abs(line.t - t) > 0.001;
    const { from, to } = line;
    // biome-ignore format: succint
    lines.set(key, { points: [[from.x, from.y], [to.x, to.y]], color, width, discRadius: 0 });
    // biome-ignore format: succint
    lines.set(`${key}:at`, { points: [[from.x + (to.x - from.x) * t, from.y + (to.y - from.y) * t]], color, width, discRadius: stopDisc });
  }
  const { from, way, length, half } = strip;
  const corner = (along: number, side: number): [number, number] => [
    from.x + way.x * along + way.y * side,
    from.y + way.y * along - way.x * side,
  ];
  const points = [corner(0, -half), corner(0, half), corner(length, half), corner(length, -half), corner(0, -half)];
  const color = strip.crossed ? shortColor : stripColor;
  lines.set(`falls:${npc.key}:strip`, { points, color, width, discRadius: 0, dash });
  return easing;
}

/** A body's hull in world `x, z`, `scale` times as big */
function worldHull(
  { x, z, ry, hull }: Pick<CorpseBody, "x" | "z" | "ry"> & { hull: Geom.VectJson[] },
  scale = 1,
): [number, number][] {
  const [c, s] = [Math.cos(ry), Math.sin(ry)];
  return hull.map((v) => [x + scale * (v.x * c - v.y * s), z - scale * (v.x * s + v.y * c)]);
}

const syncMs = 250;
/** Seconds a crawler's disc takes to near where it was last tested */
const easeSecs = 0.1;
const hullColor = "#f472b6";
const fittedColor = "#38bdf8";
const clearColor = "#4ade80";
const shortColor = "#f87171";
const stripColor = "#fbbf24";
const stopDisc = 0.04;
const dash = 0.04;
const headDisc = 0.03;
const width = 0.015;

export type State = {
  /** The polylines it last drew, by key */
  drawn: string[];
  /** Each crawler's line's eased `t`, by polyline key */
  eased: Map<string, number>;
  /** Whether a crawler's disc was still easing when last drawn */
  easing: boolean;
  /** Whether it is on, saved */
  shown: boolean;
  /** DEV: the fall `npcKey` would take, shot dead in the head along `dir`, as `deathOf` gives it */
  fit(npcKey: string, dir: THREE.Vector3): null | Fall;
  /** After each npc tick: redraws whilst a crawler moves or a disc eases */
  onTick(): void;
  /** Draws each lying body's hull and each crawler's tests, or clears them whilst off. Without `delta`, from a tick, it asks for a frame */
  sync(delta?: number): void;
  /** Turns it on or off, saved */
  toggle(): void;
  /** DEV: what blocks `clip`'s body, falling where `npcKey` stands turned `turn`, else `null` */
  why(npcKey: string, clip: AnimationClipKey, turn: number, under?: boolean, from?: Geom.VectJson): null | string;
};
