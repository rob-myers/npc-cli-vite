import type { StarShipGeomorphKey } from "@npc-cli/media/starship-symbol";
import { isPlaygroundMapKey, isPlaygroundSymbolKey } from "@npc-cli/ui__map-edit/editor.schema";
import { devMessageFromServer } from "@npc-cli/ui__map-edit/map-node-api";
import { isWorldUiMeta } from "@npc-cli/ui-sdk/discriminator";
import { type ThemeName, UiContext } from "@npc-cli/ui-sdk/UiContext";
import { Broadcaster, type UseStateRef, useBeforeUnloadOrVisibilityChange, useStateRef } from "@npc-cli/util";
import { fetchParsed, getDevCacheBustQueryParam } from "@npc-cli/util/fetch-parsed";
import { isTouchDevice, loadImage } from "@npc-cli/util/legacy/dom";
import { debug, entries, hashJson, keys } from "@npc-cli/util/legacy/generic";
import type { RootState, RootStore } from "@react-three/fiber";
import { extend } from "@react-three/fiber";
import { useQuery } from "@tanstack/react-query";
import debounce from "debounce";
import { useContext, useEffect } from "react";
import * as THREE from "three/webgpu";
import type { OverrideProperties } from "type-fest";
import {
  AssetsEditSchema,
  AssetsIndexSchema,
  GeomorphLayoutSchema,
  getSheetUrl,
  SheetsSchema,
  type SheetsType,
  ThemesSchema,
  type WorldAssets,
} from "../assets.schema";
import { skinSliceDims } from "../const.both";
import {
  assetsJsonChangedEvent,
  assetsJsonChangingEvent,
  defaultNpcBrightness,
  defaultWorldTheme,
  emptyMapDef,
  floorTextureDimension,
  MAX_DOOR_LABELS,
  MAX_NPCS,
  mapEditSymbolSavedEvent,
  roomLabelTexOpts,
} from "../const.env";
import type { WorldUiMeta } from "../schema";
import { GameTime, type RealTime, realTime } from "../service/clock";
import DerivedGmsData from "../service/DerivedGmsData";
import { emptyTiledNavmeshResponse } from "../service/empty-nav-response";
import { createLayoutInstance } from "../service/geomorph";
import { GmGraph } from "../service/gm-graph";
import { GmRoomGraph } from "../service/gm-room-graph";
import { helper } from "../service/helper";
import { levelStore } from "../service/level-store";
import { mapRenameError, retireMapFile, saveMapFileAs } from "../service/map-rename";
import { createNpcMarksTex } from "../service/npc-marks";
import { queryClientApi } from "../service/query-client";
import { recomputeAssetsViaDrafts } from "../service/recompute-assets";
import { flushWorldStores, getSiteStore, getWorldStore, renameWorldMapStores } from "../service/storage";
import { claimSaves, releaseSaves, subscribeSaves } from "../service/tab-save-lock";
import { TexArray } from "../service/tex-array";
import { cancelClearWorldFlags, scheduleClearWorldFlags } from "../service/world-flags";
import { spotsGeneratingEvent } from "../spot.schema";
import Ceiling from "./Ceiling";
import { Debug } from "./Debug";
import Decor from "./Decor";
import Doors from "./Doors";
import Floor from "./Floor";
import Guns from "./Guns";
import Labels from "./Labels";
import NavWorker from "./NavWorker";
import NPCs from "./NPCs";
import NpcArmour from "./NpcArmour";
import NpcBreath from "./NpcBreath";
import NpcBubbles from "./NpcBubbles";
import NpcEmbers from "./NpcEmbers";
import NpcFocus from "./NpcFocus";
import NpcGhost from "./NpcGhost";
import NpcRings from "./NpcRings";
import NpcShadows from "./NpcShadows";
import Obstacles from "./Obstacles";
import PhysicsWorker from "./PhysicsWorker";
import PickMenu from "./PickMenu";
import Plants from "./Plants";
import Portals from "./Portals";
import RoomLabels from "./RoomLabels";
import Shields from "./Shields";
import useWorldEvents from "./use-world-events";
import useWorldNet from "./use-world-net";
import useWorldPlayer from "./use-world-player";
import useWorldSkipNet from "./use-world-skip-net";
import Walls from "./Walls";
import WorldHud from "./WorldHud";
import { WorldMenu } from "./WorldMenu";
import { WorldSpeech } from "./WorldSpeech";
import { WorldView } from "./WorldView";
import { WorldContext } from "./world-context";
import "../world.css";

