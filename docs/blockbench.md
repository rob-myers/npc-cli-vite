# Blockbench

Npc models are made in Blockbench, which Claude Code can drive through an MCP plugin:

- https://github.com/jasonjgardner/blockbench-mcp-plugin
- plugin script: https://jasonjgardner.github.io/blockbench-mcp-plugin/mcp.js
- in VSCode Claude Code, `/mcp` — possibly reconnect

## Tips

- Can select a model face.
- Can drag a UV square area (not diagonally).
- Select two objects, then Cmd+Drag to create a box, e.g. of vertices.
- `z` toggles wireframe.
- RMB translates the view.
- Import GLTF seems to cache the file unless you close it and choose it again.
- Personal keybinding: Shift+P for the perspective camera.

## Exporting

![exporting a smooth curve](blockbench/sample-rate.svg)

The model is `packages/media/src/blockbench/current/current.bbmodel`. Export it as glTF to `current.gltf` beside it: ascii, embedded textures, armature, animations.
- **Export with NPC Preview at base**, the victim shown, else its swapped materials and reshaped cubes may reach the file (see Previewing skins).
- **Export at rest.** Show the default pose first (`Animator.showDefaultPose()`, Edit mode alone is not enough). The glTF takes the pose on show as its bind pose, and a posed one breaks every reshaped body (`docs/skins.md`), e.g. a forearm lying across the chest.
- **Animation Sample Rate is 48** (Settings, Export). A smooth (catmullrom) curve is sampled at that rate, but the exporter drops any sample within one interval of a keyframe. Many clips have keyframes every 1/12s, so at the default 24 nearly every sample is dropped, and the curve becomes straight lines. At 48 every 1/24s sample is kept, and each clip plays as Blockbench previews it.
- A DEV World loads `current.gltf`, and refetches it on each export (`docs/mcp.md`).
- The dev server, and the pre-commit hook, write `current.glb` from it (`gen-current-glb`), which production loads. It is deduped, pruned and resampled: a keyframe its neighbours' line matches to within about 2° goes (`resampleTolerance`, 5e-4). Rotation keys are then stored as normalised shorts (`quantizeRotations`), within about 0.004°, which three's loader reads back as floats. That keeps it smaller than a 24 export's, about 83KB brotlied.
- **Lazy clips** go in `current-lazy.glb` instead (`isLazyClip`, in `@npc-cli/media/clips`): the SCPs' own (`scp_*`) and the attacks' (`attack_*`), with the bones alone, about 89KB brotlied.
  - It loads once a skin with `clips` meta is worn (`w.npc.loadLazyClips`). Until then they play the shared clips.
  - A DEV World holds them back from the gltf alike. `w.npc.suppressLazyClips(true)` keeps them unloaded, as a slow network would, until the page reloads.
