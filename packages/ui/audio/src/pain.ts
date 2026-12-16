import { type Sample, voiceOf } from "./scp";
import type { HeldVoice, HoldParams, SfxBuilder } from "./sfx";
import { layer } from "./synth";

/**
 * A wounded npc near the player breathing raggedly, quicker as `level` rises, e.g. just wounded or moving.
 * The first breath as soon as the breaths load. `pick` `1` is a woman's voice, else a man's
 */
export function painVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams, sample: Sample): HeldVoice {
  const v = voiceOf(ctx, dest);
  const bank = params.pick === 1 ? "breathF" : "breathM";
  let [level, timer] = [params.level, 0];
  const breathe = () => {
    const buffer = sample(bank);
    if (buffer === null) return void (timer = window.setTimeout(breathe, 100)); // soon, once loaded
    const rate = 0.92 + Math.random() * 0.16;
    layer(ctx, buffer, ctx.currentTime, v.out, pain.breath * (0.7 + Math.random() * 0.3), rate);
    // ragged: each breath's wait its own, never less than the breath itself
    const hz = pain.breathHz[0] + (pain.breathHz[1] - pain.breathHz[0]) * level;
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

/** A gasp as a wound lands, and a breath of a wounded npc's, a woman's if `kind` is `female` */
export const painSfx = {
  gasp(c, out) {
    layer(c.ctx, c.sample(c.kind === "female" ? "gaspF" : "gaspM"), c.at, out, pain.gasp, c.pitch);
  },
  breath(c, out) {
    layer(c.ctx, c.sample(c.kind === "female" ? "breathF" : "breathM"), c.at, out, pain.breath, c.pitch);
  },
} satisfies Record<string, SfxBuilder>;

/** Levels, and breaths a second from settled (`level` `0`) to just wounded or moving (`1`) */
const pain = {
  level: 0.6,
  breath: 0.8,
  gasp: 0.5,
  breathHz: [0.4, 0.85] as const,
};
