import {
  ansi,
  type ProcessMeta,
  ProcessTag,
  type Ptags,
  type Session,
  sessionApi,
  toProcessStatus,
} from "@npc-cli/cli";
import { worldPtag } from "@npc-cli/cli/jsh/world/ptag";
import { uiStoreApi } from "@npc-cli/ui-sdk/ui.store";
import { error, pause, warn } from "@npc-cli/util/legacy/generic";
import { type AutorunEntry, autorunApi, ptagsStorageKeyOf, substitute } from "./store";
import { findTty, findTtys, worldTtyOf } from "./ttys";

export { worldTtyOf };

/**
 * How this World came to mount, by the World its key last mounted with: a page `load`, a `remount`, or the `same` World.
 * Outside React, as a World's remount remounts its pill too
 */
export function getMountStatus(worldKey: string, w: object): "load" | "remount" | "same" {
  const last = lastWorldByKey.get(worldKey);
  lastWorldByKey.set(worldKey, w);
  return last === undefined ? "load" : last === w ? "same" : "remount";
}

/** Runs the World's autorun if autorun is on. Resolves once each command has started or been skipped */
export async function runAutorun(worldKey: string): Promise<void> {
  if (autorunApi.get(worldKey).autorun === false) return;
  await Promise.all(
    Array.from(entriesByTty(worldKey), async ([sessionKey, group]) => {
      if (sessionKey === undefined) return warn(`autorun: ${worldKey} has no tty: skipped ${group.length}`);
      const ran: string[] = [];
      for (const entry of group) {
        const ptags = { [ProcessTag.ptagsStorageKey]: ptagsStorageKeyOf(worldKey, entry.id) };
        if (await runEntry(sessionKey, entry.src, ptags).catch(error)) ran.push(labelOf(entry));
      }
      if (ran.length > 0) {
        sessionApi.writeMsg(sessionKey, `autorun ${ansi.White}${ran.join(", ")}`, "info");
      }
    }),
  );
}

/** Kills the World's autorun commands still running, e.g. whilst it mirrors a server */
export function stopAutorun(worldKey: string, why: string): void {
  for (const [sessionKey, group] of entriesByTty(worldKey)) {
    const session = sessionKey === undefined ? undefined : getSession(sessionKey);
    if (session === undefined) continue;
    const srcs = new Set(group.map((entry) => entry.src));
    const pgids = liveProcesses(session).flatMap((p) =>
      p.key === p.pgid && p.key !== 0 && srcs.has(p.origSrc) ? p.pgid : [],
    );
    if (pgids.length === 0) continue;
    sessionApi.kill(session.key, pgids, { GROUP: true, SIGINT: true });
    sessionApi.writeMsg(session.key, `autorun ${ansi.White}stopped: ${why}`, "info");
  }
}

/** The World's autorun entries, substituted, by the tty each runs in */
function entriesByTty(worldKey: string) {
  const { subs } = autorunApi.get(worldKey);
  const worldTty = worldTtyOf(worldKey);
  const entries = autorunApi.entries(worldKey).map((entry) => {
    const own = subs?.[entry.id];
    return { ...entry, src: substitute(entry.src, own), comment: substitute(entry.comment, own) };
  });
  return Map.groupBy(entries, (x) => x.sessionKey ?? worldTty);
}