export default function World({ meta }: { meta: WorldUiMeta }) {
  const { uiStoreApi, theme } = useContext(UiContext);

  const state = useStateRef(
    (): State => ({
      id: meta.id,
      key: meta.worldKey,
      client: false,
      disabled: meta.disabled,
      mapKey: meta.mapKey,
      rootEl: null as any,
      themeKey: `${theme}-theme`,
      worldGroup: null,
      worldQueryPrefix: ["world", meta.worldKey],

      brightness: getSiteStore().read().brightness,
      npcBrightness: defaultNpcBrightness, // the theme's, once there is one — see `onChangeTheme`

      events: new Broadcaster(),
      // through a method, which HMR replaces: the clock itself is kept
      gameTime: new GameTime(getWorldStore(meta.worldKey).read().timeScale, (timeScale) =>
        state.onTimeScale(timeScale),
      ),
      realTime,
      realTickSecs: 0,
      ticking: false,
      reqAnimId: -1,
      threeReady: false,
      touchDevice,

      hash: 0,
      gmsHash: 0,
      lastHmr: 0,
      lastQuery: 0,

      // hmr recreates but not named canvas
      texFloor: new TexArray({
        ctKey: "floor-tex",
        numTextures: 3, // can change
        width: floorTextureDimension,
        height: floorTextureDimension,
        srgb: true, // drawn in display colours e.g. `deckConfig`'s inks
        // nearest-filtered with no mipmaps, a seam and a nav edge one texel apart pop in and out as
        // the camera moves. Same size and same reason as `texCeil` just below
        anisotropy: touchDevice ? undefined : 4,
        gpu: true, // this big, reading the canvas back was most of the boot's blocking time
      }),
      texCeil: new TexArray({
        ctKey: "ceil-tex",
        numTextures: 2, // can change
        width: floorTextureDimension,
        height: floorTextureDimension,
        anisotropy: touchDevice ? undefined : 4,
        gpu: true,
      }),
      texObs: new TexArray({
        ctKey: "obs-tex",
        numTextures: 1, // from sheets.symbolSheetDims.length
        width: 1,
        height: 1,
        anisotropy: touchDevice ? 2 : 4,
        gpu: true,
      }),
      texDecor: new TexArray({ ctKey: "decor-tex", numTextures: 1, width: 64, height: 64, anisotropy: 4 }),
      texDoorLabel: new TexArray({
        ctKey: "door-labels",
        width: 256,
        height: 512,
        numTextures: MAX_DOOR_LABELS,
        srgb: true, // likewise colour: the panel reads as it was drawn
        // a door seen edge-on samples the panel's rivets and lettering at a glancing angle, which
        // nearest-filtered is a crawl — see `TexArray.applyOpts`, where this also brings mipmaps
        anisotropy: touchDevice ? undefined : 4,
        gpu: true, // a readback waits on a busy GPU: seconds of a cold boot
      }),
      texNpcLabel: new TexArray({ ctKey: "npc-labels", width: 256, height: 64, numTextures: MAX_NPCS, anisotropy: 4 }),
      texNpcBase: createNpcMarksTex(),
      texSkinSlices: new TexArray({
        ctKey: "skin-slices",
        width: skinSliceDims.cell,
        height: skinSliceDims.cell,
        numTextures: skinSliceDims.maxSkins,
      }),
      texRoomLabel: new TexArray(roomLabelTexOpts),
      texSkin: new TexArray({ ctKey: "npc-skins", width: 256, height: 256, numTextures: MAX_NPCS }),

      assets: null as any,
      sheets: null as any,
      fold: { amount: 0, animId: 0, resolve: null }, // flat until the first floor is up
      gms: [],
      seenGmKeys: [],
      gmsData: new DerivedGmsData(),
      gmGraph: new GmGraph([]),
      gmRoomGraph: new GmRoomGraph(),
      nav: emptyTiledNavmeshResponse,
      // gltf is pending from the outset, else the first map could settle without npcs
      pending: { gltf: true },
      nextMapKey: null,
      settledMapKey: null,
      wasReadyFor: new Set(),
      r3f: null as any,
      r3fStore: null as any,

      bubble: null as any,
      ceil: null as any,
      debug: null as any,
      decor: { ready: false } as State["decor"],
      door: null as any,
      d: null as any,
      e: null as any,
      player: null as any,
      floor: null as any,
      menu: {} as State["menu"],
      n: null as any,
      // stubs swallow posts before the workers mount
      navWorker: { workers: null, post() {} } as any,
      net: null as any,
      npc: null as any,
      obs: null as any,
      physics: { worker: { postMessage() {} } } as any,
      hud: null as any,
      labels: null as any,
      rings: null as any,
      breaths: null as any,
      npcArmour: null as any,
      npcGhost: null as any,
      guns: null as any,
      npcFocus: null as any,
      pickMenu: null as any,
      plants: null as any,
      portals: null as any,
      shields: null as any,
      skipNet: null as any,
      spots: null as any,
      roomLabels: null as any,
      shadows: null as any,
      speech: null as any,
      view: null as any,
      wall: null as any,
      helper,

      async changeMap(mapKey) {
        if (mapKey === state.mapKey) return;
        if (state.isMapChanging()) throw Error("map change in progress");
        if (state.assets?.map[mapKey] === undefined) throw Error(`no such map: ${mapKey}`);
        state.nextMapKey = mapKey;
        try {
          await state.net?.leave(); // a manual map switch ends any mirror session first
          await state.floor?.fadeOut(mapKey);
          state.e.onChangeMap(); // persist + remove whilst the old map still exists
          uiStoreApi.setUiMeta(meta.id, (draft) => void (draft.mapKey = mapKey));
        } finally {
          state.nextMapKey = null;
        }
      },
      findGmIdContaining(input) {
        if (typeof input.meta?.gmId === "number" && input.meta.gmId >= 0) {
          return input.meta.gmId;
        }
        return state.gmGraph.findGmIdContaining(helper.parseGroundPoint(input));
      },
      findRoomContaining(input, includeDoors = false) {
        if (helper.isGmRoomId(input.meta) === true) {
          // existing input.meta overrides includeDoors `false`
          // return { ...input.meta };
          return { gmId: input.meta.gmId, roomId: input.meta.roomId, grKey: input.meta.grKey };
        }
        const gmId = state.findGmIdContaining(input);
        if (typeof gmId === "number") {
          const point = helper.parseGroundPoint(input);
          const gm = state.gms[gmId];
          const localPoint = gm.inverseMatrix.transformPoint({ x: point.x, y: point.y });
          const roomId = state.gmsData.findRoomIdContaining(gm, localPoint, includeDoors);
          return roomId === null ? null : { gmId, roomId, grKey: helper.getGmRoomKey(gmId, roomId) };
        } else {
          return null;
        }
      },
      /** Everything but the floor folds onto it, and rises again once the floor is back */
      foldTo(amount, ms = worldFoldMs) {
        return new Promise<void>((resolve) => {
          const { fold } = state;
          // a fold replaced mid-flight still settles, else its awaiter would wait forever
          cancelAnimationFrame(fold.animId);
          fold.resolve?.();
          fold.resolve = resolve;

          const from = fold.amount;
          const startSecs = state.realTime.now();
          const step = () => {
            const t = ms > 0 ? Math.min(1, (1000 * (state.realTime.now() - startSecs)) / ms) : 1;
            state.setWorldFold(from + (amount - from) * t);
            if (t === 1) {
              fold.animId = 0;
              fold.resolve = null;
              return resolve();
            }
            fold.animId = requestAnimationFrame(step);
          };
          step();
        });
      },
      getGmKeyTexId(gmKey: StarShipGeomorphKey) {
        return this.seenGmKeys.indexOf(gmKey);
      },
      getTheme() {
        return state.assets?.theme?.[state.themeKey] ?? defaultWorldTheme;
      },
      isPlaygroundMap(assets = state.assets) {
        if (isPlaygroundMapKey(state.mapKey)) return true;
        const mapDef = assets.map[state.mapKey] ?? emptyMapDef;
        return mapDef.gms.some(({ gmKey }) => isPlaygroundSymbolKey(gmKey));
      },
      isMapChanging() {
        return state.nextMapKey !== null || state.settledMapKey !== state.mapKey;
      },
      isReady(connectionKey) {
        const ready = !!state.assets && state.nav !== emptyTiledNavmeshResponse;
        if (ready && connectionKey !== undefined && !state.wasReadyFor.has(connectionKey)) {
          state.wasReadyFor.add(connectionKey);
          state.hud?.update();
        }
        return ready;
      },
      async loadDecorImages() {
        return await Promise.all(
          Array.from({ length: state.sheets?.decorSheetDims.length ?? 0 }, (_, i) =>
            loadImage(getSheetUrl(state.sheets, `decor.${i}.png`, getDevCacheBustQueryParam())),
          ),
        );
      },
      mapSettled: debounce(() => {
        // making spots is the dev server's, and holds nothing up
        if (state.settledMapKey === state.mapKey || Object.keys(state.pending).some((key) => key !== "spots")) {
          return;
        }
        state.settledMapKey = state.mapKey;
        performance.mark(`${state.key}:map-settled`);
        state.events.next({ key: "map-settled" });
      }, settledMs),
      onTick() {
        state.reqAnimId = requestAnimationFrame(state.onTick);
        state.gameTime.update();
        const delta = state.gameTime.delta();
        const realDelta = state.realTime.now() - state.realTickSecs;
        state.realTickSecs += realDelta;
        if (state.gameTime.held() === false) {
          state.ticking = true;
          try {
            state.door.onTick(delta);
            state.net?.onTick(delta); // mirrors move before the npc tick animates them
            state.npc.onTick(delta);
            state.e.postNpcTick();
            state.speech?.onTick(delta);
            state.bubble?.onTick(delta);
          } finally {
            state.ticking = false;
          }
        }
        state.view.followPlayer(realDelta);
      },
      onTimeScale(timeScale) {
        getWorldStore(meta.worldKey).patch({ timeScale });
        state.net?.onTimeScale(timeScale);
        // only the menu's slider and the bar's notice show it: not the whole World
        state.menu.update?.();
        state.hud?.update?.();
      },
      async renameMap(from, to) {
        if (import.meta.env.DEV !== true) throw Error("renaming a map is DEV only");
        const invalid = mapRenameError(state.assets?.map ?? {}, from, to);
        if (invalid !== null) throw Error(invalid);
        // its live state would be saved under the old key
        const onIt = uiStoreApi.getAllUis().find((ui) => isWorldUiMeta(ui.meta) && ui.meta.mapKey === from);
        if (onIt !== undefined) throw Error(`${onIt.meta.title} is on ${from}`);

        await saveMapFileAs(from, to);
        renameWorldMapStores(from, to);
        await levelStore.renameMap(from, to);
        state.events.next({ key: "map-renamed", from, to });
        await retireMapFile(from, to);
      },
      setDisabled(disabled) {
        uiStoreApi.setUiMeta(meta.id, (draft) => {
          draft.disabled = disabled ?? !state.disabled;
          delete draft.autoPaused; // by hand, so showing its tab won't undo it
        });
      },
      setNextPending(partial) {
        const next = { ...state.pending };
        for (const [key, value] of entries(partial)) value ? (next[key] = true) : delete next[key];
        for (const [key] of entries(state.pending)) if (!next[key]) performance.mark(`${state.key}:${key}`); // seen in a trace
        state.set({ pending: next });
        state.mapSettled();
      },
      setWorldFold(amount) {
        state.fold.amount = amount;
        if (state.worldGroup !== null) {
          // never exactly 0: a singular instance matrix takes the normals with it
          state.worldGroup.scale.y = Math.max(minWorldFold, amount);
        }
        // npcs are outside the fold, keeping their height — they fade to black by this instead,
        // as do their shadows and rings
        if (state.view?.foldNode !== undefined) {
          state.view.foldNode.value = amount;
        }
        state.r3f?.invalidate();
      },
      setupDevAssetsSync() {
        const hot = import.meta.hot;
        if (!(import.meta.env.DEV && hot)) return () => {};

        // biome-ignore format: succinct
        const listeners: [event: string, handler: (...args: any[]) => void][] = [
          [assetsJsonChangingEvent, () => {
            state.setNextPending({ assets: true });
          }],
          [spotsGeneratingEvent, ({ running }: { running: boolean }) => {
            state.setNextPending({ spots: running });
          }],
          [assetsJsonChangedEvent, () => {
            debug("[World] assets.json changed: refetching");
            queryClientApi.queryClient.invalidateQueries({ exact: false, queryKey: state.worldQueryPrefix });
          }],
          [devMessageFromServer.decorSheetsRebuilt, async () => {
            debug("[World] decor sheets rebuilt: refetching");
            await queryClientApi.queryClient.invalidateQueries({ queryKey: ["sheets"] });
            // ensure `state.sheets` reflects the refetch before dependants redraw from it
            const freshSheets = queryClientApi.queryClient.getQueryData<SheetsType>(["sheets"]);
            if (freshSheets) state.sheets = freshSheets;

            queryClientApi.queryClient.invalidateQueries({ queryKey: ["decor-setup"] });

            if (state.door) {
              state.door.drawDoorTextures();
              state.door.sendDataToGpu();
              state.door.update();
            }
          }],
          [devMessageFromServer.skinSheetsRebuilding, () => {
            state.setNextPending({ skins: true });
          }],
          [devMessageFromServer.skinSheetsRebuilt, async () => {
            debug("[World] skin sheets rebuilt: refetching");
            // await pause(100);
            await queryClientApi.queryClient.invalidateQueries({ queryKey: ["sheets"] });
            queryClientApi.queryClient.invalidateQueries({ queryKey: ["skins-and-gltf"] });
          }],
          [devMessageFromServer.currentGltfChanged, () => {
            debug("[World] current.gltf changed: refetching");
            state.setNextPending({ gltf: true });
            queryClientApi.queryClient.invalidateQueries({ queryKey: ["skins-and-gltf"] });
          }],
          [devMessageFromServer.fxSvgsChanged, () => {
            debug("[World] fx svgs changed: rebaking");
            state.npc?.fxMaps.reset(state);
          }],
          [devMessageFromServer.skinSvgsChanged, async () => {
            debug("[World] skin svgs changed");
            await queryClientApi.queryClient.invalidateQueries({ queryKey: ["sheets"] });
            queryClientApi.queryClient.invalidateQueries({ queryKey: ["skins-and-gltf"] }); // redraws the sheets
          }],
        ];

        listeners.forEach(([event, handler]) => hot.on(event, handler));
        return () => listeners.forEach(([event, handler]) => hot.off(event, handler));
      },
      setupDraftAssetsSync() {
        const cb = () => {
          debug("[World] MapEdit drafts changed: recomputing");
          queryClientApi.queryClient.invalidateQueries({ exact: false, queryKey: state.worldQueryPrefix });
        };
        window.addEventListener(mapEditSymbolSavedEvent, cb);
        return () => window.removeEventListener(mapEditSymbolSavedEvent, cb);
      },
      stopTick() {
        cancelAnimationFrame(state.reqAnimId);
        state.reqAnimId = 0;
      },
    }),
  );

  state.disabled = meta.disabled;
  state.mapKey = meta.mapKey;
  state.themeKey = `${theme}-theme`;
  state.helper = helper;

  useEffect(() => {
    if (state.hash !== 0) state.e.onChangeTheme();
  }, [state.themeKey]);

  useEffect(() => {
    queryClientApi.set([meta.worldKey], state);
    cancelClearWorldFlags(meta.worldKey); // an HMR bounce keeps the veil/fold flags
    // `rootEl` lands via ref AFTER the first render, and a runtime-added world in PROD gets no
    // other re-render (the shared queries answer from cache, synchronously) — without this,
    // `state.rootEl && <WorldView/>` never mounts and the pane sits blank
    state.update();
    // one tab saves each World, the rest are read-only
    void claimSaves(meta.worldKey);
    const unsubscribeSaves = subscribeSaves(meta.worldKey, () => state.hud?.update?.());
    return () => {
      unsubscribeSaves();
      releaseSaves(meta.worldKey);
      queryClientApi.remove([meta.worldKey]);
      // deferred, so only a REAL pane removal clears — a re-added world must arrive flat,
      // behind the veil, rather than flashing unfolded before the bootstrap
      scheduleClearWorldFlags(meta.worldKey);
    };
  }, []); // cache world

  useEffect(() => {
    if (!state.npc) return;
    state.gameTime.reset();
    state.realTickSecs = state.realTime.now();
    state.view?.syncRenderMode();
    if (state.disabled === false) state.onTick();
    state.events.next({ key: state.disabled ? "disabled" : "enabled" });
    return () => state.stopTick();
  }, [state.disabled, state.npc]); // pause/resume

  state.sheets =
    useQuery({
      // a pure fetch, identical for every world — one query, not one per instance
      queryKey: ["sheets"],
      async queryFn() {
        return await fetchParsed(`/sheets.json${getDevCacheBustQueryParam()}`, SheetsSchema);
      },
    }).data ?? state.sheets; // spritesheets: decor, skins, symbols (obstacles)

  useWorldEvents(state);
  useWorldPlayer(state);
  useWorldNet(state);
  useWorldSkipNet(state);

  // distinct query per World instance even if same map
  state.lastQuery = useQuery({
    queryKey: [...state.worldQueryPrefix, state.mapKey, meta.id, state.lastHmr],
    async queryFn() {
      if (import.meta.hot?.data.__JUST_HMR_WORLD__) {
        import.meta.hot.data.__JUST_HMR_WORLD__ = false;
        state.set({ lastHmr: Date.now() });
        return null; // ignore 1st stale invoke after HMR
      }

      // a new map's decor is not ready until the Decor query runs. An edit's is rebuilt with the layers
      if (state.settledMapKey !== state.mapKey) state.decor.ready = false;

      state.setNextPending({ assets: true });
      const [index, theme] = await Promise.all([
        fetchParsed(`/assets.json${getDevCacheBustQueryParam()}`, AssetsIndexSchema),
        fetchParsed(`/theme.json${getDevCacheBustQueryParam()}`, ThemesSchema),
      ]);
      const assets: WorldAssets = { ...index, layout: {}, theme };
      const playground = state.isPlaygroundMap(assets);
      // a playground's drafts may reach any geomorph
      const gmKeys = playground
        ? keys(index.hash.layout)
        : (index.map[state.mapKey] ?? emptyMapDef).gms.map(({ gmKey }) => gmKey);
      await Promise.all(
        [...new Set(gmKeys)].map(async (gmKey) => {
          const hash = index.hash.layout[gmKey];
          if (hash === undefined) return;
          assets.layout[gmKey] = await fetchParsed(`/layout/${gmKey}.json?h=${hash}`, GeomorphLayoutSchema);
        }),
      );
      if (playground) {
        await recomputeAssetsViaDrafts(assets, await fetchParsed(`/assets-edit.json`, AssetsEditSchema));
      }
      state.assets = assets;

      const mapDef = state.assets.map[state.mapKey] ?? emptyMapDef;

      state.gms = mapDef.gms.map(({ gmKey, transform }, gmId) =>
        createLayoutInstance(state.assets.layout[gmKey] as Geomorph.Layout, gmId, transform),
      );

      state.seenGmKeys = state.gms.reduce<StarShipGeomorphKey[]>(
        (agg, { key }) => (agg.includes(key) ? agg : agg.concat(key)),
        [],
      );

      // reinstantiate in case changed
      state.gmsData = new DerivedGmsData();

      for (const gmKey of state.seenGmKeys) {
        state.gmsData.computeGmKey(state.assets.layout[gmKey] as Geomorph.Layout);
      }
      state.gmsData.computeRoot(state.gms);

      if (state.hash === 0) {
        // first load only
        state.e.onChangeTheme();
      }

      state.hash = hashJson(state.assets, false); // pretty-printing this much was 40ms of the boot
      state.gmsHash = hashJson(state.gms);

      state.view.roomSlots.ensure(state.gms, state.gmsData, state.gmsHash);
      // a new map's goes to the GPU at once. An edit's waits for its layers — see `LayoutSync`
      if (state.settledMapKey !== state.mapKey) state.view.roomSlots.upload();

      state.gmGraph = GmGraph.fromGms(state.gms, { permitErrors: true });
      state.gmRoomGraph = GmRoomGraph.fromGmGraph(state.gmGraph, state.gmsData);

      state.setNextPending({ assets: false });
      return null;
    },
    enabled: state.threeReady, // 🔔 fixes horrible issue on refresh
    gcTime: 0,
  }).dataUpdatedAt;

  useEffect(() => {
    if (import.meta.env.DEV && import.meta.hot) return state.setupDevAssetsSync();
  }, []); // sync dev assets

  useEffect(() => {
    if (state.assets && state.isPlaygroundMap()) return state.setupDraftAssetsSync();
  }, [state.mapKey, state.hash]); // sync drafts when relevant

  useBeforeUnloadOrVisibilityChange(() => {
    state.menu.persistY?.(); // `{}` until the menu mounts
    state.speech?.persistY();
    state.player?.persist();
    flushWorldStores(state.key, state.mapKey); // else a debounced write could be lost
  });

  return (
    <WorldContext.Provider value={state}>
      {/* layers placed over the 3D view undo their tab's zoom, so they line up with it */}
      <div
        ref={state.ref("rootEl")}
        // black like its loading screen, under a canvas yet to draw
        className="relative size-full bg-black [&>.unzoom]:[zoom:calc(1/var(--tab-zoom,1))]"
      >
        {state.rootEl && (
          <WorldView>
            <ambientLight intensity={ambientLightIntensity} color="#fff" />

            <LayoutSync key="layout-sync" />
            <Floor key="floor" />

            {/* folded */}
            <group ref={state.ref("worldGroup")}>
              <Ceiling key="ceiling" />
              <Walls key="walls" />
              <Doors key="doors" />
              <Obstacles key="obstacles" />
              <Plants key="plants" />
              <Decor key="decor" />
              <Shields key="shields" />
              <Portals key="portals" />
              <RoomLabels key="room-labels" />
              <Labels key="labels" />
              <Debug key="debug" />
            </group>

            <NPCs key="npcs" />

            {state.npc && (
              <>
                <NpcRings key="npc-rings" />
                <NpcShadows key="npc-shadows" />
                <NpcEmbers key="npc-embers" />
                <NpcBreath key="npc-breath" />
                <NpcGhost key="npc-ghost" />
                <NpcArmour key="npc-armour" />
                <Guns key="guns" />
              </>
            )}
          </WorldView>
        )}

        <PhysicsWorker />
        <NavWorker />

        {state.view && <WorldMenu />}
        <WorldSpeech />
        <WorldHud />
        <NpcBubbles />
        <NpcFocus />
        <PickMenu />
      </div>
    </WorldContext.Provider>
  );
}

