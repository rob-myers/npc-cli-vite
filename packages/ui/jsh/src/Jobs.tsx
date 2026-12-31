import { Popover } from "@base-ui/react/popover";
import {
  type ExternalMessageProcessLeader,
  getPtagsPreview,
  type ProcessMeta,
  type ProcessStatus,
  ProcessTag,
  type Ptags,
  type Session,
  sessionApi,
  toProcessStatus,
} from "@npc-cli/cli";
import { tokenCss, tokenizeShell } from "@npc-cli/cli/shell/sh-tokens";
import { cn, ExhaustiveError, Tip, tw, useStateRef } from "@npc-cli/util";
import { error, throttle } from "@npc-cli/util/legacy/generic";
import {
  ArrowCounterClockwiseIcon,
  CheckIcon,
  CopyIcon,
  DotsSixVerticalIcon,
  FloppyDiskIcon,
  PauseIcon,
  PlayIcon,
  XIcon,
} from "@phosphor-icons/react";
import debounce from "debounce";
import { AnimatePresence, motion } from "motion/react";
import type React from "react";
import { useEffect, useMemo, useState } from "react";

/**
 * Visual reinterpretation of shell CLI `jobs`, for one tty's session.
 * Its library of commands is in SkipNet.
 */
export function Jobs(props: Props) {
  const state = useStateRef(
    (): State => ({
      copiedSrc: null,
      copiedTimeoutId: 0,
      debouncedUpdate: debounce(() => state.update(), 200, { immediate: true }),
      ordered: [],
      processes: [],
      reorder: throttle(() => state.set({ ordered: toOrdered(state.processes) }), 200),
      resetPids: new Set(),
      resetting: new Map(),
      sessionDisconnector: null,
      sessionKey: props.sessionKey,

      changeProcess(e) {
        const pid = Number(e.currentTarget.dataset.pid);
        const act = e.currentTarget.dataset.act as "kill" | "override" | "pause" | "reset" | "resume";

        switch (act) {
          case "kill":
            if (pid === 0) {
              sessionApi.killSessionLeader(state.sessionKey);
            } else {
              sessionApi.kill(state.sessionKey, [pid], { GROUP: true, SIGINT: true });
            }
            break;
          case "override": {
            const item = state.processes[pid];
            const ptag = e.currentTarget.dataset.ptag as string;
            // overridden goes back to its own, else is overridden
            const value = sessionApi.isPtagOverridden(state.sessionKey, pid, ptag)
              ? undefined
              : !getJobPtags(state.getSession(), pid)[ptag]?.has("true");
            if (value === undefined) delete item.overrides[ptag];
            else item.overrides[ptag] = value;
            sessionApi.overridePtag(state.sessionKey, pid, ptag, value);
            state.update();
            break;
          }
          case "pause":
            sessionApi.kill(state.sessionKey, [pid], { GROUP: true, STOP: true });
            break;
          case "reset":
            state.onReset(pid);
            break;
          case "resume":
            sessionApi.kill(state.sessionKey, [pid], { GROUP: true, CONT: true });
            break;
          default:
            throw new ExhaustiveError(act);
        }
      },
      cleanupDead() {
        const alive = [] as ProcessLeader[];
        const now = Date.now();
        let removed = 0;

        // `processes` is sparse i.e. indexed by pid
        state.processes.forEach((p) => {
          if (canCleanup(p, now)) {
            removed++;
          } else {
            alive[p.pid] = p;
          }
        });

        if (removed > 0) {
          state.set({ processes: alive, ordered: toOrdered(alive) });
        }
      },
      connectSession() {
        try {
          state.sessionDisconnector?.();
          state.sessionDisconnector = null;

          const session = state.getSession();
          if (session === undefined) {
            return state.set({ processes: [], ordered: [] });
          }

          const leaders = Object.values(session.process).filter((p) => p.key === p.pgid);

          state.processes = leaders.reduce(
            (agg, meta) => ((agg[meta.key] = processMetaToProcessLeader(meta)), agg),
            [] as ProcessLeader[],
          );
          // session leader is reused: finished once the prompt is back, whatever it registered
          if (session.ttyShell.isInitialized() && session.ttyShell.isInteractive()) {
            state.processes[0].status = toProcessStatus.Killed;
          }

          state.ordered = toOrdered(state.processes);

          // listen for leading process status
          state.sessionDisconnector = session.ttyShell.io.handleWriters(
            (msg) => msg?.key === "external" && msg.msg.key === "process-leader" && state.handleLeaderMessage(msg.msg),
          );

          state.update();
        } catch (e) {
          error(e);
        }
      },
      copySrc(src) {
        window.clearTimeout(state.copiedTimeoutId);
        navigator.clipboard
          .writeText(src)
          .then(() => {
            state.set({ copiedSrc: src });
            state.copiedTimeoutId = window.setTimeout(() => state.set({ copiedSrc: null }), copiedMs);
          })
          .catch(error);
      },
      getSession() {
        return sessionApi.getSession(state.sessionKey);
      },
      handleLeaderMessage(msg) {
        if (msg.profile === true) {
          return; // ignore profile
        }

        const process = sessionApi.getProcess({ sessionKey: state.sessionKey, pid: msg.pid });
        if (msg.act !== "ended" && process === undefined) {
          return;
        }

        // console.log(msg);
        // a reset re-runs under a new pid, so we keep the original item i.e. its ui
        const adopted = msg.act === "started" ? state.resetting.get(process.src) : undefined;
        if (adopted !== undefined) {
          state.resetting.delete(process.src);
          delete state.processes[adopted.pid];
          adopted.pid = msg.pid;
          state.processes[msg.pid] = adopted;
        }

        const item = (state.processes[msg.pid] ??= processMetaToProcessLeader(process));

        switch (msg.act) {
          case "ended": {
            item.status = toProcessStatus.Killed;
            if (state.resetPids.delete(msg.pid)) {
              // interactive becomes a new background item, others keep theirs
              msg.pid !== 0 && state.resetting.set(item.src, item);
              void state.rerunProcess(item);
            }
            msg.pid === 0 ? state.debouncedUpdate() : state.update();
            break;
          }
          case "paused":
            item.status = toProcessStatus.Suspended;
            state.update();
            break;
          case "resumed":
            item.status = toProcessStatus.Running;
            state.update();
            break;
          case "started": {
            item.status = toProcessStatus.Running;
            item.src = process.src;
            item.origSrc = process.origSrc;
            item.ptagsStorageKey = state.getSession()?.ptagsOverride?.[msg.pid]?.storageKey;
            // a saved process group restored its overrides as it spawned
            if (item.ptagsStorageKey === undefined) {
              for (const [ptag, value] of Object.entries(item.overrides)) {
                sessionApi.overridePtag(state.sessionKey, msg.pid, ptag, value);
              }
            }
            // a reset reuses the item, so its window restarts too
            item.startedAt = Date.now();
            state.debouncedUpdate();
            break;
          }
        }

        state.reorder();
      },
      onReset(pid) {
        const item = state.processes[pid];
        if (item === undefined) {
          return;
        }
        // as saved now, e.g. none once its autorun entry is removed
        const live = state.getSession()?.ptagsOverride?.[pid];
        if (live !== undefined) item.ptagsStorageKey = live.storageKey;
        if (item.status === toProcessStatus.Killed) {
          void state.rerunProcess(item);
          return;
        }

        // re-run after kill i.e. on "ended"
        state.resetPids.add(pid);
        if (pid === 0) {
          sessionApi.killSessionLeader(state.sessionKey);
        } else {
          sessionApi.kill(state.sessionKey, [pid], { GROUP: true, SIGINT: true });
        }
      },
      async rerunProcess({ origSrc: src, ptagsStorageKey }) {
        const session = state.getSession();
        if (session === undefined || !src) {
          return;
        }

        try {
          // relaunched as a background process even when interactive
          await session.ttyShell.sourceExternal(src, {
            background: true,
            ptags: ptagsStorageKey === undefined ? undefined : { [ProcessTag.ptagsStorageKey]: ptagsStorageKey },
          });
        } catch (e) {
          error(e);
        }
      },
    }),
  );

  state.sessionKey = props.sessionKey;

  useEffect(() => {
    state.connectSession(); // again once a reboot makes a new session
    return () => {
      state.sessionDisconnector?.();
      state.sessionDisconnector = null;
    };
  }, [props.sessionKey, props.bootedAt]);

  useEffect(() => {
    const intervalId = setInterval(state.cleanupDead, cleanupDeadMs);

    return () => {
      clearInterval(intervalId);
      window.clearTimeout(state.copiedTimeoutId);
    };
  }, []);

  const session = state.getSession();

  return (
    <div
      data-jobs-root
      // nothing is selected by a stray drag or Cmd+A: a job's source is copied from its menu
      className="bg-term-dashboard h-full overflow-hidden text-term-foreground flex flex-col select-none"
    >
      <div className="flex-1 min-h-0 relative">
        <Tip content="drag to move">
          <button
            type="button"
            className={cn(
              "absolute z-10 top-1 right-1 p-1 rounded cursor-grab touch-none",
              "bg-term-surface/60 backdrop-blur-xs text-term-muted opacity-60 transition-opacity hover:opacity-100",
            )}
            onPointerDown={props.onGrip}
          >
            <DotsSixVerticalIcon alt="drag" weight="bold" className="size-4" />
          </button>
        </Tip>
        <div
          className={cn(
            "size-full overflow-y-auto [scrollbar-width:thin] [scrollbar-gutter:stable]",
            "p-2 rounded border border-term-border-subtle bg-term-inset/40",
          )}
        >
          <div className="flex flex-col text-base text-term-foreground">
            {/* keyed, so switching session swaps items without exit animations */}
            <AnimatePresence key={state.sessionKey ?? ""} initial={false}>
              {state.ordered.map((p) => {
                const killed = p.status === toProcessStatus.Killed;
                const paused = p.status === toProcessStatus.Suspended;
                return (
                  <motion.div
                    key={p.uid}
                    // position only: a size animation would scale the card, text and all
                    layout="position"
                    initial={{ opacity: 0 }}
                    animate={{ opacity: 1 }}
                    exit={{ opacity: 0 }}
                    transition={{ duration: 0.3 }}
                    className="min-w-32 flex flex-col w-full rounded text-term-running font-mono"
                  >
                    {/* under 160px, the source wraps onto its own line. Dark mode borders the cells, its fills too alike */}
                    <div className="flex flex-wrap items-stretch dark:border-b dark:border-term-border-subtle">
                      {/* fixed width so cards align */}
                      <div className="relative flex shrink-0 bg-term-inset dark:border-r dark:border-term-border-subtle">
                        <div className="w-12 px-1 flex items-center justify-center text-sm text-term-accent">
                          {p.pid}
                        </div>
                      </div>

                      <div className="flex shrink-0 items-stretch text-term-foreground">
                        <div
                          className={cn(controlCss, killed && "pointer-events-none text-term-faint")}
                          onClick={!killed ? state.changeProcess : undefined}
                          data-act={paused ? "resume" : "pause"}
                          data-pid={p.pid}
                        >
                          {paused ? (
                            <PlayIcon alt="resume" className="size-3" />
                          ) : (
                            <PauseIcon alt="pause" className="size-3" />
                          )}
                        </div>
                        <div
                          className={cn(
                            controlCss,
                            "text-term-danger",
                            killed && "pointer-events-none text-term-faint",
                          )}
                          onClick={!killed ? state.changeProcess : undefined}
                          data-act="kill"
                          data-pid={p.pid}
                        >
                          <XIcon alt="kill" className="size-4" />
                        </div>
                        {/* available when killed, where it just re-runs */}
                        <Tip content={p.pid === 0 ? "re-run in background" : "reset"}>
                          <div className={controlCss} onClick={state.changeProcess} data-act="reset" data-pid={p.pid}>
                            {p.pid === 0 ? (
                              <span className="text-sm leading-none text-term-muted">{"&"}</span>
                            ) : (
                              <ArrowCounterClockwiseIcon alt="reset" className="size-4" />
                            )}
                          </div>
                        </Tip>
                      </div>

                      {/* hover shows it, a press toggles it e.g. on a phone */}
                      <Popover.Root>
                        <Popover.Trigger
                          openOnHover
                          delay={tipDelayMs}
                          nativeButton={false}
                          render={
                            <div
                              className={cn(
                                // `min-w-0` lets it shrink past its content, so `truncate` bites
                                "grow basis-40 min-w-0 truncate cursor-pointer px-2 py-1 bg-term-inset text-sm",
                                "dark:border-l dark:border-term-border-subtle",
                                killed ? "text-term-danger" : paused ? "text-term-paused" : "text-term-running",
                              )}
                            />
                          }
                        >
                          {p.src || emptySrcLabel}
                        </Popover.Trigger>
                        <Popover.Portal>
                          <Popover.Positioner side="top" sideOffset={6} className="z-10001">
                            <Popover.Popup className={tipPopupCss}>
                              <span className={tipBodyCss}>
                                <span className="flex min-w-0 flex-col gap-1.5">
                                  <code className={tipCodeCss}>
                                    {p.src ? (
                                      <Highlighted src={p.src} />
                                    ) : (
                                      <span className="text-neutral-400">{emptySrcLabel}</span>
                                    )}
                                  </code>
                                  <JobPtags pid={p.pid} session={session} onToggle={state.changeProcess} />
                                </span>
                                {p.src && (
                                  <CopyButton
                                    copied={state.copiedSrc === p.src}
                                    className={tipCopyCss}
                                    onClick={() => state.copySrc(p.src)}
                                  />
                                )}
                              </span>
                            </Popover.Popup>
                          </Popover.Positioner>
                        </Popover.Portal>
                      </Popover.Root>
                    </div>
                  </motion.div>
                );
              })}
            </AnimatePresence>
          </div>
        </div>
      </div>
    </div>
  );
}

