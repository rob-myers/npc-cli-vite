# Attacks

An npc attacks another by jsh `act`, e.g. an SCP shoving a D-class. Its clips are lazy, in `current-lazy.glb`, and each victim's half is a clip of its own (`docs/blockbench.md`, The victim rig).

The World's side: an attack's per-npc state and its per-frame work, statue holds included, is `components/npc-attack.ts`. Holding a victim in a paired clip is `components/npc-pair.ts`. The shove, deck and pull are `components/npc-shove.ts`, tuned by `shoveConfig` in `const.npc.ts`. `w.e.shove` routes to it, and each shove emits `npc-shoved` (`{ npcKey, by, down, way }`). jsh's side is each SCP's module, below.

**The World holds no SCP.** It has the generic moves an attack is made of: walking up, gliding, pairing, shoving, pulling, morphing, a palm on the face, a portal's haul, a shudder. jsh imports them from `@npc-cli/ui__world/actions` (`src/actions.ts`). Each SCP's attack is jsh, with its own tuning, in `packages/cli/src/jsh/world/scp/scp-{017,035,049,096,106,173,457,610,650,682,1000}.ts`, and `act … attack:` picks it by skin.

## The shove

```sh
act scp-682 push:d-0          # done as the hands land, `shove:` its old name
act scp-682 push:d-0 wait     # done once its effect is over
act scp-682 push:d-0 by:2     # stronger: stumbles up to 2m
act scp-682 deck:d-0          # knocked over, alive: decked
```

1. **Clips.** It waits for the lazy clips (`w.npc.untilLazyClips`), loading them if need be. Suppressed, it fails `lazy clips suppressed`.
2. **Who.** The victim must stand free: not hurt, dead, downed, stumbling or hard pinned. Sat on a seat, they are shoved off it instead (see Off a seat). Else `not shovable`.
3. **Reach.** Mid-attack from here (`whileActing`), its victim makes way for no one (`docs/sidestep.md`), and `separate` never has it yield. Both agents' radii plus `reachGap`, give or take `reachSlack`, so a big SCP stands off further. It needs a clear line to them too (`lineClear`): no wall, nor a door shut or shutting. Not ready, it walks straight up to them, else round by the navmesh, e.g. through a door, until ready. Failing that, `out of reach`.
4. **Contact.** It turns to them, plays `attack_shove`, and glides hard pinned so its hands meet their chest `hitSecs` in (`glide`, ending `contactAt` apart, scaled by its width). The crowd neither pushes it off its line nor shuffles it off them. It follows through, then is pinned softly where it stands (`unpin`). Paused or killed before the hands land (`signal`, from jsh `act`), it stops, back at rest and unpinned, and a pause begins again once resumed. After, the push plays out.
5. **The push** is the attacker's facing. The victim flinches at the chest (`pushFlinch`), less with a wall close behind.

**Statues** (`npc.isStatue`, a skin with `move=warp`, e.g. 173) never play an attack clip. They hold one frame of it, `statueFrames`, as their rest (`attack.statue`, `tickStatueHold`). So 173 arrives posed, hands out, and the hit lands at once. Once the shove's effect is over it snaps back to its rest pose (`endStatueHold`), never left reaching out.

## The stumble

Driven by hand, not the crowd: the victim is hard pinned and moved each frame (`stumble`).

- **How far.** `stumbleBy` (1m), or `by:`. Planned up front (`planStumble`, `roomToStumble`), slid along the navmesh so a wall or table edge turns it. A wall stops it `wallLean` short, as its clips lean the way they go. A door they may open is passed, and opened as they set off (`openDoors`). A locked one stops it.
- **Speed.** It sets off at `stumbleSpeed` as the hands land, keeps it up, then brakes hard to rest: no long creep on stalled feet. A shorter or longer stumble, e.g. `by:` or a knock-on, scales it by the root of the distance.
- **Gait.** The way they are pushed, in their own frame, picks `back`, `forward`, `left` or `right`. A jolt (`attack_stumble_{way}_victim`) for `joltSecs`, then its loop, paced to their speed by `stumbleStride[way]`. Each step is slid along the navmesh from where they are, so they follow a wall round rather than cut across it.
- **Crouched,** they stay so, in their crouch's gaits, less far (`crouchedKeep`) and slower.
- **The end** fades into their rest pose over `recoverSecs`. Hit, or sent on a move mid-stumble, theirs takes over.
- **A statue** barely moves: it slides `statueBy` (0.15m) as it stands, with no jolt, loop, brace or flinch. It knocks no one on, and `down` slides it too, as it never falls.

