import { useAutorun } from "@npc-cli/ui__autorun-world-jsh/store";
import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { CaretRightIcon, DotsSixVerticalIcon, PlusIcon, SidebarSimpleIcon, XIcon } from "@phosphor-icons/react";
import { Allotment, type AllotmentHandle } from "allotment";
import type React from "react";
import { useContext, useEffect, useMemo } from "react";
import { ArticlePane } from "./article/ArticlePane";
import { articleFolders } from "./articles";
import { ChatWindow } from "./chat/ChatWindow";
import { SkipNetContext, TitleSlotContext } from "./context";
import { ItemPane } from "./ItemPane";
import type { SkipNetContent, SkipNetUiMeta, SkipNetWindow } from "./schema";
import { ChatIcon, DocumentIcon, FolderIcon, VideoFileIcon } from "./tree-icons";
import { frontOf, titleOf } from "./windows";

/**
 * A left pane of items, e.g. protocols, which slides shut, beside tabs of documents. Narrow, it is an overlay.
 * The tabs are `meta.windows`, the front one shown.
 */
export function Columns() {
  const state = useContext(SkipNetContext);
  const { narrow } = state;
  const docs = state.meta.windows;
  const active = frontOf(docs);

  const cols = useStateRef(
    (): ColumnsState => ({
      allotment: null,
      dragging: false,
      drawer: false,
      drawerEl: null,
      seen: new Set(),
      tabsEl: null,
      tree: false,

      onDragEnd([leftPx]) {
        cols.dragging = false;
        if (!state.narrow && leftPx > 0) state.setColumns({ leftPx });
      },
      onDrawerPointerDown(e) {
        const el = cols.drawerEl;
        if (el === null || e.button !== 0) return;
        e.preventDefault();
        const handle = e.currentTarget;
        handle.setPointerCapture(e.pointerId);
        const [startX, startPx] = [e.clientX, el.offsetWidth];
        const zoom = el.getBoundingClientRect().width / startPx;
        const maxPx = (el.parentElement?.clientWidth ?? startPx) - drawerGapPx;
        let px = startPx;
        el.style.transition = "none";
        const onMove = (e: PointerEvent) => {
          px = Math.min(startPx + (e.clientX - startX) / zoom, maxPx);
          el.style.width = `${Math.max(px, minDrawerPx)}px`;
          // narrower than its least, it slides off instead
          el.style.transform = px < minDrawerPx ? `translateX(${px - minDrawerPx}px)` : "";
        };
        const onEnd = () => {
          handle.removeEventListener("pointermove", onMove);
          handle.removeEventListener("lostpointercapture", onEnd);
          el.style.transition = "";
          el.style.transform = "";
          if (px < minDrawerPx * 0.6) {
            el.style.width = drawerWidth(state.meta.columns?.drawerPx);
            cols.set({ drawer: false });
          } else if (px !== startPx) {
            state.setColumns({ drawerPx: Math.max(px, minDrawerPx) });
          }
        };
        handle.addEventListener("pointermove", onMove);
        handle.addEventListener("lostpointercapture", onEnd);
      },
      onKeyDown(e) {
        if (e.key === "Escape" && (cols.drawer || cols.tree)) cols.set({ drawer: false, tree: false });
      },
      pick(content) {
        cols.set({ tree: false });
        state.open(content);
      },
      setLeftShut(leftShut) {
        state.setColumns({ leftShut });
      },
      toggleLeft() {
        if (state.narrow) cols.set({ drawer: !cols.drawer, tree: false });
        else cols.setLeftShut(!state.meta.columns?.leftShut);
      },
    }),
  );

  const paneShown = !narrow && !state.meta.columns?.leftShut;
  const leftShown = narrow ? cols.drawer : paneShown;
  /** With no documents there is only the tree */
  const treeShown = cols.tree || active === undefined;
  if (active !== undefined) cols.seen.add(active.id);

  useEffect(() => {
    window.addEventListener("keydown", cols.onKeyDown);
    return () => window.removeEventListener("keydown", cols.onKeyDown);
  }, []);

  // allotment re-shows a pane at the sliver it was dragged shut from
  useEffect(() => {
    if (paneShown && !cols.dragging) cols.allotment?.reset();
  }, [paneShown]);

  useEffect(() => {
    cols.tabsEl?.querySelector("[aria-selected=true]")?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active?.id]);

  return (
    <div className="relative flex-1 min-h-0 bg-mac-window [--separator-border:var(--color-mac-edge)]">
      {narrow && (
        // mounted whilst shut, so it slides both ways
        <>
          <div
            className={cn(
              backdropClass,
              "transition-opacity duration-200",
              !cols.drawer && "opacity-0 pointer-events-none",
            )}
            onClick={cols.toggleLeft}
          />
          <aside
            ref={cols.ref("drawerEl")}
            inert={!cols.drawer}
            className={cn(drawerClass, !cols.drawer && "-translate-x-full invisible")}
            style={{ width: drawerWidth(state.meta.columns?.drawerPx) }}
          >
            <LeftItems />
            <div className={drawerHandleClass} onPointerDown={cols.onDrawerPointerDown}>
              <span className="grid place-items-center w-3 h-10 rounded-r-sm border border-l-0 border-mac-edge bg-mac-title text-mac-muted">
                <DotsSixVerticalIcon weight="bold" className="size-3.5" />
              </span>
            </div>
          </aside>
        </>
      )}
      <Allotment
        ref={cols.ref("allotment")}
        separator={paneShown}
        // shut, only the button opens it, so a drag at this edge is always the outer border's
        className={paneShown ? undefined : "[&_.sash]:pointer-events-none!"}
        onDragStart={() => void (cols.dragging = true)}
        onDragEnd={cols.onDragEnd}
        onVisibleChange={(index, visible) => index === 0 && !state.narrow && cols.setLeftShut(!visible)}
      >
        <Allotment.Pane
          visible={paneShown}
          snap={!narrow}
          minSize={minLeftPx}
          preferredSize={state.meta.columns?.leftPx ?? "38%"}
        >
          <aside className="size-full flex flex-col">{paneShown && <LeftItems />}</aside>
        </Allotment.Pane>
        <Allotment.Pane minSize={minDocsPx}>
          <div className="relative size-full flex flex-col">
            {paneShown && (
              // marks the border as draggable. The sash over it takes the pointer
              <span className={gripClass}>
                <DotsSixVerticalIcon weight="bold" className="size-3" />
              </span>
            )}
            <div className="shrink-0 flex items-stretch h-9 bg-mac-title border-b border-mac-edge select-none">
              <Tip content={leftShown ? "hide the left column" : "show the left column"}>
                <button type="button" aria-pressed={leftShown} className={barButtonClass} onClick={cols.toggleLeft}>
                  <SidebarSimpleIcon weight={leftShown ? "fill" : "regular"} className="size-4" />
                </button>
              </Tip>
              <div ref={cols.ref("tabsEl")} role="tablist" className="min-w-0 flex overflow-x-auto scrollbar-none">
                {docs.map((win) => (
                  <div
                    key={win.id}
                    className={cn(tabClass, win.id === active?.id ? "bg-mac-window font-bold" : "text-mac-muted")}
                    onAuxClick={(e) => e.button === 1 && state.close(win.id)}
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={win.id === active?.id}
                      className="h-full pl-3 cursor-pointer"
                      onClick={() => {
                        cols.set({ tree: false });
                        state.bringToFront(win.id);
                      }}
                    >
                      {titleOf(win)}
                    </button>
                    <button
                      type="button"
                      aria-label="close"
                      className="grid place-items-center size-6 mx-1 rounded-sm cursor-pointer hover:bg-mac-text/15"
                      onClick={() => state.close(win.id)}
                    >
                      <XIcon weight="bold" className="size-2.5" />
                    </button>
                  </div>
                ))}
              </div>
              <Tip content="open a document">
                <button
                  type="button"
                  aria-expanded={treeShown}
                  className={barButtonClass}
                  onClick={() => cols.set({ tree: !cols.tree, drawer: false })}
                >
                  <PlusIcon weight="bold" className="size-4" />
                </button>
              </Tip>
            </div>

            <div className="relative flex-1 min-h-0">
              {docs.map((win) => cols.seen.has(win.id) && <Doc key={win.id} win={win} shown={win.id === active?.id} />)}
              {treeShown && (
                <>
                  <div className={backdropClass} onClick={() => cols.set({ tree: false })} />
                  <Tree docs={docs} onPick={cols.pick} />
                </>
              )}
            </div>
          </div>
        </Allotment.Pane>
      </Allotment>
    </div>
  );
}

