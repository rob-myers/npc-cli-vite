import { Menu } from "@base-ui/react/menu";
import { Switch } from "@base-ui/react/switch";
import type { WorldState } from "@npc-cli/ui__world";
import type { GraphEntry } from "@npc-cli/ui__world/scenario.schema";
import {
  deleteScenarioEntry,
  loadScenarioEntries,
  saveScenarioEntry,
  useScenarioGraphs,
} from "@npc-cli/ui__world/scenario-shared";
import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { cn, useStateRef } from "@npc-cli/util";
import { Mat, Vect } from "@npc-cli/util/geom";
import { Picker as BasePicker } from "@npc-cli/util/picker";
import {
  ArrowUUpLeftIcon,
  ArrowUUpRightIcon,
  CaretDownIcon,
  EyeIcon,
  EyeSlashIcon,
  FrameCornersIcon,
  SidebarSimpleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useContext, useEffect, useMemo, useRef } from "react";
import { DecorLayer } from "./DecorLayer";
import { DecorMenu, NumberInput } from "./DecorMenu";
import { DecorSidebar } from "./DecorSidebar";
import {
  canCollide,
  type DecorType,
  hasHeight,
  keysWithin,
  locateZoom,
  moved,
  newDef,
  nextKey,
  tiltedQuadHeight,
  withCollider,
  withHeight,
} from "./decor-edit";
import { GraphLayer } from "./GraphLayer";
import { GraphSidebar } from "./GraphSidebar";
import { addedEdge, copiedGraph, type GraphTarget, newGraph, type Pt, snapped } from "./graph-edit";
import { DecorHistory, mergeKey } from "./history";
import { NavMap2d, type NavMap2dApi } from "./NavMap2d";
import { SpawnErrorTip } from "./SpawnErrorTip";
import { SpotCard, SpotKeyField } from "./SpotCard";
import { SpotsLayer } from "./SpotsLayer";
import { type DecoratorUiMeta, type NavMapLayer, sidebarTabs } from "./schema";
import { nearestSpot, parseSpotPick, type SpotPick, spotPointOf, spotWorldPoint, useSpots } from "./use-spots";

