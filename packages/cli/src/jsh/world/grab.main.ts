import type { Task } from "@npc-cli/util";
import { isPaused } from "./plan.main";

/**
 * Carrying someone off: grabbed, taken to a room the player can't see, the way in shut behind them, then what becomes
 * of them, by `w.e.carryDecide` — see `docs/scp-attacks.md`. Used by jsh `grab`, and by other behaviours directly
 */
export const grabbing = {
  /**
   * Rooms `by` may take someone, nearest first, each with a point well inside: unseen by the player,
   * with no lit npc in or beside it, and not tiny, e.g. a fresher
   */
  chooseRooms(w: JshCli.WorldState, by: string) {
    const from = w.npc.npcToRoom.get(by)?.grKey;
    if (from === undefined) return [];
    const playerAt = w.player === null ? undefined : w.npc.npcToRoom.get(w.player.key)?.grKey;
    const seen = new Set(playerAt === undefined ? [] : w.e.roomsInView(playerAt).map((room) => room.grKey));
    const litNear = new Set(
      [...w.e.litRooms.values()].flat().flatMap((room) => roomsWithin(w, room.grKey, litNearDepth)),
    );
    return roomsWithin(w, from, searchDepth).flatMap((grKey) => {
      if (grKey === from || seen.has(grKey) || litNear.has(grKey) || floorArea(w, grKey) < minFloorArea) return [];
      const to = pointIn(w, grKey);
      return to === null ? [] : [{ grKey, to }];
    });
  },

  /**
   * `by` grabs `at` and carries them off to the nearest room it can reach of `chooseRooms`, shutting its only open
   * door behind them. Resolves with what became of them. Paused, it holds them where it stands. Cancelled, it puts
   * them down. Shot, as `w.e.carryInterrupt` decides, it lets go, rejecting `interrupted`
   */
  async run(
    w: JshCli.WorldState,
    { by, at, task, paused, resumed, fast = true }: RunOpts,
  ): Promise<JshCli.CarryOutcome> {
    /** What `start` resolves, started again once resumed whenever a pause rejects it */
    const again = async <T>(start: () => Promise<T>) => {
      while (true) {
        try {
          return (await task.wait(start())) as T;
        } catch (e) {
          if (isPaused(e) === false) throw e;
          await task.wait(resumed());
        }
      }
    };
    let unshut = () => {};
    try {
      await again(() => w.e.grab({ npcKey: by, at, task, paused, fast }));
      unshut = grabbing.shutAsTheyGo(w, by, at);
      const rooms = grabbing.chooseRooms(w, by);
      let arrived: null | Geomorph.GmRoomKey = null;
      for (const { grKey, to } of rooms) {
        const blocked = await again(() => w.e.move({ npcKey: by, to, fast })).then(
          () => false,
          (e) => (isBlocked(e) ? true : Promise.reject(e)),
        );
        if (blocked === false) {
          arrived = grKey;
          break;
        }
      }
      if (arrived === null) throw Error("nowhere to take them");
      await grabbing.shutBehind(w, by, arrived, task);
      return await grabbing.decide(w, by, at, arrived);
    } finally {
      unshut();
      // killed, or failed on the way: put down alive
      if (w.n[by]?.anim.attack.pair?.with.key === at) await w.e.letGo({ npcKey: by, as: "put-down" });
    }
  },

  /** Shuts each open door behind them as both leave its doorway, unless another is in it. Returns its stop */
  shutAsTheyGo(w: JshCli.WorldState, by: string, at: string) {
    const sub = w.events.subscribe({
      next(e) {
        if (e.key !== "exit-collider" || e.type !== "inside" || (e.npcKey !== by && e.npcKey !== at)) return;
        const { gdKey } = e.meta;
        // once the World has noted them gone
        queueMicrotask(() => {
          if ((w.e.doorToNpcs[gdKey]?.inside.size ?? 0) > 0 || w.door.byKey[gdKey]?.open !== true) return;
          shut(w, gdKey, by);
        });
      },
    });
    return () => sub.unsubscribe();
  },

  /** Its only open doorway, shut behind `by` once clear, else left be. Resolves once shut */
  async shutBehind(w: JshCli.WorldState, by: string, grKey: Geomorph.GmRoomKey, task: Task) {
    /** Open, opening or shutting */
    const unshut = doorsOf(w, grKey).filter((gdKey) => w.door.isSeenThrough(gdKey));
    /** One a doorway: a double door's halves, or a hull door's twin, shut together */
    const doorways = unshut.filter(
      (gdKey, i) => !unshut.slice(0, i).some((o) => w.door.byKey[o]?.partners.includes(gdKey)),
    );
    if (doorways.length !== 1) return;
    const [gdKey] = doorways;
    await task.until(() => (w.e.doorToNpcs[gdKey]?.inside.size ?? 0) === 0, shutWaitMs);
    if (w.door.byKey[gdKey]?.open === true) shut(w, gdKey, by);
    await task.until(() => !w.door.isSeenThrough(gdKey), shutWaitMs);
  },

  /**
   * What becomes of `at`, by `w.e.carryDecide`, else killed. Seen (either lit, or the room in view), only a throw
   * or a put-down plays. Unseen, they are laid there at once. Escaping, they run back out
   */
  async decide(w: JshCli.WorldState, by: string, at: string, grKey: Geomorph.GmRoomKey) {
    let decided: undefined | JshCli.CarryOutcome;
    try {
      decided = w.e.carryDecide?.({ by, npcKey: at });
    } catch (e) {
      console.warn("w.e.carryDecide threw", e);
    }
    const outcome = decided ?? "kill";
    const playerAt = w.player === null ? undefined : w.npc.npcToRoom.get(w.player.key)?.grKey;
    const inView = playerAt !== undefined && w.e.roomsInView(playerAt).some((room) => room.grKey === grKey);
    const seen = inView || w.n[by]?.lit === true || w.n[at]?.lit === true;
    await w.e.letGo({ npcKey: by, as: letGoAs[outcome][seen ? 1 : 0] });
    if (outcome === "escape") {
      const out = grabbing.chooseRooms(w, at).find((room) => room.grKey !== grKey);
      if (out !== undefined) void w.e.move({ npcKey: at, to: out.to, fast: true }).catch(() => {});
    }
    return outcome;
  },
};

