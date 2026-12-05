# Inventory

What an npc has, and the bar that shows the player's. The ONLY doc for it.

| file | what |
| --- | --- |
| `ui/world/src/components/WorldHud.tsx` | the bar, `w.hud` |
| `ui/world/src/components/use-world-events.ts` | what is carried, `w.e.carried`, and held keys |
| `ui/world/src/components/item-drop.ts` | where an item is put down (`getDropSpot`), and its def there (`getItemDefAt`) |
| `ui/world/src/components/npc-reach.ts` | the reach out for it (`reachFor`) |
| `ui/world/src/service/storage.ts` | `carried` (per World), `PersistedNpc.access` (per map) |
| `ui/world/src/const.env.ts` | `inventoryConfig`: kinds, heights, reach, the most carried |
| `cli/src/jsh/world/core.ts` | `give`, `take`, `drop`, `inventory` |
| `media/src/decor/{phaser,book,box,box-*,keycard}.svg` | an item's one textured face, as decor |
| `media/src/icon/*-icon.svg` | its drawing in the bar, imported as `itemIconUrl` from `@npc-cli/media/icon` |

The player sets out with psi and a phaser: `defaultWorldSettings.carried`, for `defaultPlayerKey`. A World
saved before has what it was left with.

## The bar

The bar sits at the bottom centre of a World, and a slot is pressed. A net client has none, as neither psi
nor phasers are mirrored.

| slot | shows | a press |
| --- | --- | --- |
| psi, `q` | faded unless granted; its neurons fire whilst on | `w.player.togglePsi()` |
| phaser, `e` | faded unless carried; its emitter lit whilst drawn, with a beam whilst locked on | `w.player.toggleArm()`, the key and the slot alike: draws it, else unlocks it, else lowers it (`w.phasers.disarm`), the gun still in hand. `w.phasers.stow(key)` puts it away: lowered, the gun fades from the hand until drawn again. Whether it is stowed, lowered or raised is saved with the map (`PersistedNpc.phaser`). Space held aims, and `m` fires (lowered, Space is a far look), see Targeting in `docs/engagements.md` |
| keys | how many doors they hold keys to | nothing; right-click splits a key off |
| items | what else they carry, at most `inventoryConfig.maxCarried` | selects it, or lets it go |

The World menu's **hud** select has two sections: **debug** (`phaser`) and **layout** (`bar`, `left` or `right`, exactly one). The shot's badge sits on the phaser slot (`docs/engagements.md`). Debug uis mounted from outside the World, e.g. jsh `sidestep`'s, are SkipNet panes (`docs/skip-net.md`).

After the slots come buttons for the player themself. A client gets only these. One that is on is white, else grey.