/** A job's ptags with their values, each `*_PAUSABLE` a toggle. An override is italic */
function JobPtags(props: { pid: number; session: undefined | Session; onToggle: State["changeProcess"] }) {
  const { storageKey, overrides = {} } = props.session?.ptagsOverride?.[props.pid] ?? {};
  const ptags = Object.entries(getJobPtags(props.session, props.pid));
  /** Whether `PTAGS_STORAGE_KEY` is shown, toggled by an ellipsis by the label */
  const [more, setMore] = useState(false);
  const foldable = ptags.some(([key]) => key === ProcessTag.ptagsStorageKey);
  if (ptags.length === 0) return null;
  return (
    <span className="flex items-start gap-2">
      <span className="flex shrink-0 items-center gap-1">
        <span className={ptagLabelCss}>ptags</span>
        {foldable && (
          <button
            type="button"
            aria-label={more ? "fewer ptags" : "all ptags"}
            className={cn(ptagCss, "cursor-pointer leading-none text-term-muted hover:bg-term-hover-strong")}
            onClick={() => setMore(!more)}
          >
            …
          </button>
        )}
      </span>
      <span className="flex flex-wrap gap-1 font-mono">
        {ptags.flatMap(([key, values]) => {
          if (key === ProcessTag.ptagsStorageKey && !more) return [];
          const pausable = key.endsWith(pausableSuffix);
          const override = overrides[key];
          return (
            <span
              key={key}
              className={cn(
                ptagCss,
                "min-w-0 break-all text-term-muted", // a long value wraps, e.g. a storage key
                pausable && "cursor-pointer hover:bg-term-hover-strong",
                override !== undefined && "italic",
              )}
              onClick={pausable ? props.onToggle : undefined}
              data-act={pausable ? "override" : undefined}
              data-pid={props.pid}
              data-ptag={key}
            >
              {key}
              <span className="text-term-faint">
                ={override !== undefined ? String(override) : [...values].join(",")}
              </span>
              {override !== undefined && storageKey !== undefined && (
                <FloppyDiskIcon alt="saved" className="ml-1 inline size-3 align-[-2px] text-term-faint" />
              )}
            </span>
          );
        })}
      </span>
    </span>
  );
}

