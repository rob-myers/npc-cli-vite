# Lockstep

jsh `lockstep` makes a run of the World repeatable, for debugging and demos. Switched on, game time moves in fixed steps, so the same start and the same input give the same run, step for step. A run can be recorded and replayed, and a replay says where it first differs from its recording. A recording keeps its stage, so it replays on any World, e.g. from a SkipNet article in prod. It is off by default and costs nothing whilst off (`packages/cli/src/jsh/world/lockstep.ts`, `service/lockstep-store.ts`).

## Using it

```sh
lockstep on        # fixed steps of 1/64s game time
lockstep rec       # switches it on if off, keeps the stage, respawns everyone where they stand, then records
lockstep rec foo   # the same, saved as foo too once stopped
# ... move npcs: jsh `move`, clicks, keys; the player as they like ...
lockstep stop      # optional: a replay ends a recording first
lockstep play      # the latest recording, as often as you like. `record` and `replay` are long for `rec` and `play`
lockstep play foo  # foo, leaving the latest be
lockstep save foo  # keeps the latest as foo
lockstep saved     # lists them all, and where each is kept
lockstep remove foo     # forgets foo
lockstep remove latest  # forgets the latest
lockstep off
```

**Every npc's actions record too**, the player's included: looks, crouching, running, strafing, the gun (raise, fire, reload, draw, stow, level), psi, drops, and door presses. See Npc actions.

A replay ends with one of two results:

```
lockstep replay identical over 318 steps, 4 moves
```

```
lockstep replay differs at step 341 (5.33s): kate
kate
                  x       z    angle      vx       vz  want x   want z
  recorded  16.2682  6.0915  -0.1686  0.6484  -1.3526  0.6484  -1.3526
  replayed  16.2692  6.0915  -0.1686  0.6443  -1.3546  0.6443  -1.3546
  differ: x, vx, vz, want x, want z
```

One too small to show at first says when it does: `differs at step 194 (3.03s), by over 0.0001 at step 257 (4.02s): rob`.

- **The WorldMenu's "lockstep" modal** (debug, modals) lists every recording, shows one's npcs, stage and timeline, copies its play line, and removes it. It also shows the recording as jsh lines, `wSleep`s between (`service/lockstep-script.ts`). Run, they play roughly alike: the stage's items, ammo and doors are not set.
- **Its hud-toast** stays over the bar from its first run until closed: `lockstep`, green whilst on, with a power button (`lockstep on` or `off`) and close (`lockstep off`, then gone). Record and replay from jsh.
- **Ctrl-C** ends `lockstep record` or `lockstep replay` at once, even whilst the World is paused. A replay's npcs still moving stop.
- **A replay plays to the end** of its recording, even once it differs, and says where it first did.
- **To debug a bad case**, record it once, then replay it whilst changing code. A change that alters the run shows as a difference at the step it first takes effect.
- **To check something is repeatable**, replay twice. Both replays should say `identical`.
- See Where recordings are kept.
- Idle steps are trimmed as a recording stops: all but `leadSecs` (0.25s) before the first change, and all but `tailSecs` (0.5s) after the last. A restart has everyone long stood (see below), so nothing waits on the time since it.
- Live input during a replay: see Live input during a replay.

## Fixed steps

`lockstep on` sets `w.gameTime.step` to `1/64`s, or `1/hz` with `lockstep on hz:128`. `hz` must be a power of two.

- **At most one step per frame.** A move's `await` resumes between frames. Two steps in one frame would put its next part a step later than one step per frame would.
- So a slow frame slows the game rather than changing it: 94% speed at 60fps, true speed at 120fps.
- **A power of two** makes every sum of steps exact. `lockstep on` snaps game time to a multiple of the step, so a timer due after exactly `0.5`s fires on the same step from any start.
- On a frame no step is due, `w.gameTime.held()` is true and `World.onTick` runs no tick (`docs/time.md`).
- **Whilst playing, only steps tick the World.** `w.view.forceUpdate` then draws without running an npc tick. Otherwise a door or `enter-room` event, arriving from the physics worker between steps, would run one at a frame's whim.