**Knock-on.** Whom they meet is knocked on as the bodies touch, and they follow them to where that stumble ends.

- Met is within `meetRad` (40°) of their line. Further off, they graze past and the crowd nudges them aside.
- One deep by default: a knocked-on npc meeting another flinches them. But the victim goes at least `leastBy` (0.5m), walls allowing, so the chain goes on as far as that takes, at most `maxKnockOns` npcs.
- Whom they meet who cannot be shoved, e.g. sat, only flinches.

**Bracing.** Stood with under `braceUnder` (0.15m) of room, they brace in place instead: `attack_brace_{way}_victim`, a teeter from the ankles and a catch. It never reaches towards the shover, only the way they are pushed.

## The engulf

```sh
act scp-017 attack:d-0
```

scp-017 dives into its victim's head, shrinking to a point, and darkens within them from the head down. They are gone, and it grows back to itself in their place (`jsh/world/scp/scp-017.ts`, `engulfConfig`). As they go it emits `npc-engulfed`. No pairing.

- **Who.** Anyone a shove could take, or anyone sat or lying at a doable, unhurt. For those it stands beside the seat or bed, as a pull would (`besideDoable`).
- **The leap.** From `leapFrom` (1m), or beside them, it turns to face them (`npc.look`), then over `leapSecs`: `attack_engulf` plays in place, and the code glides it into their head, facing it, shrinking about its feet. Up high, e.g. a top bunk, it rises and turns first (`climbSecs`), then dives in (`crossSecs`). Its label fades (`labelStyle.opacity`). It leaves the crowd till the end, so it never pushes them, and they need no pin.
- **The dark.** Within them it takes their size, shape and pose, `coverBy` (2%) bigger, but is drawn only above a line falling from over their head to under their feet over `solidSecs` (`npc.solid`), as they dissolve above it (`npc.rise`). `npc.down` turns both lines round, from the feet up to the head down, and a `rise` of `0` drops nothing either way. Their border lightens to its own (`outlineLight`). Both go by bind-pose height, so along the body even lying. They struggle meanwhile: stood, in `attack_engulf_victim`, else their posture's `_pain_high`, eyes `scared`, slowing to a stop. They still make way, e.g. `sidestep`, and it follows them. Then they are removed, their mesh hidden first.
- **In their place.** On a seat or bed it takes it, facing as they did, at rest in plain `sit` or `lie` (`takeSeat`), and over `shrinkSecs` goes back to its own size and shape there. Stood, it rejoins the crowd.
- **Cut short.** Hit, it stops, and they are as they were. Before it is within them, e.g. they got up, it fails `missed`, and eases back to where it leapt from, growing to its own size (`backSecs`).

## The mask

```sh
skin d-0 mask:scp-035   # wears the mask
act d-0 attack:d-1       # its wearer passes it on, whatever their skin
```

scp-035 is its mask, worn by any npc as a skin remap, or by scp-035 itself, whose face overlay it is (`jsh/world/scp/scp-035.ts`, `maskConfig`, `wearsMask`). Its host takes a victim's face in both hands and draws it to its own, and the mask passes over. As it ends it emits `npc-masked`.

