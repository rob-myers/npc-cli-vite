import { lowerHead, straighten } from "@npc-cli/ui__world/actions";
import { geomService } from "@npc-cli/util/geom-service";
import { ansi } from "../../shell/const";
import { bodyOf, bodyOffPath, crawls } from "./redirect";
import { getRoomDoorKeys } from "./worker.main";

/**
 * Who each walker is in the way of: walkers × idle npcs in their rooms, each through the numbered stages below.
 * Owned by jsh `sidestep`, which acts on what it yields — see `docs/sidestep.md`
 */
export class SidestepLookout {
  /** By npcKey, the walker they made way for on this approach, and when in world seconds */
  asked = new Map<string, { walker: string; at: number }>();
  /** By npcKey, the walker slowed beside them, and since when in world seconds */
  beside = new Map<string, { walker: string; since: number }>();
  /** Each idle npc and walker whose arms touch, by `{npcKey} {walker}` */
  touching = new Set<string>();
  /** `besides`' answer, refilled each tick */
  private near: Beside[] = [];
  /** Each idle npc and walker `bendable` gave, by `{npcKey} {walker}`, to the walker, whilst they walk */
  bent = new Map<string, string>();
  /** When `bendable` next looks, in world seconds */
  private nextBend = 0;
  /** What `coming` tested since the last report */
  tally: Tally;
  /** The moving npcs, by npcKey */
  walkers = new Map<string, Walker>();

  constructor(w: JshCli.WorldState) {
    this.tally = { since: w.gameTime.now(), looks: new Map(), tested: new Map() };
    for (const key of w.e.moving) if (isWalking(w.n[key])) this.walkers.set(key, this.place(w, key));
  }

  /**
   * Each walker due a look: whom they are coming at, and in how many seconds.
   * Looks again as soon as anyone in their rooms could matter
   */
  *coming(w: JshCli.WorldState, now: number, isFree: IsFree, ignore: Ignore): Generator<Coming> {
    const c = lookoutConfig;
    for (const [key, walker] of this.walkers) {
      // 1. due
      const by = w.n[key];
      if (walker.nextLook > now || by?.agent == null || by.isMoving() === false || ignore(key)) continue;
      const { agent } = by;
      const speed = Math.hypot(agent.velocity[0], agent.velocity[2]);
      const heading = headingOf(by);
      /** The furthest apart they can be, for the walker to reach them in time */
      const reach = speed * c.anticipateSecs + 2 * agent.radius;
      /** Passing through, e.g. a wasd step, their path stops short of where they go */
      const passing = by.anim.arrive === false;
      const path = passing ? carriedOn(pathOf(by), heading, reach) : pathOf(by);
      bump(this.tally.looks, key);
      let nearest = Infinity;

      // 2. candidates
      for (const npc of this.candidates(w, walker, key, path, reach)) {
        const [dx, dy] = [npc.position.x - by.position.x, npc.position.z - by.position.z];
        nearest = Math.min(nearest, Math.max(Math.abs(dx), Math.abs(dy)));
        // 3. box
        if (Math.abs(dx) > reach || Math.abs(dy) > reach) {
          this.note(npc.key, "failed-box");
          continue;
        }
        // 4. ahead: one behind is falling away
        if (heading === null || heading.x * dx + heading.y * dy <= 0) {
          this.note(npc.key, "failed-ahead");
          continue;
        }
        const between = Math.hypot(dx, dy);
        const eta = Math.max(0, between - agent.radius - (npc.agent?.radius ?? 0)) / Math.max(speed, c.headingMin);
        // a wounded one straightens for whoever is on course for them, soon, free to make way or not
        const radii = agent.radius + (npc.agent?.radius ?? 0) + c.pathMargin;
        /** How near their body, a crawler's all along it, comes to the walker's path */
        const off = bodyOffPath(bodyOf(npc), path);
        if (npc.anim.wounded && eta <= c.anticipateSecs && off <= radii) straighten(npc, eta + c.straightenSecs);
        // an idle crawler whose head is on their way soon lowers it, so they walk over them — see `lowerHead`
        if (crawls(npc) && npc.isMoving() === false && eta <= c.anticipateSecs && offPath(npc.point, path) <= radii)
          lowerHead(npc);
        // 5. free, and not yet asked this approach. Hemmed in by another idle npc, they need not have settled
        const hem = hemmed(w, by, npc, path);
        if (this.asked.get(npc.key)?.walker === key || isFree(npc, hem) !== null) {
          this.note(npc.key, "failed-free");
          continue;
        }
        // 6. on course: the walker's body would meet theirs, or they stand in a doorway on the way
        if (off > radii && inDoorway(w, walker, npc, path) === false) {
          this.note(npc.key, "failed-course");
          continue;
        }
        // 7. soon, and before the walker arrives, unless passing through
        if (eta > c.anticipateSecs || (passing === false && by.distanceTo(by.last.dst) < between)) {
          this.note(npc.key, "failed-soon");
          continue;
        }
        this.note(npc.key, "passed-coming");
        yield { walker: by, npc, eta, passing, hemmed: hem };
      }

      // an open door on their way counts too, so they look again in time for whoever stands just beyond it
      for (const door of walker.doors)
        if (door.beyond !== null && w.door.byKey[door.gdKey]?.open === true && crossesWithin(path, door, Infinity))
          nearest = Math.min(
            nearest,
            Math.max(Math.abs(door.centre.x - by.position.x), Math.abs(door.centre.y - by.position.z)),
          );

      // 8. next look: no sooner than they could be in reach of the nearest
      const wait = (nearest - 2 * agent.radius) / Math.max(agent.maxSpeed, c.headingMin) - c.anticipateSecs;
      walker.nextLook = now + Math.min(c.lookMaxSecs, Math.max(c.lookSecs, wait));
    }
  }

