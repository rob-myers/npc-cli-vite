import { filter, gain, getPinkNoise, osc, panner } from "./nodes";
import type { SampleBank } from "./samples";
import type { HeldVoice, HoldParams, SfxBuilder } from "./sfx";
import { envelope, layer, noise, sfxLevel, sweep } from "./synth";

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

/** scp-049 near: murmuring as it studies, a recorded "hmm" or "ahh", and walking, its coat creaking (`level` its speed) */
export function doctorVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  sample("ponder"); // fetched as it is first heard
  let moving = params.level;
  v.recur(
    () => about(mix(doctor.waitSecs, moving)),
    () => {
      const at = ctx.currentTime;
      if (Math.random() < moving * doctor.creaks) {
        const count = 1 + Math.floor(Math.random() * doctor.burst);
        for (let i = 0, t = at; i < count; i++, t += 0.15 + Math.random() * 0.6) creak(ctx, v.out, t);
      } else {
        layer(ctx, sample("ponder"), at, v.out, doctor.ponder, between(doctor.rate, Math.random()));
      }
    },
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * doctor.level, at);
    },
    stop: v.stop,
  };
}

/**
 * A 049-2 near, `pick` 0 for 2a and 1 for 2b: guttural groans at odd times, more often moving (`level`).
 * 2a's are higher, with a twitchy rattle. 2b's are lower
 */
export function ghoulVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  const kind = ghoulOf(params.pick);
  for (const bank of ["scream", "tear"] as const) sample(bank); // fetched before it claws
  let moving = params.level;
  v.recur(
    () => about(mix(ghoul.groanSecs, moving)),
    () => {
      const at = ctx.currentTime;
      groan(ctx, v.out, at, kind.hz * (0.9 + Math.random() * 0.2));
      if (Math.random() < kind.rattle) rattle(ctx, v.out, at + 0.4 + Math.random() * 1.2);
    },
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * ghoul.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-610 near: ragged breathing without pause, a man's breath slowed, through a gritty drive.
 * Quicker as it moves (`level`). `pick` 1 is one wearing its clips, quieter
 */
export function fleshVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  sample("breathM"); // fetched before its first breath
  const grit = ctx.createWaveShaper();
  grit.curve = softClip(flesh.drive);
  grit.oversample = "2x";
  // squeezed, so a loud breath never stands out
  const even = ctx.createDynamicsCompressor();
  even.threshold.value = flesh.squeeze.threshold;
  even.ratio.value = flesh.squeeze.ratio;
  grit
    .connect(filter(ctx, "lowpass", flesh.muffleHz, 0.5))
    .connect(even)
    .connect(v.out);
  let moving = params.level;
  let wait = 0;
  const loud = flesh.level * (params.pick === 1 ? flesh.worn : 1);
  /** A breath at once, and the seconds till the next: as it ends, so they follow without pause */
  const breathe = () => {
    const buffer = sample("breathM");
    if (buffer === null) return 0.2;
    const at = ctx.currentTime;
    const rate = between(flesh.rate, Math.random()) * mix(flesh.quicken, moving);
    layer(ctx, buffer, at, grit, flesh.breath, rate);
    return (buffer.duration / rate) * flesh.overlap;
  };
  v.recur(
    () => wait,
    () => (wait = breathe()),
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * loud, at);
    },
    stop: v.stop,
  };
}

/** A soft clipping curve, `drive` how hard */
function softClip(drive: number) {
  const curve = new Float32Array(1024);
  for (let i = 0; i < curve.length; i++) curve[i] = Math.tanh((drive * (2 * i - curve.length)) / curve.length);
  return curve;
}

/**
 * A 049-2 clawing, `pick` as `ghoulVoice`'s, `level` how far through `attack_claw`:
 * a roar as it rears, a swipe, and its hands landing, the left a moment after the right
 */
export function clawVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  const kind = ghoulOf(params.pick);
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * claw.clipSecs;
      v.once("roar", () => roarOf(ctx, v.out, at, sample("scream"), kind.roarRate, kind.hz));
      if (t >= claw.swipeSecs) v.once("swipe", () => swipe(ctx, v.out, at));
      if (t >= claw.hitSecs)
        v.once(
          "hit",
          () => (rend(ctx, v.out, at, 1, sample("tear")), rend(ctx, v.out, at + claw.lagSecs, 0.6, sample("tear"))),
        );
      v.place(pan, heard * claw.level, at);
    },
    stop: v.stop,
  };
}

