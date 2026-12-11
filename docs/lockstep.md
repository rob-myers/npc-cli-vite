# Lockstep

jsh `lockstep` makes a run of the World repeatable, for debugging. Switched on, game time moves in fixed steps, so the same start and the same moves give the same run, step for step. A run can be recorded and replayed, and a replay says where it first differs from its recording. It is off by default and costs nothing whilst off (`packages/cli/src/jsh/world/lockstep.ts`).

## Using it

```sh
lockstep on        # fixed steps of 1/64s game time
lockstep record    # switches it on if off, respawns everyone where they stand, then records
# ... move npcs: jsh `move`, clicks, keys ...
lockstep stop      # optional: a replay ends a recording first
lockstep replay    # as often as you like. `rec` and `play` are short for `record` and `replay`
lockstep save foo  # keeps the last recording as foo
lockstep play foo  # replays foo, which becomes the last recording
lockstep saved     # lists those kept
lockstep remove foo     # forgets foo
lockstep remove latest  # forgets the last recording
lockstep off
```

**The player records poorly.** Only moves are recorded, so their walks replay, but not the rest of what they do: their looks (the pointer, `r`, gaze, arrow keys, right clicks), crouching, running, strafing, the phaser and psi. Drive npcs from jsh whilst recording, and leave the player be, or out of the way.

A replay ends with one of two results:

```
lockstep replay identical over 318 steps, 4 moves
```

```
lockstep replay differs at step 341 (5.33s): kate
kate
                    x         z      angle        vx         vz    want x     want z
  recorded  16.268214  6.091483  -0.168559  0.648416  -1.352611  0.648416  -1.352611
  replayed  16.269150  6.091453  -0.168559  0.644311  -1.354571  0.644311  -1.354571
```

- **Its hud-toast** stays over the bar from its first run until closed: `lockstep`, green whilst on, with a power button (`lockstep on` or `off`) and close (`lockstep off`, then gone). Record and replay from jsh.
- **Ctrl-C** ends `lockstep record` or `lockstep replay` at once, even whilst the World is paused. A replay's npcs still moving stop.
- **A replay plays to the end** of its recording, even once it differs, and says where it first did.
- **To debug a bad case**, record it once, then replay it whilst changing code. A change that alters the run shows as a difference at the step it first takes effect.
- **To check something is repeatable**, replay twice. Both replays should say `identical`.
- The last recording is kept in localStorage (`lockstep:last`), so it outlives a hot reload or a page load. One over 2M characters as JSON (`maxSavedChars`) is kept in memory alone. A replay refuses one recorded on another map.
- `lockstep save {name}` keeps it under `lockstep:saved:{name}` too, e.g. one repro per bug.
- Other jsh records through `lockstepApi` (`record`, `saveAs`), e.g. `debug_walks run 41 record:walk-41` (`docs/sidestep.md`).
- Idle steps are trimmed as a recording stops: all but `leadSecs` (0.25s) before the first change, and all but `tailSecs` (0.5s) after the last. A restart has everyone long stood (see below), so nothing waits on the time since it.
- A move asked for during a replay, e.g. a click, is counted and reported, as it may make the replay differ.

## Fixed steps

`lockstep on` sets `w.gameTime.step` to `1/64`s, or `1/hz` with `lockstep on hz:128`. `hz` must be a power of two.

- **At most one step per frame.** A move's `await` resumes between frames. Two steps in one frame would put its next part a step later than one step per frame would.
- So a slow frame slows the game rather than changing it: 94% speed at 60fps, true speed at 120fps.
- **A power of two** makes every sum of steps exact. `lockstep on` snaps game time to a multiple of the step, so a timer due after exactly `0.5`s fires on the same step from any start.
- On a frame no step is due, `w.gameTime.held()` is true and `World.onTick` runs no tick (`docs/time.md`).
- **Whilst playing, only steps tick the World.** `w.view.forceUpdate` then draws without running an npc tick. Otherwise a door or `enter-room` event, arriving from the physics worker between steps, would run one at a frame's whim.

