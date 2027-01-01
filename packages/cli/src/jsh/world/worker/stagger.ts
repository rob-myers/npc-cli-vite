import { dist, lengthOf } from "../route";

/** `route`: where they stand, then their corners */
export type Walker = { route: Geom.VectJson[]; speed: number; radius: number };

/**
 * Seconds each waits before setting off, as few in all as it finds, so that no two touch.
 * All may be 0. `clashes` counts the pairs it could not part
 */
export function stagger(walkers: Walker[]): { waits: number[]; clashes: number } {
  const tracks = walkers.map(trackOf);
  /** By pair `i < j`, then by lag from `-maxSteps`, whether they touch: found as the search asks */
  const known = walkers.map(() => walkers.map((): boolean[] => []));
  const touch = (i: number, j: number, lag: number) => {
    const near = walkers[i].radius + walkers[j].radius + bodyGap;
    return (known[i][j][lag + maxSteps] ??= touchesAt(tracks[i], tracks[j], near, lag * samplesPerStep));
  };

  let best = { cost: Infinity, steps: walkers.map(() => 0), clashes: 0 };
  let tries = maxTries;
  /** Gives walker `steps.length` each wait, cheapest first, dropping what cannot beat the best */
  const search = (steps: number[], cost: number, clashes: number) => {
    const j = steps.length;
    if (j === walkers.length) {
      if (cost < best.cost) best = { cost, steps: [...steps], clashes };
      return;
    }
    const choices = Array.from({ length: maxSteps + 1 }, (_, step) => {
      const hits = steps.filter((other, i) => touch(i, j, step - other)).length;
      return { step, hits, cost: cost + step + hits * clashCost };
    }).sort((a, b) => a.cost - b.cost);
    for (const choice of choices) {
      if (choice.cost >= best.cost || (tries-- <= 0 && best.cost < Infinity)) return;
      search([...steps, choice.step], choice.cost, clashes + choice.hits);
    }
  };
  search([], 0, 0);
  return { waits: best.steps.map((step) => step * stepSecs), clashes: best.clashes };
}

/** Where they are each `sampleSecs` from setting off, the last where they stop */
function trackOf({ route, speed }: Walker) {
  const track = [route[0]];
  const step = speed * sampleSecs;
  /** Metres into the leg of the next sample */
  let into = step;
  for (const [i, b] of route.slice(1).entries()) {
    const [a, d] = [route[i], dist(route[i], b)];
    for (; into < d; into += step) track.push({ x: a.x + ((b.x - a.x) * into) / d, y: a.y + ((b.y - a.y) * into) / d });
    into -= d;
  }
  if (lengthOf(route) > 0) track.push(route[route.length - 1]);
  return track;
}

/** Whether two come within `near`, `b` setting off `lag` samples after `a`. Each stands at its start before, and at its end after */
function touchesAt(a: Geom.VectJson[], b: Geom.VectJson[], near: number, lag: number) {
  const at = (track: Geom.VectJson[], i: number) => track[Math.min(Math.max(i, 0), track.length - 1)];
  // some start or end nearer than that, which no wait mends
  const least = Math.min(near, 0.95 * dist(a[0], b[0]), 0.95 * dist(at(a, Infinity), at(b, Infinity)));
  const end = Math.max(a.length, b.length + lag);
  for (let t = Math.min(0, lag); t < end; t++) if (dist(at(a, t), at(b, t - lag)) < least) return true;
  return false;
}

/** Seconds between the waits tried */
const stepSecs = 0.25;
/** The longest wait, in steps */
const maxSteps = 24;
const samplesPerStep = 2;
const sampleSecs = stepSecs / samplesPerStep;
/** Metres between two crowd radii in passing, at least */
const bodyGap = 0.1;
/** In steps: more than any waits, so parting a pair always wins */
const clashCost = 10_000;
/** Most choices tried, as rays wait on the same worker */
const maxTries = 1000;