  /** The npcs in `walker`'s room, and beyond any open door of it their way crosses within `reach` */
  *candidates(
    w: JshCli.WorldState,
    walker: Walker,
    self: string,
    path: Geom.VectJson[],
    reach: number,
  ): Generator<JshCli.Npc> {
    const rooms = walker.room === null ? [] : [walker.room];
    const [at] = path;
    for (const door of walker.doors) {
      if (door.beyond === null || w.door.byKey[door.gdKey]?.open !== true) continue;
      if (Math.abs(door.centre.x - at.x) > reach || Math.abs(door.centre.y - at.y) > reach) continue;
      if (crossesWithin(path, door, reach) === true) rooms.push(door.beyond);
    }
    for (const npc of w.npc.near.inRooms(rooms, self)) if (npc.crowdless !== true) yield npc;
  }

  /**
   * Each idle npc within `ahead` of a walker, their way passing nearer than both radii and `pass`, given once a walk.
   * Only whom `mayBend` allows. Not walkers by wasd. Looked at every `lookSecs`
   */
  *bendable(
    w: JshCli.WorldState,
    now: number,
    isFree: IsFree,
    ignore: Ignore,
    { ahead, pass }: { ahead: number; pass: number },
    mayBend: (walkerKey: string, npc: JshCli.Npc) => boolean,
  ): Generator<{ walker: JshCli.Npc; npc: JshCli.Npc }> {
    // with no walker it waits for one, so its looks keep time with the first walk, e.g. in a `lockstep` replay
    if (now < this.nextBend || this.walkers.size === 0) return;
    this.nextBend = now + lookoutConfig.lookSecs;
    for (const [key, walker] of this.walkers) {
      const by = w.n[key];
      if (by?.agent == null || by.isMoving() === false || ignore(key) || by.last.dst.meta?.wasd === true) continue;
      const [heading, path] = [headingOf(by), pathOf(by)];
      if (heading === null) continue;
      for (const npc of this.candidates(w, walker, key, path, ahead)) {
        const [dx, dy] = [npc.position.x - by.position.x, npc.position.z - by.position.z];
        if (npc.isMoving() || Math.hypot(dx, dy) > ahead || heading.x * dx + heading.y * dy <= 0) continue;
        if (mayBend(key, npc) === false) continue; // after the cheap tests, as few may
        const pair = `${npc.key} ${key}`;
        if (this.bent.has(pair) || this.asked.get(npc.key)?.walker === key) continue;
        if (bodyOffPath(bodyOf(npc), path) > by.agent.radius + (npc.agent?.radius ?? 0) + pass || isFree(npc) !== null)
          continue;
        this.bent.set(pair, key);
        yield { walker: by, npc };
      }
    }
  }

