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
- The dev server, and the pre-commit hook, write `current.glb` from it (`gen-current-glb`), which production loads. It is deduped, pruned and resampled: a keyframe its neighbours' line matches to within about 2° goes (`resampleTolerance`, 5e-4). That keeps it smaller than a 24 export's, about 104KB brotlied.
- **Lazy clips** go in `current-lazy.glb` instead (`isLazyClip`, in `@npc-cli/media/clips`): the SCPs' own and the attacks' (`attack_*`), with the bones alone, about 112KB brotlied.
  - It loads once a skin with `clips` meta is worn (`w.npc.loadLazyClips`). Until then they play the shared clips.
  - A DEV World holds them back from the gltf alike. The debug menu's **animations**, **suppress lazy** keeps them unloaded, as a slow network would.
- A clip they must show at once stays in `current.glb` (`lazyEagerClips`), e.g. `scp_173_breathe`: a statue must never be seen breathing.
- **The victim rig.** `current.bbmodel` holds a second rig, `victim` (bones `victim_*`), resting in front of the main one, facing it. An attack clip keys both, the attacker on the main rig.
  - `gen-current-glb` splits each attack clip: the victim's keys become a clip of their own, `{name}_victim` (`victimClipOf`), on the main rig's bones. A clip that keys only the victim, e.g. a stumble, leaves that alone.
  - Each victim clip carries `extras.pairAt = { x, z, turn }`: where the victim rests in the attacker's frame, in glTF units (`clip.userData.pairAt` in three). Its root's translation keys are taken from that rest.
  - Blockbench writes the victim group's turn twice, on its mesh node and on the group beneath. So `pairAt` is read from each rig's topmost node.
  - Then the victim rig is dropped. A DEV World loading `current.gltf` splits alike (`splitVictimClips`, `service/victim-clips.ts`).
  - Victim keys on any other clip are dropped with a warning.
- Compare sizes with `pnpm compare-brotli packages/media/src/blockbench/current/current.glb`.

## A new clip

1. Make it in Blockbench and export, as above. Name it as the World will, e.g. `talk_left`, without Blockbench's `animation.` prefix.
2. Add it to `fromAnimationClipKey` in `const.npc.ts`, and to the fade table below it (`{}` for the default fade).
3. An upper clip over one arm, e.g. `point` or `talk_left`, is posed by jsh `pose rob as:talk_left` once it is in `poseConfig.poses`, with its arm (`side`) and the clip it draws in to near others (`avoid`, else `null`). `sit` and `lie` override both for those postures. Only a right arm's pose aims at whom it is `at`: once by `pose`, followed by `aim … with:hand`. The phaser's own clips are its `aim` entry, read by `Phasers` (`aimClips`).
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