/** `src` coloured by its shell tokens, as SkipNet's fences colour it */
function Highlighted({ src }: { src: string }) {
  const tokens = useMemo(() => tokenizeShell(src), [src]);
  return tokens.map(({ start, end, kind }) => (
    <span key={start} className={tokenCss[kind]}>
      {src.slice(start, end)}
    </span>
  ));
}

/** A copy button, a tick once copied */
function CopyButton(props: { copied: boolean; className: string; onClick(): void }) {
  return (
    <button
      type="button"
      aria-label={props.copied ? "copied" : "copy"}
      className={props.className}
      onClick={props.onClick}
    >
      {props.copied ? <CheckIcon className="size-3.5 text-term-ok" /> : <CopyIcon className="size-3.5" />}
    </button>
  );
}

/** Each tag with its distinct values over the job: `pick | move` is `WORLD_PAUSABLE` both ways */
function getJobPtags(session: undefined | Session, pgid: number) {
  const ptags: Record<string, Set<string>> = {};
  for (const p of Object.values(session?.process ?? {})) {
    if (p.pgid !== pgid) continue;
    for (const [key, value] of Object.entries(p.ptags)) {
      (ptags[key] ??= new Set()).add(String(value));
    }
  }
  return ptags;
}

const controlCss = cn(
  "flex items-center justify-center w-7 px-2 py-0.5 cursor-pointer transition-colors hover:bg-term-hover-strong",
);

