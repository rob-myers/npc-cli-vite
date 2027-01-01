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
| `media/src/decor/{phaser,pistol,smg,shotgun,rifle,lightning,book,box,box-*,keycard}.svg` | an item's one textured face, as decor |
| `media/src/icon/*-icon.svg` | its drawing in the bar, imported as `itemIconUrl` from `@npc-cli/media/icon` |

The player sets out with psi and a phaser: `defaultWorldSettings.carried`, for `defaultPlayerKey`. A World
saved before has what it was left with.

## The bar

The bar sits at the bottom centre of a World, and a slot is pressed. A net client has none, as neither psi
nor guns are mirrored.

| slot | shows | a press |
| --- | --- | --- |
| psi, `q` (a tap: a long press is a far look, which the next tap ends instead) | faded unless granted; its neurons fire whilst on | `w.player.togglePsi()` |
| gun, `e` | its kind's icon, faded unless carried; its emitter lit whilst drawn, with a beam whilst locked on. `r` reloads it, and held shows its rounds and clip size in the bar's notice, e.g. `reloading 7/10`, climbing as it reloads (`sayRounds`). A shot spends a round without a carried change, so nothing rerenders | `w.player.toggleArm()`, the key and the slot alike: draws it, else unlocks it, else lowers it (`w.guns.disarm`), the gun still in hand. `w.guns.stow(key)` puts it away: lowered, then the hand takes it to the hip (`phaser_holster`, or crouched `phaser_holster_crouch`, `holsterSecs`), where it goes. Crouched, the arm swings further back, as the World keeps an arm's pitch over a crouch's lean. A draw is the reverse, the gun appearing at the hip, and from `arm` it is raised next (`holstering`, `holstered`). Lain, sat, hurt or paused, either is at once (`canHolster`). A stow and a draw cancel each other. A long press of the slot stows it (`onLong`), showing it holstered, muzzle down (`isStowed`, `gunStowedIcon`), and a press then draws it lowered (`w.guns.unstow`). Its menu offers "stow" or "draw" too. `e` draws it raised. Raised, a long press of `e` never lowers it: it lets go of any lock, an aim held (e.g. jsh `aim`) or an arrow key's (`eKey`). Whether it is stowed, lowered or raised is saved with the map (`PersistedNpc.phaser`). a long press of `q` aims, and Space fires (lowered, the long press is a far look, and Space does nothing), see Targeting in `docs/combat.md` |
| keys | how many doors they hold keys to | nothing; right-click splits a key off |
| items | what else they carry, at most `inventoryConfig.maxCarried` | selects it, or lets it go |

The World menu's **hud** select has two sections: **debug** (`phaser`) and **layout** (`bar`, `left` or `right`, exactly one). The shot's badge is a hud-toast (`docs/combat.md`). Debug uis mounted from outside the World, e.g. jsh `sidestep`'s, are SkipNet panes (`docs/skip-net.md`).

After the slots come buttons for the player themself. A client gets only these. One that is on is white, else grey.