  /** Forgets whom each made way for, once that walker has stopped, gone or passed them, or `askedSecs` on */
  forget(w: JshCli.WorldState, now: number) {
    for (const [npcKey, { walker, at }] of this.asked) {
      const [npc, by] = [w.n[npcKey], w.n[walker]];
      const passed = npc === undefined || by === undefined || by.isMoving() === false || isBehind(npc, by);
      if (passed || now - at >= lookoutConfig.askedSecs) this.asked.delete(npcKey);
    }
  }

  /** Each walker with crowd neighbours within `dist`, and those neighbours: once a tick, for `heldUp` and `brushed` */
  besides(w: JshCli.WorldState, ignore: Ignore): Beside[] {
    this.near.length = 0;
    for (const key of this.walkers.keys()) {
      const by = w.n[key];
      // most have no neighbours at all, and allocate nothing
      if (by?.agent == null || by.agent.neis.length === 0 || by.isMoving() === false || ignore(key)) continue;
      const beside = w.npc.near.beside(key, lookoutConfig.dist);
      if (beside.length > 0) this.near.push({ by, agent: by.agent, beside });
    }
    return this.near;
  }

  /**
   * The fallback, each tick: whom each walker is held up by, among their crowd neighbours (`besides`).
   * `why` says why a neighbour is not, else is `null`
   */
  *heldUp(w: JshCli.WorldState, near: Beside[], now: number, isFree: IsFree): Generator<HeldUp> {
    const c = lookoutConfig;
    const seen = new Set<string>();
    // 1. near: the crowd's own neighbours
    for (const { by, agent, beside } of near) {
      const key = by.key;
      const [heading, path] = [headingOf(by), pathOf(by)]; // once per walker with someone near
      const headway = headwayOf(agent, path);
      const walker = this.walkers.get(key);
      for (const { npc } of beside) {
        seen.add(npc.key);
        const [dx, dy] = [npc.position.x - by.position.x, npc.position.z - by.position.z];
        // stood in a doorway on their way, they are in it, however a jammed walker heads
        const doorway = walker !== undefined && inDoorway(w, walker, npc, path);
        // 2. ahead
        if (doorway === false && heading !== null && heading.x * dx + heading.y * dy <= 0) {
          yield { walker: by, npc, why: "passed", seg: [by.point, npc.point] };
          continue;
        }
        // 3. on their way: near enough that their bodies meet
        const onPath = nearestOnPath(npc.point, path);
        if (doorway === false && dist(npc.point, onPath) > agent.radius + (npc.agent?.radius ?? 0) + c.pathMargin) {
          yield { walker: by, npc, why: "path clear", seg: [npc.point, onPath] };
          continue;
        }
        // 4. free, and not yet asked this approach
        const why = this.asked.get(npc.key)?.walker === key ? "asked" : isFree(npc);
        if (why !== null) {
          this.beside.delete(npc.key);
          yield { walker: by, npc, why };
          continue;
        }
        // 5. slowed for `lingerSecs`
        const slowed = headway < c.slowShare * agent.maxSpeed;
        const prev = this.beside.get(npc.key);
        if (prev?.walker !== key || slowed === false) {
          this.beside.set(npc.key, { walker: key, since: now }); // timed afresh
        } else if (now - prev.since >= c.lingerSecs) {
          this.beside.delete(npc.key);
          yield { walker: by, npc, why: null };
        }
      }
    }
    for (const npcKey of this.beside.keys()) if (seen.has(npcKey) === false) this.beside.delete(npcKey);
  }

