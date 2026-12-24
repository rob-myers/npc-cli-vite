# Audio samples

The footsteps (`steps/`), and recorded layers of the sound effects (`sfx/`).

Ten steps from "Footsteps, Tile, Male Sneakers, Slow Pace" by SpliceSound,
https://freesound.org/people/SpliceSound/sounds/170506/, at 1.75, 3.73, 5.02, 8.89, 19.29, 19.90, 21.96, 9.47, 11.31
and 20.58 s: the louder first, then some softer.

Each step is cut from 5 ms before its onset, found by walking back from its peak until 30 dB below it, to 0.32 s past
its peak (0.6 s at most). Nothing else is done to it but a 3 ms fade in and a 30 ms fade out, a peak at -3 dB, and
re-encoding as mono 128 kbps mp3 at 48 kHz, the source's own rate.

Two more sets on tile, cut the same way: eight steps each from "Footsteps, Tile, Male Tennis Shoes, Fast Pace" by
SpliceSound (`tile3`), https://freesound.org/people/SpliceSound/sounds/170501/, and "Footsteps on Tiles" by
RutgerMuller (`tile4`, the default), https://freesound.org/people/RutgerMuller/sounds/50725/.

Used under the Creative Commons 0 license, https://creativecommons.org/publicdomain/zero/1.0/

## Sound effects

Layers of the synthesised effects, each from a CC0 pack by Kenney (www.kenney.nl), via OpenGameArt:

- "Sci-Fi Sounds", https://opengameart.org/content/sci-fi-sounds: `armour-0..4` (`impactMetal_000..004`).
- "50 RPG sound effects", https://opengameart.org/content/50-rpg-sound-effects: `grip-0..3` (`handleSmallLeather`,
  `handleSmallLeather2`, `beltHandle1`, `beltHandle2`), `cloth-0..3` (`cloth1..4`), `click-0..1` (`metalClick`,
  `metalLatch`), `thud-0` (`dropLeather`), `book-0..2` (`bookPlace1..3`).

Each is cut as the steps are: mono at 48 kHz, from 5 ms before its onset (found at -40 dB) to at most 0.5 to 0.7 s, a
3 ms fade in and a 40 ms fade out, a peak at -3 dB, then 128 kbps mp3.

Door sounds, from Freesound (CC0), cut the same way to the hit, at most 0.3 s (the doubles to their second hit):

- `lock-0`: "Metal-Framed Glass Sliding Door - Lock and Unlock" by KoimeMatsuchiya,
  https://freesound.org/s/874652/, at 6.0 s.
- `clunk-0`: "beating-shower-door-05.wav" by Diamond00744, https://freesound.org/s/495503/.
- `clunk-1`: "20231228 - Düsseldorf U-bahn doors open doors close" by LG, https://freesound.org/s/718047/, at 5.3 s.
- `clunk-2`: "door closing.mp3" by nichols8917, https://freesound.org/s/339632/, at 1.3 s.
- `clunk-3`: "Elevator door-close.wav" by Deathscyp, https://freesound.org/s/447875/.
- `clunk-4`: "SFX Door Close Big.wav" by Paul368, https://freesound.org/s/264060/.
- `clunk-5`: "pine door shut 2 - slam.wav" by Imitatia Dei, https://freesound.org/s/96472/.
- `clunk-6`: "Glass Door Closing 1_1" by Joao_Janz, https://freesound.org/s/485111/.

Psi chants, from Freesound (CC0): 11.5 s of each, from the second given, mono 96 kbps mp3. They are looped in code,
each pass crossfaded into the next, so their ends need not meet.

- `psi-1`: "Low chant.wav" by adharca, https://freesound.org/s/319253/, from 1 s.
- `psi-3`: "Short eerie chorus" by ThomEvans, https://freesound.org/s/437475/, from 12 s.

Electricity, from Freesound (CC0), from each onset: zaps 1.2 s, shocks and static 0.8 s, the last
third faded.

- `zap-0`: "Electric" by D4XX, https://freesound.org/s/567269/.
- `zap-1`: "taser.wav" by birdswkaren, https://freesound.org/s/540012/.
- `zap-2`: "Electricity 4" by PureAudioNinja, https://freesound.org/s/341612/.
- `zap-3`: "highvoltagearc.wav" by Sclolex, https://freesound.org/s/210878/.
- `zap-4`: "Zap.ogg" by egomassive, https://freesound.org/s/536741/.
- `zap-5`: "Synthesised Electricity" by RICHERlandTV, https://freesound.org/s/661677/.
- `shock-0`: "welder 4.wav" by SpeedY, https://freesound.org/s/62925/.
- `static-0`: "Electro_Static.mp3" by FireSail_Labs, https://freesound.org/s/108859/.

