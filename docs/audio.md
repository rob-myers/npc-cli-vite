# Audio

The page's sound: one engine, the player's footsteps (one each time a foot of theirs lands), the phaser's and the
doors' sounds, the Audio pane's desk, and the jsh commands that play them in the World. The ONLY doc for it.

| file | what |
| --- | --- |
| `ui/audio/src/engine.ts` | the engine: `getAudio()`, `warmAudio()`, its buses and API |
| `ui/audio/src/steps.ts` | the desk's settings (`audioDefaults`, `audioRanges`), the sets of footsteps, a step |
| `ui/audio/src/samples.ts` | the sample banks (`sampleFiles`), loading them, `pickSample` |
| `ui/audio/src/sfx.ts` | the sound effects' keys (`sfxKeys`), `playSfx`, and the held voices (`holds`) |
| `ui/audio/src/phaser.ts` | the phaser's sounds, and its charge (`chargeVoice`) |
| `ui/audio/src/doors.ts` | the doors' sounds, and a door moving (`doorVoice`) |
| `ui/audio/src/synth.ts` | builders the effects share: envelopes, noise, crackle, a recorded layer |
| `ui/audio/src/nodes.ts` | node builders, a noise buffer, the room and the hall |
| `ui/audio/src/items.ts` | items put down and taken up |
| `ui/audio/src/body.ts` | a body falling dead, and a foot coming down on one |
| `ui/audio/src/scp.ts` | the SCPs' held voices: scp-017 and scp-035's host near, their attacks (scp-1000's pound too), scp-106's portals, and falling into one |
| `ui/audio/src/fire.ts` | fire: someone burning, scp-457 setting them alight, and their screams |
| `ui/audio/src/Audio.tsx` | the desk: a strip per channel, the help tour, the node graph |
| `ui/audio/src/graph-data.ts` | the node graph's layout. Keep it in step with the engine |
| `cli/src/jsh/world/audio.ts` | jsh `sounds` and `sfx`, and reading the player's footfalls |
| `app/public/audio/` | the samples, `steps/` and `sfx/`, with a README of their sources and licence |

## The engine

- **One per page.** `getAudio()` makes it on first use: one `AudioContext` and a master bus.
  - The bus is a limiter (`limiter` in `nodes.ts`, catching peaks over -6 dBFS), then an analyser, then the speakers.
    Near the default faders an effect or a run's step peaks about -6 dBFS (`sfxLevel`, `stepLevel`).
  - **Buses.** The steps, `fx` (the phaser) and `world` (the doors) each have their own level (`sfxBus`, `holdBus`).
  - **The room.** The fx and world buses send a little (`roomWet`) to a small hard room (`room` in `nodes.ts`, 0.45 s of noise
    dying away). The steps stay dry, as their recordings have their own.
  - **Sleeping.** After `idleSecs` (10 s) without a sound the context is suspended, sparing the audio thread, and the
    next sound resumes it. It sleeps only once all is silent, and wakes from silence, so neither pops.
  - The steps and the fx each reach it through their own level. Whilst not playing, `footfall` drops the steps.
- **Importing it.** Import the subpath `@npc-cli/ui__audio/engine`, never the package root (see `docs/deploys.md`).
- **The World never imports it.** jsh plays sounds for it.
- **Muting.** The master level is silent whilst `soundMute` (`@npc-cli/util/sound-mute`) is muted, as it is until first unmuted.
  The bar's sound hud-toast toggles it, kept in localStorage. Neither the World nor the engine imports the other.
- **Autoplay.** Browsers start a context only after a press or key. The engine resumes on the next `pointerdown` or
  `keydown`. `warmAudio()` waits for one of those before making the engine, so nothing is refused at page load.
- **Not during the boot.** jsh `sounds` calls `warmAudio()`, and plays anything, only once the World has booted
  (`w.e.bootedAt`) and the page is idle. Its samples would otherwise compete with the boot on a phone.
- **Samples.** All CC0, in named banks (`sampleFiles`), fetched as the engine is made, bar the lazy `psi` and the SCPs' `sob`, `scream`, `tear` and `ponder` (238 KB): 26 steps
  (216 KB) and the effects' layers (252 KB). The SCPs' banks are fetched whole once a voice asks for any of them (`wantBank`).
  `pickSample` picks among those loaded, never one twice running. A layer not yet loaded is left out.
- **Hot reload.** The context, samples, listeners, config and status are kept on `import.meta.hot.data`.
  - An edit of any audio module re-runs `engine.ts`, which replaces the engine an older copy made.
  - Vite runs no `dispose` for a module that is not itself the boundary, so the swap is done at the module's top.
  - The samples are fetched again only if `samplesKey` changed.
- **Its API:**
  - `status` (`stopped`, `playing`, `paused`), playing from the first, with `play()`, `pause()` and `stop()` for the
    desk.
  - `set(partial)` changes the config. Unknown keys are dropped, and values are kept within their range.
  - `footfall({ side, run, level })`, heard at once whilst playing. `step` plays one whatever the status, as the desk
    does.
  - `sfx(key, { pan, gain, amount, voice, speed })`, `amount` from `0` to `1` (e.g. a shot's charge), `voice` a
    door's, and `speed` the World's time scale: slower plays slower and lower, as tape does (no slower than 1/8).
    - Each plays a little louder or softer, and higher or lower (`varyBy`), so no two alike.
    - **A budget.** At most `maxVoices` (24) sound at once (`voices`): more are dropped. So is a twin, the same key
      again within `twinSecs` at about the same pan.
  - `hold(key, id, { level, pan, gain, voice })` holds a voice by `id`: a phaser charging (by npcKey), or a door
    moving (by where it is, so both sides of a hull door hold one).
    - It is eased towards its params only when they change.
    - Unless held again within `leaseMs` (250 ms) it fades out, as when the World pauses. `release` fades it at once.
  - `subscribe(fn)`, called on every change of status or config, never per frame.
  - `chosenVoices`, door voices chosen by hand (jsh `doorvoice`), kept until the page reloads.

## Footsteps

- **Synced to feet** (`footfalls`, in jsh `sounds`), not to World events: the player's, and those of npcs near them.
  - Every `everySecs` (0.5 game seconds) it finds the npcs in reach of the player, up to `doors` (2) open doors away
    (`w.npc.near.inReach`), within `hearMetres` (10 m), the nearest `maxNear` (6). Each tick it reads only their feet,
    and the player's.
  - An npc's step is quieter (`npcLevel`), fading with distance to silence at `hearMetres`, and panned by where they
    stand across the view (`heardFrom`). So one walking away fades out before they are dropped.
  - Each tick it reads the height of each foot bone (`leftfoot`, `rightfoot`) above their position, from the world
    matrix the last render left: no matrix is worked out afresh, and it is a frame late at worst.
  - Each foot keeps a floor: the lowest it has been lately, rising slowly (`floorRise`) to follow a crouch or a slope.
  - A foot rising `liftMetres` above its floor is lifted. Coming back within `plantMetres`, it lands, and a step plays,
    panned a little to its side.
  - So walking, running, strafing, crouching and turning on the spot all step as the animation does.
  - Sat or lain (`isNotStanding`), their feet are not read, so shifting in a seat or rolling over in bed steps
    nowhere. Up again, their feet are read afresh.
  - A foot lifted longer than a stride (`strideSecs`) has its floor set afresh. So do both on setting off, or when the
    ground jumps (`jumpMetres`), as getting up off a chair, so the first steps after are never missed.
- **A step** (`steps.ts`): one of the chosen set's recorded steps on tile, as recorded, never the same twice running,
  a little louder or softer each time, panned a little to its foot.
- **The sets** (`stepSets`): `tile` (sneakers), `tile3` (tennis shoes), `tile4`, the default. The player's is chosen on
  the desk, where a button per set plays a step and uses it, saved with the pane (`meta.stepSet`), or by
  `sounds set:`. Each npc has one of them at random, the same each time (`setOf`).
- **Its level** follows the gait (`footfallOf`, `stepLevels`): louder the faster, quieter turning, and much quieter
  crouched.
- **The samples** are cut from the recording unprocessed, each from its true onset: see the samples' README.
- **Saved settings.** The desk saves only what differs from `audioDefaults`, marked with `audioConfigVersion`. Bump it
  when the defaults change in a way old desks should not keep: a desk saved against another version starts afresh.

## Phaser sounds

Synthesised, over a few recorded layers (`phaser.ts`).

| key | when | sound |
| --- | --- | --- |
| `raise` | `guns` armed | a sleeve's rustle, a leather grip, a click as it settles, a soft knock |
| `lower` | `guns` not armed | a click as it is made safe, a rustle, the leather taking it back |
| `holster` | `gun-stowed`, stowed | leather taking it, a knock as it seats, the strap's snap |
| `draw` | `gun-stowed`, drawn | the strap's snap undone, leather letting it go, a rustle |
| `charge` (held) | the desk alone: shots are no longer charged | a low tone throbbing faster as it fills, 3 to 18 times a second, with a swell of air |
| `arc` (held) | a continuous gun firing (`humWhilst` in jsh `sounds`), let go `humSecs` after its last shot | a sawtooth buzz through a band, stuttering on two unrelated wobbles, a hiss, and sparks looped from a second of scattered clicks, some in runs (`arcVoice`, `sparksOf`) |
| `charged` | the desk alone | a snap of current |
| `fire` | `gun-fired` | a recorded zap of electricity (`zap`, six), its body lifted and fizz eased (`zapBody`, `zapSoft`): a tap as recorded, a full charge lower, louder and longer (`zapRate`, `zapSecs`). Its look shapes it: see below |
| `cool` | the desk alone | its pulse slowing, sinking and fading, the air falling away |
| `hit` | `npc-shot` hit, down or kill | a recorded electric hum (`shock`, one): a shot striking someone. A firearm's round: a dull smack of low noise, a thump and cloth (`thwack`) |
| `armour` | `npc-shot` armour | a recorded plate pitched down, the charge soaked up (`absorb`), sparks off it, and a low knock. A round rings off with a falling whine instead of the charge |
| `struck` | `gun-struck` | the charge soaked up alone (`absorb`): a shot striking a wall, door, obstacle or decor. A round chips it: a crack, a spray of grit, and a ricochet's whine `ricochetChance` (0.3) of the time (`chip`) |
| `ghost` | `npc-shot` ghost | recorded static (`static`) as it passes through them, then what strikes beyond, as `struck` |
| `empty` | `gun-empty` | a firearm's dry click, a cell gun's softer tick and a dying blip, by its ammo kind (`ammoEmpty`) |
| `reload` | `gun-reload` | by its ammo kind (`ammoReload`, `ammo.ts`). Begun: a 9mm or .45 magazine out, three shells pushed in, or a cell unlatched. Done: the magazine seated and the slide racked, the pump worked, or the cell in and charging up. The .45 is pitched lower (`ammoPitch`) |

- `fire`, `hit`, `armour`, `struck` and `ghost` take the shooter's look (`w.guns.lookOf`, passed as `look` by jsh `sounds`): a firearm's are a round's (`isFirearm`), the rest a charge's. `empty` and `reload` take the gun's ammo kind as `kind`, and `take` and `put` an ammo case's (`item-handled`'s `ammo`): rounds rattling for 9mm and .45, shells clacking, a cell's dull clunk (`ammoHandled`).
- `fire` takes the shooter's look. A firearm's is a recorded gunshot (`gunshots`, by kind: the `shotPistol`, `shotSmg`, `shotShotgun` and `shotRifle` banks, 42 KB, sourced in `public/audio/README.md`), with a sub thump sliding down under it, the shotgun's deepest. Else a zap, its beam style adding a layer (`fireStyles`):

  | look | sound |
  | --- | --- |
  | `lightning` | a sharp snap, then a hissing sizzle crackling all along it |
  | `tesla` | a coil's raspy roar, two arcs overdriven and flickering, a falling zip, and sparks |
  | `static` | a hum and static hiss cutting in and out irregularly, as a bad connection |
  | `bolts` | three quick falling chirps, a dash each racing to the target |

  The look is plain strings (`PhaserSfxLook`), so audio never imports the World.
- A one-shot's key goes in `sfxKeys` and its builder in `phaserSfx`. Label it in the desk's `sfxLabels`.
- `absorb` is a shot's charge soaked up: its `shock` cut short, and a sawtooth sinking under it. Armour's lasts
  `absorbSecs`, a wall's or door's longer, `struckSecs`.
- A held voice's key goes in `holdKeys` and its builder in `holds`: it returns `set` and `stop`.
- **Keep a held voice light.** Its sources run on the audio thread for as long as it is held, e.g. whilst an SCP is heard.
  - One looped noise per voice, every layer filtering its own band from it: never a noise per layer. Bands apart, no one hears they share it (e.g. `shadowVoice`'s `noise` in `scp.ts`).
  - Sounds now and then, e.g. drips, creaks or groans, come on `recur`'s random waits (`about`), so a timer wakes once a sound, never polling.
  - A one-off sound's nodes are made as it plays and stop after it.

## Door sounds

On the `world` bus (`doors.ts`).

| key | when | sound |
| --- | --- | --- |
| `door` (held) | a heard door's open ratio changing | a rail's rumble, brighter and louder the faster. `air` adds a soft hiss |
| `opened`, `closed` | `door-open`, `door-closed` | a recorded clunk (`clunk`, seven), louder the faster it came |
| `lock` | `door-locked` | a recorded bolt (`lock`) |
| `unlock` | `door-unlocked` | the same bolt, a little higher |
| `hold`, `unhold` | `door-toggled` held, or let go | a latch click, and a low tone rising, else falling |
| `denied` | `door-denied` | a low buzz, twice, at most every `deniedSecs` per door |

- **A door moving** is read, not told: each tick jsh reads each heard door's open ratio, and holds its voice with
  its speed as `level` (`syncDoors`). So it follows the door however it moves, reversing, snapping or slowed.
- **Voices** (`doorVoices`): `glide` and `air`. A door's is chosen by hand (`doorvoice`), else its map's
  `meta.voice`, else one of them by its key.

## Posture sounds

On the `world` bus (`posture.ts`): their clothes rustling (`cloth`).

| key | when | sound |
| --- | --- | --- |
| `sit` | `npc-do` onto a doable with `meta.do: "sit"` | a rustle |
| `lie` | `npc-do` onto one with `meta.do: "lie"` | a rustle, slowed so it lasts longer |
| `stand` | `npc-do` with no doable, after one | a rustle |

Only one settling onto it is heard: `npc-pre-do` comes first. One spawned onto it, as a map's npcs restored, is
silent. Getting off is heard after either.

## Body sounds

On the `world` bus (`body.ts`), from samples other sounds use too.

| key | when | sound |
| --- | --- | --- |
| `fall` | `npc-fell`: falling dead, their hips near the floor (`deathConfig.fellHipsY`, in `tickFall`) | their body slapping the deck (`book`, low), its plating under them (`armour`, lower), then their limbs: one of four ways it lands (`falls`). Then their head's knock, an arm flopping down, and half the time their gear's click, each a little early or late |
| `tread` | `corpse-stepped`: a foot planted on a corpse (`npc-over-body`'s jolt) | a muffled thud, softer, and a rustle |
| `gasp` | `npc-shot` with outcome `wounded`, or `pacified` if scared | a recorded gasp in their voice, by their skin's `voice` meta: `gaspF` if `female`, else `gaspM` (`pain.ts`). Muffled in a helmet, scared if an academic (see below). Lazy banks, so a page's first gasp is silent whilst they load |
| `grunt` | `npc-shot` with outcome `decked`, or `npc-shoved` knocking them over, e.g. jsh `act rob deck:kate` | a winded grunt in their voice (`gruntM`, `gruntF`), as the gasp |
| `gruntFade` | `npc-shot` with outcome `koed` | the grunt fading as they go out (`pain.fade`) |
| `gruntCut` | `npc-shot` with outcome `kill` | the grunt cut off short (`pain.cut`) |
| `groan` | `npc-shot` with outcome `pacified` | a low groan in their voice (`groanM`, `groanF`), as the gasp |
| `wake` | `npc-woke`: the decked coming round | groggy, a sigh or a yawn in their voice (`wakeM`, `wakeF`), as the gasp |

A wounded npc within `woundHearMetres` (6m) of the player, the player too, breathes raggedly: the held voice `pain`
(`syncWounded` in jsh `sounds`, `painVoice`). Breaths alone, no voice (`breathM`, `breathF` by their skin's `voice`
meta), each its own length, rate and wait, quicker just after the wound, settling over `woundSettleSecs`, and whilst
they move. The first comes as soon as the breaths load. Healed, dead or paused, it fades.

A victim held in any attack (`pair.role` `victim`) cries out: the held voice `held` (`syncHeld` in jsh `sounds`,
`heldVoice`). A gasp first, then screams or groans at random, each with a pause after (`gaspM/F`, `screamM/F`,
`groanM/F`), muffled in a helmet. Robots, SCPs and the burning are skipped. It carries to `scpCarryMetres`.
One clawing at themselves (`infected_claw`, e.g. scp-610's infected staggering) whimpers instead: `whimper`,
gasps and groans pitched up into whines, quieter.

Their gasp, grunts, groan, waking and breaths have traits, given as words in `kind` (`painKindOf` in jsh `sounds`, `traitsOf`), by who they are (`jsh/world/lib/skins.ts`, shared with `trauma`):

- `female`: by their skin's `voice` meta.
- `muffled`: their head or its overlay, after any remap, shows a helmet. Behind a visor: low-passed, with a hollow ring (`throughVisor`).
- `scared`: an academic, by skin `prefix` (`postdoc`, `ra`). Pitched up, breathing quicker, the gasp louder and caught again.

An SCP never gasps, grunts, groans or breathes raggedly. The dead make no sound when shot (`reactionOf` in jsh `sounds`).

One killed with walls all round collapses where they stand, with no fall, so no `fall` is heard.

A robot (skin `prefix=robot`) never gasps or breathes (`robot.ts`, synthesised over the `clunk`, `armour`, `zap` and `click` samples):

| key | when | sound |
| --- | --- | --- |
| `robotHit` | `npc-shot` with outcome `hit`, `wounded` or `kill` | a clank of its plating, a short square buzz and a crackle |
| `robotSpark` | `npc-sparked`: a wounded robot's twitch throwing sparks | a crackle and a hiss |
| `robotDown` | `npc-shot` with outcome `kill` | a relay's click, then a sawtooth and its fourth harmonic falling from 420Hz to 45Hz over 1.3s |

Wounded and near, its servos whine instead of the breathing: the held voice `servo` (`servoVoice`), a band-passed sawtooth heard only whilst it moves, faltering every 0.5 to 1.6s, cut out and pitched up for a moment.

## SCP sounds

On the `world` bus (`scp.ts`), synthesised, bar scp-096's sobs and screams and the attacks' tears: held voices, renewed each tick by jsh `sounds` (`syncScp`) for each heard SCP, so a pause, leaving earshot or an attack ending lets them die away. An attack is held even for an SCP with no voice of its own, e.g. scp-106.

| key (held) | when | sound |
| --- | --- | --- |
| `shadow` | scp-017 heard (its skin) | a slow beating drone, dark breathing noise, faint whispers, and a wind: resonant bands wandering in pitch, gusting. Still, it blows softly and slowly, a gust every 20 s; moving, it rises and quickens |
| `decay` | scp-035 heard: its skin, or whoever wears its mask | drips, quicker moving |
| `doctor` | scp-049 heard | thinking aloud, a recorded "hmm" or "ahh" (`ponder`), slowed a little to sound older, and walking, its leather creaking in bursts |
| `ghoul` | a 049-2 heard (`pick` 0 for 2a, 1 for 2b) | deep, slow groans at odd times, more often moving. 2a's higher, with a twitchy rattle; 2b's lower |
| `sobs` | scp-096 heard, calm | a recorded sob every few seconds (`sob`), the first within a second of it being heard, more often moving, pitched down a little and muffled, as behind its hands, with a dark echo (`echoOf`). It fetches the scream and tear banks too, before it rages |
| `flesh` | scp-610 heard | ragged breathing without pause: each breath a man's (`breathM`) slowed to about three quarters, the next as it ends, through a soft-clipping drive for grit, a gentle low-pass and a compressor, so no breath stands out. Quicker moving. One it infected, wearing its clips, breathes so too, quieter (`pick` 1, `wornPick`) |
| `wail` | scp-096 raging, wearing `scp_096_rage` | a recorded scream (`scream`) as it starts, then again and again as it sprints, on a timer of its own, so it screams once the screams load |
| `engulf` | scp-017 posed `attack_engulf` | a rush building as it leaps, a swallow as it lands, their struggle muffled until it darkens solid, a low closing as it shrinks back |
| `claw` | a 049-2 posed `attack_claw` (`pick` as `ghoul`'s) | a scream pitched down as it rears (a synthesised roar until the screams load), a sharp swipe, and each hand landing in a heavy thud and a tear (`tear`), the left just after the right |
| `maul` | scp-096 posed `attack_maul` | a scream pitched down as it seizes them, a flurry of blows, each a thud and a tear, and a last heavy tear as it drags them down |
| `slash` | scp-106 posed `attack_slash` | a slow, low swipe, then a heavy thud and a tear as its hand lands |
| `haul` | scp-106 posed `attack_haul_grab` (`pick` 0), then `attack_haul` (`pick` 1, `level` through its looped stride) | a soft thump and cloth gripped as it takes hold, then a body scraping over the floor, tugged as each stride comes round |
| `pound` | scp-1000 posed `scp_1000_pound` | a body blow as each hand lands (0.79 s, 1.46 s, 2.17 s): a deep thud, a fleshy smack (`thud`, `tear` pitched down) and a little bone crunch. The last two strike the floor too, a thud and its plating (`armour`), the last the heaviest |
| `ignite` | scp-457 posed `scp_457_grab` (`fire.ts`) | a hiss rising as it reaches, a whoomph as the flame catches at 0.35 s, then a roaring flare settling, crackling |
| `portal` | each portal within `scpHearMetres`, whilst open (`syncPortals`, `level` how open) | a swell as it opens, a faint low hum and murk whilst open, and as it shuts a rush drawn in, then a dull thud as it closes |

`fallIn` is a one-shot on `npc-pocketed`: a rush dropping away, and a distant thud.

- **Heard.** Each fades with the square of its distance from the player, gone by `scpHearMetres` (8 m). A loud one carries, fading evenly to `scpCarryMetres` (10 m): scp-096's screams (`wail`), its maul, scp-1000's pound, and portals.
- **Level.** The idle voices' `level` is their speed over `scpFullSpeed` (1.5 m/s). The engulf's is how far through its clip, read off the mixer, so the sound follows the clip whatever stops it.
- **Its moments** are seconds into `attack_engulf`, `attack_claw`, `attack_maul` and `attack_slash`, copied from `engulfConfig`, `clawConfig`, `maulConfig` and `slashConfig` in `jsh/world/scp`, as audio never imports jsh. `scp_1000_pound`'s and `scp_457_grab`'s are read off their clips (`pound` in `scp.ts`, `ignite` in `fire.ts`). A portal's shut is `portalConfig.closeSecs`. Change them together.
- **The desk.** The world strip has a button for each: **scp-017**, **scp-035**, **scp-049**, **049-2a**, **049-2b**, **scp-096**, **wail** and **scp-610** hold a while, shift moving. **engulf**, **claw**, **maul**, **slash**, **ignite** and **pound** play their attacks through, **haul** grips then drags, and **portal** opens, stays open, then shuts. **fire** climbs, blazes, then dies down, **burning** and **burning f** scream, **held** and **held f** cry out, and **clawing** and **clawing f** whimper. **fall in** is with the other one-shots.

## Fire

On the `world` bus (`fire.ts`), held per npc by jsh `sounds` (`syncBurning`), for the player and the npcs whose feet it reads.

| key (held) | when | sound |
| --- | --- | --- |
| `fire` | the `burning` effect (`npc.fx`), `level` its flame: `amount` up to 1, then `2 - amount` as it dies down. scp-457's is always 1 | a low roaring rumble wavering, a roar fluttering faster as it climbs, and crackling from a looped buffer of clicks and pops (`cracklesOf`), a second loop filling in denser. A louder pop now and then, more often ablaze |
| `burnScream` | alive and burning, from the moment it catches, bar one whose skin burns, e.g. scp-457 | a recorded human scream of pain in their voice (`screamM`, `screamF`, `pick` 1 a woman's, by `painKindOf`), near its own pitch, then a gasp (`gaspM`, `gaspF`), again and again. Muffled in a helmet as the wounded's (`throughVisor`). A robot never screams |

- **Heard.** The fire fades with the square of its distance, gone by `fireHearMetres` (8 m). A corpse still burning crackles until its flame is out. The screams carry, fading evenly to `scpCarryMetres`.

## Psi

Whilst the player's psi is raised (`w.e.isPsiRaised`), something sings (`choir.ts`, on the `world` bus): what the
desk's **psi** picker chooses (`psiVoices`, saved with the pane). That is the synthesised `choir`, one of the
recorded chants (`low-chant`, `eerie`), else `random`: the choir `choirShare` of the time, else a chant. A change of it whilst raised is heard at once. Either is a held voice,
renewed each tick, so a pause or psi lowered lets it die away. It swells in over `fadeInSecs`, dies away over
`fadeOutSecs`, and is never panned, as it is the player's own.

- **The choir**: chanting as monks do, made to sound sung, not played.
  - **Voices**: low voices on D2 A2 D3 over basses on D1, each a throat-like source (`getThroat`, a periodic wave
    whose harmonics fall away as a voice's do), not a sawtooth.
  - **Unsteady**: each singer's pitch wanders a few cents at random (`driftCents`), with a slow vibrato, and scoops
    up onto the note as a phrase starts (`scoopCents`).
  - **Groups**: three, each with its own mouth a little longer or shorter (`mouthScales`), pitched a few cents apart,
    entering and turning vowel `staggerSecs` after the last, each with a breath in first.
  - **Phrases**: long and dark (`phraseSecs`, 14 s), each one of `chants` ("aum", "om", a hum, an open "aah"), its
    vowels shaped by `vowels` and `lipsHz`, then easing for a breath. A narrow resonance drifts over it, picking out
    overtones (`overtoneHz`). A singing bowl is struck now and then (`strikeBowl`, `bowlSecs`).
  - **Melody**: it wanders D Dorian (`modeCents`), a step or two a note, drawn home to D the further it strays
    (`walk`). Each phrase holds a note, steps to another `stepShare` of the way in, then falls a step to close,
    `closeSecs` before its breath. Singers and basses move as one.
  - **Each singer their own**: a source brighter or darker (`throatTilts`), their own vibrato, loudness and drift,
    and a few cents off their place (`detuneStray`).
  - In the hall, beside its own voices (`choirHallWet`).
- **The hall** (`hall` in `nodes.ts`): 9 s of stone, losing its highs as it dies (`hallBright`, `hallDull`).
  Setting a convolver's buffer prepares the impulse on the main thread, so halls are pooled per context:
  a choir takes one (`takeHall`) and gives it back once faded out (`giveHall`). The engine prepares one whilst
  idle (`warmHall`), so raising psi never stalls.
- **A chant**: one of the two `psi` recordings, never the same twice running. The two are fetched together
  the first time either is wanted (270 KB), but each is decoded only once it is itself wanted (`hasSample`, a lazy
  bank's), as decoded each is about 2.2 MB. The choir sings until it has, then fades as the chant swells in. It is looped in code: each pass
  skips the mp3's padding and starts `chantCrossSecs` before the last ends, crossfaded at equal power.
- The desk's world strip has the **psi** picker, and a **psi** button that sings what it chose for a few seconds.
- The chants are the largest samples: 542 KB of mp3, about 8.8 MB decoded, so they are fetched only once one is wanted, and each decoded only once wanted.

## Items

On the `world` bus (`items.ts`), on `item-handled`: an item changing hands, after their reach, `taken` or put down,
maybe on the `floor`. Heard as `put` or `take` with its `kind`.

| kind | put down | taken up |
| --- | --- | --- |
| `book` | a recorded book set down (`book`) | a rustle, and the book lighter |
| boxes | a padded thud (`thud`) | a rustle and a leather handle (`grip`) |
| `keycard` | a small click | a rustle and a lighter click |
| `phaser` | a clunk on plate | a rustle and a click |

Put down on the floor, it is louder than on a surface.

## The desk

The Audio pane, `Audio.tsx`: strips for steps (a button to hear one, shift for running), fx (a button per sound), and
master. The fx strip's **gun** picker sets which gun its buttons sound as, its look and ammo copied from the World's (`deskLooks`, `deskAmmo`), as audio never imports it. Its **charge** fills a charge over 1.2 s, holds it, then fires: shift cancels it, and it cools.
Shift on **fire** fires a tap, uncharged. The world strip, grouped as **doors**, **body** and **voices**, moves a
door of each voice as the World does, then stops it open, shift for shut, and plays each other sound. Its voices are
pickers, each with a play button: what psi sings, an SCP (shift as if moving), and a gasp, a voice's at random or a
gasp, breath, grunt, groan or waking file by name (`pick` in `SfxOpts`).

- **Changes.** A fader calls `set`. Every change, from jsh too, is saved into the pane's `meta.config`, and
  pushed back into the engine on mount. A saved config the schema cannot read is dropped.
- **Live meters.** The meters and spectrum are drawn each frame only whilst the master strip's waveform button is
  on, which is off at first and never saved, and only whilst the desk is in sight.
- **Pausing.** The pane's `disabled`, set by its tab's button or the desk's pause, pauses the steps only. Sound
  effects still play. Only a change of it acts, so a mount leaves the steps be.
- **Closing the pane** leaves the engine playing.

## jsh

```sh
sounds                   # footsteps and phaser sounds, in the default profile (idempotent)
sounds set:tile3         # which footsteps, as the desk's buttons choose
sounds info              # each situation, its sound and the samples behind it (`soundRows`)
sounds off
sfx fire                 # any of sfxKeys
sfx fire amount:0.2      # a shot charged a fifth
sfx fire gun:shotgun     # as that gun's: its shot, impacts, reload and empty click
sfx armour rob           # heard where rob is
doorvoice                # the doors the player hears, and their voices
doorvoice air            # every door's voice, until a reload
doorvoice g1d19 glide    # one door's
doorvoice off            # each door its own again
```

- **What `sounds` does.** Each tick it reads the feet of those `heard`: the player, and the npcs near
  them as above. It plays a step per footfall.
  - It listens too: `guns` plays `raise` or `lower`, `gun-stowed` `holster` or `draw`, `gun-fired` plays `fire` as a tap (`amount: 0`) at whoever fired,
    and `npc-shot` its outcome (`hit`, `ghost`, `armour`) at whoever was shot. `gun-struck` plays `hit` where a
    shot at no one struck, as it would striking anyone.
  - It listens to the doors too: see Door sounds.
  - **Who is heard.** A one-shot plays only if one of its npcs is in reach: the player, and npcs in reach of them
    through open doors within `reachMetres` (20 m). A door is heard if it is a door of the player's room, of a room
    beyond its open doors, or of one beyond those (`doorsInReach`). Without a player, all are heard.
  - Its tick keeps the closure of the `sounds` that made it. So after an edit of jsh `audio.ts`, run `sounds` again.
  - `gun-fired` is emitted by `w.guns`: by `shoot` as a beam locks on someone, and by `fireAlong` for a shot at
    no one (see `docs/combat.md`).
- **Where a sound is heard** (`heardAt`). It is panned by where it is across the view, along the camera's right. It
  is quieter the further it is from the view's centre (`heardConfig`).