  /** Each idle npc a walker's arms pass into by `brushDepth` within `brushLeadSecs`, as they first do. Again only once parted by `brushApart` */
  *brushed(near: Beside[]): Generator<Brush> {
    const { armHalf, brushDepth, brushApart, brushLeadSecs } = lookoutConfig;
    const still = new Set<string>();
    for (const { by, beside } of near) {
      const idle = beside.filter(({ npc }) => npc.isMoving() === false);
      if (idle.length === 0) continue;
      const [vx, , vz] = by.agent?.velocity ?? [0, 0, 0];
      const arms = armsOf(by).map(({ x, y }) => ({ x: x + vx * brushLeadSecs, y: y + vz * brushLeadSecs }));
      const key = by.key;
      for (const { npc } of idle) {
        const pair = `${npc.key} ${key}`;
        const gap = linesDist(arms, armsOf(npc)) - 2 * armHalf;
        if (gap > (this.touching.has(pair) ? brushApart : -brushDepth)) continue;
        still.add(pair);
        if (this.touching.has(pair)) continue;
        this.touching.add(pair);
        yield { npcKey: npc.key, walker: key, asked: this.asked.get(npc.key)?.walker === key };
      }
    }
    for (const pair of this.touching) if (still.has(pair) === false) this.touching.delete(pair);
  }

  /** Counts `npcKey`'s `outcome` in `coming`, for the report */
  note(npcKey: string, outcome: ComingOutcome) {
    const outcomes = this.tally.tested.get(npcKey) ?? new Map<ComingOutcome, number>();
    this.tally.tested.set(npcKey, outcomes);
    bump(outcomes, outcome);
  }

  /** Notes `npcKey` made way for `walker`, so they do not again this approach */
  noteAsked(npcKey: string, walker: string, now: number) {
    this.asked.set(npcKey, { walker, at: now });
  }

  /** Walkers come and go. One changing room has their rooms and doors placed afresh. Each then looks at once */
  onEvent(e: JshCli.Event, w: JshCli.WorldState) {
    switch (e.key) {
      case "started-moving":
        if (w.n[e.npcKey]?.crowdless !== true) this.walkers.set(e.npcKey, this.place(w, e.npcKey));
        break;
      case "enter-room":
        if (this.walkers.has(e.npcKey)) this.walkers.set(e.npcKey, this.place(w, e.npcKey));
        break;
      case "spawned": {
        // a respawn starts afresh, e.g. each `lockstep` run
        const { npcKey } = e;
        this.walkers.delete(npcKey);
        for (const [key, { walker }] of this.asked) if (key === npcKey || walker === npcKey) this.asked.delete(key);
        for (const [pair, walker] of this.bent)
          if (walker === npcKey || pair.startsWith(`${npcKey} `)) this.bent.delete(pair);
        break;
      }
      case "stopped-moving":
      case "removed-npcs":
        for (const npcKey of e.key === "removed-npcs" ? e.npcKeys : [e.npcKey]) {
          this.walkers.delete(npcKey);
          for (const [pair, walker] of this.bent) if (walker === npcKey) this.bent.delete(pair); // once a walk
        }
        // someone new may stand in anyone's way
        for (const walker of this.walkers.values()) walker.nextLook = -Infinity;
        break;
    }
  }

  /** `npcKey`'s room and its doors, each with the room beyond, as `trackDoorway` finds it. Due a look at once */
  place(w: JshCli.WorldState, npcKey: string): Walker {
    const room = w.npc.npcToRoom.get(npcKey) ?? null;
    const doors = (room === null ? [] : getRoomDoorKeys(w, room.grKey)).flatMap((gdKey): LookoutDoor[] => {
      const door = w.door.byKey[gdKey];
      if (door === undefined) return [];
      const { src, dst, connector } = door;
      const sides = connector.roomIds.map((roomId, i) =>
        roomId === null
          ? w.gmGraph.getOtherGmRoomId(door, connector.roomIds[1 - i] ?? -1)
          : { gmId: door.gmId, roomId },
      );
      const beyond = sides.find((r) => r !== null && (r.gmId !== room?.gmId || r.roomId !== room.roomId)) ?? null;
      const centre = { x: (src.x + dst.x) / 2, y: (src.y + dst.y) / 2 };
      return [{ gdKey, src, dst, centre, beyond }];
    });
    return { nextLook: -Infinity, room, doors };
  }