## Behaviours: worker replies and random numbers

jsh behaviours, e.g. `sidestep` and `separate`, may stay on: a run with both replays exactly. Three things make it so.

- **Worker requests hold game time.** Whilst on, no step runs until a jsh request to the nav worker is answered (`w.gameTime.hold`, in `ask`, `worker.main.ts`). So does a move's check that a door bars its way, between rooms (`requestUnreachable`), and any raycast (`w.e.raycast`, `raycasts`), e.g. for where to stand beside a chair. Else a click late in a frame set off a step later than its replay. So its answer comes at once in game time, however long it took. A stall of up to two steps is caught up on after, a step a frame, so short ones do not slow the game. Each run's stalls are logged by `lockstep stop`, each replay and a bare `lockstep`, e.g. `stalls: 97 worker requests held game time for 4 frames, 22ms real, longest 7ms` (`w.gameTime.stalls`).
- **Physics replies land before the next step.** Each tick's positions are followed by a ping, and game time holds till its pong (`w.physics.settle`), so box hits and colliders come on the same step every run. A fresh map's worker answers later than a warm one's. It has cost no frames so far.
- **Random numbers are seeded.** `w.gameTime.random()` is `Math.random()` whilst off, and a seeded generator whilst on, started afresh by each run's `restart`. A behaviour draws from it, e.g. sidestep's reaction time.
- **A behaviour's moves are not input.** It marks them `auto: true`, so `lockstep record` leaves them out, and a replay has the behaviour ask them again. Else they would be asked twice. Sidestep's steps aside and back are.

A behaviour must also forget an npc when they respawn, as each run starts with one. Sidestep forgets their home, why it skipped them, and any fall.

A behaviour looking every so often waits whilst no one walks, and looks as the first walk begins. So its looks keep time with the moves, though the idle start is trimmed. Separate's looks and sidestep's bends do.

## Recording

`lockstep rec` first keeps the stage (`w.e.mapState()`): the map's saved state, as `w.e.persistNpcs` and `persistDecor` write it, and what its npcs carry. It applies it at once, so its npcs are made afresh as a replay makes them: else what they were doing lingers, e.g. a head turn, or a gun arm's poll time. Then it restarts everyone where they stand (see below). A move or action asked meanwhile is deferred, then asked as recording begins, at step 0 (`deferInput`). Else the restart's second pass would end it.

**Whilst the World is paused**, `rec` records at once, skipping the `0.5`s for pushes to play out. It refuses, saying why, if anyone is moving, turning, fading or touching another, or a door is moving (`unsettled`). An action asked whilst paused is recorded and shows at once. A move is recorded at once, and sets off on unpausing, after those actions (`late`). A redraw whilst paused is no step, and moves no one in the crowd.

It keeps, per step:

- each npc's position, facing, velocity and desired velocity;
- each move asked for between steps, and after which step. A move asked for outside a tick (`w.ticking`) is input: from jsh, a click or a key. Moves the World asks for within a tick are its own, and happen again by themselves. Those with a `src` other than `move`, e.g. the walk up to a chair before sitting (`moveOntoDoable`), a stagger before a fall (`withDeath`), or bystanders making way (`makeWayFor`, `clearOffBody`), are recorded with it. The lockstep modal's timeline shows them, no count of moves includes them, and a replay skips them, as the World asks them again. One set off by an unrecorded `act` is not repeated;
- each of the player's actions, and after which step;
- the player's per-tick input whenever it changes.

It keeps each door's open ratio too.

## Npc actions

Whatever an npc does, or has done to the World, goes through `w.e.act(npcKey, action)` (`npc-act.ts`, `JshCli.NpcAction`): the player's controls once interpreted, the hud's gun menu, PickMenu's toggles, door presses (by no one, `null`, when keyless), and jsh commands (`look`, `shoot`, `reload`, `wield`, `stow`, `lower`, `psi`, `drop`, `open`, `close`, `lock`, `unlock`). `act` asks `w.e.actHook`, then applies it (`w.e.applyAct`).