/** Rooms within `depth` hops of `grKey` on the room graph, nearest first: doors, a hull's twin and windows each a hop */
function roomsWithin(w: JshCli.WorldState, grKey: Geomorph.GmRoomKey, depth: number) {
  return w.gmRoomGraph
    .getReachableUpTo(grKey, (_, d) => d >= depth)
    .flatMap((node) => (node.type === "room" ? [node.id as Geomorph.GmRoomKey] : []));
}

/** A navmesh point inside `grKey`, as near its middle as may be, spiralling out. `null` if none */
function pointIn(w: JshCli.WorldState, grKey: Geomorph.GmRoomKey) {
  const node = w.gmRoomGraph.getNode(grKey);
  if (node === null) return null;
  const { x, y } = node.astar.centroid;
  for (const r of [0, 0.5, 1, 1.5, 2])
    for (let i = 0; i < (r === 0 ? 1 : 8); i++) {
      const p = w.e.navNear({ x: x + r * Math.cos((i * Math.PI) / 4), y: y + r * Math.sin((i * Math.PI) / 4) }, 0.1);
      if (p !== null && w.findRoomContaining(p)?.grKey === grKey) return p;
    }
  return null;
}

/** Square metres of `grKey`'s floor: its outline, less any holes */
function floorArea(w: JshCli.WorldState, grKey: Geomorph.GmRoomKey) {
  const node = w.gmRoomGraph.getNode(grKey);
  const room = node?.type === "room" ? w.gms[node.gmId]?.rooms[node.roomId] : undefined;
  if (room === undefined) return 0;
  const area = (pts: Geom.VectJson[]) =>
    Math.abs(pts.reduce((a, p, i) => a + p.x * pts[(i + 1) % pts.length].y - pts[(i + 1) % pts.length].x * p.y, 0) / 2);
  return area(room.outline) - room.holes.reduce((a, hole) => a + area(hole), 0);
}

/** Doors of `grKey` */
function doorsOf(w: JshCli.WorldState, grKey: Geomorph.GmRoomKey) {
  const node = w.gmRoomGraph.getNode(grKey);
  if (node === null) return [];
  return w.gmRoomGraph.getSuccs(node).flatMap((next) => (next.type === "door" ? [next.id as Geomorph.GmDoorKey] : []));
}

/** `by` shuts `gdKey`, held or not: a held one stays held, shut */
function shut(w: JshCli.WorldState, gdKey: Geomorph.GmDoorKey, by: string) {
  w.e.toggleDoor(gdKey, { close: true, npcKey: by, held: w.door.byKey[gdKey]?.held === true || undefined });
}

/** Whether a carry's walk could not get there, e.g. a locked door or a full room: another room may do */
function isBlocked(e: unknown) {
  return e instanceof Error && (e.message === "locked" || e.message === "room full" || e.message === "no path");
}

type RunOpts = {
  by: string;
  at: string;
  task: Task;
  /** Whether its job is paused by more than the World, which holds everything itself */
  paused: () => boolean;
  /** Resolves once its job resumes */
  resumed: () => Promise<void>;
  /** Runs, else walks. By default `true` */
  fast?: boolean;
};

/** How it lets go of them by what becomes of them, unseen or seen */
const letGoAs = {
  kill: ["dead", "thrown"],
  unconscious: ["unconscious", "thrown-unconscious"],
  escape: ["escape", "escape"],
} as const satisfies Record<JshCli.CarryOutcome, readonly [JshCli.LetGoOpts["as"], JshCli.LetGoOpts["as"]]>;

/** Square metres a room's floor needs at least: freshers and lockers are 4 or less, the least stateroom 10 */
const minFloorArea = 8;
/** Hops on the room graph within which a lit npc's room rules out a room */
const litNearDepth = 3;
/** Hops on the room graph it looks for a room within */
const searchDepth = 12;
/** Milliseconds it waits for a doorway to clear before leaving the door open */
const shutWaitMs = 2000;
