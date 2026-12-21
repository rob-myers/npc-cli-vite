import { filter, gain } from "./nodes";
import { type Sample, voiceOf } from "./scp";
import type { HeldVoice, HoldParams, SfxBuilder, SfxContext } from "./sfx";
import { layer } from "./synth";

/**
 * A wounded npc near the player breathing raggedly, quicker as `level` rises, e.g. just wounded or moving.
 * The first breath as soon as the breaths load. `pick` `1` is a woman's voice, else a man's. `kind` gives its traits
 */
export function painVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  const bank = params.pick === 1 ? "breathF" : "breathM";
  const { scared } = traitsOf(params.kind);
  const out = throughVisor(ctx, v.out, params.kind);
  let [level, timer] = [params.level, 0];
  const breathe = () => {
    const buffer = sample(bank);
    if (buffer === null) return void (timer = window.setTimeout(breathe, 100)); // soon, once loaded
    const rate = (0.92 + Math.random() * 0.16) * (scared ? pain.scaredPitch : 1);
    layer(ctx, buffer, ctx.currentTime, out, pain.breath * (0.7 + Math.random() * 0.3), rate);
    // ragged: each breath's wait its own, never less than the breath itself
    const hz = (pain.breathHz[0] + (pain.breathHz[1] - pain.breathHz[0]) * level) * (scared ? pain.scaredHz : 1);
    const secs = Math.max(buffer.duration / rate, (0.75 + Math.random() * 0.5) / hz);
    timer = window.setTimeout(breathe, secs * 1000);
  };
  breathe();
  return {
    set({ level: next, pan, gain: heard }, at) {
      level = next;
      v.place(pan, heard * pain.level, at);
    },
    stop(at) {
      window.clearTimeout(timer);
      v.stop(at);
    },
  };
}

/**
 * Someone held in an attack, alive: a gasp as they are seized, then screams and groans by turns, each with its own pause.
 * `pick` `1` is a woman's voice, else a man's. `kind` as `painVoice`'s, e.g. muffled in a helmet
 */
export function heldVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  return criesVoice(ctx, dest, params, sample, held);
}

/** Someone clawing at themselves, e.g. one scp-610 infected: a gasp, then gasps and whines, quieter. As `heldVoice` */
export function whimperVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  return criesVoice(ctx, dest, params, sample, whimper);
}

/** A gasp, then cries by `cries`' shares, each with its own pause */
function criesVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample, cries: Cries): HeldVoice {
  const v = voiceOf(ctx, dest);
  const [gasps, screams, groans] =
    params.pick === 1 ? (["gaspF", "screamF", "groanF"] as const) : (["gaspM", "screamM", "groanM"] as const);
  const out = throughVisor(ctx, v.out, params.kind);
  for (const bank of [gasps, screams, groans]) sample(bank); // fetched before the first
  let [timer, gasped] = [0, false];
  const cry = () => {
    const r = Math.random();
    const bank = !gasped ? gasps : r < cries.screams ? screams : r < cries.screams + cries.gasps ? gasps : groans;
    const buffer = sample(bank);
    if (buffer === null) return void (timer = window.setTimeout(cry, 100)); // soon, once loaded
    const rate = (0.95 + Math.random() * 0.1) * (bank === groans ? cries.groanPitch : 1);
    layer(ctx, buffer, ctx.currentTime, out, gasped ? cries.cry : cries.gasp, rate);
    gasped = true;
    timer = window.setTimeout(cry, (buffer.duration / rate + cries.pauseSecs * (0.5 + Math.random())) * 1000);
  };
  cry();
  return {
    set({ pan, gain: heard }, at) {
      v.place(pan, heard * cries.level, at);
    },
    stop(at) {
      window.clearTimeout(timer);
      v.stop(at);
    },
  };
}

