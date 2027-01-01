import { computeJShSource, type JSh } from "@npc-cli/parse-sh";
import {
  addToLookup,
  deepClone,
  error,
  jsStringify,
  type KeyedLookup,
  removeFromLookup,
  restoreFromPersistedJsStringify,
  warn,
} from "@npc-cli/util/legacy/generic";
import { create } from "zustand";
import { type ProcessStatus, toProcessStatus } from "./const";
import {
  type Device,
  FifoDevice,
  type MessageFromShell,
  type MessageFromXterm,
  makeShellIo,
  NullDevice,
  type ShellIo,
  VarDevice,
  type VarDeviceMode,
  VoiceDevice,
} from "./io";
import type { NamedFunction } from "./parse";
import type { PauseGroup } from "./pause-group";
import { queryClientApi } from "./query-client";
import { TtyShell, ttyError } from "./shell";
import { getSharedStore, getTtyStore, type PtagsOverride, ptagsOverrideStore } from "./storage";
import { computeNormalizedParts, killProcess, resolveNormalized, ShError } from "./util";

export const sessionApi = {
  addFunc(sessionKey: string, funcName: string, file: JSh.FileWithMeta) {
    sessionApi.getSession(sessionKey).func[funcName] = {
      key: funcName,
      node: file,
      src: computeJShSource.multilineSrc(file),
    };
  },
  addTtyLineCtxts(sessionKey: string, lineText: string, ctxts: TtyLinkCtxt[]) {
    sessionApi.getSession(sessionKey).ttyLink[lineText] = ctxts;
  },
  /** Gives a process the ptags of the module whose command it runs — see `docs/jsh-pause.md` */
  applyModulePtags({ sessionKey, pid }: { sessionKey: string; pid: number }, moduleKey: string) {
    const session = sessionApi.getSession(sessionKey);
    const { ptags } = session.process[pid];
    Object.assign(ptags, useSession.getState().static.modulePtags[moduleKey]?.(session.var, ptags));
  },
  createFifo(key: string, size?: number) {
    const fifo = new FifoDevice(key, size);
    return (useSession.getState().device[fifo.key] = fifo);
  },
  createProcess(def: {
    sessionKey: string;
    ppid: number;
    pgid: number;
    src: string;
    /** Defaults to `src` */
    origSrc?: string;
    posPositionals?: string[];
    ptags: Meta;
    /** Defaults to `true` */
    errexit?: boolean;
  }) {
    const pid = sessionApi.getNextPid(def.sessionKey);
    const processes = sessionApi.getSession(def.sessionKey).process;

    return (processes[pid] = {
      key: pid,
      ppid: def.ppid,
      pgid: def.pgid,
      sessionKey: def.sessionKey,
      status: toProcessStatus.Running,
      src: def.src,
      origSrc: def.origSrc ?? def.src,
      positionals: ["jsh", ...(def.posPositionals ?? [])],
      cleanups: [],
      onSignals: [],
      onSuspends: [],
      onResumes: [],
      localVar: {},
      inheritVar: {},
      ptags: def.ptags,
      errexit: def.errexit ?? true,
    });
  },
  createSession(sessionKey: string, env: Record<string, any>): Session {
    const persisted = sessionApi.rehydrate(sessionKey);
    const ttyIo = makeShellIo<MessageFromXterm, MessageFromShell>();
    const ttyShell = new TtyShell(sessionKey, ttyIo, persisted.history);
    const { device } = useSession.getState();
    device[ttyShell.key] = ttyShell;
    device["/dev/null"] = new NullDevice("/dev/null");
    device["/dev/voice"] = new VoiceDevice("/dev/voice");

    useSession.setState(({ session }) => ({
      session: addToLookup(
        {
          key: sessionKey,
          func: {},
          ttyIo,
          ttyShell,
          ttyLink: {},
          etc: {},
          var: {
            PWD: "/home",
            OLDPWD: "",
            /**
             * `env` can contain original bootstrapped env vars e.g.
             * `{ PROFILE: 'default_profile' }` persisted inside the UI's meta,
             * so we must spread `persisted.var` afterwards.
             */
            ...deepClone(env),
            ...persisted.var,
          },
          modules: {} as any,
          pauseGroups: {},
          ptagsOverride: {},
          nextPid: 0,
          process: {},
          lastBg: 0,
          lastExit: { fg: 0, bg: 0 },
          verbose: false,
        },
        session,
      ),
    }));
    return sessionApi.getSession(sessionKey);
  },
  createVarDevice(meta: JSh.BaseMeta, varPath: string, mode: VarDeviceMode) {
    const device = new VarDevice(meta, varPath, mode);
    return (useSession.getState().device[device.key] = device);
  },
  getFunc(sessionKey: string, fnKey: string): NamedFunction | undefined {
    return sessionApi.getSession(sessionKey).func[fnKey];
  },
  getLastExitCode(meta: JSh.BaseMeta) {
    return sessionApi.getSession(meta.sessionKey).lastExit[meta.background ? "bg" : "fg"];
  },
  getNextPid(sessionKey: string) {
    return sessionApi.getSession(sessionKey).nextPid++;
  },
  getPositional(pid: number, sessionKey: string, varName: number) {
    return sessionApi.getSession(sessionKey).process[pid].positionals[varName] || "";
  },
  getProcess(meta: { sessionKey: string; pid: number }) {
    return sessionApi.getSession(meta.sessionKey).process[meta.pid];
  },
  getProcesses(sessionKey: string, pgid: number) {
    const session = sessionApi.getSession(sessionKey);
    if (session !== undefined) {
      const processes = Object.values(session.process);
      return pgid === undefined ? processes : processes.filter((x) => x.pgid === pgid);
    } else {
      warn(`${"getProcesses"}: session does not exist: ${sessionKey}`);
      return [];
    }
  },
  getSession(sessionKey: string) {
    return useSession.getState().session[sessionKey];
  },
  getShared() {
    return useSession.getState().shared;
  },
  getVar<T = any>(meta: JSh.BaseMeta, varName: string): T {
    const process = sessionApi.getProcess(meta);
    if (process !== undefined && varName in process.localVar) {
      // Got locally specified variable
      return process.localVar[varName] as T;
    } else if (process !== undefined && varName in process.inheritVar) {
      // Got variable locally specified in ancestral process
      return process.inheritVar[varName] as T;
    } else {
      // Got top-level variable in "file-system" e.g. /home/foo
      return sessionApi.getSession(meta.sessionKey).var[varName] as T;
    }
  },
  getVarDeep(meta: JSh.BaseMeta, varPath: string): any | undefined {
    const session = sessionApi.getSession(meta.sessionKey);
    /**
     * File system:
     * - /home/*
     * - /etc/*
     * - /shared/*
     */
    const root = { home: session.var, etc: session.etc, shared: sessionApi.getShared() };
    const parts = computeNormalizedParts(varPath, sessionApi.getVar(meta, "PWD") as string);
    return Function("__", `return ${JSON.stringify(parts)}.reduce((agg, x) => agg[x], __)`)(root);
  },
  kill(sessionKey: string, pids: number[], opts: KillOpts = {}) {
    const session = sessionApi.getSession(sessionKey);

    if (opts.byPtags === true) {
      // const interactive = session.ttyShell.isInteractive();

      if (opts.STOP === true) {
        // only what runs: the pane resumes just those, and leaves another's pause be
        const processes = Object.values(session.process)
          .filter((p) => p.status === toProcessStatus.Running)
          .reverse();
        sessionApi.killProcesses(processes, { reason: "jsh-pane", ...opts });
        return processes.map((p) => p.key);
      }

      if (opts.CONT === true) {
        // continue specific pids (ones we previously paused)
        const processes = pids
          .map((pid) => session.process[pid])
          .filter((p) => p?.status === toProcessStatus.Suspended);
        sessionApi.killProcesses(processes, { reason: "jsh-pane", ...opts });
        return processes.map((p) => p.key);
      }
    }

    for (const pid of pids) {
      const p = session.process[pid];
      if (!p) {
        // Already killed
        continue;
      }

      const processes =
        p.pgid === pid || opts.GROUP === true
          ? // Apply command to whole process group in reverse
            sessionApi.getProcesses(sessionKey, p.pgid).reverse()
          : [p]; // Apply command to exactly one process

      sessionApi.killProcesses(processes, opts);
    }
    return pids;
  },
  killProcesses(processes: ProcessMeta[], opts: KillOpts) {
    if (opts.SIGINT === true) {
      for (const p of processes) {
        killProcess(p, opts.SIGINT);
      }
    } else if (opts.STOP === true) {
      const byPtags = !!opts.byPtags;
      for (const p of processes) {
        if (opts.reason !== undefined) {
          const holds = (p.holds ??= new Set());
          if (holds.has(opts.reason)) continue;
          // paused outright before any hold: keep it so, until a plain CONT
          if (holds.size === 0 && p.status === toProcessStatus.Suspended) holds.add("manual");
          holds.add(opts.reason);
          if (holds.size > 1) continue; // already suspended
        } else if (p.holds?.size) {
          p.holds.add("manual"); // paused by hand whilst held: kept so until a plain CONT
        }
        p.onSuspends = p.onSuspends.filter((onSuspend) => {
          try {
            return onSuspend(byPtags);
          } catch (e) {
            warn(`killProcesses [${p.key}] onSuspend threw: ${p.src}`);
            error(e);
            return false;
          }
        });
        p.status = toProcessStatus.Suspended;
      }
    } else if (opts.CONT === true) {
      for (const p of processes) {
        if (opts.reason === undefined) p.holds?.clear();
        else if (p.holds?.delete(opts.reason) !== true || p.holds.size > 0) continue; // not ours, or held still
        p.onResumes = p.onResumes.filter((onResume) => {
          try {
            return onResume();
          } catch (e) {
            warn(`killProcesses [${p.key}] onResume threw: ${p.src}`);
            error(e);
            return false;
          }
        });
        p.status = toProcessStatus.Running;
      }
    }

    if (opts.ptags !== undefined) {
      processes.forEach((p) => void Object.assign(p.ptags, opts.ptags));
    }
  },
  /** A process group's override of `ptag`, if any */
  getPtagOverride(sessionKey: string, pgid: number, ptag: string): Ptags[string] {
    return sessionApi.getSession(sessionKey)?.ptagsOverride?.[pgid]?.overrides[ptag];
  },
  /** Whether a process group is tagged `ptag`: as overridden, else if any of its processes is */
  isGroupTagged(sessionKey: string, pgid: number, ptag: string) {
    const override = sessionApi.getPtagOverride(sessionKey, pgid, ptag);
    if (override !== undefined) return override === true;
    return sessionApi.getProcesses(sessionKey, pgid).some((p) => p.ptags[ptag] === true);
  },
  /** Whether a process group overrides `ptag` */
  isPtagOverridden(sessionKey: string, pgid: number, ptag: string) {
    return sessionApi.getPtagOverride(sessionKey, pgid, ptag) !== undefined;
  },
  /**
   * Override a process group's `ptag` over its processes' own, e.g. `WORLD_PAUSABLE: false`. `undefined` drops it.
   * It is saved if the group has a `storageKey`. A pause group of that ptag holds or releases it at once.
   */
  overridePtag(sessionKey: string, pgid: number, ptag: string, value: Ptags[string]) {
    const session = sessionApi.getSession(sessionKey);
    if (session === undefined) return;
    const override = ((session.ptagsOverride ??= {})[pgid] ??= { overrides: {} });
    if (value === undefined) delete override.overrides[ptag];
    else override.overrides[ptag] = value;
    ptagsOverrideStore.save(override);

    const tagged = sessionApi.isGroupTagged(sessionKey, pgid, ptag);
    const processes = sessionApi.getProcesses(sessionKey, pgid);
    if (!tagged) return sessionApi.releasePtagHolds(sessionKey, processes, ptag);
    for (const group of Object.values(session.pauseGroups)) {
      group.ptag === ptag && group.paused && group.pause();
    }
  },
  /** Releases `processes` from each pause group of `ptag` holding them */
  releasePtagHolds(sessionKey: string, processes: ProcessMeta[], ptag: string) {
    for (const group of Object.values(sessionApi.getSession(sessionKey)?.pauseGroups ?? {})) {
      if (group.ptag !== ptag) continue;
      const held = processes.filter((p) => p.holds?.has(group.key));
      sessionApi.killProcesses(held, { CONT: true, reason: group.key });
    }
  },
  /** Forgets the overrides saved under `storageKey`. Running process groups keep theirs, unsaved */
  forgetPtagsStorage(storageKey: string) {
    for (const { override } of groupsSavedUnder(storageKey)) delete override.storageKey;
    ptagsOverrideStore.forget(storageKey);
  },
  /** Drops a saved override of `ptag`, from running process groups saved under `storageKey` too */
  forgetSavedPtag(storageKey: string, ptag: string) {
    const running = groupsSavedUnder(storageKey);
    for (const { session, pgid } of running) sessionApi.overridePtag(session.key, pgid, ptag, undefined);
    if (running.length > 0) return; // overridePtag saved each
    const saved = ptagsOverrideStore.load(storageKey);
    delete saved.overrides[ptag];
    ptagsOverrideStore.save(saved);
  },
  /** Starts a process group's overrides as saved under `storageKey` */
  restorePtagsOverride(sessionKey: string, pgid: number, storageKey: string) {
    const session = sessionApi.getSession(sessionKey);
    if (session !== undefined) (session.ptagsOverride ??= {})[pgid] = ptagsOverrideStore.load(storageKey);
  },
  killSessionLeader(sessionKey: string) {
    const { ttyShell } = sessionApi.getSession(sessionKey);
    ttyShell.xterm.sendSigKill();
  },
  onTtyLink(opts: {
    sessionKey: string;
    lineText: string;
    linkText: string;
    linkStartIndex: number;
    lineNumber: number;
  }) {
    // console.log('onTtyLink', opts,
    //   api.getSession(opts.sessionKey).ttyLink,
    //   api.getSession(opts.sessionKey).ttyLink[opts.lineText],
    // );

    try {
      // 🔔 HACK: permit toggle link (e.g. on/off) without leaving link first
      const { xterm } = sessionApi.getSession(opts.sessionKey).ttyShell.xterm;
      const linkifier = (xterm as any)._core.linkifier;
      // console.log(linkifier);
      setTimeout(() => {
        const position = linkifier._positionFromMouseEvent(
          linkifier._lastMouseEvent,
          linkifier._element,
          linkifier._mouseService!,
        );
        position && linkifier._askForLink(position, false);
      });
    } catch (e) {
      console.warn("HACK: permit toggle link: failed", e);
    }

    sessionApi
      .getSession(opts.sessionKey)
      .ttyLink[opts.lineText]?.find((x) => x.linkStartIndex === opts.linkStartIndex && x.linkText === opts.linkText)
      ?.callback(opts.lineNumber);
  },
  persistHistory(sessionKey: string) {
    const { ttyShell } = sessionApi.getSession(sessionKey);
    getTtyStore(sessionKey).patch({ history: ttyShell.getHistory() });
  },
  persistHome(sessionKey: string) {
    const { OLDPWD, CACHE_SHORTCUTS, ...persistedVarLookup } = sessionApi.getSession(sessionKey).var;
    getTtyStore(sessionKey).patch({ vars: jsStringify(persistedVarLookup, false, true) });
  },
  persistShared() {
    getSharedStore().patch({ vars: jsStringify(sessionApi.getShared(), false, true) });
  },
  rehydrate(sessionKey: string) {
    const { history, vars } = getTtyStore(sessionKey).read();

    let storedHome = null as null | Record<string, any>;
    try {
      storedHome = restoreFromPersistedJsStringify(vars ?? "null");
    } catch (e) {
      ttyError(`${sessionKey}: rehydrate /home failed: ${vars}`);
      ttyError(e);
    }

    return { history, var: storedHome };
  },
  removeDevice(deviceKey: string) {
    delete useSession.getState().device[deviceKey];
  },
  removeProcess(pid: number, sessionKey: string) {
    const processLookup = sessionApi.getSession(sessionKey)?.process;
    if (processLookup === undefined) {
      return; // an hmr can drop the session
    }
    const process = processLookup?.[pid];
    if (process === undefined) {
      return;
    }
    killProcess(process);
    delete processLookup[pid];
    if (!Object.values(processLookup).some((p) => p.pgid === process.pgid)) {
      delete sessionApi.getSession(sessionKey).ptagsOverride?.[process.pgid];
    }
  },
  removeSession(sessionKey: string) {
    const session = sessionApi.getSession(sessionKey);
    if (session) {
      const { process, ttyShell, pauseGroups } = session;
      session.verbose = false;
      ttyShell.dispose();
      Object.values(process)
        .reverse()
        .forEach((x) => void killProcess(x));
      // after the kills, so they resume nobody: just their teardowns, e.g. the World's subscription
      Object.values(pauseGroups).forEach((group) => void group.dispose());
      delete useSession.getState().device[ttyShell.key];
      useSession.setState(({ session }) => ({ session: removeFromLookup(sessionKey, session) }));
    } else {
      warn(`removeSession: ${sessionKey}: cannot remove non-existent session`);
    }
  },
  removeTtyLineCtxts(sessionKey: string, lineText: string) {
    delete sessionApi.getSession(sessionKey).ttyLink[lineText];
  },
  resolve(fd: number, meta: JSh.BaseMeta) {
    return useSession.getState().device[meta.fd[fd]];
  },
  sendSignalToGroup(sessionKey: string, pid: number, signalKey: string) {
    const pgid = sessionApi.getProcess({ sessionKey, pid })?.pgid;
    if (pgid === undefined) {
      return;
    }
    for (const process of sessionApi.getProcesses(sessionKey, pgid)) {
      process.onSignals.forEach((onSignal) => onSignal(signalKey));
    }
  },
  setModulePtags(modulePtags: State["static"]["modulePtags"]) {
    useSession.setState((state) => ({ static: { ...state.static, modulePtags } }));
  },
  setLastExitCode(meta: JSh.BaseMeta, exitCode?: number) {
    const session = sessionApi.getSession(meta.sessionKey);
    if (session === undefined) {
      warn(`session ${meta.sessionKey} no longer exists`);
    } else if (typeof exitCode === "number") {
      session.lastExit[meta.background ? "bg" : "fg"] = exitCode;
    } else {
      warn(`process ${meta.pid} had no exitCode`);
    }
  },
  setVar(meta: JSh.BaseMeta, varName: string, varValue: any) {
    const session = sessionApi.getSession(meta.sessionKey);
    const process = session.process[meta.pid];
    if (process !== undefined && (varName in process.localVar || varName in process.inheritVar)) {
      /**
       * One can set a local variable from an ancestral process,
       * but it will only change the value in current process.
       */
      process.localVar[varName] = varValue;
    } else {
      session.var[varName] = varValue;
    }
  },
  setVarDeep(meta: JSh.BaseMeta, varPath: string, varValue: any, recursive = false) {
    const session = sessionApi.getSession(meta.sessionKey);
    const process = session.process[meta.pid];
    const parts = varPath.split("/");
    const cacheShortcuts = session.var.CACHE_SHORTCUTS || {};

    let root: Record<string, any>, normalParts: string[];

    /**
     * - We support writing to local process variables,
     *   e.g. `( cd && echo 'pwn3d!'>PWD && pwd )`
     * - We support writing to cacheShortcuts,
     *   e.g. `expr 0.5 > w/n/rob/colorScale`
     */
    const localCtxt =
      parts[0] in process.localVar ? process.localVar : parts[0] in process.inheritVar ? process.inheritVar : null;
    if (localCtxt) {
      root = localCtxt;
      normalParts = parts;
    } else if (parts[0] in cacheShortcuts) {
      // 🔔 cacheShortcuts override any local parts[0]
      root = queryClientApi.get([session.var[cacheShortcuts[parts[0]]]] as any) as Record<string, any>;
      normalParts = parts.slice(1);
    } else {
      root = { home: session.var, shared: sessionApi.getShared() };
      normalParts = computeNormalizedParts(varPath, sessionApi.getVar(meta, "PWD") as string);

      if (!((normalParts[0] === "home" || normalParts[0] === "shared") && normalParts.length > 1)) {
        throw new ShError("only /home and /shared are writable", 1);
      }
    }

    try {
      const leafKey = normalParts.pop() as string;
      const parent = resolveNormalized(normalParts, root, recursive);
      parent[leafKey] = varValue;
    } catch (e) {
      throw new ShError(`cannot resolve /${normalParts.join("/")}`, 1);
    }
  },
  writeMsg(sessionKey: string, msg: string, level: "info" | "error") {
    sessionApi.getSession(sessionKey).ttyIo.write({ key: level, msg });
  },
};

