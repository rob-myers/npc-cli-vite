# Npc placement

Where the World puts an npc: on spawning, onto and off doables, apart from one another, and into rooms with a limit. Parked and padded npcs are jsh state, in `docs/acts.md`.

## Spawning

- `state.placeNpcAt(npc, closePolyResult, override?)` places or teleports an npc. Found on the navmesh, they get an agent. Else their agent is removed, as on a seat off the navmesh.
- `w.npc.spawn` throws `not placable` first for a point off it that is not a doable, or one whose nearest navmesh point is across a wall, in another room.

## Doables

- A doable's rest clip is its `do`'s: `sit`, `lie`, or `breathe` stood. A point's `meta.idle` names another of the same posture, e.g. `do=sit idle=sit_toilet` (`metaToIdleAnimationClipKey`). The bathroom ones are `shower`, `wash_hands` and `sit_toilet`, held poses made by `gen-clip-keys`.
- A seat or bed point with `meta.front-only` (e.g. a sofa's) is taken and left only from in front (`w.e.frontOf`), straight out of it (`besideDoable`). From behind, they walk round to it, or step off forwards, rather than fade. One doable to another is free.
- **Springing up**: sat, jsh `act stand` and their menu's **stand** spring them up into a clear spot just ahead instead, if there is one (`standUp`, `docs/acts.md`). Moving, **stand** has them walk or run on upright, out of any crouch or duck.
- Faded off a doable, they face the way they went, from it to where they land (`stepOff`).
- **Getting up** (`w.e.stepOff`, jsh `act`'s `getUp`, and the player's hud-toast via `w.e.getUp`) lands on the spot beside the doable least blocked from it, the cheapest of those (`besideDoable`, in `components/beside-doable.ts`): nothing between, else another obstacle, e.g. a desk, else a wall or shut door. The nearest wins even if it is off their way (`stepOffTurnCost`), e.g. the nearer end of a row of chairs, and they walk round. Nowhere in their room, outside its door (`w.e.closestExitFrom`). At a doable on the navmesh they are let go where they stand. In a full room, either way, they fade out of its door.
- A fade onto or off a doable never passes another obstacle, only its own, e.g. its chair (`canFade`, `passesOther`, `w.e.obstacleKeyOf`). Walking up to one boxed in is the exception: see below.
- From the floor, near enough to fade straight onto a doable or a short step from it (`shuffleTarget`, 0.25m), they first turn the way they will face on it (`turnForDoable`), e.g. away from a chair they back onto. Off another doable, or walked up further, they never do.
- From the floor they fade onto one within `doableFade` (0.8m). Further, they walk up beside it first, stopping about `doableFade` from it. So as never to walk past it, they stop at the first side of it they reach:
  - Each doable's sides are worked out by the nav worker with the navmesh (`worker/doable-sides.ts`, `w.nav.doableSides`), in a few ms a geomorph: the polygons within 0.9m of it, or 0.5m of a bed's edge so its foot counts, with nothing between (the other bunk of a pair is ignored). Also a stand each way round it, and how near to stop that way.
  - One boxed in, e.g. a chair between two others, borrows those of the nearest doable within 1m, and they fade past that one. Failing that, its own past another obstacle, e.g. a desk, never a wall or door. One far from open floor is faded onto from up to 2m, or 1.5m off a bed's edge.
  - They walk to the nearest stand clear of others. Each tick, once in one of those polygons and near enough, with no one too close, they ease to a stop there (`stopBeside`, `components/doable-sides.ts`).
  - With no sides, e.g. runtime decor, they fade from where they stand if in its room, else from its door.
  - The **doable polys** overlay (World menu, debug, **overlay**) shows each doable's polygons in its own colour, a line to each, and a cross at each stand. A red cross is a doable with none.
- With someone else in their room within `doableLook` (1.5m) of it, or off another doable, they fade within `doableLook` (`canFade`).
- Off a doable onto the floor, they never fade straight there (`canFade`). They step off beside it, then walk or shuffle, e.g. from a sink to its fresher's doorway.
- A doable taken whilst they walked up to it, e.g. sat on by someone quicker, is refused before the fade starts (`fadeSpawn`), as `spawn` would refuse it: "occupied".
- A move during a fade onto or off one waits for it to end (`npc.fading`), then the newest move alone goes on. Cut off, each step of a held WASD key would start the fade again.
- A move onto a doable with nowhere beside it fades on from outside its room's door, not from wherever they are.
- Already beside the doable, e.g. just stepped off the chair next to it, they skip the walk up and fade on (`moveOntoDoable`, in `components/onto-doable.ts`). A walk that short would never arrive.
- An edit that takes a doer's decor puts them back on a free doable within `reseatMetres` (0.25m), i.e. the one nudged. Else they stand up where they are (`w.e.standUpStrandedDoers`).

## Pinning and overlap

- An npc at a doable on the navmesh, e.g. a sink's `do=stand`, is hard pinned (`npc.setHardPin`, set by `setNpcDo`). Neither the crowd nor a shove moves them, and sidestep leaves them be.
  - Walking off it, they turn along their way first (`turnBeforeMoving`'s `always`).
  - A hard pin cancels their agent's move target too. So nothing pinned, then let go, walks on to an old target, on the spot.
- An idle npc is only pinned softly (`pinTo`), so two spawned on top of one another slide apart.
  - Pushed over `dist.repin` (0.15m) once at rest, e.g. by someone getting up beside them, they stay there (`repinPushed`). Else they would slide back to their old pin with no gait. Nudged less, they ease back. About to walk, held at `maxSpeed` 0 by `aimAt`, they are left alone, as their target is where they are going.
- The crowd parts them only to its radii (0.4m), where bodies still meet.
  - Idle within `dist.overlap` (0.5m) for `overlapDuration`, one steps off to `overlapClear`: whoever came to rest later, the player too (`updateIdleOverlap`, the `npc-overlap` event, `w.e.clearOverlap`), by a strafing `exact` walk keeping their facing. Where the navmesh allows a shift under `overlapSkip` (0.1m), e.g. in a corner, they stay put, as a step that short would jerk.
  - It fires once per spell, and any move overrides it, e.g. sidestep's.
  - It never cuts into a fade, nor a `move` of theirs yet to settle, e.g. between stepping off a doable and walking on (`w.e.hasPendingMove`, `pendingMoves`).

## Max walkers

A room's first label may set `max-walkers=N`, read once into `maxWalkers` on its `w.gmRoomGraph` node. Its doors are in `w.gmRoomGraph.walkerRooms`.

- At most N stand on its navmesh (`w.e.admitWalker`). Those at a doable don't count, unless it has `meta.as-walker`, e.g. a shower's (`do:as-walker` on its symbol instance).
- A full room's door areas are refused to others, as a locked door's (`w.e.refusesWalker`, from `canPassNode`).
- Anyone else fades between outside its door (`w.e.closestExitFrom`) and a doable within `doableLook` (1.5m) of it, either way. For a doable further in, they walk up to its door, then fail `room full`. Leaving for a point just outside, e.g. in its doorway, they fade straight onto it.
- Between its doables they hop, at most `doableLook` each, e.g. toilet, toilet, sink, then out.
- A walk onto its floor is refused as at a locked door: it stops outside and fails `room full` (`docs/doors.md`). So do `spawn` and `warp` onto it.
- Refused, they shake their head (`w.e.roomFull`, which gives the error).

**Auto-exit**, so an idle npc never holds such a room full, nor blocks its doorway, deadlocking walkers on the navmesh:

- A room's label may also set `auto-exit` (3s), or `auto-exit=N`, which jsh `sidestep` reads with each room's doors (`autoExitsOf`), again on `map-settled`. E.g. `bridge--042`'s fresher has it, its lockers not.
- An npc who comes to rest or spawns on its floor walks out of its nearest door after that many seconds (`w.e.closestExitFrom`). Stopped in its doorway, on either side, after `doorwaySecs` (0.5s).
- Not the player, nor one at a doable, hurt, or moved meanwhile.
- jsh `sidestep` does it (`autoExit` in `sidestep.ts`), on its `stopped-moving` and `spawned` events. `sidestep leave:false` turns it off.
