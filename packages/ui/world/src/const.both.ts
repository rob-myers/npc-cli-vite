/** An npc's size, which the world builds around: the crowd, the door sensors, the camera's look height */
export const npcDims = {
  height: 1.2,
  /** Radius of an npc's crowd agent */
  agentRadius: 0.2,
  // agentRadius: 0.28,
  /** Sizes the crowd */
  maxAgentRadius: 0.5,
  /** Margin, on top of an npc's radius */
  shutDoorKeepOut: 0.05,
} as const;

/**
 * The boxes in front of an npc the physics worker looks in, by kind, as `npcBoxKinds` orders them: `from` to `to` metres
 * along their facing (`heed`: their heading), `side` either side, and `runAhead` further whilst they mean to run
 */
export const npcBoxDims = {
  /** A leaner's lean, e.g. scp-096's hunch, reaching further than an arm */
  upright: { from: 0, to: 1, side: 0.5, runAhead: 0 },
  /** A half croucher's lean */
  passer: { from: 0.15, to: 0.7, side: 0.3, runAhead: 0 },
  /** One who heeds: running, they meet sooner */
  heed: { from: 0, to: 0.4, side: 0.2, runAhead: 0.7 },
} as const;

/** A skin's slices, in pixels: a `cell` is a grid of them, and `maxSkins` sizes `w.texSkinSlices` — see `docs/skin-slices.md` */
export const skinSliceDims = { cell: 128, slice: 32, maxSkins: 64 } as const;

/** What each slice holds, in order: a skin's eyes, whole, one way they can be. `open` is clear */
export const eyeFrames = ["open", "half", "shut", "up", "left", "right", "scared", "none"] as const;
export type EyeFrame = (typeof eyeFrames)[number];
/** What an npc's eyes may be set to — see jsh `pose` */
export type EyesKey = EyeFrame | "shifty";