## Behaviours: worker replies and random numbers

jsh behaviours, e.g. `sidestep` and `separate`, may stay on: a run with both replays exactly. Three things make it so.

- **Worker requests hold game time.** Whilst on, no step runs until a jsh request to the nav worker is answered (`w.gameTime.hold`, in `ask`, `worker.main.ts`). So does a move's check that a door bars its way, between rooms (`requestUnreachable`). Else a click late in a frame set off a step later than its replay. So its answer comes at once in game time, however long it took. It costs a frame or two per request at most. Each run's stalls are logged by `lockstep stop`, each replay and a bare `lockstep`, e.g. `stalls: 97 worker requests held game time for 4 frames, 22ms real, longest 7ms` (`w.gameTime.stalls`).
- **Random numbers are seeded.** `w.gameTime.random()` is `Math.random()` whilst off, and a seeded generator whilst on, started afresh by each run's `restart`. A behaviour draws from it, e.g. sidestep's reaction time.
- **A behaviour's moves are not input.** It marks them `auto: true`, so `lockstep record` leaves them out, and a replay has the behaviour ask them again. Else they would be asked twice. Sidestep's steps aside and back are.

A behaviour must also forget an npc when they respawn, as each run starts with one. Sidestep forgets their home, why it skipped them, and any fall.

A behaviour looking every so often waits whilst no one walks, and looks as the first walk begins. So its looks keep time with the moves, though the idle start is trimmed. Separate's looks and sidestep's bends do.

## Recording

`lockstep record` first restarts everyone where they stand (see below). A move asked meanwhile, e.g. a click whilst paused, is deferred, then asked as recording begins, at step 0 (`deferInput`). Else the restart's second pass would end it. Then it keeps, per step:

- each npc's position, facing, velocity and desired velocity;
- each move asked for between steps, and after which step. A move asked for outside a tick (`w.ticking`) is input: from jsh, a click or a key. Moves the World asks for within a tick are its own, and happen again by themselves.

It keeps each door's open ratio too.

## Replaying

`lockstep replay` restarts everyone as recorded, asks each move after the same step, and compares every step with the recording. It stops at the first difference. It switches lockstep on at the recording's hz, e.g. after a page load.

Recording and replaying start the same way (`restart`):

1. Everyone's moves are ended (`npc.rejectAll`), and they are respawned one by one. One respawned beside another may push them.
2. Each door is set to its recorded open ratio, ending any animation or pending close (`w.door.setRatios`). An auto door left open by the last run would otherwise change the next.
3. After `0.5`s for pushes to play out, steps 1 and 2 again, in place.
4. Each is taken to have stood still `stoodSecs` (10s), as idle npcs mostly have (`last.idleTime`). So no behaviour waits out their settling, e.g. sidestep's `stillSecs`, and runs behave as in play.

## Not covered yet

- **The player's input** besides moves: looks, crouch, gait, strafe, phaser and psi (see Using it).
- **`Math.random()` elsewhere**, e.g. a death's fall, and anything not yet drawing from `w.gameTime.random()`.
- **Behaviours other than sidestep and separate**, e.g. `act patrol`, until their moves are marked `auto`.
- **Seated npcs**, who are not respawned.

Delayed physics worker replies, moving `enter-collider` by a step or two, were tested and leave a walk unchanged.

## Tested

Each recorded once and replayed twice, identical: four round the sofa (2 vs 2), four through the auto door `g0d11` (2 vs 2), four to one point, and 2 vs 2 through each of `g0d16`, `g0d22`, `g0d28`, `g0d30` and `g0d36`, on map `303-only`. With `sidestep on` and `separate --debug`: the sofa four, two walking through two idle npcs, who step aside and back, and 100 npcs across the map, 26 walking through the rest (169 sidesteps, 97 worker requests).