- **strafe** has no button: a tap of Shift toggles it. Whilst on, a hud-toast "strafe" stays over the bar, its "x" turning it off. It greys whilst an aim owns their facing. Sitting or lying down ends it. Ended mid-move it stays, half transparent with its "x" greyed, whilst the latched move keys are held (`strafeLatch`). A latch from lowering a locked-on gun shows none. With the phaser raised it says "aim" and the red dot's range, e.g. "aim 7.3m" ("aim.max", in blue, whilst a far look is on), its "x" lowering the phaser, and "strafe" as when lowered. "aim" greys whilst something in the way draws the phaser in.
- **follow**: a press turns it on or off, as a tap of `f` does. A hud-toast over the bar says "free", or "followed" with an "x" turning it off, or "follow.aim" (light blue and italic, pulsing unless paused) whilst gaze mode steers them to the pointer, which a long press of `f` turns on (and once on, lets go of any lock-on), and a tap or an arrow key ends. In follow.aim, the "x" ends gaze mode alone, leaving "followed".
- **focal** and **gaze** have no button. Whilst gaze mode is on, or a look caps their frontier (its focal distance) whilst following, a hud-toast stays over the bar, joined to "followed" beside it: "focal", then the cap's reach, e.g. "focal 2m", or "focal.max", in blue, for a far look (a long press of `q`, lowered). Lowered, it has no "x". It greys whilst gaze mode yields, as does "focal.max", without its number, whilst suppressed: in follow.aim, or followed and not strafing. "aim.max" greys then too, keeping its number. Raised, the same hud-toast says "aim", or "aim.max" whilst a far look is on, its number easing from the focal distance to the red dot's range. Out through a hull window either greys, keeping its last number: there is no range. See Following the player in `docs/camera.md`.
- **seated**, **lying** or **standing** has no button. Whilst the player is on a doable, a hud-toast names it, its "x" getting them up toward where they face (`w.e.getUp`). It refuses as a move would, e.g. "room full".
- **shot** has no button. Whilst the phaser's debug is shown, a hud-toast holds the shot debug badge, "shot" in its tooltips: how every shot ends, and **auto**. Its "x" hides it, as unticking **phaser** does (`docs/combat.md`).
- **pick N**: a bounded `pick`, e.g. `pick 3`, keeps a hud-toast saying how many picks remain. Its "x" ends the pick, as if done. It goes when the process ends, killed too.
- jsh's hud-toasts are green like a tty's text, unboxed, on a second line below the rest (`addToast`, `HudToast`, `JshToast`).
- **lockstep**: jsh's (`showToast`, `lockstep.ts`). It stays from its command's first run, its name green whilst on, else grey, with a replay button, or stop whilst playing or recording, and a close button, switching it off first. The player's input during a replay flashes stop (`flashToast`). The buttons print to that run's tty (`api.writeInfo`), though its process has ended. `sidestep` and `separate` are options in the bar's options menu instead, each running its command again (`powerOption`). A toast's buttons never run the command itself if it needs a live process, e.g. to be killed. Icons are named (`toastIcons`), as jsh imports no React.
- Picked labels are blue and italic. Only `lastPicked`'s is bracketed, not italic, and a long press on a picked npc makes them it.
- Tab on the World focuses the first hud-toast's button, jsh's first, and Enter or Space presses it (`focusKept`). A press gives the World its focus back, but a key on jsh's keeps it, its tooltip open on what changed, unless the toast went.
- Shift+Tab on the World focuses the World menu's trigger (`focusTrigger`). Enter or Space opens it, ↑ and ↓ step through its controls (`stepFocus`), and Escape closes it, giving the World its focus back. Whilst something else in the World has focus, arrows, Enter, Space, Home, End and Escape are its own (`isControlKey`). Letters, e.g. wasd, still reach the World.
- **sound**: a hud-toast always over the bar, "muted" or "unmuted" with a speaker icon. A press toggles it. It starts muted, and is kept across visits (`soundMute`, `@npc-cli/util/sound-mute`). See `docs/audio.md`.
- **disconnected**: a blue hud-toast on its own line above the rest, with a plugs icon and a note "connect a tty or world", shown on a click or tap, until a jsh session first reaches the World (`w.wasReadyFor`, filled by `w.isReady(connectionKey)` as `awaitWorld` asks). Until then no profile has run, so e.g. `sounds` plays nothing.
- **read-only**: an amber hud-toast beside "disconnected", whilst another browser tab saves this World. One tab saves each world key: the one holding its Web Lock (`service/tab-save-lock.ts`). Every other tab's World stores hold their writes (`createLocalStore`'s `canWrite`). Its **take over** button takes the lock and saves this tab's World over the other's, which turns read-only. A tab stays read-only after the saving tab closes, as its World is stale.
- A right press on the bar or a hud-toast is the World's, e.g. a look, unless it lands on a slot with a menu (`passRightPress`). The browser's menu never shows over them.
- All hud-toasts stay hidden until the World has booted (`w.e.bootedAt`, set by `w.e.setBooted` once the first map is warmed), then fade in together.
- **compass**: the point `w` heads nearest, and a marker on its rim where `w` heads on screen. A grey arc of its circle shows where they look. A far look thickens it, turns it green and shrinks the letter.
- **options** (`PlayerMenu`, a gear), last: right-most, or bottom-most in a column: a menu of saved toggles, each in the World's store and highlighted whilst on, which stays open as one is toggled. In order, alphabetically: **decor** (decor keys) and **grid** (`w.debug.toggleDecor`, `toggleGrid`), **navpaths**, **rooms** (room labels, `roomLabelsShown`, `w.roomLabels.setShown`), **separate** and **sidestep**, which jsh adds (`w.hud.addOption`, `powerOption`), and **spots** (`w.spots.toggle`). Each is read afresh as the menu draws, so one toggled elsewhere, e.g. by the `0` key, shows.

