import { useStateRef } from "@npc-cli/util";
import { useContext, useEffect } from "react";
import type * as THREE from "three/webgpu";
import type { CorpseBody } from "../service/corpse-body";
import { getWorldStore } from "../service/storage";
import type { Polyline } from "./Debug";
import { nearBlockers } from "./lie-floor";
import type { AnimationClipKey } from "./NPCs";
import { bodyBlocker, fitDeath } from "./npc-fall";
import { WorldContext } from "./world-context";

/**
 * The hull of everyone lying, dead or down, drawn whilst on. A fall's outline as fitted is dashed, and its head's path
 * down a disc per point at its height. It is `w.debug.falls` — see `docs/deaths.md`
 */
export function Falls() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      drawn: [],
      shown: getWorldStore(w.key).read().fallsShown ?? false,

      fit(npcKey, dir) {
        const npc = w.n[npcKey];
        return fitDeath(npc.anim, npc.anim.hitClipFor("head", "kill", dir) ?? "die_back", dir);
      },
      why(npcKey, clip, turn, under = false, from) {
        const { anim } = w.n[npcKey];
        return bodyBlocker(anim, nearBlockers(anim), clip, anim.npc.rotation.y + turn, from ?? anim.npc.point, under);
      },
      sync() {
        const polylines = new Map<string, Polyline>();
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
        w.r3f?.invalidate();
      },
      toggle() {
        const shown = !state.shown;
        state.set({ shown });
        getWorldStore(w.key).patch({ fallsShown: shown });
        state.sync();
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

/** A body's hull in world `x, z`, `scale` times as big */
function worldHull(
  { x, z, ry, hull }: Pick<CorpseBody, "x" | "z" | "ry"> & { hull: Geom.VectJson[] },
  scale = 1,
): [number, number][] {
  const [c, s] = [Math.cos(ry), Math.sin(ry)];
  return hull.map((v) => [x + scale * (v.x * c - v.y * s), z - scale * (v.x * s + v.y * c)]);
}

const syncMs = 250;
const hullColor = "#f472b6";
const fittedColor = "#38bdf8";
const dash = 0.04;
const headDisc = 0.03;
const width = 0.015;

export type State = {
  /** The polylines it last drew, by key */
  drawn: string[];
  /** Whether it is on, saved */
  shown: boolean;
  /** DEV: the fall `npcKey` would take, shot dead along `dir`, as `fitDeath` gives it */
  fit(npcKey: string, dir: THREE.Vector3): ReturnType<typeof fitDeath>;
  /** DEV: what blocks `clip`'s body, falling where `npcKey` stands turned `turn`, else `null` */
  why(npcKey: string, clip: AnimationClipKey, turn: number, under?: boolean, from?: Geom.VectJson): null | string;
  /** Draws each lying body's hull, or clears them whilst off */
  sync(): void;
  /** Turns it on or off, saved */
  toggle(): void;
};
