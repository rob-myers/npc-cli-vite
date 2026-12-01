import { useStateRef } from "@npc-cli/util";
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
          const moving = movingAgentsOf(w);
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
            const points = [[x, z], ...agent.corners.map(({ position: p }) => [p[0], p[2]])] as [number, number][];
            // biome-ignore format: succint
            polylines.set(`navpaths-corners:${npc.key}`, { points, color: cornersColor, discRadius: cornerRadius, width: cornerWidth });
            if (marked.has(npc.key)) continue;
            const [tx, , tz] = agent.targetPosition;
            polylines.set(`navpaths-dst:${npc.key}`, { points: [[tx, tz]], color: markColor, discRadius });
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
    // a pause holds the tick, so it looks again every so often, and at once on a pause or play
    const id = window.setInterval(() => w.disabled === true && state.sync(), pausedSyncMs);
    const sub = w.events.subscribe({
      next: (e) => void ((e.key === "disabled" || e.key === "enabled") && state.sync()),
    });
    state.sync();
    return () => {
      window.clearInterval(id);
      sub.unsubscribe();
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

/** Npcs whose agent has a target away from them, as a move gives, even one asked for whilst paused */
function movingAgentsOf(w: import("./World").State) {
  return Object.values(w.n ?? {}).flatMap((npc: Npc) => {
    const { agent } = npc;
    if (agent === null || agent.targetState === crowdApi.AgentTargetState.NONE) return [];
    const [x, , z] = agent.position;
    const [tx, , tz] = agent.targetPosition;
    return Math.hypot(tx - x, tz - z) > stillDist ? { npc, agent } : [];
  });
}

/** How often it looks again whilst paused */
const pausedSyncMs = 250;
/** Within this of their target, in metres, an agent is not moving */
const stillDist = 0.05;
const discRadius = 0.05;
const cornerRadius = 0.025;
/** A corners line's width, in metres */
const cornerWidth = 0.012;
const markColor = "#fbbf24";
const cornersColor = "dodgerblue";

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