  /** What `coming` tested since the last call, then forgotten, as tables: each walker's looks, each npc's outcomes */
  *status(w: JshCli.WorldState) {
    const now = w.gameTime.now();
    yield `${heading("over")} ${(now - this.tally.since).toFixed(1)}s`;
    yield heading("walkers");
    yield* table(
      ["walker", "looks", "next", "doors"],
      [...this.walkers].map(([key, walker]) => [
        key,
        this.tally.looks.get(key) ?? 0,
        `${Math.max(0, walker.nextLook - now).toFixed(2)}s`,
        walker.doors.length,
      ]),
    );
    const untracked = Object.keys(w.n).filter((key) => w.n[key].isMoving() && this.walkers.has(key) === false);
    if (untracked.length > 0) yield `  ${ansi.Red}moving but untracked:${ansi.Reset} ${untracked.join(" ")}`;
    yield `${heading("tests")} ${ansi.Grey}where each stopped${ansi.Reset}`;
    yield* table(
      ["npc", "tests", ...comingOutcomes.map((outcome) => outcome.replace(/^\w+-/, ""))],
      [...this.tally.tested].map(([key, counts]) => [
        key,
        [...counts.values()].reduce((sum, n) => sum + n, 0),
        ...comingOutcomes.map((outcome) => counts.get(outcome) ?? 0),
      ]),
      ansi.GreenBright,
    );
    this.tally = { since: now, looks: new Map(), tested: new Map() };
  }
}

/** Why they cannot make way now, else `null` */
type IsFree = (npc: JshCli.Npc, skipSettle?: boolean) => null | string;

/** Walkers passed over: sidestep's own steps and returns, which make way rather than ask for it */
type Ignore = (walkerKey: string) => boolean;

/** A walker coming at an npc, and in how many seconds they reach them */
/** `passing`: the walker passes through, e.g. a wasd step, so their path was carried on */
/** `hemmed`: by another idle npc, so they make way unsettled */
type Coming = { walker: JshCli.Npc; npc: JshCli.Npc; eta: number; passing: boolean; hemmed: boolean };

/** A walker and their crowd neighbours */
type Beside = {
  by: JshCli.Npc;
  agent: NonNullable<JshCli.Npc["agent"]>;
  beside: ReturnType<JshCli.WorldState["npc"]["near"]["beside"]>;
};

/** An idle npc a walker's arms touched, and whether they were asked to make way */
type Brush = { npcKey: string; walker: string; asked: boolean };

/**
 * A walker's crowd neighbour, holding them up when `why` is `null`. `seg` shows why not, for `--debug`:
 * from the walker to them once passed, else from them to the walker's path once clear of it
 */
type HeldUp = { walker: JshCli.Npc; npc: JshCli.Npc; why: null | string; seg?: [Geom.VectJson, Geom.VectJson] };

/** A moving npc's cached candidates, placed when they start or change room */
type Walker = {
  /** When they next look, in world seconds */
  nextLook: number;
  /** Their room, else `null` outside every room */
  room: null | { gmId: number; roomId: number };
  doors: LookoutDoor[];
};

/** A door of a walker's room, and the room beyond it, if any */
type LookoutDoor = {
  gdKey: Geomorph.GmDoorKey;
  src: Geom.VectJson;
  dst: Geom.VectJson;
  centre: Geom.VectJson;
  beyond: null | { gmId: number; roomId: number };
};