/** The map pane, once there is a World */
export function Editor(props: { w: WorldState; meta: DecoratorUiMeta }) {
  const { w, meta } = props;
  const map = useRef<NavMap2dApi>(null);
  /** This map's graphs, as their files have them, and every other map's */
  const { here: graphs, others: otherGraphs } = useScenarioGraphs(w.mapKey);
  /** At least the tabs' width, whatever was saved */
  const sidebarWidth = Math.max(minSidebarWidth, meta.sidebarWidth);
  const { uiStoreApi } = useContext(UiContext);
  /** Chooses a spot found by key, and centres the map on it, clear of the sidebar */
  const findSpot = (pick: SpotPick, at: Geom.VectJson) => {
    state.chooseSpot(pick);
    map.current?.centreOn(at.x, at.y, locateZoom, sidebarOffset());
  };
  /** Chooses a spot, and glides the map just far enough to show it, if the sidebar covers it or it is off screen */
  const revealSpot = (pick: null | SpotPick) => {
    state.chooseSpot(pick);
    const file = pick === null ? undefined : spots?.[w.gms[pick.gmId]?.key];
    const shown = state.mapEl?.getBoundingClientRect();
    if (pick === null || file === undefined || shown === undefined) return;
    const at = spotWorldPoint(w, file, pick);
    const p = map.current?.toClient(at.x, at.y);
    if (p == null) return;
    const m = revealMarginPx;
    // choosing a spot opens the sidebar, so it is kept clear of where the sidebar will be
    const [left, right, top, bottom] = [
      shown.left + sidebarWidth + m,
      shown.right - m,
      shown.top + m,
      shown.bottom - m,
    ];
    /** Where on screen it should end up: no further than needed */
    const to = { x: Math.min(Math.max(p.x, left), right), y: Math.min(Math.max(p.y, top), bottom) };
    if (to.x === p.x && to.y === p.y) return;
    const centre = { x: shown.left + shown.width / 2, y: shown.top + shown.height / 2 };
    map.current?.centreOn(at.x, at.y, 0, { x: to.x - centre.x, y: to.y - centre.y });
  };
  /** On screen, the centre of the map left clear by the sidebar, from the map's own centre. A chosen spot opens it */
  const sidebarOffset = () => ({ x: sidebarWidth / 2, y: 0 });

  const state = useStateRef(
    (): State => ({
      selected: [],
      history: new DecorHistory(w, {
        get: (key) => state.graphOf(key),
        set: (key, graph) => state.writeGraph(key, graph),
      }),
      tool: "select",
      spawning: null,
      spawnError: null,
      /** For the point and quad tools */
      img: undefined,
      tilt: true,
      /** For the point and quad tools: `undefined` is their default */
      y3d: undefined,
      menuOpen: false,
      /** `performance.now()` before which no context menu opens: `Infinity` whilst a press is under way */
      menuBlockedUntil: 0,
      spot: null,
      mapEl: null,
      graph: null,
      graphDraft: null,
      graphError: null,
      graphTarget: null,
      graphConnect: null,

      select(keys) {
        state.selected = keys.filter((key) => key in w.decor.runtime.byKey);
        state.update();
      },
      commit(defs, merge) {
        state.history.mark(merge);
        for (const def of defs) w.decor.create(def);
        w.view.forceUpdate();
      },
      remove(keys) {
        if (keys.length === 0) return;
        state.history.mark();
        w.decor.remove(...keys);
        state.select([]);
      },
      rename(key, next) {
        state.history.mark();
        if (w.decor.rename(key, next) === false) return state.history.past.pop();
        state.select(state.selected.map((k) => (k === key ? next : k)));
      },
      undo() {
        state.history.undo() && state.select(state.selected);
      },
      redo() {
        state.history.redo() && state.select(state.selected);
      },
      selectedWithHeight() {
        return state.selected
          .map((key) => w.decor.runtime.defByKey[key])
          .filter((d) => d !== undefined && hasHeight(d));
      },
      toggleCollider(key) {
        const def = w.decor.runtime.defByKey[key];
        if (def === undefined || canCollide(def) === false) return;
        state.commit([withCollider(def, def.meta?.collider !== true)]);
      },
      heightShown() {
        return state.tool === "point" || state.tool === "quad" || state.selectedWithHeight().length > 0;
      },
      heightValue() {
        if (state.tool !== "select") return state.y3d;
        const ys = new Set(state.selectedWithHeight().map((def) => def.y3d)); // the selection's, when they agree
        return ys.size === 1 ? [...ys][0] : undefined;
      },
      setSidebar(patch) {
        uiStoreApi.setUiMeta(meta.id, (draft) => void Object.assign(draft as DecoratorUiMeta, patch));
      },
      onSidebarResizeStart(e) {
        e.stopPropagation();
        e.preventDefault(); // else the drag selects text across the list
        const startX = e.clientX;
        const startWidth = meta.sidebarOpen ? sidebarWidth : 0;
        const onMove = (ev: MouseEvent) => {
          const width = startWidth + ev.clientX - startX;
          // dragged in past its narrowest it closes; dragged out again it opens, at that width
          if (width < minSidebarWidth / 2) meta.sidebarOpen && state.setSidebar({ sidebarOpen: false });
          else state.setSidebar({ sidebarOpen: true, sidebarWidth: Math.max(minSidebarWidth, width) });
        };
        const onUp = () => {
          document.body.style.userSelect = "";
          window.removeEventListener("mousemove", onMove);
          window.removeEventListener("mouseup", onUp);
        };
        document.body.style.userSelect = "none";
        window.addEventListener("mousemove", onMove);
        window.addEventListener("mouseup", onUp);
      },
      onPressing(pressing) {
        // some platforms raise a ctrl or right click's menu after `pointerup`
        state.menuBlockedUntil = pressing ? Number.POSITIVE_INFINITY : performance.now() + menuAfterUpMs;
      },
      isMenuBlocked() {
        return performance.now() < state.menuBlockedUntil;
      },
      doableAt(at) {
        const r = doableReach;
        const dist = (d: Geomorph.DecorPoint) => Math.hypot(d.x - at.x, d.y - at.y);
        const [near] = w.decor
          .queryRect({ x: at.x - r, y: at.y - r, width: 2 * r, height: 2 * r })
          .filter((d): d is Geomorph.DecorPoint => d.type === "point" && typeof d.meta.do === "string" && dist(d) <= r)
          .sort((a, b) => dist(a) - dist(b));
        if (near !== undefined) return { x: near.x, y: near.y, meta: near.meta };
        const gmId = w.findGmIdContaining(at);
        if (gmId === null) return null;
        const gm = w.gms[gmId];
        const local = gm.inverseMatrix.transformPoint({ ...at });
        const obstacleId = gm.obstacles.findIndex(
          (o) => o.meta.decorIds && o.origPoly.clone().applyMatrix(tmpMat.setMatrixValue(o.transform)).contains(local),
        );
        // the World takes its free point nearest `at`
        return obstacleId === -1
          ? null
          : { ...at, meta: { ...gm.obstacles[obstacleId].meta, obstacle: true, gmId, obstacleId } };
      },
      async spawnNpc(npcKey, at) {
        try {
          await w.npc.spawn({ npcKey, at: state.doableAt(at) ?? at });
          w.view.forceUpdate();
          if (meta.npcKeys.includes(npcKey) === false) state.setNpcKeys([...meta.npcKeys, npcKey]);
          state.set({ spawning: null, spawnError: null });
        } catch (e) {
          state.set({ spawnError: { message: e instanceof Error ? e.message : String(e), at } });
        }
      },
      onMapClick(at) {
        if (state.menuOpen) return; // a long press let go
        if (state.graphConnect !== null) return state.set({ graphConnect: null });
        if (state.spawning !== null) return void state.spawnNpc(state.spawning, at);
        if (state.tool === "select") return state.select([]);
        state.add(state.tool, at);
      },
      add(type, at) {
        const def = newDef(w, type, nextKey(w, type), at, { img: state.img, tilt: state.tilt, y3d: state.y3d });
        state.commit([def]);
        state.select([def.key]);
      },
      setHeight(y3d, stepped) {
        const defs = state.selectedWithHeight();
        if (state.tool === "select" && defs.length > 0) {
          state.commit(
            defs.map((def) => withHeight(def, y3d)),
            mergeKey(stepped === true, state.selected, "y3d"),
          );
        } else {
          state.set({ y3d });
        }
      },
      onKeyDown(e) {
        const el = e.target as HTMLElement;
        // the menu is portalled, yet its keys bubble here through React
        if (["INPUT", "SELECT", "TEXTAREA"].includes(el.tagName) || el.closest('[role="menu"]') !== null) return;
        const toolKey = e.metaKey || e.ctrlKey || e.altKey ? undefined : toolByKey[e.key.toLowerCase()];
        if (toolKey !== undefined) return state.set({ tool: toolKey });
        const nudge = e.shiftKey ? 0.5 : 0.1;
        const arrows: Record<string, [number, number]> = {
          ArrowLeft: [-nudge, 0],
          ArrowRight: [nudge, 0],
          ArrowUp: [0, -nudge],
          ArrowDown: [0, nudge],
        };
        if (e.key in arrows) {
          e.preventDefault();
          const [dx, dy] = arrows[e.key];
          state.commit(state.selected.map((key) => moved(w.decor.runtime.defByKey[key], dx, dy)));
        } else if (e.key === "Delete" || e.key === "Backspace") {
          state.remove(state.selected);
        } else if ((e.key === "z" || e.key === "Z") && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          e.shiftKey ? state.redo() : state.undo();
        } else if (e.key === "y" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          state.redo();
        } else if (e.key === "Escape") {
          if (state.graphConnect !== null) state.set({ graphConnect: null });
          else if (state.spawning !== null) state.set({ spawning: null, spawnError: null });
          else state.tool === "select" ? state.select([]) : state.set({ tool: "select" });
        } else if (e.key === "a" && (e.metaKey || e.ctrlKey)) {
          e.preventDefault();
          state.select(Object.keys(w.decor.runtime.byKey));
        }
      },

      chooseGraph(key) {
        const nodes = graphs[key]?.nodes ?? [];
        state.set({ graph: key, graphError: null, graphTarget: null, graphConnect: null });
        state.setSidebar({ sidebarTab: "graph" });
        if (nodes.length === 0) return; // e.g. new, so not yet loaded
        const { x, y } = Vect.average(nodes.map(({ at: [x, y] }) => ({ x, y })));
        map.current?.centreOn(x, y, locateZoom, sidebarOffset());
      },
      async copyGraph(src) {
        const c = state.viewCentre();
        if (c === null) return;
        const from = Vect.average(src.nodes.map(({ at: [x, y] }) => ({ x, y })));
        const to: Record<string, Pt> = {};
        const off: string[] = [];
        for (const { id, at } of src.nodes) {
          const moved = { x: at[0] - from.x + c.x, y: at[1] - from.y + c.y };
          const onMesh = snapped(w, moved);
          if (onMesh === null) off.push(id);
          to[id] = onMesh ?? [moved.x, moved.y];
        }
        const keys = await loadScenarioEntries();
        const slug = src.key.slice("graph/".length);
        let [key, n] = [`graph/${slug}`, 1];
        while (key in keys) key = `graph/${slug}-${++n}`;
        state.chooseGraph(key);
        state.saveGraph(copiedGraph(src, key, w.mapKey, to));
        if (off.length > 0) state.set({ graphError: `off the navmesh: ${off.join(" ")}. Drag them on` });
      },
      connectGraph(to) {
        const [graph, from] = [state.graphOf(state.graph), state.graphConnect];
        state.set({ graphConnect: null });
        if (graph !== null && from !== null) state.saveGraph(addedEdge(graph, from, to));
      },
      deleteGraph(key) {
        state.history.markGraph(key);
        state.writeGraph(key, null);
      },
      graphOf(key) {
        if (key === null) return null;
        return state.graphDraft?.key === key ? state.graphDraft.graph : (graphs[key] ?? null);
      },
      async newGraph() {
        const c = state.viewCentre();
        if (c === null) return;
        const [a, b] = [snapped(w, { x: c.x - 1, y: c.y }), snapped(w, { x: c.x + 1, y: c.y })];
        if (a === null || b === null) return state.set({ graphError: "no navmesh at the map's centre" });
        const keys = await loadScenarioEntries();
        let n = 0;
        while (`graph/graph-${n}` in keys) n++;
        const next = newGraph(`graph/graph-${n}`, w.mapKey, a, b);
        state.chooseGraph(next.key);
        state.saveGraph(next);
      },
      viewCentre() {
        const view = map.current?.getViewRect();
        const shownWidth = state.mapEl?.getBoundingClientRect().width;
        if (view === undefined || shownWidth === undefined) return null;
        const clear = meta.sidebarOpen ? sidebarWidth / shownWidth : 0;
        return { x: view.x + view.width * (0.5 + clear / 2), y: view.y + view.height / 2 };
      },
      saveGraph(next) {
        if (next === state.graphOf(next.key)) return; // e.g. an edge from a node to itself
        state.history.markGraph(next.key);
        state.writeGraph(next.key, next);
      },
      writeGraph(key, graph) {
        const failed = (e: unknown) => state.set({ graphDraft: null, graphError: String(e) });
        if (graph === null) {
          state.set({ graphDraft: { key, graph }, graphError: null });
          if (state.graph === key) state.set({ graph: null, graphTarget: null, graphConnect: null });
          return void deleteScenarioEntry(key).catch(failed);
        }
        // shown, e.g. one an undo brings back
        state.set({ graph: key, graphDraft: { key, graph }, graphError: null });
        saveScenarioEntry(graph).catch(failed);
      },
      chooseSpot(pick) {
        state.set({ spot: pick });
        if (pick !== null) state.setSidebar({ sidebarTab: "spot", sidebarOpen: true });
      },
      setNpcKeys(npcKeys) {
        uiStoreApi.setUiMeta(meta.id, (draft) => void ((draft as DecoratorUiMeta).npcKeys = npcKeys));
      },
      toggleLayer(layer) {
        uiStoreApi.setUiMeta(meta.id, (draft) => {
          const { show } = draft as DecoratorUiMeta;
          show[layer] = !show[layer];
        });
      },
    }),
    { deps: [w, meta.npcKeys, meta.sidebarWidth, meta.sidebarOpen, graphs], reset: { history: false } },
  );

  /** Fetched for the spots layer, and for a chosen graph's nodes on spots */
  const spots = useSpots(w, meta.show.spots || state.graph !== null);
  // a reload has the saved graph, so its draft may go
  useEffect(() => void (state.graphDraft = null), [graphs]);
  /** The chosen graph, as edited */
  const graph = state.graphOf(state.graph);
  /** Each node's point: its spot's once found, else its own */
  const pointOf = useMemo(
    () =>
      new Map(
        (graph?.nodes ?? []).map((n): [string, Pt] => {
          const at = n.spot === undefined ? null : spotPointOf(n.spot, w, spots);
          return [n.id, at === null ? n.at : [at.x, at.y]];
        }),
      ),
    [graph, spots, w],
  );

  /** Whoever is in the World, then those shown who are not, to spawn again */
  const npcKeys = [...new Set([...Object.keys(w.n ?? {}), ...meta.npcKeys])];

  /** The latest, for the World's events */
  const reveal = useRef(revealSpot);
  reveal.current = revealSpot;
  const spotsNow = useRef(spots);
  spotsNow.current = spots;

  useEffect(() => {
    // what the map is drawn from changes under it
    const sub = w.events.subscribe({
      next(e) {
        // `create` removes first: only drop what is still gone once its re-create has landed
        if (e.key === "decor-removed") queueMicrotask(() => state.select(state.selected));
        if (redrawOn.has(e.key)) state.update();
        // a spot pressed on the World's overlay: followed here, never the other way
        if (e.key === "spot-chosen") {
          const pick = parseSpotPick(e.spotKey, w, spotsNow.current);
          if (pick === null || (pick.gmId === state.spot?.gmId && pick.id === state.spot?.id)) return;
          reveal.current(pick);
          w.hud?.say("decorator selected");
        }
      },
    });
    return () => sub.unsubscribe();
  }, [w]);

  return (
    <div
      className="size-full flex flex-col bg-zinc-950 text-zinc-300 text-xs outline-none"
      tabIndex={0}
      onKeyDown={state.onKeyDown}
    >
      <SpawnErrorTip
        error={state.spawnError}
        container={state.mapEl}
        toClient={(x, y) => map.current?.toClient(x, y)}
        onClose={() => state.set({ spawnError: null })}
      />
      {/* one line, whatever the tools show: it scrolls sideways rather than wrapping */}
      <div className="flex items-center gap-1 px-2 py-1 border-b border-zinc-800 overflow-x-auto scrollbar-thin whitespace-nowrap select-none *:shrink-0">
        <span className="text-zinc-500 pr-2">
          {meta.worldKey} · {w.mapKey}
        </span>
        {/* the tool: select, or add one of a type where the map is clicked */}
        <Picker
          title={
            state.tool === "select"
              ? "tool: select (V, Esc), or add a point (P), rect (R), circle (C) or quad (Q)"
              : "click to create"
          }
          value={state.tool}
          options={tools}
          // fixed, as each select here is: the bar keeps still as what is chosen changes
          className={cn("w-18 justify-between", state.tool !== "select" && "border-zinc-400 text-zinc-100")}
          onChange={(tool) => state.set({ tool })}
        />
        {(state.tool === "point" || state.tool === "quad") && (
          <Picker
            value={state.img ?? ""}
            options={[
              ...(state.tool === "point" ? [{ value: "", label: "no image" }] : []),
              ...Object.keys(w.sheets?.decor ?? {}),
            ]}
            className="w-32 justify-between"
            onChange={(img) => state.set({ img: img === "" ? undefined : img })}
          />
        )}
        {state.tool === "quad" && (
          <label className="flex items-center gap-1 cursor-pointer">
            <input
              type="checkbox"
              checked={state.tilt}
              onChange={(e) => state.set({ tilt: e.currentTarget.checked })}
            />
            tilt
          </label>
        )}
        {state.heightShown() && (
          <label className="flex items-stretch" title="height off the floor (m)">
            <span className="grid place-items-center px-1.5 rounded-l border border-r-0 border-zinc-700 bg-zinc-900 text-zinc-500">
              h
            </span>
            <NumberInput
              className="rounded-l-none"
              value={state.heightValue()}
              placeholder={state.tool === "quad" && state.tilt ? String(tiltedQuadHeight) : "0"}
              onCommit={state.setHeight}
            />
          </label>
        )}
        <NpcsMenu
          npcKeys={npcKeys}
          spawned={Object.keys(w.n ?? {})}
          shown={meta.npcKeys}
          spawning={state.spawning}
          onOpen={state.update}
          onSpawning={(spawning) => state.set({ spawning, spawnError: null })}
          onShown={state.setNpcKeys}
          onLocate={(npcKey) => {
            const npc = w.n?.[npcKey];
            if (npc === undefined) return;
            if (meta.npcKeys.includes(npcKey) === false) state.setNpcKeys([...meta.npcKeys, npcKey]);
            map.current?.centreOn(npc.position.x, npc.position.z, locateZoom);
          }}
        />
        <span className="w-px h-4 mx-1 bg-zinc-800" />
        <ToolButton icon={ArrowUUpLeftIcon} title="undo (cmd-Z)" active={false} onClick={state.undo} />
        <ToolButton icon={ArrowUUpRightIcon} title="redo (shift-cmd-Z)" active={false} onClick={state.redo} />
        <ToolButton
          icon={FrameCornersIcon}
          title="reset the view"
          active={false}
          onClick={() => map.current?.reset()}
        />
        <span className="w-px h-4 mx-1 bg-zinc-800" />
        {layers.map((layer) => (
          <button
            key={layer}
            type="button"
            className={cn(
              "px-2 py-0.5 rounded border cursor-pointer",
              meta.show[layer] ? "border-zinc-500 text-zinc-200 bg-zinc-800" : "border-zinc-800 text-zinc-500",
            )}
            onClick={() => state.toggleLayer(layer)}
          >
            {layer}
          </button>
        ))}
      </div>

      <div ref={(el) => void (state.mapEl = el)} className="relative flex-1 min-h-0 flex">
        {meta.sidebarOpen && (
          // over the map: smoked glass, the map behind blurred and greyed
          <div
            className="absolute inset-y-0 left-0 z-10 flex flex-col bg-(--deco-glass) text-zinc-300 backdrop-blur-sm backdrop-saturate-0"
            style={{ width: sidebarWidth }}
          >
            <div className="shrink-0 flex items-center gap-1 m-1.5">
              {/* a segmented control: the chosen tab a raised pill */}
              <div className="flex-1 flex gap-0.5 p-0.5 rounded-md bg-(--deco-glass-track)">
                {sidebarTabs.map((tab) => (
                  <button
                    key={tab}
                    type="button"
                    className={cn(
                      "flex-1 px-2 py-0.5 rounded text-[10px] font-semibold uppercase tracking-wider cursor-pointer",
                      meta.sidebarTab === tab
                        ? "bg-zinc-950 text-zinc-100 shadow-sm"
                        : "text-zinc-500 hover:text-zinc-300",
                    )}
                    onClick={() => state.setSidebar({ sidebarTab: tab })}
                  >
                    {tab}
                  </button>
                ))}
              </div>
              <button
                type="button"
                title="hide the inspector"
                className="p-1 rounded text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 cursor-pointer"
                onClick={() => state.setSidebar({ sidebarOpen: false })}
              >
                <XIcon className="size-3.5" />
              </button>
            </div>
            {meta.sidebarTab === "decor" && (
              <div className="flex-1 min-h-0 flex">
                <DecorSidebar
                  key={w.mapKey} // remade per map: its arrangement is that map's
                  w={w}
                  selected={state.selected}
                  onSelect={state.select}
                  onRename={state.rename}
                  onToggleCollider={state.toggleCollider}
                  onLocate={(key) => {
                    const d = w.decor.runtime.byKey[key];
                    if (d === undefined) return;
                    const { x, y } = d.type === "point" ? d : d.center;
                    map.current?.centreOn(x, y, locateZoom);
                  }}
                />
              </div>
            )}
            {meta.sidebarTab === "spot" &&
              (meta.show.spots === false ? (
                <SidebarHint>
                  <label className="flex cursor-pointer items-center gap-2">
                    turn on the spots layer
                    <Switch.Root
                      checked={meta.show.spots}
                      onCheckedChange={() => state.toggleLayer("spots")}
                      className="flex h-4 w-7 shrink-0 cursor-pointer rounded-full bg-zinc-700 p-0.5 data-checked:bg-zinc-400"
                    >
                      <Switch.Thumb className="size-3 rounded-full bg-zinc-200 transition-transform data-checked:translate-x-3" />
                    </Switch.Root>
                  </label>
                </SidebarHint>
              ) : state.spot === null || spots?.[w.gms[state.spot.gmId]?.key] === undefined ? (
                <>
                  <div className="shrink-0 flex px-3 pt-3">
                    <SpotKeyField w={w} byGmKey={spots} onFind={findSpot} />
                  </div>
                  <SidebarHint>press a spot on the map, or enter its key</SidebarHint>
                </>
              ) : (
                <SpotCard
                  w={w}
                  file={spots[w.gms[state.spot.gmId].key]}
                  byGmKey={spots}
                  onFind={findSpot}
                  pick={state.spot}
                  onChoose={revealSpot}
                  onLocate={({ x, y }) => map.current?.centreOn(x, y, locateZoom)}
                />
              ))}
            {meta.sidebarTab === "graph" && (
              <GraphSidebar
                graphs={graphs}
                others={otherGraphs}
                chosen={graph}
                target={state.graphTarget}
                editable={graphsEditable}
                error={state.graphError}
                onChoose={state.chooseGraph}
                onNew={state.newGraph}
                onCopy={state.copyGraph}
                onDelete={state.deleteGraph}
                onCommit={state.saveGraph}
                onTarget={(graphTarget) => state.set({ graphTarget })}
              />
            )}
          </div>
        )}
        {meta.sidebarOpen === false && (
          <div className="absolute top-1.5 left-1.5 z-10">
            <ToolButton
              icon={SidebarSimpleIcon}
              title="show the inspector"
              active={false}
              onClick={() => state.setSidebar({ sidebarOpen: true })}
            />
          </div>
        )}
        {/* drag the list's edge to resize it — in past its narrowest to close it, and out again to open */}
        <div
          className="absolute inset-y-0 z-10 w-1.5 -ml-0.5 cursor-col-resize hover:bg-zinc-700/60 select-none"
          style={{ left: meta.sidebarOpen ? sidebarWidth : 0 }}
          onMouseDown={state.onSidebarResizeStart}
        />
        <DecorMenu
          w={w}
          newDefOpts={{ img: state.img, tilt: state.tilt, y3d: state.y3d }}
          isBlocked={state.isMenuBlocked}
          onOpenChange={(menuOpen) => void (state.menuOpen = menuOpen)}
          onAdd={state.add}
          onTarget={(key) => state.selected.includes(key) || state.select([key])}
          onCommit={(def, merge) => state.commit([def], merge)}
          onRemove={(key) => state.remove([key])}
          graph={graphsEditable ? graph : null}
          onGraphCommit={state.saveGraph}
          onGraphConnect={(graphConnect) => state.set({ graphConnect })}
          spotNear={(at) => nearestSpot(w, spots, at, spotNearDist)}
        >
          <NavMap2d
            key={w.mapKey} // remade per map: it reads where that map was left, and saves there
            apiRef={map}
            w={w}
            show={meta.show}
            npcKeys={meta.npcKeys}
            onNpcDrop={state.spawnNpc}
            onNpcClick={(_npcKey, clientX, clientY) => {
              // the spot under them, which their mark covers
              const key = document
                .elementsFromPoint(clientX, clientY)
                .find((el) => el.closest("[data-spot]") !== null)
                ?.closest("[data-spot]")
                ?.getAttribute("data-spot");
              const pick = key == null ? null : parseSpotPick(key, w, spots);
              if (pick !== null) revealSpot(pick);
            }}
            cursor={state.tool === "select" && state.spawning === null ? undefined : "crosshair"}
            onClick={state.onMapClick}
            onMarquee={(rect, e) =>
              state.select(e.shiftKey ? [...new Set([...state.selected, ...keysWithin(w, rect)])] : keysWithin(w, rect))
            }
          >
            {graph !== null && (
              <GraphLayer
                w={w}
                graph={graph}
                pointOf={pointOf}
                editable={graphsEditable}
                selected={state.graphTarget}
                connecting={state.graphConnect}
                onCommit={state.saveGraph}
                onSelect={(graphTarget) => {
                  state.set({ graphTarget, graphConnect: null });
                  state.setSidebar({ sidebarTab: "graph" });
                }}
                onConnect={state.connectGraph}
                onPressing={state.onPressing}
              />
            )}
            {meta.show.spots && spots !== undefined && (
              <SpotsLayer w={w} byGmKey={spots} chosen={state.spot} onChoose={revealSpot} />
            )}
            <DecorLayer
              w={w}
              selected={state.selected}
              showStatic={meta.show.static}
              onSelect={state.select}
              onCommit={state.commit}
              onPressing={state.onPressing}
            />
          </NavMap2d>
        </DecorMenu>
      </div>
    </div>
  );
}

