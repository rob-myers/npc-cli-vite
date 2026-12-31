# DONE

## World

### Act

- ✅ SCP attacks, one each
  - ✅ scp-017 (shadow, small): engulf, leaps on as them, see-through, then darkens and they are gone
    - also `act kate mimic:mtf-1`
    - ✅ scp-017 should possess them where they sit or lie
  - ✅ scp-035 (mask): `act d-0 mask:d-1`, both hands to the victim's face, the mask passed face to face
  - ✅ scp-049 (plague doctor): a touch to the chest, and the victim drops dead
    - the victim morphs into one of 2a or 2b
    - scp-049-2a / 2b (zombies): one shared clip, grab and claw or bite
    - ✅ scp-049 should touch them where they sit or lie
  - ✅ scp-096 (shy guy): maul, a frenzied flurry, the victim torn down
  - ✅ scp-106 (old man): slash, shove into a portal, follow, come out of another
    - ✅ attack a victim lying or sat: pulled off onto the navmesh first (`pullOff`): 035, 049-2, 096, 106
      - the attacker's hands don't stay on the victim's arm (`tickGrasp` targets kept clear of its body)
    - ✅ audio: slash, portal open and shut, falling in, the haul
    - ✅ review 106 stepping over the victim lying in the portal (`anim.lying`, `overBody.on` by hand)
  - ✅ scp-1000 (bigfoot): transmit
  - ✅ scp-1471 (dog-like): ghost and phantom (crowdless)
  - ✅ scp-173 (statue): neck snap, held as one frame
  - ✅ scp-457 (fire man): burning grab, the victim catching fire
    - ✅ narrower, tapered, the `burning` fx over a charred skin
  - ✅ scp-610 (flesh): an infecting grab or spray
  - ✅ scp-650 (statue, uses 173's clips): harmless in lore, maybe a looming pose or none
  - ✅ scp-682 (reptile): transmit

- ✅ support `act scp-035 attack:kate` e.g. via scrubbed face after
- ✅ improve scp-017 sit animation i.e. sink into chair

- ✅ pad/park should move rather than fadeSpawn

- ✅ no park-teleport on collapse
  - ✅ collapse slow-move

- ✅ `act count kate to:5` should fade on final said
- ✅ act avoid/hide should support pause

### Animation and Npc

- ✅ lie look puts head back down when look behind
- ✅ can we absorb shuffle into move?
  - ✅ sidestep return uses `exact` instead of `shuffle`
- ✅ partial drop shadows on chair
- ✅ fix chair look with 2-handed weapon
- ✅ don't turn before getting on a chair
- ✅ face in direction we get off chairs
- ✅ robots don't breathe, have own idle/walk/run
- ✅ `look` should support npcs in chairs or bed
- ❌ saw bad sidestep when player was strafing and scp-610 pinned it to edge of navmesh
- ✅ avoid slow shuffle (e.g. backwards) before do
- ✅ sidestep responsiveness?
- ❌ hand-to-hand attacks?
  - grabbing
  - slashing

- ✅ easier to make an npc look/aim
  - ✅ `look at:rob kate`
  - ✅ `setPlayer kate`
  - ✅ `look at:rob kate with:head`
    - looks once with head
  - ✅ `watch rob with:kate`
    - looks continually with whole body
  - ✅ `watch rob with:kate via:head`
    - looks continually with head
  - ✅ `aim at:rob kate with:hand`
  - ✅ `point at:rob kate`
    - ✅ BUG i.e. does not take length of phaser into account whilst equipped
    - should rotate body too?
  - ✅ `aim at:rob medic-{0..5}`
  - ✅ `fire medic-1`
  - ✅ long-press bootable command

- ✅ try extending physics bodies a bit

- ✅ fix lowered phaser going through a closed door
  - seen whilst idle in `breathe` with the phaser in hand: the rocking arms carry it through

- ❌ refine psi breathing
  - do lungs/diaphragm actually move like that?
- ❌ skin remapping
  - currently only have skinIndex
  - could support mix-and-match body parts

- ✅ npc key thin font flickers

- ❌ consider improve turning animation
  - now have `pose rob head:kate` though
- ✅ shade npcs by camera normal
- ✅ improve run strafe: make more steady
  - saw raised hand intersect wall

- ✅ refine look-mode
  - ✅ suppress on npc-pre-do not on leave sit/lie
  - ✅ suppress on pick-up/put-down
  - ✅ `pose kate head:rob`
  - ✅ `pose` cleanup
  - ✅ `pose kate head:rob --track`

- ✅ refract -> ghost i.e. green dot-screen effect which ignores phaser

- ❌ bug when move to chair while crouch_half phaser raised
- ✅ improve shielded npc animation
  - refract: psi-power plus intercepting beam from forehead
  - armour: flinch + ricochet

- ✅ drop dodge animations
- ❌ on turn off strafe maintain direction initially?
- ✅ faster strafe

- ✅ `move` to doable goes nearby by default
  - `move --far` is previous behaviour

- ✅ skin face eyes
- ✅ sidestep (command executed in PROFILE)

- ✅ time slow-slider

- ✅ improve walk/run arms e.g. bent out a bit
- ✅ improve psi animation e.g. no height steps
- ❌ can raise pistol while sit (±90deg) or lie (lie_sit_up ±90deg)

- ✅ apply phaser-action animations on hit
- ✅ walk animation legs needn't reset on stop

- ✅ implement phaser action animations
  - minor pain
  - major pain
  - pacify (can control)

- ✅ improve `walk` animation: elbows should stick out more

- ✅ improve `phaser_aim` animation idle legs

- ✅ simplify psi animation
  - ✅ single hand animation (left arm)
  - ✅ do not turn towards target
  - ✅ can psi whilst sit or lie

- ✅ npc-outline offset, particularly noticeable in light-theme

- ✅ remove strafe left/right animations
- ✅ rename psychic-attack -> influence

- ✅ `backwards` animation
- ✅ `move rob --back to:$( pick 1 )`
- ✅ `demo_back_off kate`

- ✅ sidestep refine
  - ✅ too sensitive
  - ✅ multiple sidestep strategies
  - ❌ when wasd walk into npc in corner, navcat can move us into the moving npc
    - doesn't matter
  - ✅ sidestep types: aside, turn, shuffle, back, wall, doorway, stand
  - ✅ sidestep debug ui + params
- ✅ resolve confined npcs e.g. in fresher
  - maybe suppress player move
- ✅ more max-walkers + careful about do=stand
- ✅ more idle animations

### Camera

- ❌ player has key for resetting focal length to short

- ✅ zoomed in rgb-shift is too large
- ✅ support restricting look frontier via look
  - for quick-look and recon-mode
- ✅ fix sharp camera motion post unpause
  - followPlayer continues during pause (prev frontier did, pan didn't)
- ✅ embodied camera should continue on pause
- ✅ avoid initial sharp camera motion after change map and unpause
- ✅ desktop camera framing defaults high

- ✅ combat mode on phaser raised
  - force top-down with polar detent
  - detent off during pause
- ❌ camera framing: continuous fov change
- ✅ remove aim-mode but keep axes-locked-camera while phaser raised

- ✅ improve follow camera transition when look wrong way in chair then spawn out
- ✅ debug sliders for fov/minDist/maxDist with natural relationship
- ✅ in follow mode zoomed-out seems closer so labels should be smaller

- ✅ fix jerky camera on pause
  - freeze camera on pause again

### Cleanliness

- ✅ go through console warns
- ✅ clean up `Guns.tsx` (post guns-refactor PR)
  - move a shot's flight, landings, avoidable tests, doors and rooms into a module of their own, e.g. `components/gun-flight.ts`
  - keep `Guns.tsx` to arming, aiming, casting and drawing

- ❌ clean up unused parts of WorldMenu theme (textarea)

- ❌ consider using `npc.getSlideResult` instead of worker in `nudge` and `demo_back_off`
  - ✅ demo_back_off

- ✅ simplify `npc.agent`

- ✅ predicates -> preds
- ✅ preds -> predicates, kamma -> inventory

- ✅ keep track of all "nearby npc polling"

### Controls

- ✅ controls rethink:
  - free/follow/follow.aim via f key short/long
  - r would become reload
  - q is psi and also max-look
  - space is fire
  - point-n-shoot command, something like:
    - `pick meta.npc as:'meta.npcKey meta.part' | aim $( playerKey )`
- ❌ drop fast strafe?
- ✅ icon to indicate stand/half-crouch/crouch also for mobile toggle
  - via npc contextmenu
- ✅ drop "prev pick" toast
- ✅ clean up npc contextmenu

- ✅ non-unital timeScale always shown in toast with reset
- ✅ arrow keys mirror wasd, [/] for timeScale
- ✅ toast `time 0.2` more prominent
- ✅ holding r shows looking inventory toast
  - double-r look -> focus
- ✅ snap rotation controls ,/. e.g. for phaser
- ✅ latch strafe when disable mid-strafe: lower weapon or disable strafe mode
  - otherwise strafe left turns into run left
- ❌ rmb/2-tap look can be held e.g. for phaser aim
- ✅ npc context menu close button on right

- ✅ while fully crouched c should totally un-crouch
- ✅ can run in look-mode
- ✅ mobile look and fire
  - ✅ remove large fire thumb press
  - ❌ follow-mode look via one-touch drag
  - ✅ raised phaser ui: 1st touch + 300ms + 2nd touch charge + fire/cancel
- ✅ try 0.2 slower/faster via down/up

- ✅ try look-mode via double-tap r
  - ✅ fix raised phaser aim
  - ✅ pad look overrides e.g. put down box

- ✅ wasd look towards wall should be suppressed while strafe

### Decor

- ✅ smaller room labels

- ✅ chairs can specify forbidden exit direction e.g. back of sofa
  - decor point do=sit supports meta.front-only

- ✅ simplify npc/decor contextmenu: use psi dialog style
  - static decor has contextmenu too
  - switches has contextmenu too
    - can change door's auto/proximity/held etc.

- ✅ improve gun box
- ❌ add shelves
- ✅ separate dynamic/static decor into colliders and quads/points (2 more draw calls)

- ✅ clip obstacles against ≤1 wall

### Focus

- ✅ on cancel npc focus re-focus world

### Inventory

- ✅ player only picks up guns when standing next to them
- ✅ prevent dropping a gun in a doorway, so guns don't intersect closed doors

- ✅ follow cam shows closable inventory toast
- ✅ support `take rob item:phaser`
- ✅ can `give rob item:book` and `take book from:rob`

- ✅ improve keychain icon e.g. lock
- ✅ inventory toasts -> toasts at top
- ✅ mobile inventory obscures player with phaser raised

- ✅ no "strafe" message or toggle when aim while sit/lie
- ✅ "aim blocked" toast and phaser end colour matches inventory

- ✅ why does npc focus need `inventory`?
  - needed to raise/lower/aim phaser

- ❌ restyle inventory icons e.g. darker

- ✅ refine drop inventory
  - can drop decor points on floor e.g. keycard
  - can only drop decor quads on meta.surface

- ✅ improve toast naming
  - drawn/aim for phaser raise/hold-space
  - look -> focal
  - recon-mode -> gaze-mode
  - follow -> followed
  - follow + gaze-mode -> tethered

### Performance

- ✅ try eliminate some draw calls

### Player and PlayerLight

- ✅ lockstep should support player better
- ❌ wasd player doesn't intersect others but saw planned movement intersect heads
  - is player dynamic sensor only used by wasd?
- ❌ saw wasd avoidance oscillation against follower

- ✅ faced npc too dark when not very far away

- ✅ LightSweep central lighter cone falls off linearly from midline

- ✅ long held r aims with pointer
- ✅ bug: sight mode: all hull doors showing

### Playground

- ✅ playground preserve npc position
  - an edit keeps `mapKey`, so no `onChangeMap`: nothing re-seated the crowd — see `w.npc.reseatAll`
  - ✅ should also work in other maps
  - ✅ saw npc walking in place
  - ✅ fix error on remove room containing player
    - TypeError: Cannot read properties of null (reading 'type')
    - `w.gmRoomGraph.getReachableUpTo(gmRoomId.grKey, (node) => node.type === "door" && w.d[node.gdKey]?.open !== true)`
  - ✅ fix `door-opening` TypeError reading 'hull' on save

### Perception and Spots

- ✅ hide external spots in sense-mode

- ✅ `spots --show` -> `spots shown`

- ✅ clean spots in Debug.tsx
- ✅ held open door has blue/purple lock and is persisted

- ✅ avoid main thread stall on show spot-overlay first 1st time via `0`

- ✅ sees rays should aim for center of head (not face)

- ✅ spotKey alias {grKey}-{id}, {gdKey}-{id}
- ✅ spots overlay toggle not grey if `spot_overlay` has run
- ✅ some cover spots don't provide cover

- ✅ spot overlay: white unreachable spots should be black

### Phaser and Psi

- ❌ refine mocked psi actions
  - tell them to crouch/walk-backwards/strafe-left/right
- ❌ blue/hollow laser dot when not over someone
- ✅ non-follow.aim mode click-to-shoot command
  - ✅ `pick meta.npc as:meta | aim $( playerKey )` since meta extends `{ npcKey, bodyPart }`
  - ✅ can fire via context-menu
- ✅ follow.aim mode lock-on aim
  - player + follow.aim only
  - `pick --long --drift meta.npc as:meta | aim $( playerKey )`
- ❌ saw `fire rob at:npc-0 part:head` fail without non-zero exit code
  - ✅ use `shoot at:npc-0 part:head`
- ✅ toast "phaser suppressed" -> "weapon suppressed"
  - phaser's can remain suppressed when move through shield
  - other weapons aren't but are suppressed when inside shield
- ✅ smg bursts: keep earlier shots flying, rather than `landAll` on relaunch
  - else hits beyond 15m land early, and earlier tracers vanish mid-flight
- ✅ can fire on mobile
  - can use contextmenu

- ✅ phaser -> phaser, pistol, shotgun, smg, rifle
  - remove phaser attachments
  - everything needs ammo
  - no charge up for pistol

- ✅ improve hitting animations i.e. can we eliminate "generic part"

- ✅ laser dot look direction tracks npc surface
- ❌ armour integrity indicator
- ✅ avoid phaser through wall when walk into wall
  - repro on run straight into wall from 1.5m away
- ✅ avoid psi-arm through wall when next to wall
  - seems fixed by "avoid phaser through wall" at least for wasd_delta-driven npc

- ✅ can hold space for more powerful phaser shot
- ✅ ensure phaser does not jiggle whilst raised
- ✅ phaser beam -> electricity

- ✅ fix psi arm while seated look to left

- ✅ look further with phaser raised i.e. at red dot if possible

- ✅ phaser rethink
  - show red dot when phaser raised
  - intersect npc
- ✅ phaser red dot supports decor quads too e.g. screen

- ✅ phaser beam should use 3D sees intersection for miss detection

- ✅ can strafe without raising phaser
  - double tap shift

- ✅ remove aim-freeze
  - can use slow-slider instead

- ✅ psi + click npc targets too
  - can "become" and issue commands
  - can target without line of sight
  - play "crossing" animation: generalized from only sit/lie

- ✅ standing aiming npc should avoid sitting non-aiming npc

- ✅  support shoot while sit or lie
  - ✅ sit
  - ✅  lie

- ✅ three eventualities related to npc focus and firing on limbs
  - missed (player)
  - dodged (target)
  - shielded (target) maybe needs effect

- ✅ psi raised shows breathing
- ❌ psi entrainment when target sleeps
  - Next I want to implement "turning" or "entrainment" in the case where the target npc is sleeping i.e.
- ❌ psi entrainment when target pacified
- ❌ player can place personal shield
- ❌ psi use cases
  - place shield, hide in room, distract onenter room, pacify
  - break stalemates e.g. believe player has moved elsewhere
- ❌ crouch needs justification
- ❌ instead of free-switch-player an endless supply of ancillaries?
  - maybe "isolated takedown" converts to ancillary

- ✅ sword/psi: cancel when do e.g. sit
- ✅ sword: no bodyPart defaults to head
- ✅ sword/psi: command for setting player's target
- ✅ psi: improve no-target animation

- ✅ sword -> phaser (only arms)
  - ✅ non-locked-on looks better: phaser
  - ✅ locked-on should look better
    - angle: (polar, azimuthal)
  - ✅ player psi/phaser targetting: `kamma`

- ✅ phaser action

- ✅ remove animation `idle-avoid`
- ✅ animation `gauntlet`
- ✅ add animation `primed` `attack`
- ✅ remove `primed` `attack`
- ✅ `gauntlet` -> `point`
- ✅ `demo_sword` (was `demo_attack`) plays `point` with `defensive` fallback near others
- ✅ `point` played into upper body was pointing upwards a bit
- ✅ strafe walking
  - Blockbench animations strafe_left strafe_right
  - `w.npc.move` supports `opts.strafe`
  - npc supports `npc.anim.face.aim` (point or angle); a look whilst strafing aims rather than stopping
    - forces `opts.strafe` i.e. need these animations
  - `move rob --strafe to:$( pick 1 )`
  - `pick | move rob --strafe`
  - `wasd_delta rob | move rob --strafe`

- ✅ investigate shooting effects
  - ✅ `demo_sword` has beam effect via `<Sword>` (from src hand to dst head, curving)
  - ✅ `demo_sword` forces strafe whilst wielding sword
    - expect look controls available for player e.g. `pick --long | look npc:rob --force`

- ✅ player can activate on desktop: `q` key
- ✅ demo command to lock sword on click
    - `pick as:meta.npcKey | map '(dstNpcKey, { w }) => w.swords.lock(w.player.key, dstNpcKey)'`
- ✅ player can activate on mobile

- ✅ refactor demo_sword into `<Swords>`
  - ✅ avoids pause handling e.g. lower/raise arm on pause/resume
  - ✅ `sword` mutates sword wield/sheathe/lock
    - `sword rob lock:npc-1`
- ✅ handle psi vs sword blend fighting
- ✅ on unsheathe weapon whilst moving strafe immediately

- ✅ beam is straight and mainly transparent except at target
- ✅ can lock on to body part

- ✅ can toggle sword for other npc
  - `w swords.toggle npc-3`

- ✅ new component `<Comms>` can draw reactive contour-like smooth lines around npcs
- ✅ restrict to player vs one other with transition for previous
  - draws contours from an npc towards another
- ✅ Comms -> Psi
  - only for player
  - `pick | demo_psi`
- ✅ reaches further distance
- ✅ pair with animation "influence"
  - ✅ influence -> psi-begin, psi-end
  - ✅ `psi-begin`: both hands touch temples
  - ✅ `psi-end`:  only right hand touches temple
  - ✅ `demo_psi` plays animations
  - ✅ remove `psi-end`, `psi-start` -> `psi`
  - ✅ tidy

- ✅ play `psi_avoid` nearby npcs

- ✅ clarify as ability
  - ✅ debug toggle "npc contextmenu" shows npc bubble on right-click
  - ✅ can modulate reach/speed/gap/fade/colour/opacity
    - ideally with controls
  - could listen to their thoughts in WorldSpeech
  - could suggest thoughts in WorldSpeech: angry, lethargic, restless

- ✅ `demo_psi` -> `psi` wrapping `w.player.psi`
- ❌ better ui for psi e.g. `pick --long meta.npcLabel | psi`
- ✅ integrate animations into `<Psi>`
  - `psi` is `w.player.psi` wrapper
- ✅ player can activate on desktop: `e` key

- ✅ `psi` only specifies targets i.e. does not read picks
  - in line with `sword`

- ✅ demo command to pick player's psi target
  - `pick as:meta.npcKey | map '(npcKey, { w }) => w.player.psi(npcKey)'`
  - maybe needs cleanup

- ✅ player can activate on mobile

- ✅ max-look on hold-space during aim too
- ✅ fire via aim (e) + hold-space + click (long or not)
  - indicated via large inventory icon (lmb or fingerprint)
- ✅ try fix long corridor aim issue -- nearby npc vs wall large delta
  - camera shows wall spot even if intersects npc first
- ✅ lmb fire can be confusing when using lmb to move
  - likewise with space-held and try click door switch
- ✅ m-key to fire
- ✅ cannot fire phaser during phaser_aim_avoid


### Shield

- ✅ improve shield phaser suppression
  - can raise weapon when not pointing towards shield
  - cannot turn into shield

### Unorganised Bugs

- ❌ npc labels should be invisible during object-pick

- ✅ why don't we see any floor wires in 102
- ✅ pause World while `move` then resume is jerky
- ✅ BUG only some room labels shown when change to map 301-101-301

### WorldSpeech

- ✅ can select text in WorldSpeech toast and modal

## Audio

- ✅ louder footsteps etc.

- ✅ phaser hit uses deep hum fx, also for walls
- ✅ muted by default with toggle in World

- ✅ sound fx
  - ✅ phaser raise/lower/charge/charged-fire/cool
  - ✅ open/close/lock/hold door
  - ✅ sit/stand/lie
  - ✅ psi sounds
  - ✅ change phaser fire
  - ✅ BUG footsteps in bed
  - ✅ put-down/pick-up item

- ✅ ui/audio
  - player footsteps track feet
  - nearby npc footsteps
  - phaser shoot/hit/ghost/armour/wall
  
- ✅ try web synth for background music

## Blockbench

- ✅ clean filenames
- ✅ add psychic attack animation (1st attempt)
- ✅ lie/sie animation head should rotate less

## Blog

- ✅ blog initial layout
  - ✅ can switch between pages
  - ✅ demo video
  - ✅ comments

- ✅ rewrite README.md

## Decorator

- ✅ Decorator refinements
  - ✅ can tilt e.g. screen, switch
  - ✅ Decorator can resize rect/circle/points
  - ✅ Decorator has better icon for points
  - ✅ Decorator dynamic decor has meta.shown
  - ✅ improve default decor point icon (not warn)
  - ✅ contextmenu
    - ✅ for background (create)
    - ✅ decor (edit)
  - ✅ key to select tool: Esc, p, r, c, q
  - ✅ can set 3d height 
    - live update of control
  - ✅ book, box, key
    - ✅ `book`, `box`, `keycard`, `phaser` decor, carried via `meta.item`

- ✅ route commands (jsh) `route_add` `route_rm` `route_init`
  - ✅ stored in `/shared/map/{mapKey}/path` alias `/shared/path`
  - ✅ `route_add` creates dynamic decor points as it builds
    - e.g. `pick 3 | route_add demo guard`
    - edges are decor too i.e. degenerate rects
    - omitted from dynamic decor persist, use `route_init` instead
    - cleans up on kill
  - ✅ debug option to show possibly partial routes
  - ✅ debug shows RouteStep label with value kind above nodes
  - ✅ can click route nodes (decor points) to toggle rich ui Html3d
  - ✅ refine Html3d UI
- ✅ NpcBubbles should use `w.html`
- ✅ new ui NavRoutes in packages/ui/nav-routes

- ✅ ui/nav-routes --> ui/decorator
  - decorate world map with dynamic points, rects, circles, icons, screens etc.
  - keep quad-label <-> html3d toggle
  - keep editor
  - discard notion of path
  - ❌ can group points/rects/circles etc.

- ✅ w.label should fade with rooms
- ✅ decor rect/circle should have meta.floor

## Inventory

- ✅ inventory bar: psi, phaser, keys, carried items

## Jsh and Jobs

- ✅ support basic multi-move
  - ✅ `act will kate follow:rob`
  - ✅ `act will kate follow:rob to:$( pick 1 )`
  - ✅ `act will kate follow:rob to:$( pick 2 )`
  - ✅ `pick --long | act will kate follow:rob`
- ✅ support `spawn mtf-2 scp-106 at:$( pick 2 )`
- ✅ replace pre-lockstep save + toast with manual CLI world save/restore
  - `level save {saveKey}`
  - `level load {saveKeyOrMapKey}`
  - `level {saveKeyOrMapKey}`
- ✅ reproduced tty copy issue by selecting with pointer then pointerup over World
- ✅ improve `phaser` command readability
  - removed
  - use `aim` or `shoot` or `inventory rob`

- ✅ move structure out of Scenarios
  - ✅ remove characters
  - ✅ move graphs into Decorator
    - modal shows graphs from other levels
  - ✅ graphs always directed
    - 101-only example `act patrol test-route npc:kate`
  - ✅ Decorator: graphs from other maps can be instantiated
  - ✅ Decorator: drag spawn supports doables
  - ✅ abstract conversation "pips" into `comms` run in PROFILE
  - ✅ try changing conversations to SCP e.g. extract from site
  - ✅ drop generated SCP conversations trees, instead:
    - `comms` provide js/jsh api for text + responses + actions
  - ✅ drop dialogue "pips" in favour of test-on-press
  - ✅ handle speech said too far away

- ✅ jsh `take` -> `head`

- ✅ saw `move: npc not found: /shared/pred/player` when I changed to map 102-only while you were building 102 hull symbol.

- ✅ reconsider turn when wasd_delta outputs nothing by perpendicular wall

- ✅ the error stack should include act subcommand e.g. by pushing onto stack

- ✅ Jobs: can be confusing whether process is paused due to World or explicitly
  - ✅ indicate process tags
  - ✅ put back process tag `always` and can set from ui

- ✅ support look at:angle
- ✅ Jobs uses allotment for 2 panes

## Manifest

- ✅ reskin Lore
  - room/door keys added as text directly and validated

## MapEdit

- ✅ 301 bridge curved surface with sink needs refined walls behind it

- ✅ MapEdit: can select sub-symbol without unlocking folder
- ✅ MapEdit uses allotment for 2 panes
- ✅ finish geomorph 101
- ✅ finish geomorph 302

## MCP

- ✅ "mcp testing" up until Claude's turn ends — see `docs/mcp.md`

## Media

- ✅ ask Claude to create some sub-symbols of 101

- ✅ need a smaller sink i.e. construct a new symbol specially.
  - ✅ extra--fresher--024

## Site and Theme

- ✅ fix for multiple tabs open overwriting saves
- ✅ SkipNet protocols ui
  - ✅ discard some inputs
  - ✅ succinct tooltips
- ✅ light mode darkness less dark on mobile?
- ✅ SkipNet layout refactor: avoid overlap and easily pan/zoom

- ✅ light-theme needs to be darker?

- ✅ tab selected GlobalMenu should open on enter
- ✅ option to flush old versions in netlify build
  - ✅ try ASSET_HISTORY_RETAIN=1 in netlify ui
  - ✅ verify https://lastredoubt.co/asset-history.json
  - ✅ set ASSET_HISTORY_RETAIN=10
- ✅ clarify why saw old decor.0.png on mobile
  - built sheets.json now has content hashes so can fetch images using `?v={hash}`

- ✅ light-theme wall skirts/trims look worse now
  - change ceiling hull/nonHull style

- ✅ light-theme
  - laser red dot more visible
  - cursor dark
  - selected blue spots more visible

- ✅ deploy on https://staging.lastredoubt.co/
- ✅ deploy on https://lastredoubt.co/
- ✅ remove https://staging.lastredoubt.co/
- ✅ setup umami analytics on https://lastredoubt.co/
  - https://cloud.umami.is/analytics/eu/websites
  - ✅ add script to head
  - ✅ witness page load
  - ✅ add some ui tracking for localhost/production
    - dev has toggle in GlobalMenu
    - uis-loaded event fires once
    - exit-or-hide event has at least 60s between firing

## By Dec 9th 2026

- ❌ scp attack animations (1st attempt)
  - ✅ same blockbench file `current.bbmodel`
  - ✅ new blockbench export `current-skins.glb` with scp models and animations
  - ✅ shove
    - ✅ shoved statues slide
    - ✅ downed npcs account for those standing on them
  - ❌ crush: stand/sit
    - ✅ stand
    - ❌ sit
  - ❌ slash: stand/sit/lie

- ✅ move stateroom--036 shower do=stand decor point closer to the wall
- ✅ group motion
  - not bootable so not default
  - ✅ can unpause `pick | move foo` whilst paused and specify many moves
  - ✅ can toggle WORLD_PAUSABLE ptag
  - ✅ WORLD_PAUSABLE toggle persisted for autorun commands
  - ✅ new navpaths overlay shows crowd destinations
  - ✅ improve colliding npc behaviour meets round corner
    - ✅ can pause/resume an npc during a move
    - ✅ `separate --debug` indicates issues
    - ✅ `separate on` in PROFILE
  - ❌ Decorator overlay
- ✅ move "sidestep" and "separate" toasts into WorldHud settings
- ✅ align "lockstep" toast with other
- ✅ long press npc should not say "..." any more
- ✅ overlay "decorations" -> "decor keys"
- ✅ review medic skin faces
- ✅ SkipNet has show desktop button also for mobile
- ✅ SkipNet Stack allows intermediate expand when all collapsed
- ✅ toggle crouch arm height issue
- ✅ aim tuck can still aim?
- ✅ account for longer phaser with attachments
- ✅ check guns through walls/doors
- ✅ head intersect problems
  - scp 1000 vs mtf-0 whilst walking into each other
  - scp 096 vis scp-106 whilst both walking
- ✅ potential bug: started lockstep whilst paused

## By Nov 30th 2026

- ✅ avoid jerky max-look on turn
  - ✅ avoid sharp turns
  - ✅ 103 where max-look should be blocked by tall obstacles
- ✅ selected npc more visible whilst sit/lie
  - npc label now blueish with square brackets
- ✅ rmb/long-press obstacle moves player to respective doable
  - currently player wasd needs pick to enter/exit off-mesh doable
  - `pick --right meta.do` desktop
  - `pick --long meta.do` touch
- ❌ try repro oscillating max-look after recent stop while semi-angled
- ✅ initial "compiling shaders" busy message seems late on 1st boot
- ❌ model shoulders lower?
- ✅ cannot pick npc labels
- ✅ can alternatively draw phaser into body rather than stop aiming
  - blockbench animation
  - configurable: mtf by default use it
- ✅ try make sidestep aside faster
  - related to `wasd_delta`?
- ✅ scp animations
  - scp-173 doesn't feel pain
  - scp-173 spawns instead of walks
- ❌ maybe only one is pickable, but support multiple "selections" via decorator or jsh
- ✅ longPress picked npc becomes lastPicked
- ✅ `pick n` creates World toast
- ✅ jsh-prelude -> autorun-world-jsh

## By Nov 28th 2026

- ❌ can expand/collapse all SkipNet code-fences
- ✅ initially pick player so lastPicked more natural
  - first map load only
- ✅ towards d-class experiments
  - ✅ wall-mounted `decor speaker`
  - ✅ can speak through speaker
    - `say listen to me carefully with:rob via:speaker`
  - ✅ shields
  - ✅ locked doors
  - ✅ lit d-class in disconnected room
  - ✅ hazardous reading material
    - can use extant `decor book`
- ✅ scp skins
  - 50 total skins
- ✅ npc skin fx
  - `fx rob none`
  - `fx rob ghost`
  - `fx rob noir`
  - `fx rob stop-motion`
- ✅ scp animations
  - ✅ scp-173 idle statue motion
  - ❌ crawling
  - ✅ scp-096 idle head in hands
  - ✅ scp-096 idle drawn-back head in hands
  - ✅ scp-096 walk head in hands
  - ✅ scp-106 idle stopped
  - ✅ scp-106 walk stopped
  - ✅ scp-049
  - ✅ scp-035
  - ✅ scp-017
  - ✅ scp-1000
  - ✅ scp-650
- ✅ ra-1 skin refinement
- ❌ tethered mode
  - double-r to turn off too
  - can tether to other npc
- ❌ crouch strafes by default
- ✅ saw phaser lowered through closed door when nearly entered
- ✅ initial World load slowdown so allotment responsive
- ❌ decorator inspector toggles off/on on world pause via escape?

## By Nov 24th 2026

- ✅ SkipNet refine
  - ✅ improve SkipLib top menu
  - ✅ refine code-fence component
    - ✅ only show comment by default
    - ✅ can expand to show code
    - ✅ can specify `@bootable`
    - ✅ can specify `@default` `@default=mobile` `@default=desktop`
    - ✅ World pause initially has persisted "autoboot" checkbox which runs defaults
  - ✅ article pickers should use "pop out" icon on right
  - ✅ improve sidestep ui
    - ✅ cleaner ui
    - ✅ per-npc overrides

- ❌ narrator ui
- ✅ avoid World hogging resources on load

- ✅ change command `sc` to `graph`
  - scenarios no longer exist
- ✅ mobile paused should allow one-finger to rotate camera too
- ✅ remove numeric shortcuts for sight/sense/ship-mode
- ✅ can only enter ship-mode via long-press on WorldMenu button

- ✅ improve phaser hit animations
  - blocked/ghost are fine
  - collapsed/pacified use npc-clutch along with old clips
  - killed fall, can be trodden on, saved with map, associated sounds

- ✅ review skins again
  - ✅ more contrast for mtf-1 and mtf-2 bodies
  - ✅ add a lot more

- ✅ refine phaser gfx
  - ✅ phaser itself
  - ✅ hud/decor icon
  - ✅ beam

- ✅ `spawn` revives by default
- ✅ can `spawn` someone dead
- ✅ saw npc speak near player via window yet conversation partial
  - ✅ add shield to window--001
  - ✅ add shield to other windows
- ✅ rethink keys: , . /
  - ✅ directional wasd: l , . / overrides existing keys , . /
- ✅ keyboard shortcut to leave tty and return to world
  - Escape
- ✅ keyboard shortcut to change Tab currently focussed
  - Ctrl + Backtick
- ✅ helper ui pointing user towards SkipNet video
  - also update GlobalMenu About modal

- ✅ fix black flash on edit 102
- ✅ simplify assets.json
  - assets-edit.json
  - theme.json
  - layout/{gmKey}.json
- ✅ add hull symbol 303
- ✅ `level` command changes maps
  - it fails when a map change in progress
- ✅ can rename non-current map

- ✅ try fix keyboard-copy tty issue
- ✅ maybe l,./ changes to arrow keys
- ✅ debug_skins should use spawnMany

- ✅ replace panel split buttons with drag-tab-split

- ✅ fix strange looking off-shoot broad-walls in 303 sight-mode
  - broad walls have dark hatching which fades from top

## By Nov 18th 2026

- ✅ JobsLibrary -> Scenarios -> SkipNet
  - ✅ `SkipNet` has own customisable layout (sub-allotment)
  - ✅ move sidestep debug ui here
  - ✅ move JobsLibrary into SkipNet
  - ✅ can instantiate Jobs in SkipNet
  - ✅ start npc-docs
    - ✅ use mdx
    - ✅ e.g. npc-controls, npc-player, npc-inventory
    - ✅ e.g. npc-hide-n-seek, npc-patrol, npc-sidestep
    - ✅ restyle SkipNet to look separate
      - https://scipnet-terminal.web.app/
      - consider draggable document style i.e. not allotment
      - react-grid-layout
      - mobile view (small t-shirt)
    - ✅ consider moving jobs into overlay for Jsh
    - ✅ restyle articles
      - compact mode only shows commands
      - merge stuff into top bar
  - ✅ absorb Blog component into SkipNet
  - ❌ tldr only contains most common
    - label only (code viewable by running)
    - individual persisted params with history
  - ❌ return to Scenario and start acting them out
    - ✅ support `act {npcKey}` format
      - `act kate count:3 down` or `act count kate from:3`
      - `act kate avoid:rob`
    - ✅ hide-and-seek sketch
      - can `act hide kate from:rob` fails if dst has nearby (1.5m) spot visible by rob
      - can `act kate avoid:rob` fails if dst's nearest spot may be seen by rob
      - can `act kate count:3 down`
      - can `act count kate from:3 to:0`
    - 🚧 guard-and-intruder sketch
      - ✅ `act guard room:{grKey}`
      - ❌ try provide structure via dfas with synchronising words
      - ✅ `sc save patrol/patrol-route path:[[17.5,10.4],[17.5,11.4],[16.5,10.4]] npc:guard-0`
      - `act patrol test-patrol`
      - `act patrol path:[[17.5,10.4],[17.5,11.4],[16.5,10.2]] g1,g2 watch:nobody`
      - ✅ patrols -> graphs
        - `sc save graph/test ...`
    - meeting-in-secret sketch
    - breach-and-clear sketch
- ❌ Blog component is list of videos

## By Sep 20th 2026

Cleaned old todos...

- ✅ BUG on save shell.ts terminal profile does not run
  - Cannot destructure property 'ttyShell' of 'sessionApi.getSession(...)' as it is undefined.
    - Refresh Jsh works when caught by error boundary
  - now only restarts
- ✅ BUG npc animation out of sync after save npc.ts (?)
- ✅ BUG on collapse/expand should persist pane dimensions
- ❌ BUG need two ctrl-c for while loop walk?
- ❌ BUG saw auto door close with nearby npc
  - maybe door was closing and didn't open quickly enough
- ✅ BUG on lock door and save Decor we lose switch tint
  - maybe just stale while paused
- ❌ BUG after hmr and `spawn` sometimes mesh not shown, yet can refetch query "template-gltf"
- ✅ BUG MapEdit asking to save draft changes onchange when there are no changes
  - fixed case where selecting something makes symbol dirty
- ❌ BUG `drawGm` (Floor): "SWEEP" probably poly union issue

- ❌ can override edit g-301--playground.json in dev
  - currently can only save as draft
  - manually created, mentioned in [./map-edit.md](map-edit.md)
- ❌ obstacle resizing can be confusing
  - rotation is "determined" by the symbol's dimensions and the graphics appearance within it
  - only rect resizing supported, not path
- ✅ BUG assets.json decor orient changing for no apparent reason?
  - mostly in 101 so maybe needs re-save?
  - possibly related: remove symbol, save, undo, save (delta exists), save (delta removed)
  - used normalizeDegrees
- ✅ BUG npc arms through locked door
  - ✅ open doors initially and onchange map
  - ✅ open doors on hmr (NPCs.tsx, World.tsx)
  - ✅ get too close
    - unlocked: open door
    - locked: prevent via door areas

- ❌ investigate larger walk around params with fallback to params permitting free motion around parked
  - try tween collisionQueryRange between 1 and 0.7
    - useful when two parked npcs face each other ~ 1 npc apart
    - could ping neighbours and reduce when two are close
- ❌ idle-left with left-leg forward
- ❌ idle-right with right-leg forward
- ❌ `npc.setMoveType` walk, run, shuffle
- ❌ fetch gltf json so can cache-bust
  - we hmr gltf now
- ✅ onchange map sealed doors are staying sealed
- ✅ try fix mobile persist issues via `visibilitychanged`
  - we'll wrap useBeforeunload and ensure callback only called once
- ℹ️ minecraft skin templates
  - https://minecraft.fandom.com/wiki/Skin#Templates
- ✅ MapEdit: on start drag should not select text
- ✅ MapEdit: pointer out not disposed somewhere
  - needs repro

- ✅ BUG parsing?
  - mvdan-sh parse works
  - convertMvdanShToJsh.File works `withParents(convertMvdanShToJsh.File(parsed.file))`
  - ✅ npm braces is crashing
```sh
expr {refinedOutline:[{x:11.12,y:2.91},{x:11.55,y:2.58},{x:11.99,y:2.31},{x:12.46,y:2.06},{x:12.95,y:1.86},{x:13.45,y:1.7},{x:13.97,y:1.59},{x:14.49,y:1.52},{x:15.01,y:1.5},{x:15.55,y:1.52},{x:15.55,y:1.52},{x:15.55,y:1.52},{x:16.07,y:1.59},{x:16.58,y:1.7},{x:17.09,y:1.86},{x:17.57,y:2.06},{x:18.04,y:2.31},{x:18.48,y:2.59},{x:18.9,y:2.92},{x:19.06,y:3.06},{x:17.68,y:3.06},{x:17.38,y:2.9},{x:17.12,y:2.9},{x:16.84,y:3.06},{x:16.15,y:3.06},{x:15.9,y:2.9},{x:15.63,y:2.9},{x:15.35,y:3.06},{x:14.66,y:3.06},{x:14.38,y:2.9},{x:14.16,y:2.9},{x:13.85,y:3.06},{x:13.16,y:3.06},{x:12.88,y:2.89},{x:12.66,y:2.89},{x:12.36,y:3.06},{x:10.95,y:3.06},{x:10.99,y:3.02}]}
```

- ✅ BUG change map to 301-101-301 and dynamicLight fails to propagate through some doors
  - fixed by saving texture.ts (hmr)
- ✅ BUG Jobs: sometimes interactive process 0 shows green although killed
  - need repro
- ❌ could cover up curved room raymarching woes
  - maybe `Walls` can vary opacity
  - provide additional Walls in MapEdit
- ✅ BUG npc position after change map
- ❌ BUG door open wrong way around during raycast of dynamicLight
  - sporadic due to hmr?
- ❌ improve transition dark-theme -> light-theme
- ✅ fix npc final turn when ends near nav border

- ❌ move path parsing code out of vite plugin file, to support hmr
- ❌ warn if symbols "above" walls in symbol


## By Sep 18th 2026

- ✅ easier to run scripts
  - ℹ️ e.g. spawn, focus, pick-to-move
  - ℹ️ will need to connect to a tty
  - ✅ create `packages/ui/jobs` via `pnpm gen-ui`
  - ✅ hook up to ui.store
  - ✅ copy over `PsList` from npc-cli-next and get it working
  - ✅ ensure messages are being sent by session
    - i.e. get it working again
  - ✅ spawning background process should auto-update `Jobs`
    - `pick | move npc:rob &`
  - ✅ ensure message send on kill
    - `sleep 3 &`
  - ✅ implement `reboot`
    - process.reboot not defined until after start so always show reset buttons
  - ✅ remove `reboot`
    - too complex yet not complex enough to handle future desires which should sit in JS world
  - ✅ avoid recompute `state.ordered`
  - ✅ clean component
  - ✅ extend component
    - ✅ tidy dead processes
    - ✅ historical record of source code

- ✅ Jobs: initial stability
  - ✅ indicate when tty-{i} is not mounted
  - ✅ can copy old scripts
  - ✅ BUG can kill `pick | move npc:abe along &` immediately in Jobs
    - ✅ try-catch every cleanup with logging
    - ✅ try-catch every pause with logging
    - ✅ try-catch every resume with logging
    - ✅ fix `move` cleanup/pause/resume
  - ✅ split `move` into `move_const`, `move_next`, `move_lazy`
    - ✅ `move` uses `moveHandlingFactory`
    - ✅ `moveHandlingFactory` preserves clones of "targets"
    - ✅ `move_const`
    - ✅ `move_next`
    - ✅ `move_lazy`
  - ✅ un/pausing tty should be reflected in processes
    - added button in header too
  - ✅ Jobs can send reset signal
  - ✅ improve `move` reset
  - ✅ clean event handling
    - ❌ reset handled at-process-level although can supply callback
      - e.g. `() => api.flush()` for `move_lazy`
    - ✅ reset by kill then re-reun
    - ✅ pause handled per move/look via `catch(handlePauseError)`
    - ✅ fade is not interrupted but pauses after resolve
      - fade can be rejected on respawn or remove npc
      - but in other cases we should wait for fade to complete
  
- ✅ Jobs has library of commands
  - provided via markdown
  - runnable
  - editable


- ✅ can pause/resume `move`
  - rewrite so that immediate pause/resume are possible
  - all variants use `pendings` which we can insert into

- ✅ remove `packages/ui/demo`

- ✅ refine unreachable nav via locked door
  - ✅ do not go right up to locked door
  - ✅ more robust: fallback to centroid
  - ✅ avoid jerky animation when immediately fail
  - ✅ also for very close target

- ✅ refactor WorldMenu lights submenu:
  - Rooms + 3 icons should be moved up-one-level, relabelling "Rooms" -> "Room lights"
  - Remove "Ambient" slider (already have at top-level)
  - Npc select + npc radius/lit go up-one-level, organized into "player" subsection
    - onchange select change the `w.player.key` to that npcKey and ensure dynamicLight target updated

- ✅ replace `meta` by `at` i.e. decor query against single point
  - `at $( pick 1 as:point )`
  - `at $( pick 1 as:point ) | map meta.y`

- ✅ doors can use any decor icon
  - technically restricted to list `doorIconKeys`

- ❌ cleanup door icons i.e. add decor, refine list, specify in maps
  - ❌ https://game-icons.net/1x1/delapouite/towel.html
  - ❌ try https://thenounproject.com/search/icons/?q=Psychology
  - ❌ door status
    - auto (auto open/closes for npcs)
    - manual (only auto opens when accessible by npc)
    - unlocked
      - public
      - free (unallocated)
      - emergency access
    - locked
      - private 
      - joined (locked open)
      - quarantine (lock down)
  - refine random list

- ✅ door meta.manual
  - ✅ forces door.auto false
  - ✅ does not open unless npc about to walk through it
  - ✅ does not auto-close
  - ✅ can be closed via `close g0d20`

- ✅ auto doors close when all nearby npcs are not moving
- ✅ manual door closes when no nearby npcs, unless locked
  - also closes when unlocked and closable
- ✅ manual door can be closed when all nearby npcs are idle
- ✅ manual door can be locked open
- ✅ locked door auto closes when no npc inside

- ✅ npc should not intersect locked door
  - use queryFilter
  - extend door areas in web worker

- ✅ BUG doors hmr
- should preserve locked doors on hmr
  - probably extend useWorldEvents

- ✅ remove door icons

- ✅ doors have `proximity` boolean
  - auto doors default true i.e. don't close until no npcs nearby
  - manual doors default false i.e. can close when npc nearby
  - can specify via `meta.proximity`
  - hull doors default true even when if not auto
- ✅ hull doors should not auto-open unless specify meta.auto

- ✅ BUG tty-0 run `pick` interactively then try to run job
  - launching `pick | move npc:rob` in background didn't resolve until interactive `pick` killed

- ✅ BUG reachable prefix not working
  - repro 301 g0r15
    - door locked
    - npc moves towards dst rather than doorway
  - related to locked door and window?

- ✅ on remove tty, Jobs should disconnect

- ✅ improve hidden pane ui
  - ✅ restore button more prominent
  - ❌ seeing stale entries in ui.store on mount
    - OK because they have `everSeen` false
  - ✅ uis should not mount when in hidden pane
    - repro: saw tabs-0 and children world-0, tty-0
  - ✅ pane size wrong on expand

- ❌ mobile extra zoom indicator only when extra-zoomed enough

- ✅ BUG rm: foo: only /home/* writable

- ✅ improve between map consistency
  - ✅ wrongly persisted locked doors on 301
  - ✅ door should be initially open if npc in doorway

- ✅ remove background color related code including stripes

- ✅ unclear how to light npcs "behind the scenes"
  - ✅ can explicitly light npc via debug option + long-press
  - ✅ try extend postFx circular cut out with "used rooms"
  - ✅ fade boundary -- also fixes "ray beyond rooms"
  - ✅ fade in/out over time
  - ✅ fade by instance rather than fragment
    - much better performance
  - ✅ show broad walls whenever adjacent to visible room
  - ✅ fix map 301-101-301
  - ✅ fix some outlying obstacle skirts
  - ✅ fix inaccuracies
    - ✅ find more neighbouring rooms
    - ✅ avoid partial walls
    - ✅ invisible decor instancedmesh occlusions
  - ✅ npcs should not be suddenly visible
  - ✅ focus mode hides faded rooms
    - keep darkened mode for map
  - ❌ in focus mode can see neighouring rooms
  - ✅ onchange map seeing isolated doors and decor quads
  - ❌ nearby door to large room should not show whole room?
  - ❌ pick does not restrict by room
  - ✅ try extend fade rooms by all lit npcs
  - ✅ move "Lit npcs editable" (long-press-light) into sub-icon of mode button
    - show little pen icon bottom-right

- ✅ lit npc extras
  - ✅ npc in doorway lights both rooms
  - ✅ light npc in doorway should light both rooms
  - ✅ refine playerLight reachable via window
    - ✅ can relate window to door (line of sight)
      - window symbol: name=window
      - door symbol: sees=window
    - ✅ parser generate binary relation sees
    - ✅ move relation.sees into client-side GmRoomGraph node.lineOfSight
    - ✅ show in debug modal
    - ✅ fade-rooms: only traverse windows in player's current room or reachable from open doors via `relation.sees`
  - ✅ need visual indicator when light npc under all modes
    - ❌ maybe npc bubble button
    - ✅ try using "say ui" instead
  - ✅ mode 2 should show npcs as black
  - ✅ handle unlit npcs in same room as lit npc

- ✅ park can avoid doorways somehow?

- ✅ focus-mode: fade-wiped npcs are not visible (no draw call)

- ✅ follow cam simplify
  - force center
  - remove crosshair

- ✅ window obstacles have meta.{window,windowId,gwKey}
- ✅ obstacles skirts can be picked as their associated top

- ✅ can pick inside faded-rooms normally in map-mode

- ✅ modes rename: prod/dev/qa
- ❌ robot-0 may need replacing
  - ✅ maybe head just needs shading

- ✅ hull door flicker on switch modes 1 <-> 2

- ✅ world instances should share more queries
- ✅ cannot connect one world to another but works if I try other way around
- ✅ initialisation animation issue on add world tab

- ✅ demo_auto_nudge should avoid being nudged on become idle
- ✅ improve Floor
- ✅ try improve Walls: no prod-mode door half-seg + add wall skirts

- ✅ brightness 2 --> 1
  - remove directional lights
  - ambient light brightness now `π`
  - remove `rgba(0, 0, 0, 0.7)` Floor overlay
  - adjust WorldMenu brightness control

- ✅ need a "room labels" instancedMesh for top-down view
- ✅ move camera-mode follow inside camera-mode canonical

- ✅ `park` should avoid blocking a choke point
  - ✅ stash changes to be restored after local boundary pixel-lookup
  - ❌ nav boundary canvas-per-gmId for fast parking-reasoning
    - became a worker change but will try other approach
  - ✅ restore and rewrite

- ✅ saw npc can stuck on another shake turn back-and-forth unnaturally
- ✅ basic script to only move selected npc
  - ✅ variant which only moves player
  - ✅ use `demo_selector path:/shared/selected prevPath:/shared/selected-prev`

- ✅ new approach via jsh/world/pred.ts
  - ✅ jsh modules can export const SHELL_ACTS of type `Partial<JshCli.SHELL_ACTS>`
  - ✅ inferred shellActsList is executed on HMR
  - ✅ pred.ts stores event callback at `/shared/pred/event`
    - ✅ hmr stable
  - ✅ remove SHELL_ACTS approach and use sharedFolder instead
  - ✅ useWorldEvents supports key-callback-pair handlers
    - key for idempotency
    - callback for separation e.g. resolve `/shared/pred/event`
  - ✅ `pred` tells useWorldEvents to use key-callback-pair
    - ✅ idempotent e.g. can be run in shell profile
    - ✅ set-player event
    - ✅ track various predicates
      - everPicked: `Set`
      - lastPicked: `null | string`
      - picked: `Set`
      - player: `null | string`
  - ❌ auto-add listener on connect
    - remove `pred`
    - remove `source` from profile
  - ✅ default profile has `awaitWorld` and `predicates`
    - remove world profile
  - ✅ put event listener at `/shared/event/pred`
  - ✅ support change map
    - `/shared/map/{mapKey}/pred`
    - copy from onchange map
    - copy to onchange
  - ✅ derive selector rings from /shared/pred
  - ✅ clarify multi-selector meaning relative to controls
    - can move player
    - can move last picked
    - otherwise leave blue selectors

- ✅ improve load perf

- ✅ remaining issues
  - ✅ shell error handling: `api.get(path)` when process has already terminated
  - ✅ obstacle skirts should not reach below floor
    - floor depthWrite false causes issue
  - ✅ `spawn` should snap to mesh by default
    - provide 0.5 leeway
  - ❌ npc sphere wipe should happen after rest of room darkens
    - otherwise can see flicker
  - ✅ prod shows npcs as black too
    - can remove visibility optimisationx
  - ❌ pick spot should be dark
    - also tried moving to obstacles via relaxed getClosestPoly
  - ✅ mobile initial touch delay
  - ✅ flatten WorldMenu
  - ✅ maybe free azimuthal
  - ✅ saw npc intersect unlocked door
    - need repro
  - ✅ lock too small to pick on mobile
  - ✅ fix slow stepping near boundary
  - ✅ on first bootstrap should be zoomed in at angle
  - ✅ initial follow player too bumpy
    - "look at" too
  - ✅ fix "keyboard copy text from tty"
    - in particular on lost focus while text selected should be able to click tab and refocus without losing the selection
  - ✅ simplify `lock $( pick as:meta.gdKey 1 )`
    - `pick_gd_key`
    - `lock $( pick_gd_key 1 )`
  - ✅ support park multiple npcs
    - ✅ in `w.e.park`
    - ✅ as `park foo bar baz`
    - ✅ refine animation
  - ✅ mobile fixes
    - https://github.com/rob-myers/npc-cli-vite/pull/4
  - ✅ canonical zoom-in sometimes jerky
    - late azimuth
  - ✅ saw player fail to arrive when spawning npcs
  - ✅ faster `w.npc.getClosestPoly(npc.position).nodeRef`
    - is nodeRef already available?
  - ✅ park offloads computation to worker
    - jsh.worker booted from app package
    - jsh.worker imports world.worker
    - jsh.worker can yield event-loop
  - ✅ World has physics.worker, separate from jsh.worker
  - ✅ jsh.worker now extends nav.worker from World
  - ✅ try avoid intersect npc arms
    - ✅ idle-avoid leans back (fable + mcp)
    - every 0.5s if idle has nearby walker then
    - leanAway also turns towards (clamped ±30deg)

  - ✅ fix original npc skin flash on hmr
  - ❌ fix connect world
    - could not repro issue
  - ✅ move leanBack into demo_lean_back

  - ✅ sometimes turn initially when move
    - useful when facing wrong way and start close to idle npc
  - ✅ remaining cases e.g. npc fails to walk around npc on internal boundary corner
    - this can happen in 301 bridge when npc parked in lower-right corner of table in briefing room

  - ❌ can `move npc:rob to npc:abe`
    - not canonical enough

  - ✅ strengthen park
    - improve park ordering
    - do not park unparkable (but park others) + throw error
  - ✅ split world const into const.env and const.npc
  - ✅ bug where walking npc gets stuck oscillating near idle's boundary
  - ✅ try provide more leeway around unparked
  - ✅ refactor parked as predicate
    - ✅ fixes unparked on refresh via save/restore per map
    - ❌ each npc's avoidanceRadius could be a fixed function e.g. `(npcKey) => sharedFolder.pred.parked.has(npcKey) ? ... : ...`
    - ✅ could apply on "spawn" or "spawned-many"
  - ✅ pad command should be like park
    - ✅ fadeSpawn to location with enough padding around npc
    - ✅ support multiple npcs, can fail for some
  - ✅ provide controls which turn on long click
    - `pick --long | move rob` works but throws ongoing pick-n-move with "move: look again"
    - useful for repro nav 
    - ✅ try implement `move force`
    - ✅ `force` -> `--force`
    - ✅ tldr.md uses `force`
  - ✅ `pick --long` via js opts instead of getopts
    - weirdly we cannot write `pick long` due to collision with filter syntax
  - ❌ simplify tldr.md commands npc args
    - npc:rob useful for editable fields
  - ✅ running should vary between animating "walk" and "run"
    - ✅ improve arrival animation when other npc is blocking
    - ✅ run arrival animation too fast
    - clean up implementation


## By Jul 30th 2026

- ✅ switch light-theme and dark-theme
  - default dark-theme
- ✅ light-theme changes lights
  - ✅ forces intensity 1, restore on dark-theme
  - ✅ suppresses lighting ui
- ✅ light-theme can show dynamicLight
- ✅ light-mode and dark-mode switch postprocessing shaders for dynamicLight
  - partition
  - simplify new shader
- ✅ npc skins have meta.brightness as pair `[lightBrightness, darkBrightness]`

- ✅ improve room light outlines
  - ❌ in light-theme show outlines (not lit)
    - modify dark-theme via top-level slider instead
  - ✅ outlines include all doors

- ✅ tty supports `/shared`
  - `echo 'Hello, world!' > /shared/msg`
  - persisted and rehydrated
- ✅ `move` support paths to `npcKey` rather than only literal
  - ✅ local path `npcKey` or `~/npcKey` or `/shared/npcKey`
  - `pick | move npc:/shared/npcKey to:$( pick 1 )`

- ✅ auto unlocked door cannot close on npc just exit doorway
  - does not happen if we move again

- ✅ BUG decor hmr onchange decor/foo.svg

- ✅ clean fadeSpawn
- ✅ room labels represented as decor
  - `w decor.byRoom.0.1 | split | filter 'x => x.meta.label'`

- ✅ add "screen" as tilted decor quad
  - ✅ add decor image

- ❌ prevent bubble fade while paused
- ✅ clean MAX_DOORS_PER_GEOMORPH comment
  - can use e.g. 64 and no longer in sync with Doors.tsx

- ✅ fix npc bounds i.e. on Lie and complete animation recompute bounding sphere

- ✅ BUG animation stops sometimes when go idle
- ✅ go thru skins
  - ✅ fix medic-0 foot texturing
  - ❌ improve general-0
  - ✅ add a couple more
- ✅ remove shuffle-back animation
- ✅ npc: unify state.lookAtPoint and updateLookAt
  - now have `npc.look` and `npc.anim.lookTick`
- ❌ BUG locked door opens when npc close enough to nearby sensor
  - `w e.toggleLock g0d31`
- ✅ abstract npc animation logic into class
- ❌ change lighting from "loop thru radii in shaders" to "multiply by texture"
  - the lighting was already efficient i.e. precomputes two relative light sources per instance
- ✅ on idle should pin in front otherwise npc "slides back"
- ❌ world context menu?
- ❌ check glsl fallback e.g. incognito or force
  - Walls and Doors don't draw i.e. too many
- ✅ support deleting maps from MapEdit

- ✅ extend existing symbols with missing decor
  - ✅ stateroom-012 has decor key=switch
  - ✅ BUG thumbnail wrong for transformed decor: origin?
    - packages/app/public/symbol/stateroom--012--2x2.thumbnail.png

- ✅ do not recompute all symbols when only edit a hull symbol (DEV)
  - ✅ done in prod for hull-symbols
  - ✅ use sub-stratification
  - ❌ could do client-side and ignore server update
  - ❌ createLayout optimization
    - saw `48ms`

- ✅ ISSUE obstacle sprite-sheet when polygon aabb overlap
  - e.g. bridge--042: curved window vs. adjacent desk
    - when adjacent can fix via same height
  - technically can fix by creating an "extra symbol"

- ❌ try deform limbs of blockbench model, saving as separate file

- ✅ shell refinement
  - ✅ finish migrating semantics
  - ✅ provide `modules` so can `import util`
  - ✅ fix ctrl-C for `poll`
  - ❌ BUG `echo foo | map 'x\n=>x'`
    - technically string does not define a valid js function so is interpreted as a string
  - ✅ Tty has /etc/{util.sh,util.js.sh}
  - ✅ STOP bug: appears initially in e.g. 3rd tty
    - seen profile fail to load too
  - ❌ improve `[undefined, undefined, undefined]` output of `call '() => document.documentElement.childNodes' | map Array.from | log`
  - sometimes on hot reload need to ctrl-c


## By Jul 19th 2026

- ✅ custom decor preserved on hmr

```sh
# repro
source /etc/demo.js.sh
demo_add_decor
w decor.byKey | keys | split
w decor.byKey.test-decor-point
# save Decor.tsx
w decor.byKey.test-decor-point
# w: selector not found: decor.byKey.test-decor-point
```

- ✅ decor fixes
  - ✅ fix custom decor quad
    - no issue we need to use respective decor image
  - ✅ fix flipped decor
  - ✅ can specify decor quad height via meta.h
  - ✅ can pick decor quad
    - 🔔 cuboid MUST not intersect other geometry else pick can be occluded
  - ✅ can render decor point via meta.shown
    - ✅ can pick
    - ✅ fix rotation
    - ✅ decor point has transform
    - ✅ fix flip
    - ✅ scale/position now wrong
  - ✅ icons should be "filled in" so we needn't rely on "cuboid" for pick
    - for number-zero, number-one, arrow-boxed
  - ✅ Debug points can be picked
  - can remove custom decor
    - ❌ track gaps

- ✅ runtime decor
  - ✅ render runtime decor as separate instancedMesh
    - ✅ can remove `w decor.remove test-decor-point`
    - ❌ remove def.{x,y} and only use def.transform
      - instead def.transform overrides
    - ✅ can pick
  - ✅ remove instance via swap with last
  - ✅ more explicit hmr i.e. recompute gmRoomId
  - ✅ shell function for removing runtime decor
    - `remove` also replaces `clear`
  - ✅ show static/runtime decor rect/circle when meta.shown
    - ✅ fix initially white runtime decor rect/circle (saving Decor changes to green)
    - ✅ bug when `remove test-decor-rect` when `demo_add_decor` twice
      - auto remove extant on create
      - remove decor also removes from grid
    - ✅ simplify code in Decor
      - ✅ can tint static or runtime decor
        - `w e.toggleLock g0d23`
        - `w decor.tintDecor blue test-decor-rect`
      - ✅ simplify shader code
        - could pre-render circle/rects but won't like as good
        - for the moment we'll accept the complexity
  - ✅ can create colliders from decor rect/circle
    - ✅ can manually create a collider
      - `demo_add_colliders`
    - ✅ improve debug colliders
    - ✅ decor rects are being rendered wrong
    - ✅ runtime colliders should survive rebuild world
      - 🔔 saving physics.ts loses worker.store
      - 🔔 hot reload store trick does not work maybe because worker "self" destroyed?
      - ✅ instead, send the runtime decor defs in "rebuild payload"
        - ✅ aligned `demo_add_decor` and `demo_add_colliders` preserves colliders on hmr
        - ✅ align "colliders" with "decor" i.e. rect/circle collider created only via decor
          - w.decor.create
          - w.decor.remove
      - ✅ clean away old approach
    - ✅ hook into `w.decor.create`
    - ✅ verify events
      - `events /-collider/ | map meta`

- ✅ can log draw calls from WorldMenu
- ✅ reduce draw calls
  - avoid multiple materials where possible
  - avoid THREE.DoubleSide where possible

- ❌ npc has selector quad
  - restyle label instead

- ✅ npc labels should match animation e.g. sit, lie
- ✅ support `look`

- ✅ hide speech bubbles whilst looking down from above
  - two modes: "looking down" and not, based on camera polar angle
  - ✅ whilst "looking down" contract speech bubble
  - ✅ can indicate they're talking via ellipsis added to their unique label
    - `label npc:rob speaking`
  - ❌ whilst speech bubble contracted can temporarily view its contents
  - ✅ fix translate/resize on mobile
  - ✅ hide speech bubble whilst top down, after all
  - ✅ when `npc.labelStyle.speaking` show icon rather than ellipsis
    - icons should always be decor
    - ✅ `w.decor.imgForOtherText['speech-bubble']`
  - ✅ if top down and `say npc:foo bar` then see flicker
  - ✅ demo_log_speech outputs speech in terminal
  - ❌ initial (sans resize) bubble width based on text length

- ✅ speech bubble extras
  - ✅ fade in 
  - ✅ fade out and auto-delete
  - ✅ clean Html3d
  - ✅ clean NpcBubbles

- ✅ speech bubble pointer events redo
  - ✅ by default pointer-events-none except interactive toggle
  - ✅ interactive toggle permits resize when interactive
  - ✅ after timeout become non-interactive
  - ❌ does not fade when translating or resizing
    - can pause and translate/resize
  - ✅ clean

- ✅ remove w.bubble.topDown using w.view.topDown instead
- ✅ speech bubble remembers offset after dispose and re-create

- ✅ mobile camera changes
  - isolate pinch-zoom from rotation
  - pinch-zoom has more effect
- ❌ clean camera-controls
  - no need

- ✅ camera-controls snapAzimuth shows rotation until half-way then snaps
  - ✅ cameraMode is a CameraControls prop and persisted in WorldView
  - ✅ can change polar angle in cameraMode cardinal
  - ✅ cannot chain rotations in one gesture
  - ✅ snapping shows initial azimuthal rotation until half way
  - ✅ desktop polar angle control still wrong
  - ✅ verify mobile too

- ✅ BUG camera cardinal desktop got stuck on zoom on far and zoom back
- ❌ BUG cannot change polar angle sometimes when polar minimal

- ✅ support `lock` and `unlock`
- ✅ support `grant` and `revoke`
- ✅ BUG trigger nearby door on npc start-moving
  - covers case where previously revoked npc is provided key and is already nearby

- ✅ speech bubble remembers resize after dispose and re-create
- ✅ reduce npc draw calls
  - reduce multiple materials
  - ✅ front-sided
  - ✅ issue with overlapping shadow quads (depthWrite true)
- ✅ alphaTest looks better at 0.9 for robot-0

- ✅ avoid respawn when move to self or current doable
- ✅ BUG lie on bed, `say npc:rob zZZZzzZZZ`, click edit speech bubble => npc disappears
  - seems fixed
- ✅ can say for longer e.g. `say npc:rob zZZzzZZZZZ` stops too early
  - `say npc:rob zZZZzzZZZ secs:10`
  - `say npc:rob zZZZzzZZZ for:Infinity`


- ✅ BUG `pick | move npc:rob along` offmesh, onmesh, onmesh => walk animation not playing
  - REPRO (while unpaused) click navigable, chair, navigable, navigable
    - final navigation has no walk anim
  - we're setting `npc.arrive := false` as part of contiguous motion, however this prevents `startIdle` from reaching the assignment `npc.moving := false`
  - ✅ enforce `npc.moving = false` on `move` to doable

- ✅ clean animation logic using ai
  - ✅ NpcAnimation class
  - ✅ verify hmr
  - ✅ clean `npc.anim.startIdle`
  - ✅ clean `npc.anim.startMoving`
  - ✅ reorg npc separation
    - ✅ do not bother rotating idle npc as default separation behaviour
    - ✅ remove `updateLookAt` and `lookAtPoint`
    - ✅ updateIdle

- ✅ separation refinement
  - stuck example: idle npc on nav edge looking perp, other adjacent, target diametric
    - resolves on 2nd attempt i.e. npc velocity direction changes
  - stuck example: idle npc near (not on) nav edge looking along it, other behind and against nav edge
    - if on nav edge resolves on 2nd attempt
  - `agent.boundary.segments` of type `{ d: number; s: SixTuple<number> }`
  - ✅ idle npc "moves to closest segment" by default when other close

- ✅ rethink separation
  - ✅ no separation detection
  - ✅ after walk -> idle slow down, set small maxAcceleration
  - ✅ can `excuse_me npc:kate` (demo.js)
    - e.g case where other sandwiched against nav border
  - ✅ can move randomly `excuse_me again npc:kate`

- ✅ BUG move target too close to current position never arrives
  - bug was in playIdleAnim

- ✅ jerky idle transition on stuck  
  - `stand` seems better than `idle`
  - `idle -> breathe` and `stand -> idle` 

- ✅ hide shadows during pick so can spawn close
  - shame because it was preventing close moves

- ✅ nav helpers i.e. when block other
  - `nudge npc:kate src:rob`
  - `tweak npc:kate`
  - `park npc:kate`

- ✅ `tweak npc:kate by:1` -> `pad npc:kate by:1`
  - since we are providing "padding" relative to navmesh edge

- ✅ parseGroundPoint -> helper.parseGroundPoint

- ✅ `say` rethink
  - ✅ events "enter-topdown" and "exit-topdown"
  - ✅ fade in/out while paused too but no timer
  - ✅ clean opacity setting code
  - ✅ does not fade by default
    - ✅ `say npc:rob foo bar` does not fade, unless subsequent to timed
    - ✅ can `say npc:rob foo bar secs:3`
    - ✅ can `say npc:rob foo bar secs:Infinity`
    - ✅ can `say npc:rob` to fade out
  - ✅ separate resize ui from "active button"

- 🔔 useful commands
  - `pick | move npc:rob`
    - but moves to doors and non-doable obstacles too
  - `pick as:meta.gdKey`
    - get gdKey from door or switch
  - `pick meta.floor | move npc:rob`
    - but does not permit move to doable
  - `pick meta.{nav,do} | move npc:rob`
    - exactly the navigable or doables
  - `pick meta.{floor,do} | move npc:rob`
    - can pick floor points near nav 👈
  - `w decor.query $( pick 1 )`
  - `pick | w decor.query -`
  - `meta $( pick as:point 1 )`
  - `pick | w helper.parse3dHeight -`
  - `spawn npc:rob at:$( meta [4.5,4.5] )`
  - `w decor.byRoom.0.1 | split | map meta.do`

- ✅ how to handle npc blocking one door of a double door
  - lock the door (even with npc standing in it)

- ✅ can edit any symbol in prod but drafts must be manually restored
  - ✅ can edit any symbol in prod
  - ✅ verify recursive edit in local build
  - ✅ MapEdit readonly only for touch devices or when set in dev
  - ✅ drafts not auto-restored
  - ✅ can use-drafts use-originals reset all from MapEdit
  - ✅ can use-drafts use-originals from WorldMenu
  - ✅ in development in "use-drafts" in MapEdit, saving should not save to filesystem
    - should also clearly indicate this
  - ✅ improve MapEdit toasts
  - ✅ improve WorldMenu select
  - ℹ️ multiple drafts (needs grouping) is future work

- ✅ draft rethink and simplification
  - ✅ new hull symbol `g-301--playground` clone of `g-301--bridge`
    - ✅ `packages/media/src/starship-symbol/playground/g-301--playground`
    - ✅ `packages/media/src/starship-symbol/playground/extra` (prev output/extra)
    - ✅ adapt `starship-pngs-to-public`
  - ✅ new map `301-playground`
  - ✅ drafts only for: preserve unsaved, saving playground symbols
    - ✅ remove use-drafts use-originals controls
    - ✅ in playground symbols save to drafts only

- ✅ BUG World should update onchange playground map in MapEdit

- ✅ BUG MapEdit FileMenu on switch to map/symbol should not close

- ✅ `meta` extracts meta via decor grid
  - ℹ️ provides points with meta without using `pick`
    - `pick` object-picks with pointer and decodes pixel rgba
  - ✅ `meta at:$point`
    - e.g. `meta [1,1.5]`, `meta at:{x:1,y:1.5}`, `meta npc:rob`
    - ✅ outputs `{x,y,z,meta}`
    - ✅ add all obstacles as decor rects with an outline
      - `d.meta.refinedOutline?: Geom.VectJson[]`
    - ✅ d.meta.refinedOutline checked in `w.decor.queryPoint`
    - ✅ test angled rect point containment
    - ✅ test decor circle point containment
    - ✅ `meta all:$point`
    - ✅ most-relevant strategy
      - ✅ decor induced by obstacle needs aggregated `meta.y` which is available as `obstacle.height`
      - ✅ opts.desiredHeight restricts to ≤ 1

- ✅ w.decor.byRoom
  - recomputed on hmr

- ✅ clean `Npc` variable ordering

- ✅ on manually open locked door while npc close it is not auto-closing
  - because npcKey in `w.e.doorToNpcs.g0d25.inside`
  - do "refined inside doorway test"

- ✅ BUG door.closeTimeoutId not triggered when leave locked doorway
  - worked when left `nearby`, but now also triggered when leave `inside`

- ✅ BUG npc stuck when starts from locked doorway poly
  - try allow first 2 polygons encountered

- ✅ BUG navMeshHelper should not occlude object-pick

- ✅ BUG change geom-service should not restart world

- ✅ move "open door on click" to a script
  - WorldMenu has debug option "Toggle Doors"
  - `demo_toggle_doors`

- ✅ BUG tile near origin?
  - ❌ cannot navigate to it
    - although can navigate from it
    - can navigate more on remove extra--002--fresher
    - but there's some kind of slow down entering top-left tile
  - ✅ pre flicker on spawn to shower
    - was referencing non-existent animKey `stand`
  - ✅ post move without walk

- ✅ BUG on walk off shower do=stand doable not cleared

- ✅ BUG stateroom--036 remove extra--002--fresher and does not update
  - `w.assets` synced
  - asset.json has change for symbol.stateroom--036 and flattened.stateroom--036 but no change for flattened hull symbol or its layout
  - stratification was being computed correctly

- ✅ remap feet textures

- ✅ BUG speech bubble activate broken

- ✅ cardinal camera improvements
  - tweak ui
  - snap to closest when rotate multiple increments

- ✅ BUG out-of-sync 301--playground post-refresh
  - the issue was when we started with 301--playground rather than switched to it

- ✅ stress test i.e. spawnMany
  - ✅ refactor `spawn` into sub `rawSpawn`
  - ✅ absorb positionY and rotationY into rawSpawn
  - ✅ mount all at once
    - `demo_spawn_many`
    - `remove npc-{0..5}`
  - ✅ spawn 110 npcs

- ✅ rect in symbol with title "decor quad y=0.2" broke things
  - must be an image node of type decor

- ✅ spawn transition issue
  - if keep unpaused no issue
  - repro: pause, spawn chair, play, pause, edit Npcs.tsx, respawn on nav
    
- ✅ remove obstacle trim from fuel (can overlap nearby ground symbols e.g. shower)

- ❌ public/starship-symbol/mask -> media/src/starship-symbol/mask
  - only apply masks in `gen-starship-sheets` which only depends on public/starship-symbols
- ✅ can replace symbols
  - ✅ public/starship-symbol/replace
  - ✅ iris-valves--005 sans handle
  - ✅ darker restyled fuel--010
  - ✅ remove mask/fuel--010

- ✅ remove replace/iris-valves--005 and use iris-valves--006 instead
  - ✅ 301
  - ✅ 101
  - ✅ 302

- ❌ remove internal SVG path editor
  - removed "create" inside path picker but can still convert selected rect to path

- ✅ clean skins
  - ✅ civilian-0 -> human-0
  - ✅ human-0.svg with extra detail
  - ✅ discard skins
  - ✅ add new skins
    - aslan-0
    - vargr-0
    - droyne-0

- ✅ `demo_auto_nudge`
  - idle npcs on nearby non-idle get nudged away
  - e.g. two static npcs close together and non-idle tries to navigate through
  - ✅ detect nearby collision

- ✅ BUG fade spawn against mostly transparent wall look bad again
  - fade opacity out after fade to black 
  - fade opacity in before fade from black 

- ✅ thick lined walls (e.g. bridge) need larger inset
  - DerivedGmsData top.broad now inset

- ✅ BUG hmr not working onchange DerivedGmsData
  - ✅ BUG Walls are disappearing on hmr

- 🚧 larger mobile UI
  - ✅ larger WorldMenu
  - larger TtyMenu
  - can change profile of TtyMenu (reboots)

- ✅ skins
  - ✅ meta comes from SVG not filename
  - ✅ keeping: aslan-0, human-0, robot-0, human-1 ...
  - ✅ add dark skins
  - ✅ touch up
    - ✅ human-2
    - ✅ npc main material metalness, roughness determined by skin
      - can be specified as meta of skin e.g. metalness=0.4
    - ✅ remove human-2
    - ✅ can drive npc brightness from skin SVG meta
    - ✅ robot-0
    - ✅ medic-0
    - ✅ robot-1
    - ❌ demon-0
    - ❌ robot-2
  - ✅ ensure SVG meta

- ✅ editor bug: delayed update of console--011
  - stratification wrong i.e. office--026 depends on console--011 but in same level
  - fixed via manual `pnpm gen-assets-json`
  - can also run `pnpm gen-assets-json --force`

- ✅ spawned npc on navMesh lacks `agent.boundary.segments`
  - hasn't moved yet

- ✅ BUG initial shader errors
  - Doors: use `<bufferAttribute>` instead

- ✅ BUG obstacle texture bleeding induced by obstacle polygon
  - try fix via padding `gen-starship-sheets` 2 --> 8
- ✅ debug update obstacles button should have spinner
  - already done via WorldMenu spinner

- ✅ multiple cylindrical lights
  - can set/clear via long press
- ✅ can set moving target light
  - `w npc.trackNpc rob` (room-aware; `w npc.trackNpc -` to stop)
- ✅ light ui: can enable/disable/reset
- ✅ fix light occlusion
  - use depth map to avoid lighting npc outside light but occluding it


## By Jun 17th 2026

- ✅ door normals determined by slide direction
  - ✅ debug draw normals
  - ✅ createLayout connector has normal derived from `meta.slide`
    - weirdly the angled-rect convention "works" most of the time
    - normal should point "from larger to smaller" if possible
    - ✅ hull door normal should point outwards
    - ✅ account for flipping of symbol instances
      - ✅ `door.meta.det` in -1, +1
  - ✅ migrate doors

- ✅ can specify per-side door labels
  - ✅ Doors applies `label` to "front" of door only
  - support `door.meta.backLabel`
    - ✅ attribute `doorBackLabelLayer`
    - ✅ literals e.g. for non-hull doors in hull symbols
    - ❌ `$leftDoorLabel` e.g. for bridge--046 and can specify `leftDoorLabel='sector-b'`

- ✅ speech bubble improvements
  - ✅ exists i.e. `w bubble.ensure rob`
  - ✅ draggable
  - ✅ connector from npc to bubble
  - ✅ consider intersection with npc label
  - ✅ clean

- ✅ on canvas resize speech bubbles updated

- ✅ improve speech bubble
  - ✅ improve position
  - ✅ can change text

- ✅ improve label/bubble position for sit, lie
  - ✅ by default offset is 0, 0, 0
  - ✅ fix hmr i.e. preserve label height
  - ✅ fix label whilst moving
  - ❌ set height on respawn
  - ✅ fix bubble while scale
  - ✅ hide label when bubble exists
  - ❌ slight height adjustments for idle/stand too
  - ❌ clarify implementation

- ✅ can fade to/from black
  - ✅ npc has `colorScale` and `opacityScale` uniforms
- ✅ can fade in/out
  - fade out: fade to black, depthWrite false, fade opacity to 0
  - fade in: fade opacity to 1, depthWrite true, fade from black

- ✅ overload `move` to fade spawn
  - no need for nav then spawn
  - ✅ `npc.fadeSpawn`
  - ✅ change `w.npc.move`
    - can move to doable
    - can move from doable

- ✅ cli syntax to set value directly?
  - currently can `w n.rob.colorScale | assign '{ value: 0.5 }'`
  - ✅ would like `expr 0.5 > w/n/rob/colorScale/value`
    - this uses the existing cli deep set functionality

- ✅ strategy for `move` to doable whilst moving

- ✅ can `spawn npc:rob at:$( pick 1 )` and pick self whilst sitting down
- ✅ clean up animated spawn attempts
- ✅ relax `move` close poly half extents
  - ✅ to doable should override navigable
  - ✅ spawn to navigable should use result.position

- ✅ `npc.lookAt`
- ✅ BUG: doable -> navigable then re-nav quickly -> walk animation doesn't play

- ✅ BUG if 1st spawn failed while paused then next valid spawn is at failed position
  - on play position is updated
  - seems during failed spawn npc still exists!
- ✅ on kill `pick | move npc:rob along` with two picks it should stop 
  - can force idle overriding

- ✅ scale from center while lie

- ✅ migrate basic raycast
  - ✅ worker is not starting
  - ✅ can do `ray from:$( pick 1 ) to:$( pick 1 )`
  - ✅ can we refine by door open amount?

- ✅ change tint npc label e.g. for selection
  - `label npc:rob color:#33f`
  - `label npc:rob` to reset

- ✅ on kill `move` npc should not slide back

- ✅ fix npc moves through door
  - ✅ faster door open/close
  - ✅ exit-collider not firing when `spawn` or `fadeSpawn` from doorway to non-navigable
    - ✅ should remove physics body from worker
    - ✅ removal of body should trigger exit
    - ✅ `w.npc.remove` --> `w.e.removeNpcs`
    - ✅ `w.npc.removeAgents`
  - ✅ can still happen if enter just as being closed

- ✅ BUG npc transparency issues
  - repro: on 1st spawn into doorway then `pick | move npc:rob` to chair 
  - fixed by saving NPCs i.e. hmr

- ✅ look
  - ✅ play animation once angle is over threshold
  - ✅ walk-on-spot animation
  - ✅ can `look npc:rob at:kate`

- ✅ preserve npc reference across hmr
  - ✅ move code out of constructor into `npc.init`
  - ✅ `npc.devHotReload` uses "old approach"

- ✅ on hmr `move` should continue

- ✅ draw buddhist icons on back of doors
  - ✅ randomly
  - ✅ clean buildDoorWithLabelTextures
  - ❌ meaningfully

- ✅ hull door opening/closing should trigger other
  - ✅ hull doors in same geomorph should not intersect
    - ✅ 101
    - ✅ 301
    - ✅ 302

- ✅ small-map-0 -> 301-only
  - also clean up other map names

- ✅ better approach to default tty profile
  - currently does not update onchange profiles.ts without remaking `tty-{n}`
  - ✅ terminals have PROFILE_KEY
  - ✅ PROFILE set via PROFILE_KEY
  - ✅ PROFILE_KEY can be persisted
  - ✅ hot-reload PROFILE via PROFILE_KEY onchange profiles.ts
    - we don't rerun the profile but we change the value
  - ✅ World bootstrap has selects for WORLD_KEY and PROFILE_KEY
    - currently, persisted PROFILE_KEY overrides the one provided in ui meta
      - desired when user manually changes value (so doesn't switch back)
      - but removing and re-adding the ui meta via bootstrap ignores chosen PROFILE_KEY
    - ✅ ui schema admits optional onRemoveUi function
    - ✅ on remove ui we try to invoke the method
    - ✅ Jsh adds method which removes PROFILE_KEY from persisted session
    - ✅ change onRemoveUi to onCreateUi to avoid persist race-conditon

- ✅ BUG on closePane in pane-service we're not removing tabs
  - similarly for directly remove tab

- ✅ remove all suffices e.g. --0.25x0.25 from all symbols
  - ✅ remove suffix from generating script `extract-starship-pngs`
  - ✅ remove suffices from extant files
    - output/symbol-{foo} pngs except symbol-root, symbol-small-craft
    - assets.json
    - sheets.json
    - starship-symbol/manifest.json
    - mask/{symbol}.svg
    - {symbol}.json
    - {other_symbol}.json
    - symbol/manifest.json
    - const.ts
      - `symbolByGroup`
      - `extraSymbols`
  - ✅ migrate starship-symbol/fuel 1st
    - ✅ please rename files with basename `fuel--\d{3}--\d+x\d+` with basename `fuel--\d{3}`
    - ✅ find replace `fuel--(\d{3})--\d+x\d+` with `fuel--$1`
  - ✅ migrate batch
    - ✅ please rename files with basename `{x}--\d{3}--\S+x\S+` with basename `{x}--\d{3}` where `x` in `battery|bridge|cargo|empty-room`
    - ✅ find replace `(battery|bridge|cargo|empty-room)--(\d{3})--[\d\.]+x[\d\.]*\d` with `$1--$2`
  - ✅ migrate next batch
    - ✅ furniture-consoles-equipment has many different prefixes
      - delete folder
      - `pnpm extract-starship-pngs symbol 'Symbols/Furniture, Consoles, & Equipment' symbol-furniture-consoles-equipment`
    - ✅ please rename files with basename `{x}--\d{3}--[\d\.]+x[\d\.]*\d` with basename `{x}--\d{3}` where `x` in `engineering|fresher|furniture-consoles-equipment|bed|console|couch-and-chairs|counter|desk|fresher|medical-bed|table`
    - ✅ find replace `"(engineering|fresher|furniture-consoles-equipment|bed|console|couch-and-chairs|counter|desk|fresher|medical-bed|table)--(\d{3})--[\d\.]+x[\d\.]*\d` with `"$1--$2`
      - want to exclude cases `-fresher--`
    - ✅ `pnpm gen-starship-sheets` before dev server
  - ✅ migrate finalish batch
    - ✅ delete then `pnpm extract-starship-pngs symbol 'Symbols/Galley & Mess' symbol-galley-and-mess`
    - ✅ delete then `pnpm extract-starship-pngs symbol 'Symbols/Misc' symbol-misc`
    - ✅ delete then `pnpm extract-starship-pngs symbol 'Symbols/Staterooms' symbol-stateroom`
    - ✅ delete then `pnpm extract-starship-pngs symbol 'Symbols/Shop & Repair Area' symbol-shop-repair-area`
    - ✅ please rename files with basename `{x}--\d{3}--[\d\.]+x[\d\.]*\d` with basename `{x}--\d{3}` where `x` in `lab|lounge|low-berth|machinery|medical|iris-valves|window|office|ships-locker|shop-repair-area|stateroom`
    - ✅ find replace `"(lab|lounge|low-berth|machinery|medical|iris-valves|window|office|ships-locker|shop-repair-area|stateroom)--(\d{3})--[\d\.]+x[\d\.]*\d` with `"$1--$2`
    - ✅ `pnpm gen-starship-sheets` before dev server
  - ✅ leftovers
    - ✅ please rename files with basename `extra--\d{3}--{x}--[\d\.]+x[\d\.]*\d` with basename `extra--\d{3}--{x}`
    - ✅ find replace `"extra--(\d{3})--(\S+)--[\d\.]+x[\d\.]*\d` with `"extra--$1--$2`
    - ✅ please rename files with basename `{x}--\d{3}--[\d\.]+x[\d\.]*\d` with basename `{x}--\d{3}` where `x` in `table|misc-stellar-cartography|shop`
    - ✅ find replace `"(table|misc-stellar-cartography|shop)--(\d{3})--[\d\.]+x[\d\.]*\d` with `"$1--$2`

- ✅ clean tty
  - ✅ type modules in packages/cli/src/tty/Tty.tsx
    - `call 'x => Object.keys(x.lib)''
  - ✅ clean Jsh props


## By Jun 6th 2026

- ✅ simplify decor
  - ❌ sensors should be decor rects in grid
    - inside/nearby door sensors needn't have corresponding decor rects
  - ✅ decor has `key`
  - ✅ decor quad does not need x/y/width/height
  - ✅ `w decor.create` infers decor entry from `decor.img`
  - ✅ can create decor rect/circle/point
    - `demo_add_decor`
  - ✅ lights as decor circle
    - ✅ decor image `circle-1` (sgu)
    - ✅ can uniformly scale image node around its center
    - ✅ uniform scale picked up by decor
    - ✅ replace lights with `decor circle light`
    - ✅ fix init and hmr
    - ✅ clean
    - ✅ verify light radius respected
  - ✅ do-points as decor point
    - ✅ add some do-points (arrows) to 301
    - ✅ Decor renders them
    - ✅ apply decor.orient
    - ✅ do-points have `meta.do` true
  - ✅ fix lights in transformed geomorphs instances


- ✅ clean path for extra--005--chair

- ✅ can spawn on chair
  - ✅ npc.idleClip
  - ✅ offmesh spawn to do-point should trigger idle animation
  - ✅ sit should be at seat height
  - ✅ apply decor.orient to npc
  - ✅ fix "clamp to navmesh" when too close
  - ✅ legs should not intersect chair
    - ✅ decor points have meta.groundPoint
    - ✅ spawn snaps onto `meta.groundPoint`
  - ❌ improve sit icon
    - will only show icon during debug

- ✅ extend decor structure inside symbol
  - ✅ `decor point do sit` -> `decor point do=sit` 
  - ✅ decor `meta.on === true` extended with `obstacleId`
  - ✅ also induces numeric array `obstacle.meta.decorIds`
  - ✅ translated correctly on flatten (and layout)
    - 🔔 complex because we may also remove decor (switches)
    - ✅ array `meta.decorIds` was being shared due to shallow clone
      - poly.clone now takes deepClone of meta
    - ✅ only compute `obstacle.meta.decorIds` in layout
    - ✅ deepClone obstacles[i].meta
  - ❌ on pick decor `instanceId` should match `gm.decor[instanceId]`
    - `w.decor.instanceIdToDecorId` needn't be aligned to gms[0].decor + gms[1].decor + ...
    - ✅ provide `meta.decorId` to all instantiated decor
  - ✅ decor point meta should inherit gmRoomId\
    - e.g. `w gms.0.decor.68.meta`
  - ✅ `w.npc.spawn` checks `pick.meta` and `gm.decors[decorId].meta` for `decorId in pick.meta.decorIds`
    - e.g. a do-point extends to a whole chair
  - ✅ npc can be at doable
    - w.e.doableToNpc and w.e.npcToDoable
  - ✅ example of multiple do-points on single obstacle
    - sofa
  - ✅ `<Decor>` does not render decor points with `meta.on === true`
  - ✅  can render all decor points inside `<Debug>`

- ✅ BUG pre-existing spawn on-mesh -> on-mesh
  - off-mesh <--> on-mesh seems fine
  - force remove/add agent fixed it

- ✅ default-theme -> dark-theme
- ✅ default theme is light-theme

- ✅ can peek-zoom when zoomed to "standard maximum"
  - ✅ greyed zoom icon appears in WorldMenu when close enough
  - ✅ can do temp peek zoom
  - ✅ clean up approach: break into subclass

- ✅ fix walk -> idle animation i.e. should be fast

- ✅ can spawn on bed
  - ✅ can spawn via pick decor point
  - ✅ can spawn via pick bed
    - `decor point do=lie on`

- ✅ start 101

- ✅ avoid AnimationMixer warns by play animation before skinnedMesh mount

- ✅ fix obstacle skirts: extra--001--fresher
  - seems `skirtCount` too small because createInset creates edges

- ✅ start 302
  - ✅ BUG hull doors not opening for larger-map

- ✅ BUG MapEdit map creation i.e. draft/new not appearing before refresh

- ✅ BUG obstacles should aggregate height
  - couch-and-chair--006

- ✅ doors have meaningful labels
  - ❌ normal convention for doors
  - ✅ `decor point label=foo` induces `door.meta.label` per door
    - must be before door
  - ✅ label stateroom -> stateroom related icon
  - 🔔 symbols should not be between `decor point label={label}` and doors
  - ✅ add labels to all rooms in 301
  - ✅ add labels to all rooms in 101 (only one atm)

- ✅ BUG MapEdit: on move multiple nodes their order changes


## By 24th May 2026

- ✅ migrate npc bubble
  - ✅ Html3d
  - ✅ NpcBubbles
  - ✅ `w.bubble` and `w.b` 
  - ✅ zoom issue
  - `w bubble.ensure rob`
  - ✅ clean e.g. --speech-bubble-width
  - ✅ initial scale bug

- ✅ can trigger run animation
  - `w n.rob.setMoveAnim run`
  - hacky change `agent.maxSpeed` and `action.timeScale`

- ✅ clean packages/media/src/blockbench

- ✅ try thinner character
  - ✅ extra-root.thinner
  - ✅ try {left,right}arm size {x,z} 2.5
  - ✅ try {left,right}leg size x:2.75 z:2.5

- ✅ skins in spritesheet with hot reloading
  - ✅ vite-plugin-watch-assets generates skin/manifest.json
    - manifest meta defined via filename format `{namemc-uid}{key:'medic-0',tags:['foo','bar','baz']}.png`
  - ✅ script `gen-skin-sheets`
  - ✅ npcs draw skins from spritesheet

- ✅ support hmr onchange source skin PNGs

- ✅ support skin/lit-skin.default.svg
  - ✅ still use DataArrayTexture (TexArray) but higher res 256
  - ✅ create skin/lit-skin.default.svg 256x256
  - ✅ `w.texSkin` draws it ignoring svg underlay
  - ✅ hmr onchange file
  - ✅ improve lighting
  - ✅ improve lighting

- ✅ BUG e.g. g-301--bridge: door 4: unexpected adjacent rooms: []
  - room hit canvases are now also smaller

- ✅ another layer of lighting for floors
  - ❌ try project light spheres against doors
    - also it should account for open/close door
  - ✅ try project light spheres against walls
    - draw debug light spheres in world space
    - compute intersections as custom meshes and shown
- ✅ lighting applied to obstacles skirts

- ✅ restrict lights to rooms

- ✅ skin/{key}.svg will be used for skin with key
  - customised on per skin basis
  - ✅ manifest skinPath e.g. `skin/medic-0.svg`
  - ✅ apply as overlay
  - ✅ remove skin/lit-skin.default.svg afterwards
  - ✅ on create svg rebuild skin manifest and inform browser

- ✅ skin/{key}.svg overwrites skin/{key}.png if present
  - ✅ only draw it rather than draw as overlay
  - ✅ fix medic-0 and robot-0
  - ❌ on create spritesheet using svg if present

- ✅ BUG npc label should not move with animation

- ✅ BUG refresh assets breaks walk animation
  - repro in prod on switch tabs
  - repro in dev on save geomorph.ts
  - devHotReload not executed

- ✅ support `pick | spawn npc:rob-`
  - rob-0 etc.

- ✅ ceiling should ignore pick too

- ✅ BUG save DerivedGmsData breaks walls?

- ✅ finish 301
  - ✅ bridge has window
  - ✅ sink
  - ✅ toilet
  - ✅ finish bridge symbol

- ✅ MapEdit: internal path editor shows ambient image in background
  - ✅ show image
  - ✅ initialPaths should provide transform
  - ✅ take account of image node.offset
    - e.g. see main bridge curved table in bridge--042

- ✅ onchange obstacle can trigger `pnpm gen-starship-sheets` from UI
  - should trigger react-query refetches: sheets/images
  - currently triggered by commit/push which auto commits each `symbol.{id}.png`
  - fixed manually by refetching
    - `["world","world-0","sheets"]` (if added/removed)
    - `["world","world-0","obstacle-images"]`

- ✅ BUG packages/app/public/symbol/stateroom--036--2x4.thumbnail.png
  - node.baseRect is wrong for symbols extra--001 and extra--021
  - using width/height from packages/app/public/symbol/manifest.json which are too large
    - i.e. we didn't resize the width/height of individual symbols to almost match
  - but we probably shouldn't use that width/height anyway...

- ✅ can override obstacle skirt height
  - `meta.h` interpreted as skirt height

- ✅ can override obstacle y (ignore accumulation)
  - `meta.force-y`

- ✅ simplify `gen-starship-sheets` i.e. remove `--prod`
  - fixes some cases e.g. symbol-bleed
  - can see error before prod

- ✅ try lower walls
  - try thinner model
  - shaded skin overlay

- ✅ BUG hmr: on save const Decor not updated until 2nd save?

- ✅ BUG transformed broad wall

- ✅ MapEdit: can create path from rect
- ✅ MapEdit: can edit path from rect
  - e.g. for table to avoid intersect with chair

- ✅ script `gen-skin-sheets`
  - writes to sheets.json
  - generates sheet/skin.{i}.png

- ✅ improve basic "turn towards" behaviour
  - ✅ avoid sliding by playing walk animation
  - ✅ start using textured npc in blockbench
  - ✅ add animations
    - ✅ lie
    - ✅ sit
    - ✅ shuffle-back
  - ❌ try https://github.com/enfp-dev-studio/blockbench-mcp
  - ✅ try https://github.com/jasonjgardner/blockbench-mcp-plugin
    - before `claude` could run `claude mcp add blockbench --transport http http://localhost:3000/bb-mcp`
    - extend ~/.claude.json with
    ```json
    "mcpServers": {
      "blockbench": {
        "type": "http",
        "url": "http://localhost:3000/bb-mcp"
      }
    }
    ```
  - ✅ use "shuffle-back" during idle separation
  - ❌ try look towards target while separated
  - ✅ try prevent "slide back to pin"
    - idle separated npc has very low maxAcceleration
  - ✅ try avoid unnatural shuffle back animation
    - stop animating (timescale 0) under threshold speed

- ✅ `pick | move npc:rob along` should not slow down at each corner

- ✅ `move npc:rob to:$( pick 2 )`
  - ✅ command substitution only "uses spaces" when 1st emit is `string | number`
  - ✅ otherwise emits a jsStringified array
  - ✅ `move` command supports array value for `to`

- ✅ improve lie and sit
  - had loads of issues with blockbench mcp
  - need more interactive approach e.g. provide initial keyframe and talk through it

- ✅ `spawn npc:rob at:$( pick ) facing:$( pick )`
  - ✅ fix 1st spawn
  - ✅ `pick | spawn npc:rob facing`

- ✅ `move npc:rob to:$( pick 1 ) fast`


## By 14th May 2026

- ✅ pick room should have roomId
  - ✅ doors have roomIds
  - ✅ gms data includes room canvas for refined object-pick
  - ✅ can debug display geomorph hit canvases
  - ✅ `w.npc.findGmIdContaining`
    - ✅ `w.gmGraph`
    - ✅ `w npc.findGmIdContaining $( pick 1 )`
    - ✅ can debug display the graph
  - ✅ `w.npc.findRoomContaining`
    - `w npc.findRoomContaining $( pick 1 )`
  - ✅ object-pick calls `w.findRoomContaining`
  - ✅ pick provides `gmRoomId`
- ✅ pick door should have doorId

- ✅ BUG tty: very first load incognito not running PROFILE

- ✅ gmRoomGraph
  - ✅ derived data has roomGraph per geomorph
    - `w gmsData.byKey.g-301--bridge.roomGraph`
  - ✅ `w.gmRoomGraph`
  - ✅ can debug i.e. show via WorldMenu
  - ✅ convert graphs to ts

- ✅ BUG gmGraph: not showing some localEdges inside 101
  - ✅ some hull doors in 101 have navRectId `-1`

- ✅ BUG ensure separate world instances
  - ✅ play/pause via Enter/Escape
  - ✅ per world object-pick

- ✅ Layout supports 2 row with 2:1 ratio

- ✅ mobile does not see 3 col or 2 col options

- ✅ npcs support multiple skins
  - ✅ media/src/skin and link app/public/skin with 3 skins
  - ✅ world loads skins into TexArray
  - ✅ WorldMenu has debug to see skins, tags and links
  - ✅ `w.npc.texture` should be replaced by the texture atlas `w.texSkin`
    - ✅ each npc material should support uniform to specify which skin
    - ✅ `npc.ts` should have a method `changeSkin` which changes the uniform
    - ✅ `npc.changeSkin` should support ids and keys
- ✅ spawn can specify skin

- ✅ can ignore walls while object-pick
  - ✅ support case objectPick.value = 0.5
  - ✅ can set `w.view.objectPickScale` as `0.5`
  - ✅ configure via `config pickWalls` or `config pickWalls 0`

- ✅ BUG fix debug geomorph graphs panzoom mobile

- ✅ efficient doors
  - ✅ door ratio set via numeric uniform aligned to instances
  - ✅ transform uniform is constant
  - ✅ all doors collapse and respect `meta.slideDirection`
  - ✅ doors has onTick

- ✅ can programmatically open doors
  - e.g. `w door.setOpen 0 21 true`

- ✅ doors should block npcs
  - ✅ can log/detect door areas in queryFilter
    - currently `node.area > 0`
  - ✅ can decode `(gmId, doorId)` from `node.area`
    - 🔔 import from worker file (possible hmr issues)
  - ✅ navigation query accounts for open doors
  - ✅ clean up shared code: spawn, respawn, dev-hot-reload

- ✅ `pick {n}` respects execution order; can override with `pick {n} --block`

- ✅ queryFilter issues
  - wrong: should not head towards other side of wall when door closed
    
  - ✅ `w e.findPath` using src/dst grKeys and possessed keys
    - could search in our own `gm-room-graph` (efficient)
    - ✅ gm-room-graph supports `findPath`
      - closed doors represented via infinite edge weights
    - ✅ `w.e.doorOpen` tracks open/closed doors
    - ✅ extend gm-room-graph to include door nodes (so we can weight them when closed)
    - ✅ `w.e.findPath(src, dst)` wraps `w.gmRoomGraph.findPath`
      - `w e.findPath g0r2 g0r1`
    - ❌ update `node.astar` via events and do not clean on search
    - ✅ AStar.search provides longest prefix on fail
      - prefix based on node.h
    - ✅ can specify npc keys as `w.e.findPath(src, dst, keys)`
      - `w e.findPath g0r7 g0r1 '{ g0d15: true }' | json`

  - ✅ npc queryFilter uses `w.e.npcCanAccess`

  - ✅ on `move` and dst room is adjacent and unreachable execute configurable npc function
    - ✅ console.log boolean `npcTargetUnreachable`
    - ✅ provide closest door as crow flies if unreachable
    - ✅ simply stop the npc
    - ✅ redirect to closest door instead

  - ❌ if `move` and `w.e.findPath` unsuccessful and `pathOrPrefix` terminates adjacent to target room, goto a connecting door
    - ✅ can track npc current room
    - ❌ on `move`
      - ✅ compute dst room
        - `w npc.npc.rob.last.dstGrId`
      - ❌ need inaccessible doors defined first (locked not just closed)
      - if dst room adjacent and unreachable fire event
      - default strategy for event is goto nearest door

  - ❌ move a-star to worker
  - ❌ stale: open door after path requested beyond door
    - could store npc's blocking door area and listen for door open
    - ✅ npc has own queryFilter
    - no issue, we were changing target on click door

- ✅ support syntax `pick 1 meta.floor as:gmRoomId`
  - shortens `pick 1 meta.floor | map gmRoomId`

- ✅ doors have static sensors triggered by npcs
  - ✅ migrate worker request/response types
  - ✅ worker has rapier physics
  - ✅ provide assets for physics world creation
    - we prefer not to share ui/world code since hmr problems occur
  - ✅ create physics world with door sensors and test via `w worker.getPhysicsDebugData`
    - check devtool log
  - ✅ Debug can show physics bodies
    - `w debug.showStaticColliders true`
  - ✅ npcs have rigid kinematic bodies
  - ✅ npcs send position to worker (batched)
  - ✅ worker sends npc collision events
  - ✅ spawn into sensor should enter
  - ✅ physics should survive worker hmr i.e. npcs
  - ✅ object-pick should not show debug colliders

- ✅ track npc current room
  - ✅ on spawn
  - ✅ must be inside a room on spawn
  - ✅ remove on remove
  - ✅ detect npc `enter-room`

- ✅ doors have switches
  - e.g. stateroom--012
  - ✅ assets.json layout 301 should have decor
    - add decor to a sub-symbol of 301: stateroom--036
  - ✅ create `<Decor>` instancedMesh with cuboid geometry
    - ✅ ensure decor `meta.transform` and `transform` in world coords
    - ✅ ensure quads correctly transformed
  - ✅ switches auto have meta `{ y: 1, tilt: true }`
  - ✅ switches change image to switch image
  - ✅ tilt takes effect

- ✅ decor follow up
  - ✅ `w.pending` indicates assets/nav/decor pending
  - ✅ decor loads sequentially after nav
    - technically can also be triggered via HMR
  - ✅ can pick decor
  - ✅ Decor reloads on hmr 
  - ✅ script `gen-decor-sheets`
    - ✅ writes to sheets.json
    - ✅ generates sheet/decor.{i}.png
    - ✅ hook up to Decor

- ✅ BUG physics inside worker (HMR)
  - ✅ caused by saving const: shared between main thread and worker
    - `TypeError: Cannot read properties of undefined (reading 'createRigidBody')`
    - main thread receives "worker-hot-module-reload" from worker
    - observed two `request-tiled-navmesh` received by worker
    - presumably `w.gms` changes too, maybe check query status?
  - forcing HMR via save of `WorldWorker.tsx` fixes it
  
  - ✅ keep worker disjoint
    - ✅ custom-tiled-mesh
    - ✅ nav-util
    - ✅ generate-tiled-navmesh
    - ✅ worker.store
    - ✅ physics: avoid AssetsSchem
    - ✅ physics: avoid createLayoutInstance
    - ✅ world.worker
  
  - ✅ try putting worker reloads back
    - saving worker file triggers 1 reload
    - saving non-worker file triggers 1 reload

- ✅ add switches to all extant 301 doors

- ✅ BUG save other symbol then office--001 switch disappears

- ✅ BUG fix decor in 2nd gm instance
  - needed to fix tilt matrix

- ✅ door switches show green/red when unlocked/locked
  - ✅ doors have entry in `w.door.byKey`
  - ✅ track open/closed
  - ✅ can tint switches individually via `tint=#ff0`
  - ❌ can tint switches via `pick 1 as:meta.instanceId | w decor.tintInstances red -`
    - on hmr decor we'll lose the info unless we persist somehow
    - instead, we'll drive the green/red tinting via locked door
  - ✅ locked/unlocked tints respective switches
    - switch tint needs to survive decor hmr
  - ✅ track locked/unlocked
    - `w e.toggleLock g0d15`

- ✅ symbols can have optional door supported by instantiateFlatSymbol
  - e.g. `office--001--2x2 doors=['s']`
  - removed doors should have switches removed too
- ✅ symbol can have optional wall supported by instantiateFlatSymbol
  - need repro e.g. move stateroom inside 301

- ✅ meta.slideDirection -> meta.slide

- ❌ BUG dispose `move --force npc:rob to:$( pick meta.floor 1 ) &`
  - not a bug i.e. semantically should keep executing `move` without blocking
  - `while true; do; move --force npc:rob to:$( pick meta.floor 1 ) & done`

- ✅ `pick | move`
  - `pick | move`
  - `pick | move along`

- ✅ pick should be pointerup
- ✅ do not pick on drag

- ✅ `pick` lifo by default (blocks earlier)
  - can `pick --fifo 1` for other behaviour e.g. for two interleaving interactive while loops

- ✅ decor added to "grid"
  - ✅ decor instantiated when it comes from geomorph
  - ✅ decor.meta is gmRoomId
  - ✅ decor.meta is gmDoorId when has doorId
  - ✅ decor grid built

- ✅ BUG edit const `doorSwitchHeight` broke World
  - switched to `constructor.name` test to fix HMR

- ✅ BUG MapEdit shift-snap mismatch for distinct determinant sign

- ✅ move debug colliders switch into WorldMenu

- ✅ world.worker creates physics world based on decor
  - static sensors only using rapier

- ❌ support scale ui option (vertical or horizontal)
- ❌ on drag ui tab onto grid (desktop only) add a parent Tabs
- ✅ get demo /allotment page working
- ✅ /allotment -> /
- ✅ remove react-grid-layout
- ✅ remove uiClassName

- ✅ absorb split vert/horiz controls in Tabs
- ✅ change "collapsed panel" ui

- ✅ support flip adjacent panes

- ✅ ensure onchange layout that portals are disposed

- ✅ object-pick sometimes out of sync since upgrade three.js `0.183.2`

- ✅ saw mobile fail to load initially but works after "resize"
  - still happening

## By 25th Apr 2026

- ✅ can connect Tty to World
  - ✅ namespace `JshCli`
  - ✅ cli/src/world/core.js exists
  - ✅ can provide profile and env to `<Jsh>`
    - ✅ extend schema
    - ✅ extend bootstrap
  - ✅ complete `awaitWorld`
```sh
import core
awaitWorld
```

- ✅ can spawn npc via `w.npc.spawn({ npcKey, point })`
- ✅ tty supports `w` via `CACHE_SHORTCUTS`
- ✅ can spawn from tty
```sh
w npc.spawn '{ npcKey: "rob", point: [0, 0, 0] }'
w npc.remove rob && w update
expr '{ npcKey: "rob", point: [0, 0, 0] }' | w npc.spawn -
```

- ✅ fix disappearing WorldMenu on resize Tabs whilst other tab open
- ✅ can pick npcs
- ✅ npc has label quad
- ✅ on drag unseen tab onto grid it should mount
- ✅ `pick` event provides intersection

- ✅ `click` -> `pick` command
- ✅ `pick` command provides top-level distance, point, face (not in intersection)

- ✅ sh parse error `echo $( pick 1 | map point )`
- ✅ can programatically spawn
```sh
w npc.spawn "{ npcKey: 'foo-bar-baz', point: $( pick 1 | map point ) }"
```
- ✅ can await spawn

- ✅ spawn adds agent to crowd when `w.nav` exists
- ✅ BUG `npc.agentId` becomes `null` on HMR
- ✅ respawn compatible with crowd
- ✅ can `w npc.move "{ npcKey: 'rob', to: $( pick 1 ) }"`
  - no walk/run animation yet

- ✅ tweak walking until its cleaner
  - ✅ unify pinning as `w.npc.pinTo`
  - ✅ different idle/walk separation weight
  - ✅ walk loop shell script
```sh
# keep walking without throwing
spawn npc:rob at:$( pick 1 )
while true; do
  move --force npc:rob to:$( pick meta.floor 1 )
done
```
  - ✅ basic stuck detection

- ✅ can ignore throw inside while somehow
  - decided against `foo || true` because `foo` might write to stderr
  - ✅ support e.g. `move --force npc:rob to:$( pick 1 )`

- ✅ import `crowd` from `navcat/blocks` and `crowd.update(agents, navMesh, clampedDeltaTime)`
- ✅ change ui `Global` to `Layout`
  - ✅ remove theme toggle
  - ✅ rename `ui/global` -> `ui/layout` etc.
  - ✅ can set one tab layout
  - ✅ can set two tab layout (vert or horizontal)
  - ✅ responsive?
  - ✅ reset has layout, tty, world
  - ❌ option to flatten layout (no Tabs)
  - ❌ layout schema and layouts.json
    - can CRUD in DEV

- ✅ when resizing always show cancel button

## By 17th Apr 2026

- ✅ currently must re-run `pnpm gen-starship-sheets` per obstacle polygon change
  - 🔔 triangle in `console--019--2x2` whose rect extension exposes part of a chair
  - could automate this... we still avoid "changing spritesheet problem"
  - ✅ assets.json has number `hash.obstacles`
  - ❌ `pnpm gen-assets-json` triggers `pnpm gen-starship-sheets` onchange hash.obstacles
    - we'll keep `hash.obstacles` though
  - ✅ support `public/starship-symbol/masks`
    - used when drawing obstacle sprite-sheets
    - ✅ example of mask
    - ✅ in `pnpm gen-starship-sheets` we should account for masks
    - ✅ put restrict to obstacle polys under `--prod`
      - probably should run in a git hook
    - ✅ clean up gen code
    - ✅ run `pnpm gen-starship-sheets --prod` on commit or push
    - ✅ move invert colours to script
    - ✅ can trigger refresh in dev via tanstack query devtools

- ✅ avoid `<Obstacles>` flicker by only uploading to GPU once drawing finished

- ✅ try add shadow quad to skinnedMesh
  - ✅ can export quad as another SkinnedMesh and show
  - ✅ add parent root to Blockbench file: root -> skeleton-root -> ...
  - ✅ augment skinnedMesh geometry with quad so still only one mesh
  - ✅ clean

- ✅ ensure multiple worlds work
  - saw work on desktop
- ✅ can scroll through tabs on mobile
  - first attempt failed i.e. `overflow-x-auto` plus `shrink-0`
- ✅ can drop tab outside Tabs
- ✅ can move UIs inside Tabs
- ✅ unify menu styles
- ✅ default is not empty-map (although still exists)
  - defaultMapKey has value "small-map-0"

- ✅ support object-picking
  - ✅ read pixel on pointer down
  - ✅ mounting `<NPCs>` late seems to fix things?!
  - ✅ Putting `<Suspense>` directly around NPC component seems to fix it
    - `useTexture` took too long?
  - Delay MRT: may want different scene for object-pick e.g. no walls
    - MRT could still be useful for drag-select
  - ✅ Floor/Ceiling/Walls/Obstacles shader support objectPick uniform

- ✅ fix obstacles texture disappearing on remount stuff inside World.tsx
  - hot reload was resetting canvas width/height to 1

- ✅ navmesh should account for doors
  - https://github.com/isaac-mason/navcat/blob/9a8379e05cc28bf842405df214271885046833d8/examples/src/example-doors-and-keys.ts#L201
  - https://github.com/isaac-mason/navcat/blob/9a8379e05cc28bf842405df214271885046833d8/blocks/generators/generate-tiled-nav-mesh.ts
  - ✅ make our own `generateTiledNavMesh` with own `buildNavMeshTile` which "marks door areas"
  - ✅ saw working in untransformed but maybe not transformed geomorphs
  - ✅ better encoding of `(gmId, doorId)`
  - ✅ can run navQuery using queryFilter specifying door areas
    - ✅ `<Debug>` can show instanced navPaths using unit quad
    - ✅ can query navcat and show in `<Debug>`
    - can constrain doorways i.e. areas

- ✅ compute room polygons correctly i.e. need to include doors
  - seems ok already?

- ✅ BUG hull width mismatch
  - demo-map-0 had stale 101 symbol (no offset)

- ✅ show closed Doors using instancedMesh cubes
- ❌ show lintels above Doors

- ✅ some doors have no room to slide
  - ✅ mark them `meta.collapse`
  - ✅ when transform them also scale
  - ✅ adjust UVs so scale does not deform texture

- ❌ on add grid item to UiGrid can we try to use maximum available height and width?

- ✅ for doors try track "openess ratio" via persistent array on gpu
  - https://share.google/aimode/EreUiTQQkX01nIvv2

- ✅ why is boolean uniform `objectPick` being set as `0` after we drag world?
  - because onPointerDown we do another object pick
- ✅ fix remove bug i.e. next tab not set
  - need repro

- ✅ future tabs
  - ✅ try make basic tabs components with draggable tabs
    - https://atlassian.design/components/pragmatic-drag-and-drop/about
  - ✅ can drag between different tabs components
  - ✅ can drag out of tabs to outside (not another tabs)
  - ❌ can drag into tabs from outer ui
  - ✅ can move component into tabs from outer ui


## By 7th Apr 2026

- ✅ start using `navcat`
  - ✅ add to `ui__world`
  - ✅ create a webworker which can send/receive
  - ✅ generate demo tiled navmesh in webworker
  - ✅ send via serialization

- ✅ construct `w.nav` and show on floor
  - ✅ extract triangles and draw in floor
  - ✅ send event which can be awaited (`nav-updated`)

- ✅ fix hmr onchange geomorphs.ts, const.ts and many others
  - ✅ fix `vite:hmr circular imports detected` (`pnpm dev --debug`)
  - ✅ `@npc-cli/ui-sdk` root only exports types
  - 🔔 issue arises from newly added webworker i.e. it references world/src/const.ts
  - ✅ fix is to send "layout instances" to webworker so it doesn't know about const.ts

- ❌ on edit `geomorph.ts` should rebuild assets and trigger update
  - move request nav worker message to `<WorldWorker>`

- ✅ do not cut doors out of navmesh
- ✅ vite-plugin-watch-assets recomputes assets.json

- ✅ improve HMR onchange tiled-navmesh config
  - ❌ can send config override message
  - ✅ handle hmr in world.worker.ts and inform `<WorldWorker>`

- ✅ support hmr `DerivedGmsData` e.g. can change gmData.tops.nonHull

- ✅ generate spritesheets for symbols reachable by some MapEdit file
  - ✅ `gen-assets-json` stores `assets.stratifiedSymbolNodes`
  - ❌ script `gen-starship-sheets` restricts to leaves in `assets.stratifiedSymbolNodes`
    - we cannot restrict to leaves: we need every symbol containing an "obstacle" polygon
  - ✅ find every non-flattened symbol containing an "obstacle" polygon
  - ✅ script `gen-starship-sheets` generates spritesheet data using `maxrects-packer`
    - ✅ migrate legacy `npc-cli/service/rects-packer.js`
  - ✅ supports multiple sheets (0-based)
  - ✅ sheets.json schema
  - ✅ write sheets.json

- ✅ `pnpm gen-starship-sheets` should also draw the spritesheets
  - ✅ sheets.json entries have sheetId
  - ✅ draw the spritesheets
  - ❌ find a way to restrict bridge--042 image size
    - more obstacles from it will be added
  - ✅ can `pnpm gen-starship-sheets --prod`
    - produces alternative "optimized" texture `.prod.{texId}.png` only drawing obstacle-covered-parts
    - PROD only: smaller download and still have decor cuboid "obstacles"
    - still wastes texture space (memory)

- ✅ MapEdit provide triangle `<path>` for console--019

- ✅ layout.obstacles have
  - ✅ `symbolKey` (string) of original unflattened symbol parent
  - ✅ `transform` for instancedMesh transform
  - ✅ `origSubRect` used to compute UVs
    - `origPoly.rect` offset by `(-bounds.x, -bounds.y)`
    - to compute UVs we'll also need `meta.symbolKey` to lookup `(sheetId, symbolImageCoords)`

- ✅ BUG map origin is not aligned to world origin

- ✅ symbol asset bounds should come from "top image node"
  - ✅ transform.{e,f} should not include offset when snap
    - ✅ confusing (dx, dy) for console--019
    - ✅ console--019 should have transform.{e,f} 0

- ✅ go through existing symbols and fix
- ✅ need symbol `office--001--2x2` instead of `console--019--2x2`
  - "apparent" alignment issues related to some symbol underlays having doors

- ✅ sometimes `Floor` and `Ceiling` fail due to unassigned or mismatched buffer attributes

- ✅ investigate symbol bounds
  - 🔔 clipping to underlay image bounds means outer part of doors not drawn in thumbnail
    - however provides better thumbnail alignment when laying out geomorphs
    - could even consider further restriction to gridRect
  - 🔔 seen symbol alignment improve on re-add symbol to 301
  - ✅ reflection of symbol takes account of node.offset
    - on reflect y/x-axis we negate x/y-offset
  - ✅ `createSymbolFromSavedFile` should not apply `node.offset` to geometry
  - ✅ check other symbols

- ❌ obstacle polygons should be clipped to image node's bounds
  - otherwise they'll be overlap in symbol spritesheet

- ✅ floor/ceiling textures per gmId not per gmKey
  - 🔔 continuous navmesh: cannot assume same triangles for distinct gmKey instances
  - ✅ draw floor as before but per gmId (ceil still per gmKey)
  - ✅ change NavMesh tile triangle test from gridRect to worldBounds
  - ✅ correctly computing triangles in different instances
  - ✅ for the moment let's override hull doorways with a rect
  - ✅ ceilings per gmId too
    - since using same quad as ceiling would need special attribute/uniform

- ✅ MapEdit: map: geomorph symbol not aligned
  - ✅ keep "the space at top" of 301
  - ✅ remove `node.offset` for hull symbols
  - ✅ add offset to respective `<image>` in map
  - ✅ fix it by changing how we compute mapDefs

- ✅ refactor Ceiling
  - ✅ own quad and attributes (don't use w.floor)
  - ✅ texture indexed by gmKey (needs attribute)
  - ✅ test by supplying new hull symbol geomorph

- ✅ fix missing obstacles
  - ✅ related to reflection
  - ✅ can fix via THREE.DoubleSide
  - ❌ fix without using it by flipping based on determinant

- ✅ obstacles
  - ✅ propagate e.g. `meta.y` from symbol into obstacles
  - ✅ hide unused obstacle quads
  - ✅ use textures
  - ✅ issue with triangular part of console capturing nearby chair
    - console--019--2x2
    - ✅ remove `--prod` from `gen-starship-sheets` and always restrict symbols.{texId}.png to obstacles polygons
  - ✅ clean
    - DataArrayTexture
    - `worldToSguScale * 5`

- ✅ BUG webgpu scene sometimes flickers initially and disappears
  - horrendous prod-only 
  - seems fixed by wrapping everthing in `<Suspense>`

- ✅ fix sporadic lighter/darker floor
  - seems fixed via react-three-fiber `<Canvas flat>`
  - ✅ avoid async re-draw (nav could be ready midway)

## By 27th Mar 2026

- ❌ strategy for extending zod schemas
  - ✅ parse localStorage before load
  - ✅ vite plugin does not use stale schemas i.e. import cache bust
  - ❌ suppose we change schema of nodes, how to migrate saved file?
    - ask Jason
    - https://www.jcore.io/articles/schema-versioning-with-zod
    - `z.preprocess` with function

- ✅ demo-map-0
  - ✅ fix g-301-bridge width/height/thumbnail
  - ✅ issue with path node import i.e. baseRect has wrong size
  - ⚠️ path svg has viewBox `0 0 1200 600` but width `6040px` and height `3039px`
    - changing width/height to 1200/600 fixed it
    - ✅ viewBox `0 0 w h` should override though
  - ✅ draw hull thumbnails differently: polys and rects only
  - ✅ draw map thumbnails using hull thumbnails, not symbols

- ✅ graphical representation of path nodes in thumbnail

- ✅ `pnpm gen-pkg`

- ✅ script watches public/symbol/* and enriches/flattens symbols as `assets.json`
  - ✅ start script gen-symbols-json
  - ✅ start defining schema for `assets.json`
  - ✅ creates `public/assets.json` with symbol lookup
  - ✅ compute walls
  - ✅ compute obstacles
  - ✅ compute doors
  - ✅ towards symbol flattening
    - ✅ packages/graph migrated from npc-cli-next
      - base-graph and Graph namespace
    - ✅ assets.json symbols have sub-symbols
    - ✅ create stratified graph
    - ✅ migrate `instantiateFlatSymbol` ignoring optional doors/walls
      - should 1st store `transform` from decor image node in `decor.meta.transform`
      - decor quads will be transforms of sub-quads of textures
      - decor cuboids will be transforms of base instanced cuboid
    - ✅ can see flattened symbols in assets.json
  - ✅ script should be watching (currently manually running `pnpm gen-assets-json`)
  - ⚠️ some of it should run in browser
    - we'll permit hull symbols edits in prod

- ✅ support image nodes with names `decor key={decorKey}`
  - ✅ sources are svgs in media/src/decor
    - so far, some icons from https://github.com/phosphor-icons/core/tree/main/raw/duotone
  - ✅ vite plugin generates thumbnails
    - packages/media/src/decor/foo.svg -> packages/app/public/decor/foo.thumbnail.png
  - ✅ rename watch-symbols -> watch-assets
  - ✅ image node browser includes decor section
  - ✅ BUG watching decor outside packages/app
    - ✅ `public/decor` is a symlink to `media/src/decor`
    - ✅ vite plugin watches `public/decor/*.svg` and generates manifest
  - ✅ refine decor images
    - ✅ convention for decor image sizes: icons 60x60
    - ✅ can resize image nodes
  - will support e.g.
    - `decor quad key=switch` (textured quad)
    - `decor cuboid color=#ff0` (vanilla cuboid)
  - will generate spritesheets with meta json

- ✅ migrate geomorph.createLayout
  - ✅ implement postParseSymbol 
    - we don't support `removableDoors` or `addableWalls` yet
  - ✅ symbols also have hullWalls (sub of walls)

- ✅ World has mapKey which can be changed
  - ✅ World has meta.mapKey with default "empty-map"
  - ✅ World has WorldContextMenu reading public/map/manifest and can change mapKey

- ✅ move map-node-api schemas into separate files
  - ✅ util/src/geom/schema
  - ✅ ui/map-edit/src/editor.schema
  - ✅ ui/world/src/decor.schema
  - ✅ ui/world/src/assets.schema

- ✅ can see floors in World
  - ✅ start service/geometry.ts
  - ✅ start service/shader.ts
  - ✅ Floor uses instancedMesh demo
    - i.e. some instances with different colours
  - ✅ draw a demo texture atlas and apply it to floor instancedMesh
  - ✅ migrate positionInstances -> transformInstances
    - ✅ demo-map-0 should have at least two geomorphs
    - ✅ LayoutInstance schema
    - ✅ start migrating World query
      - ✅ assets.json has mapDefs in `map` lookup
      - ✅ migrate geomorph.computeLayoutInstance
    - ✅ transform instances
  - ✅ migrate state.addUvs
  - ✅ clean

- ✅ fix start with empty map

- ✅ support recomputing layouts in prod
  - can only edit hull symbols
  - technically re-flatten and re-stratify so could support arbitrary symbol edits

- ✅ assets.json is in world coords
  - public/symbol/*.json are in sgu coords (1grid ~ 60 x 60)
  - we scale by `1/60 * 1.5` i.e. `0.025` so 1grid ~ 1.5m x 1.5m

- ✅ use zod codec for points
- ✅ use zod codec for rects

- ✅ gen-assets-json triggers hot-reload

- ✅ fix misaligned demo-map-0
  - try take `offset`s into account
  - check symbol snapping preserves offset

- ✅ can see walls in World

- ✅ replace dummy gltf with model from fiverr
  - ✅ can see template.gltf
  - ✅ use gltf to jsx for refined import
    - ✅ Blockbench: gltf export: `Export Groups as Armature`
    - ✅ migrate "uncloned" gltfjsx i.e. `pnpx gltfjsx template.gltf`
    - ✅ use a clone like generated jsx
  - ✅ remove walkingRobotGuyGltf, testBlockBench5Gltf
  - ✅ try convert minecraft texture to format
    - fiverr third-party did a great job
  - ✅ try add basic shader i.e. shade by dot product of normal with camera view direction
  - ✅ fix hmr when cloning

- ✅ can "reset file" in dev/prod, cannot delete file in prod
- ✅ remove MainMenu > Open


- ❌ sync navmesh recomputation with MapEdit
  - DEV edit symbol -> recompute assets.json -> refetch + change `w.hash` -> floor redraw
  - ❌ try await nav recomputation in world query
  - ✅ BUG: PROD webworker is refetching assets without changing it
    - need to send the localStorage drafts to webworker

- ✅ sync symbols in other instances
  - symbol thumbnails driven by meta.localVersion updated on `assetsJsonChanged`

- ✅ migrate to `node:util` parseArgs i.e. discard `getopts`
  - keep it for `@npc-cli/cli`


## By 11th Mar 2026

- ❌ migrate existing character to Blockbench
  - head 128x128 (1x1) body 384x128 (3x1)
  - ✅ copy over npc texture svgs
  - ✅ head has texture
  - ✅ head and body have correct texture dimensions
    - body should probably be thinner
  - ✅ body has texture
  - ❌ has arms
    - can dup and flip
- ✅ request third-party
  - https://www.fiverr.com/seanencabo/do-blockbench-models-and-animations

- ✅ can render UiInstanceMenu inside ui e.g. for Tabs

- ✅ towards MapEdit 1
  - ❌ try convert our SVG symbols into GLTF importable by Blockbench GLTF import plugin
    - Migrating from SVG symbols to Blockbench (free as opposed to BoxySVG)
    - ❌ test generate some valid Blockbench file
      - unclear format
      - https://github.com/JannisX11/blockbench-plugins/tree/master/plugins
        - gltf import plugin didn't work
    - ❌ try generate OBJ file and import manually
      - import ignores groups i.e. flat
    - ✅ try programmatically generate gltf and import into blockbench
      - https://gltf-transform.dev/
      - ✅ one cuboid inside a group
      - `pnpm test-gltf-transform`
    - ❌ generate gltf with a texture
      - seem pretty hard if we follow gtlf-transform i.e. weird winding-order
      - instead, try to understand the format exported by blockbench i.e. `cube-exported-from-blockbench`
      - seems everything is stored in a base64-encoded buffer
      - ❌ try to decode that buffer
      - decided against this approach
  - ❌ try create a starship symbol in blockbench
    - inability to support references
  - ✅ add placeholder MapEdit ui
  - ✅ start migrating scripts for "extracting" and renaming starship symbols
    - ✅ towards get-pngs
    - ✅ `pnpm get-pngs root Symbols symbol-root` worked
  - ❌ sketch script to convert an SVG symbol e.g. capture some stuff
  - ❌ parse gltf into e.g. floor, walls, ceiling, cuboids, quads
    - 🤔 maybe can avoid by directly parsing Blockbench JSON
  - ✅ can add group ui
  - ✅ can edit group name
  - ✅ cannot drag node into descendent
  - ✅ when group selected added group should be child
  - ✅ adding group adds a respective <g>
  - ✅ can add rect
  - ✅ can edit group/rect/path name
  - ✅ selected rect has outline
  - ✅ can drag a rect
  - ✅ can resize a rect
  - ❌ can convert a rect into a path
  - ❌ unions of rects/paths is another path
  - ✅ in-browser SVG-based replacement of Boxy SVG editor
    - ℹ️ implement via svg
    - ℹ️ easier to import current files
    - ✅ mock up "tree + svg"
    - ✅ @atlaskit/pragmatic-drag-and-drop for inspector dragging
    - ✅ symbols tree (groups, rects) works properly

- ✅ migrate script to convert png to webp

- ✅ MapEdit has image node
  - ✅ provide some images
    - ✅ symbolByGroup
    - ✅ ensure-asset-pngs script copies files to public
  - ✅ can create node type "image"
  - ✅ can choose image
    - uses imageKey to get image
  - ✅ can restore after rect/image resize

- ✅ MapEdit improvements
  - ✅ fix borders of symbols e.g. zealous trim
    - ✅ apply to cargo
    - ✅ apply to others
  - ✅ scaling snaps to grid but uniform scaling preserves aspect ratio
  - ✅ only one selection rectangle e.g. so visible when object occluded
  - ✅ duplicated object should inherit name prefix
  - ✅ on add rect or image should appear in current viewport

- ✅ figure out correct scaling based on geomorph input files
  - 1x1 sgu (starship geomorph units) ~ 300x300 PNG pixels
  - we scale by 1/5 so 1x1 sgu ~ 60x60 SVG units

- ✅ fix diagonal resize: now covered by absolute?
- ✅ fix disabled toggle inside Tabs

- ✅ more MapEdit
  - ✅ can choose filename to save
  - ✅ can save to file system in dev
  - ✅ try align source PNGs to grid
    - ✅ apply `transform` to rect and image instead of changes x, y, width, height
  - ✅ fix align PNG on scale
    - we prohibit scale of PNG (never scaled them in npc-cli-next)
  - ✅ move dx, dy into image node only
  - ✅ can manually adjust image node offset
  - ✅ can choose save directory `"symbol" | "map"`
    - we won't save svgs but rather "flat symbols" or "maps"
  - ✅ on close image modal without choosing delete image node
  - ✅ dx/dy ui is at top-level
  - ✅ can scroll inspector properly
  - ✅ fix editing id preventing e.g. create rect via `r`
    - seem to happen when select via rectangular area
    - can see node because it remains italic

- ✅ towards type `symbol`
  - need to creates thumbnail for each symbol
  - ✅ organise script into `watch-symbol-thumbs.ts`, `restart-on-fail.sh` and `pnpm -F scripts watch-symbol-thumbs  forever script watches public/symbol`
  - ✅ script watches public/symbol and executes on change
  - ✅ make generic watch-files script i.e.
    > `pnpm restart-on-fail watch-files --globs='[\"packages/app/public/symbol/*.json\"]' --pnpmBin=noop`
  - ❌ try render SVG preview on MapEdit save
    - ✅ use dev endpoint POST /api/map-edit/on-save receives SVG text
    - ❌ symbol/map manifest created on start dev server
      - ✅ server-side svg render
      - ✅ can set width/height in MapEdit
      - ✅ save width/height in file
      - ❌ store svg markup in manifest
  - ✅ /api/map-edit/file/symbol/:filename renders a PNG preview
  
  - ✅ node of type `symbol`
    - ✅ POST /api/map-edit/file/:type/:filename updates public/symbol/manifest.json
    - ✅ PNG preview should include full bounds, manifest needs bounds too for "offset"
    - ✅ modal with symbol thumbnails
    - ✅ clean
      - ✅ symbolKey should be typed
      - ✅ `rect | image | symbol` e.g. "draggable"

- ✅ can lock nodes
- ✅ locked image/symbol nodes have 25% opacity

- ✅ list files via manifest not dev server
- ✅ generate/get maps manifest too
- ✅ on delete file switch to another file
- ✅ on delete symbol/map update manifest and remove thumbnail
- ✅ map needs thumbnail too


- ✅ 1st "extra" symbol `extra--004--desk--0.5x1`
  - i.e. a symbol that does not comes from starship-symbol PNGs
  - ✅ manually add to packages/media/src/starship-symbol/output/extra
    - npc-cli-next svg -> copy data url
  - ✅ `pnpm starship-pngs-to-public` ensures and extends manifest
  - ✅ can add image to MapEdit

- ✅ renaming imports from process-symbol breaks vite plugin
  - should work now using `server.ssrLoadModule`

- ✅ make symbol for `extra--004--desk--0.5x1`
- ✅ hull symbols "image" should not be scaled down

- ✅ can extend symbol lookup without restarting vite plugin

- ✅ can copy/paste nodes between instances
- ❌ sync files in other instances?
  - can load again in other instance

- ✅ change manifests from byFilename -> byKey
- ✅ manifest entries have `key`
- ✅ increment is `10` by default
  - increment is `1` when press shift (translate) or ctrl (select)

- ✅ align sub-symbol of hull symbol
  - ✅ for symbols need their bounds.width and height
  - dimensions of symbol is wrong
  - e.g. 120x120 originally but thumbnail is larger i.e. use `bounds`

- ❌ restart vite onchange map-edit plugin
  - but we do cache bust imports

## By 7th Feb 2026

- ✅ follow a blockbench animation tutorial and export gltf
  - https://youtu.be/y0ees2j17AY?si=EmmdGiXTgI0_11V7&t=240
  - https://youtu.be/y0ees2j17AY?si=ch61BNtn0ErcaXI2&t=388
  - https://youtu.be/y0ees2j17AY?si=DaJvvW05wfqMOhH6&t=466
  - ✅ split legs into upper/lower
  - ✅ split arms into upper/lower
  - ✅ create first pose with upper/lower legs and upper arms
  - ✅ create 0.5s pose by
    - copy right arm @0 to left arm @0.5
    - copy left arm @0 to right arm @0.5
  - ✅ copy 0s pose to 1s
  - ✅ move 3 steps forwards (24fps) and adjust left leg down
    - lower, upper so that "foot" on floor
  - ✅ move 4 steps forwards and adjust hips up (so left foot on ground)
  - ✅ move 4 steps backwards and adjust hips down (so left foot on/in ground)
  - ✅ copy hip frames in `[0, 0.5)` to `0.5`
  - ✅ move 3 steps forwards from `0.5` and rotate left_leg_lower back
    - 🔔 important
  - ✅ copy all left_leg_lower keyframes and:
    - paste on right_leg_lower at `0.5`
    - copy final 3 and paste at `0`
    - remove final 2
    - adjust max time back to `1`
  - ✅ paste over "extra" left_leg_upper keyframe onto right_left_upper shifted +0.5

- ℹ️ Blockbench UI
  - Select all in Timeline:
    - Animation > "Bring up all animators"
  - Scale UI
    - Settings > Interface > Ensure Desktop, Choose UI Scale [0,100]
  - Loop animation
    - Right click > Loop Mode > Loop
  - Default 24 frames-per-second
  - Can also specify max FPS
    - Settings > Preview > e.g. 60fps
  - Shift for 0.25 unit translation

- ✅ responsive grid layout items as packages/ui/*
  - ✅ packages/ui/demo
  - ✅ packages/ui/demo -> packages/ui/template
  - ✅ scaffold-ui script
    - `pnpm exec scaffold-ui`
  - ✅ packages/ui/blog
    - renders mdx
  - ✅ packages/ui/jsh
  - ✅ packages/ui/global
    - e.g. theme button, layouts
  - ✅ registered somehow inside app
  - ✅ defined by layout

- ✅ theme provided by ui context to uis

- ✅ can lock uis via overlay ui
  - e.g. to fix TtyMenu open/close in mobile
  - ✅ rewrite layout so every item created "in same way"
  - ✅ move borders out of uis
  - ✅ add extra component using phosopher-icons

- ✅ move ui borders outside uis

- ✅ persist UiLayout as "ui-layout"
- ✅ persist UiLayout with itemIdToClientRect
- ✅ initial skeleton (ssg) on refresh via persisted data
- ✅ clean initial skeleton
- ✅ retreive persisted ui-layout

- ✅ normalize tsconfigs like bz-frontend
  - ✅ inherit from tsconfig.base.json

- ✅ avoid react-grid-layout initial animation
  - ✅ initialWidth window.clientWidth + positionStrategy={absoluteStrategy} works

- ✅ can right click add grid item
  - ✅ UiGridContextMenu component
  - ✅ create item creates grid item

- ✅ fix multiple ttys
  - need different session
- ✅ ui items receive props.id i.e. `itemId`

- ✅ can remove grid item
- ✅ fix remove grid item bug
  - fix mobile via onPointerUp -> onPointerDown

- ✅ can reset layout from global
- ✅ force grid height full

- ✅ tty should use sessionKey not layoutId
  - ✅ ui context provides uiStore
  - ✅ every ui has respective meta `{ layoutId, uiKey }`
  - ✅ contextmenu can specify sessionKey
    - ✅ ui has optional uiInstantatiorRegistry
    - ✅ Jsh has entry in uiInstantatiorRegistry
    - ✅ contextmenu shows respective ui
    - ✅ bootstrap ui enforces non-existing sessionKey `tty-{n}`
  - ✅ unmount should remove uiConfig
  - ✅ persisted layout can contain partial ui instance meta

- ✅ avoid pinchzoom opening contextmenu

- ✅ popover confirm for ui close
- ✅ popover confirm for Global reset

- ✅ uis have schema validated in `<UiInstance>` inducing type of `props.meta`

- ✅ UiGrid supports tabs
  - motivation: hide Global on mobile; grouping; improve mobile layouts
  - ✅ basic instantiable ui/tabs with layout in schema
  - ✅ show contextmenu on click add tab
    - ❌ tried via external `Menu.trigger` but it broke main `ContextMenu.trigger`
  - ✅ can specify other uis in tab slots
  - ✅ clicking add tab adds ui to new tab
    - ✅ alerts mock
    - ✅ render ui's meta inside tab
  - ✅ ui.layoutId -> ui.id
  - ✅ by default uis have lowercased title `${uiKey}-${firstNaturalNumber}`
    - could change per ui but e.g. tty sessionKey already matches
  - ✅ tab has "break-out" button
    - in future replace with "drag outside"
    - ✅ can break out
    - ✅ issue maybe with stale layoutApi e.g. lack tabs ui?
      - works after hard-refresh
      - happens from empty tabs if add two Jsh tabs
      - seems fixed after  `id := meta.id` and use as dep
  - ✅ try use react-reverse-portal in each grid item
    - reparenting
    - ✅ defineUi ui takes optional portalNode and renders into it
    - all uis (ones in tabs too) have a portal in ui.store
    - ✅ UiInstance provides portalNode and renders out portal
  - ✅ break out tab should preserve portal
    - might need store after all
    - ✅ UiInstance stores in ui.store on mount, but does not remove on unmount
    - ✅ Delete tab removes portal
    - ✅ Delete UI removes portal
    - ✅ Delete tabs removes all sub-portals
    - ✅ re implement break out tabs
  - ✅ ui break out is still broken for Jsh and World
    - still fixed by refreshing
    - probably related to stale layoutApi
  - ✅ delete tab should delete portal too
  - wrap uiStore.setState inside uiStoreApi 

- ✅ redo portals
  - ✅ remove portal code
  - ✅ `uiStore.byId` with values `{portal,meta}`
  - ✅ move UiGrid's `toUi` to uiStore `toInitMeta`
    - initially provided meta pre-zod-parse
    - try use to initiate portals
  - ✅ mount uis in external portal container
    - ✅ listen to toInitMeta
    - ✅ ensure byId rather than in defineUi
    - ✅ fix initial rect
  - ✅ remove toInitMeta using byId only
    - initial meta should be parsed
    - unify `byId` and `toInitMeta`
  - ✅ On add item should parse meta and provide parsed or original to store.
  - ✅ uiStoreApi.addUis
  - ❌ UI has no props except id.
    - avoids need to refine UI props type.
    - ❌ too much bloat in each ui
  - ✅ UI in portal should parse meta too.
  - ✅ fix Tabs
    - need to create portal which is not auto-added to grid
    - ✅ `byId.meta.parentId` is undefined or tabsId
    - ✅ UiGrid does not render portals with parentId
  - ✅ fix overwrite uis on hmr
    - previously the last persisted uis were reverted to
    - currently continually tracking ui.store in layout.store uiLayout.toUi
    - alternatively could use a state variable in routes/index.tsx

- ✅ refactor layoutApi e.g. remove addItem

- ✅ merge layout.store into ui.store + persist (?)
  - ✅ ui.layout uses persist middleware
  - ✅ restore layout from ui.store
  - ✅ migrate rest of layout.store e.g. ready
  - ✅ remove layout.store

- ✅ packages/ui/world
  - ✅ create dummy package
  - ✅ add react-three-fiber
  - ✅ import and view gltf
    - debug via gltfjsx i.e. `pnpx gltfjsx TestBlockbench5.gltf`

- hmr issues
  - ✅ onchange ui.store sometimes lose layout
  - ✅ ui.store issue with context...
    - editing Tabs caused it to disappear
    - seems related to zustand ui.store hmr behaviour
      - even when only imported, not fed thru context
    - apparently fixed via preservation over hmr using `import.meta.hot.data.__ZUSTAND_STORE__`
  - ✅ can we avoid remount on edit ui.store?
    - preserve uiRegistry on hmr (similar to ui.store fix)

- ✅ move uiStoreApi.uiGrid to ref
- ❌ addUis supports opts.layoutItems
  - appendLayoutItems is now inside UiContext, not uiStoreApi
- ✅ uis have play/pause button tied to meta.disabled


## By 3rd Jan 2026

- ✅ initial setup (thanks Jason Yu)
  - vite
  - pnpm
  - tailwind
  - biome
  - tanstack router
  - nested tsconfigs
  - monorepo with catalog
  - package.json exports

- ✅ packages/parse-sh
  - https://github.com/un-ts/sh-syntax
  - ✅ build main.wasm
  - ✅ can instantiate main.wasm
  - ✅ wrap main.wasm i.e. `parse` returns pointer and need "return value" instead
    - https://github.com/un-ts/sh-syntax/blob/d90f699c02b802adde9c32555de56b5fec695cc6/src/processor.ts#L219
  - ✅ validate using zod
  - ✅ extend underlying structs somehow
  - ✅ test at http://localhost:5173/test-wasm/
  - ✅ cli -> parse-sh

- ✅ upgrade to mvdan-sh go version 
- ❌ upgrade to latest mvdan-sh
  - not yet
- ✅ interactive parsing works!

- ✅ follow blockbench rigging tutorial
  - ✅ start using desktop app for better save functionality
  - cube at center; move right 3; scale uniform +1 (option/alt + drag)
  - dup: cmd + d, undo: cmd + z, redo (rebound): cmd + shift + z

- ✅ add react-grid-layout at root index
- ✅ add mdx
- ✅ can use tailwind typography styles in mdx

- ✅ dark theme
  - ✅ theme store
  - ✅ theme switch in react-grid-layout
  - ✅ fix dark mode colours


- ✅ start packages/cli
  - ✅ start migrating parse.ts
  - ✅ start extending `syntax.Command` parsing
    - extend structs.go, run `pnpm build:wasm`
  - ✅ does namespace `MvdanSh` still make sense?
  - ✅ start migrating tty.shell

- ✅ packages/cli has Terminal component
  - ✅ add BaseTty
  - ✅ add Tty
  - ✅ test mount Tty
  - ✅ fix issue `failed to expand word`

  - ✅ add react-query
  - ✅ packages/cli has getCached based on packages/util QueryCacheApi
  - ✅ initialize using app's queryClient

