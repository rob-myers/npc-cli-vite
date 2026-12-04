import { cn, tw, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useContext, useEffect, useLayoutEffect, useMemo } from "react";
import { flushSync } from "react-dom";
import { SkipNetContext } from "../context";
import { deskStyle } from "./classes";
import { DesktopIcons } from "./DesktopIcons";
import { Window } from "./Window";
import { frontOf, stackOrdered } from "./windows";

/**
 * A narrow panel's windows as an accordion. A dragged bar moves the boundary between the windows either side, or unfolds one.
 * Dragged far enough, it offers to collapse one, or to move its own window that way.
 */
export function Stack() {
  const state = useContext(SkipNetContext);
  const { windows } = state.meta;
  const front = frontOf(windows);
  /** Fronting one never moves it */
  const ordered = useMemo(() => stackOrdered(windows), [windows]);

  const stack = useStateRef(
    (): StackState => ({
      choice: null,
      drag: null,
      moves: 0,
      rootEl: null,
      shownIds: null,
      unfoldingId: null,

      choiceAt(drag, e, dir) {
        const { container } = drag;
        const half = stackConfig.foldColumnPx / 2;
        const box = container.getBoundingClientRect();
        const x = e.clientX - box.left;
        // from where dragging back dismisses them, on to the view's edge
        const back = Math.min(Math.max(e.clientY - box.top - dir * stackConfig.cancelPx, 0), container.clientHeight);
        const [from, to] = dir > 0 ? [back, container.clientHeight] : [0, back];
        return {
          dir,
          over: "fold",
          x: Math.min(Math.max(x, half), container.clientWidth - half),
          top: container.scrollTop + from,
          height: to - from,
          width: container.clientWidth,
        };
      },
      close(id) {
        const el = stack.rootEl?.querySelector<HTMLElement>(`[data-stack-id="${id}"]`);
        if (el == null) return state.close(id);
        if (el.hasAttribute("data-easing")) return;
        // its frame eases away, the windows below following. Then it closes, nothing moving
        el.setAttribute("data-easing", "");
        Object.assign(el.style, { minHeight: "0px", maxHeight: `${el.offsetHeight}px`, overflow: "hidden" });
        void el.offsetHeight; // laid out from there, so the transition runs
        el.style.transition = `${easeTransition}, max-height ${stackConfig.easeMs}ms ease-in-out`;
        el.style.maxHeight = "0px";
        el.style.flexGrow = "0";
        window.setTimeout(() => state.close(id), stackConfig.easeMs);
      },
      collapse(id) {
        const el = stack.rootEl?.querySelector<HTMLElement>(`[data-stack-id="${id}"]`);
        const bar = el?.querySelector("header");
        if (el == null || bar == null || el.dataset.open !== "true") return state.toggleShade(id);
        if (el.hasAttribute("data-easing")) return; // a second press meanwhile, which would open it again
        // its frame eases to its bar, contents showing, the windows below following. Then it folds, nothing moving
        el.style.minHeight = `${el.offsetHeight}px`;
        // folded first, else its `min-h-32` returns for a moment
        stack.easeFrame(el, bar.offsetHeight, "0", () => flushSync(() => state.toggleShade(id)));
      },
      easeFrame(el, minPx, flexGrow, then) {
        el.setAttribute("data-easing", "");
        void el.offsetHeight; // laid out from where it is, so the transition runs
        el.style.transition = easeTransition;
        el.style.minHeight = `${minPx}px`;
        el.style.flexGrow = flexGrow;
        window.setTimeout(() => {
          then?.();
          el.style.transition = el.style.minHeight = "";
          el.removeAttribute("data-easing");
        }, stackConfig.easeMs);
      },
      easeOpen(el) {
        // held at its bar, then its frame eases to its share, the windows below following
        const share = el.style.flexGrow;
        el.style.minHeight = `${el.querySelector("header")?.offsetHeight ?? 0}px`;
        el.style.flexGrow = "0";
        stack.easeFrame(el, stackConfig.stackMinPx, share);
      },
      expand(id) {
        const el = stack.rootEl?.querySelector<HTMLElement>(`[data-stack-id="${id}"]`);
        if (el == null) return state.toggleShade(id);
        if (el.dataset.open === "true" || el.hasAttribute("data-easing")) return;
        flushSync(() => state.toggleShade(id));
        stack.easeOpen(el);
      },
      hoverChoice(e) {
        const { choice, drag } = stack;
        if (choice === null || drag === null) return;
        const x = e.clientX - drag.container.getBoundingClientRect().left;
        const over = Math.abs(x - choice.x) > stackConfig.foldColumnPx / 2 ? "move" : "fold";
        if (over === choice.over) return;
        stack.set({ choice: { ...choice, over } });
        drag.folding?.toggleAttribute("data-folding", over === "fold"); // dimmed, as it would fold
      },
      isEdge(drag, dir) {
        const ordered = stackOrdered(state.meta.windows);
        const i = ordered.findIndex((x) => x.id === drag.own);
        return dir < 0 ? i === 0 : i === ordered.length - 1;
      },
      onPointerDown(e) {
        const target = e.target as HTMLElement;
        const els = [...e.currentTarget.querySelectorAll<HTMLElement>("[data-stack-id]")];
        // a window's bottom edge drags as the next one's bar does: the same boundary
        const edgeOf = target.closest<HTMLElement>("[data-stack-edge]")?.closest<HTMLElement>("[data-stack-id]");
        const bar =
          edgeOf != null
            ? (els[els.indexOf(edgeOf) + 1]?.querySelector("header") ?? null)
            : target.closest(barControls) === null
              ? target.closest<HTMLElement>("[data-stack-bar]")
              : null;
        if (bar === null) return;
        e.preventDefault(); // else a press on an edge starts a text selection, which autoscrolls the window above
        const at = els.findIndex((el) => el.contains(bar));
        const open = els.filter((el) => el.dataset.open === "true");
        const folded = (el: undefined | HTMLElement) => (el !== undefined && el.dataset.open !== "true" ? el : null);
        stack.drag = {
          bar,
          container: e.currentTarget,
          own: els[at]?.dataset.stackId ?? "",
          foldedOwn: folded(els[at]),
          foldedPrev: folded(els[at - 1]),
          unfold: null,
          above: els.slice(0, at).findLast((el) => el.dataset.open === "true") ?? null,
          below: els.slice(at).find((el) => el.dataset.open === "true") ?? null,
          flexes: new Map(open.map((el) => [el, el.style.flexGrow])),
          folding: null,
          foldY: 0,
          heights: new Map(open.map((el) => [el, el.offsetHeight])),
          moved: false,
          y: e.clientY,
        };
        window.addEventListener("pointermove", stack.onPointerMove);
        window.addEventListener("pointerup", stack.onPointerUp);
        window.addEventListener("pointercancel", stack.onPointerUp);
      },
      onPointerMove(e) {
        const { drag } = stack;
        if (drag === null) return;
        const dy = e.clientY - drag.y;
        if (!drag.moved && Math.abs(dy) < stackConfig.dragStartPx) return;
        if (!drag.moved) {
          // the window above folded and dragged down, or its own folded and dragged up, unfolds
          const el = dy > 0 ? drag.foldedPrev : drag.foldedOwn;
          if (el !== null) {
            const shrink = dy > 0 ? drag.below : drag.above;
            drag.unfold = { el, from: el.offsetHeight, grow: 0, shrink, sign: dy > 0 ? 1 : -1 };
            stack.set({ unfoldingId: el.dataset.stackId ?? null }); // its contents mount, to be seen
          }
          stack.showDrag(drag, true);
        }
        drag.moved = true;
        if (drag.unfold !== null) return stack.unfoldTo(drag.unfold, drag.heights, drag.unfold.sign * dy);
        // once offered, the choices hold the drag, the finger only picking
        if (stack.choice !== null) {
          // dragged back the other way, away from them, they go and the drag resumes
          if ((e.clientY - drag.foldY) * stack.choice.dir > -stackConfig.cancelPx) return stack.hoverChoice(e);
          stack.set({ choice: null });
          drag.folding?.removeAttribute("data-folding");
          drag.folding = null;
        }
        if (drag.below === null) return;
        const dir = dy > 0 ? 1 : -1;
        if (drag.above === null) {
          // nothing open above to give room to: dragged far enough either way, it offers to collapse or move its own
          const own = drag.below.contains(drag.bar) ? drag.below : null;
          return stack.setFolding(e, drag, Math.abs(dy) > stackConfig.foldPx ? own : null, dir);
        }
        const above = drag.heights.get(drag.above) ?? 0;
        const total = above + (drag.heights.get(drag.below) ?? 0);
        const next = Math.min(Math.max(above + dy, stackConfig.stackMinPx), total - stackConfig.stackMinPx);
        // dragged well past either window's least height, letting go folds it: down, the bar's own window
        const folding =
          above + dy > total - stackConfig.stackMinPx + stackConfig.foldPx && drag.below.contains(drag.bar)
            ? drag.below
            : above + dy < stackConfig.stackMinPx - stackConfig.foldPx
              ? drag.above
              : null;
        stack.setFolding(e, drag, folding, dir);
        // written straight to the DOM whilst dragging, then saved once let go
        for (const [el, h] of drag.heights) {
          el.style.flexGrow = `${el === drag.above ? next : el === drag.below ? total - next : h}`;
        }
      },
      onPointerUp() {
        window.removeEventListener("pointermove", stack.onPointerMove);
        window.removeEventListener("pointerup", stack.onPointerUp);
        window.removeEventListener("pointercancel", stack.onPointerUp);
        const { drag } = stack;
        stack.drag = null;
        if (drag?.moved !== true) return;
        stack.showDrag(drag, false);
        if (drag.unfold !== null) {
          const { el, from, grow, shrink } = drag.unfold;
          el.removeAttribute("data-folding");
          stack.set({ unfoldingId: null });
          if (grow < stackConfig.foldPx) {
            el.style.height = "";
            for (const [x, flex] of drag.flexes) x.style.flexGrow = flex; // too little: it stays folded
            return;
          }
          const flexById = Object.fromEntries(
            [...drag.heights].map(([x, h]) => [x.dataset.stackId, x === shrink ? h - grow : h]),
          );
          // its shares as dragged, applied at once so the slide starts from there. Open, its share sizes it, not `height`
          flushSync(() =>
            state.setStackFlex({ ...flexById, [el.dataset.stackId as string]: from + grow }, el.dataset.stackId),
          );
          el.style.height = "";
          return;
        }
        if (drag.folding !== null) {
          const [choice, folding] = [stack.choice, drag.folding];
          stack.set({ choice: null });
          folding.removeAttribute("data-folding");
          // the shares kept as dragged, so nothing changes size after. A collapsed one keeps its own, for when it opens
          const foldId = folding.dataset.stackId as string;
          const flexById = sharesOf([...drag.heights.keys()].filter((el) => choice?.over === "move" || el !== folding));
          // let go anywhere but "move", it collapses
          if (choice?.over === "move") {
            stack.moves++; // the windows slide to their new places
            return state.moveInStack(drag.own, choice.dir, flexById);
          }
          state.setStackFlex(flexById);
          return stack.collapse(foldId);
        }
        state.setStackFlex(sharesOf([...drag.heights.keys()]));
      },
      setFolding(e, drag, folding, dir) {
        if (folding !== drag.folding) {
          drag.folding?.removeAttribute("data-folding");
          if (folding !== null) navigator.vibrate?.(10);
          drag.folding = folding;
          drag.foldY = e.clientY;
          // its own window first dragged up, or last dragged down, has nowhere to move: it just collapses
          const atEdge = folding !== null && stack.isEdge(drag, dir);
          folding?.setAttribute("data-folding", ""); // dimmed, as by default it collapses
          stack.set({ choice: folding === null || atEdge ? null : stack.choiceAt(drag, e, dir) });
        }
        stack.hoverChoice(e);
      },
      showDrag(drag, shown) {
        drag.bar.toggleAttribute("data-dragging", shown);
        if (shown) navigator.vibrate?.(10);
      },
      unfoldTo(unfold, heights, px) {
        const { el, from, shrink } = unfold;
        const room = shrink === null ? Number.POSITIVE_INFINITY : (heights.get(shrink) ?? 0) - stackConfig.stackMinPx;
        unfold.grow = Math.max(0, Math.min(px, room));
        // its frame grows to the finger, the window giving room shrinking as much
        el.style.height = `${from + unfold.grow}px`;
        el.toggleAttribute("data-folding", unfold.grow < stackConfig.foldPx);
        for (const [x, h] of heights) x.style.flexGrow = `${x === shrink ? h - unfold.grow : h}`;
      },
    }),
  );

  useEffect(() => stack.onPointerUp, []);

  // a window just added opens from its bar, so the others make room for it gradually
  useLayoutEffect(() => {
    const ids = ordered.map((x) => x.id);
    const added = stack.shownIds === null ? [] : ids.filter((id) => !stack.shownIds?.has(id));
    stack.shownIds = new Set(ids);
    for (const id of added) {
      const el = stack.rootEl?.querySelector<HTMLElement>(`[data-stack-id="${id}"]`);
      if (el?.dataset.open === "true") stack.easeOpen(el);
    }
  }, [ordered]);

  return (
    // `layoutScroll` so a slide is measured within its scroll
    <motion.div
      ref={(el) => void (stack.rootEl = el)}
      layoutScroll
      className="skip-net-stack relative flex-1 min-h-0 flex flex-col overflow-y-auto"
      style={deskStyle}
      onPointerDown={stack.onPointerDown}
    >
      {ordered.map((win, i) => {
        const open = win.shadedH === undefined;
        return (
          // only a move slides it to its new place. Any other change eases its share, its contents in step
          <motion.div
            key={win.id}
            layout="position"
            layoutDependency={stack.moves}
            transition={moveTransition}
            data-stack-id={win.id}
            data-open={open}
            className={cn(
              "relative",
              open ? "flex-1 min-h-32" : "shrink-0",
              foldingClass,
              state.showDesktop && "hidden",
            )}
            style={open ? { flexGrow: win.stackFlex ?? win.h } : undefined}
            onPointerDownCapture={() => state.bringToFront(win.id)}
          >
            <Window
              win={win}
              front={win.id === front?.id}
              items={state.items}
              peek={win.id === stack.unfoldingId}
              showAll={false}
              stack={{
                last: i === ordered.length - 1,
                close: stack.close,
                collapse: stack.collapse,
                expand: stack.expand,
              }}
            />
            {!touchDevice && i < ordered.length - 1 && <div data-stack-edge className={edgeClass} />}
          </motion.div>
        );
      })}
      <AnimatePresence>
        {stack.choice !== null && (
          // letting go over "move" moves, anywhere else collapses
          <motion.div
            key="choices"
            className={choicesClass}
            style={{ top: stack.choice.top, height: stack.choice.height }}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            <Choices choice={stack.choice} />
          </motion.div>
        )}
      </AnimatePresence>
      {/* with every window folded, the desk shows below their bars */}
      {(state.showDesktop || ordered.every((win) => win.shadedH !== undefined)) && <DesktopIcons layout="row" />}
    </motion.div>
  );
}

