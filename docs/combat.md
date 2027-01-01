# Combat

One npc fighting another: crouching, holding and aiming the phaser, keeping the gun out of walls and people, and
shooting. The ONLY doc for it. Carrying items and the bar are in `docs/inventory.md`, and deaths in `docs/deaths.md`.

Raising, firing, reloading, drawing, stowing and levelling a gun go through `w.e.act` (`npc-act.ts`), for any npc, so lockstep records them.

- [Crouching](#crouching): the two crouches, the `c` key, dropping for someone ahead, and heights.
- [Holding the phaser](#holding-the-phaser): in hand, raised or not, and what runs each tick.
- [Avoidance](#avoidance): what draws an arm in, and which clip it draws in to.
- [Aiming, sat or lain](#aiming-sat-or-lain).
- [Shooting](#shooting): a shot, its outcome, what a hit does, and [targeting](#targeting).

## Crouching

![crouching: the c key, and dropping for whoever is ahead](combat/crouch-states.svg)

Two crouches: `crouch_half`, a crouch leant forward, the feet level and the hips back, and `crouch_cover`, a full
squat behind cover such as a sofa. Each keeps its knees within 0.2m ahead, inside the navmesh's edge by low cover.
Either is their rest clip (`anim.requestCrouch(level)`: `0` stood, `1` half, `2` full; read as
`anim.crouchLevel`, `anim.crouched`) until they stand or another clip is posed. On the move they stay crouched, in
that crouch's gaits (`docs/npc-strafe.md`): half crouched, long strides, or a sneak to shuffle or sidestep. Half
crouched and `fast`, straight ahead, they run (`crouch_half_run`, 1.2 m/s): the stride's steps quickened, hips further
back, leant a little further. Its box is the stride's, bar 0.01 behind and below. A drop to a full crouch ends the
run. So does a lock-on or held aim, as a half-crouch strafe never runs (`docs/npc-strafe.md`).
Half crouched, the arms are held back with the elbows bent (`armOut`, `foreX` of `halfSneak` and `halfStrafe` in
`gen-clip-keys`). So a hand reaches 0.37m ahead at most, short of where low cover drops them to a full crouch.
Fully crouched on the move, the arms are tucked in too (`crouch_walk`, `crouch_strafe_right`), the hands near the knees.

- **The player's `c`.** Standing, a half crouch. Crouched, a tap stands them, and a long press (its key repeat) toggles
  half and full crouch (`crouchKey`), but not whilst something in front holds them down.
- **Dropping for a passer.** Half crouched, they drop to a full crouch for anyone in the box in front that their lean
  would meet, as jsh `dodgem` finds (`w.npc.lowerFor`, `docs/dodgem.md`), unless dead or lying. Or for a
  wall, jamb or shut door close ahead (`lowerNearWalls`, `passerConfig`). They rise `backSecs` (1.5s) after someone was
  last there, and at once for a wall alone, e.g. turned away: its cast is steady, where passers come and go.
  `w.npc.loweredFor` holds who is down, and when someone was last there.
  - Raised, the arm's last cast says what is ahead instead (`w.guns.wallAhead`), so no ray is added. An obstacle
    counts only if a half-crouched gun cannot clear it, so low cover never holds them down. Lowered, the navmesh is
    cast, and any obstacle counts. So raising by low cover brings them up to a half crouch as the cast lands.
- **Ducking.** An npc over `doorwayDuck.crouchAbove` (1.3) times the height ducks to a full crouch through a doorway.
- **Rising.** From half over `halfCrouchFadeSecs` (0.18s), from full over `fullCrouchRiseSecs` (0.6s). `anim.rising`
  holds whilst the crouch still fades out.
- An npc's menu toggles `hurry`.
- jsh: `pose rob as:crouch_half`, `pose rob as:crouch_cover`, `pose rob as:breathe`.

### Heights

![heights, from the side](combat/heights.svg)

The head's pivot (`anim.headHeight.y`, from `w.npc.headYByPose`) is 1.18m up stood, 0.91m half crouched and 0.73m fully
crouched. The gun at full aim is `gunBelowHead` (0.07m) under it, and a longer one `heldIn` `lower` (0.14m) more: see [What draws it in](#what-draws-it-in). `headHeight.y` eases to a new pose's height over its fade
(`headHeight.goal`), so a raised gun rises with the body.

- **Raised, they stay crouched.** `Guns` skips its stance, and the aim's clips play over the head and arms as on the
  move. The arms are corrected for the crouch's lean (`leanOfUpper`), so the gun is level.
- **Standing up armed** swaps to the `phaser_aim` stance: that is the pop-up.
- **Lowered, crouched or running,** the gun is held up out of the way, flipped (`tucked` in `wieldPose`): a run's swing
  took it 0.8m ahead. Standing up lets it go once risen (`anim.rising`), else the arm ran ahead of the body. jsh `pose`
  may take the arm from it.
- **An obstacle** within reach blocks the gun by its top against the gun's underside (see
  [Walls and obstacles](#walls-and-obstacles)). So most obstacles block only a crouch.

## Holding the phaser

Psi and the gun run together, an arm each (`anim.upperLeft`, `anim.upper`). Whoever carries a gun (`w.e.gunOf`) and stands
has it in their right hand, raised or not (`w.guns.holds`). Sat or lain it shows only whilst raised or reloading. See [Gun kinds](#gun-kinds).

- The gun shows and hides at once, never fading, bar a drop. It stays in hand right through a teleport's fade-out,
  gone only whilst they are faded right out, and back as they fade in.
- Its roll about the forearm undoes whatever twist the forearm has NOT got (`restRoll`), read off the bone. So it
  never turns about its barrel as the arm comes up or down.
- The beam is cut the moment the aim is lowered, and waits for the arm to be all the way up, in `phaser_aim`.
- Stood before an obstacle the swing would meet (`swingHit`: one within reach whose span overlaps the band from the
  hand at rest, `restBelowGun` under the gun, to the gun), the arm goes up and comes down by way of the avoid clip,
  kept in. Lowered, that clip is always the flip. Raising, the `phaser_aim` stance waits for the arm to be up, else its
  own arm swings the gun forward through the obstacle. A raise from rest waits for the first cast, a frame or two, to
  know which way.
- Lowered, their target is kept for the next raise (`Guns.toggle`), whilst the gun stays in hand.
- Aimed, the head looks down the gun, at `UpperAim.at`.
- Stood, a pitch turns the gun's line about the shoulder (`pitchedMuzzle`), so the muzzle stays in reach. The arm then
  reaches less far across the ground (`gunLine`), so it draws in later near someone.
- **Steadied.** Raised, stood or half crouched, the left hand steadies the gun by default (`anim.support`,
  `supportConfig`), sat too if it takes two hands (`gunConfig[kind].hands`). It takes the gun at its kind's
  `supportGrips` point, e.g. the shotgun's pump. Psi raised or an item in that hand keeps it off. `w.guns.steady(npcKey, false)` makes them
  one-handed until set back.
- **Held up.** Lowered and held up out of the way (the flip), fully crouched, the left hand holds the gun too
  (`heldUp`), so a crouched walk's arm swing never reaches a low obstacle ahead. Stood or half crouched, one hand.

### Reloading

- `Guns.reloadClip` gives the clip whilst `reloading` has them, raised or lowered, and `wieldPose` puts it on both arms.
- **Muzzle up:** if it is up as the reload begins, or has no room to level (someone, a shield, or a wall ahead nearer than `reloadConfig.room`), it stays up until the reload is done (`latchReload`, `arm.reloadUp`). The same holds if that happens part way. The right arm keeps the muzzle-up pose. The left plays the clip, and reaches the gun by `support` along `reloadConfig.hand` (`reloadHand`), leaving it only for the belt.
- `wieldPose` sets the clip's time from `reloadOf`, so it takes the gun's `reloadSecs` whatever its length.
- Level, the clip has its own left hand, so the left hand's steadying (`support`) is off.
- None plays hurt or crawling. The reload itself goes on.
- Lain, the muzzle is never kept up, and the way ahead is not waited for. Sat at a table, both arms go past its edge.
- Lowered, the way ahead is cast only whilst reloading.

### Each tick

`Guns.wield` runs for everyone holding one, raised or not, in this order:

1. A one-shot is lowered once it is over, and the left hand steadies it, stood or half crouched, free and without psi.
2. `wieldReach`: whether whom they are on is within their aim. Lain, they roll to point there.
3. `recast`: the arm's rays, for walls, obstacles and whom it meets (armed only, and only once something changed).
4. `wieldBlock`: what draws the arm in (`avoid`), and an obstacle a raise or lower would swing through (`swingHit`).
   Armed, `wieldPoll` checks for someone in the way and shields, every 0.1s for the player and 0.3s for npcs.
   `meetObstacles` reads walls and obstacles off the last cast.
5. `wieldPose`: the right arm's pose, and the left drawn in with it. Then `wieldStance`: the idle they stand in once the arm is up.
6. `wieldFacing`: their facing, at whom or where they lock on. Else a move turns them to its way.
7. `wieldPitch`: the tilt, eased.
8. `wieldAim`: where the arm points, sat or lain, tilted or after the beam, and the muzzle held on the aim's line.
9. `wieldBeam`: the gun in hand, and the beam's lock.

Each step from 4 to 8 returns at once when lowered and at rest, with nothing of its own to let go of. So a phaser merely
carried costs only steps 1, 2, 9 and the checks.

## Avoidance

An arm is drawn in for a wall or closed door within reach, a shield, a target out of sight, an aim too steep, or
someone in the way. Drawn in, it stays so at least `holdSecs` (0.5s), and longer whilst something stays in reach.

Whoever is under the gun is not in its way (`npc.bodyOver`): the top of their head is below its underside
(`gunUnderside`), which is lower if it tilts down. Once drawn in by someone, it needs `gunClear` more to come out.

- Over a crawler, a phaser stays out stood or half crouched. Fully crouched, their head draws it in but their legs do not.
- Someone falling never counts.

### Which clip

![which clip a phaser draws in to, by the skin's muzzleAvoid](combat/which-clip.svg)

A skin's `muzzleAvoid` meta (`npc.muzzleAvoid`) is `flip`, the default, or `tuck`. A `tuck` skin plays its own clip
in place of the flip (`Npc.setAvoidClip`): the draw-in for a wall, a turn or someone close, else the tuck. A swap eases from the
arm as drawn (`anim.reswapUpper`). `mtf-{0..2}` and `chaos-{0..2}` have `tuck`.

- **flip**, `phaser_aim_avoid_out`: the gun up by the shoulder, its muzzle skywards. Any skin's lowered gun held out of the
  way, and fully crouched by an obstacle or shield, as tucked the gun met their thighs. A gun lowered mid-run swaps to it
  folding at the elbow first (`fold`, `foldMix`), else the swap swung the hand out ahead.
  - Its forearm leans 15° out from the original flip's, `phaser_aim_avoid` (`outLean` in `gen-clip-keys phaser_aim`).
    The gun turns 13° at the grip (`gunWrist`, `outWristRad`), its barrel upright from behind.
  - The original's tight fold puts the gun into the upper arm, but it is 7cm narrower. So whilst the flip shows with
    under `outRoomM` (0.15m) of navmesh to their right, or turning far, it plays instead, and is kept until the gun comes out. `wallAtGunSide` probes once a poll, and only
    once they move or turn (`recastMoved`). `setAvoidClip` swaps it in under the same key, giving them their own
    clips when first needed. It still pierces a wall about 4cm, side-on at the navmesh's edge.
- **tuck**, `phaser_aim_tuck`: by an obstacle or shield, a target unseen or an aim too steep, stood or half crouched. Tight at the waist, its
  muzzle still ahead. Stood still, the hips and legs turn with the shoulders (`bladeConfig`). The left hand takes the
  gun too whilst free of psi, a reach or a gesture (`tuckGrip`).
- **draw-in**, `phaser_aim_draw_in`: a `tuck` skin's, for someone close, a wall or door, or a turn (`arm.drawsIn`), in any
  crouch. It draws in only as far as the nearest body or wall ahead needs, at most to the hip: the upper arm back 45°,
  the torso turned 20°.
  - It still aims and fires: it is not drawn in (`arm.hip`, so `isDrawnIn` is false).
  - The left hand steadies it, lowering psi (`hipGrip`). It reaches the gun by IK, so it follows any draw.
  - How far is `upper.draw`, `0` at full aim to `1` at the hip, towards `upper.drawTo`. In, at a steady rate
    (`drawRate`) meeting each poll's goal by the next, or sooner if contact is due: so a walk into someone glides, not
    steps. Out, eased at `upperFadeSecs`. Both arms follow it, so the left arm's own pose is ready when its hand lets
    go of the gun.
  - Each poll sets `drawTo` (`roomAhead`): how far along the gun's line the muzzle may reach before a body
    (`rayNearSeg`), then how far drawn in keeps it there (`drawOf`, by the muzzle's measured `drawAhead`). Bodies are
    led only to the next poll: led further, an approach drew it right in.
  - A wall's room is where the reach's cast hit it (`arm.reach.wallRoom`), less `gunWidth`, along the gun's line.
  - It comes out again only as far as the room with each body widened by `clearM`, ahead or aside, and a wall `clearM`
    further off, so sway never moves it and a line slipping off a body eases out.
  - An obstacle or shield as well draws it right to the hip, rather than swapping to the tuck: one clip, one movement.
  - At the hip its gun is `wieldConfig.hip`, 0 to 0.3m ahead. Should that still meet someone (`arm.hipHit`,
    `hipMeetsNpc`: bodies only, by their shoulders, led only to the next poll), it flips.
    A long gun that would still reach the wall at the hip flips too, e.g. the lightning gun's prongs, 0.11 past the phaser's muzzle: the navmesh keeps them 0.25m from walls. Flipped, it needs `clearM` more room to come down.
- A clip is chosen only whilst raised, or whilst one is being put on. One being let go of keeps its clip, else a swap
  would swing the arm on the way down.
- `phaser_aim_draw_in` is made by `gen-clip-keys phaser_aim` (`drawBack` 45, `drawTwist` 20), with no head keys. It
  adds its torso to the pose's (`upperAddsTorso`), and levels the arms back to its own torso (`upperLevelsArms`). So
  the arm keeps its shape whatever a crouch leans.
- Drawn in part-way, each arm, torso and head sample of `phaser_aim_draw_in` is mixed from `phaser_aim`'s by
  `draw` (`sampleUpper`).

### What draws it in

![what draws an arm in, from above](combat/what-meets.svg)

- **No shot leaves a drawn-in arm** (`isDrawnIn`): `fireAlong`, `arm` at a target and `npcFocus.fire` refuse, so jsh
  `shoot` fails `cannot shoot: blocked by …`, naming what drew it in (`w.guns.blockedBy`). The player is told "gun blocked
  by …". At the hip it may.
- **Their left arm** is drawn in too, hanging as in `phaser_aim_avoid`, else a run's guard puts that fist into the
  wall. Not whilst it has psi or a reach, nor whilst tucked.
- **Raised by a wall** (`armHit`), or lowered stood still, the arm goes by way of `sitArmVia`, as sat at a table
  (`byWall` in `setUpper`). Their stance waits until the arm is up. Else either swings the hand out through the wall.
  A flip folded in (crouched or running) folds back out instead, else its forearm swings out as it comes down.
  An arm the stance holds straight, e.g. `phaser_aim`'s, drops its elbow instead of drawing it back
  (`sitArmVia.straight`).
- **How fast.** Over `drawInSecs` (0.3s). Crouched, or with contact due before the next poll (`npcSoon`), over
  `quickDrawInSecs` (0.12s). By a wall, door or obstacle, over `wallDrawInSecs` (0.11s), as the gun may be in it
  already.
- **Walking at a wall, between polls** (`leadWall`, `tuck` only). The wall the last cast found nears by how far they
  have come since, along its bearing, so each tick works out the draw-in needed with no ray. Led by `wallDrawInSecs`,
  it is followed at once, never eased: eased, the gun reached through the wall first.

| | someone in the way | drawn in is |
| --- | --- | --- |
| stood | found by `armMeetsNpc`, below | the skin's avoid clip ([Which clip](#which-clip)) |
| sat | found by `armMeetsNpc`, below | the skin's avoid clip, the arm's aim giving way as it swaps in |
| lain on their left side | found by `armMeetsNpc` | as sat: the arm is on top (`lieAim`'s `drawIn`) |
| lain otherwise | found by `armMeetsNpc` | rested: still raised, the arm comes down over `lainLowerSecs` with the gun in hand, until clear |

#### Someone in the way

- `armMeetsNpc` looks through their room (`w.npc.near.inReach(key, 0)`), not the crowd's neighbours: those reach only
  `collisionQueryRange` (0.7m), short of the gun's tip.
- Near a door (its "nearby" sensor), it also looks at whoever else is near that door (`w.npc.near.atDoors`), either
  side. An arm can reach through a doorway into the next room.
- It polls every `sampleSecs` (0.1s) for the player and every `npcPollSecs` (0.3s) for anyone else, jittered.
- What can meet someone is their gun at full aim (`gunLine`). Stood, it is a fixed segment in their aim's frame
  (`wieldConfig.gun`, measured off `phaser_aim`): from the elbow to the muzzle, beside their right shoulder. Crouched,
  it is `crouchLean` further ahead (0.24m half, 0.04m full), and at a run `runLean` (0.24m), as is the wall's `reach`. Sat or lain, it is a line
  `reach` long from their right shoulder bone, the way the arm points (`armBearingOf`).
- A gun reaching past the phaser's muzzle lengthens the gun line by as much (`gunExtraOf`, from `kindReach`: none for a
  pistol, 0.05 model units for an smg, 0.11 a lightning gun, 0.125 a shotgun, 0.185 a rifle). So it lengthens the gun
  line, the wall's `reach`, the draw's room and a pointing arm's `gunNear`. One wider than the phaser widens it too
  (`gunWiderOf`), wherever the gun's width counts.
- A longer gun (smg, shotgun, rifle, lightning) is held in from arm's length (`wieldConfig.heldIn`, read by `heldInOf`), whatever the skin. `holdGun` keeps the muzzle
  on the aim's line, so the line is `lower` (0.14m), which bends the elbow and brings the gun about `nearer` (0.15m).
  On the move the elbow keeps its average bend and undoes half the shoulder's sway (`steadyAlong`), else each stride slid the gun
  0.3m along its line. So mid-stride the gun bobs with the body, up to about 0.06m off the line. The red dot stays on it.
  At rest it rises and falls with their breath, by `share` of the shoulder's (`breathBob`, at most 0.02m), else it seems to float. Shots, the red dot and what it meets keep to the line.
  Swapped whilst raised for a gun held otherwise, it eases there over `heldIn.secs` (0.2s, `tickHeldIn`).
  The gun line, wall's `reach`, red dot and shots all follow. A `tuck` skin's draw begins there (`leastDrawOf`), never further out.
- Drawn in part-way, the gun swings out sideways, up to about 0.04m at half drawn. The draw's room allows `drawSwing`
  (0.03m) for it.
- Anyone further from it than its reach and their own is passed over by `|dx|` and `|dz|` first, their bones unread.
- A body standing still is its shoulders' line, `torsoDepth` (0.1m) deep, not as wide whichever way it faces: lower
  down, its arms hang ahead of their joints. It must keep `gunWidth` (0.04m) from the gun's line.
- Anyone moving or turning is a disc (`bodyReach`), as they may swing round before the next poll: `bodyRadius` beyond
  their shoulder joints as last drawn, blocky shoulders standing ~0.2m out. One sat or lain is their own radius round
  their middle. Each must keep `armWidth` (0.1m) from the gun.
- One aiming turns only whilst more than `settledRad` (0.03 rad) off their aim's bearing. Settled, they stand still.
- A body is tested along its path, from where it is to where it will be once the arm could be in: the poll's interval
  plus `drawInSecs` on, at its velocity relative to theirs (`leadSecs`), every `pathStepM` (0.1m), at most `pathSteps`
  (8). Else a runner is past both ends before it draws in.
- Turning to face their aim, look or way, the gun is tested at up to `turnSteps` (4) bearings `turnStepRad` (0.25) apart
  on the way too (`turnBearings`), so a fast turn draws in before it sweeps into someone. What it meets there it
  meets now, so it swaps at the quick pace, as does a swap of the clip under the avoid key (`setAvoidClip`).
- A raised phaser turns them at most `aimTurnRad` (5 rad/s), as a held gun swings no faster: a half turn takes 0.6s.
  It bounds how far the gun sweeps before a cast answers. The leads catch the rest.
- An arm is in the way when the two guns come within `2 * armWidth` (`segsApart`), but only an arm up now, not drawn
  in. So of two that would meet, whoever raised first keeps it, and only the other draws in. One further off than two
  arms' reach is skipped before its gun is found (`raisedArmMeets`).
- **Hysteresis.** Once someone draws it in, they must be `clearM` (0.1m) further off before it comes out (`arm.npcHit`, and `arm.hipHit` for the flip). Else an idle's breathing sways their shoulders across the line, and the arm draws in and out with each breath. A change of crouch starts it afresh (`arm.polledCrouch`), as the gun moves.
- The player gives way to no npc's arm, only to bodies.
- Lain, only a current raycast counts, as a roll leaves the last one stale.

#### Walls and obstacles

- A wall, door or shield is looked for along three rays (`armEnds`): from their middle ahead, and stood, from beside
  them along the gun, and to its outer edge at `reach`. The other two pass either side of a thin wall by a door.
  Stood, the gun is right of their middle, so a jamb meets it before it meets the first ray. Cast from their middle
  instead, the others cut inside a jamb the gun met.
- **Turning** (`gun-turn.ts`), walking or stood, goes by `npc.drawsInOnTurn`, `true` by default. The player goes by
  `w.player.drawsInOnTurn` instead, `false` by default. Either way they turn slower as it draws in (`drawTurnRad`, 2 rad/s).
  - `true`: with over `turnInRad` (0.45, about 25°) left to turn, it is drawn in at once, and no bearing is tested. A
    `tuck` skin goes to the hip, still able to fire, unless a cast or poll finds something too close for that. Any
    other flips. It comes out as the turn ends, not held for `holdSecs`.
  - `false`: only a wall or someone on the way round draws it in. The gun's side is cast at each bearing it sweeps
    through (`turnBearings`), so a wall beside a door counts, though the way they end up facing is clear.
  - A turn begun casts at once, not `sampleSecs` after the last (`hasTurnBegun`).
  - A wall met stays met till the turn ends (`keptWallRoom`). The bearings shift as they turn, so a corner would slip in
    and out between them, and the gun with it.
- The rays end `leadSecs` of their velocity on, so the arm is in before a strafe takes the gun into a wall.
- A closing door draws in any raised arm across it at once (`doorClosing`), whilst still half open. It is judged as the
  reach's cast is, by the lines to `armEnds`, so a door that will be out of reach once shut never draws it in.
- Paused, a cast's answer is applied as it lands (`sync`), as no tick will. So an arm raised before the first unpause
  draws in. The arm is posed at once (`poseNow`), then the gun drawn again from it.
- Stood or crouched, an obstacle blocks too if the gun is within its span, with `gunClear` to spare. Its top is tested
  (`gunClears`) against the gun's underside, `gunDrop` below the gun's line, as the hand and the gun's body hang below it (see
  [Heights](#heights)). A longer gun is held in, so an obstacle over `heldIn.barrelFrom` (0.65m) off meets only its
  barrel, `barrelDrop` (0.04m) below the line: half crouched, a rifle clears a 0.6m table there. Sat or lain, obstacles are ignored, being what they sit or lie at.
- A cast keeps every obstacle within reach, at any height (`arm.reach.obstacles`), and each tick tests them against
  the gun's height now, and the height they are crouching to. So crouching draws in at once, without waiting for the
  next cast, and before the arm drops into a table. A clip swapped mid-draw keeps its pace (`reswapUpper`).
- A ray passes obstacles, as it does doors (`w.e.raycast`'s `obstacles`: `top`, `bottom`, then `dist` to `leave`
  inside its outline, nearest first). The nav worker keeps their edges in its ray grid, beside the walls, bar those
  flat on the floor. One the ray starts inside, e.g. a seat, is inside from `0`. `bottom` is where its skirt ends
  (`obstacleBottom`), as `Obstacles` draws it.
- Aimed at a part more than `pitchMaxRad` (40°) up or down, e.g. someone close and crouched, the arm draws in
  (`steep`) rather than bend.

#### Walking by a wall

`move` draws the right arm in as `phaser_aim_avoid` near a wall, only with a gun in hand, and slows a run at one met
square on (`setNearWall`, `heedWalls`): see Walls in `docs/npc-strafe.md`.

### Pointing arms

jsh `point`, and any upper pose with an avoid clip in `poseConfig.poses` (`point` draws in to `point_avoid`), draws in
by `poseUpper` in `core.ts`. One with none, e.g. `check_wrist`, never does.

- **Someone.** A line from the shoulder bone as drawn, `reach` (0.6m) the way it points, plus `gunNear` (0.18m)
  holding a phaser. Anyone's body or head bone within `bodyNear` (0.3m) of it draws it in (`isNpcAlong`): a crouch
  leans the head out ahead of their middle. Not one `bodyUnder` (0.17m) or more below the arm. Those tested are in their room, or near a door they are near.
  Drawn in for someone, they must be `clearM` (0.1m) further off before it comes out.
- **A wall.** A navmesh ray along the arm (`isWallAlong`), `wallNear` (0.4m) plus the gun.
- **Unseen.** Pointed at someone out of sight, it draws in, pointing where they were last seen.
- Each is polled every 0.1s (`wallPollSecs`), the wall only once they move or the arm turns. Drawn in, it stays so at
  least `holdSecs` (0.5s), drawing in over `drawInSecs` (0.15s).

## Aiming, sat or lain

The arm swings from the pose, which was drawn stood, to point where they aim (`armAimAt`). It eases onto each new
point (`glideArmAt`), and keeps its aim whilst coming down, so a pose drawn stood never swings it up. The head's
turn eases too (`headTurn`), so it glides.

**Sat** (`sitTurn` in `const.npc`):

- The torso's turn is shared evenly by hips, stomach and chest, so no joint twists far. The legs stay put.
- A look turns the head up to `maxRad` (90°) either way. It is kept once let go, until they stand.
- The gun aims from `aimFrom` to `aimTo`, 120° either way. Pointed somewhere it cannot reach, it goes to the limit
  nearer that point, always round the front (`turn.aim`, eased by `tickTurnAim`).
- Whilst an arm aims, the torso keeps still, so it never turns into the gun. Past `aimTorsoFrom` (45°) to their left
  it turns with the gun instead, so the right arm never crosses their chest. The head turns on top of it, but no more
  than 90° on the neck.
- With both hands on the gun, the torso turns right to keep it `gripTorsoFrom` (35°) to its left, by 120° at most. Else the
  left hand falls short, its arm crossing the right.

**Lain** (`lieAim` in `const.npc`, radians off their facing, which is towards their feet):

Only the phaser and pistol may be raised (`w.guns.refusesLain`). Whilst one is raised, no other kind can be chosen.

| pose | aims | head |
| --- | --- | --- |
| `lie`, on their back | -45° to 0°: never to their left, where the arm would lie across them | lifts, or tips back |
| `lie_left` | 20° to 120° | turns |
| `lie_right` | -120° to -20° | turns |

- They roll to the pose that reaches (`lieAimPoseFor`), at most once per `lieRoll.secs`.
- The head lifts or turns towards the point, up to `lieHeadMaxRad` (30°). A look no pose reaches, e.g. behind
  them, rolls them onto their back, where the head tips back towards it.
- Gaze mode points the arm there (`w.guns.pointAt`). With the phaser down, it looks the same way (`anim.lookLain`),
  and the look stays once let go, until they look elsewhere or get up.

## Shooting

![a shot: fire, launch, strike, then what it meets lands as its front passes](combat/shot-flow.svg)

1. **Fire.** The player's Space, jsh `shoot rob`, or `w.guns.fireAlong`. It emits `gun-fired` (`by`).
2. **Launch.** Once the raised gun's muzzle is on target, the beam locks on and a flight leaves the muzzle (`launch`). A shot at someone is given its **outcome** here (`shoot`). Its rooms, doors and the wall beyond come from the red dot's cast if current (`NpcTarget.along`), else from a cast of its own from the muzzle (`castThrough`).
3. **Strike.** Its casts back, each hit and impact is queued at its distance along the line (`strike`, `landAt`).
4. **Fly.** Its front moves on at its gun's speed (`fly`). Each queued hit lands as the front passes it: each npc met emits `npc-shot` (`by`, `npcKey`, `part`, `outcome`) and the outcome takes effect. Past them all, they let go (`letGoAfter`).

### Targeted or not

![targeted, untargeted, and the phaser's tests on arrival, from above](combat/targeted-vs-not.svg)

Whether the red dot pulses on someone as they fire decides the shot.

| | targeted: the dot on someone | untargeted: the dot on a wall, floor or decor |
| --- | --- | --- |
| aimed at | a person and body part (`NpcTarget`, held in the bone's frame) | a point along the aim (`FreeShot`) |
| decided as it fires | that person's outcome | nothing |
| where it lands | on their part as the front arrives, wherever they are | at the point its cast found |
| who else may be hit | whoever is beyond, past a ghost or static outcome; a shotgun's side rays | a shotgun's side rays, or a bounce off a reflecting shield |
| its line | from the muzzle, fixed once it leaves | the same |
| what lies beyond | the red dot's cast, else its own from the muzzle (`castThrough`) | the red dot's cast |

- **The phaser is avoidable**, either way (`gunConfig[kind].avoidable`): no hit is decided ahead. Whoever could reach its line in time is tested as the front reaches them, its target too, so they may dodge it and someone stepping in takes it. Its doors are tested as it gets to them (see A shot travels, under Beam looks).
- **The lightning gun is held**, not fired once: its beam runs from the live muzzle to the live end, the red dot's length.

**Outcomes are yours to decide**: set `w.guns.decide` (see [Deciding outcomes](#deciding-outcomes)). Left unset, the debug badge decides, `hit` by default.

## Outcomes

| outcome | the beam | effect |
| --- | --- | --- |
| `hit` | lands on the part | see [What a hit does](#what-a-hit-does): they recover after |
| `wounded` | lands on the part | a hit that leaves them wounded: see [Wounded](#wounded) |
| `pacified` | lands on the part | a hit that subdues them, pacified by their posture, until released |
| `decked` | lands on the part | knocked over as a kill, alive, up after `rise`: see [Trauma](#trauma) |
| `koed` | lands on the part | knocked over as a kill, alive, out cold until revived |
| `ghost` | passes through them, once they are a stipple | see [Ghost](#ghost) |
| `static` | passes through them, once they are a dot screen | as a ghost: see [Ghost](#ghost) |
| `armour` | lands where aimed, as a hit does | see [Armour](#armour) |
| `kill` | lands on the part | a hit that leaves them dead: see [Kill](#kill) |

### Condition

Every npc has a condition, `npc.anim.condition` (`NpcCondition`). It is read off their state, never stored:

| condition | when |
| --- | --- |
| `dead` | killed (`anim.dead`) |
| `decked` | knocked down alive, up at `attack.downed.until`: a `decked` shot, or a deck (jsh `act rob deck:kate`) |
| `koed` | knocked down alive, out cold until revived (`attack.downed.until` is infinite) |
| `pacified` | put down, alive, in a looped clip until released (`anim.putDown`), e.g. `pacified`, or `collapsed` by hand |
| `wounded` | wounded (`anim.wounded`) |
| `normal` | none of these |

Anyone not dead may be koed: decked, a ko keeps them down until revived (`hitDowned`). Sat with no room to topple, or lain, the decked and koed go limp where they are, held still and slumped in a seat (`holdPose`, `tickSlump`). The decked come round there too. Their menu (`PickMenu`) shows it beside their key unless `normal`. Its revive is offered for any other condition: it gets up the dead and the downed, releases the pacified and heals the wounded (`npc.revive`).

### Wounded

A `wounded` hit flinches and staggers as a `hit` does, then lasts (`anim.setWounded`, `anim.wounded`).

- They stay half crouched, at its own speeds, running in `crouch_half_run`: `requestCrouch` will not stand them, though a full crouch is allowed. Stood again, e.g. off a seat, they crouch once at rest or walking (`tickWounded`).
- They limp: whilst the wound's side's foot bears their weight the gait runs faster (`limp`), so they step off it quickly, leaning over it (`limpLean`). A leg wound limps on its own side, fully, any other on its side by `armLimp` (`limpScale`).
- A hand stays on the wound, on the move too (`npc-clutch.ts`).
- Their head hangs and their chest heaves as they breathe, panting at first and settling over `settleSecs` (`npc-wounded.ts`, `woundConfig`). Written after the mixer and the head's look, so a look still turns the head, lower.
- A wounded arm, if free, is cradled: its hand held forward over the belly, its elbow out, for the other hand to clutch (`cradle`, `woundConfig.cradle`). Hanging, the curl towards the wound swung it into their legs. It is put back each tick even once eased out, so it never sticks.
- Lopsided, so it reads as a wound rather than fatigue: the chest curls towards the wound's side and folds over it (`curl`, `fold`), and that side's arm drops at the shoulder (`shoulderDrop`), by how far off their middle it is (`curlFrom`). A full curl moves the head about 0.29m sideways.
- **Straightening.** They straighten for someone near: out of the sideways curl and most of the hunch, keeping `straightKeeps` of it and their head hung so they still read as wounded, and back `straightBack` against a crouch's own lean (`woundPose.bent`, `rollOf`). In `straightenSecs` (0.15s), curling again over `easeSecs`. Someone near is:
  - within `besideMetres` (0.8m) on the wound's side, now or `besideLeadSecs` (0.5s) on by their velocity, stood, sat or lain;
  - in their `passer` box, before them (jsh `dodgem`);
  - a walker jsh `sidestep` sees on course for them, or one in a sighting of jsh `separate`, each calling `straighten` (`@npc-cli/ui__world/actions`) early enough.
- It is saved with the map (`PersistedNpc.wounded`: the bone, where on it, its way). `npc.revive()` heals them.
- **A robot** (skin `prefix=robot`, `robotic`) is wounded as a machine (`woundConfig.robot`, `poseRobot`). It never crouches, clutches, cradles or breathes. It stands stiff, tilted to the wound, its head stuck drooping and cocked. That side's shoulder sags and its arm hangs limp, out from its side so it clears the body. Every 1.5 to 4s of game time the arm or the head twitches (`w.gameTime.random()`, so `lockstep` repeats it), and some twitches throw sparks from the wound (`w.npcArmour.spark`, `npc-sparked`).

## Deciding outcomes

`w.guns.decide` is a function you set. It is asked for the outcome of each npc a shot meets.

```js
w.guns.decide = ({ by, npcKey, ray, part, kind }) => {
  if (part === "head") return "kill";
  if (npcKey === "kate") return "wounded";
  if (by === "rob" && ray === "side") return "down"; // the other rays of rob's shotgun
  return undefined; // the debug badge decides
};
w.guns.decide = null; // stop deciding
```

![how a shot meets each npc: own, beyond, side and bounce](combat/rays.svg)

- **What it gets**: who fired (`by`), who was met (`npcKey`), the body part met (`part`, e.g. `head`, `null` if aimed at their middle), the gun's kind (`kind`) and how the shot met them (`ray`):

  | `ray` | met by | asked |
  | --- | --- | --- |
  | `own` | the shot's own line, at its target | as the beam locks on, so a `ghost` passes through |
  | `beyond` | the same line, past a target it passed through or beside (`passOn`) | as the beam locks on |
  | `side` | a shotgun's other rays (`spreadOn`) | as they land |
  | `bounce` | a ray off a reflecting shield (`strikeLeg`, `spreadOn`) | as it lands |

- **What it returns**: an outcome, or `undefined` to leave it to the debug badge. A throw is warned and left to the badge.
- **Once per npc per shot.** Each answer is kept for the shot (`outcomeFor`, `arm.met`), so every ray meeting the same npc agrees. Only the first ray to land on them takes the hit (`landRay`). The rest show a ring, and sparks off armour.
- **Kept** in the guns' state, so a hot reload keeps it. A World remount does not: set it again from jsh on boot (`docs/autorun.md`).

**The debug badge** (`w.debug.forceShot`), whilst shown, decides every shot, overriding `decide`, e.g. jsh `trauma`. Its **auto** button beside it (`w.debug.shotAuto`, persisted per World) hands shots back to `decide`, greying the badge, and a press on the badge takes over again. Hidden, the badge decides only what `decide` leaves.

- It is in the gun toast, a hud-toast shown whilst **gun toast** is on under **debug** in the World menu (`w.debug.gunToastShown`, persisted per World). Its "x" turns that off (`w.debug.toggleGunToast`). Its ∞ is infinite ammo (`docs/inventory.md`, Ammo).
- A click cycles it through `hit`, `wounded`, `pacified`, `decked`, `koed`, `ghost`, `static`, `armour` and `kill`. Hiding the toast resets it to `hit`.

## Trauma

jsh `trauma` (`jsh/world/trauma.ts`, in the default profile) decides how a shot hurts whom: it sets `w.guns.decide` from a rule table, who by where.

- **Who**, by their own skin:
  - An SCP (`scp-*`, or prefix `scp`).
  - A robot (prefix `robot`), whatever is remapped onto it, so an android is one.
  - A soldier by their skin's `prefix` (`soldierPrefixes`: `mtf` and `chaos`), or a human with any part remapped from a robot (a cyborg).
  - Else a civilian.
- **Where**: `head`, `helmet` (a headshot on a helmet that stops the gun), else `body`. A helmet is a skin with meta `helmet` showing as their head or its overlay, after any remap (`skin kate head:mtf-0`).
- **Energy guns** (`energyGuns`: `phaser` and `lightning`): a robot shrugs off every other shot as `armour`, and a robot's helmet stops none of them.

  | who | head | helmet | body |
  | --- | --- | --- | --- |
  | scp | hit | armour | hit |
  | soldier | kill | armour | hit |
  | civilian | kill | decked | wounded |
  | robot (energy) | kill | kill | wounded |
  | robot (kinetic) | armour | armour | armour |

- **One npc**: `trauma kate:ghost` ends every shot at kate so, whatever the rules or gun, until `kate:auto`. They must be in the World to set it. It is kept by npc key, so it survives their being removed and spawned again.
- **Springing off**: sat and hit or wounded from behind or a side, they spring off their seat away from the shot, staying low (`sit_spring_off`), turning at most `springConfig.offTurn` (0.6 rad) the way it pushed them. Hit from the front (pushed back past `frontCos`), they stay sat. The hit lands as they come off it (`w.guns.riseOnHit`, `springOff` in `npc-spring-up.ts`), and the wounded crouch after. Others nearby are ignored: the crowd gives way. With nowhere to land, or the player, they stay sat.
- **Getting up**: lain, one a shot leaves alive (`hit`, `wounded`, `armour`) gets up `getUpSecs` (0.5s of game time) later (`w.e.getUp`). Never the player.
- **Decked and out cold**: `decked` and `koed` knock them over as a kill does (`fells`): the same fall, fitted, staggering or toppling off a seat, but alive and held down (`attack.downed`, `tickDowned`). The decked come round `rise` game seconds after they land (by default 3, `w.guns.deckedSecs`, `landDowned`): their eyes flutter half open, then open, then they get up (`comeRound`, `deathConfig.wake`). They sigh a quarter of the way up (`npc-woke`, `tickWoke`). A deck comes round likewise. Both lie with their eyes shut, the koed until revived. A kill whilst down leaves them dead where they lie (`hitDowned`). Killed or knocked down, a raised gun is lowered as they fall, so both arms go with the clip (`w.guns.onHurt`). Got up, it stays lowered.
- Its settings are saved at `/shared/trauma`. A **trauma** option in the player bar's menu turns it on or off (`powerOption`).
- Whilst on, the **trauma** tab of SkipNet's **protocols** window edits them (`trauma-debug.tsx`): each rule's outcome, each npc's own if any, which its × removes, getting up and the decked's `rise`. A change applies at once.
- **Retired settings**: `soldiers:mtf,chaos` and `energy:phaser,lightning`, each a text list in the pane, are now the constants `soldierPrefixes` and `energyGuns` in `trauma.ts`. To bring one back, add it to `TraumaSettings` and `setSettings`.

```sh
trauma                     # on, as trauma on
trauma soldier.head:hit getUp:false
trauma civilian.helmet:hit
trauma rise:5               # the decked lie 5s before getting up
trauma kate:ghost           # every shot at kate
trauma kate:auto            # by the rules again
trauma log                 # its rules, and what it decided since the last reset
trauma reset
trauma off                 # the debug badge decides again
```

## How a shot ends

The beam strikes `fadeSecs / lockRate` after it locks on. jsh `sounds` plays `gun-fired` and `npc-shot`: see `docs/audio.md`.

- **Raised and on target first.** No shot locks on until the muzzle's line passes within `lockRad` of the lock point (`onLine`): only then does `wieldBeam` show the beam and set `beam.next`. The lock is far quicker than the arm, so else a shot would land unseen from a lowered phaser, or off the barrel whilst they still turn. The beam waits too, as the arm follows it: shown early, it would swing round ahead of their turn.
- **Missing them.** A shot whose line, from the muzzle through the dot, meets no part of them has no outcome and sends no `npc-shot`. It passes there, e.g. they moved since it was aimed.
- **Passing them** (a ghost or static, or a miss), it runs on to the wall beyond, within `passMax` metres of them (`shotPast`): the red dot's cast, else its own. Until that returns it runs `passStub` past them. Its line is the muzzle's, as drawn. It meets the floor or ceiling first if it is heading there. It sparks on what stops it, and meeting nothing it runs out (`pastHit`).
- **Whom it meets beyond** (`passOn`): those within reach of its target, in turn along its line, short of that wall, by the box test targeting makes (`npcOnRay`).
  - Each is given an outcome (`ray: "beyond"`). One already a ghost passes it on, kept as they are (`passesThrough`, `service/gun-beam.ts`).
  - The first that is not a ghost stops it, and is landed on (`shot.beyond`).
  - It waits, unseen, until these are found, and every ghost among them is one (`shotWaits`).
- The player hears how a shot of theirs that did not hit ended (`w.hud.say`): `ghost`, `static` or `armour`.
- One lock hits each npc once. Hits are not mirrored over the network.

### Ghost

They become a ghost, and the shot passes through them (`w.npcGhost`, `ghostConfig` in `const.npc`). A `static` shot is the same, but for their look.

One who already looks a ghost (`npc.ghost`: their effect is `ghost`, e.g. jsh `act as:ghost rob`, `fx rob ghost`) is always given `ghost`, whatever decides (`outcomeFor`).

- As the shot locks on (`shoot`, `ghost`), their body becomes a stipple over `inSecs`: up to `ghostConfig.stipple` of their screen pixels dropped, evenly. It is the npc's `stipple` uniform, which leaves their label and outline be.
- `static` makes a dot screen instead, its dots fixed on the screen (`dots`, as `dotScreen` in `extra-fx`). It is the npc's `dotScreen` uniform.
- The shot waits, unseen, until they are a ghost (`isGhosting`), then leaves the muzzle (`leaveNow`) and passes through them, as one aimed beside them would (`shot.through`, `shot.past`): on to whom it meets beyond (`passOn`), else the wall. Fired over meanwhile, it strikes at once and flies on (`strikeFiredOver`). No clip plays, but `npc-shot` is emitted.
- Meanwhile no phaser targets them (`syncTarget`): its dot passes through them to the wall, or whoever is behind.
- They stay so `holdSecs` after it strikes, else `missSecs` after it locked on, then come back over `outSecs`.

### Armour

The shot glances off them (`w.npcArmour`, `armourConfig`).

- A ricochet streak leaves where it landed, mirrored about the face of the part it met, with a spray of sparks off that face. A shot at a part's middle takes the face it enters by.
- They flinch: the struck part, and each bone it hangs from by `falloff` less, is kicked away from the shot about its joint. The hips and legs stay, so the feet do.
  - Each bone is an underdamped spring (`damping`): it peaks at `rad` after `peakSecs`, swings a little past rest and settles.
  - A further hit kicks the springs still moving, so a burst piles up rather than restarting.
- Every burst of one moment is kept, e.g. a shotgun's rays (`NpcArmour.flash`).

### A shot at no one

Fired with no one targeted (`w.guns.fireAlong`), a shot runs straight along the aim. Npcs are ignored by its own line.

- It is a `FreeShot` beam target, a point rather than an npc. The fades are an npc shot's.
- Its end keeps its length along the live aim (`freeEndOf`), as the dot does. So a strafe sweeps it along the wall.
- Once the arm is up, one cast looks along the aim (`castAlong`, over `endsAlong`), from the muzzle's height: stood or crouched `gunY`, sat or lain the tip's. So a crouched shot meets lower obstacles.
- Tilted (`tilt`), it slopes: `y + d·tan(pitch)` at `d` metres along the ground.
- It ends on the first of these:
  - a wall or closed door
  - the floor (tilted down) or the ceiling (`wallHeight`, tilted up)
  - an obstacle it meets at its height (in at a side, or down through its top or up through its underside)
  - a shield it can't pass (which glows)
  - else `alongMax` metres on, a geomorph's width. Its far end may be off the map.
- Struck, it emits `gun-struck` (`by`, `at`, `what`: `wall`, `door`, `floor`, `ceiling`, `obstacle`, `decor`, `shield` or `nothing`).
- A shotgun's other rays, or a bounce, may still meet npcs: see [Gun kinds](#gun-kinds).
- Not fired within `fireSecs`, e.g. drawn in throughout, it is given up.

## What a hit does

Once the beam reaches them and no shield or obstacle stops it, `w.npc.hit` reacts and emits `npc-hit`. A `hit` plays no clip: they flinch alone, the spring flinch with `hitFlinchConfig` (`hitClipFor` gives `null`). A `down` or `kill` plays a clip.

**Obstacles.** The beam's cast runs from the muzzle at full aim to the part (`arm.sight`). Each tick it stops where it first meets one: at its side, or down through its top or up through its underside (`acrossStop`). Nothing within `partDepth` of the part's middle stops it, e.g. a thigh on its seat. Stopped, it never lands.

No pain clip plays: a `pacified` goes straight into its posture's pacified clip, wherever it lands (`hitClipFor`, `hitConfig.pacified`), fading in over `holdFadeSecs`. Stood `pacified`, sat `sit_pacified`, lain `lie_pacified`, dazed with their eyes `half` open.

- A clip played once, e.g. `collapse` by hand, fades in over `hitConfig.fadeInSecs`, so its first jolt reads.
- Put down, their gun is put away at once, raised or not, sat too (`w.guns.onHurt`, `anim.putDown`). Released, it is drawn again, raised if it was (`drawAfterDown`).
- Pacified or collapsed lasts until released: `pose npc-0 as:breathe`, or `as:sit` / `as:lie`.
- Whilst hurt (`anim.hurt`) they can do nothing. A move under way is stopped (it rejects with `hit`), and `move`, `look` and arming are refused.
- A shove (`w.e.move`'s `shove`, e.g. jsh `sidestep`) still moves one pacified, or one collapsed. Collapsed, they scoot back-first in `collapsed_drag` (`anim.dragged`), at `dragConfig.speed`, turning as they go.
- A `pacified` on someone already pacified or collapsed leaves them as they were.
  - On one collapsed, a stood clip never plays (`hitDown`), a head shot's included: they stay down, jolted, a hand on the new wound.
  - A head shot on someone pacified has no effect, nor does the label, or no part.

### Where it lands

A hit reacts to its point and its way (`w.npc.hit`'s `impact`, from `strike`).

- **A stagger.** Shot stood, a `hit` pushes them back along the shot by its gun's `gunForce.stagger` (the pistol 0.25m, the shotgun 0.8m), by the shove's stumble (`staggerFromShot`, `npc-shove.ts`): slid along walls, through doors they may open. A hit mid-stagger adds its push, up to `staggerMost` (0.5m), walked on in the stumble's loop once it ends, never restarting the jolt, so an smg's burst builds. Sat, lain or put down, none.
- **A jolt.** The struck part, and the bones it hangs from, are kicked away from the shot (`flinch` with `hitFlinchConfig`). Whilst pacified or collapsed their springs settle `hold` of the way over, not at rest. Released, they come back.
- **A hand on the wound** (`npc-clutch.ts`, `clutchConfig`). The left hand, or the right for a left-arm wound, reaches for where it landed, held in that bone's frame (`clutch.wound`), by `reachTo`.
  - On the head or torso (`coreParts`) it goes on the front, or the front half of the side towards the hand, whichever is nearer the wound, never the back. A side point within `sideMin` of the shoulder takes the front instead, else the arm folds up. So does a torso wound in its back half: reaching back for the flank wings the elbow up. So a shot in the back is held on the front, and one behind the head at the temple.
  - The face is chosen once a wound (`clutch.face`), else it could flip mid-reach as they move.
  - On a limb, the palm goes on the side of the bone it reaches without crossing the body, leaning to the front, and over a limb lying level (`over`), e.g. a cradled forearm, so the forearms never cut through each other. Holding the other arm, its elbow stays `armSpread` out from their middle.
  - The palm rests `palm` off the surface, the hand's half-thickness, as the forearm lies along it. On the head, met end-on, `palmHead`.
  - It runs last each tick, after the flinch and the stance, so the hand meets the wound where they leave it.
  - It crosses their middle by `cross` at most. A point across the torso, up to just over its top, goes onto the front of the chest's or stomach's box (`bodyPart`). So a wound on the other arm is clutched on the chest beside it.
  - The elbow heads in front of the chest as far as the hand crosses their middle (`elbowWay`, `reachTo`'s `elbowTo`), so the arm crosses in front of the body. A hand on its own side has the elbow out beside them, unless it is raised, e.g. at the temple, which brings the elbow forwards.
  - Only within reach, e.g. not a shin whilst stood. It stays `lingerSecs` after they recover, or are released, unless they move or the arm takes a pose. It eases in and out over `easeSecs`.
- Their body faces `-z` in its bones' frames, turned by `npc.rotation.y`, so ahead is `(-sin, -cos)`. Their group is not turned.

### Kill

A `kill` leaves them dead. Stood, they fall the way the shot pushes, where a body fits, and others may walk over the corpse. See `docs/deaths.md`.

## Targeting

`NpcFocus` (`w.npcFocus`) holds who targets whom. The player's phaser, and any with a laser, shows a laser dot on whom it targets: pulsing whilst on whom it meets (`laser-pulse` in `world.css`). Psi shows no mark.

**The phaser.** Whilst the player's phaser is raised it targets (`w.npcFocus.target`, on its `guns` event). So does one with a laser.

- **Whom it meets** (`syncTarget`): the nearest npc in those rooms its aim's ray meets, from where the gun's line starts behind the muzzle (`aim.back`), so a barrel already in someone still targets them.
- **The cast.** A cast runs along its aim, returning where a shot at no one would land, and the rooms it passes through.
  - Every aim due one is cast in a single worker request (`syncEnds`, over `w.guns.endsAlong` and `w.e.raycasts`).
  - One batch runs at a time, and again only once the muzzle has moved `castMovedM` (1mm), the aim turned or tilted `castTurnedRad`, or a shield changed (`recast`).
  - Its doors are tested where its line crosses each, as they move, with no cast (`doorsMoved`, over `shot-doors.ts`). The one it ends at, open there, is cast through. One it passed through, shut there, ends it there, and the rooms beyond are dropped (`endAtDoor`).
  - So a still aim casts no more, and a frame is asked for only when its end changes: the World may rest.
- **An arm's own casts,** its reach ahead (a wall draws it in) and its sight of whom it is locked on, are queued by every arm each tick and sent as one worker request (`queueCasts`, `flushCasts` in `Guns.recast`). A cast that cannot be sent, e.g. off the map, reads as blocked. A shotgun's spread is cast only as it fires (`fireSpread`), and the shot waits for it (`shotWaits`, `castAlong`).
- **Rays per raised arm.** Each batch is cast only once the last is stale: moved 5cm (`recastMoved`), turned 0.05 rad (`recastTurned`), or a new target or door. At most every `sampleSecs` (0.1s), so a still aim casts none.

  | Cast | Rays | When |
  | --- | --- | --- |
  | Reach, for walls (`armEnds`) | 3 stood, 1 sat or lain | each batch |
  | … the gun's side at each bearing a turn sweeps through | up to +4 | whilst turning, not drawn in for it |
  | Sight of whom it is locked on | 1 | whilst locked on |
  | Aim's targeting cast (`endsAlong`, its own request) | 1 | the muzzle moved 1mm or the aim turned |
  | Shotgun spread (`fireSpread`) | 5, plus a bounce off a reflecting shield each bar the middle | as it fires |
  | A shot at no one (`castAlong`) | 1, plus its bounce | as it fires |

- **The target** is the nearest npc in those rooms, through doors and windows alike, whose parts the live aim's ray meets (`npcOnRay` in `service/aim-target.ts`), short of where the cast stopped, or within `againstM` past it.
  - One it passes over or beside is not targeted, so whoever is behind them may be.
  - It is found each frame on the main thread (`syncTarget`), so a strafe or gaze mode sweeps it. A wall between is never crossed.
- **Height.** The aim's ray (`w.guns.aimRay`) starts at the muzzle, so it follows stand, half crouch and full crouch.
  - jsh `aim rob tilt:down` tilts anyone a detent up or down (`tilt`: `down`, `level`, `up`): −8°, level, +8° (`tiltRad`). The arm pitches to suit, easing over `tiltSecs`, and aims fully along it past `pitchFullRad`. Lowering levels it.
  - The player has no key for it: detents were hard to aim with.
- **The dot.** On someone, the red dot pulses, and is where that ray meets their parts (`placeOn`, the entry's `met`), by the same box test a shot makes (`partOnRay`), each frame. It culls first: missing a cylinder `cullRadius` about them in plan, nothing is tested, else only bones within reach of the ray's heights across them.
  - It is faded when the camera is behind the face of the part's box it lands on (`hitFacing`, `data-behind`). Within `edgeOn` of edge-on it stays as it was, so it doesn't flicker.
- With no one met, a small red dot marks where a shot at no one would land (`placeEnd`), drawn along the live aim. The player's alone. None is drawn where nothing stops it (`what: "nothing"`), e.g. out of a hull window.
- **Aiming.** Raised, a long press of `q` aims in earnest, until a tap of it: the view extends along the gun's line to the first wall or door (a far look), and the cursor is a crosshair. Raised alone, the view keeps the look's own framing. It is suppressed as any far look is, e.g. in follow.aim: see `docs/camera.md`.
- **Firing.** It spends a round, and none leaves an empty gun or one reloading: see Ammo in `docs/inventory.md`. Space fires at once whilst raised, aiming or not (`fire`, from `w.player.pullTrigger`), so a click still picks. Nothing fires whilst paused.
  - It is locked on the part the dot is on by `w.guns.arm`, as every shot is, landing where the dot is. That point is held in the part's bone frame (the target's `local`, read by `targetPoint`), so it moves with them.
  - As it locks on (`shoot`, `meetPart`), the line from the muzzle tip through the dot is tested against each hit region's bone, by the box round what it moves most (`partOnRay` in `gun-beam.ts`). The nearest met is the part hit, and its point: a forearm in the way takes it.
  - Meeting none, it has no outcome, and runs on through the dot to whom it meets beyond, else the wall. Only a shot aimed from the dot is tested: jsh `shoot:kate part:hips` is not.
  - With no one met, it fires along the line ([A shot at no one](#a-shot-at-no-one)), at the dot's end if it was cast along this aim. The phaser stays raised, and so does the targeting. Space with the phaser lowered does nothing. A long press of `q` is a far look: see `docs/camera.md`.
  - Their menu's fire button (`FireButton`) fires as it is pressed, raising the gun first, and on until let go, on touch too. An automatic keeps its own pace. Any other gun fires each `heldShotSecs` (0.5s). It stops once empty.
  - Focus leaving the World ends an autofire (`releaseTrigger`).
- **Anyone may target**, through jsh: `aim rob` raises it and targets, `shoot rob` fires (aiming first if need be; `burst:N` shots `everySecs` apart, by default 3 for an automatic and 7 for a continuous gun; `at:` an npc fails unless a shot meets them, saying what it struck instead), `lower rob` and `stow rob` put it down or away. Each takes several npcs, and naming none means the player, as for `reload`, e.g. `shoot at:kate`. An npc's ends when fired or lowered.
- **Decor** stops a shot, as an obstacle does: a quad, bar a switch or a keycard, e.g. a screen or a box on a table (`stopsShots`). Its box is the cuboid drawn. A shot ending on one reports `what: "decor"` and its `decorKey`, in `gun-struck` too. So a box between hides whoever is behind it from a phaser's target.
- **Aiming at a part.** jsh `aim at:rob kate part:leftarm` targets, and keeps kate aimed at the middle of that part (`w.guns.aimAt`). `at:` a point turns her to it once instead.
  - Each tick she faces it, and her pitch eases to it in place of a detent (`pitchAt`, kept after). It pitches at most `pitchMaxRad` (40°) up or down: a part further, e.g. someone close and crouched, draws her arm in (`steep`) rather than bend it. jsh `aim` still turns her to them and tracks, warning "too steep … step back" (`w.guns.tooSteep`). `shoot` and `pose … as:aim` refuse such a part, exiting non-zero, as a shot would miss.
  - It follows them until killed, a tilt, a cancel or lowering, or until either dies, and firing keeps her targeting. Out of sight, it lets go and draws in, facing where they were last seen, so she strafes, until they are seen again (`w.guns.drawIn`'s `seenAt`) (`docs/perception.md`, Trackers in sight). It pauses with the World. `pose kate as:aim at:rob` and `shoot` aim once instead: let go of once aimed (`aimedRad`, else `aimSecs`).
  - `aim at:rob kate with:hand` (alias `point`) points instead, at an npc or a point, e.g. `point at:$( pick 1 )`, as she walks too, drawn in by a neighbour or a wall.
  - A held aim turns them, not their looks (`w.guns.holdsAim`), so it wins over gaze mode's pointer. It leads a moving target by `aimLeadSecs` (0.2s), as long as the facing takes to ease, so it stays on them.
  - **Lock-on.** With `pick meta.npc as:meta | aim $( playerKey )` running, a follow.aim player's pick locks on, and another moves the lock. Restrict which picks reach `aim` to restrict it, e.g. `pick --long`, or `pick --long --drift` to long-press whilst dragging the camera. A long press of `e` or `f` lets go, as does the hud-toast's orange crosshair, leaving follow.aim or a kill. Out of sight, they strafe, facing where the target was last seen, followed or not. An arrow key lets go too, leaving follow.aim. Locked on, the cursor is a small crosshair, tinted orange.
  - **Point and aim.** Piped `{ npcKey, bodyPart? }` without `at:`, `aim` re-aims at each, writing an error and reading on, e.g. the player at whatever part of an npc is clicked:
    ```sh
    pick meta.npc as:'({ meta: { npcKey, bodyPart }}) => ({ npcKey, bodyPart })' | aim $( playerKey )
    ```
    Outside follow.aim only: in it, the pointer overrides it. A long press of `e` lets go of the aim and levels the gun (`eKey`), the next pick aiming again.
  - Her left hand steadies it, as anyone's does stood or half crouched. Drawn in, it keeps hold, its elbow led forward and down (`supportConfig.elbow`) so the arm crosses in front of her chest.
  - The ray still decides what is met, so a forearm in front takes it.
  - `shoot at:rob kate` aims so, then fires once raised. Drawn in, e.g. by a neighbour, it refuses. A miss fails, e.g. `kate missed rob: struck a wall`.
- **A laser** gives an npc the player's laser dot (`showsDot`): a target icon in their menu (`PickMenu`, joined to "phaser") or "sight" in their speech menu, disabled without a phaser. Or jsh `give laser to:kate` (`take laser from:kate`). Theirs then targets whilst raised, and stays after firing, as the player's does (`w.npcFocus.setLaser`, `lasers`). It is not saved.

## Beam looks

A gun's look is its kind, and its beam's style and colour (`GunLook`, `service/gun-look.ts`).

- Its kind is its item's (`meta.item`). Its style and colour come from its meta, saved with the map: `beam`, `beam-color`, else its kind's style (`gunLooks[kind].style`). A bad value is ignored.
- jsh `give` overrides the beam until the page reloads (`w.guns.setLook`, `lookOf`):
  - `give phaser to:rob beam:lightning color:#4cf`
  - `give phaser to:rob --plain` drops the override.
  - `inventory rob` prints it, with their laser and frequencies.
- With the gun toast shown, the phaser slot's right-click menu does the same for the player: each of gun, beam and color cycles on a press, the menu kept open (`lookMenu` in `WorldHud`).
- Changing a look recasts.
- Each gun and each beam segment carries its own colour (`gunTint`, `beamColor`). Over a pale deck it is drawn as its hue, fully saturated at `gunLook.paleLightness` (`beamRgb`).
- A beam is drawn as one or more segments (`beamSegments`), an instance of the beam mesh apiece. Each carries its style, a seed, and whether its end's ball is lit (`beamLook`).
- A segment is a ribbon facing the camera: a solid core with a halo to its edges, its core at least `minCorePx` across (`beamShaderConfig`).
- Styles (`beamStyles`, `beamLook.x`):
  - `plain`: a pulse, brightest at its head (`pulseBack`).
  - `lightning`: jagged, pinned at both ends, redrawn `jagHz` times a game second.
  - `tesla`: lightning with two thinner forks arcing from the muzzle to either side (`teslaForks`).
  - `static`: straight, its width and brightness flickering along it.
  - `bolts`: dashes racing to the target.
  - `tracer`: a firearm's, a bright dash at its head, the shot's front, a faint trail behind, its ball small (`tracerWidth`, `gunLooks[kind].dash`). Fading, its tail sweeps from the gun first (`tailRate`).
- A kind's style and colour are its own unless its item's meta says otherwise (`gunLooks[kind].style`, `.color`): `tracer` in greys for firearms, `plain` orange for the phaser, `lightning` pale blue. Its trace's width is `gunLooks[kind].width`.
- **A shot travels.** As it locks on, a flight leaves the muzzle (`arm.flight`, `launch`), its front moving at `gunLooks[kind].speed` metres a game second (`fly`). Whom it hits is decided as it fires. Each hit, ring and wall impact lands as the front passes it (`landAt`). Past them all, they let go (`letGoAfter`).
  - It is drawn from where it left to where it struck, fixed whatever the shooter does, clipped to its front and to `gunLooks[kind].trail` metres behind it, its back end fading in (`backSoft`).
  - Firing again mid-flight, the last shot flies on (`arm.earlier`), landing and drawn as it would have been, until its tail reaches its end. So an smg's burst lands in turn however far off (it fires each 0.125s, a shot covering 15m). Whom it met is its own (`flight.met`). A continuous gun's lands at once instead.
  - Every shot's line is cast from the muzzle: its rooms, its doors, and the wall beyond. A shot at someone reuses the red dot's cast along this aim (`NpcTarget.along`), else casts its own (`castThrough` in `shoot`). The cast gives where each room begins (`roomsFrom`, from the worker's `raycast`). Each beam segment fades by them, in sight mode with the rooms: its start's room up to where the first gives way, then its end's (`Flight.rooms`, `roomsOn`). Without them, its shooter's and its target's.
  - An avoidable gun's (`gunConfig[kind].avoidable`, the phaser alone) runs on past its target to the wall beyond. Whoever could be in its way as the front passes them, at `avoidSpeed` and within `avoidReach`, is tested then, its target too (`strikeTested`, `meetTested`): one box test each. So its target may dodge it, and someone walking into it takes it. A ghost or static outcome lets it on. Anyone else stops it there. Its line is cast from the muzzle, keeping the doors along it (`ShotDoors`): one it passed through, shut by the time the front gets there, stops it there (`doorShut`, as the ray cast's `inGap`). The door it stopped at, open by then, has it cast on from the doorway, they keeping hold of their target meanwhile (`extendShot`, `flight.hold`).
  - The lightning gun's beam is held: from the live muzzle to the live target, with no trail. Each repeated shot keeps the length the last reached.

## Gun kinds

Six kinds, each an item: `phaser`, `pistol`, `smg`, `shotgun`, `rifle`, `lightning` (`gunKinds`, `service/gun-model.ts`). Each carries `maxWeapons` guns, one in hand (`docs/inventory.md`, Weapon slots).

| kind | look | hands | fires |
| --- | --- | --- | --- |
| `phaser` | blocky, a lit strip down its side | 1 | one ray |
| `pistol` | a slide over the frame | 1 | one ray |
| `smg` | its long mag forward of the grip | 2 | `bolts`. Held, its fire repeats every `everySecs` (0.125 game seconds) (`startAutofire`, `use-world-player.ts`) |
| `shotgun` | sawn off: a fat barrel over a wooden pump | 2 | 5 rays fanned out about 4° apart, ±8.6° in all (`shotgunRays.angles`). The middle one is the shot. The others go on, each to its own wall (`castSpread`, in `recast`, `arm.spread`), or the floor or ceiling if pitched (`toLevel`). They land too when the middle one passes a ghost |
| `rifle` | a bullpup: the mag behind the grip, a carry handle, a scope if `meta.scope` | 2 | one ray |
| `lightning` | two prongs past a coil ring, an arc lit between their tips | 1 | `lightning`. Continuous: held, it fires every `everySecs` (0.15), each shot spending that many of its 10 seconds and re-aimed, so the beam follows whom it touches. It crackles whilst firing (the `arc` voice, `humWhilst` in jsh `sounds`). An npc's burst keeps its target throughout, as an automatic's does. The bar shows seconds, e.g. `7.4s` |

`gunConfig` in `const.env` gives each its hands, capacity, ammo, fire (`single`, `auto`, `continuous`), `everySecs` and `reloadSecs`. `gunForce` gives how hard its shot lands: `kick` and `shake` (recoil) and `stagger`. `gunLooks` gives its beam style, colour and muzzle flash.

- **Recoil.** Each shot kicks the right forearm up by about its kind's `kick` radians, and shakes it by `shake` for a while (`w.guns.kick`, `anim.kickRecoil`).
  - The shotgun kicks hardest (0.18) and the phaser barely. The lightning gun shakes whilst it fires.
  - The kick is a critically damped spring (`recoilConfig` in `const.npc`), settled in about 0.3s, so an smg's burst climbs and settles once it stops.
  - `tickRecoil` turns the upper arm by `upper` of it and the forearm by the rest, after the arm aims and before the left hand reaches the gun. It puts them back next tick, as `support` does.
  - It is only for show: the red dot and every shot keep to the steady aim (`aimOf`).

- **Every npc a ray meets is shot**, once a shot each, e.g. a shotgun kills two side by side. Each is given its own outcome (`ray: "side"`, see [Deciding outcomes](#deciding-outcomes)).
  - Any ray meeting someone ends on them, its own ring there, glancing off armour too (`spreadOn`, `shotRay`, `arm.spreadHit`).
  - The red dot stays on the shot's own line.
  - A shot at no one whose dot end is already cast skips `castAlong`, bar a shotgun's: its spread is cast with it, else its rays keep its last shot's.
- **The guns** are one instanced mesh, at most `MAX_GUNS` (256) (`gun-model.shader.ts`). Each instance is `maxGunBoxes` (10) unit cubes, each shaped by its kind's box in that slot, read from a uniform table (`min`, `max`, tone, part). A slot its kind leaves empty, or a scope unfitted, collapses to nothing.
  - A box's part colours it: `body` by its kind (`gunColors.kinds`), `dark`, `metal`, `wood`, and `accent` and `emitter` taking the beam's colour whilst raised. A box's colour is worked out per vertex. Its edges are darkened from its cube's own corners.
  - Each kind has a box named `muzzle`: the beam leaves the middle of its front (`muzzleOf`).
- **The hud's gun icon** is its kind projected from the same boxes, fitted on its own, with a light outline round it so thin and dark parts read (`gunIcons`, `gunStowedIcons`, `service/gun-icon.ts`). `gen-gun-icon --png` draws them to a file.
- **The guns modal** (the World menu's debug modals, **guns**) draws every kind lowered and raised, all at one scale, by the World's renderer and the same mesh (`renderGunPreviews`, `service/gun-preview.ts`). Tune a kind's boxes against it.
- **A gun lying about** is its kind's decor svg, side-on in a case. `gen-gun-icon --decor packages/media/src/decor` redraws all but the phaser's, then re-run `gen-decor-sheets`.

### Reflecting shields

A shield with `meta.reflect` bounces a shot off it once (`bounce`, `castLegs`).

- A shot at no one stopped by one casts on from just off the shield, drawn as a segment after the ray it left (`beamSegments`' legs).
- The first npc it meets is shot (`ray: "bounce"`), unless another ray already hit them, with a ring there (`strikeLeg`). It may meet its shooter.
- A shotgun's rays each stop at a shield too, and off a reflecting one each bounces alike (`castSpread`, `arm.spread`, a `{ dist, leg }` per ray). An npc met by both a ray and a bounce takes the ray's.

## Impacts

Where a shot lands, sparks fly out every way and fade, in its beam's colour (`impactNodes`, `impactShaderConfig`).

- **One depth-tested mesh**, so a body in front hides a burst. An impact is drawn `forward` (0.2m) towards the camera along the view ray, which leaves it where it was on screen: sparks on someone are never hidden by them.
- **A muzzle flash** shares the mesh: a star facing the camera at the muzzle as a firearm's shot leaves, a white-hot core and spikes, gone in `muzzleSecs` (`muzzleFlash`, sized by `gunLooks[kind].flash`, none for the phaser or lightning gun). Its shape is its kind's (`flashShapes`), stretched along the barrel: the pistol's star, the smg's turned at random each shot, the shotgun's wide fan, the rifle's long cone. All share `muzzleColor`. Its colour channel's fourth value is its shape.

- They land on someone hit (not a ghost), on a wall or door in the way, and at a free shot's end (`gun-struck`).
- Up to `sparks` (7), each a ray out from where it landed, on its own share of the turn, faster or slower, some not thrown (`sparkSkip`). Each impact is its own by a seed from where it is: its turn, size and life (`varySize`, `varyLife`). Shotgun and rifle sparks are thicker (`gunLooks[kind].spark`). One on someone is larger.
- Only where a shot meets something. One running out into the open, e.g. through a hull window, leaves none (`ShotAlong.hit`, `pastHit`, the phaser's `bare`).
- `w.guns.landed` holds them by game time, pruned in `onTick` and sent only as one lands or fades (`writeImpacts`). They age on game time, so a pause holds them.
- Each takes the room slot of whom it landed on, else of the room it is in along its shot's cast (`Flight.rooms`), else where it is (`roomSlotAt`), and fades with it.
- One landed on a door, where the shot knew it (the door its cast stopped at, an avoidable shot's doors), goes as that door starts to open (`dropImpacts`, on `door-opening`): else its sparks hang in the doorway.

## Rays debug

The debug **overlay** select's **rays** draws each raycast for 2 game seconds (`w.e.showRays`, its look `raysDebug` in `service/rays-overlay.ts`).

- A ray runs from its start, through a disc at each door, window, obstacle or decor edge it crossed, to where it stopped, and ends in an open arrowhead. It is red if a wall stopped it, orange a door, green nothing. It is drawn 10cm off the floor.
- Each caller passes a `key` (e.g. `rob/sight`, `rob/reach0`, `rob/far`, `along`), and its rays replace its last. A key's first part naming an npc, a ray starting within their select ring is drawn from it (`w.rings.radiusOf`), with a larger disc, so their body hides none of it. It also draws the player's frontier: see `docs/camera.md`. A cast asks the worker for `debug` (`JshCli.RaycastDebug`) only whilst it is on.
- It draws with `Debug`'s polylines: one instanced quad per disc, segment or arrowhead, centred on its line. A polyline's `arrow` and `startDisc` give its last point a head and its first a disc of its own size.
- jsh `rays band rob count:3 width:0.3` or `rays fan rob count:5 spread:20` casts from their aim, else their facing, drawn even with the overlay off.

## Files

| file | what |
| --- | --- |
| `ui/world/src/components/gun-shot.ts` | a shot: `shoot` locks on, `strike` lands it. `w.guns.decide` and `outcomeFor` give outcomes, `landRay` lands each ray, `shieldStop` stops one at a shield |
| `ui/world/src/components/Guns.tsx` | `w.guns`: its state, its tick and what it draws. `wield` holds and aims the arm each tick: `wieldBlock`, `wieldPoll` (`armMeetsNpc`, `roomAhead`, `hipMeetsNpc`), `wieldPose` (which clip) |
| `ui/world/src/service/gun-arm.ts` | the arm's pure geometry: the gun's line and tip, the hold, its reach to walls and obstacles, the bearing and lock point (`ArmEntry`) |
| `ui/world/src/service/gun-beam.ts` | where a part is (`bodyPartPoint`), where the beam ends, and a bounce (`reflect`, `Leg`, `legMeets`) |
| `ui/world/src/service/gun-look.ts` | the look, and the segments drawn from it (`beamSegments`, one `SpreadRay` per shotgun ray) |
| `ui/world/src/service/gun-model.ts` | each kind's boxes, muzzle, left-hand grip and colours (`gunColors`). After an edit, re-run `gen-gun-icon --decor` and `gen-decor-sheets` |
| `ui/world/src/service/gun-icon.ts` | the hud's icons, projected from the gun's boxes as it loads. `gen-gun-icon --png` draws them to a file |
| `ui/world/src/service/gun-model.shader.ts` | the guns, one instance per gun shown, shaped from a table of boxes |
| `ui/world/src/service/gun-beam.shader.ts` | the beam and its ball, one instance per beam segment shown |
| `ui/world/src/service/gun-impact.shader.ts` | sparks where shots land, one instance per impact still fading |
| `ui/world/src/service/gun.shader.ts` | what the gun and beam share: the beam's colour, `seenBy` |
| `ui/world/src/components/NPCs.tsx` | `w.npc.hit`, `lowerNearWalls`, `lowerFor` |
| `ui/world/src/components/npc.ts` | `muzzleAvoid`, `setAvoidClip` |
| `ui/world/src/components/use-world-player.ts` | the player's `c` (`crouchKey`) |
| `ui/world/src/components/use-nearby-npcs.ts` | `w.npc.near`: whom an arm is tested against |
| `cli/src/jsh/world/core.ts` | jsh `aim`, `shoot`, `lower`, `stow`, and a pointing arm's draw-in (`poseUpper`, `isNpcAlong`, `isWallAlong`) |
| `ui/world/src/components/npc-animation.ts` | crouching (`requestCrouch`, `crouchLevel`, `rising`), `headHeight`, the upper clips (`setUpper`, `reswapUpper`, `support`), hurt clips (`setHurt`, `hitDown`). The dead are in `docs/deaths.md` |
| `ui/world/src/components/npc-flinch.ts` | a spring per bone a shot kicks, and a hit's held lean (`flinch`, `tickFlinch`) |
| `ui/world/src/components/npc-clutch.ts` | a hand on the wound (`takeClutch`, `tickClutch`) |
| `ui/world/src/components/NpcGhost.tsx` | ghost: a dot screen, `w.npcGhost` |
| `ui/world/src/components/NpcArmour.tsx`, `service/armour.ts` | armour: ricochet and sparks, `w.npcArmour` |
| `ui/world/src/components/NpcFocus.tsx` | who targets whom, `w.npcFocus` |
| `ui/world/src/service/aim-target.ts` | whom a ray meets, and where (`npcOnRay`) |
| `ui/world/src/const.npc.ts` | `poseConfig`, `passerConfig`, `bladeConfig`, `supportConfig`, `hitConfig` (hit clips), `ghostConfig`, `armourConfig`, `flinchConfig`, `hitFlinchConfig`, `clutchConfig` |
| `docs/combat/diagrams.py` | writes `crouch-states`, `heights`, `which-clip` and `what-meets`: run it from that folder |