export const sharedFolder = rehydrateShared();

export const useSession = create<State>()(
  (_set, _get): State => ({
    device: {},
    session: {},
    shared: sharedFolder,
    static: { modulePtags: {} },
  }),
);

function rehydrateShared() {
  let rehydratedShared = {} as Record<string, any>;
  const prevShared = getSharedStore().read().vars ?? "{}";
  try {
    rehydratedShared = restoreFromPersistedJsStringify(prevShared);
  } catch (e) {
    ttyError(`rehydrate /shared failed: ${prevShared}`);
    ttyError(e);
  }
  return rehydratedShared;
}

export type State = {
  device: KeyedLookup<Device>;
  session: KeyedLookup<Session>;
  shared: Record<string, any>;
  /** The same for every session, set once on load */
  static: {
    /** Ptags per module, kept out of `/lib` — see `docs/jsh-pause.md` */
    modulePtags: typeof import("../jsh/modules")["modulePtags"];
  };
};

export type Session = {
  key: string;
  process: KeyedLookup<ProcessMeta>;
  func: KeyedLookup<NamedFunction>;

  /**
   * Currently only support one tty per session, i.e.
   * cannot have two terminals in same session.
   */
  ttyIo: ShellIo<MessageFromXterm, MessageFromShell>;
  ttyShell: TtyShell;
  ttyLink: { [lineText: string]: TtyLinkCtxt[] };

  etc: Record<string, string>;
  var: {
    [varName: string]: unknown;
    PWD: string;
    OLDPWD: string;
    /** `processApi[key]` is `processApi.getCached(var[CACHE_SHORTCUTS[key]])` */
    CACHE_SHORTCUTS?: { [key: string]: string };
  };

  /** e.g. JS function `modules.core.spawn` */
  modules: Omit<typeof import("../jsh/modules"), "modulePtags">;
  /** By key, one each — see `createPauseGroup` */
  pauseGroups: Record<string, PauseGroup>;
  /** Each process group's ptag overrides, by pgid. They win over its processes' own ptags */
  ptagsOverride: Record<number, PtagsOverride>;

  nextPid: number;
  lastExit: {
    /** Last exit code: foreground */
    fg: number;
    /** Last exit code: background */
    bg: number;
  };
  lastBg: number;
  verbose: boolean;
};