/** Each item jsh mounted on the World, one above another */
function LeftItems() {
  const { items, meta } = useContext(SkipNetContext);
  return (
    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
      {items.length === 0 && <ItemPane itemKey="protocols" worldKey={meta.worldKey} />}
      {items.map((item) => (
        <section key={item.key} className="border-b border-mac-edge">
          <header className="h-9 px-3 flex items-center bg-mac-title font-bold select-none">{item.title}</header>
          <ItemPane item={item} itemKey={item.key} worldKey={meta.worldKey} />
        </section>
      ))}
    </div>
  );
}

/** A document under its own bar, e.g. of its session. Once seen it stays mounted, keeping its scroll */
function Doc({ shown, win }: { shown: boolean; win: SkipNetWindow }) {
  const doc = useStateRef(
    (): DocState => ({
      slotEl: null,

      setSlot(el) {
        if (el !== doc.slotEl) doc.set({ slotEl: el });
      },
    }),
  );
  return (
    <div className={cn("absolute inset-0 flex flex-col", !shown && "invisible")}>
      <div
        ref={doc.setSlot}
        className="shrink-0 h-7 px-3 flex items-center justify-end gap-2 border-b border-mac-edge/40"
      />
      <div className="flex-1 min-h-0">
        <TitleSlotContext.Provider value={doc.slotEl}>
          {win.kind === "chat" ? <ChatWindow win={win} /> : <ArticlePane win={win} />}
        </TitleSlotContext.Provider>
      </div>
    </div>
  );
}