type StackState = {
  /** Offered once a drag passes the fold point: collapse the window it would fold, or move the bar's own that way */
  choice: null | Choice;
  /** The choices' columns, from the finger to the view's edge: "collapse" under it, "move" either side */
  choiceAt(drag: Drag, e: PointerEvent, dir: -1 | 1): Choice;
  /** Eases a window's frame away, then closes it, as its close box asks */
  close(id: string): void;
  /** Eases an open window to its bar, contents showing, then folds it, as its "-" box or a tap on its bar asks */
  collapse(id: string): void;
  /** Eases its frame to a least height and share, then clears the least height, `then` run first */
  easeFrame(el: HTMLElement, minPx: number, flexGrow: string, then?: () => void): void;
  /** Holds an open window at its bar's height, then eases it to its share */
  easeOpen(el: HTMLElement): void;
  /** Opens a folded window from its bar, as a tap on its bar asks */
  expand(id: string): void;
  /** Whether the dragged bar's window is first in the stack, `dir` up, or last, down: it has nowhere to move that way */
  isEdge(drag: Drag, dir: -1 | 1): boolean;
  /** Notes the choice under the finger: "move" beside the "collapse" column, which dims the window it would fold */
  hoverChoice(e: PointerEvent): void;
  /** A bar being dragged: the open windows either side of it, and each open window's height at the start */
  drag: null | {
    /** The bar dragged */
    bar: HTMLElement;
    /** The stack, which the choices are placed in */
    container: HTMLElement;
    /** Its window's id */
    own: string;
    /** Its own window, if folded */
    foldedOwn: null | HTMLElement;
    /** The window just above it, if folded */
    foldedPrev: null | HTMLElement;
    /** A folded window being dragged open, by `grow` px, `shrink` giving the room */
    unfold: null | Unfold;
    /** Each open window's share before the drag, restored if an unfold falls short */
    flexes: Map<HTMLElement, string>;
    /** Where the finger was as `folding` was set */
    foldY: number;
    /** The window letting go would fold, dragged well past its least height */
    folding: null | HTMLElement;
    above: null | HTMLElement;
    below: null | HTMLElement;
    heights: Map<HTMLElement, number>;
    moved: boolean;
    y: number;
  };
  onPointerDown(e: React.PointerEvent<HTMLDivElement>): void;
  onPointerMove(e: PointerEvent): void;
  onPointerUp(): void;
  /** Notes the window letting go would collapse, offering the choices unless its own has nowhere to move */
  setFolding(e: PointerEvent, drag: Drag, folding: null | HTMLElement, dir: -1 | 1): void;
  /** Marks the bar dragged, with a short buzz on touch */
  showDrag(drag: Drag, shown: boolean): void;
  /** How many times a window was moved up or down, so a move alone slides the windows */
  moves: number;
  rootEl: null | HTMLDivElement;
  /** The windows last shown, so one added opens from its bar. Null until mounted */
  shownIds: null | Set<string>;
  /** The folded window being dragged open, whose contents show meanwhile */
  unfoldingId: null | string;
  /** Grows a folded window's frame `px` towards the finger, within the room the other leaves */
  unfoldTo(unfold: Unfold, heights: Map<HTMLElement, number>, px: number): void;
};