- **The reach.** It walks up, then glides into the clip's own gap, turning to them (`glide`). Facing more than `grabOver` off, they are grabbed and turned round first (`attack_grab_turn`), else eased round (`settlePair`). It holds them by `attachPair`, their half of `attack_mask` played in step: they stiffen, arms at their sides, eyes `scared`.
- **The pass.** Their faces meet almost touching, `passSecs` in. The mask dithers off one face and onto the other, as patches placed `by` the pass (`npc.shareSkin`). Then it is the new host's own remap, saved with the map. scp-035 itself, its own face being the mask, takes the victim's face overlay in its place.
- **After.** The old host, the mask gone, lets go at `limpSecs`, decayed fully, stands dazed `dazeSecs`, then is left brain dead, the clips fading in over `brainDeadFadeSecs` so the head sinks slowly: stood, but no longer in control of their body (clips `brain_dead`, `deathConfig.limpSet`). Moved meanwhile, e.g. by `sidestep`, they move brain dead too: sleepily, at `limpPace` (half) of every gait's speed, never running (`anim.pace`). `w.e.mask` ends there. jsh `act … attack:` then waits `maskSlackSecs` (in `act.ts`) and has the new host shove them over dead (`shove` with `kill`), ending once they land. A host is always decayed: the new one's fades in over `decaySecs`. Either's `fx` is saved with them.
- **Cut short.** Hit, it lets go, and the mask goes back to its old host. Without the mask it fails `wears no mask`, and on one already masked `already masked`.
- **Paused or killed.** `mask` takes a `signal`. Aborted before the mask has passed, it lets go at once, even whilst the World is paused, and the mask goes back. After the pass it only lets go sooner. jsh `act … attack:` aborts it on a kill, or a pause by more than the World (`resumable`, `stops`), and once resumed begins again. Paused after the pass, the shove waits, then goes on. Paused before its hands land, it stops and begins again. Killed then, the old host is left brain dead and alive.
- **Heights.** The clip assumes two of one height. A taller host lifts its victim (`tickHeld`). A taller victim is not yet met face to face.

## The touch

```sh
act scp-049 attack:d-0
```

scp-049 lays a bare hand on its victim's cheek, and they die, then rise a 049-2 (`jsh/world/scp/scp-049.ts`, `cureConfig`). Any npc in scp-049's skin may.

- **Immune.** A skin whose meta names it in `immune`, e.g. the mtf skins' `immune=scp-049`, fails `immune`.
- **The touch.** It walks up, glides into the clip's own gap and pins them (`attachPair`), so skin really meets skin. `attack_touch` reaches its right hand round from behind it to their cheek at `touchSecs`, holding it whilst they stiffen and shudder, their knees then softening.
- **Death.** At `letGoSecs` it lets go and they fall dead, limp (`die_brain_dead`), a drawn phaser lowered.
- **Rising.** On game time, outliving the act: once landed, or sunk where they stood with no room to fall, and `riseAfterSecs` lain, they morph into a 049-2 over `morphSecs` (`npc-morph.ts`), take its skin, and get up as one, any phaser stowed (`w.guns.stow`). Which, of `turnInto`, is `w.gameTime.random()`'s, so `lockstep` replays it. It emits `npc-cured`.
- **Paused or killed** before `touchSecs`, it lets go, no harm done, and `act` begins again once resumed. After, the touch is done: they die and rise all the same.
- **Sat or lying.** It walks beside their seat or bed, by their head, and lays a palm on their cheek there (`touchFaceNow`, `npc-touch-face.ts`). They clutch their head (`{sit,lie}_pain_head`) and die where they are, then rise a 049-2 and stay put.
- **Out of reach**, it pulls them up first (see Pulled), steps in as they stand, and touches them standing. That is a top bunk (`pullConfig.highBed`), something low over them, e.g. a top bunk over theirs (`overhangs`), or a cheek past `touchFaceConfig.reach`, e.g. across a double bed. It decides before walking.
- jsh `act scp-049 touch:d-0` is its attack too.

### A palm on the face

jsh `act rob touch:kate` does the same touch harmlessly (`touchFace`). Stood, it walks up before their face. Sat or lying, beside them, as above.

- **Its stoop** goes by how high their face is: `attack_touch_low`, `attack_touch_mid`, else stood `attack_touch`. It uses its hand nearer their cheek, the left one mirrored (`attack_touch_left`...).
- **Its palm** is laid on by IK each tick (`tickPalm`), eased on and off over `palmOn`. Its elbow goes out past their head and down (`touchFaceConfig.elbow`).
- **Closing in.** Whilst their cheek is out of its arm's reach, it slides towards it, at most `closeIn.most`. Once done it eases back, still pinned, so it never walks on the spot.

## The claw

```sh
act scp-049-2a attack:kate
```

A 049-2 lurches up and claws them (`jsh/world/scp/scp-049.ts`, `clawConfig`): it walks within both radii and `reachGap`, turns to them, and glides so `attack_claw`'s hands land on their chest at `hitSecs`. They take a hit there: a flinch alone, no clip. It emits `npc-clawed`. Paused or killed before it lands, it stops.

## The maul

```sh
act scp-096 attack:kate
```

scp-096 screams, sprints at them and tears them down dead (`jsh/world/scp/scp-096.ts`, `maulConfig`). Any npc in scp-096's skin may. Sat or lying, it screams first, then pulls them off (see Pulled) in place of sprinting.

