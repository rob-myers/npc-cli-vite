import { useStateRef } from "@npc-cli/util";
import { hashText } from "@npc-cli/util/legacy/generic";
import { useFrame } from "@react-three/fiber";
import { crowd as crowdApi } from "navcat/blocks";
import { useContext, useEffect } from "react";
import { getWorldStore } from "../service/storage";
import type { Polyline } from "./Debug";
import type { Label } from "./Labels";
import type { Npc } from "./npc";
import { WorldContext } from "./world-context";

/**
 * The paths navcat planned: each moving agent's corners, and marks, e.g. picks or a move's points.
 * Drawn whilst on, through Debug's polylines and `w.labels`. It is `w.debug.navpaths` — see `docs/navcat.md`
 */
export function Navpaths() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      drawn: { labels: [], polylines: [] },
      lastLabels: "",
      marks: new Map(),
      planned: new Set(),
      shown: getWorldStore(w.key).read().navpathsShown ?? false,

      addMark(group, mark) {
        state.marks.set(group, [...(state.marks.get(group) ?? []), mark]);
        state.sync();
      },
      clearMarks(group) {
        if (state.marks.delete(group) === true) state.sync();
      },
      refreshCorners(moving) {
        // a crowd update of no time plans paths requested whilst paused, moving no one
        if (w.client !== false || !w.nav?.navMesh) return;
        const planning = moving.some(({ agent }) => agent.targetState !== crowdApi.AgentTargetState.VALID);
        if (planning) crowdApi.update(w.npc.crowd, w.nav.navMesh, 0);
      },
      setMarks(group, marks) {
        if (marks.length === 0) state.marks.delete(group);
        else state.marks.set(group, marks);
        state.sync();
      },
      sync() {
        const on = state.shown;
        if (on === false && state.drawn.polylines.length === 0 && state.drawn.labels.length === 0) return;
        const polylines = new Map<string, Polyline>();
        const labels = new Map<string, Label>();
        if (on === true && w.n !== null) {
          const moving = movingAgentsOf(w, state.planned);
          if (w.disabled === true) state.refreshCorners(moving);
          /** Npcs a mark names, whose destination it already shows */
          const marked = new Set<string>();
          for (const [group, marks] of state.marks) {
            for (const [i, { x, y, text, npcKey }] of marks.entries()) {
              polylines.set(`navpaths-mark:${group}:${i}`, { points: [[x, y]], color: markColor, discRadius });
              labels.set(`navpaths-mark:${group}:${i}`, { x, y, text });
              if (npcKey !== undefined) marked.add(npcKey);
            }
          }
          for (const { npc, agent } of moving) {
            const [x, , z] = agent.position;
            const [tx, , tz] = agent.targetPosition;
            const points = [[x, z], ...agent.corners.map(({ position: p }) => [p[0], p[2]])] as [number, number][];
            // lines alone, no disc per corner, as each takes an instance of Debug's shared mesh
            // biome-ignore format: succint
            polylines.set(`navpaths-corners:${npc.key}`, { points, color: npcColor(npc.key, w.themeKey), discRadius: 0, width: cornerWidth[w.themeKey] });
            if (marked.has(npc.key)) continue;
            polylines.set(`navpaths-dst:${npc.key}`, {
              points: [[tx, tz]],
              color: npcColor(npc.key, w.themeKey),
              discRadius,
            });
            labels.set(`navpaths-dst:${npc.key}`, { x: tx, y: tz, text: npc.key });
          }
        }

        // polylines are cheap to write, so each sync writes them, unless there were and are none
        if (polylines.size > 0 || state.drawn.polylines.length > 0) {
          const gone = state.drawn.polylines.filter((key) => !polylines.has(key));
          w.debug?.setPolylines([...gone.map((key) => [key, null] as const), ...polylines]);
        }
        // labels cost a redraw, so only on a change
        const lastLabels = JSON.stringify([...labels]);
        if (lastLabels !== state.lastLabels) {
          state.lastLabels = lastLabels;
          w.labels?.remove(...state.drawn.labels.filter((key) => !labels.has(key)));
          for (const [key, label] of labels) w.labels?.add(key, label);
        }
        state.drawn = { labels: [...labels.keys()], polylines: [...polylines.keys()] };
        if (w.disabled === true) w.r3f?.invalidate();
      },
      toggle() {
        const shown = !state.shown;
        state.set({ shown });
        getWorldStore(w.key).patch({ navpathsShown: shown });
        state.sync();
      },
    }),
  );

  w.debug.navpaths = state;

  useEffect(() => {
    if (state.shown === false) return state.sync();
    // those walking already, bar a wasd key's: thereafter it hears of each move
    for (const npc of Object.values(w.n ?? {})) {
      if (w.e.hasPendingMove(npc) && npc.last.dst.meta?.wasd !== true) state.planned.add(npc.key);
    }
    // a pause holds the tick, so it looks again every so often, and at once on a pause or play
    const id = window.setInterval(() => w.disabled === true && state.sync(), pausedSyncMs);
    const sub = w.events.subscribe({
      next(e) {
        if (e.key === "move-requested") {
          // a wasd key's moves are never drawn
          if (e.meta?.wasd === true) state.planned.delete(e.npcKey);
          else state.planned.add(e.npcKey);
        } else if (e.key === "started-moving") {
          // a paused move walking on says only this, e.g. one `separate` paused
          if (w.n[e.npcKey]?.last.dst.meta?.wasd !== true) state.planned.add(e.npcKey);
        } else if (e.key === "stopped-moving") {
          state.planned.delete(e.npcKey);
        } else if (e.key === "removed-npcs") {
          for (const npcKey of e.npcKeys) state.planned.delete(npcKey);
        } else if (e.key === "disabled" || e.key === "enabled") {
          state.sync();
        }
      },
    });
    state.sync();
    return () => {
      window.clearInterval(id);
      sub.unsubscribe();
      state.planned.clear();
    };
  }, [state.shown]);

  // mounted only whilst on, so it costs no frame otherwise
  return state.shown === true ? <NavpathsLive /> : null;
}