export type State = {
  /** The id of ui inside allotment layout */
  id: string;
  /**
   * Another unique identifier e.g. `world-0`.
   * A client world needn't have same key.
   */
  key: WorldUiMeta["worldKey"];
  /** `w.net.isClient()` as a field — kept in sync by `use-world-net`'s `setPhase`/`teardown` */
  client: boolean;
  /** Mirrors ui disabled flag */
  disabled: boolean;
  /** Current map e.g. "301-only" */
  mapKey: string;
  /** Follows the site theme: what draws from `getTheme` redraws on it */
  themeKey: `${ThemeName}-theme`;
  /** For selecting react queries */
  worldQueryPrefix: ["world", worldKey: string];

  /** The theme's brightness, else the menu slider's override of it for that theme */
  brightness: number;
  /** The theme's `npcs.brightness`, else the menu slider's override of it for that theme */
  npcBrightness: number;

  /** World events, avoiding per-tick ones */
  events: Broadcaster<JshCli.Event>;
  /** Pointer to `rootState` provided by `onCreate` */
  r3f: OverrideProperties<
    RootState,
    {
      camera: THREE.PerspectiveCamera;
      gl: THREE.WebGPURenderer;
    }
  >;
  /** From `useReactThreeFiberStore` */
  r3fStore: RootStore;
  /** Game time, scaled. Behaviours, animations, timers and detection run on it */
  gameTime: GameTime;
  /** Real time, never scaled. The camera and UI marks run on it */
  realTime: RealTime;
  realTickSecs: number;
  /** Requested animation frame return id */
  reqAnimId: number;
  /** Whether a tick is running: a move asked for outside one is input, e.g. to `lockstep record` */
  ticking: boolean;
  /** Is three.js ready? */
  threeReady: boolean;
  /** Did the World mount as a touchDevice? */
  touchDevice: boolean;

  /** Parsed geomorph assets and themes */
  assets: WorldAssets;
  /** Instantiated geomorphs indexed by `gmId` */
  gms: Geomorph.LayoutInstance[];
  /** Data derived from `gms` */
  gmsData: DerivedGmsData;
  /** Nodes are geomorphs and edges are hull doors */
  gmGraph: GmGraph;
  /** Nodes are rooms and edges are doors */
  gmRoomGraph: GmRoomGraph;
  /** Navmesh and auxiliary data computed via navcat */
  nav: WW.TiledNavMeshResponse;
  /**
   * Ordered by first time seen in `gms`.
   * Thus `seenGmKeys.indexOf(gmKey)` provides `texId`.
   */
  seenGmKeys: StarShipGeomorphKey[];
  /** Spritesheets i.e. mapping from key to page and rect */
  sheets: SheetsType;

  /** Hash of `w.assets` */
  hash: number;
  /** Hash of `w.gms` */
  gmsHash: number;
  /** When last hot reload of World.tsx occurred */
  lastHmr: number;
  /** Last time the world query succeeded */
  lastQuery: number;
  /**
   * Indicates pending dependencies.
   * - Ideally `assets`, then `nav` and `decor` side by side, then `null`.
   * - They can also be triggered by HMR.
   */
  pending: Partial<Record<PendingKey, true>>;

  texFloor: TexArray;
  texCeil: TexArray;
  texObs: TexArray;
  texDecor: TexArray;
  texDoorLabel: TexArray;
  texRoomLabel: TexArray;
  texNpcLabel: TexArray;
  /** The marks at an npc's feet, a layer each — see `npc.setMark` */
  texNpcBase: TexArray;
  /** A layer per skin, as `texSkin` has them: a grid of slices drawn over the face — see `docs/skin-slices.md` */
  texSkinSlices: TexArray;
  texSkin: TexArray;

  bubble: UseStateRef<import("./NpcBubbles").State>;
  ceil: UseStateRef<import("./Ceiling").State>;
  d: UseStateRef<import("./Doors").State>["byKey"];
  debug: UseStateRef<import("./Debug").State>;
  decor: UseStateRef<import("./Decor").State>;
  door: UseStateRef<import("./Doors").State>;
  e: UseStateRef<import("./use-world-events").State>;
  player: UseStateRef<import("./use-world-player").State>;
  floor: UseStateRef<import("./Floor").State>;
  hud: UseStateRef<import("./WorldHud").State>;
  labels: UseStateRef<import("./Labels").State>;
  menu: UseStateRef<import("./WorldMenu").State>;
  n: UseStateRef<import("./NPCs").State>["npc"];
  net: UseStateRef<import("./use-world-net").State>;
  npc: UseStateRef<import("./NPCs").State>;
  obs: UseStateRef<import("./Obstacles").State>;
  rings: UseStateRef<import("./NpcRings").State>;
  breaths: UseStateRef<import("./NpcBreath").State>;
  npcArmour: UseStateRef<import("./NpcArmour").State>;
  npcGhost: UseStateRef<import("./NpcGhost").State>;
  guns: UseStateRef<import("./Guns").State>;
  npcFocus: UseStateRef<import("./NpcFocus").State>;
  pickMenu: UseStateRef<import("./PickMenu").State>;
  plants: UseStateRef<import("./Plants").State>;
  portals: UseStateRef<import("./Portals").State>;
  shields: UseStateRef<import("./Shields").State>;
  skipNet: UseStateRef<import("./use-world-skip-net").State>;
  /** The spots overlay, mounted by `Debug` */
  spots: UseStateRef<import("./SpotOverlay").State>;
  shadows: UseStateRef<import("./NpcShadows").State>;
  roomLabels: UseStateRef<import("./RoomLabels").State>;
  speech: UseStateRef<import("./WorldSpeech").State>;
  view: UseStateRef<import("./WorldView").State>;
  wall: UseStateRef<import("./Walls").State>;
  physics: UseStateRef<import("./PhysicsWorker").State>;
  navWorker: UseStateRef<import("./NavWorker").State>;

  helper: typeof helper;

  rootEl: HTMLDivElement;
  /** Everything but the lights and the floor, so it can fold flat whilst a map changes */
  worldGroup: null | THREE.Group;
  fold: {
    /** `0` flat, `1` full height */
    amount: number;
    animId: number;
    resolve: null | (() => void);
  };

  /** The map `changeMap` is fading out towards, until the World's meta names it */
  nextMapKey: null | string;
  /** The map we last announced via "map-settled" */
  settledMapKey: null | string;
  /** The connectionKeys `isReady` has said yes to */
  wasReadyFor: Set<string>;

  /** Fade out, persist and load `mapKey`. Throws whilst a map change is under way, or for an unknown map */
  changeMap(mapKey: string): Promise<void>;
  findGmIdContaining(input: MaybeMeta<JshCli.PointAnyFormat>): number | null;
  findRoomContaining(point: MaybeMeta<JshCli.PointAnyFormat>, includeDoors?: boolean): null | Geomorph.GmRoomId;
  foldTo(amount: number, ms?: number): Promise<void>;
  getGmKeyTexId(gmKey: StarShipGeomorphKey): number;
  getTheme(): import("../assets.schema").WorldTheme;
  /** Either playground map or mentions a playground hull-symbol */
  /** From `onChangeMap` — which unsets `settledMapKey` — until "map-settled"; the first boot included */
  isMapChanging(): boolean;
  isPlaygroundMap(assets?: WorldAssets): boolean;
  /** Provide connectionKey to dismiss "disconnected" toast */
  isReady(connectionKey?: string): boolean;
  loadDecorImages(): Promise<HTMLImageElement[]>;
  /** Announce the map once its pending keys stop changing */
  mapSettled: () => void;
  onTick(): void;
  /** The clock's scale changed: saved, and shown by the menu's slider and the bar */
  onTimeScale(timeScale: number): void;
  /** DEV only. Renames map `from` to `to`: its file, graphs and saved state. Refused whilst a World is on it */
  renameMap(from: string, to: string): Promise<void>;
  setupDevAssetsSync(): () => void;
  setupDraftAssetsSync(): () => void;
  setDisabled(nextDisabled?: boolean): void;
  setNextPending(next: Partial<Record<PendingKey, boolean>>): void;
  setWorldFold(amount: number): void;
  stopTick(): void;
};