/** Shown for a job without source, e.g. an idle interactive one */
const emptySrcLabel = "[empty]";

/** The "ptags" label before a job's ptags */
const ptagLabelCss = tw("py-0.5 font-sans text-[11px] text-neutral-400");
const ptagCss = "px-1.5 py-0.5 rounded-sm border border-term-border-subtle select-none transition-colors";

/** A pause group's ptag ends so, e.g. `WORLD_PAUSABLE` (`pausablePtag`) */
const pausableSuffix = "_PAUSABLE";

/** How often killed processes are forgotten */
const cleanupDeadMs = 3000;
/** How long a process leader is shown before it can be cleaned up */
const minShownMs = 1000;
/** How long a copied `src` is indicated */
const copiedMs = 1000;

type State = {
  /** We use an array to represent mapping `pid -> processLeader` */
  processes: ProcessLeader[];
  /**  Re-ordered `processes` */
  ordered: ProcessLeader[];
  /** Most recently copied `src`, briefly indicated */
  copiedSrc: null | string;
  /** Forgets `copiedSrc` after `copiedMs` */
  copiedTimeoutId: number;
  copySrc: (src: string) => void;
  /** pids whose "ended" should trigger a re-run — see `onReset` */
  resetPids: Set<number>;
  /** `src` -> item awaiting the pid of its re-run */
  resetting: Map<string, ProcessLeader>;
  /** Kill the process group of `pid`, then re-run its `src` */
  onReset: (pid: number) => void;
  /** Its overrides are re-applied once started */
  rerunProcess: (item: ProcessLeader) => Promise<void>;
  /** Forget killed processes */
  cleanupDead: () => void;
  sessionKey: `tty-${number}`;
  /** Its session, once its tty has mounted */
  getSession: () => undefined | Session;
  changeProcess: (e: React.MouseEvent<HTMLElement>) => void;
  connectSession: () => void;
  debouncedUpdate: () => void;
  sessionDisconnector: null | (() => void);
  handleLeaderMessage: (msg: ExternalMessageProcessLeader) => void;
  /** Recompute `ordered`, at most once per 200ms */
  reorder: () => void;
};

