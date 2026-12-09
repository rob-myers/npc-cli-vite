import { Task } from "@npc-cli/util";
import { getUnknownNakeds } from "./core";
import { grabbing } from "./grab.main";

/**
 * `grab <victim> with:<attacker>`, else `grab <victim> <attacker>`: the attacker carries them off to a room the player
 * can't see, where they die, else as `w.e.carryDecide` says. Paused, it holds them where it stands. Killed, it puts
 * them down. Shot, it may let go — see `w.e.carryInterrupt`. It runs, unless `calmly`
 * ```sh
 * grab rob scp-1000
 * grab rob with:scp-1000 calmly
 * ```
 */
export async function grab(ct: JshCli.RunArg) {
  const { api, w } = ct;
  const opts = api.jsArg(ct.args);
  const [at, bare] = getUnknownNakeds(opts);
  const by = typeof opts.with === "string" ? opts.with : bare;
  if (at === undefined || by === undefined)
    throw Error("usage: grab <victim> <attacker>, or grab <victim> with:<attacker>");
  for (const key of [at, by]) w.npc.get(key);
  // its waits run down only whilst it runs
  const task = new Task(
    () => api.isRunning() === false,
    () => 1000 * w.gameTime.now(),
  );
  /** Paused by more than the World, which holds them itself */
  const paused = () => api.isRunning() === false && api.isHeldOnlyBy("world") === false;
  const handlers = api.handleStatus({
    cleanup: () => (task.cancel(), w.n[by]?.rejectAll(Error("killed"))),
    // they stop, to go on once resumed
    onSuspend: () => (api.isHeldOnlyBy("world") === false && w.n[by]?.rejectAll(Error("paused")), true),
  });
  try {
    await task.run(() =>
      grabbing.run(w, { by, at, task, paused, resumed: () => api.awaitResume(), fast: opts.calmly !== true }),
    );
  } finally {
    handlers.dispose();
  }
}
