import { useStateRef } from "@npc-cli/util";
import { Rect } from "@npc-cli/util/geom";
import { geomService } from "@npc-cli/util/geom-service";
import { useContext, useEffect } from "react";
import { wallHeight } from "../const.env";
import { type Apertures, createApertures } from "../service/portal-aperture";
import {
  createPortalResources,
  MAX_PORTALS,
  type PortalResources,
  portalNodes,
  portalStride,
} from "../service/portal-shader";
import { alwaysShownSlot, slotOf } from "../service/room-slots";
import { setPortalView } from "./npc-material";
import { WorldContext } from "./world-context";

/**
 * Portals: every decor rect tagged `portal` stands as an oval along its length, just before a wall, a corridor seen through it.
 * Off the navmesh, so no one walks into one by chance. See `docs/portals.md`
 */
export default function Portals() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      ...createPortalResources(),
      apertures: createApertures(),
      byKey: new Map(),
      passing: new Map(),
      pocket: new Map(),

      close(key) {
        const portal = state.byKey.get(key);
        if (portal === undefined) throw Error(`no portal "${key}"`);
        portal.target = 0;
        return new Promise<void>((resolve) => portal.shut.push(resolve));
      },
      *facesNear(near, { reach = portalConfig.reach, width = 0, awayFrom } = {}) {
        const gmId = w.findGmIdContaining(near);
        if (typeof gmId !== "number") return;
        const gm = w.gms[gmId];
        const { wallSegs, doorSegs } = w.gmsData.byKey[gm.key];
        const q = gm.inverseMatrix.transformPoint({ x: near.x, y: near.y });
        const margin = width / 2 + portalConfig.endClear;
        const clear = margin + portalConfig.doorClear;

        for (const { seg, meta } of wallSegs) {
          if (meta.y !== undefined || meta.h !== undefined) continue; // not floor to ceiling
          const [u, v] = seg;
          const len = Math.hypot(v.x - u.x, v.y - u.y);
          if (len < 2 * margin) continue;
          const d = { x: (v.x - u.x) / len, y: (v.y - u.y) / len };
          const side = (q.x - u.x) * -d.y + (q.y - u.y) * d.x;
          if (Math.abs(side) >= reach || Math.abs(side) < 0.01) continue;
          // nearest them along it, slid clear of any door, no further along it than `reach` allows
          const along = (q.x - u.x) * d.x + (q.y - u.y) * d.y;
          const within = Math.sqrt(reach * reach - side * side);
          const [lo, hi] = [Math.max(margin, along - within), Math.min(len - margin, along + within)];
          if (lo > hi) continue; // out of reach
          yield null; // a wall to search, so a caller may wait a frame
          const front = side > 0 ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
          const s0 = Math.max(lo, Math.min(hi, along));
          /** Clear of doors and, placing one, of decor and obstacles, with the navmesh before it */
          const isClear = (at: Geom.VectJson) =>
            doorSegs.every(({ seg: [da, db] }) => distToSeg(at, da, db) >= clear) &&
            (width === 0 || state.isPlaceClear(gm.matrix, at, d, front, margin, awayFrom));
          let foot = null as null | Geom.VectJson;
          for (let k = 0; foot === null && k * slideStep <= hi - lo; k++) {
            for (const s of k === 0 ? [s0] : [s0 + k * slideStep, s0 - k * slideStep]) {
              if (s < lo || s > hi) continue;
              const at = { x: u.x + d.x * s, y: u.y + d.y * s };
              if (isClear(at)) foot = at;
              if (foot !== null) break;
            }
          }
          if (foot === null) continue;
          const dist = Math.hypot(q.x - foot.x, q.y - foot.y);
          // nothing between, and a room before it, e.g. not a hull's outside
          const off = { x: foot.x + front.x * 0.01, y: foot.y + front.y * 0.01 };
          if (wallSegs.some((o) => o.seg !== seg && geomService.getLineSegsIntersection(q, off, ...o.seg) !== null))
            continue;
          const before = gm.matrix.transformPoint({ x: foot.x + front.x * 0.3, y: foot.y + front.y * 0.3 });
          if (w.findRoomContaining(before) === null) continue;
          // the way along it that leaves `front` on its left
          gm.matrix.transformPoint(foot);
          gm.matrix.transformSansTranslate(front);
          const { edgeOff } = portalConfig;
          const edge = { x: foot.x + front.x * edgeOff, y: foot.y + front.y * edgeOff };
          yield { foot, dir: { x: front.y, y: -front.x }, front, dist, edge };
        }
      },
      isLinked(from, to) {
        return state.byKey.get(from)?.links.includes(to) === true;
      },
      isLost(npcKey) {
        const key = state.pocket.get(npcKey);
        return key !== undefined && state.byKey.has(key) === false;
      },
      isPlaceClear(matrix, at, along, front, half, awayFrom) {
        const { obstacleClear, edgeOff } = portalConfig;
        /** Its corners in the world: `half` along the wall each way, and `obstacleClear` out from it */
        const box = [
          [-half, 0],
          [-half, obstacleClear],
          [half, obstacleClear],
          [half, 0],
        ].map(([s, out]) =>
          matrix.transformPoint({ x: at.x + along.x * s + front.x * out, y: at.y + along.y * s + front.y * out }),
        );
        const mid = matrix.transformPoint({ x: at.x + front.x * edgeOff, y: at.y + front.y * edgeOff });
        if (awayFrom !== undefined && Math.hypot(mid.x - awayFrom.at.x, mid.y - awayFrom.at.y) < awayFrom.min)
          return false;
        if (w.npc.getClosestPoly(mid, 0.1).success === false) return false; // none may be pushed in
        const near = w.decor.queryRect(Rect.fromPoints(...box));
        return near.every(
          (o) =>
            o.type === "point" ||
            !outlinesMeet(box, o.type === "rect" ? (o.meta.refinedOutline ?? o.points) : o.bounds.points),
        );
      },
      lightFrom(npcKey) {
        const portal = state.byKey.get(state.pocket.get(npcKey) ?? "");
        if (portal === undefined) return null;
        const { centre, front } = portal;
        return Object.assign(tmpLight, { x: centre.x + front.x * lightOff, z: centre.y + front.y * lightOff });
      },
      link(keys) {
        for (const key of keys) state.setLinks(key, [...state.linksOf(key), ...keys]);
        state.saveLinks();
      },
      linksOf(key) {
        const links = w.decor.byKey[key]?.meta.links;
        if (state.byKey.has(key) === false) throw Error(`no portal "${key}"`);
        return Array.isArray(links) ? links.map(String) : [];
      },
      make({ near, face = state.placeNear(near), transient = false }) {
        const { width, depth, height } = portalConfig;
        if (face === null) throw Error("no clear wall in reach");
        const { foot, dir, front } = face;
        const centre = { x: foot.x + (front.x * depth) / 2, y: foot.y + (front.y * depth) / 2 };
        // `dir` is chosen so the rect's `front` faces out of the wall
        const angle = Math.atan2(dir.y, dir.x);
        const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
        const key = state.nextKey();
        w.decor.create({
          type: "rect",
          key,
          x: centre.x - (width / 2) * cos + (depth / 2) * sin,
          y: centre.y - (width / 2) * sin - (depth / 2) * cos,
          width,
          height: depth,
          angle,
          meta: { portal: true, shown: false, h: height, ...(transient && { transient: true, noPersist: true }) },
        });
        return key;
      },
      nextKey() {
        const pocketed = new Set(state.pocket.values()); // a shut one's key, still naming its pocket
        for (let i = 0; ; i++) {
          const key = `portal-${i}`;
          if (!(key in w.decor.byKey) && !pocketed.has(key)) return key;
        }
      },
      onTick() {
        if (state.byKey.size === 0) return;
        state.time.value = w.gameTime.now();
        const secs = Math.min(w.gameTime.delta(), 0.1);
        let live = false;
        const removed: string[] = [];
        for (const portal of state.byKey.values()) {
          if (portal.open === portal.target) continue;
          const step = secs / (portal.target > portal.open ? portalConfig.openSecs : portalConfig.closeSecs);
          portal.open += Math.max(-step, Math.min(step, portal.target - portal.open));
          state.data[portal.index * portalStride + 5] = portal.open;
          state.apertures.sizesOf[portal.index].z = portal.open; // what is seen through it shrinks with it
          live = true;
          if (portal.open > 0 || portal.target > 0) continue;
          for (const resolve of portal.shut.splice(0)) resolve();
          if (portal.key in w.decor.runtime.byKey) removed.push(portal.key);
        }
        if (live) state.buffer.needsUpdate = true;
        if (removed.length > 0) w.decor.remove(...removed); // a map's own stays, shut
      },
      placeNear(near, opts) {
        return state.wallFaceNear(near, { ...opts, width: portalConfig.width });
      },
      placesNear(near, opts) {
        return state.facesNear(near, { ...opts, width: portalConfig.width });
      },
      saveLinks() {
        if (w.isMapChanging() === false) w.e.persistDecor();
        state.sync();
      },
      setLinks(key, links) {
        const decor = w.decor.byKey[key];
        const { link: _, ...meta } = decor.meta; // an older tag
        decor.meta = { ...meta, links: [...new Set(links)].filter((other) => other !== key) };
        const def = w.decor.runtime.defByKey[key];
        if (def !== undefined) def.meta = { ...decor.meta }; // a map's own: as its symbol has it, on a reload
      },
      sync() {
        const before = state.byKey;
        state.byKey = new Map();
        for (const d of Object.values(w.decor.byKey)) {
          if (d.type !== "rect" || Boolean(d.meta.portal) === false || d.points.length !== 4) continue;
          if (state.byKey.size === MAX_PORTALS) break;
          // along its length, between the middles of its two ends
          const [p0, p1, p2, p3] = d.points;
          const [w01, w12] = [Math.hypot(p1.x - p0.x, p1.y - p0.y), Math.hypot(p2.x - p1.x, p2.y - p1.y)];
          const ends = w01 <= w12;
          let [a, b] = [ends ? mid(p0, p1) : mid(p1, p2), ends ? mid(p2, p3) : mid(p3, p0)];
          const length = Math.hypot(b.x - a.x, b.y - a.y) || 1;
          const centre = mid(a, b);
          const was = before.get(d.key);
          if (was !== undefined && was.centre.x === centre.x && was.centre.y === centre.y && was.length === length) {
            [a, b] = [was.a, was.b]; // unmoved: no need to look for its wall again
          } else {
            // `front` on the left from `a` to `b`, out of the wall it stands before
            const out = state.wallFaceNear(centre, { reach: portalConfig.wallReach })?.front;
            if (out !== undefined && (b.x - a.x) * out.y - (b.y - a.y) * out.x < 0) [a, b] = [b, a];
          }
          const front = { x: -(b.y - a.y) / length, y: (b.x - a.x) / length };
          const { gmId, roomId } = d.meta;
          state.byKey.set(d.key, {
            index: state.byKey.size,
            key: d.key,
            a,
            b,
            centre,
            front,
            length,
            height: Math.min(Number(d.meta.h) || portalConfig.height, wallHeight),
            slot: gmId >= 0 && roomId >= 0 ? slotOf(gmId, roomId) : alwaysShownSlot,
            open: was?.open ?? 0,
            target: was?.target ?? 1,
            seed: was?.seed ?? Math.random() * 100,
            links: Array.isArray(d.meta.links) ? d.meta.links.map(String) : [],
            shut: was?.shut ?? [],
          });
        }
        for (const [key, { shut }] of before) if (state.byKey.has(key) === false) for (const resolve of shut) resolve(); // removed meanwhile

        for (const { index, a, b, slot, open, height, seed } of state.byKey.values()) {
          // biome-ignore format: a row an attribute
          state.data.set([
            a.x, a.y, b.x, b.y,
            slot, open, height, seed,
          ], index * portalStride);
          state.apertures.endsOf[index].set(a.x, a.y, b.x, b.y);
          state.apertures.sizesOf[index].set(height, slot, open, 0);
        }
        // those in a pocket follow its portal, renumbered
        for (const [npcKey, key] of state.pocket) {
          const [npc, portal] = [w.n[npcKey], state.byKey.get(key)];
          if (npc !== undefined && portal !== undefined) setPortalView(npc.material, state.apertures, portal.index);
        }
        state.mesh.visible = state.byKey.size > 0; // else no draw call
        state.mesh.geometry.instanceCount = state.byKey.size;
        state.buffer.needsUpdate = true;
        w.r3f?.invalidate();
      },
      unlink(keys) {
        /** `key` no longer linked to any of `gone` */
        const drop = (key: string, gone: string[]) =>
          state.byKey.has(key) &&
          state.setLinks(
            key,
            state.linksOf(key).filter((other) => !gone.includes(other)),
          );
        if (keys.length > 1)
          for (const key of keys) drop(key, keys); // between those named
        else {
          const theirs = state.linksOf(keys[0]); // one from all its own
          drop(keys[0], theirs);
          for (const other of theirs) drop(other, keys);
        }
        state.saveLinks();
      },
      wallFaceNear(near, opts) {
        let best = null as null | WallFace;
        for (const face of state.facesNear(near, opts))
          if (face !== null && face.dist < (best?.dist ?? Infinity)) best = face;
        return best;
      },
    }),
    // the attributes wrap the data
    { reset: { mesh: true, mat: true, data: true, buffer: true } },
  );

  w.portals = state;

  useEffect(() => {
    const sub = w.events.subscribe({
      next(e) {
        if (e.key === "decor-ready" || e.key === "decor-created" || e.key === "decor-removed") state.sync();
      },
    });
    if (w.decor?.ready === true) state.sync();
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    Object.assign(state.mat, portalNodes(state, w.view), { needsUpdate: true });
    state.sync(); // a fresh geometry has no instances yet
  }, [w.view.fadeRoomsFx.uid, portalNodes]); // the shader's own HMR remakes it

  return <primitive object={state.mesh} />;
}

