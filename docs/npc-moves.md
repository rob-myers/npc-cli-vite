# Npc moves

`w.e.move` moves an npc: onto a doable, a warp, else a walk (`walkTo`), a short one shuffling (`docs/navcat.md`, Short moves). Each move takes an id (`getMoveId`, `movesBegun`). A newer move overrides an older one (`moveOverridden`), which then settles without error. `pendingMoves` counts each npc's moves yet to settle (`hasPendingMove`, `hasNewerMove`).

## A walk

`walkTo` runs the steps in `components/npc-walk.ts`:

- `walkTarget`: where they walk to. The target, else short of a door locked to them or into a full room (`docs/doors.md`).
- `setOff`: sets their gait (strafe, backwards, hurry), aims their agent and turns them to their way, then starts them walking.
- `arrived`: settles as they arrive (`"idle"`), or as `pauseMove` stops them (`"paused"`).
- `resumed`: for a paused walk, whether it goes on.

**The opening turn.** `setOff` waits on a look (`turnBeforeMoving`), a timed turn on the spot (`face.turn`). Another look may take it over, e.g. sidestep's brush (`docs/sidestep.md`, Brushed). The first then returns at once, and the walk starts with the second still turning.

- `startMoving` ends any turn still running (`npc.anim.endTurn`), resolving its look as if landed.
- Else it went on as they walked. `face.turn` outranks steering, so it turned them to its bearing, not their way. Landing, it faded to the idle pose mid-walk, so they slid in it, never passed `moveClipFadedIn`, and ended `stuck` at their goal. A follower walked in place behind them, then weaved round them.
- Walking, they turn into their way by steering (`face.target`, `face.rate`), as ever.

**Exact.** A walk stops short: it arrives within `dist.arrive` (0.15m). A move's `exact` (jsh `move --exact`) walks onto the target instead, within `arriveMin` (0.02m), as a shuffle lands (`anim.exact`, `arriveDistanceOf`).

- Navcat slows an agent within two radii of its target in proportion to the distance, so it would creep, then fail `stuck`.
- `anim.arriveScale` undoes that to its root, raising `maxSpeed` by `√(r / d)`. So they ease in yet arrive.
- A short move from rest still shuffles, landing as close (`isShuffle`), except up to a doable.
- With `strafe` it keeps their facing, as `clearOverlap` and sidestep's `shuffle` kind do.
- Sidestep's return is one (`docs/sidestep.md`, returnBack).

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

## Via a corner

`w.e.redirect(npcKey, via, next, off)` bends a walk through one corner, `via`, as one move: their `move` stays pending and `last.dst` is kept (`npcWalk.walkVia`, `npc.via`). `next` is their next corner past it, and `off` is what it keeps them clear of, and by how much. Sidestep's bend and `separate`'s redirect use it (`docs/sidestep.md`, `docs/separate.md`).

![a bend's corner, from above](sidestep/redirect-corner.svg)

- Their agent heads for `via`. Once past it along their way in, within `viaReach` (0.2m), or with a straight way to `next` keeping clear of `off`, it heads for their own target again (`pastVia`, in the crowd tick). Turning back sooner, navcat's own path would cut back past whom they bend round.
- Navcat slows an agent within two radii of its path's end, which the corner is. So their agent glides (`agent.glide`, patched, `docs/navcat.md`) whilst `via` is set, and they keep their pace.
- Meanwhile there is no arrival, nor a fast move's walk-in.
- It refuses unless they are walking, not shuffling nor paused. A new move, a pause, `rejectAll` or an arrival forgets `via`.

## Re-aimed, following

`npcWalk.retarget(w, npc, to)` re-aims a walk at a new target under the same move, as a map edit re-aims one: their crowd target, `last.dst`, its room and `targetDistance` change, with no turn and the gait kept. Its stuck counters are kept, so a blocked walk is still found. It refuses unless they are walking, not shuffling, bending or paused.

`w.e.follow({ npcKey, at, gap, fast, until, signal })` walks one after another, knowing where they are (`npc-follow.ts`, `followConfig`, jsh `act kate follow:rob`). Each tick it checks, in order:
1. Another's move of theirs pending, e.g. `sidestep`'s step aside: it leaves them be.
2. Within `gap` with a clear line: it ends its own walk, turns to them and waits.
3. Waiting, and not yet `resumeBy` further off: it keeps waiting.
4. Its walk under way: once they have moved `reaimBy` from where it heads, at most every `reaimSecs`, it re-aims (`retarget`). If refused, e.g. bending round someone, its walk goes on.
5. A walk ended stuck, locked out or in a full room under `retrySecs` ago: it holds.
6. Else it sets off: a behaviour move (`auto`) to their point.

It ends once `until()` holds, `signal` aborts, or either is removed or dies. scp-096's chase is one, fast, until within reach (`docs/scp-attacks.md`).

## Behaviour moves

A move a behaviour asks for, not input, is marked `auto: true` (`JshCli.MoveOpts`). `started-moving` carries it.

- `lockstep record` leaves it out, as a replay has the behaviour ask again (`docs/lockstep.md`).
- A jsh `pose` is kept through it. Any other move ends the pose. A tracking `aim` carries on through any move.

Only these are `auto`:
- Sidestep's step aside, and its walk back home (`docs/sidestep.md`).
- `separate`'s yielder walking back to where they paused (`docs/separate.md`).

A redirect is no move of its own. It bends a walk already under way, sending no `started-moving` (Via a corner). A paused move resumed is its own move walked on, `auto` as it was. `act`'s moves, e.g. `act patrol`, are not yet `auto`, so they end a pose.

## Stuck

A walk fails `stuck` once it has made little headway for `stuckDuration` (0.8s) in all, after `stuckGrace` (`updateStuck`, `NPCs.tsx`).

- Headway is measured over `stuckWindow` (0.1s), not a frame: under `maxSpeed.walkStill` there is still, `shuffleStill` for a shuffle. So a jitter back and forth, e.g. caught on a navmesh vertex, is still.
- Within `circling` of the target, getting no nearer for as long is circling. It fails only whilst another npc stands on the target (`isTargetOccupied`).

**An occupied target.** Someone stood on their target, within their two radii, keeps them off it, and the crowd's separation slides them away. So a walk past `stuckGrace`, within 0.5m of its target on each axis and under 0.2m/s of headway, arrives once `isTargetOccupied` (`blockedAtTarget` in `npc-arrive.ts`). It is tested at most every 0.1s.

**A stall.** Under `stallBelow` (0.1m/s) of headway their idle shows, the move still pending, until it rises over `stallAbove` (0.15m/s), so no stride freezes (`syncStall` in `npc-animation.ts`). Not whilst setting off, within `stuckGrace`.