export type Ptags = Record<string, string | boolean | number | undefined | null>;

export type ProcessMeta = {
  /** pid */
  key: number;
  ppid: number;
  pgid: number;
  sessionKey: string;
  /** `0` is suspended, `1` is running, `2` is killed */
  status: ProcessStatus;
  /** Source of code defining this process, as the parser writes it out again. */
  src: string;
  /** The same as it was given, e.g. with its comments and layout — what a caller can compare against */
  origSrc: string;
  /**
   * Executed:
   * - on process finished
   * - on Ctrl-C or `kill`
   */
  cleanups: ((SIGINT?: boolean) => void)[];
  /** Run once the process group it leads ends, however it ends — see `api.onGroupEnd` */
  groupCleanups?: (() => void)[];
  /**
   * We rely on consumers to filter.
   */
  onSignals: ((signalKey: string) => void)[];
  /**
   * Executed on suspend, without clearing `true` returners.
   * The latter should be idempotent, e.g. unsubscribe, pause.
   *
   * - `byPtags` true iff suspended by ptags
   * - thus can distinguish <Tty> pause from process pause
   */
  onSuspends: ((byPtags: boolean) => void | boolean)[];
  /**
   * Executed on resume, without clearing `true` returners.
   * The latter should be idempotent, e.g. reject, resolve.
   */
  onResumes: (() => void | boolean)[];
  positionals: string[];
  /**
   * Variables specified locally in this process.
   * Particularly helpful for background processes and subshells,
   * which have their own PWD and OLDPWD.
   */
  localVar: Record<string, unknown>;
  /** Inherited local variables. */
  inheritVar: Record<string, unknown>;
  ptags: Ptags;
  /** An error ends it, as `set -e`. With `set +e` it runs on. A subprocess inherits it */
  errexit: boolean;
  /** Why it is suspended, when a `KillOpts.reason` suspended it */
  holds?: Set<HoldReason>;
};

