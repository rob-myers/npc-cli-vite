import { useStateRef } from "@npc-cli/util";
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
      traversing: new Set(),
      pocket: new Map(),

      close(key) {
        const portal = state.byKey.get(key);
        if (portal === undefined) throw Error(`no portal "${key}"`);
        portal.target = 0;
        return new Promise<void>((resolve) => portal.shut.push(resolve));
      },
      isLinked(from, to) {
        return state.byKey.get(from)?.links.includes(to) === true;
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
      make({ near, facing, transient = false }) {
        const { width, depth, height } = portalConfig;
        const face = state.wallFaceNear(near, { facing, width });
        if (face === null) throw Error(facing === undefined ? "no wall in reach" : "no wall in reach behind them");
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
        for (let i = 0; ; i++) if (!(`portal-${i}` in w.decor.byKey)) return `portal-${i}`;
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
          live = true;
          if (portal.open > 0 || portal.target > 0) continue;
          for (const resolve of portal.shut.splice(0)) resolve();
          if (portal.key in w.decor.runtime.byKey) removed.push(portal.key);
        }
        if (live) state.buffer.needsUpdate = true;
        if (removed.length > 0) w.decor.remove(...removed); // a map's own stays, shut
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
          state.apertures.sizesOf[index].set(height, slot, 0, 0);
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
      wallFaceNear(near, { facing, reach = portalConfig.reach, width = 0 } = {}) {
        const gmId = w.findGmIdContaining(near);
        if (typeof gmId !== "number") return null;
        const gm = w.gms[gmId];
        const { wallSegs, doorSegs } = w.gmsData.byKey[gm.key];
        const q = gm.inverseMatrix.transformPoint({ x: near.x, y: near.y });
        const toward = facing && gm.inverseMatrix.transformSansTranslate({ x: facing.x, y: facing.y });
        const margin = width / 2 + portalConfig.endClear;
        const clear = margin + portalConfig.doorClear;
        let [best, bestDist] = [null as null | WallFace, reach];

        for (const { seg, meta } of wallSegs) {
          if (meta.y !== undefined || meta.h !== undefined) continue; // not floor to ceiling
          const [u, v] = seg;
          const len = Math.hypot(v.x - u.x, v.y - u.y);
          if (len < 2 * margin) continue;
          const d = { x: (v.x - u.x) / len, y: (v.y - u.y) / len };
          const side = (q.x - u.x) * -d.y + (q.y - u.y) * d.x;
          if (Math.abs(side) >= bestDist || Math.abs(side) < 0.01) continue;
          const front = side > 0 ? { x: -d.y, y: d.x } : { x: d.y, y: -d.x };
          if (toward && front.x * toward.x + front.y * toward.y > -portalConfig.behindCos) continue;
          // nearest them along it, slid clear of any door
          const s0 = Math.max(margin, Math.min(len - margin, (q.x - u.x) * d.x + (q.y - u.y) * d.y));
          let foot = null as null | Geom.VectJson;
          for (let k = 0; foot === null && k * slideStep <= len; k++) {
            for (const s of k === 0 ? [s0] : [s0 + k * slideStep, s0 - k * slideStep]) {
              if (s < margin || s > len - margin) continue;
              const at = { x: u.x + d.x * s, y: u.y + d.y * s };
              if (doorSegs.every(({ seg: [da, db] }) => distToSeg(at, da, db) >= clear)) foot = at;
              if (foot !== null) break;
            }
          }
          if (foot === null) continue;
          const dist = Math.hypot(q.x - foot.x, q.y - foot.y);
          if (dist >= bestDist) continue;
          // nothing between, and a room before it, e.g. not a hull's outside
          const off = { x: foot.x + front.x * 0.01, y: foot.y + front.y * 0.01 };
          if (wallSegs.some((o) => o.seg !== seg && geomService.getLineSegsIntersection(q, off, ...o.seg) !== null))
            continue;
          const before = gm.matrix.transformPoint({ x: foot.x + front.x * 0.3, y: foot.y + front.y * 0.3 });
          if (w.findRoomContaining(before) === null) continue;
          // the way along it that leaves `front` on its left
          [best, bestDist] = [{ foot, dir: { x: front.y, y: -front.x }, front, dist }, dist];
        }
        if (best === null) return null;
        gm.matrix.transformPoint(best.foot);
        gm.matrix.transformSansTranslate(best.dir);
        gm.matrix.transformSansTranslate(best.front);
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

/** Metres a portal's place is slid along its wall, looking for one clear of doors */
const slideStep = 0.1;

const mid = (p: Geom.VectJson, q: Geom.VectJson) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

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
  /** Given who it opens behind, how square on to their way its wall faces: `cos` of at most 60° off */
  behindCos: 0.5,
  /** Seconds to open, and to shut */
  openSecs: 0.6,
  closeSecs: 0.5,
} as const;

type WallFace = {
  /** Its nearest point on the wall's face */
  foot: Geom.VectJson;
  /** Unit vectors: along the face, and out of it */
  dir: Geom.VectJson;
  front: Geom.VectJson;
  dist: number;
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
  /** Npcs walking through a portal, in or out, which nothing stops — see `npc-portal` */
  traversing: Set<string>;
  /** By npc key: the portal each in a pocket went in by, or came to — see `npc-portal` */
  pocket: Map<string, string>;
  /** Shuts a portal, resolving once shut. A runtime one's decor is then removed */
  close(key: string): Promise<void>;
  /** Whether one may go in by `from` and out of `to` */
  isLinked(from: string, to: string): boolean;
  /** Links each of `keys` to every other */
  link(keys: string[]): void;
  /** The portals it is linked to, read off its decor */
  linksOf(key: string): string[];
  /** Opens a portal on the wall nearest `near`, else behind them as seen `facing` them. Returns its key */
  make(opts: { near: Geom.VectJson; facing?: Geom.VectJson; transient?: boolean }): string;
  nextKey(): string;
  /** Moves its clock on, and eases each portal opening or shutting */
  onTick(): void;
  /** Keeps the links, as a runtime portal's decor, and redraws */
  saveLinks(): void;
  /** Sets a portal's links in its decor's meta, unsaved */
  setLinks(key: string, links: string[]): void;
  /** Reads the portals off the decor, and writes them all */
  sync(): void;
  /** Unlinks each of `keys` from the others, else one of them from all */
  unlink(keys: string[]): void;
  /** The nearest face of a full wall within `reach` of `near`, with nothing between, fronting a room */
  wallFaceNear(near: Geom.VectJson, opts?: { facing?: Geom.VectJson; reach?: number; width?: number }): null | WallFace;
};