SCP voices, from Freesound (CC0), via each sound's high-quality mp3 preview. Cut as the sound effects are, from just
before each onset, faded out over their last 20 to 30%, a peak at -3 dB, mono mp3: sobs 22.05 kHz 40 kbps (heard through
a 1100 Hz lowpass), screams 32 kHz 64 kbps (their previews hold little above 11 kHz), tears 48 kHz 96 kbps.
Fetched only once an SCP is heard (`wholeBanks`).

- `sob-0..5`: "Crying Man" by scottemoil, https://freesound.org/s/263776/, at 12.92, 15.31, 40.22, 43.90, 59.87 and
  66.18 s.
- `scream-0..2`: "Monster screams.wav" by gpag1, https://freesound.org/s/391552/, at 17.45, 63.95 and 68.95 s.
- `scream-3`: "Monster Scream" by DavidJohnson2019, https://freesound.org/s/794212/.
- `tear-0`: "Pound of Flesh 2" by magnuswaker, https://freesound.org/s/528263/.
- `tear-1`: "Squelching SFX [15]" by SoundDesignForYou, https://freesound.org/s/649971/, at 0.15 s.
- `tear-2..4`: "Squelching SFX [13]" by SoundDesignForYou, https://freesound.org/s/649973/, at 0.18, 2.11 and 1.32 s.
- `ponder-0..12`: "Hmm Ahh.wav" by esperar, https://freesound.org/s/170781/, at 0.89, 3.59, 6.40, 9.31, 16.83,
  19.49, 22.19, 24.41, 26.96, 29.28, 32.73, 35.38 and 38.36 s: scp-049 thinking aloud. Mono 32 kHz 56 kbps.

Gunshots, from "The Free Firearm Sound Library" (CC0) by Ben Jaszczak, Brian Nelson, Kevin Heras and Matthew Nanney,
https://opengameart.org/content/the-free-firearm-sound-library, each the first shot of its near-distance take, from 5 ms
before its onset (found at -35 dB), a 3 ms fade in and a 40 ms fade out, mono at 48 kHz, a peak at -3 dB, 128 kbps mp3:

- `shot-pistol`: Walther PPQ, 9mm (`X_39P`), 0.5 s.
- `shot-smg`: Carl Gustav M45, 9mm, a single shot (`G_31P`), 0.35 s.
- `shot-shotgun`: Benelli Nova, 12 gauge pump (`O_21P`), 0.9 s.
- `shot-rifle`: AR-15, 5.56 (`D_32P`), 0.6 s.

Gasps, from Freesound (CC0), cut at their gaps as the steps are, mono at 48 kHz, a 3 ms fade in and a 40 ms fade out,
a peak at -3 dB, 128 kbps mp3. A man's (`-m-`) and a woman's (`-f-`):

- `gasp-m-0`: "Gasp Male" by bertiehs, https://freesound.org/s/271245/.
- `gasp-m-1`: "Male Gasp 1.wav" by jawbutch, https://freesound.org/s/344407/, at 0.12 s.
- `gasp-m-2`: "Male Gasp 4.wav" by jawbutch, https://freesound.org/s/344415/, at 0.08 s.
- `gasp-f-0`: "Whimper_Gasp_1_Female" by Drkvixn91, https://freesound.org/s/318078/.
- `gasp-f-1`: "Woman Gasping" by Soundjougi, https://freesound.org/s/826714/, at 0.68 s.
- `gasp-f-2`: "woman heavily breathing in pain" by Barboo, https://freesound.org/s/845822/, at 5.10 s.

Breaths, from Freesound (CC0), cut as the gasps, a breath each, at its gaps. Breaths alone, no voice: a wounded npc's
ragged breathing.

- `breath-m-0..3`: "Labored Male Breathing.wav" by B.Harkins, https://freesound.org/s/683653/, from 12.65 s.
- `breath-m-4..7`: "Heavy breath male.WAV" by AdrianoAnjos, https://freesound.org/s/538870/, at 0.95, 1.90, 9.65 and
  11.40 s.
- `breath-m-8..9`: "Scared Male Heavy Breathing" by casiba842, https://freesound.org/s/554307/, at 4.95 and 7.30 s.
- `breath-f-0..3`: "Female Heavy Breathing - In Pain.wav" by Vanalosswen, https://freesound.org/s/572452/, at 3.10,
  4.85, 10.80 and 12.95 s.
- `breath-f-4..6`: "woman heavily breathing in pain" by Barboo, https://freesound.org/s/845822/, at 0.30, 7.30 and
  15.00 s.

Screams of pain, someone on fire, from Freesound (CC0), via each sound's high-quality mp3 preview. Cut as the groans, from
5 ms before the onset (found at -40 dB), else a long one's loudest 2.5 s, at most 2.5 s, mono at 48 kHz, a 3 ms fade in
and a 120 ms fade out, a peak at -3 dB, 128 kbps mp3. A man's (`-m-`) and a woman's (`-f-`):