/** Its comment's first line, else its command's */
function labelOf({ comment, src }: AutorunEntry) {
  return (comment.split("\n")[0].replace(/^#\s*/, "") || src.split("\n")[0]).trim();
}

/**
 * In each tty on the World running a world process: kills its world jobs and any foreground job, then re-runs its profile.
 * Then runs the autorun. Each step is announced, and given a moment
 */
export async function rebootWorld(worldKey: string, onStep: (label: string) => void): Promise<void> {
  const sessionKeys = findTtys(worldKey).flatMap(({ sessionKey }) => {
    const session = getSession(sessionKey);
    // the shell's own `WORLD_KEY`, as a saved one can differ from its tab's, and `awaitWorld` waits on it
    if (session === undefined || session.var.WORLD_KEY !== worldKey) return [];
    return liveProcesses(session).some(isWorldProcess) ? [sessionKey] : [];
  });
  const step = async (label: string, run?: (session: Session) => unknown) => {
    onStep(label);
    for (const sessionKey of sessionKeys) {
      sessionApi.writeMsg(sessionKey, `reboot ${ansi.White}${label}`, "info");
    }
    await Promise.all(sessionKeys.map(async (key) => run?.(getSession(key) as Session)));
    await pause(stepPauseMs);
  };

  await step("killing jobs", killWorldJobs);
  await step("running profiles", async (session) => {
    if (await until(() => session.ttyShell.isInteractive(), interactiveWaitMs)) return session.ttyShell.runProfile();
    warn(`reboot: ${session.key} never became interactive: its profile was not re-run`); // else it would hang
  });
  await step("autorun");
  await runAutorun(worldKey);
}

/** Kills the foreground job, if any, and every job with a world process */
function killWorldJobs(session: Session) {
  if (session.ttyShell.isProfileFinished() && session.ttyShell.isInteractive() === false) {
    sessionApi.killSessionLeader(session.key); // ctrl-c
  }
  const pgids = new Set(liveProcesses(session).flatMap((p) => (isWorldProcess(p) && p.pgid !== 0 ? p.pgid : [])));
  sessionApi.kill(session.key, [...pgids], { GROUP: true, SIGINT: true }); // as the Jobs panel's kill
}

function isWorldProcess(p: ProcessMeta) {
  return p.ptags?.[worldPtag] === true;
}

function liveProcesses(session: Session) {
  return Object.values(session.process).filter((p) => p.status !== toProcessStatus.Killed);
}

/** Runs `src` in the background, once its tty is up. Was it started? */
async function runEntry(sessionKey: string, src: string, ptags: Ptags): Promise<boolean> {
  const ttyMeta = findTty(sessionKey);
  if (ttyMeta === undefined) {
    warn(`autorun: no tty ${sessionKey}: skipped: ${src}`);
    return false;
  }
  if (getSession(sessionKey) === undefined) {
    uiStoreApi.markEverSeen(ttyMeta.id); // mounts it offscreen
  }

  const ready = await until(() => getSession(sessionKey)?.ttyShell.isProfileFinished() === true);
  const session = getSession(sessionKey);
  if (ready === false || session === undefined) {
    warn(`autorun: ${sessionKey} never finished its profile: skipped: ${src}`);
    return false;
  }
  if (isRunning(session, src)) return false;

  let unlisten = noop;
  const started = new Promise<void>((resolve) => {
    unlisten = session.ttyShell.io.handleWriters((msg) => {
      if (msg?.key !== "external" || msg.msg.key !== "process-leader" || msg.msg.act !== "started") return;
      sessionApi.getProcess({ sessionKey, pid: msg.msg.pid })?.origSrc === src && resolve();
    });
  });
  session.ttyShell.sourceExternal(src, { background: true, ptags }).catch(error);
  await Promise.race([started, timeout()]);
  unlisten();
  return true;
}

function getSession(sessionKey: string): undefined | Session {
  return sessionApi.getSession(sessionKey);
}

/**
 * Does an unkilled process lead `src`, as given rather than as the shell re-prints it? Paused counts.
 * The shell, pid `0`, keeps the last line typed, so counts only until its prompt is back.
 */
export function isRunning(session: Session, src: string) {
  const busy = !session.ttyShell.isInteractive();
  return liveProcesses(session).some((p) => p.key === p.pgid && p.origSrc === src && (p.key !== 0 || busy));
}

/** Polls `test` until it holds, else gives up after `giveUpMs` */
async function until(test: () => boolean, giveUpMs = waitMs): Promise<boolean> {
  const giveUpAt = Date.now() + giveUpMs;
  while (test() === false) {
    if (Date.now() > giveUpAt) return false;
    await new Promise((resolve) => setTimeout(resolve, pollMs));
  }
  return true;
}

function timeout() {
  return new Promise<void>((resolve) => setTimeout(resolve, waitMs));
}

const noop = () => {};
/** The World each key last mounted with. A hot reload of this module empties it, so the next remount is a `load` */
const lastWorldByKey = new Map<string, object>();
/** A pause after each reboot step, so each is seen */
const stepPauseMs = 400;
const pollMs = 250;
/** How long a step waits, e.g. on a tty which never boots */
const waitMs = 20000;
/** How long a reboot waits for a tty's prompt once its jobs are killed */
const interactiveWaitMs = 2000;