- **fire** (`FireHint`), after these in the bar, or at a column's foot. It is outside the slots' scroll, so never scrolled off. Hidden whilst the phaser is lowered, but keeping its place, so nothing shifts. In the bar, the player buttons' outline is hidden meanwhile too, else it frames an empty place. Raised, held, it charges, and let go, fires, as `m` does. A fingerprint on touch, else an `M`. Not a client's.
- **strafe** has no button: a double tap of Shift toggles it. Whilst on, a hud-toast "strafe" stays over the bar, its "x" turning it off. Sat or lain, it greys, as they never strafe then, but its "x" (or Shift twice) still turns it off. Turned off mid-move it stays, half transparent with its "x" greyed, whilst the latched move keys are held (`strafeLatch`) A latch from lowering the phaser shows none. With the phaser raised it says "drawn" and the red dot's range, e.g. "drawn 7.3m" ("aim" whilst Space is held), its "x" lowering the phaser, and "strafe" only if it was on, its "x" greyed: a double tap of Shift does nothing then. "drawn" greys whilst something in the way draws the phaser in.
- **follow**: a press turns it on or off, as `v` does. Whilst on, a hud-toast "followed" stays over the bar ("tethered" whilst gaze mode or a long `r` hold steers them to the pointer), its "x" turning it off.
- **focal** and **gaze** have no button. Whilst gaze mode is on, or a look caps their frontier (its focal distance) whilst following, a hud-toast stays over the bar: "gaze" in gaze mode, else "focal", then the cap's reach, e.g. "focal 2m", or "focal max" ("gaze max") for a far look (Space held, lowered). Its "x" ends gaze mode and drops the cap. It greys whilst gaze mode yields. Raised, the same hud-toast says "drawn", or "aim" whilst Space is held, its number easing from the focal distance to the red dot's range. Out through a hull window either greys, keeping its last number: there is no range. See Following the player in `docs/camera.md`.
- **seated**, **lying** or **standing** has no button. Whilst the player is on a doable, a hud-toast names it, its "x" getting them up toward where they face (`w.e.getUp`). It refuses as a move would, e.g. "room full".
- **picked before** has no button. Whilst a plain pick has replaced those picked, a hud-toast "prev pick" lists them in its tooltip, its arrow picking them again (`pickedBefore`, `pred.ts`). So it toggles between two selections. jsh adds it (`w.hud.addToast`, by `predicates`).
- **pick N**: a bounded `pick`, e.g. `pick 3`, keeps a hud-toast saying how many picks remain. Its "x" ends the pick, as if done. It goes when the process ends, killed too.
- jsh's hud-toasts are green like a tty's text, unboxed, on a second line below the rest (`addToast`, `HudToast`, `JshToast`). An `external` one, e.g. "prev pick", is grey.
- **lockstep**: jsh's power toast (`powerToast`, `power.ts`). It stays from its command's first run, its name green whilst on, else grey, with a power button lit green whilst on, and a close button, switching it off first. The button runs the command again (`on` or `off`) with its first run's context, printing to that tty (`api.writeInfo`), though that process has ended. `sidestep` and `separate` are options in the bar's options menu instead, run the same way (`powerOption`). A toast's buttons only run what ends at once: icons are named (`toastIcons`), as jsh imports no React.
- Picked labels are blue and italic. Only `lastPicked`'s is bracketed, not italic, and a long press on a picked npc makes them it.
- Tab on the World focuses the first hud-toast's button, jsh's first, and Enter or Space presses it (`focusKept`). A press gives the World its focus back, but a key on jsh's keeps it, its tooltip open on what changed, unless the toast went.
- Shift+Tab on the World focuses the World menu's trigger (`focusTrigger`). Enter or Space opens it, ↑ and ↓ step through its controls (`stepFocus`), and Escape closes it, giving the World its focus back. Whilst something else in the World has focus, arrows, Enter, Space, Home, End and Escape are its own (`isControlKey`). Letters, e.g. wasd, still reach the World.
- **sound**: a hud-toast always over the bar, "muted" or "unmuted" with a speaker icon. A press toggles it. It starts muted, and is kept across visits (`soundMute`, `@npc-cli/util/sound-mute`). See `docs/audio.md`.
- **disconnected**: a blue hud-toast on its own line above the rest, with a plugs icon and a note "connect a tty or world", shown on a click or tap, until a jsh session first reaches the World (`w.wasReadyFor`, filled by `w.isReady(connectionKey)` as `awaitWorld` asks). Until then no profile has run, so e.g. `sounds` plays nothing.
- A right press on the bar or a hud-toast is the World's, e.g. a look, unless it lands on a slot with a menu (`passRightPress`). The browser's menu never shows over them.
- All hud-toasts stay hidden until the World has booted (`w.e.bootedAt`, set by `w.e.setBooted` once the first map is warmed), then fade in together.
- **compass**: the point `w` heads nearest, and a marker on its rim where `w` heads on screen. A grey arc of its circle shows where they look. A far look thickens it, turns it green and shrinks the letter.
- **options** (`PlayerMenu`, a gear), last: right-most, or bottom-most in a column: a menu of saved toggles, each in the World's store and highlighted whilst on, which stays open as one is toggled. In order, alphabetically: **decor** (decor keys) and **grid** (`w.debug.toggleDecor`, `toggleGrid`), **navpaths**, **rooms** (room labels, `roomLabelsShown`, `w.roomLabels.setShown`), **separate** and **sidestep**, which jsh adds (`w.hud.addOption`, `powerOption`), and **spots** (`w.spots.toggle`). Each is read afresh as the menu draws, so one toggled elsewhere, e.g. by the `0` key, shows.