- **Rage.** It wears the clip set `scp_096_rage` (`npc.setClipsOf`), turns to them and plays `scp_096_scream`, its face uncovered and its arms raised high overhead, folded as they pass its front. Those within `screamClear` are moved off first.
- **Sprint.** It follows them at `sprintScale` times its pace (`w.e.follow`, fast), re-aimed as they move, until within reach with a clear line. Anyone its body would meet within `pushAhead` ahead is knocked aside with a stumble (`stumbleOff`), the player too, so a doorway never holds it (`pushAside`). Its skin's `allAccess` opens any door bar a sealed one, so a lock never does either. Held up `stallSecs`, e.g. beside someone at a corner, anyone touching it is knocked away.
- **Walkers.** Its arms reach past the crowd's radius as it runs, so whilst it sprints its radius is `rageRadius`, and its neighbours are found twice that far out (`agent.collisionQueryRange`, for it alone). The crowd keeps walkers off its arms. It closes the last steps at its own radius.
- **Maul.** It glides into the clip's own gap and pins them (`attachPair`). `attack_maul` seizes them at `seizeSecs`, rains blows on them, then drags them to their knees. At `letGoSecs` they fall dead, backwards, a drawn phaser lowered. It emits `npc-mauled`.
- **Calm.** However it ends, it gives back its own clips, pace and radius.
- **Paused or killed** before the seize, it calms, no harm done, and `act` begins again once resumed. After, they die all the same. Killed mid-sprint it runs on a few steps as it slows.

## Pulled

```sh
act rob pull:kate              # `oust:` its old name
act rob pull:kate by:2         # standing, dragged 2m; sat or lying, 2m more once up
```

One sat, lying or at a doable, e.g. a shower or basin, is pulled off onto the floor first (`pullOff`, `npc-attack.ts`, `pullConfig`): by scp-035's mask, a 049-2's claw, scp-096 and scp-106 (`pairOf`'s `pull`), and by scp-049 out of reach. jsh `act … pull:` does it alone, and pulls one standing free too (`free`).

- **Standing.** At a doable, they are hauled to `w.e.besideDoable`'s spot beside it, as when sat, with no drop. Free, they stay put till dragged, pulled only from their side or front, as from behind its arms would reach through them for theirs. With no way there that has room, they are faded instead (see Off a seat). Still stumbling, e.g. just pushed, they are not pullable.
- **Dragged.** Standing, the rest of `by` (`pullConfig.by` unless told) past where they land: sat or lying, `by` more once up (`drag`). They stumble towards it as a push's victim does (`stumble`, with `leads`, so it is never met), and it walks backwards ahead of them, its hands still on them, as far as it has room behind.
- **No wall nor shut door between.** Free, their way is the nearest to the puller's with 0.8m clear straight before them (`slidesTo`, the npc's `openDoorsFilter`). It steps in to where it pulls from only along a clear straight line, else it is out of reach, e.g. kept out of a full `max-walkers` room.
- **Its walk up.** Within `strafeWithin` of where it pulls from, it faces them and strafes there, rather than turning round and back.

