import type { SfxContext } from "./sfx";
import { crackle, layer, noise, whine } from "./synth";

/** Whether `kind` is an ammo kind, so its sounds are the ammo's */
export const isAmmoKind = (kind: string) => kind in ammoPitch;

/**
 * A reload by its ammo `kind`. Begun (`amount` `0`): a magazine out, shells pushed in one by one, or a cell unlatched.
 * Done: the magazine seated and the slide racked, the pump worked, or the cell in and charging up
 */
export function ammoReload(c: SfxContext, out: AudioNode) {
  const { ctx, at, pitch, sample, kind, amount: done } = c;
  const p = (ammoPitch[kind] ?? 1) * pitch;
  if (kind === "shell") {
    if (done > 0.5) return pump(c, out, at);
    for (let i = 0; i < shellsPushed; i++) {
      const t = at + i * shellSecs;
      layer(ctx, sample("click"), t, out, 0.35, 0.7 * p);
      noise(ctx, t, 0.05, out, 0.25, "bandpass", 900 * p, 0.003);
    }
    return;
  }
  if (kind === "cell") {
    if (done > 0.5) {
      layer(ctx, sample("clunk"), at, out, 0.4, 1.1 * p);
      whine(ctx, at + 0.05, out, [420 * p, 1900 * p, 0.35, 0.06]);
      return;
    }
    layer(ctx, sample("click"), at, out, 0.35, 1.4 * p);
    layer(ctx, sample("clunk"), at + 0.08, out, 0.3, 0.9 * p);
    return;
  }
  // a magazine: 9mm and .45, the .45 heavier
  if (done > 0.5) {
    layer(ctx, sample("clunk"), at, out, 0.45, 1.2 * p);
    layer(ctx, sample("click"), at + 0.02, out, 0.35, p);
    rack(c, out, at + 0.22, p);
    return;
  }
  layer(ctx, sample("click"), at, out, 0.4, 1.3 * p);
  noise(ctx, at + 0.03, 0.08, out, 0.3, "bandpass", 2600 * p, 0.005);
  layer(ctx, sample("cloth"), at + 0.12, out, 0.25, pitch);
}

/** An empty gun's trigger by its ammo `kind`: a firearm's dry click, a cell gun's softer tick and a dying blip */
export function ammoEmpty({ ctx, at, pitch, sample, kind }: SfxContext, out: AudioNode) {
  if (kind !== "cell") return layer(ctx, sample("click"), at, out, 0.45, 1.5 * pitch * (ammoPitch[kind] ?? 1));
  layer(ctx, sample("click"), at, out, 0.25, 2 * pitch);
  whine(ctx, at + 0.01, out, [900 * pitch, 300 * pitch, 0.12, 0.05]);
}

/** Ammo taken up or put down by its `kind`: rounds rattling, shells clacking, or a cell's dull clunk. `loud` on the floor */
export function ammoHandled({ ctx, at, pitch, sample, kind }: SfxContext, out: AudioNode, loud: number) {
  const p = (ammoPitch[kind] ?? 1) * pitch;
  if (kind === "cell") {
    layer(ctx, sample("clunk"), at, out, 0.45 * loud, 0.75 * p);
    layer(ctx, sample("thud"), at, out, 0.3 * loud, p);
    return;
  }
  if (kind === "shell") {
    for (let i = 0; i < 3; i++) layer(ctx, sample("click"), at + i * 0.045, out, 0.3 * loud, (0.65 + 0.08 * i) * p);
    noise(ctx, at, 0.08, out, 0.15 * loud, "bandpass", 1100 * p);
    return;
  }
  crackle(ctx, at, 0.14, out, 9, 0.35 * loud); // loose rounds
  layer(ctx, sample("click"), at, out, 0.25 * loud, 1.6 * p);
  noise(ctx, at, 0.1, out, 0.15 * loud, "bandpass", 3200 * p);
}

/** A slide racked: back, then forward, each a scrape and a click */
function rack({ ctx, sample }: SfxContext, out: AudioNode, at: number, p: number) {
  noise(ctx, at, 0.06, out, 0.3, "bandpass", 2000 * p, 0.01);
  layer(ctx, sample("click"), at + 0.06, out, 0.35, 0.9 * p);
  noise(ctx, at + 0.12, 0.05, out, 0.3, "bandpass", 2400 * p, 0.005);
  layer(ctx, sample("click"), at + 0.16, out, 0.45, 1.1 * p);
}

/** A pump worked: back with a clack, forward with a heavier one */
function pump({ ctx, sample, pitch }: SfxContext, out: AudioNode, at: number) {
  noise(ctx, at, 0.08, out, 0.35, "bandpass", 1300 * pitch, 0.01);
  layer(ctx, sample("clunk"), at + 0.07, out, 0.45, 1.1 * pitch);
  noise(ctx, at + 0.2, 0.07, out, 0.35, "bandpass", 1100 * pitch, 0.01);
  layer(ctx, sample("clunk"), at + 0.27, out, 0.55, 0.9 * pitch);
}

/** Each ammo kind's pitch: the .45 heavier than the 9mm */
const ammoPitch: Record<string, number> = { "9mm": 1, ".45": 0.82, shell: 1, cell: 1 };

/** Shells pushed in as a reload begins, `shellSecs` apart */
const shellsPushed = 3;
const shellSecs = 0.4;
