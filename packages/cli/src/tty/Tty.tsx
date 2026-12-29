import type { ProfileKey } from "@npc-cli/cli/jsh/profiles";
import * as profiles from "@npc-cli/cli/jsh/profiles";
import { useThemeName } from "@npc-cli/theme";
import { useEffectNonStrict, useStateRef } from "@npc-cli/util";
import { isTouchDevice } from "@npc-cli/util/legacy/dom";
import { error, jsStringify, keys, testNever, warn } from "@npc-cli/util/legacy/generic";
import debounce from "debounce";
import React from "react";
import useMeasure from "react-use-measure";
import { toProcessStatus } from "../shell/const";
import type { ExternalMessage, ExternalMessageProcessLeader } from "../shell/io";
import type { Session } from "../shell/session";
import { sessionApi } from "../shell/session";
import { BaseTty, type State as BaseTtyState } from "./BaseTty";
import { TtyMenu, type State as TtyMenuState } from "./TtyMenu";
import { xtermThemes } from "./xterm-themes";

/**
 * A `BaseTty` which can be:
 * - paused/resumed
 * - booted with a shell profile (~/PROFILE)
 * - sourced with externally provided shell functions (/etc/*)
 */
export function Tty(props: Props) {
  const [rootRef, bounds] = useMeasure({ debounce: 0, scroll: false });
  const containerRef = React.useRef<HTMLDivElement>(null);
  const baseRef = React.useRef<BaseTtyState>(null);
  const ttyMenuRef = React.useRef<TtyMenuState>(null);
  const themeName = useThemeName();

  const state = useStateRef(
    () => ({
      /**
       * Have we initiated the profile?
       * We don't want to re-run it on hmr.
       */
      booted: false,
      bounds,
      canContOrStop: null as null | "CONT" | "STOP",
      disabled: props.disabled,
      onEscape: props.onEscape,
      /** A fit was skipped whilst hidden. The next forces a resize, else a scrollbar may not show */
      fitSkipped: false,
      isTouchDevice: isTouchDevice(),
      /** The process ids we actually paused, so we can resume them  */
      pausedPids: new Set<number>(),
      /** Process group ids spawned whilst paused  */
      pausedSpawnPgids: new Set<number>(),
      /** Should file be auto-re-sourced on hot-module-reload? */
      reSource: {} as Record<string, true>,

      fitDebounced: debounce(() => {
        const base = baseRef.current;
        if (!base) return;
        const el = containerRef.current; // not `bounds`, which starts at zero before it measures
        if (!el?.offsetWidth || !el.offsetHeight) return void (state.fitSkipped = true); // hidden
        const { xterm } = base.xterm;
        const size = `${xterm.cols}x${xterm.rows}`;
        base.fitAddon.fit(); // each resize reallocates the WebGL canvas, which waits on the GPU
        if (state.fitSkipped && size === `${xterm.cols}x${xterm.rows}`) base.xterm.forceResize();
        state.fitSkipped = false;
      }, 30),

      handleExternalMsg({ msg }: ExternalMessage) {
        switch (msg.key) {
          case "auto-re-source-file": {
            const basename = msg.absPath.slice("/etc/".length);
            if (basename in props.shFiles) {
              // 🔔 delete and assign _appends_ the key for non-integer keys
              delete state.reSource[basename];
              state.reSource[basename] = true;
            } else {
              warn(`${"handleExternalMsg"}: basename not found: ${basename}`);
            }
            break;
          }
          case "process-leader": {
            state.handleProcessLeaderMessage(msg);
            break;
          }
          default:
            warn(`${"handleExternalMsg"}: unexpected message: ${jsStringify(msg)}`);
            testNever(msg);
        }
      },
      handleProcessLeaderMessage(msg: ExternalMessageProcessLeader) {
        if (msg.pid === 0) {
          if (msg.act === "started" || msg.act == "resumed") {
            state.canContOrStop = "STOP";
          } else if (msg.act === "paused") {
            state.canContOrStop = "CONT";
          } else if (msg.act === "ended") {
            state.canContOrStop = null;
          }
          state.update();
        } else if (state.disabled === true) {
          if (msg.act === "started") {
            // spawned whilst paused
            state.pausedSpawnPgids.add(msg.pid);
          } else if (msg.act === "paused") {
            // pause whilst paused e.g. keep paused on resume
            state.pausedSpawnPgids.delete(msg.pid);
          } else if (msg.act === "resumed") {
            // 🚧 remove pids ...
            state.pausedSpawnPgids.delete(msg.pid);
            const pids = sessionApi.getProcesses(props.sessionKey, msg.pid).map((p) => p.key);
            pids.forEach((pid) => void state.pausedPids.delete(pid));
          }
        }
      },
      pauseByPtags() {
        if (!baseRef.current) return;
        const pids = sessionApi.kill(props.sessionKey, [], { byPtags: true, STOP: true });
        pids.forEach((pid) => void state.pausedPids.add(pid));

        const { session } = baseRef.current;
        if (session.ttyShell.isInitialized() && !session.ttyShell.isInteractive()) {
          state.canContOrStop = session.process[0].status === toProcessStatus.Running ? "STOP" : "CONT";
        } else {
          state.canContOrStop = null;
        }

        state.update();
      },
      reboot() {
        state.set({ booted: false });
      },
      async resize() {
        if (baseRef.current) state.fitDebounced();
        ttyMenuRef.current?.onResize();
      },
      resumeByPtags() {
        if (!baseRef.current) return;
        // restore previously paused processes
        sessionApi.kill(props.sessionKey, Array.from(state.pausedPids), {
          byPtags: true,
          CONT: true,
        });
        state.pausedPids.clear();

        // resume spawned whilst paused, unless explicitly paused
        for (const pgid of state.pausedSpawnPgids) {
          sessionApi.kill(props.sessionKey, [pgid], { GROUP: true, CONT: true, reason: "jsh-pane" });
        }
        state.pausedSpawnPgids.clear();

        const { session } = baseRef.current;
        if (session.ttyShell.isInitialized() && !session.ttyShell.isInteractive()) {
          state.canContOrStop = session.process[0].status === toProcessStatus.Running ? "STOP" : "CONT";
        } else {
          state.canContOrStop = null;
        }

        state.update();
      },
      async storeAndSourceFuncs() {
        if (!baseRef.current) return;
        const session = baseRef.current.session;

        Object.assign(session.etc, props.shFiles);

        // Only auto-re-source shell function declaration files
        // that have already been sourced in this session
        // Re-source sequentially to preserve function overriding.
        for (const filename of keys(state.reSource)) {
          try {
            const src = session.etc[filename];
            await session.ttyShell.sourceExternal(src);
          } catch (e: any) {
            if (typeof e?.$type === "string") {
              // mvdan.cc/sh/v3/syntax.ParseError
              const fileContents = props.shFiles[filename];
              const [line, _column] = [e.Pos.Line(), e.Pos.Col()];
              const errorMsg = `${e.Error()}:\n${fileContents.split("\n")[line - 1]}`;
              state.writeErrorToTty(session.key, `/etc/${filename}: ${e.$type}`, errorMsg);
            } else {
              state.writeErrorToTty(session.key, `/etc/${filename}: failed to run`, e);
            }
          }
        }

        // store original functions too
        const { modulePtags, ...modules } = props.modules;
        Object.assign(session.modules, modules);
        sessionApi.setModulePtags(modulePtags);
      },
      writeErrorToTty(sessionKey: string, message: string, origError: any) {
        sessionApi.writeMsg(sessionKey, `${message} (see console)`, "error");
        error(message);
        error(origError);
      },
    }),
    {
      deps: [props.shFiles, props.modules],
    },
  );

  state.disabled = props.disabled;
  state.onEscape = props.onEscape;

  // Pause/resume
  React.useEffect(() => {
    if (!baseRef.current?.session) return;
    const { session } = baseRef.current;

    // if disabled, suspend spawned bg processes — see `docs/jsh-pause.md`
    session.ttyShell.disabled = !!props.disabled;

    if (props.disabled === true) {
      // avoid initial pause: something was spawned
      session.nextPid > 1 && state.pauseByPtags();
    } else {
      state.resumeByPtags();
    }
  }, [props.disabled, baseRef.current?.session]);

  React.useEffect(() => {
    if (!baseRef.current?.session) return;
    // Bind external events
    const {
      xterm: { xterm },
      session,
    } = baseRef.current;

    xterm.attachCustomKeyEventHandler((e) => {
      if (e.key === "Escape") {
        // canonical mode shell doesn't need Escape
        if (e.type === "keydown") state.onEscape?.();
        return false;
      }
      if (e.code === "KeyC" && (isMac ? e.metaKey : e.ctrlKey) && xterm.hasSelection()) {
        // Chrome may fire no `copy`, as xterm's textarea has no selection
        if (e.type === "keydown") void navigator.clipboard.writeText(xterm.getSelection());
        return false;
      }
      if (e.key === "Enter" && (e.shiftKey === true || e.ctrlKey === true)) {
        return false;
      } else {
        return true;
      }
    });

    state.resize();
    const cleanupExternalMsgs = session.ttyShell.io.handleWriters(
      (msg) => msg?.key === "external" && state.handleExternalMsg(msg),
    );

    return () => {
      cleanupExternalMsgs();
    };
  }, [baseRef.current?.session]);

  React.useEffect(() => {
    // Handle resize
    state.bounds = bounds;
    baseRef.current?.session && state.resize();
  }, [bounds]);

  React.useEffect(() => {
    // sync shell functions
    if (baseRef.current?.session?.ttyShell.isInitialized()) {
      state.storeAndSourceFuncs();
    }
  }, [baseRef.current?.session, props.shFiles, props.modules]);

  React.useEffect(() => {
    const xterm = baseRef.current?.xterm?.xterm;
    if (!xterm) return;
    xterm.options.fontSize = 16 * (props.zoom ?? 1);
    state.fitDebounced();
  }, [props.zoom]);

  // useEffectNonStrict so it occurs after BaseTty's
  // sync ~/PROFILE so ready for useEffectNonStrict
  useEffectNonStrict(() => {
    const session = baseRef.current?.session;

    if (session) {
      const profileKey: ProfileKey = isProfileKey(session.var.PROFILE_KEY)
        ? session.var.PROFILE_KEY
        : isProfileKey(props.originalProfileKey)
          ? props.originalProfileKey
          : "default_profile";
      session.var.PROFILE_KEY = profileKey;
      session.var.PROFILE = profilesLookup[profileKey];
    }

    // Boot profile (possibly while disabled)
    if (session && !state.booted) {
      const { xterm, session } = baseRef.current as BaseTtyState;
      xterm.initialise();
      state.booted = true;
      props.onBooted();

      session.ttyShell.initialise(xterm).then(async () => {
        await state.storeAndSourceFuncs();
        state.update();
        await session.ttyShell.runProfile();
      });
    }
  }, [baseRef.current?.session, props.disabled]);

  return (
    <div
      // `clip`, as focusing a short terminal scrolls a `hidden` one, TtyMenu with it
      className="relative size-full p-1 overflow-clip"
      // the space under its last row is the terminal's
      style={{ background: xtermThemes[themeName].background }}
      ref={(el) => {
        rootRef(el);
        containerRef.current = el;
      }}
    >
      <BaseTty ref={baseRef} sessionKey={props.sessionKey} env={props.env} onUnmount={state.reboot} />
      {baseRef.current?.session && (
        <TtyMenu
          stateRef={ttyMenuRef}
          canContOrStop={state.canContOrStop}
          constraintsRef={containerRef}
          disabled={props.disabled}
          session={baseRef.current.session}
        />
      )}
    </div>
  );
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

export interface Props {
  disabled?: boolean;

  sessionKey: `tty-${number}`;
  /**
   * Provided during Jsh bootstrap.
   * May subsequently be ignored via PROFILE_KEY=foo in terminal.
   */
  originalProfileKey: string;

  /** Can initialize variables */
  env: Partial<Session["var"]>;
  /**
   * All js functions which induce shell functions.
   * They are partitioned by "fileKey".
   */
  modules: typeof import("../jsh/modules");
  /**
   * All shell files (*.sh and *.js.sh).
   * They are spread into `/etc`.
   */
  shFiles: Record<string, string>;

  onBooted(): void;
  /** Escape key pressed whilst terminal focused */
  onEscape?(): void;
  /** Scales its font, e.g. its tab's zoom */
  zoom?: number;
}

const profilesLookup = { ...profiles };
function isProfileKey(key: any): key is ProfileKey {
  return key && key in profilesLookup;
}
