import { cn, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { Picker } from "@npc-cli/util/picker";
import {
  ArrowArcLeftIcon,
  ArrowDownIcon,
  ArrowUpIcon,
  BracketsCurlyIcon,
  CaretRightIcon,
  CheckIcon,
  ClipboardTextIcon,
  DotsThreeVerticalIcon,
  EraserIcon,
  type Icon,
  type IconWeight,
  KeyReturnIcon,
  PauseIcon,
  PlayIcon,
  SkullIcon,
} from "@phosphor-icons/react";
import { type MotionValue, motion, useMotionValue } from "motion/react";
import React from "react";
import { spawnBgPausedDefault, type ValueSyntax } from "../shell/const";
import type { Session } from "../shell/session";
import { sessionApi } from "../shell/session";
import { getTtyStore } from "../shell/storage";

export function TtyMenu(props: Props & { stateRef?: React.RefObject<State | null> }) {
  /** Per session, so two ttys don't share one menu position — see `shell/storage.ts` */
  const store = getTtyStore(props.session.key);

  const state = useStateRef<State>(
    (): State => ({
      dragged: false,
      lastClipboardRead: "",
      minY: 40,
      motionY: null as any,
      rootEl: null as any,
      /**
       * Given `props.disabled`, should interactively spawned
       * background processes also start paused?
       */
      spawnBgPaused: spawnBgPausedDefault,
      touchMenuOpen: true,
      xterm: props.session.ttyShell.xterm,

      getMaxY() {
        return Math.max(state.minY, (props.constraintsRef.current?.clientHeight ?? 400) - 300);
      },
      getClampedY(v: number) {
        return Math.min(state.getMaxY(), Math.max(state.minY, v));
      },
      onResize() {
        // `jump` ends any ease after a drag, which would undo it
        state.motionY.jump(state.getClampedY(state.motionY.get()));
        state.update();
      },
      contOrStopInteractive() {
        switch (props.canContOrStop) {
          case "CONT":
            sessionApi.kill(props.session.key, [0], { CONT: true, GROUP: true });
            break;
          case "STOP":
            sessionApi.kill(props.session.key, [0], { STOP: true, GROUP: true });
            break;
        }
      },
      async onClickMenu(e: React.MouseEvent) {
        const act = (e.target as HTMLElement).closest<HTMLElement>("[data-act]")?.dataset.act;
        if (act === undefined) {
          return; // e.g. the gap between buttons
        }
        state.xterm.xterm.scrollToBottom();

        switch (act) {
          case "paste":
            try {
              state.lastClipboardRead = await navigator.clipboard.readText();
            } catch {}
            state.xterm.spliceInput(state.lastClipboardRead);
            break;
          case "ctrl-c":
            sessionApi.killSessionLeader(props.session.key);
            break;
          case "enter":
            if (!state.xterm.warnIfNotReady()) {
              // avoid sending 'newline' whilst 'await-prompt'
              state.xterm.queueCommands([{ key: "newline" }]);
            }
            break;
          case "delete":
            state.xterm.deletePreviousWord();
            break;
          case "clear":
            state.xterm.clearScreen();
            break;
          case "up":
            state.xterm.reqHistoryLine(+1);
            break;
          case "down":
            state.xterm.reqHistoryLine(-1);
            break;
        }
        // on mobile avoid close keyboard
        state.xterm.xterm.focus();
      },
      setSyntax(syntax) {
        store.patch({ syntax });
        state.update();
      },
      setSpawnBgPaused(next = !state.spawnBgPaused) {
        state.spawnBgPaused = next;
        props.session.ttyShell.spawnBgPaused = state.spawnBgPaused;
        state.update();
      },
      toggleKeys() {
        store.patch({ menuKeysOpen: !store.read().menuKeysOpen });
        state.update();
      },
      toggleTouchMenu() {
        const next = !state.touchMenuOpen;
        state.touchMenuOpen = next;
        store.patch({ menuOpen: next });
        state.update();
      },
    }),
    { deps: [props.canContOrStop] },
  );

  const y = useMotionValue(state.getClampedY(store.read().menuY));
  state.motionY = y;
  state.xterm = props.session.ttyShell.xterm;
  if (props.stateRef) (props.stateRef as React.RefObject<State | null>).current = state;

  React.useMemo(() => {
    state.xterm.setCanType(true);
    state.touchMenuOpen = store.read().menuOpen;
  }, []);

  const { menuKeysOpen: keysOpen, syntax } = store.read();

  return (
    <motion.div
      ref={state.ref("rootEl")}
      className={cn(
        "pointer-events-none",
        "absolute z-2 top-0 right-0 touch-none",
        "transition-opacity duration-300 delay-300 opacity-100 starting:opacity-0",
        "text-sm leading-none border-none",
      )}
      // one square per button, enlarged for fingers
      style={{ y, ...({ "--menu-width": isTouchDevice() ? "44px" : "32px" } as React.CSSProperties) }}
      drag="y"
      dragConstraints={{ top: state.minY, bottom: state.getMaxY() }}
      dragMomentum={false}
      onDragStart={() => {
        state.dragged = true;
      }}
      onDragEnd={() => {
        const clamped = state.getClampedY(y.get());
        y.set(clamped);
        store.patch({ menuY: clamped });
        requestAnimationFrame(() => {
          state.dragged = false;
        });
      }}
      onClick={(e: React.MouseEvent) => {
        if (state.dragged) {
          state.dragged = false;
          return;
        }
        state.onClickMenu(e);
      }}
    >
      <div
        className={cn(
          "flex items-start transition-transform duration-500",
          state.touchMenuOpen ? "translate-x-0" : "translate-x-(--menu-width)",
        )}
      >
        {/* stays put when the menu slides away, so it can bring it back */}
        <div className="flex flex-col touch-none *:pointer-events-auto">
          <div
            className={cn(itemCss, "rounded-l bg-term-surface/90 border border-term-border backdrop-blur-xs")}
            title={state.touchMenuOpen ? "hide controls" : "show controls"}
            onClick={(e) => {
              e.stopPropagation();
              if (!state.dragged) state.toggleTouchMenu();
            }}
          >
            <CaretRightIcon className={cn(iconSizeCss, !state.touchMenuOpen && "rotate-180")} weight="bold" />
          </div>

          {props.canContOrStop != null && (
            <div
              className={cn(itemCss, statusCss, "text-term-ok")}
              onClick={(e) => {
                e.stopPropagation();
                if (!state.dragged) state.contOrStopInteractive();
              }}
              title={props.canContOrStop === "CONT" ? "resume interactive" : "pause interactive"}
            >
              {props.canContOrStop === "CONT" ? (
                <PlayIcon className={iconSizeCss} weight="fill" />
              ) : (
                <PauseIcon className={iconSizeCss} weight="fill" />
              )}
            </div>
          )}

          {props.disabled && (
            <div
              className={cn(
                itemCss,
                statusCss,
                "font-mono text-[0.7rem] tracking-wider",
                state.spawnBgPaused ? "text-term-faint" : "text-term-accent",
              )}
              onClick={(e) => {
                e.stopPropagation();
                if (!state.dragged) state.setSpawnBgPaused();
              }}
              title={state.spawnBgPaused ? "spawning background paused" : "spawning background unpaused"}
            >
              BG
            </div>
          )}
        </div>

        <div
          className={cn(
            "max-h-full overflow-auto flex flex-col mb-8 w-(--menu-width)",
            "rounded-bl border border-r-0 border-term-border bg-term-surface/90 backdrop-blur-xs",
            "divide-y divide-term-border-subtle",
            "*:pointer-events-auto touch-none",
          )}
        >
          <Picker
            title="how a returned value prints"
            titleSide="left"
            value={syntax}
            options={syntaxes}
            optionIcon={(x) => <CheckIcon className={cn("size-3", x !== syntax && "invisible")} weight="bold" />}
            shown={() => <BracketsCurlyIcon className={iconSizeCss} weight="bold" />}
            className={cn(itemCss, "rounded-none border-0 bg-transparent px-0 py-0")}
            popupClassName="font-mono"
            onChange={state.setSyntax}
          />
          <div
            className={cn(itemCss, keysOpen && "text-term-foreground")}
            title={keysOpen ? "hide keys" : "show keys"}
            onClick={(e) => {
              e.stopPropagation();
              if (!state.dragged) state.toggleKeys();
            }}
          >
            <DotsThreeVerticalIcon className={iconSizeCss} weight="bold" />
          </div>
          {keysOpen &&
            keys.map(({ act, title, Icon, weight, className }) => (
              <div key={act} className={cn(itemCss, className)} data-act={act} title={title}>
                <Icon className={iconSizeCss} weight={weight} />
              </div>
            ))}
        </div>
      </div>
    </motion.div>
  );
}

interface Props {
  canContOrStop: null | "CONT" | "STOP";
  constraintsRef: React.RefObject<HTMLDivElement | null>;
  disabled?: boolean;
  session: Session;
}

export type State = {
  dragged: boolean;
  /** Mobile may not permit 2nd paste, so cache it */
  lastClipboardRead: string;
  minY: number;
  motionY: MotionValue<number>;
  rootEl: HTMLDivElement | null;
  spawnBgPaused: boolean;
  touchMenuOpen: boolean;
  xterm: Session["ttyShell"]["xterm"];

  getMaxY(): number;
  getClampedY(v: number): number;
  onResize(): void;
  contOrStopInteractive(): void;
  onClickMenu(e: React.MouseEvent): Promise<void>;
  setSpawnBgPaused(next?: boolean): void;
  setSyntax(syntax: ValueSyntax): void;
  toggleKeys(): void;
  toggleTouchMenu(): void;
};

const syntaxes: ValueSyntax[] = ["full", "shallow", "single"];

/** The buttons under the ellipsis, each a key's `data-act` */
const keys: { act: string; title: string; Icon: Icon; weight?: IconWeight; className?: string }[] = [
  { act: "paste", title: "paste (Cmd+V)", Icon: ClipboardTextIcon },
  { act: "enter", title: "or press Enter", Icon: KeyReturnIcon, weight: "fill" },
  { act: "up", title: "or press Up", Icon: ArrowUpIcon, weight: "bold" },
  { act: "down", title: "or press Down", Icon: ArrowDownIcon, weight: "bold" },
  { act: "delete", title: "or press Backspace", Icon: EraserIcon, weight: "fill" },
  { act: "clear", title: "or press Ctrl+L", Icon: ArrowArcLeftIcon, weight: "fill" },
  { act: "ctrl-c", title: "or press Ctrl+C", Icon: SkullIcon, weight: "fill", className: "text-term-danger" },
];

/** One square button, sized by `--menu-width` so touch devices get bigger targets */
const itemCss = cn(
  "shrink-0 size-(--menu-width) flex justify-center items-center",
  "cursor-pointer text-term-muted transition-colors hover:bg-term-hover hover:text-term-foreground",
);
/** The always-visible column, distinguished from the sliding one */
const statusCss = cn("border-l border-y border-term-border bg-term-inset/90 backdrop-blur-xs");
const iconSizeCss = "size-[calc(var(--menu-width)*0.45)]";
