import { useAutorun } from "@npc-cli/ui__autorun-world-jsh/store";
import { cn, Tip, tw, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { Picker } from "@npc-cli/util/picker";
import {
  ArrowSquareOutIcon,
  DotsSixVerticalIcon,
  FileTextIcon,
  MinusIcon,
  PlayCircleIcon,
  XIcon,
} from "@phosphor-icons/react";
import { memo, useContext, useEffect, useMemo } from "react";
import { ArticlePane, ArticleSessionPicker } from "../article/ArticlePane";
import { articleFolderOf, articleKeys } from "../articles";
import { ChatWindow } from "../chat/ChatWindow";
import { SkipNetContext, TitleSlotContext } from "../context";
import { ItemPane } from "../ItemPane";
import type { SkipNetUiMeta, SkipNetWindow } from "../schema";
import { titlePickerPopupClass } from "./classes";
import { FolderFilter } from "./FolderFilter";
import { FolderCount, FolderWindow } from "./FolderWindow";
import { titleOf } from "./windows";

/**
 * A window's frame: a title bar with close and windowshade boxes. On the desktop the bar drags it, stacked only its grip.
 * A tap on a folded one's bar unfolds it, its windowshade box greyed. Stacked, a tap folds the front one too.
 * With a mouse a double-click folds or unfolds any, a single click only fronting it.
 */
export const Window = memo(function Window(props: WindowProps) {
  const { front, items, peek, showAll, stack, win } = props;
  const stacked = stack !== undefined;
  /** Stacked on touch, its bar and boxes are finger-sized */
  const big = stacked && touchDevice;
  const state = useContext(SkipNetContext);
  const shaded = win.shadedH !== undefined;
  const title = titleOf(win, items);
  const hiddenFolders = win.hiddenFolders ?? [];
  /** Articles with a command its World autoruns */
  const { entries } = useAutorun(state.meta.worldKey);
  const autorunKeys = useMemo(() => new Set(entries.map((x) => x.articleKey)), [entries]);
  /** Folds it, or unfolds it if folded */
  const fold = () => (stack ? (shaded ? stack.expand : stack.collapse)(win.id) : state.toggleShade(win.id));
  const frame = useStateRef(
    (): FrameState => ({
      downAt: { x: 0, y: 0 },
      folding: false,
      mouse: false,
      wasShaded: shaded,
      titleSlot: null,

      isBarClick(e) {
        // a portalled popup's clicks bubble here through React
        if (!e.currentTarget.contains(e.target as Node)) return false;
        if ((e.target as HTMLElement).closest("button, [data-stack-grip]") !== null) return false;
        return Math.hypot(e.clientX - frame.downAt.x, e.clientY - frame.downAt.y) <= clickSlopPx;
      },
      setTitleSlot(el) {
        if (el !== frame.titleSlot) frame.set({ titleSlot: el });
      },
    }),
  );

  /** Folding on the desktop: from the render it was folded in, so its body never drops out for a frame */
  const folding = frame.folding || (shaded && !frame.wasShaded && !stacked);
  /** Its contents show: open, folding on the desktop, or folded but being dragged open */
  const bodied = !shaded || peek === true || folding;

  // folded on the desktop, its body stays whilst the grid eases it to its bar
  useEffect(() => {
    const folded = shaded && !frame.wasShaded && !stacked;
    frame.wasShaded = shaded;
    if (!folded) return;
    frame.set({ folding: true });
    const timeoutId = window.setTimeout(() => frame.set({ folding: false }), foldMs);
    return () => window.clearTimeout(timeoutId);
  }, [shaded, stacked]);

  return (
    <div
      data-front={front || undefined}
      className={cn(
        // folded on the desktop its bar overflows its one row, past the gap below
        shaded && !stacked && !folding ? "w-full" : "size-full",
        // never below its bar, which its one row is shorter than
        folding && "overflow-hidden min-h-min",
        "flex flex-col bg-mac-window text-mac-text border border-mac-edge shadow-[1px_1px_0_var(--color-mac-shadow)]",
        // stacked, edge to edge: only a line between windows
        stack && cn("border-x-0 border-t-0 shadow-none", stack.last && "border-b-0"),
      )}
    >
      <header
        data-stack-bar={stacked || undefined}
        className={cn(
          "relative shrink-0 flex items-center justify-between gap-2 px-1.5 bg-mac-title select-none touch-none",
          big && "text-sm",
          big ? "h-12" : "h-7",
          stacked ? stackedBarClass : "skip-net-drag cursor-grab active:cursor-grabbing",
          bodied && "border-b border-mac-edge",
        )}
        onPointerDown={(e) => {
          frame.downAt = { x: e.clientX, y: e.clientY };
          frame.mouse = e.pointerType === "mouse";
        }}
        onClick={(e) => {
          if (frame.mouse || (!stacked && !shaded) || !frame.isBarClick(e)) return;
          if (state.pressedFrontId !== win.id && !shaded) return; // a tap on an open window behind only fronts it
          fold();
        }}
        onDoubleClick={(e) => void (frame.mouse && frame.isBarClick(e) && fold())}
      >
        {front && (
          // fainter stacked, where the grips' dots sit on them
          <span className={cn("absolute inset-x-1 inset-y-0.75", stacked && "opacity-40")} style={stripesStyle} />
        )}
        {stacked && (
          <Tip content="drag to resize">
            <span data-stack-grip className={cn(gripClass, "shrink-0 -mx-1", big ? "w-7" : "w-4")}>
              <DotsSixVerticalIcon weight="bold" className={big ? "size-4" : "size-3"} />
            </span>
          </Tip>
        )}
        <span
          className={cn(
            // it truncates to its minimum before the session picker beside it is clipped
            "relative min-w-0 shrink-[10] px-2 bg-mac-title",
            win.kind === "article" ? articleTitleClass : "truncate",
            front ? "font-bold" : "text-mac-muted",
            big ? "text-base" : "text-sm",
          )}
          // at least its first 8 characters, e.g. scp-1000
          style={{ "--title-min": `${Math.min(8, title.length)}ch` } as React.CSSProperties}
        >
          {win.kind === "article" ? (
            <>
              <span className="truncate">{title}</span>
              <Picker
                chevronOnly
                value={title}
                options={articleKeys.filter((x) => !hiddenFolders.includes(articleFolderOf(x) ?? ""))}
                header={
                  <FolderFilter
                    hidden={hiddenFolders}
                    onToggle={(folder) =>
                      state.setWindow(win.id, {
                        hiddenFolders: hiddenFolders.includes(folder)
                          ? hiddenFolders.filter((x) => x !== folder)
                          : [...hiddenFolders, folder],
                      })
                    }
                  />
                }
                // shaded, it has no body to fit, which would leave it hidden
                onChange={(articleKey) => state.setWindow(win.id, { articleKey, fit: shaded ? undefined : true })}
                optionIcon={(articleKey) => {
                  const Icon = articleFolderOf(articleKey) === "video" ? PlayCircleIcon : FileTextIcon;
                  const autoruns = autorunKeys.has(articleKey);
                  const subbed = hasChangedNames(state.meta.fenceSubs, articleKey);
                  return (
                    <span className="relative shrink-0">
                      <Icon
                        weight="bold"
                        className={cn("size-4", autoruns ? "text-yellow-400" : "opacity-60")}
                        aria-label={autoruns ? "autoruns" : undefined}
                      />
                      {subbed && <span aria-label="names changed" className={subbedDotClass} />}
                    </span>
                  );
                }}
                optionAction={{
                  title: "open in a new window",
                  icon: () => <ArrowSquareOutIcon weight="bold" className="size-4" />,
                  onAction: (articleKey) => state.open({ kind: "article", articleKey }, { fresh: true, below: win.id }),
                }}
                title="change article"
                className={articlePickerClass}
                popupClassName={titlePickerPopupClass}
              />
            </>
          ) : (
            title
          )}
        </span>
        {big && (
          // a second grip, unmarked, filling the bar between the title and the picker, easier to find with a thumb
          <Tip content="drag to resize">
            <span data-stack-grip className={cn(gripClass, "flex-1 min-w-0")} />
          </Tip>
        )}
        <span className={cn("relative min-w-0 overflow-hidden flex items-center gap-1", !big && "ml-auto")}>
          <span ref={frame.setTitleSlot} className="min-w-0 flex items-center gap-1 bg-mac-title" />
        </span>
        {/* Show All closes it by a badge of its own instead */}
        {!(showAll && !stacked) && (
          <>
            <Tip content={shaded ? undefined : "collapse"}>
              <button
                type="button"
                disabled={shaded} // greyed whilst folded, keeping the bar's boxes in place
                className={cn(boxClass, big && bigBoxClass, "disabled:opacity-35 disabled:cursor-default")}
                onClick={() => (stack ? stack.collapse(win.id) : state.toggleShade(win.id))}
              >
                <MinusIcon weight="bold" className={boxIconClass(big)} />
              </button>
            </Tip>
            <CloseBox big={big} onClose={() => (stack ? stack.close(win.id) : state.close(win.id))} />
          </>
        )}
      </header>
      {!bodied && (win.kind === "article" || win.kind === "folder") && (
        // folded, its session or item count still shows in its bar
        <TitleSlotContext.Provider value={frame.titleSlot}>
          {win.kind === "article" ? <ArticleSessionPicker win={win} /> : <FolderCount win={win} />}
        </TitleSlotContext.Provider>
      )}
      {bodied && (
        <div
          className={cn(
            "flex-1 min-h-0 overflow-hidden",
            stacked && "transition-opacity duration-150 starting:opacity-0",
          )}
        >
          <TitleSlotContext.Provider value={frame.titleSlot}>
            <WindowBody win={win} />
          </TitleSlotContext.Provider>
        </div>
      )}
    </div>
  );
}, sameWindowProps);

/** Its first press arms it red, a second within `confirmMs` closes the window */
// biome-ignore lint/style/useComponentExportOnlyModules: Biome misses the memo'd `Window`, so thinks this file exports none
function CloseBox({ big, onClose }: { big: boolean; onClose(): void }) {
  const box = useStateRef(
    (): CloseBoxState => ({
      armed: false,
      timeoutId: 0,

      arm() {
        window.clearTimeout(box.timeoutId);
        box.timeoutId = window.setTimeout(box.disarm, confirmMs);
        box.set({ armed: true });
      },
      disarm() {
        window.clearTimeout(box.timeoutId);
        if (box.armed) box.set({ armed: false });
      },
    }),
  );
  useEffect(() => () => window.clearTimeout(box.timeoutId), []);
  const { armed } = box;
  return (
    <Tip content={armed ? "press again to close" : "close"}>
      <button
        type="button"
        className={cn(
          boxClass,
          big && bigBoxClass,
          armed && "bg-red-600 border-red-700 dark:border-red-400 text-white",
        )}
        onClick={() => (armed ? onClose() : box.arm())}
        onBlur={box.disarm}
      >
        <XIcon weight="bold" className={boxIconClass(big)} />
      </button>
    </Tip>
  );
}

// biome-ignore lint/style/useComponentExportOnlyModules: as `CloseBox`
function WindowBody({ win }: { win: SkipNetWindow }) {
  const state = useContext(SkipNetContext);
  switch (win.kind) {
    case "folder":
      return <FolderWindow win={win} />;
    case "chat":
      return <ChatWindow win={win} />;
    case "article":
      return <ArticlePane win={win} />;
    case "item":
      return (
        <ItemPane
          item={state.items.find((x) => x.key === win.itemKey)}
          itemKey={win.itemKey}
          worldKey={state.meta.worldKey}
          win={win}
        />
      );
  }
}

type WindowProps = {
  front: boolean;
  /** What jsh mounted on the World, as `state.items`, passed so a change re-renders it */
  items: JshCli.SkipNetItem[];
  /** Stacked and folded, it is being dragged open, so its contents show */
  peek?: boolean;
  /** As `state.showAll`, passed so a change re-renders it */
  showAll: boolean;
  /** Whilst stacked, whether it is last, so it has no line beneath, and how it eases away or to and from its bar */
  stack?: { last: boolean; close(id: string): void; collapse(id: string): void; expand(id: string): void };
  win: SkipNetWindow;
};

/** The same, unless what it shows changed. Its place and `z` are the grid's, so moving or fronting another leaves it be */
function sameWindowProps(a: WindowProps, b: WindowProps) {
  return (
    a.front === b.front &&
    a.items === b.items &&
    a.peek === b.peek &&
    a.showAll === b.showAll &&
    a.stack?.last === b.stack?.last &&
    sameShown(a.win, b.win)
  );
}

function sameShown(a: SkipNetWindow, b: SkipNetWindow) {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof SkipNetWindow>;
  return [...keys].every((key) => placeKeys.has(key) || a[key] === b[key]);
}

/** Where a window is, not what it shows */
const placeKeys = new Set<keyof SkipNetWindow>(["x", "y", "z", "stackFlex", "stackOrder"]);

type FrameState = {
  /** Folding on the desktop, its body kept until the grid has eased it to its bar */
  folding: boolean;
  /** Whether it was folded when last rendered, so only a fold animates */
  wasShaded: boolean;
  /** Where a press on the bar began, so a drag's release is not a click */
  downAt: { x: number; y: number };
  /** That press was a mouse's, so a double-click folds rather than a click */
  mouse: boolean;
  /** A click on the bar itself, not a box, grip or popup, and not the end of a drag */
  isBarClick(e: React.MouseEvent): boolean;
  /** Where its body shows things in its title bar (`InTitle`) */
  titleSlot: null | HTMLElement;
  setTitleSlot(el: null | HTMLElement): void;
};

type CloseBoxState = {
  /** A first press arms it, so a second closes the window */
  armed: boolean;
  timeoutId: number;
  arm(): void;
  disarm(): void;
};

const boxClass = tw(
  "skip-net-no-drag relative grid place-items-center size-4 shrink-0 border border-mac-edge dark:border-mac-text bg-mac-title text-mac-text cursor-pointer active:bg-mac-select",
);
/** A raised box on a touch-sized bar: lit above and left, shaded below and right, with a faint edge */
const bigBoxClass = tw(
  "size-6 rounded-sm border-mac-edge/40 dark:border-mac-text/15 shadow-[inset_1px_1px_0_rgb(255_255_255/0.12),inset_-1px_-1px_0_rgb(0_0_0/0.35)]",
);
/** A grid track, as a flex item's text would count wholly towards `min-w-min` */
const articleTitleClass = tw("grid grid-cols-[minmax(var(--title-min),max-content)_auto] items-center gap-1 min-w-min");
/** The chevron beside an article's title, which alone picks another */
const articlePickerClass = tw(
  "skip-net-no-drag h-5 px-1.5 py-0 rounded-sm border-0 bg-transparent text-current font-[inherit] text-[length:inherit] leading-none [&_svg]:text-current hover:bg-mac-select/15 data-popup-open:bg-mac-select/15",
);
/** A stacked bar. Dragged, it is tinted over its title too */
const stackedBarClass = tw(
  "cursor-pointer data-dragging:after:absolute data-dragging:after:inset-0 data-dragging:after:bg-mac-select/15 data-dragging:after:pointer-events-none",
);
/** A stacked bar's grip, marking it draggable. A tap on it never folds */
const gripClass = tw("relative grid place-items-center h-full cursor-row-resize text-mac-muted");
/** The x or minus in a box */
const boxIconClass = (big: boolean) => (big ? "size-3" : "size-2.5");
/** How far a press on a bar may move and still be a click */
const clickSlopPx = 4;
/** Milliseconds react-grid-layout's css eases a window's height */
const foldMs = 200;
/** How long a close box stays armed */
const confirmMs = 2500;
/** The front window's title bar is pinstriped */
const stripesStyle = {
  backgroundImage: "repeating-linear-gradient(to bottom, var(--color-mac-stripe) 0 1px, transparent 1px 2px)",
};

const touchDevice = isTouchDevice();
/** Has one of its fences names changed? Only those changed are kept. A fence's id is `{articleKey}#{hash}` */
function hasChangedNames(fenceSubs: SkipNetUiMeta["fenceSubs"], articleKey: string) {
  return Object.keys(fenceSubs ?? {}).some((fenceId) => fenceId.startsWith(`${articleKey}#`));
}

/** On an article's icon whilst one of its fences has names changed */
const subbedDotClass = tw("absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-sky-400");
