# World conventions

Rules for code in `packages/ui/world`.

## World

- `w.n` is `null` until `<NPCs>` mounts, after every other `<World>` child. Anything run from their own mount (e.g. `w.e.setPsi`) must guard it.
- `WorldHud` and the other DOM siblings of `<WorldView>` can mount before `w.view` and `w.r3f` exist. Guard them in their effects, as `watchFollow` does. A fresh load shows this, where a hot reload never does.
- **Npc actions go through `w.e.act(npcKey, action)`** (`npc-act.ts`): looks, crouching, running, strafing, the gun, psi, drops and doors. A control, menu or jsh command acting on an npc uses it, so lockstep records it. A behaviour's carry `auto`. Any npc's held look is `npc.looking` (`npc-look.ts`), applied each tick by posture.
- **`use-world-events` is kept lean**, having been cleared out once. It routes World events and runs moves. Don't add helpers back into it.
  - A helper of its own concern goes in a module of its own, e.g. `npc-reach`, `beside-doable`, `item-drop`.
  - What only the player does goes in `use-world-player`, e.g. a right click's look (`lookAtPick`).
- The core components mounted in `<World>` (e.g. `Floor`, `Decor`, `Doors`) avoid `w.e`. Data they need lives with its owner, e.g. a room's label meta in `w.gmsData.byKey[gmKey].roomMeta`. A few still use it, to be moved later.
- Nearby npcs are found through `w.npc.near` (`use-nearby-npcs.ts`), never by scanning every npc in `w.n` without good reason. A test of one's own, e.g. a ray, runs over what it returns.
  - `inRooms(rooms)` and `inReach(npcKey, doors)` go by room, over `w.npc.roomToNpcs`. That way a wall is never between the two.
  - The rooms `inReach` finds through doors are cached until a door may change, as `w.door.seenChanges` counts.
  - `atDoors(npcKey)` gives those near the same doors. `beside(npcKey, within)` gives the crowd's neighbours, which ignores walls.
- `const.env.ts` and `const.npc.ts` hold constants only, no methods.
  - The npc tuning is split off so editing it doesn't rebuild the World. `World.tsx` refetches on its own HMR, and so does every importer of `const.env`, its hooks included.
  - So only npc modules import `const.npc`, including those drawing npcs or what surrounds them, e.g. `NpcRings`, `NpcBreath`. Never `World`, `WorldView` or their hooks.
  - What the World builds around an npc, `npcDims`, is in `const.both`.
- **An npc's body never shows through a wall.** Keep to this when adding a pose or gait.
  - The navmesh stops `wallOutset` (0.25m) short of walls, room enough for an upright body.
  - What reaches further gives way instead. A run at a wall square on slows, then walks, and any move near one draws a gun hand in (`docs/npc-strafe.md`, Walls). Without a gun the arms swing on, piercing it slightly. A raised phaser draws both arms in (`docs/combat.md`, Avoidance).
  - A DEV World warns `[through obstacle]` when an attacker's head or chest goes into an obstacle mid-clip (`npc-through-obstacle.ts`).
- **Every svg skin meta key hot-reloads.** An edit to a skin's `<title>meta …>` rebuilds the manifest, and each wearer's `setSkin` runs again with the same key.
  - So read a key in `syncSkinShape` or `syncSkinTraits`, which always run, e.g. `fxDitherSkin`.
  - Never in `syncSkinFx` alone: a reload skips it, so jsh `fx` set by hand survives.
- **An npc never walks on the spot**: a gait plays only whilst they cover ground, e.g. a short move is eased or shuffled.
  - A DEV World warns `[on the spot]`: a walk under 0.15m, or stuck walking (`updateStuck`). Check the console after each MCP test, and fix the cause.
- **A hard pin is always released.** A glide or hold pins an npc (`npc.setHardPin`). `unpin` it in a `finally` that covers every throw after, else anyone it overlaps walks on the spot (`docs/scp-attacks.md`, Held in the crowd).
- 2D geometry tests are shared, never written out again: `geomService` for segments, hulls and convexes, `rayCrosses` (`seg-grid.ts`) for even-odd, `jsh/world/route.ts` for routes.
  - Import `@npc-cli/util/geom-service`, never the `@npc-cli/util` barrel. Workers may import it too.
  - `segsHit` (`seg-grid.ts`) stays apart: the raycast's inner loop, where it is faster than `segsCross`.

## Decor

- Never scale a decor quad non-uniformly. To reshape one, e.g. a shallower shelf, change its svg in `media/src/decor` (`width`/`height` and `viewBox`) and re-run `gen-decor-sheets`.
- To darken or recolour ONE placed decor, tint it: `tint=#777` in its symbol name (`meta.tint`, multiplied in). Redrawing its svg changes every use.

## Which room an npc is in

`w.npc.npcToRoom`, changed by `enter-room` (`use-world-events`).

- A walker's room changes as they cross a door's centre LINE, not as their body leaves its "inside" sensor.
- `trackDoorway` notes the door on the sensor's `enter-collider`: its line, and the room to each side. A hull door's far room is the next geomorph's.
- `syncDoorways`, each tick, reads off the side they stand on (`w.e.insideDoorways`).
- The sensor's exit still fires its own `enter-room`, usually `reEntered`.
- A spawn sets the room itself.