Rules:

- Turning psi or the phaser ON needs it. So do jsh `aim` and `fire`, which throw without one. Turning either off never does.
- A phaser can be DEAD, and then cannot be raised: see `docs/shields.md`.
- The first three slots are grouped apart from the items. Only psi and the phaser have keys (`q`, `e`). The rest are clicked.
- `r` held turns the player to the pointer, phaser raised or not.
- A slot's tooltip is its name, and its key if it has one, e.g. `psi (Q)`.
- An item, and a carried phaser, show an "x" on hover which puts it down. An item shows it whilst selected too,
  which is how touch gets it. "drop" in either's right-click menu does the same. On touch a slot's menu opens on a
  long press.
- The bar re-renders when nudged (`w.hud?.update()`, from `w.e.setPsi`, `Phasers.sync` and every change to
  `carried` or to access), and on the player's own door and spawn events.

## What they carry

`w.e.carried[npcKey]` is `{ items, psi? }`. It is persisted per World, so it goes with them between maps.
`items` are the DEFS of the decor they took, so putting one down is `w.decor.create` of it.

- `giveItem(npcKey, "psi" | kind)`, `dropItem(npcKey, "psi" | itemKey | kind)`, `hasItem`.
- `revokeItem(npcKey, "psi" | kind)` takes it away outright, never put down. It backs the `psi` and `phaser`
  buttons in an npc's debug bubble, lit whilst they have it.
- `takeItem(npcKey, decorKey)` takes a runtime decor off the map: one in their own room only, never through a
  wall. With no room for it the bar says "inventory full" (`w.hud.say`), and a click does not walk them over.
- A click on an item in reach (`takeReach`, plus `takeSlack`) and in their room takes it where they stand
  (`takeOnPress` in `core.ts`). Else they walk to the nearest floor of its room in reach (`findTakeSpot`), which may
  be across a table.

### Where an item goes down

An item goes onto a table if one is in reach: an obstacle with `meta.surface` in their room, no further than
`inventoryConfig.reach.raised` (`seated` whilst sat, a little more). That is as far as it could be taken back from.

- A quad goes nowhere else.
- A point (the keycard) otherwise lies at their feet. Sat or lain they are off the floor, so it cannot be put down.

`w.e.getDropSpot` picks the spot NEAREST them:

- squared up to an edge long enough to take it, `surface.margin` in;
- ALL of it on the table top, which may be several abutting obstacles of one height;
- overlapping no other item, though they may touch.

Every edge in reach is tried, slid along `surface.step` at a time. With none, `dropItem` is `false`: the bar says
"cannot drop here" above itself, and `drop` throws.

### Reaching

Putting down takes a moment (`w.e.dropItem` starts it). They turn to the spot and reach out, the `drop` clip over
ONE arm. After `reachSecs` the item is there and their arm comes back. It stays in its slot until then, and they
put down one thing at a time.

Taking is the same in reverse (`w.e.takeItem`): they turn to the item and reach, the `pick_up` clip. After
`reachSecs` it is theirs and gone from the map. Both share `w.e.reachFor` (`components/npc-reach.ts`). As the item changes hands, either emits `item-handled`
(`kind`, `taken`, `floor`), which jsh `sounds` plays: see `docs/audio.md`.

Which arm:

- the left (`drop_left`, `pick_up_left`, `crouch_left`) if a gun is in their right hand;
- the right if psi has their left at their temple;
- else each in turn.

With both, the left hand leaves the temple and goes back, and psi stays on. The phaser itself is put down from the
right hand, straight from an aim.

On the FLOOR (below `reach.raisedFrom`) either is a squat instead: the whole-body `crouch` pose for `crouchSecs`,
then back to idle. Not whilst sat or lain, which use the arm clip.

#### Sat or lain

