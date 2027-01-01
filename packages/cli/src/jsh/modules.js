import "./jsh-cli.d.ts";
import "@npc-cli/ui__world/jsh-cli.d.ts";

export * as util from "./util.ts";

export * as act from "./world/act.ts";
export * as audio from "./world/audio.ts";
export * as comms from "./world/comms.ts";
export * as core from "./world/core.ts";
export * as debug from "./world/debug.ts";
export * as decor from "./world/decor.ts";
export * as demo from "./world/demo.ts";
export * as dodgem from "./world/dodgem.ts";
export * as graph from "./world/graph.ts";
export * as lockstep from "./world/lockstep.ts";
export * as pred from "./world/pred.ts";
export * as separate from "./world/separate.ts";
export * as sidestep from "./world/sidestep.ts";
export * as spot from "./world/spot.ts";
export * as trauma from "./world/trauma.ts";

import { pausablePtag } from "../shell/pause-group";
import { worldPtag } from "./world/ptag.const";

const worldPaths = Object.keys(import.meta.glob(["./world/*.ts", "!./world/*.*.ts"], { eager: true }));

/**
 * Each module's ptags for a process, from its session's variables and current ptags -- see `docs/jsh-pause.md`.
 * An inherited `WORLD_PAUSABLE` wins. An inherited `WORLD_KEY` does not.
 * @type {Record<string, (home: Record<string, any>, ptags: import("../shell/session").Ptags) => import("../shell/session").Ptags>}
 */
export const modulePtags = Object.fromEntries(
  worldPaths.map((path) => [
    path.replace(/^.*\/|\.ts$/g, ""),
    (home, ptags) => ({ [pausablePtag("world")]: true, ...ptags, [worldPtag]: home.WORLD_KEY }),
  ]),
);
