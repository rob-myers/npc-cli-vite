# Npc strafing

An npc **strafes** when it moves without turning to face its path: it keeps its facing and its legs
play a blend of four directional gaits. Backing onto a target close behind (`backstep`) is a
separate, simpler rule, covered at the end.

## Turning it on

`w.e.move({ ..., strafe })` in `use-world-events.ts` sets the move's intent on `npc.anim.strafe`:

- `asked` is the move's `strafe`, else `null`. `on` is `asked`, else `always` or an aim:
  `asked ?? (always || face.aim !== null)`.
- **Left to that default (`asked` `null`), it follows mid-move**: `NpcAnimation.tick`
  calls `setStrafe` as `face.aim` or `always` changes, so an npc locking on whilst moving strafes at once and one
  letting go of it turns to their way. A move told `strafe` either way keeps it. Letting go restores the move's own
  `fast` (`hurry`), so they run again.
- Strafing rules out `backwards` and `fast`: one gait blend, never running.
- `turnBeforeMoving` returns at once: they set off without turning.
- The npc tick stops steering `face` by velocity (`face.rate = 0`), so facing holds, unless
  `face.aim` turns them.

jsh: `move rob --strafe to:$( pick 1 )`.

## Facing: `face.aim`

`npc.anim.face.aim: null | { at, rate, untilRest }` is faced whilst set, moving or not: `at` is a
point, tracked, or a world angle (as `rotation.y`). At the top of `NpcAnimation.tick` it sets
`face.target` to that bearing and `face.rate` to `rate`, unless `face.turn`, a timed turn on the spot, is under way — so
turning to it is the usual exponential ease.

- **A look whilst strafing** (`npc.look` when `strafe` and moving) does not stop them or turn them on
  the spot: it sets the aim to the look's angle, `untilRest`, and returns at once. `startIdle` clears an
  `untilRest` aim, so it lasts for the move, and turns them the rest of the way on the spot, since
  they may arrive before the ease lands. Otherwise a look is the usual timed turn on the spot.