- **A recording keeps each action asked outside a tick and not `auto`**, on a recorded npc or by no one, with its npc and step. A replay asks it again after the same step.
- **A clip shown whole is an action too** (`pose`), e.g. jsh `pose rob as:lean_wall`. A lean's own step to the wall is `auto`: a replay's lean takes it again.
- **Looks are any npc's** (`npc-look.ts`, `npc.looking`): a base kept till ended, e.g. gaze mode's pointer, and one over it, timed or till replaced, e.g. a tap's. Applied each tick by posture: sat or lain they turn their head. jsh `look` turns once (`at:pointer` is the pointer's point now): ongoing looks are `watch`'s.
- **The player's controls are bindings.** Gaze mode and the arrow keys give the player's npc looks. The camera's frontier, the far look and the cursor stay with `w.player`.
- **Per-tick input is sampled.** Looks at the pointer, `aimAtPointer` and `syncRun` read the move keys held and the pointer's floor point, whilst any npc looks at it. `w.player.syncInput()` reads them once a tick (`JshCli.PlayerSample`), and `w.player.inputHook` may replace them. A recording keeps each change. A replay sets it in the microtask after step N, before tick N+1 reads it.
- **Look keys keep their heading.** The view's heading is taken as an arrow key goes down, so a held one keeps it if the view turns.
- **The far look isn't recorded.** It moves only the view.

## Replaying

`lockstep play` sets the stage, restarts everyone as recorded, asks each move and action after the same step, and compares every step with the recording. It plays to the end, saying where it first differed. It switches lockstep on at the recording's hz, e.g. after a page load.

**The stage.** A recording on another map changes map first, as jsh `level` does. The stage is then applied (`w.e.applyMapState`), npcs not in the recording going with it. **What it replaces is lost**, so first save it by hand: `level save foo`, then `level load foo` after (`docs/jsh-commands.md`, Saving a level). It holds each gun's rounds and the spares carried, so check the gun is loaded before recording a shot. An older recording, without a stage, needs the same npcs present. Infinite ammo, the player's strafe and the shot debug badge are set as when recording began too, and stay so after. On **auto**, jsh `trauma`'s rules decide shots, and those are not recorded.

Recording and replaying start the same way (`restart`):