- **The gun.** One cube per box of `gunBoxes` (`service/phaser-gun.ts`), named `TEMP_gun`, added to the `rightforearm` group. A box's `[x, y, z]` is in the forearm's frame, in glTF units, so a cube corner is the elbow pivot (the group's `origin`) plus `[z, y, -x] * 16`. That is the gun turned as the World draws it at rest (`gunRoll`, a quarter turn about the forearm), its top forward and its grip back.
- **The pose.** A new animation, e.g. `*_preview`, with one rotation keyframe per bone at time `0`, then `Animator.preview()`. View it from an offscreen view (`create_offscreen_view`, `set_camera_angle`), e.g. from their right, `[45, 14, -6]` looking at `[0, 13, 0]`, so the user's camera stays put.
- **Afterwards,** remove every `TEMP_gun` cube and the preview animation, and leave the project unsaved. Saving would overwrite `current.bbmodel` with them in, and the next `gen-clip-keys` would keep them.
- A raised pose has the gun turned less (`gunRoll` undoes the forearm's own twist), so turn the cubes to match it.

## A skin's own clips

A skin's meta can name a prefix, `clips=scp_096`. Its wearer then plays each clip `{prefix}_{key}` in place of `key`, e.g. `scp_096_walk` for `walk` (`npc.syncSkinClips`, `npc.skinClips`). Their pose is still `walk`, so gaits, posture and fades go by it.

- Make one as a new clip, above, named `{prefix}_{key}`: the same length as `key`'s, so a walk keeps its pace (`gaitStride`).
- Key every bone, even if only at rest, and `skeleton-root`'s position too. A bone a clip leaves unkeyed stays wherever the last clip left it, so they float or lean.
- Keep it upright and within the run's reach (`x` within ±6.58 px, `z` from -11.1 to 1.4 px): nothing prone.
- A skin's `muzzleAvoid=tuck` meta plays `phaser_aim_tuck` or `phaser_aim_draw_in` in place of `phaser_aim_avoid` (`docs/combat.md`, Which clip). `phaser_aim_tuck`: drawn in, the gun is held tight to the chest, still pointing ahead. Its forearm has the world orientation of `phaser_aim`'s. Its chest turns the right shoulder back 40°, added to the pose's (`upperAddsTorso`), its right arm turned back as much. Stood still, the hips and legs take 25° of it (`bladeConfig`, `tickBlade`).
- An idle that reaches further, e.g. hands held at a hunched face, can take a drawn-in take, `{prefix}_breathe_avoid`. Whilst another stands in front, within `poseConfig.idleNear` (1 m) ahead and `idleWide` (0.5 m) to either side, as the physics worker finds (`syncCloseAhead` in `NPCs`, `docs/workers.md`), and `holdSecs` after, it plays instead (`syncUprightIdle` in `npc-lean.ts`), as a pose's `avoid` does. Its turn from the calm idle is also added over whatever plays whilst they attack or hold someone, so they carry upright too, and a share of it whilst they walk or run free (`uprightConfig.moving`), lest they lean back unnaturally (`uprightClip`, `tickLean`). The hips' turn is added at the stomach, so the legs keep their gait.
- `scp_173_breathe`: a statue. Stood rigid, a head snaps aside for a frame now and then. It has no walk: it is placed, never seen to move.
- `scp_049_*`: upright, the hands clasped behind, the head tilting as it studies. Its walk is a deliberate stride, arms still.
- `scp_035_*`: too still, the head tilting with too much interest then snapping back, a forearm twitching. Its walk is too smooth: no bob, no sway.
- `scp_017_*`: hunched and utterly still, then a slow head turn. Its walk floats: raised about 0.1m and bobbing once a cycle, it leans in with its arms hanging back and its legs trailing, toes down.
- `scp_1000_*`: a slow sway, heavy breaths, the head scanning, long arms swinging. Its walk rolls heavily. Its body is big for an agent, so its skin's meta has `agentRadius=1.5`: the crowd keeps others off it.
- `scp-650` wears `clips=scp_173`: a statue too.
- `scp_096_*`: hunched, the hands over the face, shoulders heaving in sobs. Its walk shambles in short steps, swaying, the hands over its eyes. `scp_096_breathe_avoid` stands upright, arms against the chest, hands at the face. Every gait covers its eyes: `scp_096_backwards`, `_strafe_left`, `_strafe_right`, `_run` and `_shuffle` are the shared gaits' legs, the hands held over the eyes, a little apart, clear of the face, as in its walk. So no blend of them opens its arms.
- `scp_049_2a_*`: a gaunt zombie, slack, the head lolled and twitching, the arms half raised. Its walk shambles, lurching side to side.
- `scp_049_2b_*`: a fresh zombie, slumped on its left leg, the head hanging, the arms limp. Its walk limps, the right leg stiff and dragging. Both have `agentRadius=1.6`. They have no run: hurried, the default `run` plays.
- `scp_1471_*`: dog-like. A shallow hunch, the long arms dangling. Its idle sniffs in quick bobs, cocks its head one way then the other, and pants. Its walk is a low loping trot, bouncing twice a step, the head low and level. Its skin's meta has `agentRadius=1.5`: its idle stays within that, its walk within about 0.4 m.
- `scp_610_*`: hunched and labouring, spasms jerking a shoulder, the head and the chest in turn, an arm twitching with each (linear keys, so they stay sharp). Its walk lurches and limps, the right leg swinging short, the right arm wide and the left limp, a chest jerk and a head spasm each stride. Its skin's meta has `agentRadius=1.5`.
- `scp_939_*`: a low stalk, crouched deep, the clawed arms hanging forward. Its idle tilts its eyeless head one way and the other to listen, and tips it back and holds, as if mimicking a voice. Its walk creeps on the walk's own legs, crouched, the head level. It is `height=1.4`, `agentRadius=1.75`: kept within about 0.4 m. Not on all fours: its body would reach 1.5 m ahead of its centre, past any crowd radius.
- `scp_457_*`: a man of fire. Its idle sways in a slow wave rising from hips to head, a fine flicker on sharp keys through the head, and the arms rising and falling all the while, out of step, elbows bending so the hands lift toward the shoulders rather than reaching out. Its walk strides hard, the torso twisting, the arms swinging wide, flickering too. Its skin's meta has `agentRadius=1.5`.
- `scp_682_*`: a restless predator in a deep crouch, its head level. Over a 6s idle the head weaves like a snake, then holds, then snaps at 3s. A shudder runs up the body at 4.5s, its regeneration. The chest swells slowly and empties fast, and the claws twitch. The snap and shudder are linear keys, so they stay sharp. Its walk is a stalk on the walk's own legs, crouched and splayed, the shoulders rolling against each step while the head stays locked forward. Its skin's meta has `agentRadius=1.75`, the most the crowd allows: keep every part within about 0.42 m of its centre, or it reaches into others.
- `scp_106_*`: stooped and slack, the head lolling, the arms limp. Its walk limps, the right leg dragging stiff. Its stoop reaches about 0.5 m ahead, so `scp_106_breathe_avoid` draws it up straight, the head raised, to about 0.25 m. `scp_106_backwards`, `_strafe_left` and `_strafe_right` are the shared gaits with the arms turned out a third as far (about 4°, as its walk) and held back (40% of the swing, 12° back), so its stoop doesn't carry its hands into whoever it backs from: 0.23m ahead, not 0.44m.

## The duck

`duck` is a stoop: the back bent forward, the knees a little bent, the head tilted up to look ahead. It is a 0.25s clip from rest to the stoop.

- It is made additive at load, against its first frame (`makeClipAdditive` in `NPCs`), so it adds only the bend over any gait. Their stride and pace stay their own.
- `anim.setDuck` eases it in or out over `duckConfig.fadeSecs`, held at its last frame (`tickLean`). Only whilst stood upright, not crouched. `setPose` leaves it be.
- It is never a pose. Chosen by hand (`anim.showClip`, from the context menu or jsh `pose rob as:duck`) it eases in, and another clip chosen ends it. Played as a pose it would loop, and stay.
- Tall npcs stoop under lintels with it (`docs/skins.md`). It lowers a 1.2-height npc's head about 0.2m. Taller than `doorwayDuck.crouchAbove` (1.3), e.g. `scp-939`, they crouch instead: a stoop deep enough would bend them double. Keep its first key the rest pose, every bone keyed.

## Mirrored clips

Some clips are made at load by mirroring another, so they are in neither the `.bbmodel` nor the glTF. `mirroredClips` in `const.npc.ts` lists each by the clip it mirrors, and `NPCs` builds them with `mirrorClip` (`service/clips.ts`).

- **How.** Left and right bones' tracks swap, rotations' `y` and `z` are negated, and positions' `x`. That is exact only because the rig rests unrotated and symmetric: keep it so.
- **Which.** The left or right take of a symmetric clip: `crouch_left`, `drop_left`, `pick_up_left`, `lie_right`, `pain_arm_right`, `pain_leg_right`, and the left crouch strafes. Each matched its old Blockbench take to 0°. Also each death's mirror, `die_back_mirror` and `die_forward_mirror`, which a death plays at random, and each get-up's, `get_up_back_mirror` and `get_up_forward_mirror`.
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
- **Braces.** `attack_brace_{back,forward,left}` teeter from the ankles and catch themselves, the feet planted. The impulse travels down: the chest, then the stomach, then the hips. They reach the way they are pushed, never towards the shover, nor much to either side: check the victim's box over the clip against its rest pose.

- **The grab.** `attack_grab_stand` lifts them, chest to chest. `attack_grab_hold` loops from its last frame, them struggling in its arms: the attacker's rest whilst it holds them, its arms laid over its gait whilst it walks. `attack_grab_drop` shoves them off its chest, and they fall back. Each loads with `current.glb` (`isLazyClip`).
  - `attack_grab_hold_back` is that hold leaning back, for someone in front: its stomach and chest bend back, and they move with its chest, fitted numerically. Their thighs swing in to counter it, so their head and feet come in by about a third.
  - `attack_grab_release` lets go before the end: they are lowered onto their feet and step back to `pairAt`, both ending in `breathe`. Its arms drop first, theirs spreading a little to clear them.
  - `attack_grab_hang` loops limp in its arms: their limbs sway a little, lagging as a rag doll's.
  - The hold is chest to chest, both heads bent back. Its arms swing out round their sides, then bend in behind their back. The pose was found numerically: the lowest whose cubes enter theirs by under 1 px.
  - Their dangle is simulated: each limb a damped spring, driven by the hold's sway.
  - The drop ends exactly on `die_back`'s last frame, keyed from the same origin, so the corpse takes over without a pop.
  - `attack_grab_sit` lifts them from a seat into the hold, for a later grab off a chair.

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