function ToolButton(props: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  active: boolean;
  onClick(): void;
}) {
  return (
    <button
      type="button"
      title={props.title}
      className={cn(
        "grid place-items-center size-6 rounded border cursor-pointer",
        props.active ? "border-zinc-400 text-zinc-100 bg-zinc-700" : "border-zinc-800 text-zinc-500 hover:bg-zinc-800",
      )}
      onClick={props.onClick}
    >
      <props.icon className="size-3.5" />
    </button>
  );
}

/**
 * Whoever is in the World, and whoever the map shows. A name in the World centres on them, staying open, else arms a spawn
 * where the map is next clicked. The eye beside it says whether they are drawn on the map
 */
function NpcsMenu(props: {
  npcKeys: string[];
  /** Those in the World: the rest are grey */
  spawned: string[];
  /** Those drawn on the map */
  shown: string[];
  spawning: null | string;
  onOpen(): void;
  onSpawning(npcKey: null | string): void;
  onShown(npcKeys: string[]): void;
  /** Centres the map on one in the World, showing them */
  onLocate(npcKey: string): void;
}) {
  const { npcKeys, spawned, shown, spawning } = props;
  return (
    <Menu.Root onOpenChange={(open) => open && props.onOpen()}>
      <Menu.Trigger
        title={
          spawning === null
            ? "npcs: click one to centre on them, or one not in the World, then the map, to put them there. Drag them on the map"
            : `click the map to put ${spawning} there (Esc cancels)`
        }
        className={cn(
          // fixed, as each select in the bar is
          "flex items-center justify-between gap-1 w-16 px-1 py-0.5 rounded border border-zinc-800 bg-zinc-900",
          "outline-none cursor-pointer hover:bg-zinc-800",
          spawning !== null && "border-yellow-400 text-yellow-200",
        )}
      >
        npcs
        <CaretDownIcon className="size-3 shrink-0 text-zinc-500" />
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Positioner className="z-50" sideOffset={4} align="start">
          {/* `decorator`: portalled out of the root, whose theme it must still take */}
          <Menu.Popup className="decorator bg-zinc-800 border border-zinc-700 rounded shadow-lg py-1 max-h-60 overflow-auto text-xs outline-none">
            {npcKeys.length === 0 && <div className="px-3 py-1 text-zinc-500">no npcs</div>}
            {npcKeys.map((npcKey) => {
              const isShown = shown.includes(npcKey);
              const EyeOrNot = isShown ? EyeIcon : EyeSlashIcon;
              return (
                <div key={npcKey} className="flex items-stretch">
                  <Menu.Item
                    className={cn(
                      "flex-1 px-3 py-1 cursor-pointer outline-none data-highlighted:bg-zinc-700",
                      spawned.includes(npcKey) ? "text-zinc-100" : "text-zinc-500",
                      spawning === npcKey && "text-yellow-200",
                    )}
                    // centring leaves it open, so another can be found
                    closeOnClick={spawned.includes(npcKey) === false}
                    onClick={() =>
                      spawned.includes(npcKey)
                        ? props.onLocate(npcKey)
                        : props.onSpawning(spawning === npcKey ? null : npcKey)
                    }
                  >
                    {npcKey}
                  </Menu.Item>
                  <Menu.Item
                    closeOnClick={false}
                    title={isShown ? "hide on the map" : "show on the map"}
                    className="grid place-items-center px-2 cursor-pointer outline-none data-highlighted:bg-zinc-700"
                    onClick={() => props.onShown(isShown ? shown.filter((x) => x !== npcKey) : [...shown, npcKey])}
                  >
                    <EyeOrNot className={cn("size-3.5", isShown ? "text-zinc-200" : "text-zinc-500")} />
                  </Menu.Item>
                </div>
              );
            })}
          </Menu.Popup>
        </Menu.Positioner>
      </Menu.Portal>
    </Menu.Root>
  );
}