Rules:

- Turning psi or the gun ON needs it. So do jsh `aim` and `shoot`, which throw without one. Turning either off never does.
- A phaser can be DEAD, and then cannot be raised: see `docs/shields.md`.
- The first three slots are grouped apart from the items, and stay in view: only the items scroll, never narrower than one slot. An edge with more beyond fades, with a caret that scrolls a slot (`syncItemsScroll`, `scrollItems`). Only psi and the gun have keys (`q`, `e`). The rest are clicked.
- **Ammo and reloading.** See [Ammo](#ammo).
- A slot's tooltip is its name, and its key if it has one, e.g. `psi (Q)`.
- An item, and a carried phaser, show an "x" on hover which puts it down. An item shows it whilst selected too,
  which is how touch gets it. "drop" in either's right-click menu does the same. On touch a slot's menu opens on a
  long press.
- The bar re-renders when nudged (`w.hud?.update()`, from `w.e.setPsi`, `Guns.sync` and every change to
  `carried` or to access), and on the player's own door and spawn events.

## What they carry

`w.e.carried[npcKey]` is `{ items, psi? }`. It is persisted per World, so it goes with them between maps.
`items` are the DEFS of the decor they took, so putting one down is `w.decor.create` of it.

- `giveItem(npcKey, "psi" | kind)`, `dropItem(npcKey, "psi" | itemKey | kind)`, `hasItem`.
- `revokeItem(npcKey, "psi" | kind)` takes it away outright, never put down. It backs the `psi` and `phaser`
  buttons in an npc's debug bubble, lit whilst they have it.
- `takeItem(npcKey, decorKey)` takes a runtime decor off the map: one in their own room only, never through a
  wall. With no room for it the bar says "inventory full" (`w.hud.say`), and a click does not walk them over.
- A click on a gun takes it only if they stand beside it (`isBesideGun` in `core.ts`), never walking them over: see [The `inventory` command](#the-inventory-command).
- A click on any other item in reach (`takeReach`, plus `takeSlack`) and in their room takes it where they stand
  (`takeOnPress` in `core.ts`). Else they walk to the nearest floor of its room in reach (`findTakeSpot`), which may
  be across a table.

### Where an item goes down

An item goes onto a table if one is in reach: an obstacle with `meta.surface` in their room, no further than
`inventoryConfig.reach.raised` (`seated` whilst sat, a little more). That is as far as it could be taken back from.

- Else any item goes on the floor before them (`floorSpot` in `item-drop.ts`): in their room, on the navmesh, clear of their body (`standOff`, else their radius and half its depth), of other items and of the doorways they are near (`inDoorway`, off `w.e.npcToDoors`), so no door shuts on it. Ahead first, then round them, then a step further. A quad lies square to them, its image the right way up for them.
- Sat or lain they are off the floor, so it goes on a table or not at all.
- On the floor, an item is a box stepped over as a corpse is: feet lift onto it, and the body with them (`Decor`'s `itemBodies`, see Walking over a corpse in `docs/deaths.md`). A gun's box is fitted to it: see Guns lying about.

`w.e.getDropSpot` picks the spot NEAREST them:

- squared up to an edge long enough to take it, `surface.margin` in;
- ALL of it on the table top, which may be several abutting obstacles of one height;
- overlapping no other item, though they may touch.

Every edge in reach is tried, slid along `surface.step` at a time. With none, and no floor free, `dropItem` is `false`: the bar says
"cannot drop here" above itself, and `drop` throws.

### Reaching

Putting down takes a moment (`w.e.dropItem` starts it). They turn to the spot and reach out, the `drop` clip over
ONE arm. After `reachSecs` the item is there and their arm comes back. It stays in its slot until then, and they
put down one thing at a time.

Taking is the same in reverse (`w.e.takeItem`): they turn to the item and reach, the `pick_up` clip. After
`reachSecs` it is theirs and gone from the map. Both share `w.e.reachFor` (`components/npc-reach.ts`). As the item changes hands, either emits `item-handled`
(`kind`, `taken`, `floor`), which jsh `sounds` plays: see `docs/audio.md`.

Which arm:

- the right to take a gun that goes into their hand, having none;
- the left (`drop_left`, `pick_up_left`, `crouch_left`) if a gun is in their right hand;
- the right if psi has their left at their temple;
- else each in turn.

With both, the left hand leaves the temple and goes back, and psi stays on. The phaser itself is put down from the
right hand, straight from an aim.

On the FLOOR (below `reach.lowFrom`) either is a squat instead: the whole-body `crouch` pose for `crouchSecs`,
then back to idle. On a low table (from `lowFrom` to `raisedFrom`) they half crouch (`crouch_half`) for `crouchSecs`,
the arm clip AIMED down to it, either arm (`aimArm`). They stay crouched `lowHomeSecs` whilst the arm comes home, else standing swings it round to the table. Not whilst sat or lain, which use the arm clip.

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
drop item:phaser rob
take item:smg-1 kate  # one lying on the map: walked up to and picked up
take item:rifle kate  # the nearest rifle lying within 1.5m
give shotgun to:rob   # held holstered if they have room, else in place of the one in hand
give rifle to:rob with:scope   # a scoped rifle; without with:scope, unscoped, even one they carry
wield rob 2           # their second gun drawn, as key 2 does, also `wield rob shotgun`
give laser to:rob     # a fitting for their gun
give phaser to:kate,rob   # several, also to:"kate rob" or to:$( echo medic-{0..5} )
inventory rob         # items, door keys, the gun's look, laser and frequencies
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

## Ammo

A gun holds `gunConfig[kind].capacity` rounds, the lightning gun seconds of beam. Spares are carried by ammo kind (`ammoKinds`: `cell`, `9mm`, `shell`, `.45`), a gun's name standing for its own (`ammoAliases`, e.g. `smg` for `9mm`), apart from items, so they take no slot (`w.e.carried[npcKey].ammo`). Both are saved with what they carry. `components/gun-ammo.ts` holds the rules.

- **The bar** gives each ammo kind carried a slot of its own after the items: its icon (`AmmoIcon`), its count, its limit in the tooltip (`ammoCarry`, e.g. 20 shells), and "drop" in its menu, which puts them all down as one case (`w.guns.dropAmmo`).
- **Carry limits**: adding stops at `ammoCarry`. A case taken gives what fits and keeps the rest; a kind already full refuses it.
- **Rounds** are the gun item's `meta.rounds`, full if absent. So a gun put down and taken up keeps them.
- **A shot spends one** as it leaves (`w.guns.spend`, from `NpcFocus.fire`). Empty or reloading, none leaves: the player is told why, an smg's autofire stops, and an empty gun clicks (`gun-empty`).
- **Reloading** fills it from the spares over `reloadSecs` of game time (`w.guns.reload`, `reloading`). `r` reloads it, raised or not, and whilst held keeps saying its rounds (`reloadKey`, `sayRounds`). `e` only draws and lowers it. The gun slot's menu offers "reload" too. It emits `gun-reload` as it starts, and again `done`. A "reloading" hud-toast shows meanwhile.
- **Ammo lying about** is an item, `meta.item: "ammo"`, with `meta.ammo` its kind and `meta.count`. Taking it adds to their spares. It is drawn by its kind, `ammo-{kind}.svg`, written by `gen-gun-icon --decor`.
- **Infinite ammo**: **ammo** under **debug** in the World menu's **hud** select, saved per World (`w.guns.setInfiniteAmmo`). Firing then spends nothing, and a reload takes none.

```sh
give ammo to:rob            # 10 for the gun in hand, or count:16
give rob item:ammo          # likewise
give ammo:9mm count:16 to:rob
give ammo:shotgun to:rob   # a gun's name for its ammo: 10 shells
reload rob
ammo rob        # its rounds, capacity and spares
ammo infinite   # and `ammo finite`
pick 1 | decor type:quad img:ammo-shell meta:'{ item: "ammo", ammo: "shell", count: 5, h: 0.06 }' y3d:0.06
```

## Weapon slots

A skin's `maxWeapons` meta says how many guns its wearer carries (`npc.maxWeapons`, default 1). The mtf and chaos skins carry 2.

- `w.e.gunsOf(npcKey)` lists them weakest first, by `gunKinds`, so `1` is always the weakest. One is in hand, `Carried.hand`, else the first (`w.e.gunOf`). The rest are holstered, not drawn.
- The bar has a slot per gun, in that order. The one in hand keeps `e`. A holstered one shows muzzle down with its own count, and a press or its key draws it.
- `1` to `9` (by `e.code`) pick a slot (`w.guns.choose`). With a gun in hand, raised or not, the chosen one replaces it there and then: no holster, no draw, their arm and any aim held as they were, so a lock-on survives. Holstered, the chosen one is drawn, raised if the other was, keeping their facing meanwhile (`w.guns.swapping`). The slot in hand does nothing.
- At `maxWeapons`, taking another gun swaps it: in one reach the gun in hand is put down where it lay, turned as it lay, and it is taken into the right hand, drawn if the other was (`w.e.swapsFor`, `takeItem` in `item-drop.ts`).
- Given another gun at `maxWeapons`, e.g. jsh `give smg to:kate` or their menu, the gun in hand is dropped at their feet at once and the new one takes its place, drawn and raised as the other was (`w.e.giveItem`, `dropForSwap`, `drawInPlace`). Never a second of a kind.
- Once the gun in hand is gone, e.g. dropped, the one left them stays holstered (`w.guns.syncHand`).

## Guns lying about

A gun put down, on the floor or a table, is drawn by the gun mesh, not its decor quad (`w.guns.lying`, `lyingGun` in `Guns.tsx`).

- It lies on its side, its barrel along `meta.lie`: put down, the way they face; let go of by the dead, along their forearm. Without one, at an angle seeded by its decor key.
- Its quad stays, to be taken and saved, but its instance has no size (`Decor`). The gun mesh is picked instead, by the quad's instance id (`gunNodes`), so only a click on the gun itself takes it. The picked point is its middle.
- On the floor (below `floorItemAbove`) it has one cuboid fitted to it as it lies, stepped over as any item (`w.decor.addItemBody`). Its `inventoryConfig.height` is its thickness on its side.
- Put down on the floor, it appears `reachAside` to the right of the spot they turned to, by the hand it came from (`byRightHand`), unless that is in a doorway.
- Let go of in a doorway, by the dead or swapped at their feet, it lands on the nearest floor out of it (`getSpotNear`).
- Being put down, it turns in the hand about the grip to lie as it will (`w.guns.place`, `placing`), so its barrel never goes into the floor.
- The dead let go of theirs: see Killed in `docs/deaths.md`.

## The phaser

Holding, raising and aiming it, crouching, what draws it in, and shooting are in `docs/combat.md`.

## The `inventory` command

`inventory` decides what a short press does. It is in the default profile, and `inventory off` stops it.

- **On a gun**, the player takes it only if beside it, else the bar says "too far away". Beside is within
  `inventoryConfig.reach` (plus `takeSlack`) of its middle, or on the floor touching its collider
  (`npc.anim.overBody.items`), e.g. the end of a long one. Sat or lain, they reach none on the floor. jsh `take item:smg-1 kate` still walks up to one.
- **On any other item**, the player walks up to it, stopping `standOff` short, or as near as the navmesh allows, e.g.
  beside its table. They take it if then within `inventoryConfig.reach`: tight for one on the floor, looser for one
  whose top (`y3d`) is higher. Sat or lain in reach, they take it from there, unless it is on the floor: then they get up first. A newer press abandons it.
- **On the player's own right arm**, a raised phaser is lowered, its target forgotten. A press elsewhere on them does
  nothing.
- **On the player's own LEFT arm**, psi is lowered, phaser drawn or not.

`predicates`' pick ring stands down meanwhile. `inventory` is a keyed listener (`w.e.addKeyedListener`), as
`predicates` is, so there is no process to kill.
