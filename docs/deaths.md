# Deaths

What happens when an npc is killed: how they fall and where, how a corpse lies and is walked over, and how they get
up again. The ONLY doc for it. The shot that kills them is in `docs/combat.md`.

![the life of a kill](deaths/life-of-a-kill.svg)

| file | what |
| --- | --- |
| `ui/world/src/components/npc-fall.ts` | falling over and getting up, for the dead and the knocked down alike: fitting a fall (`fitDeath`, `fallOf`), staggering (`withDeath`), making way (`inTheWay`), falling and lying (`startFall`, `tickFall`, `rebindFall`), getting up (`startRise`, `finishRise`, `tickSettle`) |
| `ui/world/src/components/lie-floor.ts` | where a body may lie: floor in their room, an open doorway or the room beyond, clear of obstacles (`lieRoom`, `nearBlockers`, `hullBlocker`) |
| `ui/world/src/components/Falls.tsx` | the **low npcs** overlay, and `w.debug.falls.fit` |
| `ui/world/src/components/npc-death.ts` | the dead restored, e.g. from a save (`restoreDead`) |
| `ui/world/src/components/npc-animation.ts` | `setHurt`, which starts a death or a get-up, `holdStill`, and the state: `fall` (`fall.rising` whilst getting up), `settle`, `staggering` |
| `ui/world/src/service/corpse-body.ts` | a corpse's body: its hull and sensor (`addCorpseCollider`, `postCorpseCollider`), `bodyCrosses`, `upRamp` |
| `ui/world/src/components/npc-over-body.ts` | feet over a corpse (`tickOverBody`), its jolt, `removeCorpseCollider` |
| `ui/world/src/components/use-world-events.ts` | `w.e.takeHit` (a stagger, then the hit, then making way), `makeWayFor`, saving the dead (`persistNpcs`) |
| `ui/world/src/const.npc.ts` | `deathConfig`, `corpseConfig`, `stepFlinchConfig` |

## Which death, at a glance

Robots take the `robot_*` twin of a clip where one exists (`deathConfig.robotDie`, `robotDead`). Crouched counts as stood.

```mermaid
flowchart TD
  shot([killed by a shot along dir]) --> posture{posture}
  posture -->|stood or crouched| here
  posture -->|sat| push
  posture -->|lain| lain[lie_pacified at once, held where they lie]

  here{"falls here, clear of everyone?<br/>die_back if shot from in front, else die_forward,<br/>at each turn: then mirror, then tucked"}
  here -->|yes| fall[falls, slid and turned as fitted]
  here -->|no| sideHere{"die_side fits,<br/>the side pushed to?"}
  sideHere -->|yes| fall
  sideHere -->|no| stagger{"a spot within staggerBy<br/>along the shot where one fits?"}
  stagger -->|behind them| walk[stumbles back there] --> fall
  stagger -->|ahead| fall
  stagger -->|none| dead{"fits clear of the dead,<br/>the living making way?"}
  dead -->|yes| fall
  dead -->|no| anyone{"fits clear of no one?"}
  anyone -->|yes| fall
  anyone -->|no| collapse[die_collapse where they stand]

  push{"seatPushOf:<br/>the push's biggest share"}
  push -->|back| back{"seatFallSpot:<br/>floor past the seat's back,<br/>the body fits?"}
  back -->|yes| sitBack[sit_die_back over the seat]
  back -->|no| knock{"room behind to stand?<br/>knockBack"}
  knock -->|yes| crouch[sit_knock_back into a crouch] --> here
  knock -->|no| slouch[slouched back in the seat,<br/>against a wall behind if near]
  push -->|forward| fwd{"seatForwardSpot fits?"}
  fwd -->|yes| sitFwd[sit_die_forward off the seat]
  fwd -->|no| ahead{"no one, nor a seat,<br/>close in front?"}
  ahead -->|yes| slumpFwd[slumped forward in the seat]
  ahead -->|no| slouch
  push -->|side| side{"seatSideSpot fits,<br/>never back towards the shooter?"}
  side -->|yes| sitSide[sit_die_side off the seat,<br/>mirrored if pushed right]
  side -->|no| beside{"no one, nor a seat,<br/>close that side?"}
  beside -->|yes| slumpSide[slumped to that side in the seat]
  beside -->|no| slouch
```