type Props = {
  sessionKey: `tty-${number}`;
  /** When its session last booted, so a reboot reconnects */
  bootedAt?: number;
  /** A press on its header, which may start a drag of the panel */
  onGrip(e: React.PointerEvent): void;
};

type ProcessLeader = {
  /** Initial `pid`, stable across resets i.e. usable as a React key */
  uid: number;
  pid: number;
  src: string;
  /** As given, e.g. with its comments — see `ProcessMeta.origSrc` */
  origSrc: string;
  status: ProcessStatus;
  /** Its process group's ptag overrides set here, kept for a re-run */
  overrides: Ptags;
  /** Its `PTAGS_STORAGE_KEY`, kept for a re-run */
  ptagsStorageKey?: string;
  ptagsText: string;
  /** When the current run started, so we don't clean up too soon */
  startedAt: number;
};

/**
 * The interactive process (pid 0) stays put, even when killed.
 * Short-lived ones linger too, else the fixed interval could
 * remove them almost as soon as they were spawned.
 */
function canCleanup(p: ProcessLeader, now: number) {
  return p.status === toProcessStatus.Killed && p.pid !== 0 && now - p.startedAt >= minShownMs;
}

/** Densify sparse `processes` (indexed by pid) and order it */
function toOrdered(processes: ProcessLeader[]) {
  return processes.filter(Boolean).sort(compareProcessLeaders);
}

/** Order by pid=0, tags, src */
function compareProcessLeaders(p: ProcessLeader, q: ProcessLeader) {
  if (p.pid === 0) return -1;
  if (q.pid === 0) return +1;
  return p.ptagsText < q.ptagsText || p.src < q.src ? -1 : +1;
}

function processMetaToProcessLeader({ key: pid, src, origSrc, status, ptags }: ProcessMeta): ProcessLeader {
  return {
    uid: pid,
    pid,
    src,
    origSrc,
    status,
    overrides: {},
    ptagsText: getPtagsPreview(ptags).join(""),
    startedAt: Date.now(),
  };
}

/** A job's command tooltip, as `Tip`'s */
const tipPopupCss = tw(
  "px-2 py-1 rounded border border-neutral-700 bg-neutral-800 font-sans text-xs text-neutral-200 shadow-lg shadow-black/50 outline-none transition-opacity duration-150 data-starting-style:opacity-0 data-ending-style:opacity-0",
);
/** How long a pointer rests on a job's command before its tooltip shows, as `Tip`'s */
const tipDelayMs = 300;
/** A job's command tooltip's body, at most so wide. Dark whatever the page, as the tooltip is */
const tipBodyCss = tw("theme-dark flex max-w-[min(22rem,80vw)] items-start gap-2");
/** A job's command in its tooltip, as highlighted inline code */
const tipCodeCss = tw(
  "min-w-0 whitespace-pre-wrap wrap-break-word rounded-sm bg-neutral-900 p-1.5 font-mono text-[13px] leading-snug text-sh-text",
);
/** The copy button in a job's command tooltip */
const tipCopyCss = tw(
  "shrink-0 grid size-5 place-items-center rounded-sm text-neutral-400 cursor-pointer hover:text-neutral-100 hover:bg-neutral-700",
);