- `scream-m-0`: "Pain 4" by Peter_Scream, https://freesound.org/s/720760/, at 0.27 s.
- `scream-m-1`: "Pain man scream" by Piement_infernal, https://freesound.org/s/724173/, at 1.90 s.
- `scream-f-0`: "The_pain_scream_woman" by JivyNaYlitse, https://freesound.org/s/879834/, at 0.28 s.
- `scream-f-1`: "Pain scream girl" by annatabernero, https://freesound.org/s/219659/, at 0.38 s.
- `scream-f-2`: "Woman Screaming" by DanJFilms, https://freesound.org/s/845164/, at 0.32 s.

Grunts and groans, from Freesound (CC0), via each sound's high-quality mp3 preview. Cut as the gasps, from 5 ms before
the onset (found at -40 dB), trailing silence dropped, mono at 48 kHz, a 3 ms fade in, a peak at -3 dB, 128 kbps mp3.
Grunts are at most 0.7 s with a 40 ms fade out, groans at most 2 s with a 0.5 s fade out.

- `grunt-m-0`: "Voice_AdultMale_PainGrunts_09.wav" by MrFossy, https://freesound.org/s/547209/.
- `grunt-m-1`: "GRUNT 2.wav" by vmgraw, https://freesound.org/s/257709/.
- `grunt-m-2`: "GRUNT 1.wav" by vmgraw, https://freesound.org/s/257710/.
- `grunt-m-3`: "human grunts 3" by Halgrimm, https://freesound.org/s/218895/.
- `grunt-m-4`: "Short Male Pain Sounds (kinda silly)" by unfa, https://freesound.org/s/588557/, at 0.72 s.
- `grunt-m-5`: "GROANING.wav" by vmgraw, https://freesound.org/s/257706/, at most 2 s with a 0.5 s fade out.
- `grunt-f-0`: "grunt.wav" by Reitanna, https://freesound.org/s/242623/.
- `grunt-f-1`: "grunt2.wav" by Reitanna, https://freesound.org/s/242622/.
- `grunt-f-2`: "GruntF.ogg" by egomassive, https://freesound.org/s/536750/.
- `grunt-f-3`: "female_hurt.wav" by thatbennyguy, https://freesound.org/s/203976/.
- `grunt-f-4`: "cute impact.wav" by Reitanna, https://freesound.org/s/344033/.
- `groan-m-0`: "groan by adam.wav" by seachangeau, https://freesound.org/s/387153/.
- `groan-m-1`: "Groan_male_normalised.wav" by deleted_user_2104797, https://freesound.org/s/171758/.
- `groan-m-2..3`: "Pain part 1: groan, torture, suffering, despair, man, male" by kentspublicdomain,
  https://freesound.org/s/344682/, at 1.23 and 2.69 s.
- `groan-f-0..1`: "Anguish groans_female.wav" by dmoran87, https://freesound.org/s/128772/, at 0 and 4.09 s.
- `groan-f-2`: "Woman moaning.wav" by Vidrik, https://freesound.org/s/384214/, at 3.00 s.
- `groan-f-3`: "Zisa, Pain to Death, Groan Long, Whisper, Hoarse, Bizarre_1.wav" by hisoul,
  https://freesound.org/s/520274/.

Waking sounds, a groggy npc coming round, from Freesound (CC0), cut as the groans, at most 2.5 s:

- `wake-m-0`: "Man waking up from sleep" by khenshom, https://freesound.org/s/500801/, at 3.75 s.
- `wake-m-1`: "wake-up-after-party-hard_1.wav" by Mickael_Leroi, https://freesound.org/s/402165/, at 3.35 s.
- `wake-m-2`: "Male Yawn Yawning Stretch Stretching Lifting Grunt" by benniknop, https://freesound.org/s/317845/, at
  0.30 s, at most 2 s.
- `wake-m-3`: "Sigh - man - voice - breath in nose - breath out mouth.wav" by ValentinPetiteau,
  https://freesound.org/s/569568/, at 1.85 s.
- `wake-m-4`: "male long sigh- close" by morganveilleux, https://freesound.org/s/389998/.
- `wake-f-0`: "Girl sighs" by BlueSiren, https://freesound.org/s/377736/.
- `wake-f-1`: "Sigh_3_Female" by Drkvixn91, https://freesound.org/s/318089/.
- `wake-f-2`: "yawning" by Danieka, https://freesound.org/s/221519/, at 0.65 s.
- `wake-f-3`: "female sigh [edit]" by AbrahamMast, https://freesound.org/s/501339/.