- **Fits** means the fall's footprint lies clear of walls, windows, shut doors they may not open (`doorPassable`) and obstacles, its middle on floor, its head never through a chair or table (`bodyFits`, `headsClear`). The head is its crown, `footprint.crown` up the head from its bone, sampled every tenth of the fall's second half, before which it is above any top (`footprint.headAt`, measured at load). It may not reach into a top, `headRadius` round it, as thick as its `meta.h` says, nor pass from above one to below. A topple back off a seat is checked by its own clip, slid as it plays (`seatHeadsClear`). Off a seat, its own seat counts too.
- **Carried back.** Shot stood, the shot's momentum carries the fall back along it first: `fellPush.least`, else its gun's
  push (`gunForce.stagger`) times `scale`, e.g. 0.35m for a phaser, 1.2m for a shotgun. Its way must be clear of walls and
  people and the fall fit there, else less (`shares`), else none (`fitPushed`). It is the fall's slide, eased in as they fall.
- **Clear of everyone** is tried first, then of the dead alone (the living make way, `makeWayFor`), then of no one.
- **Turns** tried for a stood fall: along the shot, then their own facing, then `fitTurns` about the shot. Never back towards the shooter.
- **A stagger** goes only where a fall fits. Behind them they stumble there first; ahead, the fall slides them there under its stumble.
- **Off a seat** they slide just clear of it (`offSeat`), the slide eased in once they tip (`sitSlide`). Only the one topple the push picks is tried.
- **Knocked back off a seat** they are crouched, so the stood path fits their fall, starting from as low as the crouch (`fromCrouch`).
- **Already dead**, a shot only jolts them: never sprung off a seat, nor knocked back.
- Every fall lands as a stood death's does, so it gets up by that death's get-up (`deathConfig.getUp`).

## Killed

A `kill` holds them still once its clip ends (`anim.dead`, `holdStill`).

- Stood, they fall dead the way the shot pushes, held on its last frame (`deathConfig.die`, by the shot's way in their
  own frame).
  - Shot from in front, `die_back`: onto their back, arms a little out, the head about 1m behind where they stood.
  - Else `die_forward`: reaching to catch themselves, onto their front, the head about 1m ahead.
  - Limp, `die_brain_dead` instead of `die_back`, along the same path: no recoil, the arms trailing (`deathConfig.limp`, `HitImpact.limp`). The mask's old host, shoved whilst wearing the `brain_dead` clips (`docs/scp-attacks.md`).
  - A robot (skin `prefix=robot`) powers down instead, along the same path: `robot_die_back` or `robot_die_forward` (`deathConfig.robotDie`). So it is fitted, and keeps clear of others, as the clip it replaces. It ends lying as that clip does.
- Deaths played by hand, by `npc.kill(clip)` (`deathConfig.byHand`, with the way each falls). Never fitted to a shot, but fitted to the floor: the clip or its mirror, turned as little as will do, so the body lies clear of walls (`fitByHand`). The living make way, as for a shot:
  - `die_side`: knees crumpling, then onto their side, legs folded.
- Each death plays mirrored half the time (`mirroredClips`, made at load: see Mirrored clips in `docs/blockbench.md`),
  at a random rate within `deathConfig.dieRate`. The hurt clock runs at that rate too, so the fall's turn and hold keep
  pace.