/** Each window's share by id, as a drag has written them */
function sharesOf(els: HTMLElement[]): Record<string, number> {
  return Object.fromEntries(els.map((el) => [el.dataset.stackId, Number(el.style.flexGrow)]));
}

type Drag = NonNullable<StackState["drag"]>;

/** A column under the finger collapses, those beside it move. A label shows where it fits */
function Choices({ choice }: { choice: Choice }) {
  const { x, width, over } = choice;
  const half = stackConfig.foldColumnPx / 2;
  const move = choice.dir > 0 ? "move down" : "move up";
  const columns = [
    { left: 0, w: x - half, on: over === "move", label: move },
    { left: x - half, w: 2 * half, on: over === "fold", label: "collapse" },
    { left: x + half, w: width - x - half, on: over === "move", label: move },
  ];
  return columns.map(({ left, w, on, label }) => (
    <div key={left} className={cn(choiceAreaClass, on && "bg-mac-select/15")} style={{ left, width: w }}>
      {w >= stackConfig.choicePx && <span className={cn(choiceClass, on && choiceOverClass)}>{label}</span>}
    </div>
  ));
}

/** In the stack's pixels: the "collapse" column's centre `x`, and the columns' `top`, `height` and `width` */
type Choice = { dir: -1 | 1; over: "fold" | "move"; x: number; top: number; height: number; width: number };