export type TtyLinkCtxt = {
  /** Line stripped of ansi-codes. */
  lineText: string;
  /** Label text stripped of ansi-codes e.g. `[ foo ]` has link text `foo` */
  linkText: string;
  /**
   * One character before the link text occurs,
   * or equivalently one character after the leading square bracket.
   */
  linkStartIndex: number;
  /**
   * Callback associated with link
   * @param callback Line we clicked on (possibly wrapped)
   */
  callback(lineNumber: number): void;
};

interface KillOpts {
  STOP?: boolean;
  CONT?: boolean;
  SIGINT?: boolean;
  /**
   * - For `api.killProcesses` this is just passed to suspend callbacks.
   * - For `api.kill` this selects the processes: STOP every live one, CONT the given pids
   */
  byPtags?: boolean;
  GROUP?: boolean;
  ptags?: Ptags;
  /**
   * A hold: STOP adds it, CONT removes it and resumes only once none remain.
   * - this prevents pausers from undoing one another
   * - the Jsh pane uses `"jsh-pane"` (pauses running processes) — see `docs/jsh-pause.md`.
   * - without one, CONT resumes outright
   */
  reason?: HoldReason;
}

/** The running process groups whose overrides are saved under `storageKey` */
function groupsSavedUnder(storageKey: string) {
  return Object.values(useSession.getState().session).flatMap((session) =>
    Object.entries(session.ptagsOverride ?? {}).flatMap(([pgid, override]) =>
      override.storageKey === storageKey ? { session, pgid: Number(pgid), override } : [],
    ),
  );
}

/** Who holds a process paused: the Jsh pane, a pause by hand, else a pause group's key — see `docs/jsh-pause.md` */
export type HoldReason = "jsh-pane" | "manual" | (string & {});