- A clip they must show at once stays in `current.glb` (`lazyEagerClips`), e.g. `scp_173_breathe`: a statue must never be seen breathing.
- **The victim rig.** `current.bbmodel` holds a second rig, `victim` (bones `victim_*`), resting in front of the main one, facing it. An attack clip keys both, the attacker on the main rig.
  - `gen-current-glb` splits each attack clip (`attack_*`, or a skin's own `scp_*`, e.g. `scp_610_infect`: `isAttackClip`): the victim's keys become a clip of their own, `{name}_victim` (`victimClipOf`), on the main rig's bones. A clip that keys only the victim, e.g. a stumble, leaves that alone.
  - Each victim clip carries `extras.pairAt = { x, z, turn }`: where the victim rests in the attacker's frame, in glTF units (`clip.userData.pairAt` in three). Its root's translation keys are taken from that rest.
  - A victim whose root starts turned about y, e.g. side-on, has that turn added to their clip's `pairAt.turn` and taken off their root's keys (`foldStartTurn`). So they are placed turned from the start, never turning as they settle.
  - Blockbench writes the victim group's turn twice, on its mesh node and on the group beneath. So `pairAt` is read from each rig's topmost node.
  - Then the victim rig is dropped. A DEV World loading `current.gltf` splits alike (`splitVictimClips`, `service/victim-clips.ts`).
  - Victim keys on any other clip are dropped with a warning.
- Compare sizes with `pnpm compare-brotli packages/media/src/blockbench/current/current.glb`.

## A new clip

1. Make it in Blockbench and export, as above. Name it as the World will, e.g. `talk_left`, without Blockbench's `animation.` prefix.
2. Add it to `fromAnimationClipKey` in `const.npc.ts`, and to the fade table below it (`{}` for the default fade). One played once, e.g. a spring off a seat, also goes in `onceClips` (`npc-animation.ts`), else it loops and its first frame flashes as it ends.
3. An upper clip over one arm, e.g. `point` or `talk_left`, is posed by jsh `pose rob as:talk_left` once it is in `poseConfig.poses`, with its arm (`side`) and the clip it draws in to near others (`avoid`, else `null`). `sit` and `lie` override both for those postures. Only a right arm's pose aims at whom it is `at`: once by `pose`, followed by `aim … with:hand`. The phaser's own clips are its `aim` entry, read by `Guns` (`aimClips`).
4. A clip that mirrors another, e.g. a left-handed take, is not made in Blockbench. It goes in `fromAnimationClipKey` and the fade table as usual, and in `mirroredClips` by the clip it mirrors (see Mirrored clips).

`talk_left` is the left arm talking: a 2.4s loop of the forearm raised and beating, with an open gesture midway. It moves `leftarm` and `leftforearm` alone, so it plays beside a right arm's pose.

## Previewing skins

A Blockbench plugin shows a rig in an npc's skin and body shape. It changes only what Blockbench draws, so nothing is saved or exported.

- **Building it.** Its source is `scripts/src/blockbench/npc-preview.ts`. `pnpm exec gen-blockbench-plugin` bundles it into `scripts/blockbench/npc-preview.js` (`--watch` rebuilds on each save). The output is not committed.
- **Loading it.** Load the built file once via File › Plugins › Load Plugin from File. After a rebuild, reload it from the Plugins dialog.
- **The panel.** **NPC Preview** has two pickers: the attacker (the main rig, `root`) and the victim (the `victim` rig: a click on its label hides it, after which the attacker's picker reads **Skin**). Each is the project's own texture until chosen. The choices are kept for the next time Blockbench opens.
- **Skins.** A skin is its svg drawn at 256px, else its png scaled up. Each pixel is opaque or clear, as the World cuts at 0.9 alpha.
- **Body shape.** The skin meta's `scale` and `height` scale the rig, as `syncSkinShape` does. Its `limbs`, `legs`, `body`, `head` and the rest shape the cubes through `shapePositions` (`service/body-shape.ts`), the World's own code. A `stoop` moves the arm and head groups, as the World moves those bones, and a plain skin puts them back.
- **The skin list.** It comes from `packages/media/src/skin/manifest.json`, found beside the open project, and is read again whenever a project opens. **Refresh skins** reads it on demand.
- **What it depends on.** Change these with the plugin, then rebuild it:
  - `service/body-shape.ts`, imported. It must stay free of imports, as the plugin bundles it.
  - The npc material's 0.9 alpha cut (`alphaTestNode` in `npc-material.ts`), copied in `cutAlpha`.
  - The skin manifest's form, `byKey` entries with `filename` and `meta`.
- **What it leaves out.** It draws Blockbench's own shading, so the World's lighting, `fx`, eyes and overlay back faces are not shown. A DEV World refetches `current.gltf` on each export, so check the final look there.
- **Blockbench's `require`.** Blockbench lends a plugin `require` in its scope, not as a global, so the plugin reaches it by a direct `eval`.

## Previewing a pose with the phaser

To see a phaser pose in Blockbench, put a temporary gun on the right forearm, then key the pose in a temporary animation. Neither is saved: a real clip is made by its recipe in `gen-clip-keys`.

- **The gun.** One cube per box of `gunBoxes` (`service/gun-model.ts`), named `TEMP_gun`, added to the `rightforearm` group. A box's `[x, y, z]` is in the forearm's frame, in glTF units, so a cube corner is the elbow pivot (the group's `origin`) plus `[z, y, -x] * 16`. That is the gun turned as the World draws it at rest (`gunRoll`, a quarter turn about the forearm), its top forward and its grip back.
- **The pose.** A new animation, e.g. `*_preview`, with one rotation keyframe per bone at time `0`, then `Animator.preview()`. View it from an offscreen view (`create_offscreen_view`, `set_camera_angle`), e.g. from their right, `[45, 14, -6]` looking at `[0, 13, 0]`, so the user's camera stays put.
- **Afterwards,** remove every `TEMP_gun` cube and the preview animation, and leave the project unsaved. Saving would overwrite `current.bbmodel` with them in, and the next `gen-clip-keys` would keep them.
- A raised pose has the gun turned less (`gunRoll` undoes the forearm's own twist), so turn the cubes to match it.

## A skin's own clips

A skin's meta can name a prefix, `clips=scp_096`. Its wearer then plays each clip `{prefix}_{key}` in place of `key`, e.g. `scp_096_walk` for `walk` (`npc.syncSkinClips`, `npc.skinClips`). Their pose is still `walk`, so gaits, posture and fades go by it.

- Make one as a new clip, above, named `{prefix}_{key}`: the same length as `key`'s, so a walk keeps its pace (`gaitStride`).
- Key every bone, even if only at rest, and `skeleton-root`'s position too. A bone a clip leaves unkeyed stays wherever the last clip left it, so they float or lean.
- Keep it upright and within the run's reach (`x` within ±6.58 px, `z` from -11.1 to 1.4 px): nothing prone.
- A skin's `muzzleAvoid=tuck` meta plays `phaser_aim_tuck` or `phaser_aim_draw_in` in place of `phaser_aim_avoid` (`docs/combat.md`, Which clip). `phaser_aim_tuck`: drawn in, the gun is held tight to the chest, still pointing ahead. Its forearm has the world orientation of `phaser_aim`'s. Its chest turns the right shoulder back 40°, added to the pose's (`upperAddsTorso`), its right arm turned back as much. Stood still, the hips and legs take 25° of it (`bladeConfig`, `tickBlade`).
- An idle that reaches further, e.g. hands held at a hunched face, can take a drawn-in take, `{prefix}_breathe_avoid`. Whilst another stands in front, within its `upright` box (`npcBoxDims`: 1 m ahead, 0.5 m to either side), as jsh `dodgem` finds (`docs/dodgem.md`), or a wall or shut door is closer ahead than its hunch reaches (`uprightConfig.wallRoom`, by `roomAheadOf`'s cached ray), and `holdSecs` after, it plays instead (`syncUprightIdle` in `npc-lean.ts`), as a pose's `avoid` does. Its turn from the calm idle is also added over whatever plays whilst they attack or hold someone, bar whilst `anim.lean.keyed`, set by an attack whose clip was keyed for the skin's own body, so they carry upright too, and a share of it whilst they walk or run free on a shared gait (`uprightConfig.moving`), lest they lean back unnaturally. A gait of their own, e.g. scp-096's, is hunched to suit, so takes none (`uprightClip`, `tickLean`). The hips' turn is added at the stomach, so the legs keep their gait.
- `scp_173_breathe`: a statue. Stood rigid, a head snaps aside for a frame now and then. It has no walk: it is placed, never seen to move.
- `scp_173_snap` (with a victim half): scp-173's one frame, its hands about the victim's neck, holding them up straight ahead, their feet off the floor. Their half, 2.4s and looped, dangles from the start: the head lolled aside, arms limp, legs swaying.
- `scp_457_grab` (with a victim half): it seizes the front of their upper arms, feet planted, its shoulders out 30° at most, the fire catching at 0.35s, and lets go wide at 1s. Their half jolts, the head thrown back, thrashing, their forearms low against its grip.
- `burning_flail`: an upper clip for both arms, looped, beating at the flames round the head, kept close, so walkers pass.
- `scp_049_*`: upright, the hands clasped behind, the head tilting as it studies. Its walk is a deliberate stride, arms still.
- `scp_035_*`: too still, the head tilting with too much interest then snapping back, a forearm twitching. Its walk is too smooth: no bob, no sway.
- `scp_017_*`: hunched and utterly still, then a slow head turn. Its walk floats: raised about 0.1m and bobbing once a cycle, it leans in with its arms hanging back and its legs trailing, toes down. `scp_017_sit` sinks over 3s from just above the seat to about 4px into it, sat 2px back and upright, its legs straight and perpendicular to its torso, its arms at its sides, then held. Sunk, its legs pass through the seat's front edge. `scp_017_lie` is `lie` sinking over 3s until barely above the bed, then held there. Both are in `onceClips` by their own names.
- `scp_1000_*`: a slow sway, heavy breaths, the head scanning, long arms swinging. Its walk rolls heavily. Its body is big for an agent, so its skin's meta has `agentRadius=1.5`: the crowd keeps others off it.
- `scp_610_infect` (with a victim half): it grips the front of their upper arms and leans in, its face a hand's breadth from theirs, breathing, then lets go at 1.8s. Their half turns its head away and back, then wrenches free, arms pulled back.
- `infected_claw`: an upper clip for both arms, looped, the hands clawing at their own face, neck and upper chest. Solved to keep the elbows in front within shoulder width, and the forearms clear of the body, so walkers pass.
- `scp_610_run`: `run`'s keys, legs and all, with scp-610's hunch added to the torso and head.
- `scp-650` wears `clips=scp_173`: a statue too. `scp_650_loom` is three frozen wind-ups, one a second, keyed step, held by its loom: claws raised overhead, both hands reaching for the throat mid-lunge, and one arm cocked to strike, the other reaching.
- `scp_096_*`: hunched, the hands over the face, shoulders heaving in sobs. Its walk shambles in short steps, swaying, the hands over its eyes. `scp_096_breathe_avoid` stands upright, arms against the chest, hands at the face. Every gait covers its eyes: `scp_096_backwards`, `_strafe_left`, `_strafe_right`, `_run` and `_shuffle` are the shared gaits' legs, the hands held over the eyes, a little apart, clear of the face, as in its walk. So no blend of them opens its arms.
- `scp_049_2a_*`: a gaunt zombie, slack, the head lolled and twitching, the arms half raised. Its walk shambles, lurching side to side.
- `scp_049_2b_*`: a fresh zombie, slumped on its left leg, the head hanging, the arms limp. Its walk limps, the right leg stiff and dragging. Both have `agentRadius=1.6`. `_backwards`, `_strafe_left` and `_strafe_right` are the shared gaits' legs, hips and chest, with the stomach, head and arms of their walk, so backing off or strafing never swings their arms out into others. They have no run: hurried, the default `run` plays. Their lurch rolls `hips`, never `skeleton-root`: the thighs hang from the root, so rolling it slides the planted foot sideways.
- `attack_touch` (with a victim half): scp-049's right hand comes round from behind it to the victim's cheek, holds whilst they stiffen and shudder, and withdraws as their knees soften. `attack_touch_mid` and `attack_touch_low` are its toucher's half alone, stooping to a face sat or lying, timed alike. `attack_claw`: a 049-2 rears back, arms raised, and slashes down clumsily, the left arm a beat behind. `attack_maul` (with a victim half): scp-096 seizes the victim's shoulders, rains alternating blows, and drags them to their knees, slumped back. See `docs/scp-attacks.md`.
- scp-096's rage: `scp_096_scream`, its hands dragged off its face, head thrown back and arms raised high, folded as they pass its front, ending crouched to run. The clip set `scp_096_rage` (`scp_096_rage_breathe`, `scp_096_rage_run`, worn by `npc.setClipsOf`) holds its arms close in, so they reach little past its run's own head.
- `scp_1471_*`: dog-like. A shallow hunch, the long arms dangling. Its idle sniffs in quick bobs, cocks its head one way then the other, and pants. Its walk is a low loping trot, bouncing twice a step, the head low and level. Its skin's meta has `agentRadius=1.5`: its idle stays within that, its walk within about 0.4 m.
- `scp_610_*`: hunched and labouring, spasms jerking a shoulder, the head and the chest in turn, an arm twitching with each (linear keys, so they stay sharp). Its walk lurches and limps, the right leg swinging short, the right arm wide and the left limp, a chest jerk and a head spasm each stride. Its skin's meta has `agentRadius=1.5`.
- `scp_457_*`: a man of fire. Its idle sways in a slow wave rising from hips to head, a fine flicker on sharp keys through the head, and the arms rising and falling all the while, out of step, elbows bending so the hands lift toward the shoulders rather than reaching out. Its walk strides hard, the torso twisting, the arms swinging wide, flickering too. Its skin's meta has `agentRadius=1.5`.
- `scp_682_*`: a restless predator in a deep crouch, its head level. Over a 6s idle the head weaves like a snake, then holds, then snaps at 3s. A shudder runs up the body at 4.5s, its regeneration. The chest swells slowly and empties fast, and the claws twitch. The snap and shudder are linear keys, so they stay sharp. Its walk is a stalk on the walk's own legs, crouched and splayed, the shoulders rolling against each step while the head stays locked forward. Its skin's meta has `agentRadius=1.75`, the most the crowd allows: keep every part within about 0.42 m of its centre, or it reaches into others.
- `crawl_low` and its gaits: a belly crawl, prone on the forearms, the head up and the legs straight back. The root puts the head at the agent's place, the body trailing about 1.2m behind. `crawl_low_walk` pulls with each hand in turn, planting 11.5px ahead of the shoulder and pulling back 4px, whilst the opposite knee draws up out to the side, a 1.6s cycle. `crawl_low_backwards` is the walk played backwards. `crawl_low_strafe_right` steps hands and legs sideways, and `_left` is mirrored at load. Each leg is solved by two angles, the thigh's `y` and the shin's `z`, about each hip: the rig's sit at 2.63 and -1.63, off centre.
- `crawl_low_down`, and `crawl_low_up` its reverse: from `crouch_cover` the hands go down 4.5px ahead, then the feet slide back on their toes, the hips rising so the knees pass under them, then lowering. The head stays within 3px. The legs are worked out exactly as two links, from the rest pose's 7.6° knee and 13.4° ankle offsets.
- `scp_1000_transmit` and `scp_682_transmit` (each with a victim half): grips their right upper arm with its left hand and lays its right palm on their forehead, holds still, then shoves them off, stepping in on its left foot. Keyed with NPC Preview showing each SCP. The victim is pulled in close, a little to its left, their head tipped back by the palm. The same timing in both, as one jsh module plays them (`docs/scp-attacks.md`, The transmission). Their shudder is not keyed.
- `attack_engulf`: scp-017's. It crouches and leaps in place: the code moves, sizes and poses it (`docs/scp-attacks.md`). Its victim half struggles in place from 0.75s to 2.5s, a pose every 0.3s, each hand within about 0.4m of the hips.
  - `-z` spreads the right arm, `+z` the left. Bend the elbows before the arms rise, else a hand swings out.
  - A knee bends with the thigh `+x` and the shin `-x`, as in `crouch`.
- `scp_106_*`: stooped and slack, the head lolling, the arms limp. Its walk limps, the right leg dragging stiff. Its stoop reaches about 0.5 m ahead, so `scp_106_breathe_avoid` draws it up straight, the head raised, to about 0.25 m. `scp_106_backwards`, `_strafe_left` and `_strafe_right` are the shared gaits with the arms turned out a third as far (about 4°, as its walk) and held back (40% of the swing, 12° back), so its stoop doesn't carry its hands into whoever it backs from: 0.23m ahead, not 0.44m.

## Idles, the wall lean and reloads

- `breathe`: 3.5s, the shared idle. It leans 4° forward at the hips, the head level, so one stopping from a walk straightens less. `breathe_shift` leans alike. Only the chest and shoulders move, about 0.1px at the head. The legs are still, so the feet stay planted.
- `breathe_deep`: 2.5s, the older, stronger breath. Laid over `breathe` by chance, and whilst out of breath after a run. Only its upper body, so the feet stay planted, and only how it differs from its own fullest moment, so the lean is kept. The stood fidgets are made from it (`gen-clip-keys`).
- `breathe_shift`: 6s, weight on the right hip, most at 3s, where no breath is keyed. The idle holds that frame. `breathe_shift_left` is mirrored at load.
- What an idle adds, by chance or after a run, is in `npc-idle.ts`, tuned by `idleConfig`. `addedClip` makes each clip additive against `breathe`'s first frame, and a bone `breathe` leaves be against the rig at rest. `breathe_shift_left` is taken against `breathe` mirrored: its feet stand off centre, so they would slide 6cm otherwise. The clips themselves stay plain poses, to choose by hand.
  - A glance is code alone, with no clip: the head turns to a random side, for a random time. Nothing else may have the head or an arm.
  - Only the shared `breathe` gets these. A skin's own idle, e.g. `scp_096_breathe`, does not.
- `lean_wall`: 3.5s, the shoulders back on a wall 0.235m behind their centre, the head level. Chosen by hand, `restOnWall` (`npc-wall-rest.ts`) steps them to the nearest flat wall within `wallRestConfig.within` and turns their back to it first. With none, they shake their head. Leant, they are hard pinned where their agent stands, at the navmesh's edge, and their body alone slides back over the gap (`tickWallRest`). Any move or other pose lets go of the pin (`leaveWall`). No aim turns them whilst they lean, e.g. the player's `follow.aim`.
- `reload_pistol` (1.25s), `reload_long` (2s): upper clips for both arms, by the hands a gun takes (`reloadConfig`). See `docs/combat.md`, Reloading.

## The duck

`duck` is a stoop: the back bent forward, the knees a little bent, the head tilted up to look ahead. It is a 0.25s clip from rest to the stoop.

- It is made additive at load, against its first frame (`makeClipAdditive` in `NPCs`), so it adds only the bend over any gait. Their stride and pace stay their own.
- `anim.setDuck` eases it in or out over `duckConfig.fadeSecs`, held at its last frame (`tickLean`). Only whilst stood upright, not crouched. `setPose` leaves it be.
- It is never a pose. Chosen by hand (`anim.showClip`, from the context menu or jsh `pose rob as:duck`) it eases in, and another clip chosen ends it. Played as a pose it would loop, and stay.
- Tall npcs stoop under lintels with it (`docs/skins.md`). It lowers a 1.2-height npc's head about 0.2m. Taller than `doorwayDuck.crouchAbove` (1.3), they crouch instead: a stoop deep enough would bend them double. Keep its first key the rest pose, every bone keyed.

## The squeeze

`squeeze_left` leans away from someone on their left: a 0.25s clip from rest, made additive as `duck` is, never a pose. `squeeze_right` is its mirror. See `docs/npc-stance.md` for when it plays.

## Sat up on the toilet

`sit_toilet_upright` is `sit_toilet` with its back straight and head level, hands on the thighs: the same legs, seat and breath. jsh `dodgem` plays it whilst someone stands close before them (`docs/dodgem.md`).

## Tucked falls and the collapse

- `die_back_tucked`, `die_forward_tucked` (1.375s), `die_side_tucked` (1.2s): each fall with its arms drawn in, a narrower body for tight spots (`deathConfig.tucked`). Each ends as its fall does, so it gets up the same way. Mirrored at load.
- `lie_scoot_side`: 1s, looped. Lying on the side as `die_side` ends, arms in as `die_side_tucked`'s, the legs pushing along the body. A side get-up scoots by it (`riseScoot.byRise`). Mirrored at load.
- `die_collapse`: 1.65s, killed whilst sinking (`deathConfig.sinkDie`). They fold where they stand, the head lolled.

## Off a seat

Each starts from `sit`'s first frame. The World glides them off the seat as each plays (`npc-spring-up.ts`), so the feet stay roughly planted. Their posture is `stand` (`postureOf`).

- `sit_spring_up`: 0.45s to `breathe`'s first frame. A lean and push off the seat, the feet drawn under, then the hips rising over them. Getting up (jsh `act stand`).
- `sit_spring_off`: 0.4s to `crouch_half`'s first frame. A lean and a low lunge off the seat, the knees out. Shot off it (jsh `trauma`).
- `sit_die_back`: 0.83s to `die_back`'s last frame, a death, quick as a real fall. A jolt back, then over backwards off the seat, the legs rising, landing on the back. Seats have no backs, only tops, so nothing is passed through. Its mirror is made at load. Its posture is `stand` too.
- `sit_die_forward`: 1.375s to `die_forward`'s last frame. Forward off the seat, landing on the front. Its mirror is made at load.
- A seat topple keeps the body above the floor under the seat: in the clip, 8.2px (a 0.41m seat) below the seated root. Lower, the World cannot keep it out of the floor (`floorLift`). Measure it by the lowest corner of the feet and shins over the clip, as posed in Blockbench.
- `sit_die_side`: 1.2s to `die_side`'s last frame. Sideways off the seat to their left, landing on the side. Its mirror, to the right, is made at load.
- `sit_scared`: 0.5s, held. Recoils back in the seat, head barely tipped, hands up before the chest, never further forward than they rest, so never through a table.
- `scared`: a 1.2s loop. Stood, leaning back slightly, knees bent, elbows tucked, hands up before the chin clear of the face, a shiver at 0.6s.

## Robots

A robot's own idle and gaits, then its death and get-up, each of those mirrored at load. Their keys are linear, so the joints read as locked.

- `bot_breathe`, `bot_walk`, `bot_run`: worn by `clips=bot` in a robot skin's meta. Not `clips=robot`, which would also swap in `robot_die_back` and the rest, which the World picks itself (`deathConfig.robotDie`).
  - `bot_breathe`: 5s, still, with no breath. The head snaps to either side and nods, the torso following a beat later, and the right forearm flexes once.
  - `bot_walk`, `bot_run`: the legs and root of `walk` and `run`, key for key, so `gaitStride` holds: copy them again after editing those. The elbows are locked, the arms swing like pistons, pausing at each end, and the chest jolts at each footfall.
- `robot_die_back`, `robot_die_forward`: 1.625s from `breathe`'s first frame to `die_back`'s or `die_forward`'s last. A jolt, the joints locking with a tremble, then a stiff topple pivoting at the heels (forward, after one stiff step), a clank with a rebound, one twitch, and slack.
- `robot_sit_die_back` (0.83s), `robot_sit_die_forward` (1.375s), `robot_sit_die_side` (1.2s): the seated topples, stiff, from `sit`'s first frame to the landing of `die_back`, `die_forward` or `die_side`.
- `robot_sit_pacified`: 3s, held: a robot dead in its seat with no room to topple.
- `robot_get_up_back`, `robot_get_up_forward`: 2.5s from that death's last frame to `breathe`'s first. Still, two boot jolts, the body locked straight, then a rigid swing up about the heels, overshooting a little, and a look either way.

## Mirrored clips

Some clips are made at load by mirroring another, so they are in neither the `.bbmodel` nor the glTF. `mirroredClips` in `const.npc.ts` lists each by the clip it mirrors, and `NPCs` builds them with `mirrorClip` (`service/clips.ts`).

- **How.** Left and right bones' tracks swap, rotations' `y` and `z` are negated, and positions' `x`. That is exact only because the rig rests unrotated: keep it so. The thigh joints are off centre, at 2.63 and -1.63, though the legs are not. So each mirrored leg bone gets a position track, which has it turn about the mirror of the other leg's joint (`centreLegs`).
- **Which.** The left or right take of a symmetric clip: `attack_touch_left` (and its `_mid` and `_low`), `crouch_left`, `drop_left`, `pick_up_left`, `lie_right`, `pain_arm_right`, `pain_leg_right`, and the left crouch strafes. Each matched its old Blockbench take to 0°. Also each death's mirror, `die_back_mirror` and `die_forward_mirror`, which a death plays at random, and each get-up's, `get_up_back_mirror` and `get_up_forward_mirror`.
- **Editing one.** Edit the clip it mirrors: its mirror follows on the next export. Never make the mirror in Blockbench too, as the made one replaces it.
- **Not for** clips whose sides differ on purpose, e.g. `strafe_*`, `shuffle_step_*` and `run_strafe_*`, whose lead foot or timing differs. Nor for one holding something in a hand: the item stays in the right hand whilst the arms swap.
- `gen-clip-keys` writes only the right crouch strafes. Their left ones are mirrored at load.
- Lazy clips are mirrored as they load (`loadLazyClips`), e.g. `attack_brace_right_victim` and `attack_stumble_right_loop_victim` from the left's.

## Attack clips

An attack clip keys both rigs, else the victim's alone, e.g. a stumble (see The victim rig). See `docs/scp-attacks.md` for how they play.

- **Stumble loops travel.** `attack_stumble_{forward,back,left}_loop` step for real: each planted foot sweeps steadily under the body for half the cycle, the other swinging back lifted. A loop stepping on the spot skates however it is paced.
  - Their legs were solved per frame, every 1/24s: the ankles to a planted sweep and a lifted swing, the thigh and shin by two-bone IK. Sideways, the thigh's roll too.
  - Their sway is in the hips, never the root: the root pivots at head height, so turning it swings the feet.
  - The hips sit a little lower than at rest, so the legs reach the stride.
  - Each loop is paced by `shoveConfig.stumbleStride`, measured in the game: twice a planted foot's sweep. Re-measure it after editing one.
- **`attack_yank_low`** is `attack_yank` crouched, timed alike so the victim's clips keep step: a squat with the back near upright, so its head stays over its feet, clear of a top bunk. Its root's height is keyed so the feet stay on the floor.
- **Braces.** `attack_brace_{back,forward,left}` teeter from the ankles and catch themselves, the feet planted. The impulse travels down: the chest, then the stomach, then the hips. They reach the way they are pushed, never towards the shover, nor much to either side: check the victim's box over the clip against its rest pose.

## The run

`run` is a `0.752` s loop covering `gaitStride.run` (2.23 m) a cycle. Its legs were solved, not keyed by hand, so a planted foot never slides. One model pixel is about `0.053` m in game.

- **Timing.** Each foot is planted `5/24` of a cycle, the right from `12/24` to `17/24`, with `7/24` of flight between. The stride is long through flight, not stance: the legs (10.95 px) cannot sweep further than `8.65` px under the hip.
- **Legs.** The ankle's path and the foot's angle are the older run's, re-timed. Each key's thigh and shin are solved by two-bone IK against the rig's pivots.
  - Planted, the knee is set (12°, 56°, 58°, 48°, 36°, 20°) and the root's height follows from it. So the body is lowest just after landing.
  - In the air, the root follows a ballistic arc `0.78` px high. The ankle keeps its height relative to the hip.
  - The left leg is the right half a cycle on.
- **Landing.** The toes rise 12° a key before contact. The heel strikes with them 8° up, and the foot slaps flat by a half-step key 16 ms later (at `0.5/24` and `12.5/24`). The root keeps falling through contact. A key later the head, chest and stomach nod 4°, 2° and 1°.
- **Arms and torso.** The elbows stay bent 70° to 95°, the shoulders swinging `+35°` to `-28°`. The chest and stomach turn against the hips, so the head barely turns.
- **Reach.** The arms' box is no larger than the older run's: `x` within ±6.58 px, `z` from -11.1 to 1.4 px. Check it after any edit, as the arms swing on near walls (`CLAUDE.md`, World).
- **Pace.** Edit the legs and `gaitStride.run` must be re-measured: the planted foot's speed times the clip's length.
- A foot dips about 0.1 px into the floor for a few ms after landing, where the curves of the root and legs differ.

**Adding a key between keys.** A key made in the UI or by `createKeyframe` snaps to the clip's `snapping` (31.92 fps for `run`, its key spacing), so it replaces a neighbour. Add one off the grid with `animator.addKeyframe(data)` instead.