- **jsh `watch kate with:rob`** keeps rob facing kate as either moves, until killed.
- An armed npc (`w.guns`, jsh `aim`, the bar's slot `2` for the player) aims at their target every tick, but
  replaces or clears only an aim it set, so a look still turns them. Armed at nobody, it sets no aim,
  so they turn to face their path, the gun still raised.
- Psi sets no aim: the phaser's is the only one.
- **The player strafing** (a double tap of Shift toggles it) gets an aim at `rate` `0` (`keepAim`, set and cleared each tick by
  `w.player.aimAtPointer`), so WASD strafes, armed or not, at a walk. Only whilst standing: a pose sat or lain turns it off
  (`npc-posed`), for good. Only where there is no aim already. Gaze mode, a tap's look and a lock-on take over from it.
- **Any npc may strafe always** (`anim.strafe.always`, the **strafe** badge in their menu's actions): a move left to its default keeps their facing, as aiming does. The player's badge toggles `w.player.strafe` instead.
- **Its mark.** The player has four arrows round their feet whilst strafing, ahead, behind and either side, selected or not. They are blue whilst it is on, and grey when it lasts only until the move keys change (`strafeLatch`). `w.player.syncStrafeMark` sets them, on change alone, as an `over` mark. See Marks in `docs/npc-fx.md`.

Not to be confused with `NpcAnimation.aimAt`, which aims the crowd at a move's target.

## Walls

An npc's body never shows through a wall (see `CLAUDE.md`). Strafing along a wall they face, the run's forward lean takes their head and hands past the navmesh's margin from walls (`wallOutset`).
- `move` casts one navmesh ray (`npc.roomAhead`, by `heedWalls` in `core.ts`) on each held step of `wasd_delta --nav`, `armInNear` deep (`walk` or `run`): far enough on that the arm is in, or they walk, by the wall. A swing ahead reaches furthest, a held gun's muzzle 0.8m running.
  - Strafing, it goes along their facing, leant out towards the side they move by up to `strafeWallSpan`, to their hands. So a corner they run into is seen, and so is a closed door (`openDoorsFilter`). Backing up, they lean back, so none is cast.
  - Else along the way they go, which they turn to face, so a turn towards a wall is seen first. Leant right (`armInLean`), the gun's side.
  - A second ray, `armInSide` long, goes straight out to the right of the way they face, the gun's side. A wall it meets is `"beside"`: a wall alongside, or one a turn swings the arm towards. So is a wall by the gun as they face now whilst the arm is in (`anim.isWallByArm`), so a turn away lets go only once the gun is clear.
- It is not cast in a doorway (`w.e.npcToDoors[key].inside`), whose sides would read as a wall ahead whilst they pass through. But running through one in a strafe, they face its side. `dodgeFrame` finds the room to it from the door's ends, with no ray, from the step which crosses it. Nearer than `strafeGuard.reach`, that step cuts back from the frame, at most 45 degrees off, and they run on. It stays a whole step long, as the crowd slows them within 0.4m of a target. Every doorway is wide enough (0.85m).
- Pressed straight into a wall in a strafe, they stand still, keeping their facing. The blocked step (`meta.look`) lies past the wall, maybe on navmesh, so `move` never walks to it.
- A wall met square on (`roomAhead`'s `square`, from the hit's normal, at least `walkSquare`; never a doorway polygon's own edge, a jamb passed alongside) slows a run (`anim.nearWall` `"ahead"`), else a run's lean puts the head through. From `armInNear.run` it eases down to `maxSpeed.runLeast` at `walkNear`, and within that they walk (`anim.wallStops`, which `anim.fast` heeds). Strafing, they run on at their own pace, then walk within `strafeWalkNear`, `walkNear` by way: its guard's fists reach 0.57m ahead whichever way they run, so 0.4m sideways and none backing. Drawn in, the navmesh's margin is room enough. Clear of it, they run again.
  - Unless, strafing, their step goes on past it, e.g. through a door just off their way, and it is over `slipRoom` off. Not strafing, the ray goes along the step, so mostly through the door already.
  - Unless, strafing past it, nothing within `strafeGuard.reach` along the ray is higher than its `bottom`, as their fists clear it, e.g. a chair and its corners. One walk of `w.e.solidGrid`, on the main thread, made once the navmesh is: walls, doors, windows and obstacles. The **solid grid** overlay (World menu, debug, **overlay**) shows it: walls white, doors green, windows cyan, obstacles red from 1.4m tall, else orange. Below them they reach 0.35m ahead at most.
  - Unless it is a post, e.g. a thin wall between doors (`npc.clearBeside`): two more rays, `postHalf` either side of the hit and `postMargin` past it, both run clear. Then they keep running, the arm drawn in (`"beside"`).
- Any wall that near, `setNearWall` draws their right arm in as `phaser_aim_avoid`, only with a gun in hand (`w.guns.holds`). Without one both arms swing on, piercing the wall slightly, as an arm held still reads as carrying one. `move` sets it for the one npc it moves (`heedWalls`), and `startIdle` clears it once they stop, e.g. let go, killed or no longer the player. Stopped with a wall still within `armInSide` ahead or to their right (`anim.isWallByArm`), it stays in, so their next step does not flick it up. The player's folds at the elbow first (`setUpper`'s `fold`), as a plain fade swings the gun out into the wall. It lets go by a plain fade, as no wall is near by then. Only whilst the arm is free, and it lets go only of what it set. The left arm is not yet drawn in.
- The same ray's room draws in a walk by a wall square ahead (`tickWall`, `anim.lean.wall`, `wallLeanConfig`), else its lean puts their head 0.12m through and its swing a hand 0.26m. Within `room`, an additive clip in step with the walk (`uprightClip`) holds torso and arms just behind `breathe`'s first frame. Let go, it lasts until they are at rest: `breathe` needs none. Only by a wall which stops them (`anim.wall.stops`): their step, slid along the navmesh by `wasd_delta`, ends there. One slipping past, e.g. into a door beside it, ends further on.
- Npcs moving by path are not checked.

## The blend

Four clips, a quarter turn apart clockwise from ahead: `strafeClipKeys` =
`walk`, `strafe_right`, `backwards`, `strafe_left`.

- **Shown together.** Whilst `strafe`, `setPose("walk")` fades all four in (and everything else out),
  with base `weight` `1` for `walk` and `0` for the rest; `strafing` records that the four are on
  show. Any other pose fades them all out as usual. The mixer multiplies each fade by that base
  weight, so fading still works whilst `syncStrafe` moves the weights.
- **Already walking**, `setPose` keeps `walk` as it is rather than restarting it, which would reset its
  phase and fade its weight in from `0` — the feet popping and the body sagging towards the rest pose.
  The other three start at `0` and `syncStrafe` eases them in.
- **Let go mid-move**, the four stay on show whilst `syncStrafe` eases all the weight onto `walk`, then
  `walk` shows alone. `syncGait` may break into a run meanwhile, crossfading as usual.
- **Weighed by heading** (`syncStrafe`, each moving tick). The heading is their velocity relative to
  their facing. The two clips either side of it share the weight linearly, so the four sum to `1`.
  Each weight eases towards its target over `strafeEaseSecs` (all by the same fraction, so the sum
  holds), which stops a turnabout snapping. Below `0.05` m/s the velocity swings about, so the last
  weights are kept.
- **In step.** All four share `walk`'s time scale and phase; `backwards` is offset half a cycle, as
  it is `walk` reversed, so the same foot swings in all four.
- **Paced to the ground.** `gaitStride` is the metres a cycle of each clip covers, measured off the
  planted foot. The shared time scale is the move's pace divided by the blended stride, so the feet
  match the ground whatever the mix.
- **Sped by heading.** `strafeSpeed` is the top speed each way (sideways slower than ahead); the
  blended speed is the agent's `maxSpeed` each tick. `startMoving` sets `strafeSpeed.walk` until the
  first heading.

`startMoving` re-shows the gait (`setPose` forced) when a move starts strafing; one that stops eases
out as above.

**Crouched** (`anim.crouchLevel`), the four are `crouch_half_walk`, `crouch_half_strafe_right`, `crouch_half_backwards`
and `crouch_half_strafe_left`, or the full crouch's `crouch_walk` and so on (`anim.gaitKeys`). Each has its own
`gaitStride` and `strafeSpeed`. A plain move plays the first (or the third, backing away), paced by its stride, and
never runs, bar a half crouch's run. Half crouched, ahead and back are `crouch_half_stride` and `crouch_half_stride_backwards`: long alternating
steps. The sneak's (`crouch_half_walk`…), which keeps the left foot ahead, is for a shuffle, or a move asking `sneak`
(jsh `move --sneak`), as a sidestep's does (`anim.sneak`, set per move). Whilst `fast`, half crouched and straight
ahead, not strafing or sneaking (`anim.halfRuns`), the stride breaks into `crouch_half_run` as the standing walk does
into `run`, at `maxSpeed.crouchRun` (1.2 m/s). A full crouch, or a wall close ahead, ends it. A half-crouch strafe never runs:
not whilst locked on, nor in the strafe latched after the gun is lowered, until the move keys change. `hurry`
is kept, so it runs again once the strafe ends. Crouched they shuffle too (`isShuffle`), in
the crouch's gaits at `maxSpeed.crouchShuffle`. Crouching or standing mid-move swaps the gaits at once (`requestCrouch`
calls `showGait`). `moveClipFadedIn`, which holds up arrival until the gait has faded in, counts every gait
(`gaitClipKeys`): crouched moves once never arrived, ending `stuck`.

The arm overlays (`setUpper`, e.g. `phaser_aim` on the right, `psi` on the left) are unaffected: they blend an arm and the head
from whatever the mixer wrote.

## The clips

`strafe_left` and `strafe_right` are in `packages/media/src/blockbench/current/current.bbmodel`.
They were not keyed by hand but **solved from a foot plan**, so a planted foot never slides:

- Timing as `walk`: a 1 s cycle; the right foot swings over `0.05`–`0.45`, the left over
  `0.55`–`0.95` (duty `0.6`). `strafe_left`: the right foot tucks in, then the left steps out.
- A planted foot moves in a straight line at constant speed relative to the body. The swinging foot
  follows a Hermite curve leaving and landing at that speed, lifted by `sin²` (no vertical jolt).
- Feet never come closer than they stand at rest, so they do not clip.
- The hips follow a smooth curve (low Fourier harmonics) fitted just under what the planted legs,
  slightly bent, can reach. The rig's hips are off-centre, so it bobs once per cycle.
- Each leg's hip, knee and foot angles are then solved exactly against the rig's bone lengths, feet
  kept flat, and keyed at 24 samples a cycle. The torso and arms stay upright.
- A leg has two solutions, its knee bent either way. The solver keeps the knee bent forwards (negative),
  else a long reach can settle on the other and carry it on from frame to frame.
- `strafe_right` is `strafe_left` mirrored (left and right bones swapped, `y`/`z` rotations negated)
  and offset half a cycle, so the right foot still swings first.

Stride `0.6` model units per cycle, i.e. `0.48` m in game at `npcScale` `0.8`. `gaitStride`'s strafe
entries (`0.41`) date from `npcScale` `0.7`, so need re-measuring. Change the clips and they must be too.

**The run set** is `run_ahead`, `run_strafe_right`, `run_backwards` and `run_strafe_left`, each `run`'s
`0.752` s. All four hold the arms in a guard, fists before the chest, bobbing a little with the hips. A run
not strafing is `run`, whose arms swing.

- `run_ahead` is the older `run`, with guard arms. It is the pose whilst run-strafing. Let go, it crossfades to `run`, whose stride is longer (`docs/blockbench.md`, The run).

- `run_strafe_left` is solved the same way, on `run`'s timing: each foot planted `7/24` of a cycle, the
  right lifting at `19/24`, with flight between. Stride `1.0` model units (`0.8` m).
  - The swinging foot leaves and lands at `0.3` of the planted feet's speed (`--tangent`). At full speed a
    long swing overshoots out of reach.
  - In flight the hips may rise as high as a leg hanging straight.
  - Its torso is `run`'s.
- `run_strafe_right` is its mirror, as above.
- `run_backwards` is a backpedal, solved the same way with `--axis back`: each foot in line with its hip, planted
  feet travelling forwards. Short quick steps: stride `1.25` model units (`1.0` m), each foot planted `0.45` of a
  cycle, so a little flight. The right foot lifts at `0.3458`, so that, offset half a cycle in the blend, its stance
  is centred on the strafes'.
  - Backing up, a swinging foot far ahead or behind holds the hips down too, else it lifts off out of reach.
  - Its torso was `run`'s reversed in time, then the hips and stomach tipped back `23°` and `12°`, the
    head `23°` down to stay level. The solve keeps them.

**Regenerating** — `scripts/src/bins/gen-strafe-keys.ts` does the solve, reading the leg bones from
`current.gltf`. Its flags are the plan's parameters (`--stride --duty --lift --tangent --soft --harmonics --gap --bob`),
and the clip's (`--name --length --swing --upper --axis`). It prints the keyframes as JSON, or with
`--blockbench` a snippet to paste into Blockbench's console (or run via its MCP `risky_eval`).
- The snippet keys `--name`'s legs and hips, and regenerates its `right` mirror (not with `--axis back`).
- `--bob` scales the hips' rise and fall about their lowest point. The run strafes and backpedal keep `0.5` and `0.3`, so they bob
  as little as `run_ahead`, about `0.037` model units. At `1` they bobbed two and three times as much, with longer flight.
- It keeps the torso and arms, unless `--upper` names a clip to take them from. Then the guard arms must be keyed
  again: each arm bone's rotation, a fixed pose plus the hips' bob, by hand in Blockbench's console.

**The shuffle set** is a short move's subtle steps, the gait of a walk from rest under 0.25m (`docs/navcat.md`, Short moves): `shuffle_step`,
`shuffle_step_right`, `shuffle_step_back` and `shuffle_step_left`. `syncStrafe` blends them by heading as it does the
strafes, paced by their actual speed, which the crowd eases to nothing. `startShuffle` weighs them by the target's
heading from the first step.

- Small steps (`0.12` m a cycle), a low lift, little bob, each `0.8` s. They key the legs and `skeleton-root` alone.
- Their pace is `maxSpeed.shuffle` (`0.25` m/s). Within twice their radius of the target the crowd scales speed by
  the distance, which `arriveScale` undoes to its root, as for an `exact` walk, so they ease in yet arrive. A shuffle is still for stuck
  detection only below `maxSpeed.shuffleStill`, a walker below `walkStill`, each over `time.stuckWindow`.
- Above the hips, the clip they rest in plays on (`restUpper`: that clip's upper tracks, `upperOf`), from where it was.
  The shuffle ends in step with it, so the arms never jump, whatever they rest in: `breathe`, `idle`, `pacified`...
- `shuffle_step_back` is solved with `--axis back`, the right foot lifting at `0.1`. Duty `0.7`, so reversed it puts the
  same foot in the air half a cycle on, as `syncStrafe` plays the backward clip.
- `shuffle_step` is `shuffle_step_back` reversed in time.
- `shuffle_step_left` is solved with `--axis side`, the right foot lifting at `0.6`, and `shuffle_step_right` is its mirror.

Then export `current.gltf`.
```sh
node scripts/src/bins/gen-strafe-keys.ts --stride 0.6 --harmonics 2 --blockbench | pbcopy
node scripts/src/bins/gen-strafe-keys.ts --name run_strafe_left --length 0.75188 --swing 0.7917 \
  --duty 0.2917 --stride 1.0 --lift 0.2 --tangent 0.3 --bob 0.5 --blockbench | pbcopy
node scripts/src/bins/gen-strafe-keys.ts --axis back --name run_backwards --length 0.75188 --swing 0.3458 \
  --stride 1.25 --duty 0.45 --lift 0.12 --tangent 0.5 --bob 0.3 --blockbench | pbcopy
node scripts/src/bins/gen-strafe-keys.ts --axis back --name shuffle_step_back --length 0.8 --swing 0.1 \
  --stride 0.15 --duty 0.7 --lift 0.04 --tangent 0.5 --bob 0.3 --soft 0.999 --blockbench | pbcopy
node scripts/src/bins/gen-strafe-keys.ts --axis side --name shuffle_step_left --length 0.8 --swing 0.6 \
  --stride 0.15 --duty 0.7 --lift 0.04 --tangent 0.5 --bob 0.3 --soft 0.999 --blockbench | pbcopy
```

## `backstep`

Separate from strafing: with `w.e.move({ ..., backstep: true })` (jsh `move --backstep`), a target
within `npcConfig.dist.backStep` and more than `npcConfig.angle.backStep` from their facing is
**backed onto** (`backwards`) rather than turned to — see `isBackStep`. Off by default. An explicit
`backwards` wins, and strafing wins over both. For `wasd_delta rob | move rob --backstep`, holding
`s` then backs up instead of turning round again and again.

## Where

- `components/npc-animation.ts` — `setPose`, `setStrafe`, `syncStrafe`, `startMoving`, `face.aim`
- `components/npc.ts` — `look`, which aims instead whilst strafing
- `components/use-world-events.ts` — `w.e.move`
- `components/npc-geometry.ts` — `isBackStep`
- `components/NPCs.tsx` — `turnBeforeMoving`, the tick's facing, `moveClipFadedIn`
- `components/Guns.tsx` — `wieldFacing` (in `wield`), which sets or withholds an armed npc's aim
- `const.npc.ts` — `gaitStride`, `strafeSpeed`, `strafeEaseSecs`, `npcConfig.{angle,dist}.backStep`
- `packages/cli/src/jsh/world/core.ts` — `move --strafe --backstep`
