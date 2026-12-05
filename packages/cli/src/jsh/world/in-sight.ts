/// <reference path="./worker/jsh-worker.d.ts" />

import { spotQueryDetached } from "./perception.main";

/**
 * Whether trackers see their targets by line of sight alone, eyes and facing aside: `aim`, `point` and `watch`.
 * Asked of the worker every `sightConfig.secs` of game time, one batch for every pair. See `docs/perception.md`
 */
export const inSight = {
  /** Follows whether `a` sees `b` until the stop it returns is called */
  follow(w: JshCli.WorldState, a: string, b: string) {
    const s = stateOf(w);
    const key = `${a} ${b}`;
    const pair = (s.pairs[key] ??= { a, b, users: 0, sees: true, lastSeen: { ...w.npc.get(b).point } });
    pair.users++;
    w.e.addKeyedTick(tickKey, tick);
    let stopped = false;
    return () => {
      if (stopped === true) return;
      stopped = true;
      if (--pair.users > 0) return;
      if (s.pairs[key] === pair) delete s.pairs[key];
      if (Object.keys(s.pairs).length === 0) w.e.keyedTick.delete(tickKey);
    };
  },
  /** Whether `a` saw `b` when last asked, and where `b` was when last seen. Seen until first asked */
  of(w: JshCli.WorldState, a: string, b: string): null | Pick<Pair, "sees" | "lastSeen"> {
    return stateOf(w).pairs[`${a} ${b}`] ?? null;
  },
};

/** Game seconds between asks: as often as `sense` looks */
export const sightConfig = { secs: 0.25 } as const;

/** After each npc tick, whilst unpaused: one batch at a time, every `sightConfig.secs` */
function tick(w: JshCli.WorldState) {
  if (w.client === true) return;
  const s = stateOf(w);
  const now = w.gameTime.now();
  if (s.asking === true || now < s.due) return;
  const present: Pair[] = [];
  for (const pair of Object.values(s.pairs)) {
    if (w.n[pair.a] !== undefined && w.n[pair.b] !== undefined) present.push(pair);
    else pair.sees = false; // gone
  }
  if (present.length === 0) return;
  s.due = now + sightConfig.secs;
  s.asking = true;
  /** Where each was as asked, as the worker sees them */
  const asked = present.map(({ b }) => ({ ...w.n[b].point }));
  spotQueryDetached(
    w,
    present.map(({ a, b }) => ({ q: "sees", a, b })),
  )
    .then((answers) =>
      present.forEach((pair, i) => {
        const x = answers[i];
        pair.sees = x != null && "crouchHides" in x && x.sees;
        if (pair.sees === true) pair.lastSeen = asked[i];
      }),
    )
    .catch(() => {}) // e.g. a respawned worker: asked again next time
    .finally(() => void (s.asking = false));
}

function stateOf(w: JshCli.WorldState) {
  let s = states.get(w);
  if (s === undefined) states.set(w, (s = { pairs: {}, asking: false, due: 0 }));
  return s;
}

type Pair = { a: string; b: string; users: number; sees: boolean; lastSeen: Geom.VectJson };

type SightState = {
  /** By `${a} ${b}` */
  pairs: Record<string, Pair>;
  /** A batch is out */
  asking: boolean;
  /** Game time the next batch is due */
  due: number;
};

/** By World: on `globalThis`, so an HMR of this module keeps who follows whom */
const states = ((globalThis as { __jshInSight?: WeakMap<JshCli.WorldState, SightState> }).__jshInSight ??=
  new WeakMap());

const tickKey = "in-sight";
