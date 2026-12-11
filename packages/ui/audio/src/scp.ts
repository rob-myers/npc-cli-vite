import { filter, gain, getPinkNoise, osc, panner } from "./nodes";
import type { HeldVoice, HoldParams } from "./sfx";
import { envelope, sfxLevel, sweep } from "./synth";

/**
 * scp-017 near: a slow beating drone, dark breathing noise and faint flickering whispers.
 * A slow wind blows about it, quickening and rising as it moves (`level`)
 */
export function shadowVoice(ctx: AudioContext, dest: AudioNode): HeldVoice {
  const v = voiceOf(ctx, dest);
  /** One noise for its every layer: each takes its own band, so none hears the sharing */
  const noise = v.start(loopNoise(ctx));
  const drone = gain(ctx, 0.5);
  for (const hz of shadow.droneHz) v.start(osc(ctx, "sine", hz)).connect(drone);
  drone.connect(v.out);
  const band = filter(ctx, "lowpass", shadow.breathHz[0], 0.9);
  const breath = gain(ctx, 0.3);
  v.start(osc(ctx, "sine", shadow.breathRate))
    .connect(gain(ctx, 0.2))
    .connect(breath.gain);
  noise.connect(band).connect(breath).connect(v.out);
  const whisperBand = filter(ctx, "bandpass", 2600, 4);
  const whisper = gain(ctx, 0);
  for (const hz of shadow.flickerHz)
    v.start(osc(ctx, "sine", hz))
      .connect(gain(ctx, 0.03))
      .connect(whisper.gain);
  noise.connect(whisperBand).connect(whisper).connect(v.out);
  // the wind: resonant bands wandering in pitch, each at its own slow rate, swelling in gusts
  const wind = gain(ctx, 0);
  const gust = gain(ctx, 1);
  const gusting = v.start(osc(ctx, "sine", shadow.gustHz[0]));
  gusting.connect(gain(ctx, 0.35)).connect(gust.gain);
  /** Each band's wandering, quickening as it moves */
  const wanders = shadow.wind.map(({ hz, q, wander, rate, share }) => {
    const windBand = filter(ctx, "bandpass", hz, q);
    const wandering = v.start(osc(ctx, "sine", rate[0]));
    wandering.connect(gain(ctx, hz * wander)).connect(windBand.frequency);
    noise.connect(windBand).connect(gain(ctx, share)).connect(gust);
    return { wandering, rate };
  });
  gust.connect(wind).connect(v.out);
  return {
    set({ level, pan, gain: heard }, at) {
      ease(band.frequency, between(shadow.breathHz, level), at);
      ease(wind.gain, mix(shadow.windLevel, level), at, 0.25);
      ease(gusting.frequency, between(shadow.gustHz, level), at, 0.5);
      for (const { wandering, rate } of wanders) ease(wandering.frequency, between(rate, level), at, 0.5);
      ease(breath.gain, 0.3 + 0.4 * level, at);
      ease(whisper.gain, 0.04 + 0.08 * level, at);
      ease(drone.gain, 0.5 + 0.3 * level, at);
      v.place(pan, heard * shadow.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-035's host near: drips, quicker as they move (`level`)
 */
export function decayVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams): HeldVoice {
  const v = voiceOf(ctx, dest);
  let moving = params.level;
  // each drip after a random wait for the rate they drip at, so the timer wakes once a drip
  v.recur(
    () => about(1 / mix(decay.dripsPerSec, moving)),
    () => drip(ctx, v.out, ctx.currentTime),
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * decay.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-017 engulfing someone, `level` how far through `attack_engulf`: a rush building as it leaps,
 * a swallow as it lands, their struggle muffled, then a low closing as it shrinks back
 */
export function engulfVoice(ctx: AudioContext, dest: AudioNode): HeldVoice {
  const v = voiceOf(ctx, dest);
  /** One noise for its every layer: each takes its own band, so none hears the sharing */
  const noise = v.start(loopNoise(ctx));
  const rushBand = filter(ctx, "lowpass", 200, 1.2);
  const rush = gain(ctx, 0);
  noise.connect(rushBand).connect(rush).connect(v.out);
  const sub = gain(ctx, 0);
  v.start(osc(ctx, "sine", 42))
    .connect(sub)
    .connect(v.out);
  const struggle = gain(ctx, 0);
  for (const hz of engulf.struggleHz)
    v.start(osc(ctx, "sine", hz))
      .connect(gain(ctx, 0.25))
      .connect(struggle.gain);
  noise
    .connect(filter(ctx, "lowpass", 240, 1))
    .connect(struggle)
    .connect(v.out);
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * engulf.clipSecs;
      const leap = through(t, engulf.leapSecs);
      const landed = leap >= 1;
      ease(rushBand.frequency, 200 + 2800 * leap, at);
      ease(rush.gain, landed ? 0 : 0.2 + 0.8 * leap, at, landed ? 0.05 : 0.08);
      ease(sub.gain, landed ? 0 : 0.6 * leap, at);
      // still struggling until it darkens solid
      ease(struggle.gain, landed ? 0.5 * (1 - through(t, engulf.solidSecs)) : 0, at);
      if (landed) v.once("swallow", () => swallow(ctx, v.out, at));
      if (t >= engulf.shrinkSecs[0]) v.once("close", () => close(ctx, v.out, at));
      v.place(pan, heard * engulf.level, at);
    },
    stop: v.stop,
  };
}

/** A held voice's frame: its level and pan, the sources it starts, a timer it runs, its moments, and stopping them all */
function voiceOf(ctx: AudioContext, dest: AudioNode) {
  const out = gain(ctx, 0);
  const pan = panner(ctx, 0);
  out.connect(pan).connect(dest);
  const sources: AudioScheduledSourceNode[] = [];
  let timer = 0;
  const done = new Set<string>();
  return {
    out,
    /** Runs `run` the first time `key` is asked for, e.g. a swallow as it lands */
    once(key: string, run: () => void) {
      if (!done.has(key)) done.add(key), run();
    },
    start<T extends AudioScheduledSourceNode>(source: T) {
      sources.push(source);
      // each noise from its own place in the buffer, so no two layers alike
      if (source instanceof AudioBufferSourceNode) source.start(ctx.currentTime, Math.random());
      else source.start(ctx.currentTime);
      return source;
    },
    /** Runs `run` again and again, each after `secs()` seconds, until stopped */
    recur(secs: () => number, run: () => void) {
      const next = () => (timer = window.setTimeout(() => (run(), next()), secs() * 1000));
      next();
    },
    place(at: number, level: number, when: number) {
      ease(pan.pan, Math.max(-1, Math.min(1, at)), when);
      ease(out.gain, level * sfxLevel, when);
    },
    stop(at: number) {
      window.clearTimeout(timer);
      out.gain.cancelScheduledValues(at);
      out.gain.setTargetAtTime(0, at, 0.08);
      for (const source of sources) source.stop(at + 0.5);
      window.setTimeout(() => out.disconnect(), (at - ctx.currentTime + 0.6) * 1000);
    },
  };
}

/** Pink noise, looped */
function loopNoise(ctx: AudioContext) {
  const source = ctx.createBufferSource();
  source.buffer = getPinkNoise(ctx);
  source.loop = true;
  return source;
}

/** A drop of water: a sine flicking up in pitch, gone in a moment */
function drip(ctx: AudioContext, out: AudioNode, at: number) {
  const hz = 650 + Math.random() * 600;
  const tone = osc(ctx, "sine", hz);
  sweep(tone.frequency, hz, hz * 2.4, at, 0.035);
  tone.connect(envelope(ctx, at, 0.002, 0.07, 0.35 + Math.random() * 0.3)).connect(out);
  tone.start(at);
  tone.stop(at + 0.12);
}

/** Landing as them: a deep thump, and noise closing over it */
function swallow(ctx: AudioContext, out: AudioNode, at: number) {
  const thump = osc(ctx, "sine", 95);
  sweep(thump.frequency, 95, 32, at, 0.3);
  thump.connect(envelope(ctx, at, 0.005, 0.45, 1)).connect(out);
  thump.start(at);
  thump.stop(at + 0.6);
  closingNoise(ctx, out, at, 1400, 120, 0.4, 0.9);
}

/** Shrinking back: a long low closing, as a breath drawn in */
function close(ctx: AudioContext, out: AudioNode, at: number) {
  closingNoise(ctx, out, at, 900, 90, 0.6, 0.5);
  const drop = osc(ctx, "sine", 70);
  sweep(drop.frequency, 70, 28, at, 0.6);
  drop.connect(envelope(ctx, at, 0.15, 0.5, 0.5)).connect(out);
  drop.start(at);
  drop.stop(at + 0.8);
}

/** Noise through a lowpass sweeping down from `from` to `to` Hz over `secs` */
function closingNoise(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  from: number,
  to: number,
  secs: number,
  level: number,
) {
  const source = loopNoise(ctx);
  const band = filter(ctx, "lowpass", from, 2);
  sweep(band.frequency, from, to, at, secs);
  source
    .connect(band)
    .connect(envelope(ctx, at, 0.01, secs, level))
    .connect(out);
  source.start(at, Math.random());
  source.stop(at + secs + 0.1);
}

const ease = (param: AudioParam, value: number, at: number, secs = 0.08) => param.setTargetAtTime(value, at, secs);
/** From `low` to `high` by `level`, evenly in pitch */
const between = ([low, high]: readonly [number, number], level: number) => low * (high / low) ** level;
/** A random wait averaging `secs`, as between drops of rain, so a timer wakes only when something sounds */
const about = (secs: number) => -Math.log(1 - Math.random()) * secs;
/** From `a` to `b` by `level` */
const mix = ([a, b]: readonly [number, number], level: number) => a + (b - a) * level;
/** How far `t` is through `[from, to]`, `0` to `1` */
const through = (t: number, [from, to]: readonly [number, number]) =>
  Math.min(1, Math.max(0, (t - from) / (to - from)));

/**
 * scp-017's: its drone's two tones, its breath's band still and moving, how often it breathes and its whispers flicker.
 * Its wind's bands: centre, resonance, how far its pitch wanders and how quickly, still then moving, and its share.
 * Its gusts a second and its level, each still then moving: it blows still too, slowly
 */
const shadow = {
  droneHz: [37, 39.5],
  breathHz: [260, 600],
  breathRate: 0.06,
  flickerHz: [1.1, 1.9],
  wind: [
    { hz: 450, q: 5, wander: 0.35, rate: [0.04, 0.13], share: 1 },
    { hz: 1100, q: 8, wander: 0.25, rate: [0.09, 0.29], share: 0.45 },
  ],
  gustHz: [0.05, 0.21],
  windLevel: [0.6, 1.6],
  level: 0.2,
} as const;
/** scp-035's host's drips a second, still then moving */
const decay = { dripsPerSec: [0.4, 2], level: 0.18 } as const;
/** `attack_engulf`'s seconds, as `engulfConfig` has them: audio never imports the World */
const engulf = {
  clipSecs: 3.7,
  leapSecs: [0.25, 0.75],
  solidSecs: [1.9, 2.5],
  shrinkSecs: [2.75, 3.3],
  struggleHz: [2.1, 3.7],
  level: 0.3,
} as const;