/** Whilst playing, syncs each frame: corners each time, labels only on a change */
function NavpathsLive() {
  const w = useContext(WorldContext);
  useFrame(() => void (w.disabled !== true && w.debug.navpaths?.sync()));
  return null;
}

/** The npcs of `npcKeys` walking to a target, including one asked for whilst paused */
function movingAgentsOf(w: import("./World").State, npcKeys: Set<string>) {
  const moving: { npc: Npc; agent: NonNullable<Npc["agent"]> }[] = [];
  for (const npcKey of npcKeys) {
    const npc: undefined | Npc = w.n?.[npcKey];
    const agent = npc?.agent ?? null;
    if (npc === undefined || agent === null || agent.targetState === crowdApi.AgentTargetState.NONE) continue;
    const [x, , z] = agent.position;
    const [tx, , tz] = agent.targetPosition;
    if (Math.hypot(tx - x, tz - z) > stillDist) moving.push({ npc, agent });
  }
  return moving;
}

/** How often it looks again whilst paused */
const pausedSyncMs = 250;
/** Within this of their target, in metres, an agent is not moving */
const stillDist = 0.05;
const discRadius = 0.05;
/** A corners line's width, in metres: wider on a light floor */
const cornerWidth = { "dark-theme": 0.012, "light-theme": 0.024 } as const;
const markColor = "#fbbf24";
/** Their corners and destination: a hue from their key, spread by the golden angle, darker on a light floor */
function npcColor(npcKey: string, themeKey: keyof typeof cornerWidth) {
  return `hsl(${Math.round(((hashText(npcKey) >>> 0) * 137.508) % 360)}, 80%, ${themeKey === "dark-theme" ? 60 : 30}%)`;
}

/** A point on the floor, labelled */
export type NavpathsMark = {
  x: number;
  y: number;
  text: string;
  /** Whose destination it is, so theirs is not labelled twice */
  npcKey?: string;
};

export type State = {
  /** The polylines and labels it last drew, by key */
  drawn: { labels: string[]; polylines: string[] };
  /** The labels it last drew, so only a change redraws them */
  lastLabels: string;
  /** By group, e.g. a process group `tty-0:12` */
  marks: Map<string, NavpathsMark[]>;
  /** Npcs walking a planned path, i.e. moved via pointer not via keys, until it stops — see `move-requested` */
  planned: Set<string>;
  /** Whether it is on, saved */
  shown: boolean;
  addMark(group: string, mark: NavpathsMark): void;
  clearMarks(group: string): void;
  /** Plans the paths of `moving` agents given a target whilst paused, so their corners show */
  refreshCorners(moving: ReturnType<typeof movingAgentsOf>): void;
  /** Replaces a group's marks: none clears them */
  setMarks(group: string, marks: NavpathsMark[]): void;
  /** Draws what shows now: polylines each time, labels on a change */
  sync(): void;
  /** Turns it on or off, saved */
  toggle(): void;
};
