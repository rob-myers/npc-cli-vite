import { filter, gain, osc } from "./nodes";
import { voiceOf } from "./scp";
import type { HeldVoice, HoldParams, SfxBuilder } from "./sfx";
import { crackle, envelope, layer, noise, sweep } from "./synth";

/** A wounded robot's sounds — see `docs/audio.md` */
export const robotSfx = {
  /** A wound landing: a clank of its plating, and a short electric buzz */
  robotHit({ ctx, at, pitch, sample }, out) {
    layer(ctx, sample("clunk"), at, out, 0.5, 0.7 * pitch);
    layer(ctx, sample("armour"), at, out, 0.25, 0.6 * pitch);
    buzz(ctx, at + 0.02, out, robot.buzzHz * pitch, robot.hitBuzzSecs, robot.buzz);
    crackle(ctx, at + 0.02, 0.15, out, 8, 0.5);
  },
  /** Sparks at the wound: a crackle, and a hiss */
  robotSpark({ ctx, at, sample }, out) {
    crackle(ctx, at, robot.sparkSecs, out, 14, 0.6);
    noise(ctx, at, 0.12, out, 0.15, "bandpass", 5200);
    layer(ctx, sample("zap"), at, out, 0.12, 1.4);
  },
  /** Powering down: a relay's click, then a falling whine and hum dying out */
  robotDown({ ctx, at, pitch, sample }, out) {
    layer(ctx, sample("click"), at, out, 0.4, 0.8);
    const [from, to, secs] = robot.downHz;
    for (const [type, ratio, level] of [
      ["sawtooth", 1, 0.12],
      ["sine", 4, 0.1],
    ] as const) {
      const tone = osc(ctx, type, from * ratio * pitch);
      sweep(tone.frequency, from * ratio * pitch, to * ratio * pitch, at, secs);
      const dull = filter(ctx, "lowpass", 1800);
      tone
        .connect(dull)
        .connect(envelope(ctx, at, 0.02, secs, level))
        .connect(out);
      tone.start(at);
      tone.stop(at + secs + 0.1);
    }
  },
} satisfies Record<string, SfxBuilder>;

/** A wounded robot's servos whining as it moves, faltering now and then. Silent whilst `level` is `0`, still */
export function servoVoice(ctx: AudioContext, dest: AudioNode, params: HoldParams): HeldVoice {
  const v = voiceOf(ctx, dest);
  const motor = gain(ctx, 0);
  motor.connect(v.out);
  const tone = v.start(osc(ctx, "sawtooth", robot.servoHz));
  tone.connect(filter(ctx, "bandpass", robot.servoBandHz, 2)).connect(motor);
  let level = params.level;
  // a falter: the motor catching, cut out and pitched up for a moment
  v.recur(
    () => robot.falterSecs[0] + Math.random() * (robot.falterSecs[1] - robot.falterSecs[0]),
    () => {
      if (level === 0) return;
      const t = ctx.currentTime;
      motor.gain.setValueAtTime(0, t);
      motor.gain.setTargetAtTime(level * robot.servo, t + 0.06, 0.02);
      tone.frequency.setValueAtTime(robot.servoHz * 1.3, t);
      tone.frequency.setTargetAtTime(robot.servoHz * (1 + 0.15 * level), t + 0.06, 0.05);
    },
  );
  return {
    set({ level: next, pan, gain: heard }, at) {
      level = next;
      motor.gain.setTargetAtTime(level * robot.servo, at, 0.08);
      tone.frequency.setTargetAtTime(robot.servoHz * (1 + 0.15 * level), at, 0.1);
      v.place(pan, heard * robot.level, at);
    },
    stop: v.stop,
  };
}

/** A square buzz at `hz`, dying over `secs` */
function buzz(ctx: AudioContext, at: number, out: AudioNode, hz: number, secs: number, level: number) {
  const tone = osc(ctx, "square", hz);
  tone
    .connect(filter(ctx, "bandpass", hz * 6, 1.2))
    .connect(envelope(ctx, at, 0.004, secs, level))
    .connect(out);
  tone.start(at);
  tone.stop(at + secs + 0.05);
}

/** Levels, pitches (Hz) and seconds */
const robot = {
  level: 0.5,
  buzz: 0.25,
  buzzHz: 110,
  hitBuzzSecs: 0.18,
  sparkSecs: 0.25,
  /** The power-down's whine: from, to, seconds */
  downHz: [420, 45, 1.3] as const,
  servo: 0.35,
  servoHz: 180,
  servoBandHz: 1400,
  /** Seconds between falters, drawn between the two */
  falterSecs: [0.5, 1.6] as const,
};