/** Each outcome, in the order `coming` tests: its columns in the report */
const comingOutcomes = [
  "failed-box",
  "failed-ahead",
  "failed-free",
  "failed-course",
  "failed-soon",
  "passed-coming",
] as const satisfies readonly ComingOutcome[];

/** A report section's title — see `sidestep --report` */
export const heading = (title: string) => `${ansi.Cyan}${title}${ansi.Reset}`;

/**
 * Rows under a grey `header`, indented under their heading, else `none`. Numbers, units and all, are right-aligned.
 * A zero is dimmed, and the last column's other counts are `lastColor`
 */
export function* table(header: string[], rows: (string | number)[][], lastColor = ansi.White) {
  if (rows.length === 0) {
    yield `  ${ansi.GreyDark}none${ansi.Reset}`;
    return;
  }
  const widths = header.map((_, i) => Math.max(...[header, ...rows].map((row) => `${row[i]}`.length)));
  const right = header.map((_, i) => i > 0 && /^-?[\d.]+[a-z/]*$/.test(`${rows[0][i]}`));
  const pad = (cell: string | number, i: number) =>
    right[i] ? `${cell}`.padStart(widths[i]) : `${cell}`.padEnd(widths[i]);
  yield `  ${ansi.Grey}${header.map(pad).join("  ")}${ansi.Reset}`;
  for (const row of rows) {
    const color = (cell: string | number, i: number) =>
      cell === 0 ? ansi.GreyDark : i === row.length - 1 ? lastColor : ansi.White;
    yield `  ${row.map((cell, i) => color(cell, i) + pad(cell, i)).join("  ")}${ansi.Reset}`;
  }
}

/**
 * An npc's outcome in one run of `coming`'s tests, tallied by name for `sidestep --report`: the test they failed,
 * else `passed-coming` once all pass.
 * Each test, in order, and what failing it means:
 * - `failed-box`: within `reach` of the walker in both x and z? Else too far to matter yet
 * - `failed-ahead`: in front of the walker's heading? Else falling away behind
 * - `failed-free`: free to move (`isFree`), and not yet asked by this walker this approach? Else left be
 * - `failed-course`: within both radii and `pathMargin` of the walker's path? Else their bodies won't meet
 * - `failed-soon`: reached within `anticipateSecs`, before the walker stops? Else not yet, or never
 * - `passed-coming`: passed every test, so yielded to make way
 */
type ComingOutcome = "failed-box" | "failed-ahead" | "failed-free" | "failed-course" | "failed-soon" | "passed-coming";

type Tally = { since: number; looks: Map<string, number>; tested: Map<string, Map<ComingOutcome, number>> };

export const lookoutConfig = {
  /** Within this of a walker, the crowd's `collisionQueryRange`, its avoidance holds one up */
  dist: 0.7,
  /** Coming and held up: the walker's way within both agents' radii and this of them, so their bodies meet */
  pathMargin: 0.1,
  /** Seconds past a walker's arrival a wounded npc stays straight for them */
  straightenSecs: 0.5,
  /** Held up: the walker below this share of their top speed, for `lingerSecs`. Sooner than `stuckDuration` */
  slowShare: 0.5,
  lingerSecs: 0.05,
  /** Asked again after this many game seconds, if still in that walker's way, e.g. jammed */
  askedSecs: 1,
  /** Coming: game seconds between a walker's looks, at most `lookMaxSecs` whilst nobody is near */
  lookSecs: 0.1,
  lookMaxSecs: 1,
  /** Coming: reached within this many seconds */
  anticipateSecs: 0.7,
  /** Half an arm's thickness: arms touch once their centre lines are twice this apart */
  armHalf: 0.06,
  /** Arms brush once they pass this far into each other */
  brushDepth: 0.03,
  /** Seconds ahead a walker's arms are tested, so the brushed turn in time */
  brushLeadSecs: 0.3,
  /** Arms that brushed are said to brush again only once this far apart */
  brushApart: 0.05,
  /** Below this speed, desired or actual, a walker's heading is unknown */
  headingMin: 0.05,
};