/**
 * Every document by folder, over the one shown. Those open are bold.
 * An icon is yellow if its article autoruns, with a blue dot if its names were changed.
 */
function Tree({ docs, onPick }: { docs: SkipNetWindow[]; onPick(content: SkipNetContent): void }) {
  const state = useContext(SkipNetContext);
  const shutFolders = state.meta.columns?.shutFolders ?? [];
  const { entries } = useAutorun(state.meta.worldKey);
  const autorunKeys = useMemo(() => new Set(entries.map((x) => x.articleKey)), [entries]);
  return (
    <nav aria-label="documents" className={treeClass}>
      {articleFolders.map((folder) => (
        <details key={folder.key} open={!shutFolders.includes(folder.key)} className="group">
          <summary
            className={cn(summaryClass, treeRowClass)}
            onClick={(e) => {
              e.preventDefault(); // it opens by what is saved
              state.setColumns({
                shutFolders: shutFolders.includes(folder.key)
                  ? shutFolders.filter((x) => x !== folder.key)
                  : [...shutFolders, folder.key],
              });
            }}
          >
            <CaretRightIcon weight="bold" className="size-3! group-open:rotate-90" />
            <FolderIcon />
            {folder.key}
          </summary>
          {folder.articleKeys.map((articleKey) => (
            <button
              key={articleKey}
              type="button"
              className={cn(treeRowClass, "pl-9", docs.some((x) => x.articleKey === articleKey) && "font-bold")}
              onClick={() => onPick({ kind: "article", articleKey })}
            >
              <span
                role="img"
                aria-label={autorunKeys.has(articleKey) ? "autoruns" : undefined}
                className={cn("relative shrink-0", autorunKeys.has(articleKey) && autorunsClass)}
              >
                {folder.key === "video" ? <VideoFileIcon /> : <DocumentIcon />}
                {hasChangedNames(state.meta.fenceSubs, articleKey) && (
                  <span role="img" aria-label="names changed" className={changedDotClass} />
                )}
              </span>
              <span className="truncate">{articleKey}</span>
            </button>
          ))}
        </details>
      ))}
      <button
        type="button"
        className={cn(treeRowClass, "pl-7", docs.some((x) => x.kind === "chat") && "font-bold")}
        onClick={() => onPick({ kind: "chat" })}
      >
        <ChatIcon />
        chat
      </button>
    </nav>
  );
}