extend({
  MeshBasicNodeMaterial: THREE.MeshBasicNodeMaterial,
  MeshStandardNodeMaterial: THREE.MeshStandardNodeMaterial,
});

declare module "@react-three/fiber" {
  interface ThreeElements {
    meshBasicNodeMaterial: ThreeElements["meshBasicMaterial"] & {
      colorNode?: THREE.MeshBasicNodeMaterial["colorNode"];
    };
    meshStandardNodeMaterial: ThreeElements["meshStandardMaterial"] & {
      colorNode?: THREE.MeshStandardNodeMaterial["colorNode"];
      normalNode?: THREE.MeshStandardNodeMaterial["normalNode"];
      emissiveNode?: THREE.MeshStandardNodeMaterial["emissiveNode"];
      roughnessNode?: THREE.MeshStandardNodeMaterial["roughnessNode"];
      metalnessNode?: THREE.MeshStandardNodeMaterial["metalnessNode"];
    };
  }
}

import.meta.hot?.on("vite:beforeUpdate", (payload) => {
  const updatedThisFile = payload.updates.some((update) => update.path.endsWith("World.tsx"));
  if (import.meta.hot && updatedThisFile) {
    // used to ignore stale queryFn and trigger fresh one
    import.meta.hot.data.__JUST_HMR_WORLD__ = true;
  }
});

/** How long the pending keys must stop changing before "map-settled" */
const settledMs = 500;

/** Applies an edit's room slots and rooms' fade with the layers, so no frame shows it half done */
function LayoutSync() {
  const w = useContext(WorldContext);
  useEffect(() => {
    // queued only by an edit: a new map uploads at once. The npcs are then caught up by hand
    if (w.view.roomSlots.upload()) w.e.onEditMap();
  }, [w.gmsHash]);
  return null;
}

/**
 * Flat, but not so flat that everything lands on the floor plane: at a few thousandths the
 * ceiling, obstacle quads and decor all sit within a millimetre of it and z-fight. A few
 * hundredths still reads as flat whilst leaving them centimetres apart — and keeps the
 * instance matrices non-singular, which a true 0 would not.
 */
const minWorldFold = 0.03;
/** How long the world takes to fold flat, or to rise again */
const worldFoldMs = 400;

const touchDevice = isTouchDevice();

type PendingKey = "assets" | "ceiling" | "decor" | "floor" | "gltf" | "nav" | "obstacles" | "skins" | "spots";

/**
 * Cancel MeshStandardMaterial 1/π factor.
 * https://github.com/mrdoob/three.js/issues/26668
 */
const ambientLightIntensity = Math.PI;