- **Where.** Their way off goes from their chest, since lying they are off to one side of their place: towards the side `w.e.besideDoable` picks. Lying, it is square across the bed from beside their chest, within `reach.across` of the navmesh. Neither side clear there, they are pulled off its end instead, unless it is high: see Off the end. Only then are they taken across by their legs, as far as `reach.along` towards their feet, as their arms may meet the next bed. The attacker stands at the first of the navmesh along it, where they land, those there asked to step aside (`clearSpot`). Sat, it stands at least `sitReach` from the seat, so its lean misses their head. With no room behind it, it stands aside instead, so they end clear of it: on their held arm's side, else `freeArmGap` further off, as their free arm flails. Short of it by more than `standSlack`, e.g. sent elsewhere, it is out of reach. Else it steps the rest of the way in as it takes hold.
- **Moved meanwhile**, e.g. respawned, it lets go: jsh says they are no longer where they were.
- **The grip.** It stows a drawn phaser, and theirs, lowers psi and plays `attack_yank`, taking hold at `grabSecs`. Its hands reach for their wrist and elbow each tick (`tickGrasp`), each hand the point on its own side, elbows out, kept before it and to that side (`graspConfig`). Each keeps the point it first took, so neither jumps as their forearm turns.
- **Sat.** They are slid down to where they land over `pullSecs`, no faster than the stumble stands them, so never sinking into the seat, facing as they were, stumbling the way they are pulled (`stumbleWay`).
- **Lying.** `attack_pulled_off_victim` (mirrored for their right) holds their chest still, so the code moves them along their way off alone, in three stages: rolled onto their side as it takes hold (`rollSecs`) and dragged to the bed's edge (`edgeSecs`, `edgeIn`), legs swung down there (`sitSecs`), then stood and stepped out. They fall from the bed's height as they stand, faster as they go, landing at `landSecs` as the clip's knees buckle. Then they ease into standing at rest, their origin and facing taking over the clip's root as it fades (`standFrom`). Meanwhile their select ring and shadow follow their body, not their origin (`anim.bodyAt`).
- **A high bed**, e.g. a top bunk (`highBed`): it reaches up, upright (`attack_yank_up`), and they land with knees bent deeper (`attack_pulled_off_high_victim`).
- **Under something low**, e.g. a top bunk over theirs, it crouches (`attack_yank_low`), its head over its feet. That is anything on its way to them above their bed or seat spanning part of `lowSpan`, scaled with it (`overhangs`). A table over a seat is too low to count.
- **Off the end**, e.g. a double bed: it takes both their ankles and drags them on their back, feet first (`attack_pulled_off_end_victim`, no mirror, no `smooth`). Their hips lead, held still by the clip, to `reach.end` past their feet. It lets go as their legs drop over the end. They sit on it, then stand facing it.
- **Smooth.** `act … pull:kate smooth` (alias `careful`, `carefully`) never puts them on the floor. Lying, it gets them up without flailing (`attack_pulled_off_smooth_victim`). Sat, it fades them off rather than tip them (see Off a seat). Off a high bed they sit on its edge, then slide down feet first, lowered eased rather than dropped (`attack_pulled_off_slip_victim`). Each lying clip's timings are its own (`pullConfig.ways`).
- It steps back as it pulls, on the navmesh alone, never into a wall. Lying, as far as they are dragged to the edge, so its hands keep theirs. Sat, clear of them by both radii (`backGap`). Then they are back in the crowd, stood.
- **Paused or killed** as it walks up, it stops, and `act` begins again once resumed. Once it yanks, the pull plays out.

### Off a seat

Sat, it takes them by both shoulders where that is proven clear of them: from in front within `shoulderConfig.frontDeg`, or squarely from the side within `sideDeg` of side-on, never behind it (`npc-pull.ts`). Else, in order (`npc-throw.ts`, `throwConfig`):