/** Any of its fences has a name replaced. A fence's id starts with its article's key */
function hasChangedNames(fenceSubs: SkipNetUiMeta["fenceSubs"], articleKey: string) {
  return Object.keys(fenceSubs ?? {}).some((fenceId) => fenceId.startsWith(`${articleKey}#`));
}

/** Its dragged width, always leaving some of the tabs showing */
function drawerWidth(px?: number) {
  return `min(${px === undefined ? "85%" : `${px}px`}, 100% - ${drawerGapPx}px)`;
}

type ColumnsState = {
  allotment: null | AllotmentHandle;
  /** The border is being dragged, so its pane is not resized meanwhile */
  dragging: boolean;
  /** Narrow, the left column is shown over the tabs */
  drawer: boolean;
  drawerEl: null | HTMLElement;
  /** Documents shown so far, which stay mounted */
  seen: Set<string>;
  tabsEl: null | HTMLDivElement;
  /** The directory tree is shown over the document */
  tree: boolean;
  /** Saves the left pane's width, unless dragged shut */
  onDragEnd(sizes: number[]): void;
  /** Drags the overlay's edge, saving its width, or sliding it shut */
  onDrawerPointerDown(e: React.PointerEvent<HTMLElement>): void;
  /** Escape closes either overlay */
  onKeyDown(e: KeyboardEvent): void;
  /** Opens a document in a tab, or shows the tab it has */
  pick(content: SkipNetContent): void;
  setLeftShut(leftShut: boolean): void;
  toggleLeft(): void;
};

type DocState = {
  /** Where its body shows its pickers (`InTitle`) */
  slotEl: null | HTMLElement;
  setSlot(el: null | HTMLElement): void;
};

/** Dragged narrower than half this, the left pane snaps shut */
const minLeftPx = 240;
const minDocsPx = 240;
/** Over allotment's own sash */
const drawerClass = tw(
  "absolute z-50 inset-y-0 left-0 flex flex-col bg-mac-window border-r border-mac-edge transition-[translate,transform,visibility] duration-200 ease-out",
);
/** Straddles the overlay's edge, wide enough for a thumb */
const drawerHandleClass = tw(
  "absolute inset-y-0 left-full -ml-2 w-7 pl-2 flex items-center cursor-col-resize touch-none",
);
const minDrawerPx = 200;
/** The least of the tabs left showing beside the overlay */
const drawerGapPx = 32;
const backdropClass = tw("absolute inset-0 z-40 bg-black/40");
const gripClass = tw(
  "absolute z-10 left-0 top-1/2 -translate-y-1/2 grid place-items-center w-2.5 h-9 rounded-r-sm border border-l-0 border-mac-edge bg-mac-title text-mac-muted pointer-events-none",
);
const barButtonClass = tw(
  "shrink-0 grid place-items-center w-9 cursor-pointer text-mac-text hover:bg-mac-text/10 aria-expanded:bg-mac-text/15",
);
const tabClass = tw("shrink-0 flex items-center border-r border-mac-edge text-sm");
const summaryClass = tw(
  "flex items-center gap-2 cursor-pointer select-none list-none [&::-webkit-details-marker]:hidden",
);
const treeClass = tw(
  "absolute z-50 left-4 top-2 w-72 max-w-[calc(100%-1rem)] max-h-[calc(100%-1rem)] overflow-y-auto scrollbar-thin py-1 bg-mac-window border border-mac-edge shadow-xl",
);
const treeRowClass = tw(
  "w-full flex items-center gap-2 px-3 py-1.5 text-sm text-left cursor-pointer hover:bg-mac-text/10 [&_svg]:size-4 [&_svg]:shrink-0",
);
const autorunsClass = tw("text-yellow-500 dark:text-yellow-400");
const changedDotClass = tw("absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-sky-400");