type State = {
  selected: string[];
  history: DecorHistory;
  tool: "select" | DecorType;
  /** The npc who goes where the map is next clicked */
  spawning: null | string;
  /** Why the last spawn failed, and where: shown there */
  spawnError: null | { message: string; at: Geom.VectJson };
  /** A doable decor point near `at`, else a doable obstacle under it, as a point the World spawns onto */
  doableAt(at: Geom.VectJson): null | MaybeMeta<Geom.VectJson>;
  /** Spawns them there, or respawns them: onto a doable there, doing it */
  spawnNpc(npcKey: string, at: Geom.VectJson): Promise<void>;
  img: string | undefined;
  tilt: boolean;
  y3d: number | undefined;
  /** Sets or clears a rect or circle's `meta.collider`, undoably */
  toggleCollider(key: string): void;
  menuOpen: boolean;
  menuBlockedUntil: number;
  onPressing(pressing: boolean): void;
  isMenuBlocked(): boolean;
  select(keys: string[]): void;
  /** Each def replaces its decor, which the World persists; every edit is undoable */
  commit(defs: Geomorph.DecorDef[], merge?: string): void;
  remove(keys: string[]): void;
  rename(key: string, next: string): void;
  undo(): void;
  redo(): void;
  setSidebar(patch: Partial<Pick<DecoratorUiMeta, "sidebarWidth" | "sidebarOpen" | "sidebarTab">>): void;
  onSidebarResizeStart(e: React.MouseEvent): void;
  onMapClick(at: Geom.VectJson): void;
  add(type: DecorType, at: Geom.VectJson): void;
  /** The selection's height, else the tools' */
  setHeight(y3d: number | undefined, stepped?: boolean): void;
  selectedWithHeight(): HeightDef[];
  heightShown(): boolean;
  heightValue(): number | undefined;
  onKeyDown(e: React.KeyboardEvent): void;
  /** The spot shown in the sidebar, and on the map what it sees */
  spot: null | SpotPick;
  /** The map's own area, under the sidebar */
  mapEl: null | HTMLDivElement;
  chooseSpot(pick: null | SpotPick): void;
  /** The graph chosen in the graph tab, drawn on the map, by key */
  graph: null | string;
  /** A graph as last edited, `null` if removed, until a reload has it */
  graphDraft: null | { key: string; graph: null | GraphEntry };
  graphError: null | string;
  /** What of the chosen graph the sidebar's meta is for */
  graphTarget: GraphTarget;
  /** The node an edge is being drawn from, until another is clicked */
  graphConnect: null | string;
  /** Chooses a graph, and centres the map on it */
  chooseGraph(key: string): void;
  /** DEV: a copy of another map's graph, centred in the view, as a new graph here */
  copyGraph(src: GraphEntry): Promise<void>;
  /** In map metres, the centre of what the sidebar leaves clear */
  viewCentre(): null | Geom.VectJson;
  /** Ends an edge being drawn, at node `to` */
  connectGraph(to: string): void;
  /** DEV */
  deleteGraph(key: string): void;
  /** Graph `key` as last edited, else as saved */
  graphOf(key: null | string): null | GraphEntry;
  /** DEV: two nodes joined, at the centre of the map shown */
  newGraph(): Promise<void>;
  /** DEV: saves it undoably, keeping it as a draft meanwhile */
  saveGraph(next: GraphEntry): void;
  /** DEV: saves it, else removes it if `null`, not undoably */
  writeGraph(key: string, graph: null | GraphEntry): void;
  setNpcKeys(npcKeys: string[]): void;
  toggleLayer(layer: NavMapLayer): void;
};