/** Where `walker` is, then their next corners past any bend: whether they come at someone is judged by these alone */
export function pathOf(walker: JshCli.Npc) {
  return walker.getCornersPath() ?? [walker.point];
}

/**
 * `pathOf`, then a straight leg on to where they go unless by wasd, for choosing where to step: the crowd keeps
 * their next four corners alone, so a spot on their last leg would seem clear
 */
export function pathOnTo(walker: JshCli.Npc) {
  const path = pathOf(walker);
  const [dst, end] = [walker.last.dst, path[path.length - 1]];
  if (dst.meta?.wasd !== true && Math.hypot(dst.x - end.x, dst.y - end.y) > endSlack) path.push({ x: dst.x, y: dst.y });
  return path;
}

/** Metres a walker's last corner may be short of where they go, before `pathOnTo` adds a leg on to it */
const endSlack = 0.05;

/** `path` carried on `metres` past its end along `heading`, as one passing through goes on */
function carriedOn(path: Geom.VectJson[], heading: null | Geom.VectJson, metres: number) {
  if (heading === null) return path;
  const length = Math.hypot(heading.x, heading.y); // above `headingMin`
  const end = path[path.length - 1];
  return [...path, { x: end.x + (heading.x / length) * metres, y: end.y + (heading.y / length) * metres }];
}

/** Metres from `p` to the nearest leg of `path` */
export function offPath(p: Geom.VectJson, path: Geom.VectJson[]) {
  return Math.min(...path.map((a, i) => geomService.getDistanceToSeg(p.x, p.y, a, path[i + 1] ?? a)));
}

/** Whether `walker`'s `path` heads between `npc` and another idle npc, too close together to pass */
function hemmed(w: JshCli.WorldState, walker: JshCli.Npc, npc: JshCli.Npc, path: Geom.VectJson[]) {
  const within = 4 * (walker.agent?.radius ?? 0) + lookoutConfig.pathMargin;
  return w.npc.near.beside(npc.key, within).some(({ npc: o, dist }) => {
    const mid = { x: (npc.point.x + o.point.x) / 2, y: (npc.point.y + o.point.y) / 2 };
    return o !== walker && o.isMoving() === false && offPath(mid, path) < dist / 2;
  });
}

/** The point of `path` nearest `p`, on any leg */
export function nearestOnPath(p: Geom.VectJson, path: Geom.VectJson[]) {
  let [nearest, least] = [path[0], Infinity];
  for (const [i, a] of path.entries()) {
    const b = path[i + 1] ?? a;
    const [ex, ey] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * ex + (p.y - a.y) * ey) / (ex * ex + ey * ey || 1)));
    const q = { x: a.x + ex * t, y: a.y + ey * t };
    if (dist(p, q) < least) [nearest, least] = [q, dist(p, q)];
  }
  return nearest;
}

const dist = (u: Geom.VectJson, v: Geom.VectJson) => Math.hypot(u.x - v.x, u.y - v.y);

/**
 * Their arms on the ground plane as drawn last frame: hand, elbow and shoulder, then the other's in reverse.
 * A hand is as far past the elbow as the elbow is from the shoulder. Their middle alone without a skeleton
 */
function armsOf(npc: JshCli.Npc): Geom.VectJson[] {
  const [left, right] = (["left", "right"] as const).map((side) => {
    const [upper, fore] = npc.anim.upperOf(side).bones;
    if (upper === undefined || fore === undefined) return [];
    const [s, e] = [upper.bone.matrixWorld.elements, fore.bone.matrixWorld.elements];
    /** The forearm points down its bone's `-y` */
    const down = Math.hypot(e[4], e[5], e[6]) || 1;
    const len = Math.hypot(e[12] - s[12], e[13] - s[13], e[14] - s[14]) / down;
    const hand = { x: e[12] - e[4] * len, y: e[14] - e[6] * len };
    return [hand, { x: e[12], y: e[14] }, { x: s[12], y: s[14] }];
  });
  const arms = [...left, ...right.reverse()];
  return arms.length === 0 ? [npc.point] : arms;
}