It is always the right arm, as no gun is in it there. The arm is AIMED: swung at the shoulder until the forearm
lines up on the spot (`anim.upper.aim`, as a phaser's, but with `maxRad` a half turn). So they reach back to a
shelf behind their head.

SAT, the clip is `sit_reach` instead, for either. Their hand rests under the table, so it is drawn back beside the
hip, up by the ribs and over the edge before it goes out. It comes home the same way.

- It plays from its start at full weight (`setUpper`'s `played`), and sets out from `sit`'s own arm.
- It takes `inventoryConfig.sitReach`: out by `outSecs`, when the item moves, and home by `homeSecs`.
- The aim eases in only once the hand is over the edge, and out before it comes back under.
- The clip turns their torso too: a lean back as the elbow comes back, forward into the reach. It turns ON `sit`'s
  own torso, which breathes on under it (`upperAddsTorso`).
- Their head is held level against those turns, and only glances at the spot (`sitReach.look`).
- What they put down goes where that hand comes down: `sitReach.at` ahead of them, so further onto the table than
  its edge. `getDropSpot` tries deeper in, and takes the spot nearest it.

## Items

An item is a runtime quad decor (a point, if flat) with `meta.item`, one of `inventoryConfig.kinds`.

- A quad is a cuboid with ONE textured face. `meta.h` is its height, and `y3d` its top.
- Its other faces are `inventoryConfig.sides`, or its kind's `sideOf` (the `box` is cardboard). Any other decor
  quad's are black. `meta.sides`, a colour, overrides either.
- A kind with no `inventoryConfig.height` is a point, the `keycard`, and `give` makes it one.
- A symbol can place one: `decor quad item=box-case y=0.82 h=0.12`. It is not drawn as layout decor.
  `w.e.seedItems` makes it runtime decor once per map, noted in `seeded`, so one taken stays gone.

```sh
pick 1 | decor type:quad img:book meta:'{ item: "book", h: 0.05 }' y3d:0.05
pick 1 | decor type:point img:keycard scale:2 meta:'{ item: "keycard", door: "g0d29" }'
give rob items:"psi phaser"
give phaser to:rob
take rob item:phaser # gone outright, as `drop` puts it down
take phaser from:rob
drop rob items:phaser
give shotgun to:rob   # a fitting: an attachment, or laser
give phaser to:kate,rob   # several, also to:"kate rob" or to:$( echo medic-{0..5} )
take shotgun from:rob
inventory rob         # items, door keys, the phaser's look, fittings and frequencies
has rob phaser && echo armed
```

`give` and `take` tell a fitting from an item by name: `gunAttachments` and `laser`. `has` fails quietly, for `&&`.

### Keycards

A `keycard` may have `meta.door`, a gdKey. Not `meta.gdKey`: Debug's door toggle reads that off any pick.

- Carried, it is just an item and opens nothing. Its slot's right-click menu has "add to keychain", which grants
  that door (`w.e.chainKey`) and uses the card up.
- The keys slot's menu lists each door they hold keys to. "split g0d8" takes it off the keys as a carried keycard again
  (`w.e.unchainKey`). That stamps `meta.map`, because a gdKey means nothing on another map, so the card only goes
  back on there.
- Their keys are saved with the npc, per map. Not to be confused with a held door: see `docs/doors.md`.

## The phaser

Psi and the phaser run together, an arm each (`anim.upperLeft`, `anim.upper`). Whoever carries a phaser and stands
has it in their right hand, raised or not (`w.phasers.holds`). Sat or lain it shows only whilst raised.

- The gun shows and hides at once, never fading, bar a drop. It stays in hand right through a teleport's fade-out,
  gone only whilst they are faded right out, and back as they fade in.
- Its roll about the forearm undoes whatever twist the forearm has NOT got (`restRoll`), read off the bone. So it
  never turns about its barrel as the arm comes up or down.
- The beam is cut the moment the aim is lowered, and waits for the arm to be all the way up, in `phaser_aim`.
- Stood before an obstacle the swing would meet (`swingHit`: one within reach whose span overlaps the band from the
  hand at rest, `restBelowGun` under the gun, to the gun), the arm goes up and comes down by way of `phaser_aim_avoid`,
  kept in. Raising, the `phaser_aim` stance waits for the arm to be up, else its own arm swings the gun forward through
  the obstacle. A raise from rest waits for the first cast, a frame or two, to know which way.
- Lowered, their target is kept for the next raise (`Phasers.toggle`), whilst the gun stays in hand.

### Each tick

`Phasers.wield` runs for everyone holding one, raised or not, in this order:

1. A one-shot is lowered once it is over, and a charge held a moment brings the left hand to steady it, dropping psi.
2. `wieldReach`: whether whom they are on is within their aim. Lain, they roll to point there.
3. `recast`: the arm's rays, for walls, obstacles and whom it meets (armed only, and only once something changed).
4. `wieldBlock`: what draws the arm in (`avoid`), and an obstacle a raise or lower would swing through (`swingHit`).
   Armed, `wieldPoll` checks for someone in the way and shields, every 0.1s for the player and 0.3s for npcs.
   `meetObstacles` reads walls and obstacles off the last cast.
5. `wieldPose`: the right arm's pose, and the left drawn in with it. Then `wieldStance`: the idle they stand in once the arm is up.
6. `wieldFacing`: their facing, at whom or where they lock on, else held so a move strafes.
7. `wieldPitch`: the tilt, eased.
8. `wieldAim`: where the arm points, sat or lain, tilted or after the beam, and the muzzle held on the aim's line.
9. `wieldBeam`: the gun in hand, and the beam's lock.

Each step from 4 to 8 returns at once when lowered and at rest, with nothing of its own to let go of. So a phaser merely
carried costs only steps 1, 2, 9 and the checks.

### Crouched

Two crouches: `crouch_half`, a staggered crouch leant forward, the left foot ahead, and `crouch_cover`, a full squat behind
cover such as a sofa, the head 1.05m up. Either is their rest clip (`anim.setCrouch(level)`: `0` stood, `1` half, `2` full; read as `anim.crouchLevel`,
`anim.crouched`) until they stand or another clip is posed. On the move they stay crouched, in that crouch's gaits
(`docs/npc-strafe.md`): half crouched, long strides, or a sneak to shuffle or sidestep.

Half crouched, they drop to a full crouch for someone close in front whom their lean would meet, coming at them or
walked into, or for a wall, jamb or shut door close ahead (`lowerForPasser`, `passerConfig`). They rise once clear for a
moment. A tuck skin draws in by the shoulder whilst fully crouched (`Npc.syncTuck`), as tucked the gun met its thighs.

An npc's menu toggles `hurry`, and `steady` beside their phaser whilst it is raised.

- The player's `c`: standing, a half crouch. Crouched, a tap stands them, and a long press (its key repeat) toggles
  half and full crouch (`crouchKey`), but not whilst something in front holds them down.
- jsh: `pose rob as:crouch_half`, `pose rob as:crouch_cover`, `pose rob as:breathe`.

- Raised, they stay crouched. `Phasers` skips its stance, and `phaser_aim` / `phaser_aim_avoid` play over the head and
  arms as on the move. The arms are corrected for the crouch's lean (`leanOfUpper`), so the gun is level, 0.67m up.
- Standing up whilst armed swaps to the `phaser_aim` stance: that is the pop-up.
- Crouched and not raised, the gun is held up out of the way: `phaser_aim_avoid` over the right arm (`tucked` in
  `wield`). Standing up lets it go once risen (`anim.rising`), else the arm ran ahead of the body. jsh `pose` may take the arm from it.

Stood and aimed at someone (`arm.aimAt`), the head looks at their head, neck to neck, not at the part the arm aims
at (`UpperAim.headAt`). So someone close is looked in the face, not at the chest.

### Aiming and looking, sat or lain

The arm swings from the pose, which was drawn stood, to point where they aim (`armAimAt`). It eases onto each new
point (`glideArmAt`), and keeps its aim whilst coming down, so a pose drawn stood never swings it up. The head's
turn eases too (`headTurn`), so it glides.

**Sat** (`sitTurn` in `const.npc`):

- A look turns the head up to `maxRad` (90°) either way. It is kept once let go, until they stand.
- The gun aims from `aimFrom` to `aimTo`, 120° either way. Pointed somewhere it cannot reach, it goes to the limit
  nearer that point, always round the front (`turn.aim`, eased by `tickTurnAim`).
- Whilst an arm aims, the torso keeps still, so it never turns into the gun. Past `aimTorsoFrom` (45°) to their left
  it turns with the gun instead, so the right arm never crosses their chest. The head turns on top of it, but no more
  than 90° on the neck.

**Lain** (`lieAim` in `const.npc`, radians off their facing, which is towards their feet):

| pose | aims | head |
| --- | --- | --- |
| `lie`, on their back | -45° to 0°: never to their left, where the arm would lie across them | lifts, never tips back |
| `lie_left` | 20° to 120° | turns |
| `lie_right` | -120° to -20° | turns |

- They roll to the pose that reaches (`lieAimPoseFor`), at most once per `lieRoll.secs`.
- The head lifts or turns towards the point, up to `lieHeadMaxRad` (30°). On their back, a look beyond the head
  end looks straight up instead.
- `r` points the arm there (`w.phasers.pointAt`). With the phaser down, `r` looks the same way (`anim.lookLain`),
  and the look stays once let go, until they look elsewhere or get up.

### Drawn in

The arm is drawn in for a wall or closed door within reach, a shield, a target out of sight, or someone in the way. Not for someone lying down or dead: they are below the arm (`armMeetsNpc`).

- **No shot leaves it** (`isDrawnIn`): `fireAlong`, `arm` at a target and `npcFocus.fire` refuse, so jsh `phaser --fire`
  fails `cannot fire`. Nor does it charge: `charge` refuses, and drawing in calls a charge off into its cooldown. So the
  fire hint never pulses whilst drawn in. The player is told "phaser blocked".

- A wall, door or shield is looked for along two rays from their middle (`armEnds`): ahead, and to the gun's outer
  side at `reach`. Stood, the gun is right of their middle, so a jamb meets it before it meets the first ray.
- Both rays end `leadSecs` of their velocity on, so the arm is in before a strafe takes the gun into a wall.
- A closing door draws in any raised arm across it at once (`doorClosing`), whilst still half open.
- Paused, a cast's answer is applied as it lands (`sync`), as no tick will. So an arm raised before the first unpause draws in.
- Their left arm is drawn in too, hanging as in `phaser_aim_avoid`, else a run's guard puts that fist into the wall. Not
  whilst it has psi or a reach, nor whilst tucked.
- Raised by a wall (`armHit`), or lowered stood still, the arm goes by way of `sitArmVia`, as sat at a table (`byWall` in
  `setUpper`). Their stance waits until the arm is up. Else either swings the hand out through the wall. An arm the
  stance holds straight, e.g. `phaser_aim`'s, drops its elbow instead of drawing it back (`sitArmVia.straight`).
- Stood or crouched, an obstacle blocks too if the gun is within its span, with `gunClear` to spare. Its top is
  tested against the gun's underside, `gunDrop` below the gun's line, as the hand and the gun's body hang below it.
  The gun is `gunBelowHead` under their head's pivot (`anim.headY`): about 1.1m stood, 0.67m crouched. So most
  obstacles block only a crouch. `headY` eases to a new pose's height over its fade (`headYGoal`), so a raised gun
  rises with the body. Sat or lain, obstacles are ignored, being what they sit or lie at.
- A cast keeps every obstacle within reach, at any height (`arm.reach.obstacles`), and each tick tests them against the gun's
  height now. So crouching draws in at once, without waiting for the next cast. Crouched, it draws in over
  `quickDrawInSecs`.
- A ray passes obstacles, as it does doors (`w.e.raycast`'s `obstacles`: `top`, `bottom`, then `dist` to `leave`
  inside its outline, nearest first). The nav worker keeps their edges in its ray grid, beside the walls, bar those
  flat on the floor. One the ray starts inside, e.g. a seat, is inside from `0`. `bottom` is where its skirt ends
  (`obstacleBottom`), as `Obstacles` draws it.

| | someone in the way | drawn in is |
| --- | --- | --- |
| stood | found by `armMeetsNpc`, below | `phaser_aim_avoid`, over `drawInSecs` |
| sat | found by `armMeetsNpc`, below | `phaser_aim_avoid`, the arm's aim giving way as it swaps in |
| lain on their left side | found by `armMeetsNpc` | `phaser_aim_avoid` as sat: the arm is on top (`lieAim`'s `drawIn`) |
| lain otherwise | found by `armMeetsNpc` | rested: still raised, the arm comes down over `lainLowerSecs` with the gun in hand, until clear |

- `armMeetsNpc` looks through their room (`w.npc.near.inReach(key, 0)`), not the crowd's neighbours: those reach only
  `collisionQueryRange` (0.7m), short of the gun's tip.
- Near a door (its "nearby" sensor), it also looks at whoever else is near that door (`w.e.doorToNpcs`), either side.
  An arm can reach through a doorway into the next room.
- It polls every `sampleSecs` for the player and every `npcPollSecs` for anyone else, jittered.
- A body is tested along its path, from where it is to where it will be once the arm could be in: the poll's interval plus `drawInSecs` on, at its velocity relative to theirs (`armMeetsNpc`'s `leadSecs`), every `pathStepM` (0.1m), at most `pathSteps` (8). Else a runner is past both ends before it draws in.
- A body standing still is its shoulders' line, `torsoDepth` (0.08m) deep, not as wide whichever way it faces. Anyone moving or turning is round (`bodyReach`), as they may swing round before the next poll.
- Contact due before the next poll draws in over `quickDrawInSecs` (`npcSoon`). It draws in to `phaser_aim_avoid`, the gun pointing up by the shoulder, never `phaser_aim_tuck`: that holds the muzzle about 0.22m ahead at the waist, its right shoulder turned back, still into someone close in front. Tucked, the left hand takes the gun too whilst free of psi, a reach or a gesture (`anim.support`), and stood still the hips and legs turn with the shoulders (`bladeConfig`).
- What can meet someone is their gun at full aim (`gunLine`). Stood, it is a fixed segment in their aim's frame
  (`phaserConfig.gun`, measured off `phaser_aim`): from the elbow to the muzzle, beside their right shoulder. Sat or
  lain, it is a line `reach` long from their right shoulder bone, the way the arm points (`armBearingOf`).
- A body stood is in the way within `bodyRadius + armWidth` of a disc round their middle as wide as their shoulder joints
  reach, read off the bones as last drawn: blocky shoulders stand ~0.2m out. A disc, as a turn between polls swings
  the shoulders anywhere in it. One sat or lain is within `agentRadius + armWidth` of
  their middle.
- An arm is in the way when the two guns come within `2 * armWidth` (`segsApart`), but only an arm up now, not
  drawn in. So of two that would meet, whoever raised first keeps it and only the other draws in.
- The player gives way to no npc's arm, only to bodies.
- Lain, only a current raycast counts, as a roll leaves the last one stale.

### Shots, hits and choosing a part

How a shot ends, what a hit does, and targeting are in `docs/engagements.md`.

## The `inventory` command

`inventory` decides what a short press does. It is in the default profile, and `inventory off` stops it.

- **On an item**, the player walks up to it, stopping `standOff` short, or as near as the navmesh allows, e.g.
  beside its table. They take it if then within `inventoryConfig.reach`: tight for one on the floor, looser for one
  whose top (`y3d`) is higher. Sat or lain in reach, they take it from there. A newer press abandons it.
- **On another npc**, with psi raised, it focuses psi on them, offering its actions (see `docs/psi.md`).
- **On the player's own right arm**, a raised phaser is lowered, its target forgotten. A press elsewhere on them does
  nothing.
- **On the player's own LEFT arm**, psi is lowered, phaser drawn or not.

`predicates`' pick ring stands down meanwhile. `inventory` is a keyed listener (`w.e.addKeyedListener`), as
`predicates` is, so there is no process to kill.
