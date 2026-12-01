import { combine } from "@atlaskit/pragmatic-drag-and-drop/combine";
import { draggable, dropTargetForElements } from "@atlaskit/pragmatic-drag-and-drop/element/adapter";
import { pointerOutsideOfPreview } from "@atlaskit/pragmatic-drag-and-drop/element/pointer-outside-of-preview";
import { setCustomNativeDragPreview } from "@atlaskit/pragmatic-drag-and-drop/element/set-custom-native-drag-preview";
import type { UiInstanceMeta, UiPackageDef } from "@npc-cli/ui-sdk";
import { chosenThemeOf, themeOfUi } from "@npc-cli/ui-sdk/schema";
import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { UiInstanceMenu } from "@npc-cli/ui-sdk/UiInstanceMenu";
import type { UiStoreState } from "@npc-cli/ui-sdk/ui.store";
import { BasicPopover, cn, DropRect, type DropSide, dropSideAt, paneTree, tw, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { pause } from "@npc-cli/util/legacy/generic";
import {
  ArrowLeftIcon,
  CircleHalfIcon,
  DotsThreeOutlineIcon,
  MinusIcon,
  MoonIcon,
  PauseIcon,
  PlayIcon,
  PlusCircleIcon,
  PlusIcon,
  SunIcon,
  XIcon,
} from "@phosphor-icons/react";
import { useContext, useEffect, useRef } from "react";
import * as portals from "react-reverse-portal";
import { useStore } from "zustand";
import { renderTabDragPreview } from "./drag-preview";
import type { TabsUiMeta } from "./schema";

export default function Tabs({ meta }: { meta: TabsUiMeta }): React.ReactNode {
  const { layoutApi, theme, uiRegistry, uiStore, uiStoreApi } = useContext(UiContext);

  const byId = useStore(uiStore, (s) => s.byId);
  /** The only pane shown, e.g. on mobile */
  const flat = useStore(uiStore, (s) => paneTree.shownLeaves(s.persistedPanes.root).length === 1);
  const backId = useStore(uiStore, (s) => backTabOf(s, meta.id));

  const state = useStateRef(
    () => ({
      contentEl: null as null | HTMLDivElement,
      /** The side a tab dragged over the content would split this pane on */
      dropSide: null as null | DropSide,
      isDropTarget: false,
      /** Over the bar yet no tab, so a drop goes last */
      isDropAtEnd: false,
      rootEl: null as null | HTMLDivElement,
      tabBarEl: null as null | HTMLDivElement,
      /** Focus the current tab's content — a tty's input, else a focusable inside it, else the content itself */
      focusCurrent() {
        const content = state.rootEl?.querySelector<HTMLElement>(`[data-tab-content="${meta.currentTabId}"]`);
        if (!content) return;
        (
          content.querySelector<HTMLElement>('.xterm-helper-textarea, [tabindex]:not([tabindex="-1"])') ?? content
        ).focus();
      },
      /** As a browser's back, it forgets the tab left */
      goBack() {
        const backId = backTabOf(uiStore.getState(), meta.id);
        if (backId === null) return;
        uiStore.setState((draft) => {
          const ids = draft.persistedPanes.focusedTabIds ?? [];
          draft.persistedPanes.focusedTabIds = ids.slice(ids.indexOf(backId)).filter((id) => id !== meta.currentTabId);
          (draft.byId[meta.id].meta as TabsUiMeta).currentTabId = backId;
        });
      },
      onAddNewTab(e: React.MouseEvent<HTMLElement>) {
        e.stopPropagation();
        pause(30); // avoid immediate select context menu item

        layoutApi.overrideContextMenu({
          refObject: e.currentTarget, // the new tab button
          addItem({ uiMeta: subUiMeta }) {
            const result = uiRegistry[subUiMeta.uiKey].schema.safeParse(subUiMeta);

            if (!result.success) {
              return console.error("Failed to parse tab meta", result.error);
            }
            if (result.data.uiKey === "Tabs") {
              return console.error("Nested Tabs unsupported");
            }

            result.data.parentId = meta.id;
            uiStoreApi.addUis({ metas: [result.data] });

            uiStore.setState((draft) => {
              const tabsMeta = draft.byId[meta.id].meta as TabsUiMeta;
              tabsMeta.items.push(result.data.id);
              tabsMeta.currentTabId = result.data.id;
            });
          },
        });
      },
      onClickTab(tab: UiInstanceMeta) {
        if (tab.id === meta.currentTabId) {
          return state.focusCurrent(); // already shown, so the effect on `currentTabId` won't
        }
        uiStore.setState((draft) => {
          (draft.byId[meta.id].meta as TabsUiMeta).currentTabId = tab.id;
        });
      },
      onContextMenu(e: React.MouseEvent<HTMLElement>) {
        e.preventDefault();
        e.stopPropagation();

        if (isTouchDevice()) return;

        pause(30);

        const rect = DOMRect.fromRect({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
        layoutApi.overrideContextMenu({
          refObject: { getBoundingClientRect: () => rect },
          addItem({ uiMeta: subUiMeta }) {
            const result = uiRegistry[subUiMeta.uiKey].schema.safeParse(subUiMeta);

            if (!result.success) {
              return console.error("Failed to parse tab meta", result.error);
            }
            if (result.data.uiKey === "Tabs") {
              return console.error("Nested Tabs unsupported");
            }

            result.data.parentId = meta.id;
            result.data.disabled = uiStoreApi.getUi(meta.id)?.meta?.disabled;
            uiStoreApi.addUis({ metas: [result.data] });

            uiStore.setState((draft) => {
              const tabsMeta = draft.byId[meta.id].meta as TabsUiMeta;
              tabsMeta.items.push(result.data.id);
              tabsMeta.currentTabId = result.data.id;
            });
          },
        });
      },
      onDeleteTab(tab: UiInstanceMeta) {
        uiStore.setState((draft) => {
          const rootMeta = draft.byId[meta.id].meta as TabsUiMeta;
          const prevIndex = rootMeta.items.indexOf(tab.id);
          rootMeta.items = rootMeta.items.filter((id) => id !== tab.id);
          if (rootMeta.currentTabId === tab.id) {
            rootMeta.currentTabId = rootMeta.items[prevIndex - 1] ?? rootMeta.items[0];
          }
        });
        uiStoreApi.removeItem(tab.id);
        // the last tab takes its pane with it, unless it is the only pane
        const emptied = (uiStore.getState().byId[meta.id]?.meta as TabsUiMeta | undefined)?.items.length === 0;
        if (emptied && layoutApi.getPaneCount() > 1) layoutApi.closePane(meta.id);
      },
      /** Native, not React's: a tab's content is portalled in, so React's focus events never reach here */
      onFocusIn(e: FocusEvent) {
        if (uiStore.getState().persistedPanes.focusedTabsUiId !== meta.id) {
          uiStore.setState((draft) => void (draft.persistedPanes.focusedTabsUiId = meta.id));
        }
        const tabId = (e.target as HTMLElement).closest("[data-tab-content]")?.getAttribute("data-tab-content");
        if (tabId != null) uiStoreApi.noteFocusedTab(tabId);
      },
      /** Asked by `uiStoreApi.focusTab`. A tab newly shown is focused by the effect on `currentTabId` */
      onFocusRequest(tabId: string) {
        if (tabId === meta.currentTabId) state.focusCurrent();
      },
    }),
    { deps: [meta, layoutApi] },
  );

  useEffect(() => {
    const el = state.rootEl;
    if (!el) return;
    const onFocusIn = (e: FocusEvent) => state.onFocusIn(e);
    el.addEventListener("focusin", onFocusIn);
    // fired before React renders, so `currentTabId` is still the tab shown
    const unsubscribe = uiStore.subscribe(({ focusRequest }, prev) => {
      if (focusRequest !== null && focusRequest !== prev.focusRequest) state.onFocusRequest(focusRequest.tabId);
    });
    return combine(
      // drops anywhere on this Tabs are "handled"
      dropTargetForElements({ element: el, canDrop: ({ source }) => source.data.type === "tab" }),
      () => el.removeEventListener("focusin", onFocusIn),
      unsubscribe,
    );
  }, []);

  useEffect(() => {
    const el = state.tabBarEl;
    if (!el) return;

    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === "tab",
      onDropTargetChange: ({ location: { current } }) =>
        state.set({
          isDropTarget: current.dropTargets.some((t) => t.element === el),
          isDropAtEnd: current.dropTargets[0]?.element === el,
        }),
      onDrop: ({ source }) => {
        // a drop on a tab is that tab's
        if (state.isDropAtEnd) {
          const sourceTabsMetaId = source.data.tabsMetaId as string;
          const sourceWasEmptied = moveTab(uiStore, {
            draggedId: source.data.id as string,
            sourceTabsMetaId,
            targetTabsMetaId: meta.id,
          });
          if (sourceWasEmptied) layoutApi.closePane(sourceTabsMetaId);
        }
        state.set({ isDropTarget: false, isDropAtEnd: false });
      },
    });
  }, [meta.id]);

  useEffect(() => {
    const el = state.contentEl;
    if (!el) return;

    return dropTargetForElements({
      element: el,
      canDrop: ({ source }) => source.data.type === "tab",
      onDrag: ({ location: { current } }) => {
        const dropSide = dropSideAt(el.getBoundingClientRect(), current.input.clientX, current.input.clientY);
        if (dropSide !== state.dropSide) state.set({ dropSide });
      },
      onDragLeave: () => state.set({ dropSide: null }),
      onDrop: ({ source }) => {
        const targetTabsMetaId = state.dropSide === null ? null : layoutApi.splitPane(meta.id, state.dropSide);
        state.set({ dropSide: null });
        if (targetTabsMetaId === null) return;
        const sourceTabsMetaId = source.data.tabsMetaId as string;
        const draggedId = source.data.id as string;
        // its own only tab leaves this pane empty
        if (moveTab(uiStore, { draggedId, sourceTabsMetaId, targetTabsMetaId }) && sourceTabsMetaId !== meta.id)
          layoutApi.closePane(sourceTabsMetaId);
      },
    });
  }, [meta.id]);

  useEffect(() => {
    uiStore.setState((draft) => {
      const item = draft.byId?.[meta.currentTabId ?? ""];
      if (item) item.everSeen = true;
    });
  }, [meta.currentTabId]); // lazy mount

  // a hidden tab pauses per its `pauseOnHideTab`, and resumes when shown unless paused by hand
  useEffect(() => {
    const device = isTouchDevice() ? "mobile" : "desktop";
    for (const id of meta.items) {
      const tab = uiStoreApi.getUi(id)?.meta;
      if (tab?.pauseOnHideTab !== device && tab?.pauseOnHideTab !== "mobile-and-desktop") continue;
      const hidden = id !== meta.currentTabId;
      if (hidden ? !tab.disabled : tab.autoPaused) {
        uiStoreApi.setUiMeta(id, (draft) => void (draft.disabled = draft.autoPaused = hidden));
      }
    }
  }, [meta.currentTabId, meta.items.join()]); // a tab moved in may now be hidden

  const hasMounted = useRef(false);
  useEffect(() => {
    if (!hasMounted.current) {
      hasMounted.current = true;
      // the Tabs focused before a reload takes focus again — once its content has had a moment to
      // mount, and once more for content that arrives late
      if (uiStore.getState().persistedPanes.focusedTabsUiId === meta.id) {
        const timeouts = [0, 400].map((ms) => setTimeout(state.focusCurrent, ms));
        return () => timeouts.forEach(clearTimeout);
      }
      return;
    }
    state.focusCurrent();
  }, [meta.currentTabId]); // focus e.g. key events

  const tabs = meta.items.map((itemId) => byId[itemId]?.meta).filter(Boolean);

  return (
    <div ref={state.ref("rootEl")} className="flex flex-col size-full overflow-auto font-mono">
      <div
        className="flex justify-between min-h-10 w-full border-b border-on-background/30 border-outline"
        onContextMenu={state.onContextMenu}
      >
        {flat && (
          <button
            type="button"
            title={backId ? `back to ${byId[backId]?.meta.title}` : undefined}
            disabled={backId === null}
            className={backButtonClass}
            onClick={state.goBack}
          >
            <ArrowLeftIcon className="size-7 p-1.5 text-on-background/70" />
          </button>
        )}
        <div
          ref={state.ref("tabBarEl")}
          className={cn(
            "w-full", // easier drag between tabs
            "flex items-end overflow-x-auto scrollbar-thin touch-pan-x",
            state.isDropTarget && "bg-blue-400/10",
          )}
        >
          {tabs.map((tab, i) => (
            <TabHeaderItem
              key={tab.id}
              tab={tab}
              isCurrentTab={meta.currentTabId === tab.id}
              isDropAtEnd={state.isDropAtEnd && i === tabs.length - 1}
              onClickTab={() => state.onClickTab(tab)}
              onDeleteTab={() => state.onDeleteTab(tab)}
              tabsMetaId={meta.id}
              uiStore={uiStore}
              uiStoreApi={uiStoreApi}
            />
          ))}
          <button
            type="button"
            className="sticky right-0 shrink-0 cursor-pointer bg-background p-2" // in view however many tabs
            onClick={state.onAddNewTab}
          >
            <PlusCircleIcon className="size-6 text-on-background/60" weight="duotone" />
          </button>
        </div>
        {/* 🗑️ ... */}
        <UiInstanceMenu meta={meta} className="self-end" />
      </div>

      <div
        ref={state.ref("contentEl")}
        className="relative pt-0 px-0 flex-1 size-full overflow-auto"
        onContextMenu={tabs.length === 0 ? state.onContextMenu : undefined}
      >
        {tabs.map((tab) => (
          <div
            key={tab.id}
            data-tab-content={tab.id}
            tabIndex={-1}
            className={cn(
              // a backdrop in its own theme
              "size-full outline-none bg-background",
              `theme-${themeOfUi(tab, uiRegistry[tab.uiKey], theme)}`,
              tab.id !== meta.currentTabId && "hidden",
            )}
            style={
              tab.zoom === undefined || (uiRegistry[tab.uiKey] as UiPackageDef).ownZoom
                ? undefined
                : ({ zoom: tab.zoom, "--tab-zoom": tab.zoom } as React.CSSProperties)
            }
          >
            {byId[tab.id] && meta.currentTabId === tab.id && (
              <portals.OutPortal key={tab.id} node={byId[tab.id].portal.portalNode} />
            )}
          </div>
        ))}
        {state.dropSide !== null && <DropRect at={state.dropSide} size={0.5} />}
      </div>
    </div>
  );
}

interface TabHeaderItemProps {
  tab: UiInstanceMeta;
  isCurrentTab: boolean;
  isDropAtEnd: boolean;
  onClickTab: () => void;
  onDeleteTab: () => void;
  tabsMetaId: string;
  uiStore: typeof import("@npc-cli/ui-sdk/ui.store").uiStore;
  uiStoreApi: typeof import("@npc-cli/ui-sdk/ui.store").uiStoreApi;
}

function TabHeaderItem({
  tab,
  isCurrentTab,
  isDropAtEnd,
  onClickTab,
  onDeleteTab,
  tabsMetaId,
  uiStore,
  uiStoreApi,
}: TabHeaderItemProps) {
  const { layoutApi, uiRegistry } = useContext(UiContext);
  const chosenTheme = chosenThemeOf(tab, uiRegistry[tab.uiKey]);

  const state = useStateRef(() => ({
    tabEl: null as HTMLDivElement | null,
    /** A first press arms the close button, a second within `closeArmMs` closes */
    closeArmed: false,
    closeTimer: 0,
    isDragging: false,
    isDropTarget: false,
    onClickClose(e: React.MouseEvent) {
      e.stopPropagation();
      window.clearTimeout(state.closeTimer);
      if (state.closeArmed) {
        state.closeArmed = false;
        return onDeleteTab();
      }
      state.set({ closeArmed: true });
      state.closeTimer = window.setTimeout(() => state.set({ closeArmed: false }), closeArmMs);
    },
  }));

  if (!isCurrentTab) state.closeArmed = false; // hidden whilst not current, so no re-render needed

  useEffect(() => () => window.clearTimeout(state.closeTimer), []);

  useEffect(() => {
    const el = state.tabEl;
    if (!el) return;
    const id = tab.id;
    const touchCleanup = setupTouchLongPressDrag(el);
    /** Else the browser's default is "copy", seen wherever nothing sets it */
    const onDragStart = (e: DragEvent) => e.dataTransfer && (e.dataTransfer.effectAllowed = "move");
    el.addEventListener("dragstart", onDragStart);

    return combine(
      () => el.removeEventListener("dragstart", onDragStart),
      draggable({
        element: el,
        getInitialData: () => ({ type: "tab", id, tabsMetaId }),
        onGenerateDragPreview: ({ nativeSetDragImage }) => {
          setCustomNativeDragPreview({
            nativeSetDragImage,
            getOffset: pointerOutsideOfPreview({ x: "12px", y: "8px" }),
            render: ({ container }) => {
              const current = uiStoreApi.getUi(id)?.meta ?? tab; // e.g. renamed since this effect ran
              renderTabDragPreview(
                container,
                { title: current.title ?? id, kind: current.uiKey },
                document.querySelector<HTMLElement>(`[data-tab-content="${id}"]`),
              );
            },
          });
        },
        onDragStart: () => state.set({ isDragging: true }),
        onDrop: () => {
          state.set({ isDragging: false });
          touchCleanup.resetDraggable();
        },
      }),
      dropTargetForElements({
        element: el,
        canDrop: ({ source }) => source.data.type === "tab",
        onDragEnter: () => state.set({ isDropTarget: true }),
        onDragLeave: () => state.set({ isDropTarget: false }),
        onDrop: ({ source }) => {
          state.set({ isDropTarget: false });
          const sourceTabsMetaId = source.data.tabsMetaId as string;
          const sourceWasEmptied = moveTab(uiStore, {
            draggedId: source.data.id as string,
            sourceTabsMetaId,
            targetTabsMetaId: tabsMetaId,
            insertBeforeId: id,
          });
          if (sourceWasEmptied) layoutApi.closePane(sourceTabsMetaId);
        },
      }),
      touchCleanup,
    );
  }, [tab.id, tabsMetaId]);

  return (
    <div
      ref={state.ref("tabEl")}
      className={cn(
        "cursor-pointer shrink-0 px-1 border-b-2 border-outline font-medium text-sm focus:outline-none select-none",
        !isCurrentTab && "opacity-50 hover:opacity-80",
        state.isDragging && "opacity-30",
        state.isDropTarget && "border-l-2 border-l-blue-400",
        isDropAtEnd && "border-r-2 border-r-blue-400",
      )}
      onClick={onClickTab}
    >
      <div className={"flex items-center px-1 py-0.5 border text-sm border-on-background/20"}>
        <pre className="p-1">{tab.title}</pre>

        {isCurrentTab && (
          <>
            <BasicPopover
              trigger={<DotsThreeOutlineIcon weight="thin" className="cursor-pointer size-4 text-on-background/80" />}
              triggerClassName="flex items-center self-stretch px-2 -mx-1" // wider than the icon, easier to hit
              className={tabMenuClass}
              positionerClassName="z-10000"
              arrowClassName="hidden"
              side="bottom"
              anchor={state.tabEl}
              align="start"
              sideOffset={2}
            >
              {tab.pausable === true && (
                <>
                  <button
                    type="button"
                    title={tab.disabled ? "resume" : "pause"}
                    className={popoverButtonClass}
                    onPointerDown={() =>
                      uiStoreApi.setUiMeta(tab.id, (draft) => {
                        draft.disabled = !draft.disabled;
                        delete draft.autoPaused;
                      })
                    }
                  >
                    {tab.disabled ? (
                      <PlayIcon className="size-3.5" weight="fill" />
                    ) : (
                      <PauseIcon className="size-3.5" weight="fill" />
                    )}
                  </button>
                  <span className="self-stretch w-px my-1 bg-on-background/15" />
                </>
              )}
              <button
                type="button"
                title="zoom out"
                className={popoverButtonClass}
                onPointerDown={() => zoomTab(uiStoreApi, tab.id, -zoomStep)}
              >
                <MinusIcon className="size-3.5" />
              </button>
              <button
                type="button"
                title="reset zoom"
                className={cn(popoverButtonClass, "w-10 tabular-nums")}
                onPointerDown={() => zoomTab(uiStoreApi, tab.id, 1 - (tab.zoom ?? 1))}
              >
                {Math.round((tab.zoom ?? 1) * 100)}%
              </button>
              <button
                type="button"
                title="zoom in"
                className={popoverButtonClass}
                onPointerDown={() => zoomTab(uiStoreApi, tab.id, zoomStep)}
              >
                <PlusIcon className="size-3.5" />
              </button>
              <span className="self-stretch w-px my-1 bg-on-background/15" />
              {themeChoices.map(({ key, Icon }) => (
                <button
                  key={key}
                  type="button"
                  title={`${key} theme`}
                  className={cn(popoverButtonClass, key === chosenTheme && "bg-on-background/15 text-on-background")}
                  onPointerDown={() => uiStoreApi.setUiMeta(tab.id, (draft) => void (draft.theme = key))}
                >
                  <Icon className="size-3.5" />
                </button>
              ))}
            </BasicPopover>
            <button
              type="button"
              title={state.closeArmed ? "press again to close" : "close tab"}
              className={cn(closeButtonClass, state.closeArmed && closeArmedClass)}
              onClick={state.onClickClose}
            >
              <XIcon className="size-3" />
            </button>
          </>
        )}
      </div>
    </div>
  );
}

/** The tab back goes to: the one last focused in this Tabs, besides its current */
function backTabOf({ byId, persistedPanes }: UiStoreState, tabsId: string): string | null {
  const current = (byId[tabsId]?.meta as TabsUiMeta | undefined)?.currentTabId;
  return persistedPanes.focusedTabIds?.find((id) => id !== current && byId[id]?.meta.parentId === tabsId) ?? null;
}

/** Moves a tab before `insertBeforeId`, else last — true if that emptied another Tabs */
function moveTab(
  uiStore: typeof import("@npc-cli/ui-sdk/ui.store").uiStore,
  opts: {
    draggedId: string;
    sourceTabsMetaId: string;
    targetTabsMetaId: string;
    insertBeforeId?: string;
  },
): boolean {
  let sourceWasEmptied = false;
  uiStore.setState((draft) => {
    const sourceMeta = draft.byId[opts.sourceTabsMetaId]?.meta as TabsUiMeta | undefined;
    const targetMeta = draft.byId[opts.targetTabsMetaId]?.meta as TabsUiMeta | undefined;
    const draggedTab = draft.byId[opts.draggedId];
    if (!sourceMeta || !targetMeta || !draggedTab) return;
    if (opts.insertBeforeId === opts.draggedId) return;

    sourceMeta.items = sourceMeta.items.filter((id) => id !== opts.draggedId);

    if (opts.sourceTabsMetaId !== opts.targetTabsMetaId) {
      if (sourceMeta.currentTabId === opts.draggedId) {
        sourceMeta.currentTabId = sourceMeta.items[0];
      }
      sourceWasEmptied = sourceMeta.items.length === 0;
      draggedTab.meta.parentId = opts.targetTabsMetaId;
      targetMeta.currentTabId = opts.draggedId;
    }

    const idx = opts.insertBeforeId === undefined ? -1 : targetMeta.items.indexOf(opts.insertBeforeId);
    targetMeta.items.splice(idx === -1 ? targetMeta.items.length : idx, 0, opts.draggedId);
  });
  return sourceWasEmptied;
}

/** Scales a tab's content by `by` more, within `zoomRange` */
function zoomTab(uiStoreApi: TabHeaderItemProps["uiStoreApi"], tabId: string, by: number) {
  uiStoreApi.setUiMeta(tabId, (draft) => {
    const zoom = Math.round(((draft.zoom ?? 1) + by) * 10) / 10;
    const clamped = Math.min(Math.max(zoom, zoomRange[0]), zoomRange[1]);
    if (clamped === 1) delete draft.zoom;
    else draft.zoom = clamped;
  });
}

/** Sized and placed as a tab's box, so it lines up with them */
const backButtonClass = tw(
  "shrink-0 self-end mx-1 mb-0.5 px-1 py-0.5 border border-on-background/20 cursor-pointer enabled:hover:bg-on-background/10 disabled:cursor-default disabled:opacity-30",
);

/** A row below the tab */
const tabMenuClass = tw(
  "h-8 p-0.5 flex items-center gap-0.5 rounded-md bg-button-background text-on-background text-xs border-on-background/15 shadow-lg shadow-black/20 dark:shadow-black/50",
);
const popoverButtonClass = tw(
  "grid place-items-center size-6 rounded cursor-pointer text-on-background/70 transition-colors hover:bg-on-background/10 hover:text-on-background",
);
const zoomStep = 0.1;
const closeButtonClass = tw(
  "grid place-items-center size-5 ml-0.5 rounded border border-transparent cursor-pointer text-on-background/60 transition-colors hover:text-on-background hover:bg-on-background/10",
);
/** Armed, a second press closes the tab */
const closeArmedClass = tw(
  "text-[#900] border-on-background/30 hover:text-[#900] dark:text-[#f99] dark:hover:text-[#f99]",
);
const closeArmMs = 3000;
/** A tab's theme: the page's, or always light or dark */
const themeChoices = [
  { key: "auto", Icon: CircleHalfIcon },
  { key: "light", Icon: SunIcon },
  { key: "dark", Icon: MoonIcon },
] as const;
const zoomRange = [0.5, 2] as const;

const noopTouchCleanup = Object.assign(() => {}, { resetDraggable() {} });

/** On touch devices, only allow drag after a 300ms long press. */
function setupTouchLongPressDrag(el: HTMLElement) {
  if (!("ontouchstart" in window)) return noopTouchCleanup;

  let timer = 0;
  const setDrag = (v: boolean) => el.setAttribute("draggable", String(v));
  const cancel = () => {
    clearTimeout(timer);
    setDrag(false);
  };
  const start = () => {
    timer = window.setTimeout(() => setDrag(true), 300);
  };

  setDrag(false);
  el.addEventListener("touchstart", start, { passive: true });
  el.addEventListener("touchmove", cancel, { passive: true });
  el.addEventListener("touchend", cancel);

  return Object.assign(
    () => {
      cancel();
      el.removeEventListener("touchstart", start);
      el.removeEventListener("touchmove", cancel);
      el.removeEventListener("touchend", cancel);
    },
    { resetDraggable: () => setDrag(false) },
  );
}