/** Metres between two polylines on the ground plane, each a point at least */
function linesDist(u: Geom.VectJson[], v: Geom.VectJson[]) {
  const segs = (p: Geom.VectJson[]) =>
    p.length === 1 ? [[p[0], p[0]] as const] : p.slice(1).map((b, i) => [p[i], b] as const);
  const [us, vs] = [segs(u), segs(v)];
  let least = Infinity;
  for (const a of us) for (const b of vs) least = Math.min(least, segsDist(a, b));
  return least;
}

/** Metres between two segments on the ground plane: `0` if they cross */
function segsDist([a, b]: readonly [Geom.VectJson, Geom.VectJson], [c, d]: readonly [Geom.VectJson, Geom.VectJson]) {
  const side = (p: Geom.VectJson, q: Geom.VectJson, r: Geom.VectJson) =>
    (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  if (side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0) return 0;
  const toSeg = (p: Geom.VectJson, u: Geom.VectJson, v: Geom.VectJson) => geomService.getDistanceToSeg(p.x, p.y, u, v);
  return Math.min(toSeg(a, c, d), toSeg(b, c, d), toSeg(c, a, b), toSeg(d, a, b));
}

/** Metres a second `agent` goes along `path`: folding round whom it touches, its speed is mostly sideways */
function headwayOf(agent: NonNullable<JshCli.Npc["agent"]>, path: Geom.VectJson[]) {
  const [at, next] = path;
  const [vx, , vz] = agent.velocity;
  if (next === undefined) return Math.hypot(vx, vz);
  const [dx, dy] = [next.x - at.x, next.y - at.y];
  return (vx * dx + vz * dy) / (Math.hypot(dx, dy) || 1);
}

/** Which way `walker` means to go, their desired velocity, else as they move. Held up, they barely move */
export function headingOf({ agent }: JshCli.Npc) {
  for (const [x, , z] of agent === null ? [] : [agent.desiredVelocity, agent.velocity]) {
    if (Math.hypot(x, z) > lookoutConfig.headingMin) return { x, y: z };
  }
  return null;
}

/** Whether `npc` is behind `walker`, as they head */
function isBehind(npc: JshCli.Npc, walker: JshCli.Npc) {
  const heading = headingOf(walker);
  const [dx, dy] = [npc.position.x - walker.position.x, npc.position.z - walker.position.z];
  return heading !== null && heading.x * dx + heading.y * dy <= 0;
}

/** Whether `path` crosses the door's line on a leg starting within `reach` of where it starts */
/** `npc` stands inside a door of `walker`'s room that their path goes through: too narrow to pass them */
function inDoorway(w: JshCli.WorldState, walker: Walker, npc: JshCli.Npc, path: Geom.VectJson[]) {
  const gdKey = w.e.npcToDoors[npc.key]?.inside;
  const door = gdKey == null ? undefined : walker.doors.find((d) => d.gdKey === gdKey);
  return door !== undefined && crossesWithin(path, door, Infinity);
}

function crossesWithin(path: Geom.VectJson[], { src, dst }: LookoutDoor, reach: number) {
  const [at] = path;
  for (let i = 0; i + 1 < path.length; i++) {
    const [a, b] = [path[i], path[i + 1]];
    if (Math.abs(a.x - at.x) > reach || Math.abs(a.y - at.y) > reach) return false;
    if (side(src, dst, a) * side(src, dst, b) <= 0 && side(a, b, src) * side(a, b, dst) <= 0) return true;
  }
  return false;
}

/** Which side of the line `ab` `p` lies: its sign */
const side = (a: Geom.VectJson, b: Geom.VectJson, p: Geom.VectJson) =>
  Math.sign((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x));

function bump<K>(counts: Map<K, number>, key: K) {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

/** Whether `npc` walks as the crowd sees it: moving, not crowdless */
function isWalking(npc: undefined | JshCli.Npc) {
  return npc?.isMoving() === true && npc.crowdless !== true;
}