/** `sign` is the way it opens: down for the window above, up for the bar's own */
type Unfold = { el: HTMLElement; from: number; grow: number; shrink: null | HTMLElement; sign: 1 | -1 };

/** A stacked window, dimmed whilst it would collapse, or whilst dragged open too little to stay */
const foldingClass = tw("transition-opacity data-folding:opacity-50");
/** Over the stack, holding the choices' areas */
const choicesClass = tw("pointer-events-none absolute inset-x-0 z-20");
const choiceAreaClass = tw("absolute inset-y-0 grid place-items-center transition-colors");
/** A choice's label */
const choiceClass = tw(
  "w-28 inline-flex items-center justify-center h-9 whitespace-nowrap rounded-full border border-mac-edge bg-mac-window text-mac-text text-sm leading-none font-bold shadow select-none",
);
/** The choice under the finger */
const choiceOverClass = tw("bg-mac-select text-mac-on-select");
/** A window's bottom edge, an invisible strip to drag with a mouse, as the desktop's edges are */
const edgeClass = tw("absolute inset-x-0 -bottom-1 z-10 h-2 cursor-row-resize");
/** What a press on a bar works, rather than dragging it, e.g. the article picker's chevron */
const barControls = "button, a, input";
const touchDevice = isTouchDevice();

const stackConfig = {
  /** Pixels a bar moves before it drags */
  dragStartPx: 6,
  /** An open window's least height, as its `min-h-32` */
  stackMinPx: 128,
  /** Pixels past a window's least height a bar is dragged to be offered the choices */
  foldPx: 40,
  /** Pixels the finger moves back, away from the choices, to dismiss them */
  cancelPx: 24,
  /** The "collapse" column's width, a little over its label's */
  foldColumnPx: 128,
  /** A label's width, as its `w-28` */
  choicePx: 112,
  /** How long a window takes to ease to or from its bar */
  easeMs: 300,
} as const;

const easeTransition = `flex-grow ${stackConfig.easeMs}ms ease-in-out, min-height ${stackConfig.easeMs}ms ease-in-out`;
/** A window's slide to its new place in the stack, after a move */
const moveTransition = { duration: 0.25, ease: "easeOut" } as const;
