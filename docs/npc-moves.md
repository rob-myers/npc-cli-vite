# Npc moves

`w.e.move` moves an npc: onto a doable, a shuffle, a warp, else a walk (`walkTo`). Each move takes an id (`getMoveId`, `movesBegun`). A newer move overrides an older one (`moveOverridden`), which then settles without error. `pendingMoves` counts each npc's moves yet to settle (`hasPendingMove`, `hasNewerMove`).

## A walk

`walkTo` runs the steps in `components/npc-walk.ts`:

- `walkTarget`: where they walk to. The target, else short of a door locked to them or into a full room (`docs/doors.md`).
- `setOff`: sets their gait (strafe, backwards, hurry), aims their agent and turns them to their way, then starts them walking.
- `arrived`: settles as they arrive (`"idle"`), or as `pauseMove` stops them (`"paused"`).
- `resumed`: for a paused walk, whether it goes on.

## Pausing

`w.e.pauseMove(npcKey)` stops a walk as if they had arrived. Their `move` stays pending, so whoever awaits it, e.g. jsh `move`, sees one longer move.

- They are idle: `isMoving()` is false, they are pinned, in their rest pose. So `sidestep` may step them aside.
- It emits `stopped-moving`, as an arrival does.
- It refuses (`false`) unless they are walking, not shuffling, and not already paused.

`w.e.resumeMove(npcKey)` walks them on to the same target from wherever they stand. Their `move` resolves on arrival.

- It refuses (`false`) whilst they move, look or have a newer move pending, e.g. a sidestep's shove setting off. Else two walks would share one arrival resolver, and one would never settle. Try again later, e.g. next tick.
- A resume straight after a pause is not lost.

A shove whilst paused, e.g. a sidestep's, is a move of its own, and the pause outlasts it. Resuming puts back their `last.dst`, which the shove set.

Anything else ends the pause (`abortPausedMove`): a new move of theirs bar a shove, or their removal. The paused `move` then settles as interrupted, as an overridden move does.

**How.** `pausedMoves` holds a `Promise.withResolvers<boolean>()` per paused npc. `pauseMove` settles the walk's arrival with `"paused"`, so only the walk under way waits on it. `resumeMove` resolves it `true`, an abort `false`. `resumed` awaits it, then removes it.