/** A gasp as a wound lands, and a breath of a wounded npc's, by `kind`'s traits. Scared, the gasp catches twice */
export const painSfx = {
  gasp(c, out) {
    const { female, scared } = traitsOf(c.kind);
    const [to, bank] = [throughVisor(c.ctx, out, c.kind), female ? "gaspF" : "gaspM"] as const;
    const pitch = c.pitch * (scared ? pain.scaredPitch : 1);
    layer(c.ctx, c.sample(bank), c.at, to, pain.gasp * (scared ? pain.scaredGasp : 1), pitch);
    if (scared) layer(c.ctx, c.sample(bank), c.at + pain.againSecs, to, pain.gasp * 0.7, pitch * 1.05);
  },
  breath(c, out) {
    const bank = traitsOf(c.kind).female ? "breathF" : "breathM";
    layer(c.ctx, c.sample(bank), c.at, throughVisor(c.ctx, out, c.kind), pain.breath, c.pitch);
  },
  /** Winded by a blow, e.g. decked */
  grunt(c, out) {
    voiced(c, out, "grunt", pain.grunt);
  },
  /** Knocked out: a grunt fading as they go */
  gruntFade(c, out) {
    voiced(c, out, "grunt", pain.grunt, pain.fade);
  },
  /** Killed: a grunt cut off short */
  gruntCut(c, out) {
    voiced(c, out, "grunt", pain.grunt, pain.cut);
  },
  /** A low groan, e.g. pacified */
  groan(c, out) {
    voiced(c, out, "groan", pain.groan);
  },
  /** Groggy, coming round: a sigh or a yawn */
  wake(c, out) {
    voiced(c, out, "wake", pain.wake);
  },
} satisfies Record<string, SfxBuilder>;

/** One of `bank`'s voices, by `c.kind`'s traits. Faded out between `fade`'s shares of it, if given */
function voiced(
  c: SfxContext,
  out: AudioNode,
  bank: "grunt" | "groan" | "wake",
  level: number,
  fade?: readonly [number, number],
) {
  const { female, scared } = traitsOf(c.kind);
  const buffer = c.sample(`${bank}${female ? "F" : "M"}`);
  if (buffer === null) return;
  const rate = c.pitch * (scared ? pain.scaredPitch : 1);
  let to = throughVisor(c.ctx, out, c.kind);
  if (fade !== undefined) {
    const [secs, fader] = [buffer.duration / rate, gain(c.ctx, 1)];
    fader.gain.setValueAtTime(1, c.at + fade[0] * secs);
    fader.gain.linearRampToValueAtTime(0, c.at + fade[1] * secs);
    fader.connect(to);
    to = fader;
  }
  layer(c.ctx, buffer, c.at, to, level, rate);
}

/** A wounded voice's traits, by the words in `kind`: `female`, `muffled` (in a helmet) and `scared` */
function traitsOf(kind = "") {
  const words = kind.split(" ");
  return { female: words.includes("female"), muffled: words.includes("muffled"), scared: words.includes("scared") };
}

/** `out`, else muffled by a visor first: dull, with a hollow ring */
export function throughVisor(ctx: AudioContext, out: AudioNode, kind?: string) {
  if (traitsOf(kind).muffled === false) return out;
  const [visor, ring] = [filter(ctx, "lowpass", pain.visorHz, 1.4), filter(ctx, "peaking", pain.ringHz, 4)];
  ring.gain.value = pain.ringDb;
  visor.connect(ring).connect(out);
  return visor;
}

/** Cries after the first gasp: shares that are screams and gasps, else groans (pitched, so a whine), levels and seconds between */
type Cries = {
  screams: number;
  gasps: number;
  groanPitch: number;
  gasp: number;
  cry: number;
  pauseSecs: number;
  level: number;
};
/** One held in an attack */
const held: Cries = { screams: 0.5, gasps: 0, groanPitch: 1, gasp: 1, cry: 0.8, pauseSecs: 0.6, level: 0.6 };
/** One clawing at themselves */
const whimper: Cries = { screams: 0, gasps: 0.4, groanPitch: 1.2, gasp: 0.8, cry: 0.6, pauseSecs: 0.4, level: 0.4 };

/** Levels, and breaths a second from settled (`level` `0`) to just wounded or moving (`1`) */
const pain = {
  level: 0.6,
  breath: 0.8,
  gasp: 0.5,
  grunt: 0.6,
  groan: 0.5,
  wake: 0.5,
  /** Knocked out, a grunt fades from this share of it to its end. Killed, it is cut off between these */
  fade: [0.2, 1] as const,
  cut: [0.3, 0.38] as const,
  breathHz: [0.4, 0.85] as const,
  /** A visor's cut-off and the hollow ring inside it (Hz), and how much the ring rings (dB) */
  visorHz: 1100,
  ringHz: 650,
  ringDb: 6,
  /** Scared: pitched up, breathing quicker, the gasp louder and caught again after `againSecs` */
  scaredPitch: 1.08,
  scaredHz: 1.6,
  scaredGasp: 1.3,
  againSecs: 0.32,
};
