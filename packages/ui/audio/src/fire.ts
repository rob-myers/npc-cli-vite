import { filter, gain, osc } from "./nodes";
import { throughVisor } from "./pain";
import { about, between, ease, loopNoise, mix, type Sample, through, voiceOf } from "./scp";
import type { HeldVoice, HoldParams } from "./sfx";
import { crackle, envelope, layer, sweep } from "./synth";

/**
 * Someone burning, `level` how high the fire has climbed: a low roaring rumble, a flutter, crackling and popping.
 * Louder and denser as it climbs
 */
export function fireVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams): HeldVoice {
  const v = voiceOf(ctx, dest);
  /** One noise for its every layer: each takes its own band, so none hears the sharing */
  const noise = v.start(loopNoise(ctx));
  const rumbleBand = filter(ctx, "lowpass", fire.rumbleHz[0], 0.7);
  const rumble = gain(ctx, 0);
  noise.connect(rumbleBand).connect(rumble).connect(v.out);
  const roarBand = filter(ctx, "bandpass", fire.roarHz[0], 0.8);
  const roar = gain(ctx, 0);
  noise.connect(roarBand).connect(roar).connect(v.out);
  // the flutter: a quick wobble on the roar, and a slow waver on the rumble
  const flutter = v.start(osc(ctx, "sine", fire.flutterHz[0]));
  const flutterDepth = gain(ctx, 0);
  flutter.connect(flutterDepth).connect(roar.gain);
  const waverDepth = gain(ctx, 0);
  v.start(osc(ctx, "sine", fire.waverHz))
    .connect(waverDepth)
    .connect(rumble.gain);
  // two loops of one crackling, apart and at their own rates, the second filling in as it climbs
  const crackles = gain(ctx, 0);
  crackles.connect(filter(ctx, "highpass", 150)).connect(v.out);
  const dense = gain(ctx, 0);
  const loops = [crackleLoop(ctx), crackleLoop(ctx)].map((loop) => v.start(loop));
  loops[0].connect(crackles);
  loops[1].connect(dense).connect(crackles);
  let burning = params.level;
  v.recur(
    () => about(mix(fire.popSecs, burning)),
    () => pop(ctx, v.out, ctx.currentTime),
  );
  return {
    set({ level, pan, gain: heard }, at) {
      burning = level;
      ease(rumbleBand.frequency, between(fire.rumbleHz, level), at, 0.3);
      ease(rumble.gain, mix(fire.rumble, level), at, 0.3);
      ease(waverDepth.gain, fire.waver * mix(fire.rumble, level), at, 0.3);
      ease(roarBand.frequency, between(fire.roarHz, level), at, 0.3);
      ease(roar.gain, mix(fire.roar, level), at, 0.3);
      ease(flutter.frequency, between(fire.flutterHz, level), at, 0.3);
      ease(flutterDepth.gain, fire.flutter * mix(fire.roar, level), at, 0.3);
      ease(crackles.gain, mix(fire.crackle, level), at, 0.3);
      ease(dense.gain, level * level, at, 0.3);
      loops.forEach((loop, i) => ease(loop.playbackRate, between(fire.rate, level) * (1 + 0.13 * i), at, 0.3));
      v.place(pan, heard * fire.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-457 seizing someone, `level` how far through `scp_457_grab`:
 * a hiss rising as it reaches, a whoomph as the flame catches, then a roaring flare settling
 */
export function igniteVoice(ctx: AudioContext, dest: AudioNode): HeldVoice {
  const v = voiceOf(ctx, dest);
  /** One noise for its every layer: each takes its own band, so none hears the sharing */
  const noise = v.start(loopNoise(ctx));
  const hissBand = filter(ctx, "bandpass", ignite.hissHz[0], 1.2);
  const hiss = gain(ctx, 0);
  noise.connect(hissBand).connect(hiss).connect(v.out);
  const roarBand = filter(ctx, "lowpass", ignite.roarHz[0], 0.8);
  const roar = gain(ctx, 0);
  noise.connect(roarBand).connect(roar).connect(v.out);
  const flutter = v.start(osc(ctx, "sine", ignite.flutterHz));
  const flutterDepth = gain(ctx, 0);
  flutter.connect(flutterDepth).connect(roar.gain);
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * ignite.clipSecs;
      const reach = through(t, [0, ignite.seizeSecs]);
      const caught = t >= ignite.seizeSecs;
      /** The flare: `1` as it catches, settling */
      const flare = caught ? Math.exp(-(t - ignite.seizeSecs) / ignite.settleSecs) : 0;
      const roaring = caught ? mix([ignite.settle, 1], flare) : 0;
      ease(hissBand.frequency, between(ignite.hissHz, reach), at);
      ease(hiss.gain, ignite.hiss * (caught ? 0.3 : reach), at, caught ? 0.15 : 0.08);
      ease(roarBand.frequency, between(ignite.roarHz, flare), at, 0.1);
      ease(roar.gain, roaring, at, caught ? 0.03 : 0.08);
      ease(flutterDepth.gain, ignite.flutter * roaring, at);
      if (caught)
        v.once("catch", () => {
          whoomph(ctx, v.out, at);
          v.recur(
            () => about(ignite.crackleSecs),
            () => crackle(ctx, ctx.currentTime, 0.15, v.out, 4, 0.8),
          );
        });
      v.place(pan, heard * ignite.level, at);
    },
    stop: v.stop,
  };
}

/**
 * Someone on fire: human screams of pain again and again, each followed by a gasp.
 * `pick` `1` is a woman's voice, else a man's. `kind` as `painVoice`'s, e.g. muffled in a helmet
 */
export function burnScreamVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  const female = params.pick === 1;
  const [screams, gasps] = female ? (["screamF", "gaspF"] as const) : (["screamM", "gaspM"] as const);
  const out = throughVisor(ctx, v.out, params.kind);
  for (const bank of [screams, gasps]) sample(bank); // fetched before the first
  let wait = 0;
  /** Screams, then gasps, returning the seconds until the next: soon whilst the screams load */
  const scream = () => {
    const buffer = sample(screams);
    if (buffer === null) return 0.1;
    const at = ctx.currentTime;
    const rate = between(burnScream.rate, Math.random());
    layer(ctx, buffer, at, out, burnScream.scream, rate);
    const secs = buffer.duration / rate;
    const gasp = sample(gasps);
    layer(ctx, gasp, at + secs, out, burnScream.gasp, 0.95 + Math.random() * 0.1);
    return secs + (gasp?.duration ?? 0) + about(burnScream.pauseSecs);
  };
  v.recur(
    () => wait,
    () => (wait = scream()),
  );
  return {
    set({ pan, gain: heard }, at) {
      v.place(pan, heard * burnScream.level, at);
    },
    stop: v.stop,
  };
}

/** A loud pop, as resin bursting: a snap, and a short low knock */
function pop(ctx: AudioContext, out: AudioNode, at: number) {
  crackle(ctx, at, 0.01, out, 2, 1.5);
  const hz = 140 + Math.random() * 160;
  const knock = osc(ctx, "sine", hz * 2);
  sweep(knock.frequency, hz * 2, hz, at, 0.04);
  knock.connect(envelope(ctx, at, 0.001, 0.06, 0.6)).connect(out);
  knock.start(at);
  knock.stop(at + 0.1);
}

/** Flame catching: a deep thump, and a rush of air opening and dying away */
function whoomph(ctx: AudioContext, out: AudioNode, at: number) {
  const body = osc(ctx, "sine", 80);
  sweep(body.frequency, 80, 32, at, 0.45);
  body.connect(envelope(ctx, at, 0.03, 0.55, 1.6)).connect(out);
  body.start(at);
  body.stop(at + 0.7);
  const rush = loopNoise(ctx);
  const band = filter(ctx, "lowpass", 250, 1.5);
  band.frequency.setValueAtTime(250, at);
  band.frequency.exponentialRampToValueAtTime(3200, at + 0.08);
  band.frequency.exponentialRampToValueAtTime(500, at + 0.7);
  rush
    .connect(band)
    .connect(envelope(ctx, at, 0.04, 0.7, 1.4))
    .connect(out);
  rush.start(at, Math.random());
  rush.stop(at + 0.85);
}

/** The crackling, looped */
function crackleLoop(ctx: AudioContext) {
  const source = ctx.createBufferSource();
  source.buffer = cracklesOf(ctx);
  source.loop = true;
  return source;
}

/** Seconds of crackling, made once per context: sharp clicks, some in runs, and pops with a little body */
function cracklesOf(ctx: BaseAudioContext) {
  let buffer = crackleBuffers.get(ctx);
  if (buffer !== undefined) return buffer;
  const { sampleRate } = ctx;
  const length = Math.floor(fire.crackleSecs * sampleRate);
  buffer = ctx.createBuffer(1, length, sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < fire.crackleSecs * fire.cracklesPerSec; i++) {
    const run = Math.random() < 0.25 ? 2 + Math.floor(Math.random() * 4) : 1;
    let at = Math.floor(Math.random() * (length - sampleRate * 0.1));
    for (let r = 0; r < run; r++, at += Math.floor(sampleRate * (0.003 + Math.random() * 0.012))) {
      const level = 0.2 + 0.8 * Math.random() ** 2;
      const len = 8 + Math.floor(Math.random() * 40);
      for (let k = 0; k < len; k++) data[at + k] += level * (Math.random() * 2 - 1) * (1 - k / len);
    }
  }
  const popLen = Math.floor(sampleRate * 0.02);
  for (let i = 0; i < fire.crackleSecs * fire.popsPerSec; i++) {
    const at = Math.floor(Math.random() * (length - popLen));
    const hz = 180 + Math.random() * 500;
    const level = 0.4 + 0.6 * Math.random();
    for (let k = 0; k < popLen; k++) {
      const snap = k < 20 ? Math.random() * 2 - 1 : 0;
      data[at + k] += level * Math.exp((-5 * k) / popLen) * (Math.sin((2 * Math.PI * hz * k) / sampleRate) + snap);
    }
  }
  crackleBuffers.set(ctx, buffer);
  return buffer;
}
const crackleBuffers = new WeakMap<BaseAudioContext, AudioBuffer>();

/**
 * A fire's rumble and roar: bands and levels, and the flutter's rate, each barely alight then ablaze.
 * Its crackles' level and rate likewise, its loop's seconds, clicks and pops a second, and seconds between loud pops
 */
const fire = {
  rumbleHz: [110, 220],
  rumble: [0.3, 1.1],
  roarHz: [350, 700],
  roar: [0.1, 0.6],
  flutterHz: [6, 12],
  flutter: 0.5,
  waverHz: 0.7,
  waver: 0.25,
  crackle: [0.35, 1],
  rate: [0.7, 1.4],
  crackleSecs: 3,
  cracklesPerSec: 30,
  popsPerSec: 3,
  popSecs: [2.5, 0.6],
  level: 0.5,
} as const;
/**
 * `scp_457_grab`'s seconds: its hands seizing them, and its flare settling.
 * Its hiss's band and level, its roar's band settled then flaring, and its settled level
 */
const ignite = {
  clipSecs: 1.4,
  seizeSecs: 0.35,
  settleSecs: 0.35,
  hissHz: [900, 5000],
  hiss: 0.8,
  roarHz: [400, 2600],
  settle: 0.35,
  flutterHz: 9,
  flutter: 0.3,
  crackleSecs: 0.12,
  level: 0.7,
} as const;
/** A burning scream's level and rate, near its own pitch, its gasp's level, and seconds between */
const burnScream = {
  scream: 1,
  rate: [0.94, 1.06],
  gasp: 0.8,
  pauseSecs: 0.4,
  level: 0.5,
} as const;