- Falling straight off a seat the way the shot pushes, with no turn (toppled back off it, or back after a knock back), a body may also lie under chairs and tables (`meta.chair`, `meta.table`), each part below its top all through the fall.
- Killed whilst sinking to the floor, `die_collapse` (`deathConfig.sinkDie`): the knees go, and they fold where they stand, the head lolled.
- Stood with no room to fall back or forward along the shot, they fall on a side (`deathConfig.sideDie`, `die_side` or its mirror): the one the shot pushes them to, either if pushed nearly straight (`sidePush`). Only then do they stagger.
- Each fitted fall has a twin with its arms drawn in, a narrower body (`deathConfig.tucked`, e.g. `die_back_tucked`). It is tried after the fall's own, at each turn. `die_side_tucked` also lies on the floor, not propped on its arms.
- Sat or lain, a kill wherever it lands puts them straight into `deathConfig.dead`'s pose for it: no pain clip leads there.
- **No slump onto anyone.** Dead in a seat, they topple off it along the shot where the body fits. Else they slump the way it pushed them only if no one sat or stood is close that way, else they slouch back.
- Sat, lain or already collapsed, their pose freezes (`deathConfig.dead`, paused at `deadSecs`), at once if it is where the kill put them. Sat, a kill is a flinch, a hold, then a topple or a slump. The jolt along the shot, damped so it never swings back (`killFlinchConfig`), is held `slump.holdSecs`.
- **Toppling off a seat**, only ever the one way the shot pushes them most, in their own frame (`seatPushOf`): back, forward or a side. No room that way, they slump instead. Back or forward, they turn along the shot at most `sitShotTurn`.
  - Pushed back, `sit_die_back` or its mirror (`seatFallSpot`), landing as `die_back`, under chairs and tables too.
  - Pushed forward, `sit_die_forward` or its mirror (`seatForwardSpot`), landing as `die_forward`.
  - Pushed to a side, `sit_die_side` (`seatSideSpot`): the mirror to their right. It lands as `die_side`, never back towards the shooter.
  - A robot topples by `robot_sit_die_back`, `_forward` or `_side` (`deathConfig.robotDie`).
  - Each slides off as it falls, just clear of the seat (`offSeat`): the seat's edge that way (`seatEdge`, cast across the obstacle they sit on), plus how far the lying body reaches back towards it (`reachBack`, off its footprint), plus `sitClear`. Back over a seat, `sitSlide.back.further` more.
  - The slide waits till they tip: it eases in over `sitSlide.over` of the clip from `sitSlide.from` (`fall.begin`, `fall.over`). Back over a seat, sooner and quicker (`sitSlide.back`), as it goes further. Back over a seat, they drop from its height only once slid off it (`sitSlide.back.drop`), so their legs clear its back. Their turn along the shot starts at once, done as the slide is, so they twist as they tip, not after leaving the seat. Their height eases from the seat's to the floor, but never lets the body below where its clip comes to rest (`floorLift`, by the clip's lowest point measured at load, `footprint.lifts`).
  - The body is fitted from there (`bodyFits`), its own seat counting, and the strip it slides through must hold no corpse. They leave the seat, so it is free, their height eased from the seat's to the floor. They get up as that death's landing does.
