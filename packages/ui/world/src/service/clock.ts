import { time } from "three/tsl";
import { Timer } from "three-stdlib";

/** Game time, scaled by `scale` (`0` to `2`). Only the World's tick advances it, so a pause holds it */
export class GameTime {
  scale: number;
  /** Game seconds per tick whilst deterministic (`docs/lockstep.md`), else `null` */
  step: null | number = null;
  private readonly timer = new Timer();
  private readonly onScale: (scale: number) => void;
  private elapsed = 0;
  private last = 0;
  /** Game seconds not yet stepped, whilst `step` */
  private owed = 0;
  /** Requests game time waits on, whilst `step` */
  private holds = 0;
  /** The seeded generator's state, whilst `step` */
  private seed = 1;
  /** Whilst `step`: requests held for, frames held by them, their real milliseconds, and the longest stall */
  stalls = { requests: 0, frames: 0, ms: 0, most: 0 };
  /** When the stall under way began, in real milliseconds */
  private stallFrom: null | number = null;

  constructor(scale: number, onScale: (scale: number) => void) {
    this.scale = scale;
    this.onScale = onScale;
    this.timer.setTimescale(scale);
  }

  /** Seconds of game time in the last tick */
  delta() {
    return this.last;
  }

  /** Whether this frame runs no tick: whilst `step`, none was due, or a request is held for */
  held() {
    return this.step !== null && this.last === 0;
  }

  /**
   * Whilst `step`, no time passes until `request` settles, so its answer comes at once in game time.
   * Returns `request`
   */
  hold<T>(request: Promise<T>) {
    if (this.step === null) return request;
    this.holds++;
    this.stalls.requests++;
    const release = () => this.holds--;
    request.then(release, release);
    return request;
  }

  /** Seconds of game time so far */
  now() {
    return this.elapsed;
  }

  /** Counts stalls afresh, e.g. as a run starts */
  resetStalls() {
    this.stalls = { requests: 0, frames: 0, ms: 0, most: 0 };
  }

  /** `Math.random()`, but seeded whilst `step` (mulberry32), so a run draws the same numbers each time */
  random() {
    if (this.step === null) return Math.random();
    let t = (this.seed = (this.seed + 0x6d2b79f5) | 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** The next tick counts from now, e.g. on resume. No step is owed, so moves asked whilst paused set off before the next */
  reset() {
    this.owed = 0;
    this.timer.reset();
  }

  setScale(scale: number) {
    this.scale = Math.min(2, Math.max(0, scale));
    this.timer.setTimescale(this.scale);
    this.onScale(this.scale);
  }

  /** Starts `random`'s sequence afresh, e.g. as a run starts */
  setSeed(seed: number) {
    this.seed = seed;
  }

  /**
   * Ticks in fixed steps of `step` game seconds, else `null` for real time.
   * Game time is snapped to a multiple of it, so a power of two keeps every sum exact
   */
  setStep(step: null | number) {
    [this.step, this.owed] = [step, 0];
    if (step !== null) this.elapsed = Math.ceil(this.elapsed / step) * step;
  }

  /**
   * Advances by the real time since the last tick, scaled.
   * Whilst `step`, by one step at most, so a slow frame slows the game rather than changing it.
   * Not at all whilst a request is held for
   */
  update() {
    this.timer.update();
    const delta = this.timer.getDelta();
    if (this.step === null) {
      this.last = delta;
    } else if (this.holds > 0) {
      this.last = 0;
      this.owed = Math.min(this.owed + delta, 2 * this.step); // caught up on after, so short stalls slow nothing
      this.stalls.frames++;
      this.stallFrom ??= performance.now();
    } else {
      this.owed = Math.min(this.owed + delta, 2 * this.step);
      this.last = this.owed >= this.step ? this.step : 0;
      this.owed -= this.last;
    }
    this.elapsed += this.last;
    if (this.holds === 0 && this.stallFrom !== null) {
      const ms = performance.now() - this.stallFrom;
      [this.stalls.ms, this.stalls.most, this.stallFrom] = [this.stalls.ms + ms, Math.max(this.stalls.most, ms), null];
    }
  }
}

/** Real time, never scaled: the camera, UI marks */
export const realTime = {
  /** Seconds since page load */
  now: () => performance.now() / 1000,
  /** TSL's own clock */
  node: time,
};

export type RealTime = typeof realTime;
