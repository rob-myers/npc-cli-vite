import { bodySfx } from "./body";
import { chantVoice, choirVoice } from "./choir";
import { type DoorVoice, doorSfx, doorVoice } from "./doors";
import { burnScreamVoice, fireVoice, igniteVoice } from "./fire";
import { itemSfx } from "./items";
import { gain, panner } from "./nodes";
import { heldVoice, painSfx, painVoice, whimperVoice } from "./pain";
import { arcVoice, chargeVoice, phaserSfx } from "./phaser";
import { postureSfx } from "./posture";
import { robotSfx, servoVoice } from "./robot";
import type { SampleBank } from "./samples";
import {
  clawVoice,
  decayVoice,
  doctorVoice,
  engulfVoice,
  fleshVoice,
  ghoulVoice,
  haulVoice,
  maulVoice,
  portalVoice,
  poundVoice,
  scpSfx,
  shadowVoice,
  slashVoice,
  sobsVoice,
  wailVoice,
} from "./scp";
import { sfxLevel } from "./synth";

/** The sound effects, synthesised over a few recorded layers — see `docs/audio.md` */
export const sfxKeys = [
  ...(["raise", "lower", "holster", "draw", "charged", "fire", "cool", "hit", "armour", "struck", "ghost"] as const),
  ...(["empty", "reload"] as const),
  ...(["opened", "closed", "lock", "unlock", "hold", "unhold", "denied"] as const),
  ...(["sit", "lie", "stand", "put", "take"] as const),
  ...(["fall", "tread"] as const),
  ...(["fallIn"] as const),
  ...(["gasp", "breath", "grunt", "gruntFade", "gruntCut", "groan", "wake"] as const),
  ...(["robotHit", "robotSpark", "robotDown"] as const),
];
export type SfxKey = (typeof sfxKeys)[number];

export const isSfxKey = (key: unknown): key is SfxKey => sfxKeys.includes(key as SfxKey);

export type SfxContext = {
  ctx: AudioContext;
  out: AudioNode;
  at: number;
  level: number;
  pan: number;
  /** How much, `0` to `1`, e.g. a shot's charge */
  amount: number;
  /** A pitch ratio near `1`, so no two alike */
  pitch: number;
  /** An item's kind, as `inventoryConfig.kinds` */
  kind: string;
  /** A door's voice */
  voice: DoorVoice;
  /** A phaser's look, which shapes its `fire` */
  look: PhaserSfxLook;
  /** One of `bank`'s samples, else `null` before they load */
  sample(bank: SampleBank): null | AudioBuffer;
};

export type SfxBuilder = (c: SfxContext, out: AudioNode) => void;

/** A gun's kind and beam style, as the World names them: plain strings, so audio never imports it */
export type PhaserSfxLook = { kind: string; style: string };
export const plainLook: PhaserSfxLook = { kind: "phaser", style: "plain" };

/** Seconds a sound effect is kept for, its room's tail included */
export const sfxSecs = 2;

/** Plays `key` from `c.at`, into its own panner and level */
export function playSfx(key: SfxKey, c: SfxContext) {
  const out = gain(c.ctx, c.level * sfxLevel);
  out.connect(panner(c.ctx, c.pan)).connect(c.out);
  sfx[key](c, out);
  window.setTimeout(() => out.disconnect(), (c.at - c.ctx.currentTime + sfxSecs) * 1000);
}

const sfx: Record<SfxKey, SfxBuilder> = {
  ...phaserSfx,
  ...doorSfx,
  ...postureSfx,
  ...itemSfx,
  ...bodySfx,
  ...scpSfx,
  ...painSfx,
  ...robotSfx,
};

/** The bus an effect plays through: the World's own sounds through `world`, the phaser's through `fx` */
export const sfxBus = (key: SfxKey) => (key in phaserSfx ? "fx" : "world");

/** A sound held whilst something lasts, as a phaser charging or a door moving: `level` from `0` to `1` */
/** `pick` is which of a bank's samples, else one at random. `kind` is fixed once first held, e.g. a voice's traits */
export type HoldParams = { level: number; pan: number; gain: number; voice?: DoorVoice; pick?: number; kind?: string };
export type HeldVoice = { set(params: HoldParams, at: number): void; stop(at: number): void };

export const holdKeys = [
  "charge",
  "arc",
  "door",
  "choir",
  "chant",
  "shadow",
  "decay",
  "engulf",
  "doctor",
  "ghoul",
  "claw",
  "flesh",
  "sobs",
  "wail",
  "maul",
  "slash",
  "haul",
  "pound",
  "portal",
  "fire",
  "ignite",
  "burnScream",
  "pain",
  "held",
  "whimper",
  "servo",
] as const;
export type HoldKey = (typeof holdKeys)[number];

/** Each held voice's builder, given the params it is first held with */
/** Each held voice's builder, given the params it is first held with, and a sample of a bank */
export const holds: Record<
  HoldKey,
  (
    ctx: AudioContext,
    out: AudioNode,
    params: HoldParams,
    sample: (bank: SampleBank, pick?: number) => null | AudioBuffer,
  ) => HeldVoice
> = {
  charge: chargeVoice,
  arc: arcVoice,
  door: doorVoice,
  choir: choirVoice,
  chant: chantVoice,
  shadow: shadowVoice,
  decay: decayVoice,
  engulf: engulfVoice,
  doctor: doctorVoice,
  ghoul: ghoulVoice,
  claw: clawVoice,
  flesh: fleshVoice,
  sobs: sobsVoice,
  wail: wailVoice,
  maul: maulVoice,
  slash: slashVoice,
  haul: haulVoice,
  pound: poundVoice,
  portal: portalVoice,
  fire: fireVoice,
  ignite: igniteVoice,
  burnScream: burnScreamVoice,
  pain: painVoice,
  held: heldVoice,
  whimper: whimperVoice,
  servo: servoVoice,
};

/** The bus a held voice plays through */
export const holdBus = (key: HoldKey) => (key === "charge" || key === "arc" ? "fx" : "world");