/** Saving reaches a graph's file in DEV alone */
const graphsEditable = import.meta.env.DEV === true;
/** Metres: a node attaches to a spot no further */
const spotNearDist = 0.5;

function SidebarHint({ children }: { children: React.ReactNode }) {
  return <div className="flex-1 border-r border-zinc-800 px-2 py-2 text-xs text-zinc-600">{children}</div>;
}

const layers: NavMapLayer[] = ["nav", "labels", "obstacles", "grid", "static", "spots"];
const tools: ("select" | DecorType)[] = ["select", "point", "rect", "circle", "quad"];
type HeightDef = Extract<Geomorph.DecorDef, { type: "point" | "quad" }>;
const toolByKey: Record<string, "select" | DecorType> = { v: "select", p: "point", r: "rect", c: "circle", q: "quad" };
/** The tabs' width */
const minSidebarWidth = 192;
/** Metres from a drop within which a doable point is taken */
const doableReach = 0.4;
const tmpMat = new Mat();
/** Ms after a press ends that no context menu opens */
const menuAfterUpMs = 100;
/** Screen px a chosen spot must be clear of the map's visible edges, else the map glides to it */
const revealMarginPx = 72;

/** The events after which the map looks different. Doors redraw on their own — see `NavMap2d` */
const redrawOn = new Set<string>(["map-settled", "nav-updated", "decor-ready", "decor-created", "decor-removed"]);

/** Its popup is portalled out of the panel, so it is told whose theme to take */
function Picker<T extends string>(props: Omit<Parameters<typeof BasePicker<T>>[0], "popupClassName">) {
  return <BasePicker {...props} popupClassName="decorator" />;
}