- Pushed back with room behind the seat to stand but not to fall flat, they are knocked back off it into a half crouch (`knockBack`, `sit_knock_back`), carried there without turning, along the shot within `sitShotTurn` of straight back, on to a wall within `springConfig.knockBy`. Against the wall, if they could only fall on a side there but could fall back short of it, they stop short. Killed, they look hurt as they go (hunched, a hand to the wound). Then they fall from it as a stood death is fitted. The death starts where its hips are as low as the crouch (`deathConfig.fromCrouch`), so they never rise, the fall's turn and slide eased from there (`fall.begin`).
- **No topple fits:** they slump the way the shot pushed them, if no one sat or stood, nor another seat or doable, is within `slump.room` (0.8m) that way, within 45° (`roomTowards` in `npc-slump.ts`, `deathConfig.slump`). A seat counts though empty: someone may sit there later. Forwards, the head hung onto the chest (`slump.forward`). Forwards or back, they lean a touch to a side with room, at random if both have, else not at all. To a side, leaning over it, the head further, barely bent forwards, so it never reaches over anyone in front (`slump.side`). Either way their hips slide back a little, so they take up less room ahead. A robot holds `robot_sit_pacified`.
- **Slouched back** is the fallback: pushed back, or with someone close the way they were pushed. The seat stays taken: no one can walk there. A wall within reach behind (cast as the jolt is held), the shot slams them back against it at once (`slump.kick`, `slump.wall`), their whole body slid back on the seat (`skeleton-root`) until their back meets it, never further than the seat goes behind them (`onSeat`), a window counting as a wall, their legs coming up off its front. Nearer, they recline less instead: the pelvis tipped back under them and the back rounded over it, the head dropped forwards, leaning only a little, and only to a side with room, so neighbours on a sofa never meet (`slump.back`). Their hips stay put: the thighs hang from the root, so sliding the hips would push the torso into them.
- Each death's amounts (the back, the head, the lean, the legs, how unevenly the knees part) vary by up to `vary` (25%), drawn from `w.gameTime.random()`, so a `lockstep` replay repeats them.
- Eyes shut, no breath, no hand on the wound, no lean.
- The gun in hand is let go of once they have fallen (`w.guns.letGo`): it lands on the floor just past their hand, its barrel along their forearm (`deathConfig.letGoBy`, `w.e.dropItem` with `at` and `lie`, kept as the decor's `meta.lie`). A holstered one stays holstered.
- A shove does not move them, nor a drag. A shot only jolts them.
- Their label and bubble sit as a lain npc's, eased down as they fall (`labelYShiftForClip`).
- `npc-hurt` carries `dead`. `npc.kill()` kills them at once, as a chest shot from in front would (`w.e.takeHit`).
  An npc's menu (`PickMenu`) has an **actions** menu. Its **dead** badge kills them or revives them. **revive** revives them or heals the wounded. Held, it respawns them where they are, whatever their condition.

## Falling

- Falling, they leave the crowd (`startFall`: their agent goes, their physics body stays).
- Each tick the npc moves as far as the clip has carried their hips, and their root goes back as far (`tickFall`,
  `carry`). So their shadow and corpse are where their body is.
- Their hips near the floor (`fellHipsY`), it emits `npc-fell`, for its thud (`docs/audio.md`).
- A fitted fall slides them by its leeway as they fall (`startFall`'s `fitted`). One played by hand needs `lieWidth` either
  side: a wall or obstacle nearer slides them off it (`roomToLie`).
- The turn and any slide are done by `fitBy` of the clip, before their body reaches out into a wall.
- A corpse's physics body goes where it lies, so a doorway it lies in is not clear and its door stays open.
- A new mesh, e.g. the glTF refetched, moves a corpse's fall onto its hips (`rebindFall`), else it would jump.

## Where a body falls

![what fitDeath tries, in order](deaths/fit-ladder.svg)

A fall must fit (`fitDeath`).

- **Its body on the floor.** Each fall clip's body is measured at load, as a corpse's would be, as it starts, midway and
  as it ends (`w.npc.footprints`, `footprintsOf`, `deathConfig.footprintAt`). Turned and placed, each part's corners and
  middle must lie on floor (`bodyFits`, `hullBlocker`). That is in their room, an open door's doorway or the room beyond it,
  past the navmesh's edge too, never in a wall or obstacle. It is scaled by the npc's `widthScale`, its heights by `heightScale`.
- **Leeway.** Short of that, the fall slips back up to `fallSlack.back`, and either side up to `fallSlack.across`. The
  least slip is tried first.
- **No one in their room in that strip**, as long as the body reaches (`reachOf`) and `othersWidth` either side, nor
  any corpse's hull across it (`stripClear`, `bodyCrosses`). So bodies may overlap a little.
- **Worked out once.** A kill's clip and fall are found once for the shot (`anim.deathOf`) and carried on its impact (`HitImpact.death`) to `setHurt`. A clip set by hand is fitted there instead (`fallOf`).
- **The order tried.** The shot's way alone, turned to fall along the shot (`alongShot`) and then by each of
  `fitTurns`, never back towards the shooter. The shot's line is first turned up to `fallJitter` at random, mostly a
  little (cubed), so the dead do not lie aligned.
- **Staggering.** If none fits, stood, they look for a spot that does along the shot, give or take 45°, within
  `staggerBy` (`fitDeath`, its `stagger`), with no one on the way there.
  - Behind them, they walk back to it, then fall, the fall fitted afresh where they stop (`withDeath`, from `w.e.takeHit`, which the phaser calls). Further hits are ignored
    meanwhile (`anim.staggering`), and a move that stops them short has them fall where they are.
  - Ahead of them, the fall slides them there instead, hidden by `die_forward`'s stumble (`startFall`'s `slide`).
- **Over the living.** If no spot will do, they fall clear of corpses alone, over the living, who make way: flat, then on
  a side. Else clear of walls alone, onto whoever is there.
- **Walls all round.** They collapse where they stand (`hitConfig.sink`), held on its last frame. They then have no
  corpse body to step over.
- **Shot together.** A shot's fall is reserved where it will lie as soon as it is worked out (`anim.landing`), before
  it begins. So others felled by the same shot, e.g. a shotgun's spread, fall clear of it.
- **Seen.** The **low npcs** overlay (World menu, debug, **overlay**) draws each lying body's hull, and a fall's three
  fitted bodies dashed, each at its height. `w.debug.falls.fit(npcKey, dir)` gives the fall a shot would take.
- **Making way.** Whoever living stands where a body will lie steps out of its strip, quickly, to the nearer side
  (`anim.inTheWay`, `w.e.makeWayFor`), far enough that it passes beside them, the player too. Those by the same doors count
  (`atDoors`), so a body falling across a doorway clears whoever stands beyond it.
  One who cannot move, e.g. hard pinned or hurt, stays put. One sat or lain at a doable is never in the way, so stays put too.

## Walking over a corpse

Others step over a fallen corpse, or onto it (`npc-over-body.ts`, `corpseConfig`).

- **Its body.** Once its die clip is held, a corpse keeps where it lies (`fall.body`, `service/corpse-body.ts`). One lying by no fall keeps it in `anim.lying` instead, e.g. shoved into a portal, with no sensor: whoever walks over them is told by hand (`overBody.on`).
  - To step over someone out of physics, both are needed: their hull, `npc.anim.lying = bodyOf(npc)`, and the walker's `overBody.on.add(npc.key)` for the walk, deleted after. `on` only names whose hulls to read (`lyingOf`), so either alone does nothing.
  - E.g. scp-106 walking in over its victim: `fallIn` and `haulIn` in `npc-portal.ts`.
  - Its footprint `hull` is a convex hull of its parts' boxes, head to shins, arms included.
  - Each part keeps its own hull and height (`parts`), so the gaps between limbs are floor. A foot samples the body `fill`
    about it too, so a narrow gap, e.g. between the legs, holds it up rather than dropping it in.
  - The head is no higher than the highest other part, since the big head would have them stand high on it.
  - A part's height ramps up over `ramp` from its hull's edge (`upRamp`).
- **Its sensor.** A rect round the hull, `margin` wider, so a striding foot lifts before it lands, is posted to the physics worker as `corpse-{npcKey}`
  (`postCorpseCollider`).
  - Its `enter-collider` and `exit-collider` carry `meta.corpse`, and fill a walker's `overBody.on`.
  - A sensor made round someone still reports them entering, e.g. on a page load (`stepWithin` in the physics worker).
    Anyone not walking is lifted onto it at once, so it shows whilst paused (`liftOverBody`).
  - It goes when they are revived or removed (`removeCorpseCollider`). Its exits come from the worker
    (`exitWithin`), but whoever was on it is let off at once.
  - A physics rebuild loses it, so `w.npc.syncCorpseColliders` posts each again.
- **Items on the floor** are stepped over the same way: each is a rigid box body (`boxBody`, no `sink`) with a sensor `item-{decorKey}`, made and removed with it by `Decor` (`itemBodies`). Its colliders carry `meta.item`, filling `overBody.items`. It never jolts.
- **Feet.** Whilst `on` holds a corpse, each foot lifts so its sole's heel, middle and toe clear the parts under them
  by `clear` (`footLift`), standing on `give` of a part's height, as a body gives underfoot. A lift eases up at `lift` and
  down at `settle`. A swinging foot also samples its toe `lookAhead` ahead, so it is up before the body: a planted one
  stays put. The bodies under them are found once a tick, and a part or body's box is tested before its hull. Stood still, a
  foot keeps its last sample while its sole stays within 1cm over the same bodies (`sampled`). Out of sight
  (`npc.hidden`), each body is a uniform cuboid, its box at its highest part's height (`overCuboids`, `docs/frame-cost.md`).
  - The leg is solved side on to lift its ankle straight up (`legTurns`), from the leg as posed, its knee bent forward
    and the foot kept level. Their hips stay. Each joint's turn eases towards its solve (`legEase`), at most `legTurnRate`
    a second: a nearly straight leg needs a large turn for a small lift, so its solve leaps from frame to frame.
  - Their root rises towards the lower foot's lift, eased (`riseEase`) and at most `speed` either way, so with both feet on it they stand on it. Walking, it rises at least far enough that the higher foot's knee reaches the rest (`legReach`): stepping on, the leading leg never goes through the body. It also rises at least `stepRise` (half) of the higher foot's lift, so the body steps up onto it and down off it, the head bobbing. Stood still, it stays at the lower foot's, so no foot hangs in the air, and sinks at most `stoodDrop` whilst a foot is
    still on it, so feet shuffling into place never bob them. Stopping on a body, the stance (`docs/npc-stance.md`) is
    taken from the pose without the lift, else it is held and lifted again.
    Running, one foot at most is down, so it rises towards the higher instead, and they rise over it.
  - Fully crouched it rises towards the higher too, since a squat's knee bends no further. The lower foot reaches
    down.
  - Their label rises with their root (`npc.syncLabelLift`).
  - It runs after the stance, before the flinch, writing over what the pose left and putting it back next tick.
- **A jolt.** A foot planted on a body, as its pose has it, after not, jolts the corpse by its nearest part
  (`flinch` with `stepFlinchConfig`, pushed down). It emits `corpse-stepped`, for a soft tread (`docs/audio.md`).

## Getting up

`npc.revive()`, or `pose npc-0 as:breathe`, is `setHurt(null)`. Fallen, they get up first, by `deathConfig.getUp` of
the clip they fell by, e.g. `get_up_back` (`startRise`). Its first frame is the death's last. Those played by hand have their own: `get_up_side` off their side. A robot reboots: `robot_get_up_back` or `robot_get_up_forward`, standing at its feet.

- Their fall goes on, rising (`fall.rising`): `tickFall` holds their root back as it lay, and the npc follows their
  hips as when falling, the root going back by as much. So their body never jumps, and their label and shadow stay
  over it. Their label rises over the whole clip.
- Whoever stands over them stumbles off first (`w.e.makeWayFor`, by the shove's `stumbleOff`), the player too. Their
  get-up waits on its first frame till all are off (`hurt.rate` 0). Whoever cannot be shoved, e.g. sat, stays put.
  Getting up off their back, they stand up to 0.4m beyond their feet (`riseBack`), so anyone standing there is moved aside too.
- Their get-up's head path crossing a chair or table top (`riseHeads`, measured at load as falls' are), they move along
  their body, nearest first either way, to where it does not, on the navmesh (`riseFrom`). Moved over `riseScoot.from`,
  they scoot there lying first, by `lie_scoot_back`, else from a side fall by `lie_scoot_side` (`riseScoot.byRise`), lying
  as they do, arms in, so nothing swings round: their body moves only as each cycle's push does, feet first the clip
  backwards (`scootOf`, `scootShare`, `deathConfig.riseScoot`). Meanwhile the get-up waits on its first frame (`fall.scoot`),
  then fades in. Nearer, they ease onto the navmesh as they rise.
- Getting up, they are back in the crowd at once, hard pinned where the rise carries them, so walkers keep off, the player
  too (`pinWhilstRising`). Stood, the pin goes (`leaveFall`).
- The rise starts with the root as `tickFall` left it (`fall.wrote`). The mixer only writes a bone that changes, and
  the get-up's first frame is the fall's last, so the root is held back only once it moves.
- They are eased onto the navmesh as they rise (the fall's `shift`, to the nearest poly as they start), so the crowd
  never snaps them there once up.
- Stood, the hold goes (`finishRise`) and they are back in the crowd, in their rest pose. It fades in, so the hold
  fades with the get-up's clip (`settle`, `tickSettle`), and their body blends into the pose rather than jumping.
  Snapped in with no fade, the npc moves by what is left at once instead.
  - The get-up is held where it has got to as it fades. Stopped outright, by a pose with no fade, its time is reset
    and the hold ends at once.
- A clip asked for whilst rising, e.g. `pose npc-0 as:crouch_half`, waits (`fall.rising.next`). Once their head is
  as high as that clip holds it (`headYOf`), the rise ends there and the clip blends in, with no stand first.
- `get_up_back` sits up, then rolls forward into a squat. `get_up_forward` pushes up onto hands and knees, then kneels
  up over one foot.
- A fall with no get-up in `deathConfig.getUp` is let go at once, as is a death sat or lain.
- A respawn (`spawn`) lets them go at once, dead or hurt, with no get-up or fade (`setHurt`'s `snap`, in `rawSpawn`).

## Knocked down

A deck (jsh `act rob deck:kate`, `docs/scp-attacks.md`) falls as a death does, by the same fit and clips, but alive: eyes shut,
breathing (`attack.downed`). They come round as a decked shot does, then get up as above (`tickDowned`). Killed whilst down,
they stay dead where they lie (`hitDowned`). Any other hit only jolts them. A reload stands them up.

## Spawned dead

`spawn rob at:… dead` spawns them dead (`SpawnOpts.dead`), and `dead:die_back` in a clip of choice. By default they
lie sat or lain as their idle is (`deathConfig.dead`), else fallen either way (`anim.restoreDead()`). A corpse may lie
off the navmesh, so long as it is in a room: it lies exactly where put, out of the crowd. A saved corpse is restored
this way.

- Lain at once, their label is put at its height, not glided down as by a fall.
- Any stance hold is let go first (`docs/npc-stance.md`). Else its sink, from standing, drags the body under the floor.

## Saved

The dead are saved with their map's npcs: `dead` is the clip they lie in, and `at` where their body lies
(`persistNpcs`). Restored, they lie there again, held at its end, out of the crowd, their sensor back (`restoreDead`).