1. Everyone's moves are ended (`npc.rejectAll`), and they are respawned one by one. One respawned beside another may push them.
2. Each door is set to its recorded open ratio, ending any animation or pending close (`w.door.setRatios`). An auto door left open by the last run would otherwise change the next.
3. After `0.5`s for pushes to play out, steps 1 and 2 again, in place.
4. Everyone's clips and mixer clock are rewound, seated too (`anim.rewind`). Staged whilst paused, each respawn ticks them by `0.01`s, off the steps, and blends then differ in their last digits.
5. Whoever leaned on a wall leans on it again (`start`'s `wallRest`), as their respawn let it go.
6. Each is taken to have stood still `stoodSecs` (10s), as idle npcs mostly have (`last.idleTime`). So no behaviour waits out their settling, e.g. sidestep's `stillSecs`, and runs behave as in play.

## Live input during a replay

- **Live move keys leave the player's body alone** (`w.player.driven`), till they take over. Else one held by a wall draws in their arm, which is no move.
- **Whilst its stage is set**, moves, actions and the player's keys are dropped. Else a move key pressed then would carry a pose into the run.
- **The player may take over, once confirmed.** Their first live move or action is dropped, and a hud-toast asks `take over player?`. Until then their live input is dropped and counted, and the replay drives them. Confirmed, the replay skips their recorded moves, actions and input from then on, and no longer compares them. A demo mostly about others then plays on round the player.
- **A change of player ends it**, and a recording too, which is saved up to there. The bar says so.
- **A live move for another recorded npc is dropped**, e.g. from jsh. One for an npc not recorded goes through.
- The report counts each, and says when the player was taken over. For debugging, leave the player be.
- The lockstep hud-toast's close (`lockstep off`) stops a replay at any time.

## Where recordings are kept

One format everywhere: gzipped JSON, so Finder or `gunzip` opens a public one. It holds the map, hz, start, doors, stage, npcs, moves, actions, samples and stalls as they are, then:

- **`hashes`**: 16 bits per step, as base64, of everyone's exact fields. A replay compares these, so any difference shows, bit for bit. One missed by chance (1 in 65536) shows a step later. Once the player is taken over, fields are compared instead, without theirs.
- **`changes`**: by npc, `step`, the steps they changed at, from 1, and `fields`: `x`, `z`, `angle` and so on at each. They only say who differed and how. Each is rounded to a whole number of `fieldUnit`s (0.0001).

`step` and `fields` are kept as changes: the first as it is, then each less the one before. `x`, `z` and `angle` are so twice over, as they change steadily. Summed they are exact, being whole numbers. E.g. where rob was:

```sh
gunzip -c packages/app/public/lockstep/foo.json.gz |
  jq -c 'def sums: [foreach .[] as $d (0; . + ($d // 0))]; .changes.rob.fields.x | sums | sums | map(. / 10000)'
```

- **The latest** is always IndexedDB's (database `lockstep`, store `recordings`, key `last`).
- **A named one** is `packages/app/public/lockstep/{name}.json.gz` in DEV, written through the dev server (`vite-plugin-saved-files.ts`, `POST /api/lockstep/file/{name}`). `--db` keeps it in IndexedDB instead, to test that. In prod a named one goes to IndexedDB (`saved:{name}`).
- **Listing**: IndexedDB's, then public ones, from `GET /api/lockstep` in DEV, else the build's `lockstep/index.json`.
- **Playing a name** looks in IndexedDB first, then the public folder.
- **Saving a name** to the public folder drops IndexedDB's of that name, which would be played instead.
- Levels are kept the same way, through the same store (`service/saved-files.ts`): see `docs/jsh-commands.md`, Saving a level.
- Other jsh records through `lockstepApi` (`record`, `saveAs`), e.g. `debug_walks run 41 record:walk-41` (`docs/sidestep.md`).

## Not covered yet

- **An action asked in a pause mid-walk**, e.g. lowering the gun: its redraw is an extra tick of their body, so a replay's facing may differ from there. One asked whilst all are still, e.g. as a paused recording starts, replays exactly, bar a look with a gun raised, whose turn may differ slightly.
- **A trimmed start.** The idle steps cut from the front put idle clips and random draws out of step, so a replay differs slightly, e.g. in an aim. A first move or action within `leadSecs` trims nothing, and replays exactly.
- **`Math.random()` elsewhere**, i.e. anything not yet drawing from `w.gameTime.random()`. A death's fall does.
- **Behaviours other than sidestep and separate**, e.g. `act patrol`, until their moves are marked `auto`.
- **Seated npcs** are staged seated, and their moves and actions recorded, but they are not respawned or compared.
- **jsh aiming**: `aim`, and `shoot … at:`'s aim, track by sight in jsh and are not actions. Only the shots are.
- **A play button in the modal**, e.g. through a World event jsh listens for.

Delayed physics worker replies, moving `enter-collider` by a step or two, were tested and leave a walk unchanged.

## Tested

Each recorded once and replayed twice, identical: four round the sofa (2 vs 2), four through the auto door `g0d11` (2 vs 2), four to one point, and 2 vs 2 through each of `g0d16`, `g0d22`, `g0d28`, `g0d30` and `g0d36`, on map `303-only`. With `sidestep on` and `separate --debug`: the sofa four, two walking through two idle npcs, who step aside and back, and 100 npcs across the map, 26 walking through the rest (169 sidesteps, 97 worker requests).