/** Metres before a portal's panel the light of someone in its pocket shines from */
const lightOff = 0.3;
const tmpLight = { x: 0, y: 0, z: 0 };

/** Metres a portal's place is slid along its wall, looking for one clear of doors */
const slideStep = 0.1;

const mid = (p: Geom.VectJson, q: Geom.VectJson) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

/** Whether two outlines overlap: a corner inside the other, or edges crossing */
function outlinesMeet(a: Geom.VectJson[], b: Geom.VectJson[]) {
  if (a.some((p) => geomService.outlineProperlyContains(b, p))) return true;
  if (b.some((p) => geomService.outlineProperlyContains(a, p))) return true;
  return a.some((p, i) =>
    b.some((q, j) => geomService.getLineSegsIntersection(p, a[(i + 1) % a.length], q, b[(j + 1) % b.length]) !== null),
  );
}

/** Metres from `p` to the segment `a` to `b` */
function distToSeg(p: Geom.VectJson, a: Geom.VectJson, b: Geom.VectJson) {
  const [dx, dy] = [b.x - a.x, b.y - a.y];
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

const portalConfig = {
  /** Metres wide along the wall, tall, and deep off it: its panel stands half that before the wall */
  width: 0.9,
  height: wallHeight,
  depth: 0.1,
  /** Metres from where it is wanted that a wall is looked for */
  reach: 2.5,
  /** …and from a portal's middle, for the wall it stands before */
  wallReach: 0.4,
  /** Metres kept clear of a wall's ends, and of a door */
  endClear: 0.1,
  doorClear: 0.3,
  /** Metres out from the wall kept clear of decor and obstacles, and where its navmesh edge is looked for */
  obstacleClear: 0.6,
  edgeOff: 0.35,
  /** Seconds to open, and to shut */
  openSecs: 0.6,
  closeSecs: 0.5,
} as const;

/** One passing through a portal: `in`, or `out` */
export type Passing = { portalKey: string; way: "in" | "out"; lying: boolean };

/** At least `min` metres from `at` */
type AwayFrom = { at: Geom.VectJson; min: number };

type WallFaceOpts = { reach?: number; width?: number; awayFrom?: AwayFrom };

export type WallFace = {
  /** Its nearest point on the wall's face */
  foot: Geom.VectJson;
  /** Unit vectors: along the face, and out of it */
  dir: Geom.VectJson;
  front: Geom.VectJson;
  dist: number;
  /** Where one steps in or out of a portal there, as `npc-portal` finds it */
  edge: Geom.VectJson;
};

type Portal = {
  /** Its instance */
  index: number;
  key: string;
  /** Its ends in the plan, `front` on the left from `a` to `b`, out of its wall */
  a: Geom.VectJson;
  b: Geom.VectJson;
  centre: Geom.VectJson;
  front: Geom.VectJson;
  length: number;
  height: number;
  /** Its room's, which it fades with */
  slot: number;
  /** How open, `0` to `1`, and what it is easing towards */
  open: number;
  target: number;
  seed: number;
  /** The portals it is linked to: in by one, out of another. Each lists the other */
  links: string[];
  /** Resolved once it is shut */
  shut: (() => void)[];
};

export type State = PortalResources & {
  /** Each portal by its index, for what is seen through it — see `service/portal-aperture` */
  apertures: Apertures;
  /** By decor key: every portal there is */
  byKey: Map<string, Portal>;
  /** By npc key: those passing through a portal, which nothing stops — see `npc-portal` */
  passing: Map<string, Passing>;
  /** By npc key: the portal each in a pocket went in by, or came to — see `npc-portal` */
  pocket: Map<string, string>;
  /** Shuts a portal, resolving once shut. A runtime one's decor is then removed */
  close(key: string): Promise<void>;
  /** The nearest place on each full wall within `reach`, given `width` clear of decor too. `null` after each wall looked at */
  facesNear(near: Geom.VectJson, opts?: WallFaceOpts): Generator<null | WallFace>;
  /** Whether one may go in by `from` and out of `to` */
  isLinked(from: string, to: string): boolean;
  /** Whether they are in the pocket of a portal since shut */
  isLost(npcKey: string): boolean;
  /** Whether a portal `half` wide each way of `at`, on a wall in `matrix`'s geomorph, meets no decor and stands before the navmesh */
  isPlaceClear(
    matrix: Geom.Mat,
    at: Geom.VectJson,
    along: Geom.VectJson,
    front: Geom.VectJson,
    half: number,
    awayFrom?: AwayFrom,
  ): boolean;
  /** In an open portal's pocket, where their light shines from: before its panel, so the room it is in stays lit */
  lightFrom(npcKey: string): null | { x: number; y: number; z: number };
  /** Links each of `keys` to every other */
  link(keys: string[]): void;
  /** The portals it is linked to, read off its decor */
  linksOf(key: string): string[];
  /** Opens a portal on `face`, else the nearest clear wall to `near`. Returns its key */
  make(opts: { near: Geom.VectJson; face?: null | WallFace; transient?: boolean }): string;
  nextKey(): string;
  /** Moves its clock on, and eases each portal opening or shutting */
  onTick(): void;
  /** Where a portal may open nearest `near`: a clear wall face within `reach`, else `null` */
  placeNear(near: Geom.VectJson, opts?: { reach?: number; awayFrom?: AwayFrom }): null | WallFace;
  /** Where a portal may open near `near`: the nearest clear place on each wall within `reach`, `null` after each wall looked at */
  placesNear(near: Geom.VectJson, opts?: { reach?: number; awayFrom?: AwayFrom }): Generator<null | WallFace>;
  /** Keeps the links, as a runtime portal's decor, and redraws */
  saveLinks(): void;
  /** Sets a portal's links in its decor's meta, unsaved */
  setLinks(key: string, links: string[]): void;
  /** Reads the portals off the decor, and writes them all */
  sync(): void;
  /** Unlinks each of `keys` from the others, else one of them from all */
  unlink(keys: string[]): void;
  /** The nearest face of a full wall within `reach` of `near`, with nothing between, fronting a room */
  wallFaceNear(near: Geom.VectJson, opts?: WallFaceOpts): null | WallFace;
};