/** scp-096 near: sobbing now and then, more often moving (`level`). Muffled behind its hands, with a dark echo */
export function sobsVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  for (const bank of ["sob", "scream", "tear"] as const) sample(bank); // fetched before it rages
  const sob = filter(ctx, "lowpass", sobs.muffleHz, 0.7);
  sob.connect(gain(ctx, 1 - sobs.echo)).connect(v.out);
  const echo = ctx.createConvolver();
  echo.buffer = echoOf(ctx);
  sob.connect(echo).connect(gain(ctx, sobs.echo)).connect(v.out);
  let moving = params.level;
  /** Whether it has sobbed yet: the first comes soon after it is heard, as soon as the sobs load */
  let sobbed = false;
  v.recur(
    () => (sobbed ? about(mix(sobs.burstSecs, moving)) : between(sobs.firstSecs, Math.random())),
    () => {
      const buffer = sample("sob");
      if (buffer === null) return;
      layer(ctx, buffer, ctx.currentTime, sob, 1, between(sobs.rate, Math.random()));
      sobbed = true;
    },
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * sobs.level, at);
    },
    stop: v.stop,
  };
}

/** scp-096 raging: it screams as it starts, then again and again as it sprints (`level`) */
export function wailVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  let [moving, screamed, wait] = [params.level, false, 0];
  /** Screams if it may, then the seconds until it next tries: soon whilst the screams load */
  const scream = () => {
    const buffer = sample("scream");
    if (buffer === null) return 0.1;
    if (screamed && moving <= 0.5) return 0.3;
    const rate = 0.95 + Math.random() * 0.1;
    layer(ctx, buffer, ctx.currentTime, v.out, 1, rate);
    screamed = true;
    return buffer.duration / rate + about(0.6);
  };
  v.recur(
    () => wait,
    () => (wait = scream()),
  );
  return {
    set({ level, pan, gain: heard }, at) {
      moving = level;
      v.place(pan, heard * wail.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-096 mauling, `level` how far through `attack_maul`:
 * a roar as it seizes them, a flurry of blows, and a last heavy tear as it drags them down
 */
export function maulVoice(ctx: AudioContext, dest: AudioNode, _params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * maul.clipSecs;
      if (t >= maul.seizeSecs)
        v.once("seize", () => roarOf(ctx, v.out, at, sample("scream"), maul.roarRate, maul.roarHz));
      for (let i = 0; i < maul.blows; i++)
        if (t >= maul.flurrySecs + i * maul.blowSecs)
          v.once(`blow${i}`, () => rend(ctx, v.out, at, i % 2 ? 0.6 : 1, sample("tear")));
      if (t >= maul.dragSecs)
        v.once(
          "drag",
          () => (rend(ctx, v.out, at, 1.3, sample("tear")), closingNoise(ctx, v.out, at, 1800, 150, 0.6, 0.8)),
        );
      v.place(pan, heard * maul.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-106 slashing, `level` how far through `attack_slash`:
 * a slow heavy swipe, and its hand tearing as it lands
 */
export function slashVoice(ctx: AudioContext, dest: AudioNode, _params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * slash.clipSecs;
      if (t >= slash.swipeSecs) v.once("swipe", () => heavySwipe(ctx, v.out, at));
      if (t >= slash.hitSecs) v.once("hit", () => rend(ctx, v.out, at, 1.1, sample("tear")));
      v.place(pan, heard * slash.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-1000 pounding someone, `level` how far through `scp_1000_pound`:
 * a heavy body blow as each hand lands, the last into the floor the heaviest
 */
export function poundVoice(ctx: AudioContext, dest: AudioNode, _params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  sample("tear"); // fetched before its first blow
  return {
    set({ level, pan, gain: heard }, at) {
      const t = level * pound.clipSecs;
      pound.blows.forEach(({ secs, level: weight, floor }, i) => {
        if (t >= secs) v.once(`blow${i}`, () => blow(ctx, v.out, at, weight, floor, sample));
      });
      v.place(pan, heard * pound.level, at);
    },
    stop: v.stop,
  };
}

/**
 * scp-106 hauling someone by the wrists, `pick` `0` as it takes hold, else `1` as it drags them, `level` how far through its stride:
 * a grip, then a body scraping over the floor, tugged each stride
 */
export function haulVoice(ctx: AudioContext, dest: AudioNode): HeldVoice {
  const v = voiceOf(ctx, dest);
  /** The dragged body, heard only once hauling */
  const scrape = gain(ctx, 0);
  scrape.connect(v.out);
  let [dragging, last] = [false, 0];
  return {
    set({ level, pan, gain: heard, pick }, at) {
      if (pick !== 1) v.once("grip", () => grip(ctx, v.out, at));
      else {
        if (!dragging) {
          dragging = true;
          v.start(loopNoise(ctx))
            .connect(filter(ctx, "bandpass", haul.scrapeHz, 0.9))
            .connect(scrape);
        }
        if (level < last) tug(ctx, v.out, at); // its stride comes round
        ease(scrape.gain, haul.scrape * (0.7 + 0.3 * Math.sin(2 * Math.PI * level)), at);
      }
      last = level;
      v.place(pan, heard * haul.level, at);
    },
    stop: v.stop,
  };
}

/**
 * A portal, `level` how open: a swell as it opens, a faint low hum whilst open,
 * and as it shuts a rush drawn in, then a dull thud as it closes
 */
export function portalVoice(ctx: AudioContext, dest: AudioNode): HeldVoice {
  const v = voiceOf(ctx, dest);
  const hum = gain(ctx, 0);
  hum.connect(v.out);
  v.start(osc(ctx, "sine", portal.humHz)).connect(hum);
  v.start(loopNoise(ctx))
    .connect(filter(ctx, "lowpass", portal.murkHz, 0.8))
    .connect(hum);
  let last = 0;
  return {
    set({ level, pan, gain: heard }, at) {
      if (level > last && last < 0.05) v.once("open", () => closingNoise(ctx, v.out, at, 200, 1600, 0.6, 0.7));
      if (level < last) v.once("shut", () => (suck(ctx, v.out, at), thud(ctx, v.out, at + level * portal.closeSecs)));
      ease(hum.gain, level * portal.hum, at);
      last = level;
      v.place(pan, heard * portal.level, at);
    },
    stop: v.stop,
  };
}

/** One-shots of the SCPs, by key — see `sfxKeys` */
export const scpSfx: Record<"fallIn", SfxBuilder> = {
  /** Falling backwards into a portal's dark: a rush dropping away, and a distant thud */
  fallIn({ ctx, at }, out) {
    closingNoise(ctx, out, at, 2400, 160, 0.55, 0.8);
    thud(ctx, out, at + 0.45, 0.5);
  },
};

/** A held voice's frame: its level and pan, the sources it starts, a timer it runs, its moments, and stopping them all */
export function voiceOf(ctx: AudioContext, dest: AudioNode) {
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
export function loopNoise(ctx: AudioContext) {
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

/** Leather creaking: a few grains of noise through a sharp resonance, close together */
function creak(ctx: AudioContext, out: AudioNode, at: number) {
  grains(ctx, out, at, {
    count: 4 + Math.floor(Math.random() * 4),
    hz: 1400 + Math.random() * 900,
    q: 8,
    gap: 0.015,
    level: 5,
  });
}

/** A groan: a buzzy tone at `hz`, sagging, through two vowel bands */
function groan(ctx: AudioContext, out: AudioNode, at: number, hz: number) {
  const secs = 1.6 + Math.random() * 1.2;
  const throat = osc(ctx, "sawtooth", hz);
  sweep(throat.frequency, hz, hz * 0.7, at, secs);
  const shake = osc(ctx, "sine", 2 + Math.random() * 1.5);
  shake.connect(gain(ctx, hz * 0.03)).connect(throat.frequency);
  const voice = envelope(ctx, at, 0.5, secs, 0.5);
  for (const [band, q] of ghoul.vowel) throat.connect(filter(ctx, "bandpass", band, q)).connect(voice);
  voice.connect(out);
  for (const source of [throat, shake]) {
    source.start(at);
    source.stop(at + secs + 0.4);
  }
}

/** A roar as it rears: a growl from `hz` rising to a scream, strained to tearing, rasping */
function roar(ctx: AudioContext, out: AudioNode, at: number, hz: number) {
  const secs = 0.6;
  const strain = shaperOf(ctx, 5);
  const voice = envelope(ctx, at, 0.05, secs, 0.8);
  for (const [type, from] of [
    ["sawtooth", 1.6],
    ["square", 0.8],
  ] as const) {
    const throat = osc(ctx, type, hz * from);
    sweep(throat.frequency, hz * from, hz * from * 2, at, secs);
    throat.connect(strain);
    throat.start(at);
    throat.stop(at + secs + 0.3);
  }
  for (const [band, q] of ghoul.vowel) strain.connect(filter(ctx, "bandpass", band * 1.4, q)).connect(voice);
  voice.connect(out);
  closingNoise(ctx, out, at, 2400, 700, secs, 0.6);
}

/** A swipe through the air: noise rising in pitch, quickly */
function swipe(ctx: AudioContext, out: AudioNode, at: number) {
  const source = loopNoise(ctx);
  const band = filter(ctx, "bandpass", 500, 1.5);
  sweep(band.frequency, 500, 4000, at, 0.12);
  source
    .connect(band)
    .connect(envelope(ctx, at, 0.05, 0.1, 1.6))
    .connect(out);
  source.start(at, Math.random());
  source.stop(at + 0.35);
}

/** A slow heavy swipe: lower and longer than `swipe` */
function heavySwipe(ctx: AudioContext, out: AudioNode, at: number) {
  const source = loopNoise(ctx);
  const band = filter(ctx, "bandpass", 300, 1.2);
  sweep(band.frequency, 300, 1800, at, 0.3);
  source
    .connect(band)
    .connect(envelope(ctx, at, 0.08, 0.25, 1.8))
    .connect(out);
  source.start(at, Math.random());
  source.stop(at + 0.6);
}

/** Taking hold of wrists: a soft thump, and cloth gripped */
function grip(ctx: AudioContext, out: AudioNode, at: number) {
  const thump = osc(ctx, "sine", 120);
  sweep(thump.frequency, 120, 60, at, 0.12);
  thump.connect(envelope(ctx, at, 0.004, 0.15, 0.9)).connect(out);
  thump.start(at);
  thump.stop(at + 0.3);
  grains(ctx, out, at + 0.02, { count: 4, hz: 1600, q: 2, gap: 0.025, level: 1.2 });
}

/** A body tugged a stride on: a short scuff */
function tug(ctx: AudioContext, out: AudioNode, at: number) {
  closingNoise(ctx, out, at, 1200, 300, 0.18, 0.5);
}

/** Air drawn in: noise through a band rising fast */
function suck(ctx: AudioContext, out: AudioNode, at: number) {
  const source = loopNoise(ctx);
  const band = filter(ctx, "bandpass", 250, 1.5);
  sweep(band.frequency, 250, 2400, at, 0.35);
  source
    .connect(band)
    .connect(envelope(ctx, at, 0.25, 0.1, 1.2))
    .connect(out);
  source.start(at, Math.random());
  source.stop(at + 0.5);
}

/** A dull thud, as something heavy closing, by `level` */
function thud(ctx: AudioContext, out: AudioNode, at: number, level = 1) {
  const body = osc(ctx, "sine", 70);
  sweep(body.frequency, 70, 30, at, 0.25);
  body.connect(envelope(ctx, at, 0.004, 0.35, 1.4 * level)).connect(out);
  body.start(at);
  body.stop(at + 0.5);
}

/** A hand landing, by `level`: a heavy thud, flesh tearing, a crunch */
function rend(ctx: AudioContext, out: AudioNode, at: number, level: number, tear: null | AudioBuffer) {
  const body = osc(ctx, "sine", 110);
  sweep(body.frequency, 110, 40, at, 0.18);
  body.connect(envelope(ctx, at, 0.003, 0.25, 1.6 * level)).connect(out);
  body.start(at);
  body.stop(at + 0.4);
  if (tear !== null) return layer(ctx, tear, at, out, 0.9 * level, 0.9 + Math.random() * 0.2);
  closingNoise(ctx, out, at, 4000, 400, 0.22, 1.2 * level);
  grains(ctx, out, at + 0.01, { count: 5, hz: 900, q: 3, gap: 0.012, level: 2 * level });
}

/** A body blow by `level`: a deep thud, a fleshy smack and a little bone crunch. `floor` adds the deck under them */
function blow(ctx: AudioContext, out: AudioNode, at: number, level: number, floor: boolean, sample: Sample) {
  const body = osc(ctx, "sine", 85);
  sweep(body.frequency, 85, 30, at, 0.25);
  body.connect(envelope(ctx, at, 0.003, 0.4, 1.8 * level)).connect(out);
  body.start(at);
  body.stop(at + 0.5);
  noise(ctx, at, 0.08, out, 1.2 * level, "bandpass", 1100);
  layer(ctx, sample("thud"), at, out, 0.9 * level, 0.6 + Math.random() * 0.1);
  layer(ctx, sample("tear"), at, out, 0.5 * level, 0.7 + Math.random() * 0.1);
  grains(ctx, out, at + 0.015, {
    count: 3 + Math.floor(Math.random() * 3),
    hz: 2400,
    q: 4,
    gap: 0.008,
    level: 1.4 * level,
  });
  if (!floor) return;
  thud(ctx, out, at + 0.03, 1.3 * level);
  layer(ctx, sample("armour"), at + 0.03, out, 0.5 * level, 0.45);
}

/** A recorded scream at `rate`, as a roar, else a synthesised one from `hz` before the screams load */
function roarOf(ctx: AudioContext, out: AudioNode, at: number, scream: null | AudioBuffer, rate: number, hz: number) {
  if (scream === null) return roar(ctx, out, at, hz);
  layer(ctx, scream, at, out, 1, rate * (0.95 + Math.random() * 0.1));
}

/** A soft clip `drive` times over */
function shaperOf(ctx: AudioContext, drive: number) {
  const shaper = ctx.createWaveShaper();
  shaper.curve = Float32Array.from({ length: 256 }, (_, i) => Math.tanh(drive * (i / 127.5 - 1)));
  return shaper;
}

/** A twitch: a quick rattle in the throat */
function rattle(ctx: AudioContext, out: AudioNode, at: number) {
  grains(ctx, out, at, { count: 6, hz: 1400, q: 6, gap: 0.06, level: 0.6 });
}

/** `count` grains of one noise through a resonance at `hz`, each `gap` to twice it after the last */
function grains(
  ctx: AudioContext,
  out: AudioNode,
  at: number,
  { count, hz, q, gap, level }: { count: number; hz: number; q: number; gap: number; level: number },
) {
  const source = loopNoise(ctx);
  const env = gain(ctx, 0);
  source
    .connect(env)
    .connect(filter(ctx, "bandpass", hz, q))
    .connect(out);
  let t = at;
  for (let i = 0; i < count; i++, t += gap * (1 + Math.random())) {
    env.gain.setValueAtTime(0, t);
    env.gain.linearRampToValueAtTime(level, t + 0.002);
    env.gain.setTargetAtTime(0, t + 0.002, 0.006);
  }
  source.start(at, Math.random());
  source.stop(t + 0.05);
}

/** A dark room's echo, 1.8 s of decaying noise, darker as it dies, made once per context */
function echoOf(ctx: BaseAudioContext) {
  let echo = echoes.get(ctx);
  if (echo !== undefined) return echo;
  const secs = 1.8;
  echo = ctx.createBuffer(2, Math.floor(secs * ctx.sampleRate), ctx.sampleRate);
  for (let c = 0; c < 2; c++) {
    const data = echo.getChannelData(c);
    let last = 0;
    for (let i = 0; i < data.length; i++) {
      const u = i / data.length;
      last += (Math.random() * 2 - 1 - last) * (0.5 - 0.4 * u); // smoothed more as it dies, so darker
      data[i] = last * (1 - u) ** 3;
    }
  }
  echoes.set(ctx, echo);
  return echo;
}
const echoes = new WeakMap<BaseAudioContext, AudioBuffer>();

/** A sample of `bank`, loading it whole the first time, else `null` until it has */
export type Sample = (bank: SampleBank, pick?: number) => null | AudioBuffer;
export const ease = (param: AudioParam, value: number, at: number, secs = 0.08) =>
  param.setTargetAtTime(value, at, secs);
/** From `low` to `high` by `level`, evenly in pitch */
export const between = ([low, high]: readonly [number, number], level: number) => low * (high / low) ** level;
/** A random wait averaging `secs`, as between drops of rain, so a timer wakes only when something sounds */
export const about = (secs: number) => -Math.log(1 - Math.random()) * secs;
/** From `a` to `b` by `level` */
export const mix = ([a, b]: readonly [number, number], level: number) => a + (b - a) * level;
/** How far `t` is through `[from, to]`, `0` to `1` */
export const through = (t: number, [from, to]: readonly [number, number]) =>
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
/**
 * scp-049's: seconds between sounds still then moving, the share that creak at full speed, the most creaks in a burst,
 * and a recorded murmur's level and rate, slowed to sound older
 */
const doctor = { waitSecs: [5, 3], creaks: 0.6, burst: 3, ponder: 0.7, rate: [0.86, 0.94], level: 1 } as const;
/**
 * The 049-2s': each kind's groan in Hz, how often it rattles and its scream's rate as a roar.
 * Then seconds between groans still then moving, and the vowel's bands
 */
/**
 * scp-610's breathing: each breath's rate (so its pitch), quickened moving, its share played before the next,
 * its level (`worn` of it for one wearing its clips), the drive's grit, the muffle, and the squeeze (dB, ratio)
 */
const flesh = {
  rate: [0.72, 0.8],
  quicken: [1, 1.25],
  overlap: 0.95,
  breath: 1,
  drive: 1.6,
  muffleHz: 2600,
  squeeze: { threshold: -24, ratio: 4 },
  level: 0.35,
  worn: 0.4,
} as const;
const ghoul = {
  kinds: [
    { hz: 55, rattle: 0.5, roarRate: 0.8 },
    { hz: 40, rattle: 0, roarRate: 0.65 },
  ],
  groanSecs: [6, 3],
  vowel: [
    [260, 4],
    [600, 5],
  ],
  level: 0.4,
} as const;
/** A 049-2's kind by `pick`: 0 for 2a, 1 for 2b */
const ghoulOf = (pick?: number) => ghoul.kinds[pick === 1 ? 1 : 0];
/** `attack_claw`'s seconds: its swipe, its hands landing as `clawConfig.hitSecs` has it, and the left's lag */
const claw = { clipSecs: 1.4, swipeSecs: 0.38, hitSecs: 0.5, lagSecs: 0.12, level: 0.9 } as const;
/** scp-096's sobbing: seconds between, still then moving, before the first, its rate, the muffle's cutoff and the echo's share */
const sobs = {
  burstSecs: [3, 1.8],
  firstSecs: [0.3, 1],
  rate: [0.86, 0.92],
  muffleHz: 1100,
  echo: 0.4,
  level: 0.65,
} as const;
/** scp-096's screams whilst raging */
const wail = { level: 0.5 } as const;
/** `attack_maul`'s seconds, as `maulConfig` has its seize: its roar's rate (else pitch), and a blow every `blowSecs` from `flurrySecs` */
const maul = {
  clipSecs: 2.6,
  seizeSecs: 0.35,
  flurrySecs: 0.5,
  blowSecs: 0.175,
  blows: 9,
  dragSecs: 2.2,
  roarHz: 90,
  roarRate: 0.85,
  level: 0.8,
} as const;
/** `attack_engulf`'s seconds, as `engulfConfig` has them: audio never imports the World */
const engulf = {
  clipSecs: 3.7,
  leapSecs: [0.25, 0.75],
  solidSecs: [1.9, 2.5],
  shrinkSecs: [2.75, 3.3],
  struggleHz: [2.1, 3.7],
  level: 0.3,
} as const;
/** `attack_slash`'s seconds, its hand landing as `slashConfig.hitSecs` has it */
const slash = { clipSecs: 1.7, swipeSecs: 0.62, hitSecs: 0.85, level: 0.9 } as const;
/** `scp_1000_pound`'s seconds, each hand landing, as `poundConfig` has its clip: by how heavily, and whether into the floor */
const pound = {
  clipSecs: 3.1,
  blows: [
    { secs: 0.79, level: 0.8, floor: false },
    { secs: 1.46, level: 0.9, floor: true },
    { secs: 2.17, level: 1.3, floor: true },
  ],
  level: 0.8,
} as const;
/** A haul's dragged body: its scrape's band and level */
const haul = { scrapeHz: 700, scrape: 0.5, level: 0.7 } as const;
/** A portal's hum: its tone and murk, their level, and its seconds to shut, as `portalConfig.closeSecs` */
const portal = { humHz: 48, murkHz: 260, hum: 0.5, closeSecs: 0.5, level: 1.3 } as const;