- **Pulled back** (`planPull`). It stands behind them exactly as `attack_pull_seated_back` was keyed (`pullGap`, within `pullSlack`), so its hands meet their shoulders, gliding in as the clip reaches (`reachSecs`). At `throwAt` they topple onto their back, decked and up again at once, and its hands follow them a moment. Then it steps aside and turns to watch them pass (`pullStep`). As the clip ends, its place, facing and agent take up that step at once, the clip ending on `breathe`'s first frame, so nothing moves. Meanwhile its shadow, ring and label follow its body (`anim.bodyAt`). Only where that step lands on the navmesh.
- **Faded** (`planFade`). Their topple does not fit, or `smooth`. It stands within reach of their near side (`pullReach`, `pullBody`), plays `attack_pull_for_seated_fade`, its hands on their near shoulder, sweeping to where they appear, else its mirror. At `pullAt` they fade to stand where the sweep ends (`fadeAhead`, `fadeAside`), facing it. One stood with no room is faded the same way.
- **Shoved** (`planShove`, by `push`). It stands opposite the way they fall, back or a side, wherever their topple fits, the way whose far side is nearest it first: `attack_throw_back`, else `attack_throw_side` (their right shoulder), else its mirror. Its hands follow them a moment. Decked and up again at once, else dead with `kill`, e.g. by scp-035's mask.
- **Their topple** is fitted as it plans (`seatTopple`), before it stands in their way, and played as planned (`setHurt`'s `death`).
- **None fits**: `cannot pull … from here`.

## Scared

```sh
act kate scare:rob
```

Kate walks within `near` of rob, as far as the navmesh goes, faces him and scares him (`scare`, `npc-scare.ts`, `scareConfig`), from any posture. It ends once he has cowered `holdSecs`.

- **Startled.** His eyes go to the `scared` slice and his head and chest jolt away from her (`scareFlinchConfig`). Sat, he recoils (`sit_scared`).
- **Off it.** Sat, after `reactSecs` he fades to stand beside his seat, away from her (`w.e.stepOff`). Lying, at once. He jolts again as he appears.
- **Cowering.** He faces her and cowers (`scared`), his eyes scared, then is calm again: eyes open, at rest, unless something took him meanwhile.
- **Paused or killed.** Killed, he is calm at once. Paused, `act` begins it again once resumed.
- **By an SCP.** scp-1000 and scp-682 scare one they cannot pull off their seat, then transmit. He fades off towards it, within its reach (`away: false`), and it goes on as he starts to cower (`hold: false`).

## The pocket

```sh
act scp-106 attack:kate
```

scp-106 slashes them, shoves them through a portal it opens, follows, and comes out of another (`jsh/world/scp/scp-106.ts`, `slashConfig`, `scp106Config`).

- **Where.** It aims at the edge of each clear place within `wallReach` of them (`w.portals.placesNear`), wherever anyone stands, at most 60° off square on (`squareCos`). For each, it may stand `reach` from them opposite it, both ends on the navmesh with a clear line (`standFor`). The nearest push wins, then the shortest walk. It looks at `wallsPerTick` walls a tick. None, it only slashes.
- **Slash.** A slow backhand, `attack_slash`, by `strikeNow` (`npc-attack.ts`), which the claw shares. Its glide ends on that line, facing along it (`glide`'s `along`). They flinch. It emits `npc-slashed`. As it lands, the portal opens there.
- **Shove.** Once they recover, they turn to it, and `shoveNow` with `into` glides onto the same line: pushed along its facing to the portal's edge. Still stumbling (`intoFallAt`), they fall backwards through it (`fallIn`, `docs/portals.md`), unless stopped short by `intoSlack`.
- **Haul.** Once they lie there, it walks in over them past their head, takes their wrists and hauls them backwards into the dark, both fading (`haulIn`). The portal shuts as it hauls them. Both are lost.
- **Emerge.** After `pocketSecs` it opens another within `emergeReach`, at least `emergeMin` off, walks out and shuts it. The victim stays lost: `act kate exit:portal-3` brings them out.
- **Paused or killed** before the shove lands, or as they stumble at the portal, they stop where they are, the portal shuts, and `act` begins again once resumed. Meeting someone on the way, they stop short of them, unknocked, and the portal shuts. Paused as it walks up to the portal, it follows once resumed. Killed then, the portal shuts on them. Inside, the rest plays out.

## The snap

```sh
act scp-173 attack:d-0
```

scp-173, a statue, is at once before them, its hands about their head, their neck snapped (`jsh/world/scp/scp-173.ts`). They are dead from then, held aloft and dangling. Once it moves, or either is gone, they fall back, lying where a body fits.

- **Who.** Anyone not dead. Sat or lying, they are first stood at once beside where they were, with no animation (`w.e.navNear`, respawned).
- **Where.** Before them, as `scp_173_snap` pairs them, facing them: where they face if that is on the navmesh, else the nearest way round them that is, and they turn to it.
- **Held.** It warps there and holds the clip's one frame, as a statue holds a shove's (`attack.statue`), softly pinned, so its next move is not refused. They are paired with it (`attachPair`), their half looping: limp, feet off the floor.
- **The drop.** A keyed tick, `snap {npcKey}`, watches it. Its pose changing, being moved at all (a warp leaves `attack.statue` set), or a snap of someone else lets them go. They fall by `die_back`, fitted as a shot's fall. One respawned meanwhile is let go alive.
- **The job.** `act` runs until they drop. Killed, it drops them, and scp-173 stands at rest where it is (`endStatueHold`). Paused, it holds on, and resumed, it waits again.

## The burn

```sh
act scp-457 attack:d-0
```

scp-457 seizes them by the upper arms, setting them alight (`jsh/world/scp/scp-457.ts`, `igniteConfig`). They run flailing, fall dead, and the flames die down, leaving them charred.

- **Who.** Anyone a shove could take. Sat or lying, they are pulled off first (`pullUp`).
- **The grab.** `scp_457_grab` pairs them. The fire catches at `catchSecs`, and it lets go at `letGoSecs`. Paused or killed before the catch, it lets them be.
- **The burn.** Their `burning` effect spreads from between its hands over `spreadSecs` (`igniteConfig.from`, `fxOrigin`), then they panic until `panicSecs`: short dashes this way and that (`dash`), both arms beating at the flames (`burning_flail`, an upper clip on each side). Then they fall dead forwards where a body fits, else on a side (`die.forward`), and the flames die down over `subsideSecs` (`fxAmount` 1 to 2). It runs on game time to its end, however `act` ends. A newer burn ends it, as does a revive, which gives back their own look.

## The infection

```sh
act scp-610 attack:d-0
```

scp-610 holds them and breathes into their face (`jsh/world/scp/scp-610.ts`, `infectConfig`). They break free, stagger about clawing at themselves, then the nerves spread over them and they move as scp-610 does.

- **Who.** Anyone a shove could take. Sat or lying, they are pulled off first (`pullUp`).
- **The hold.** `scp_610_infect` pairs them: it grips the front of their upper arms and leans in, their head turning away, till they break free at `letGoSecs`.
- **The stagger.** For `struggleSecs` they walk this way and that (`dash`), each walk towards where the fewest stand near (`keepClear`), both hands clawing at their own face and chest (`infected_claw`, kept close, so walkers pass).
- **The change.** The `nerves` effect spreads over `spreadSecs`, then they wear scp-610's clips (`setClipsOf`), saved with the map, as the effect is.
- **Cut short.** Paused or killed whilst held, they go uninfected. Whilst they stagger or the nerves spread, it stops there: no nerves, no clips.

## The loom

```sh
act scp-650 attack:d-0
```

scp-650, a statue, is at once behind them, facing their back, frozen in the wind-up of an attack it never makes (`jsh/world/scp/scp-650.ts`, `loomConfig`). They come to no harm.

- **Where.** `gap` metres behind them, facing as they do, else the nearest way round that is on the navmesh. None: `no room behind them`.
- **The pose.** A frame of `scp_650_loom` at random (`poses`, `w.gameTime.random`). It holds it as a statue holds a shove's (`attack.statue`), softly pinned, until it next moves.
- **Never seen to turn.** A statue's look snaps round at once, as it warps (`anim.lookAt`), so no turn replaces its frame.

## The transmission

```sh
act scp-1000 attack:d-0
act scp-682 attack:d-0
```

scp-1000 and scp-682 each grip them by the arm and lay a palm on their forehead. They shudder as if something passes into them, then it shoves them off (`jsh/world/scp/transmit.ts`, `transmitConfig`). What it leaves in them is yet to come, different for each.

- **Who.** Anyone a shove could take. Sat or lying, they are pulled off first (`pullUp`). Where no pull can, they are scared off instead (see Scared), and it walks up.
- **Its own clip.** `scp_1000_transmit` and `scp_682_transmit` are keyed at each one's size, with the same timing. Close in, the victim is pulled in beside it, a little to its left, so its palm has room past their heads. Its left hand takes their right upper arm.
- **The shudder.** From `shudderSecs[0]` to `[1]`, small kicks of their flinch springs at random about the head and chest (`shudder`, `shudderFlinchConfig`), over their half of the clip.
- **The shove.** At `letGoSecs`, as its hands land, they are let go and stumble `by` metres along its facing, as a shove's victim does. The stumble is their reaction, so their half's own keys after that are never seen. It recovers to its idle.
- **Its own lean.** It sets `anim.lean.keyed` whilst it holds them, so a leaning skin keeps the lean its clip was keyed with.
- **Cut short.** Paused or killed before the shove, it lets go and they stand where they are. A pause begins again once resumed.

## Techniques

What the engulf does that other attacks may reuse.

- **Travel in code.** A clip plays in place, and the code glides and turns the npc onto a target, perhaps moving. No clip per approach angle.
- **Becoming another** (`npc-morph.ts`). `formOf(w, skinKey)` is how a skin looks, worn by no one perhaps: its size, body shape, skin (`skin: false` keeps one's own, as the engulf does), a `remap` over it, and clips, else with `poseOf` an npc's pose. `morph(npc, form, u)` draws another `u` of the way to it, after their mixer, each tick, its clips from halfway (`npc.setClipsOf`). It writes over the bones their mixer posed. three's mixer rewrites a bone only when its own value for it changes, e.g. a still limb's never, so such a bone would keep what `morph` wrote. So each tick `morph` first puts back any bone still holding what it wrote (`putBack`). Before their clip changes mid-morph, call `releasePose`: the new clip's value may equal what it wrote, and be taken for its own. `unmorph` undoes it all. From jsh, `w.e.formOf` and `w.e.morph` (`null` undoes), as jsh `act mtf-0 mimic:mtf-2` does: a disguise till killed. E.g. a victim turning into a 049-2.
- **Out of the crowd.** `removeAgents` with `keepPhysics`, then `placeNpcAt` to rejoin. Two bodies may overlap with no pin, as a pinned npc blocks walkers. Meanwhile `w.npc.pushBody` each tick, else its physics body stays where it left, steering walkers round nothing (`heed`).
- **Held in the crowd.** One moved by hand, e.g. held, gliding or stumbling, keeps their agent, hard pinned (`npc.setHardPin`). Each tick the code places them, and the pinned write-back in `NPCs.tsx` undoes the crowd's push. Walkers steer round them, else stop `stuck`, and two pinned may overlap. Not for one who merges with another (engulf) or lies dead (a corpse's sensor). Placed off the navmesh, their agent is too.
  - **A pin is always released.** `unpin` it in a `finally` that covers every throw after the pin, e.g. `glide`, or `pullUp` stepping it in. Else it stays pinned, and anyone it overlaps walks on the spot.
- **See-through.** Ease `npc.stipple`, a ghost's dither. The material has no alpha blend.
- **Stilled.** Ease a clip's `timeScale` to `0`, freezing them mid-motion.
- **Removed mid-clip.** `removeNpcs` hides the mesh before stopping its mixer, else a frame drawn before it unmounts shows it in its bind pose, e.g. paused.

## Knocked down

Decked (`deck:`, `w.e.shove`'s `deck`), they stumble back harder than from a plain shove, `deckBy` (1.6m) unless `by:` says, set off `deckHard` (1.5) times as fast, then fall `fallAt` of the way through it, still moving. They fall as the dead do, alive (`knockDown`, see `docs/deaths.md`). A door they may open along the fall is opened first, so it fits through. They lie decked, eyes shut, and come round as a decked shot does (`attack.downed`, `tickDowned`). An SCP's shove may kill instead (`w.e.shove`'s `kill`, jsh `push:` never does): they never get up, dead once they land, and the shove's effect is over. Shoved whilst wearing the `brain_dead` clips, e.g. the mask's old host, they fall limp, by `die_brain_dead` along `die_back`'s path (`deathConfig.limp`). Killed whilst down, they stay dead where they lie. A reload stands them up, as only the dead are saved.

## Pairing

`components/npc-pair.ts` holds one npc in another's attack, for a clip with a victim half, e.g. the mask's.

- `settlePair` eases a victim held a little off their place and facing into it, rather than at once.
- `attack_grab_turn` (mirrored, `attack_grab_turn_mirror`) is a generic grab: the attacker takes their shoulders and turns them round to face it, `attachPair`'s `twist` turned away over it. Any paired attack may play it first.
- `attachPair(by, victim, twist)` hard pins the victim, kept in the crowd so others steer round them: one pushing in stops `stuck`. The crowd's push between the two is undone each tick, as for any pinned npc. Each tick, after the attacker's, `tickHeld` places them in its frame by `pairAt` and plays their half of its clip in step. `centreHeld` then moves the npc to their body, so their shadow and selector follow.
- A taller attacker lifts them higher (`raised`). A `_turn` clip twists them round, and from a `_drop` they fall at `dropLetGo`.
- `releasePair` lowers them onto their feet by a clip, `dropPair` leaves them dead or unconscious, and `letGoAt` lets go at once.
- Held, they refuse moves (`held`), and neither is faded to a legal place (`ensureLegalPosition`).

## Per frame

`npc-animation`'s `tick` runs these hooks for this. Each returns at once for an npc not in an attack:

- `tickStatueHold`, before the mixer: a statue's held frame.
- `tickHeld`, before the mixer: a held victim placed and kept in step.
- `tickSettle`, after `tickFall`: the hold on a risen npc's root fading out (`docs/deaths.md`).
- `centreHeld`, after the mixer: a held victim's npc moved to their body.
- `tickDowned`, inside `tickHurt`: knocked down.

The glide and the stumble wait on `w.npc.nextTick()`, one step per frame for each npc in a shove.
