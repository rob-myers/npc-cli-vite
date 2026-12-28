# npc-cli-vite — Claude notes

## Working rules

- **Never stage** (`git add`) unless asked. Once asked to stage a change, restage its files after each later edit to them. Committing is the user's.
- **Make every edit whole.** The dev page hot-reloads every save, so a name used before it is imported or declared breaks the render at once.
  - Write a new file FIRST, then add its import and its use (e.g. a JSX mount) to the importer in ONE write.
  - Then run `npx biome lint --only=correctness/noUndeclaredVariables <files>` on what was touched. It takes milliseconds.
  - Typecheck with `pnpm types --force` from the root: `tsgo` over every package in seconds. Not `pnpm typecheck` or `npx tsc`, which take minutes.
  - The running dev server never sees a new `exports` subpath in a `package.json`: only a restart does. Export from a path it already resolves instead, e.g. the package's root.
  - Nor does it see an edit to a Vite plugin, `scripts/src/vite-plugin-*.ts`: restart `pnpm dev`. A service a plugin loads by `ssrLoadModule` reloads by itself, e.g. `service/gen-assets-json.ts`.
  - Avoid reloading the whole page: see [Full page reloads](#full-page-reloads).
- **Comments are TERSE and sparing.**
  - One short line, never a paragraph, and only what the code doesn't already say. Prefer none to a restatement.
  - Attach one to the syntax it explains: a JSDoc on the `const` (or field, or function) beats a trailing or free-floating `//`.
  - A JSDoc is two lines at most. Give the "why" in a clause. Never recap a mechanism the reader can see.
- **Comments are CLEAR.**
  - A plain statement, subject first, one idea to a sentence. Say what the thing is or returns before why.
  - No stream of consciousness: no clauses strung together on commas, dashes and colons, no "X, so Y — unless Z: W".
  - A second idea is a second short sentence, or left out.
- **"The plan doc" is the plan review view** in the VS Code extension, opened by `ExitPlanMode` on the plan file (entering plan mode first if need be). It is never `code <file>` or a Claude Doc.
- **Commit messages are terse and clear.** A short subject, then a few bullets of a few words each, e.g. `- Folding the front window ends it.` No clauses, no explaining how.
  - Say what is done, as it behaves now. Never describe the old bug, which reads as the new behaviour.
  - It must make sense to someone who hasn't seen the code or the chat.
- **Clipboard markdown is plain ASCII** (e.g. a PR body via `pbcopy`). No typographic dashes, arrows, `±`, `°`, `§`, no emoji such as 🤖. Check with `grep -P '[^\x00-\x7F]'` first.

## Project structure

Pnpm monorepo. Key packages:

| Package | What |
| --- | --- |
| `packages/app` | Vite app entry, public assets (sheets, symbols, maps, decor, skins) |
| `packages/ui/world` | main 3D world: React Three Fiber components, camera, NPCs, lighting |
| `packages/cli` | terminal/shell (tty, jsh commands) |
| `packages/media` | static asset keys, symbol metadata, source images e.g. starship geomorphs |
| `packages/util` | shared geometry (`Mat`, `Vect`, `Rect`), services, TSL helpers |
| `scripts/src` | Vite plugins, map-edit API, asset processing (skia-canvas thumbnails) |

## Conventions

**Code**
- TSX/TS for almost everything. `camera-controls.js` and `CameraControls.jsx` are plain JS by design.
- A class-string constant is wrapped in `tw` (`@npc-cli/util`), e.g. `const barClass = tw("…")`, so Tailwind IntelliSense reads it. `tw` returns it as is: `cn` is for combining.
- A selector is a base-ui `Select`, never a native `<select>`. Its trigger is only as wide as what is chosen. Use `Picker`, from `@npc-cli/util/picker`.
- A tab has its own theme, chosen in its dots menu: `auto` (the page's), `light` or `dark` (`meta.theme`, else its def's `defaultTheme`). Its content gets `.theme-light` / `.theme-dark` and a `bg-background` of its own. Inside it, `UiContext.theme` and `useThemeName()` give the tab's theme (`themeOfUi`, `TabThemeContext`). Tokens in `theme.css` need a value in `.theme-light` too.
- A modal opened from a ui panel stays inside that panel, never over the whole page. Portal it into the panel's root (base-ui `Dialog.Portal container`) and position it `absolute`, not `fixed`.
- `useStateRef` (from `@npc-cli/util`) makes a stable ref-backed state object. Treat it like a class instance, not React state. Its methods go in alphabetical order.
  - Keep mutable data in it, not at module level, e.g. `movesBegun` in `use-world-events`. Its fields survive a hot reload, and new ones are added. A module-level `const` is made afresh, so in-flight work and fresh code see different copies.
- A frame loop (`useFrame`, `w.e.addFrameCallback`) never drives a React render: no `state.update()` from one, even on a change. Write to the DOM instead, e.g. `el.style`, as `NpcFocus` places and fades its marks.
- **A `service/` module never reads the World** (`w`, nor `npc.w`). It is given what it needs, e.g. `roomOutline.sync(rooms, gms)`, and its caller asks for a frame. A module built round the World lives in `components/`, e.g. `fade-rooms`, `speakers`.
  - `use-world`, the hook that finds a World in the query cache, is the one exception.
- Geometry in 2D uses `x/y` on the xz world plane: `y` in 2D is `z` in 3D. `parseGroundPoint` / `groudPointToTuple` (note the typo) convert.

**World**
- `w.n` is `null` until `<NPCs>` mounts, after every other `<World>` child. Anything run from their own mount (e.g. `w.e.setPsi`) must guard it.
- `WorldHud` and the other DOM siblings of `<WorldView>` can mount before `w.view` and `w.r3f` exist. Guard them in their effects, as `watchFollow` does. A fresh load shows this, where a hot reload never does.
- **Npc actions go through `w.e.act(npcKey, action)`** (`npc-act.ts`): looks, crouching, running, strafing, the gun, psi, drops and doors. A control, menu or jsh command acting on an npc uses it, so lockstep records it. A behaviour's carry `auto`. Any npc's held look is `npc.looking` (`npc-look.ts`), applied each tick by posture.
- **`use-world-events` is kept lean**, having been cleared out once. It routes World events and runs moves. Don't add helpers back into it.
  - A helper of its own concern goes in a module of its own, e.g. `npc-reach`, `beside-doable`, `item-drop`.
  - What only the player does goes in `use-world-player`, e.g. a right click's look (`lookAtPick`).
- The core components mounted in `<World>` (e.g. `Floor`, `Decor`, `Doors`) avoid `w.e`. Data they need lives with its owner, e.g. a room's label meta in `w.gmsData.byKey[gmKey].roomMeta`. A few still use it, to be moved later.
- Nearby npcs are found through `w.npc.near` (`use-nearby-npcs.ts`), never by scanning every npc in `w.n` without good reason. A test of one's own, e.g. a ray, runs over what it returns.
  - `inRooms(rooms)` and `inReach(npcKey, doors)` go by room, over `w.npc.roomToNpcs`. That way a wall is never between the two.
  - The rooms `inReach` finds through doors are cached until a door may change, as `w.door.seenChanges` counts.
  - `atDoors(npcKey)` gives those near the same doors. `beside(npcKey, within)` gives the crowd's neighbours, which ignores walls.
- `const.env.ts` and `const.npc.ts` hold constants only, no methods.
  - The npc tuning is split off so editing it doesn't rebuild the World. `World.tsx` refetches on its own HMR, and so does every importer of `const.env`, its hooks included.
  - So only npc modules import `const.npc`, including those drawing npcs or what surrounds them, e.g. `NpcRings`, `NpcBreath`. Never `World`, `WorldView` or their hooks.
  - What the World builds around an npc, `npcDims`, is in `const.both`.
- **An npc's body never shows through a wall.** Keep to this when adding a pose or gait.
  - The navmesh stops `wallOutset` (0.25m) short of walls, room enough for an upright body.
  - What reaches further gives way instead. A run at a wall square on slows, then walks, and any move near one draws a gun hand in (`docs/npc-strafe.md`, Walls). Without a gun the arms swing on, piercing it slightly. A raised phaser draws both arms in (`docs/combat.md`, Avoidance).
  - A DEV World warns `[through obstacle]` when an attacker's head or chest goes into an obstacle mid-clip (`npc-through-obstacle.ts`).
- **Every svg skin meta key hot-reloads.** An edit to a skin's `<title>meta …>` rebuilds the manifest, and each wearer's `setSkin` runs again with the same key.
  - So read a key in `syncSkinShape` or `syncSkinTraits`, which always run, e.g. `fxDitherSkin`.
  - Never in `syncSkinFx` alone: a reload skips it, so jsh `fx` set by hand survives.
- **An npc never walks on the spot**: a gait plays only whilst they cover ground, e.g. a short move is eased or shuffled.
  - A DEV World warns `[on the spot]`: a walk under 0.15m, or stuck walking (`updateStuck`). Check the console after each MCP test, and fix the cause.
- **A hard pin is always released.** A glide or hold pins an npc (`npc.setHardPin`). `unpin` it in a `finally` that covers every throw after, else anyone it overlaps walks on the spot (`docs/scp-attacks.md`, Held in the crowd).

**Decor**
- Never scale a decor quad non-uniformly. To reshape one, e.g. a shallower shelf, change its svg in `media/src/decor` (`width`/`height` and `viewBox`) and re-run `gen-decor-sheets`.
- To darken or recolour ONE placed decor, tint it: `tint=#777` in its symbol name (`meta.tint`, multiplied in). Redrawing its svg changes every use.

## Topic docs

Each doc below is the ONLY doc for its topic: update it rather than starting another.

| Topic | Doc | In short |
| --- | --- | --- |
| Floor | `docs/floor.md` | The look comes from one mutable object, `deckConfig` in `service/texture.ts`. Mutate it and call `w.floor.drawAll()`. |
| Doors | `docs/doors.md` | A door is `open`, `locked`, `sealed`, `auto`, `held`... (`w.door`, `w.d`). `w.e.toggleDoor` decides who may open or shut one: anyone may shut a door, only those with keys open a locked one. A held door stays open or shut as it is: only a press, or an npc asked to hold or let go, changes it. Its switches go blue (purple locked). Locks, holds, `auto` and `proximity` are saved per map. A switch's menu (`PickMenu`) sets them. A door's `partners` open, shut, hold and lock with it: a hull door's twin, or a double door's other half. A double door is two doors of a geomorph meeting end to end in line, sliding apart, with no tag. |
| Walls | `docs/walls.md` | `Walls` draws walls and the lintels over doors (two per door, `lintelSegs`, apart from `wallSegs`). Heights are `wallHeight`, `doorHeight`, `lintelHeight` in `const.env`. A wall's own `meta.y` / `meta.h` is drawn, but sight, the player light and spots still take it as full height. Each wall is darker at its foot and top, in its own colour, so walls blend in any order. An obstacle poking into a wall is clipped at its room's edge (`clipTex`), with a black back and a white line on top. An obstacle's skirt is drawn by its kind (`skirtKinds`: panelled, upholstered, glass, cargo), all shown by the debug **skirts** modal. |
| Lighting | `docs/lighting.md` | The player's light: a compute pass sweeps occluders (walls, doors, and obstacles tall enough to hide someone stood) into a polar table each frame, which materials read (`applyLight`, `litBody`). Room lights: lit npcs' rooms and rooms lit by hand are shown besides what the player sees. An npc's exposure adds ambient, the player's light, `litAmbient` whilst lit, and `theme.npcs.sameRoom` in the player's room, eased. |
| Crisp fills | `docs/crisp-fills.md` | A canvas read back as ids (the room-hit canvas, room slots) is filled with `drawPolygonsCrisp`, never `drawPolygons`, whose soft edges blend two ids into a third. |
| Obstacle spritesheets | `docs/starship-sheets.md` | `gen-starship-sheets` packs one rect per obstacle polygon of each symbol, keyed `getObstacleSheetKey(symbolKey, obstacleId)` in `sheets.json`. `<Obstacles>` `addUvs` reads it directly. Keyed by index, so re-run it after any MapEdit obstacle change. A symbol's tops can be cut from `starship-symbol/replace/{key}.png` instead: monochrome, white fill and black lines, as the sheet inverts it. |
| Npc skins | `docs/skins.md` | `gen-skin-sheets` lays out a 256px cell per skin in `sheets.json`. A DEV World draws `sheet/skin.N.png` from the skins' svgs (else pngs) and saves it, so a build fetches neither. Load a DEV World before committing. Also how to find a skin (namemc tags, via a browser) and make one: classic arms, opaque overlays, the face layout. Shade one as a cartoon: flat colours and sharp shadows, never gradients or noise. jsh `debug_skins rob as:` shows them all. A skin's `fx` meta, jsh `fx` or their menu gives its wearer an effect: see Npc fx. A skin remap shows other skins' parts over theirs, saved with the map (`npc.remapSkin`, jsh `skin rob head:medic-1 mask:scp-035`, their menu's **remap**, with its **clips** picker). |
| Npc fx | `docs/npc-fx.md` | Effects on an npc's look, drawn by the npc material in a uniform branch on `fxKind`: `static`, `ghost`, `noir`, `shroud`, `embers`, `burning`, `decay`, `nerves` (`npc.setFx`, jsh `fx`, a skin's `fx` meta). One painted on the body is baked on first use into a texture in the skin's layout, from noise or an svg in `public/fx` (`NpcFxMaps`), so it costs one fetch. Draw a target before any material reads it, and re-bake into the same one. A skin's `worn` meta, e.g. scp-035's `worn=face+`, names parts the flesh effects leave be. |
| Blockbench | `docs/blockbench.md` | The npc model, `current.bbmodel`, driven through an MCP plugin. Export `current.gltf` at an Animation Sample Rate of 48, else smooth curves export as straight lines. `gen-current-glb` writes the `current.glb` production loads, resampled to within about 2°. A new clip goes in `fromAnimationClipKey` and the fade table, and in `onceClips` if played once, and an arm's upper clip in `poseConfig.poses` for jsh `pose … as:`. A clip that mirrors another, e.g. `drop_left`, is made at load instead (`mirroredClips`, `service/clips.ts`), never in Blockbench. `run`'s legs are solved by IK, not keyed: re-measure `gaitStride.run` after editing them. The plugin `npc-preview` (`scripts/src/blockbench`) shows rigs in a skin and body shape. It depends on the World: it imports `service/body-shape.ts`, which must stay free of imports, and copies the npc material's 0.9 alpha cut. Change them together. |
| Slices and eyes | `docs/skin-slices.md` | A slice is a face-sized piece of texture drawn over a skin's face. Each holds that skin's eyes one way: `shut`, `up`, `scared`... An npc's eyes are one uniform, the slice shown (`pose rob eyes:shut`, `blink:2`). None is drawn by hand: the dev server finds each skin's eyes in its png (`meta.eyes`), and a DEV World draws the slices and saves `sheet/skin-slices.N.png`. |
| Strafing | `docs/npc-strafe.md` | Whilst `npc.anim.strafe.on` (by default whilst `face.aim` or `strafe.always`) they keep their facing. `syncStrafe` blends four directional gaits by heading, paced to the ground each covers. |
| Crawl | `docs/crawl.md` | On their belly (`npc-crawl.ts`, `crawlConfig`), their agent at their head: walkers steer round it and walk over the rest, feet lifting as over a corpse. A crawler strafes, never turning: to turn they rise into a full crouch. Going down or up plays its clip, held still. Asked by `anim.setCrawlPending`, rising for any reason ends it, whoever stands on them walking off first. Lines cast from their head along the navmesh each 0.3s, only the way they move, raise them if short. Blocking someone, they lower their head and leave the crowd (`lowerHead`), from jsh `sidestep` and `separate`. Doors stay open on them. |
| Sidestep | `docs/sidestep.md` | jsh `sidestep` has idle npcs make way for a walker coming at them (`SidestepLookout`). A `sidestep` op on the fast worker works out `aside`, `turn`, `shuffle`, `back`, `wall`, `doorway` or `stand`, the kind and its tuning set by its SkipNet **protocols** window's sidestep tab (`sidestep-debug.tsx`, `protocols.tsx`) or `sidestep kind:wall reach:2`. `sidestep --debug` says and draws each choice, and `sidestep --report` also tables it all as it ends. An idle npc a walker's arm brushes turns towards side-on (`brush`, `angle`). If they set off mid-turn, their walk ends it (`startMoving`). With `bend:corner`, a walker bends round an idle npc ahead via one corner instead (`w.e.redirect`, `redirect.ts`). |
| Separate | `docs/separate.md` | jsh `separate` watches walkers: head-ons (about to meet, coming at each other), too close (a follower under 1m behind a leader going their way), jams (touching, each steering into the other) and busy spots (3 or more, each within 1.5m of another). `separate --debug` draws them, `separate log` tables them since the last `separate reset`. Its pane chooses responses: a head-on's `yield` (one pauses, the default), `redirect` (via one corner, `w.e.redirect`: `head-on`, a walker round the other about to stop; `stopper`, a follower round a leader stopping in their way; both by default), and too close's `slow` (`agent.speedScale`). |
| Dodgem | `docs/dodgem.md` | jsh `dodgem` gives npcs boxes in front, which the physics worker looks in (`w.npc.boxes`, a bit per kind, longer whilst running), and acts on who is in them: a leaner draws up (`upright`), a half croucher crouches full (`passer`, `w.npc.lowerFor`), one who heeds walks round them (`heed`: by default the player alone, `dodgem heed enable:kate`). Off, none of them do. The World keeps the wall halves (`syncWallAhead`, `lowerNearWalls`). Wasd steps heed through `w.e.keyedStep`, which jsh `move` applies, so `core` never imports dodgem. |
| Npc placement | `docs/npc-placement.md` | Where the World puts an npc. `placeNpcAt` gives one on the navmesh an agent. Getting up lands beside the doable (`w.e.stepOff`), and `meta.front-only` seats are taken and left from in front. One at a doable on the navmesh is hard pinned, an idle one softly. Two idle npcs overlapping: whoever came to rest later strafes off (`updateIdleOverlap`), never mid-fade or mid-move (`w.e.hasPendingMove`). A room's `max-walkers=N` admits at most N onto its floor (`w.e.admitWalker`), and with `auto-exit` jsh `sidestep` walks idle npcs out of it. |
| Npc moves | `docs/npc-moves.md` | `w.e.move` walks them through the steps in `npc-walk.ts`. A newer move overrides an older one. `w.e.pauseMove` stops a walk with its `move` still pending, leaving them idle, so `sidestep` may step them aside. `w.e.resumeMove` walks it on, refusing whilst a newer move is pending. Any move bar a shove aborts the pause (`abortPausedMove`). `retarget` re-aims a walk under the same move, and `w.e.follow` walks one after another with it (jsh `act kate follow:rob`). A behaviour's move is `auto`: lockstep skips it, and a `pose` survives it. |
| Stance | `docs/npc-stance.md` | After any gait an npc's feet stay roughly where they stopped. `npc-stance.ts` holds each ankle on the ground and solves the legs to reach, sinking and shifting the hips. `stanceConfig.on` in `const.npc` switches it off. Remount the World after editing it. Also they lean away from someone close on one side, by the crowd's own neighbours (`squeeze_left`, `tickBeside` in `npc-lean.ts`). |
| Breath | `docs/npc-breath.md` | An npc asked to (`anim.setBreathing`) shows lungs and a diaphragm through their body, moved and lit by the air in their lungs. Their bones are not touched. The player's is tuned in their menu (`PickMenu`). |
| Navcat | `docs/navcat.md` | The navmesh and the crowd of agents, on `navcat`. Set `agent.position` before `requestMoveTarget` to teleport. An npc's poly is `npc.nodeRef`. A short move from rest shuffles, as the walk's gait, never a move of its own. An agent's radius is `npc.agentRadius`, from skin meta, capped at half `collisionQueryRange`. Navcat is pnpm-patched: four corners per agent, a `boundaryQueryRange` agent param (`0`, so `agent.boundary` is empty: the doc says how to find walls instead), corners that stay given up, a desired velocity that folds round a touched npc (to their own right if a walker, so two meeting pass; only `agent.velocity` shows it, sliding round them at full speed, so speed is no sign of headway), an END kept on a path ending on a mesh vertex, an agent's pace: `speedScale` on `maxSpeed`, and `glide`, no slowing into a path's end, and `crowdless`, an agent no one is a neighbour of, nor it of anyone (`npc.setCrowdless`, jsh `act as:phantom rob`). The doc says how to edit the patch. **navpaths** in the player bar's options menu draws agents' corners and the marks of picks and moves still to come, paused or playing (`w.debug.navpaths`), costing nothing whilst off. |
| Workers | `docs/workers.md` | See [Workers](#workers). |
| Time | `docs/time.md` | Two clocks. `w.gameTime` is scaled (`0`-`2`, the menu's slider, jsh `timescale`) and held by a pause: behaviours, animations, timers and detection run on it. `w.realTime` never is: the camera and UI marks. Wait in game time with `w.e.after`, `w.e.wait` or jsh `wSleep`, never `setTimeout`. |
| Lockstep | `docs/lockstep.md` | Repeatable runs, for debugging and demos: jsh `lockstep on` steps game time in fixed `1/64`s steps, at most one per frame. `lockstep rec [name]` keeps the stage (`w.e.mapState`), each step, the moves asked for and every npc's actions (`w.e.act`), and `lockstep play [name]` sets the stage, keeping what it replaces as "pre-lockstep", and replays them, saying where it first differs. Named ones are `public/lockstep/{name}.lockstep` in DEV, else IndexedDB, as is the latest. The WorldMenu's "lockstep" modal browses them. Whilst on and playing, `w.view.forceUpdate` draws without ticking. A jsh worker request holds game time till answered, `w.gameTime.random()` is seeded, and a behaviour marks its moves `auto` so they are not recorded, so `sidestep` may stay on. |
| Tasks | `docs/tasks.md` | A jsh command's wait on the World, which a kill must end, runs as a `Task` (`@npc-cli/util`), e.g. `task.until` on World state. So does World code with async steps of its own. |
| jsh pausing | `docs/jsh-pause.md` | World commands (and their descendants) pause with the World via a pause group made in `awaitWorld`. One that must keep going calls `api.setPausable("world", false)` first, like `pick`. |
| WebRTC Worlds | `docs/web-rtc-worlds.md` | One World joins another as a client (`w.net`, `use-world-net.ts`), mirroring its npcs, doors, decor and speech over two data channels. Two Worlds on one page may use `MessageChannel`s instead (`PortChannel`): the debug menu's **net** select, else a fallback where WebRTC cannot connect, e.g. in the MCP browser. Across tabs it is always WebRTC. |
| Decorator panel | `docs/decorator.md` | `packages/ui/decorator` places runtime decor on a 2D top-down map of a live World (`meta.worldKey`, read from the query cache). The map is SVG in world metres, drawn from each geomorph's layout plus `w.nav.toNavTris` and the live doors. Npcs are shown only when chosen. Decor is labelled in the World by **decor** in the player bar's options menu. A right-click opens a menu on it (`PickMenu`). Its graph tab lists this map's graphs and draws the chosen one, editable in DEV (`docs/graphs.md`). |
| Inventory | `docs/inventory.md` | `WorldHud` is the player's bar: psi, gun, keys, then carried items (`q` psi, `e` gun). Hud-toasts are what it keeps over itself, e.g. "followed" ("follow.aim" whilst gaze mode steers them), "focal 2m", "drawn", and sound muted or not. It reads `w.e.carried`, the defs of decor taken, by npcKey, per World. An item is a runtime decor with `meta.item`. jsh `give` / `take` / `drop`, fittings too (`give shotgun to:kate`), `inventory kate` for what they carry, `has` to test it, and bare `inventory` for what a press does. A gun holds rounds and spares are carried by ammo kind: a shot spends one, `r` reloads, held it shows the rounds and clip size (`give ammo:9mm count:16 to:kate`, `reload kate`, `ammo infinite`). A skin's `maxWeapons` guns are carried, one in hand: `1` to `9` draw another (`w.guns.choose`, jsh `wield rob 2`). A gun put down is drawn by the gun mesh, lying on its side, its quad a ghost (`w.guns.lying`). |
| Combat | `docs/combat.md` | Crouching, holding and aiming the phaser, what draws an arm in, and shooting. `c` crouches half, a long press crawls, and someone or a wall close ahead drops a half crouch to full (jsh `dodgem`, `lowerNearWalls`). A raised arm draws in for a wall, door, obstacle, shield, a target unseen or someone in the way, by its skin's `muzzleAvoid`: `flip` (gun up, the default, and any lowered gun held out of the way) or `tuck`: for walls and people a draw-in only as far as needed, at most to the hip, still firing, and by obstacles a tuck at the waist. jsh `point` draws in for anyone's middle or head along the arm. A shot's outcome (`hit`, `wounded`, `pacified`, `decked`, `koed`, `ghost`, `static`, `armour`, `kill`) is decided per npc met, by the bar's debug badge whilst shown and not on **auto**, else `w.guns.decide` if set, else it hits. jsh `trauma` sets it, by who (scp, soldier, civilian, robot) and where (head, helmet, body), a helmeted civilian's headshot decking them (knocked over, up after `rise` seconds), robots shrugging off all but energy guns, springs the sat off their seat (`sit_spring_off`, never from the front), and gets up the lain a shot leaves alive. Each npc any ray meets is shot once. A gun's look (kind, beam style, colour) comes from its item's meta, overridden by jsh `give phaser to:rob color:#4cf`. jsh `aim`, `shoot`, `lower` and `stow` work it. Ghost or static: they become a stipple or a dot screen and it passes through them. Armour: it glances off in sparks, and they flinch. No pain clip plays: a hit kicks a spring per bone away from the shot (`npc-flinch.ts`), and `pacified` goes straight into its posture's pacified clip, their gun put away till released. Every npc has a condition (`npc.anim.condition`: `dead`, `decked`, `koed`, `pacified`, `wounded` or `normal`), shown in their menu beside their key, whose revive undoes any. `kill` leaves them dead (`docs/deaths.md`). Also what a hit does, and targeting: a raised phaser targets whom the muzzle's line crosses, in the rooms its cast passes through (a red dot, pulsing on them), and Space fires, along the line to the first wall, door, obstacle, decor quad (bar switches) or shield if no one is crossed (a red dot marks it, the player's or one given a laser). The **rays** overlay draws each raycast and what stopped it. |
| Deaths | `docs/deaths.md` | A kill, from the fall to getting up (`npc-fall.ts`, shared with knock-downs, and `npc-death.ts`, `deathConfig`). Stood, they fall the way the shot pushes, mirrored half the time, where a body fits: else they stagger to where one does, or the living make way. Sat, they topple off the seat along the shot (back, forward or sideways), sliding just clear of it (`offSeat`). Else they slump that way if no one, nor a seat, is close there, else slouch back (`npc-slump.ts`). A corpse lies out of the crowd, its hull a sensor (`service/corpse-body.ts`): others' feet lift over it, and a step jolts it (`npc-over-body.ts`, `corpseConfig`). `npc.revive()` gets them up by a get-up clip. The dead are saved with their map. Each fall's body is measured at load and fitted to the floor (`bodyFits`), with arms-in twins for tight spots. The **low npcs** overlay draws them, and what crawlers test. |
| Attacks | `docs/scp-attacks.md` | jsh `act scp-682 push:d-0 [by:2] [wait]` (alias `shove:`), `act rob deck:kate` (knocked over alive, decked), `act rob pull:kate` (alias `oust:`: off a seat, bed or doable, else a step, crouched under a top bunk; sat, by the shoulders, else tipped back, else faded off; stood, from their front, else faded; `carefully` never onto the floor; `push` shoves the sat off their seat), `act kate scare:rob` (startled, faded off a seat or bed, then cowering, `npc-scare.ts`) (`npc-shove.ts`, `shoveConfig`), `act scp-017 attack:d-0` (stood, sat or lying, it dives into their head, darkens within them from the head down, and takes their place), `act scp-049 attack:d-0` (scp-049's bare touch kills, unless `immune`, sat or lying where they are, else pulled up first, and they rise a 049-2 of `w.gameTime.random()`'s; a 049-2 claws instead, hurting), `act scp-173 attack:d-0` (a statue, it is at once before them, their neck snapped, holding them up dead till it moves, when they fall back lying), `act scp-457 attack:d-0` (it seizes them, setting them alight, `burning`: they run flailing, fall dead forwards and the flames die down, leaving them charred), `act scp-610 attack:d-0` (it holds them and breathes into their face: they break free, stagger clawing at themselves, then the nerves spread and they wear its clips), `act scp-650 attack:d-0` (a statue, at once behind them, frozen in an attack's wind-up, harmless), `act scp-1000 attack:d-0` and `act scp-682 attack:d-0` (it grips them, a palm on their forehead, as they shudder, `shudder`, then shoves them off), `act scp-096 attack:d-0` (it screams, sprints, or pulls them off a seat or bed, and mauls them dead, its crowd radius widened whilst it sprints so walkers stay off its arms), `act scp-106 attack:d-0` (it slashes them, shoves them along its facing through a portal it opens, where they fall backwards, walks in and hauls them by the wrists into the dark and shuts it, then comes out of another), `act d-0 attack:d-1` (scp-035's mask, a skin remap whose wearer attacks with it, passes face to face, the old host is left brain dead and the new one, decaying as hosts do, shoves them dead), each SCP's a jsh module in `jsh/world/scp/`, composed of the World's generic moves (`@npc-cli/ui__world/actions`), e.g. `npc-pair.ts`, which holds a victim in an attack clip with a victim half, kept in step by `tickHeld`. The attacker walks into reach with a clear line, then glides so its hands meet them. The victim stumbles, driven by hand and hard pinned, slid along walls and through doors they may open, braking to a stop. Whom they meet is knocked on, the victim going at least `leastBy`. Little room, they brace in place. A deck falls as the dead do, alive, and comes round as the decked do. A statue holds one frame of the attack. |
| Psi | `docs/psi.md` | Psi is raised or not, per npc (`w.e.setPsi`, `w.e.isPsiRaised`). Raised, their left hand is at their temple. |
| Audio | `docs/audio.md` | One engine per page (`@npc-cli/ui__audio/engine`, `getAudio()`): the player's footsteps, one per footfall read off their foot bones each tick, and the phaser's and doors' sounds, synthesised over CC0 samples, all from jsh `sounds` (in the default profile). Npcs near the player are heard too. The Audio pane is its mixing desk. The World never imports it. |
| Camera | `docs/camera.md` | A custom `MapControls` (`service/camera-controls.ts`). A left drag pans and a right drag turns, swapped by Shift, ctrl or alt. Zoom eases between two stops. `embodied` mode sets what may be steered by zoom. WASD heading: the w-key heads along a world axis within 20° of screen-up, and whilst `wasd_delta` runs a held key turns the view to snap. Following, the view frames the player and their frontier, read off the light sweep. A tap's look caps the frontier until another: gaze mode only whilst on. |
| Shields | `docs/shields.md` | A decor rect with `meta.shield` stands as a see-through panel (`w.shields`) that stops phaser fire, found on the phaser's own raycast in the nav worker. One with a frequency (`meta.freq`, jsh `shield`) lets through a phaser granted it (jsh `grant rob 1`), and deactivates any other carried through it. `freq: null` stops all fire and deactivates none. |
| Portals | `docs/portals.md` | A decor rect with `meta.portal` is an oval on a wall, a corridor faked through it (`w.portals`, jsh `portal open at:`). `act kate enter:portal-0` walks her in: pocketed, seen only through the oval (`service/portal-aperture`). `act kate exit`, or `exit:portal-1` by a linked one (`act link portal-{0..2}`). Pocketed, `move` is refused. One walks in or out at a time each side, one on the floor blocking no one. Shut with someone inside, they are lost (hidden) till they exit by any portal (`portal lost`). A portal only opens on a clear wall: no door, decor or obstacle, the navmesh before it. |
| MapEdit saving | `docs/map-edit.md` | Playground files (key ending `--playground` / `-playground`) save to a localStorage draft, and are the only thing editable in production. Everything else saves to the filesystem in DEV via `POST /api/map-edit/file/:type/:filename`. `g-301--playground`'s hull and doors were drawn by hand, and its node NAMES are its tags. Also how a World catches up: `genAssetsJson` in the dev server, the layout cache, and an edit applied in one commit (`LayoutSync`, `roomSlots.upload`, decor's `rebuildStatic`). |
| Symbol generation | `docs/symbol-generation.md` | A symbol's JSON can be written from its png, saved through `POST /api/map-edit/file/symbol/{key}.json`, then checked by its thumbnail. An obstacle polygon takes in its drawn border, with no more points than its curves need. Also covers placing symbols in a hull symbol, the walls and doors it needs of its own, how to remove one, and how the assets files break. |
| Memory | `docs/memory.md` | A `TexArray` can hold its pixels three times over (GPU, CPU mirror, 2D canvas), so memory is mostly how many layers each has. The floor and ceiling are a layer per geomorph KEY. A `gpu` array has no mirror. `three` is patched so updating one layer rebuilds that layer's mipmaps alone. |
| Deploys and stale tabs | `docs/deploys.md` | A tab can outlive its deploy. Production keeps superseded hashed assets for 30 deploys (`assetHistoryPlugin`, whose `/asset-history.json` also logs each deploy's ui chunk paths and sizes), and `NewVersionToast` offers a reload. Ui chunk names stay put unless their code changed. Keep them so: nothing a ui imports may value-import `@npc-cli/ui-registry` or another ui package's root (use a subpath, e.g. `/schemas`). `stableEntryPlugin` keeps chunks from importing the entry. |
| Page load | `docs/page-load-perf.md` | A first visit has a cold GPU: anything that waits on it synchronously blocks the main thread. So nothing at boot reads a canvas back (`TexArray`'s `gpu` option), resizes a WebGL canvas (a tty is made at its fitted size, `fitOf`) or makes the first tap compile the pick pass (`warmPipelines`). Until booted, three creates pipelines off the GPU's frame thread (`deferPipelines`), each part of the World appearing once its own are ready. Hiding the World until warmed made a phone's boot look worse. Umami's script is `async`. Also how to measure it: Lighthouse, and a trace with the Metal shader cache cleared, Chrome's own painting warmed first. |
| Frame cost and faded rooms | `docs/frame-cost.md` | The work done each frame per npc, kept down. In `sight`, in faded rooms an npc dissolves with their room (the ghost's dither, `bayer4`), gun and lungs too. In `sense` they and their guns stay, drawn black (`fx.keepInDark`). Once dark in `sight`, `npc.hidden` (by `fx.hiddenFrom`, worked out as its fade starts, set in `syncNpcRoomSlots`) stops their mesh being drawn and skips what is only for show, e.g. the left hand's grip. Never what play reads: the mixer (footsteps), the gun, draw-in rays, the head (sight). Per-frame work is made cheap, not polled: update the skeleton once, read `matrixWorld`s after (`rotationOf`). |
| Plants | `docs/plants.md` | `extra--025--plant seed=N` places a potted plant. `<Plants>` draws them all in one instanced mesh, each leaf shaped in the shader by the seed, and kept from spreading over the navmesh (`reachesOf`). Every pot shares one sprite. |
| Spots | `docs/spots.md` | Places an npc might stand, per geomorph key (`public/spot/{gmKey}.json`, committed): along walls, at corners, by doors, doables and low cover. Each has its depth at 16 angles, the spots it sees, its region's `rim` (within which `always` holds for an npc), and what is near. `gen-spots` makes them in Node from a navcat navmesh, judging pairs across threads (`createSightPool`), run by the dev server whenever a `layout/{gmKey}.json` changes. The Decorator's **spots** layer shows them, and a press on one shows what it sees. |
| SkipNet | `docs/skip-net.md` | The intranet holding SCPs. The panel `packages/ui/skip-net` is a classic desktop aligned with one World (`meta.worldKey`): windows on a scrolling `react-grid-layout` grid, overlapping freely, with title bars to drag, windowshade and a grow box, a floating toolbar, dragged along its edge (Show All Windows, Show Desktop, Clear), and desktop icons, in light or dark greys (`mac-*` tokens). A narrow panel stacks them as an accordion. A window shows the files folder (video, npc or scp, from a favourites bar), an article (`src/articles/{folder}/*.mdx`, lazy, its sh fences runnable in a session, its World's first tty unless picked, a `<Video>` loaded on click), the chat (a giscus thread per article, or general), or an item jsh mounted on the World (`w.skipNet.add`), e.g. **protocols**, a tab each for `sidestep`, `separate`, `dodgem` and `trauma` whilst on. |
| Autorun | `docs/autorun.md` | jsh a World runs as it loads, if its **autorun** switch is on (by default): SkipNet commands marked `# @bootable`, toggled on, or `# @bootable @default` on by default (`=mobile` or `=desktop` for one alone, via `virtual:skip-net-autorun`). Each runs in the background in its window's tty, else the World's lowest-numbered, held by the World's pause group until it plays. `packages/ui/autorun-world-jsh` holds the store, runner and `PausedPill`, which the app forwards into `WorldView` (`WorldPausedPillContext`). A World remount reboots: in ttys running a `WORLD` process (a ptag every jsh/world process has), kill those jobs and the foreground one, re-run the profile, then autorun. The pill's chevron shows the switch, the list and reboot. |
| Acts | `docs/acts.md` | jsh `act {count,face,hide,avoid,park,pad,patrol,nudge,follow,push,deck,scare,pull,touch,kill,revive,stand,attack,as,mimic,enter,exit} <npc> …` plays npc behaviours on the spots about them by hand, on game time until done or killed. Who sees whom is jsh `seen`, and `sense` follows it (`docs/perception.md`). Parked and padded npcs are jsh state, per map, in `/shared/map/{mapKey}/pred` (`pred.ts`). |
| Speech | `docs/speech.md` | The speech history (`WorldSpeech`, `w.speech`) and the bubbles over heads (`NpcBubbles`). jsh `think as:rob "…"` shows a thought in both, which no one hears. Conversations are made on the fly by jsh `ask`, `tell`, `bye` and `reply` (`comms.ts`): `with:` speaks to `npc:`, either the player unless given. Each emits a `talk-*` event, and listeners decide what follows. A talk is a thread's last ask and its open replies (`w.speech.talks`). A reply's needs are keys tested only when pressed: the World emits `talk-choose`, and jsh `comms` replies or refuses (a shake, failed pips flash red). Unanswered within 1s, it fails. Long lines page in the bubble over their head (`NpcBubbles`), each word lit as said, the rest faint (`utteranceOf`). A line is heard 3 words at a time by those in earshot (8m, open doors) as each chunk starts. The player sees a missed chunk as "…", with **say again?** (`speech-repeat`, which `comms` answers). Lines to or from the player always get through, over comms when out of earshot, and only their bubbles stay in view. A speaker's head moves whilst the words are said, and in earshot they turn to whom they address and gesture (`talk_left`). `via:` says a line through wall speakers too (`meta.speaker`, `components/speakers.ts`). |
| Graphs | `docs/graphs.md` | A directed multigraph on one map with free-form meta, read as its symmetric closure if `undirected`, one JSON each in `scenario/graph/{slug}.json` (`GraphEntrySchema`), saved in DEV through `/api/scenario` (`vite-plugin-scenario`) and bundled as `virtual:scenario`. A node may stand on a spot. Made and edited in the Decorator's graph tab, or by jsh `graph save`. jsh behaviours read them through `graphs` (`jsh/world/graph.ts`), e.g. `act patrol {slug} npcs:$( [] guard-{0..1} ) watch:rob`, which walks `closedWalk` and emits `guard-spotted`. Route strategies are jsh code. |
| Perception | `docs/perception.md` | Spot and sight queries (`spotQuery`) are answered on the nav worker, beside the plan ops. `worker.main.ts` sets it up per map with what blocks sight, and tells it of doors as they change. `worker/handle-perception.ts` and `worker/spots.ts` answer: from the static lists where they settle it (rooms in view, never, always), casting lines only for the rest. **spots** in the player bar's options menu shows them in the World, coloured by sight (jsh `spots show`). `sense --debug b with:a` says and draws why. `aim`, `point` and `watch` follow only whilst in sight, one batch for all (`inSight`). |
| Jsh jobs | `docs/jsh-jobs.md` | A tty's jobs show in a panel beside it, toggled by **jobs** at the tty's top right, above its menu, and dragged by its grip button to an edge's centre, which shows its destination rect. A sash resizes it. `jobs.{shown,at,size}` is saved in the Jsh's meta. Only CSS moves the panel, so the tty never remounts. |
| MCP server | `docs/mcp.md` | See [MCP server](#mcp-server). |
| Development | `docs/development.md` | Quick start, layout, scripts, hooks and the docs list. `README.md` is generated from the About modal's `about.mdx` by `pnpm sync-readme` (and the pre-commit hook), so edit that instead. |
| Preview checks | `docs/preview-checks.md` | Checking a change in the browser, and the log of checks run. A production preview in a visible Chrome, never headless, driven by typing into the app's own jsh terminal one step at a time, pausing for "next". Players are moved, not spawned. |

## Renderer

Three.js WebGPU renderer (`three/webgpu`) with TSL node materials throughout. Use TSL imports (`three/tsl`) for shader nodes, not GLSL strings.

## Player input

- **Every input acts through `w.e.act`** on the player's npc, once interpreted, so lockstep can record it (`JshCli.NpcAction`). Gaze mode and the arrow-key lock are bindings giving them looks. Per-tick input (move keys, the pointer) is read once a tick into `w.player.input` (`syncInput`). A new control goes through both. See `docs/lockstep.md`.
- **Walking.** The w, a, s and d keys head as seen, snapped onto a world axis within 20°. See WASD heading in `docs/camera.md`.
  - The heading is kept whilst a move key is held. A fresh press of another takes it again from the view.
  - A held key stays held whilst another ui is clicked, and back in the World: its key-up is heard on the window. Leaving the window lets go of every key.
  - Whilst `wasd_delta` runs, a held key turns the view to within 20° of the nearest axis, and the w-key snaps onto it there. So where the w-key heads depends on the view alone.
  - A step towards someone close in front turns to pass them, at most 35°, so held keys carry the player round them and heads never meet. A walk to a clicked point bends round them too. Any npc may heed, by default the player alone (jsh `dodgem heed`). See Heed in `docs/dodgem.md`.
- **Crouching.** `c` crouches the player (`anim.requestCrouch`): standing, a half crouch. Crouched, a tap stands them, and a long press (its key repeat) crawls, else they shake their head where there is no room (`crouchKey`). Crawling, a tap rises into a full crouch, a long press a half one. Touch has no way yet.
  - Crouched they move slowly in that crouch's gaits, strafing too. Half crouched, a run goes straight ahead (`crouch_half_run`), never strafing. Fully crouched they never run. Half crouched they stride, sneaking only to shuffle, sidestep or when a move asks (`sneak`). Someone or a wall close ahead drops them to a full crouch (jsh `dodgem`, `lowerNearWalls`).
- **Strafing.** A double tap of Shift toggles it (`toggleStrafe`), whatever else is held, a raised gun too. Whilst on they keep their facing, so WASD strafes (`w.player.strafe`, `keepAim` in `aimAtPointer`). Standing only, never over another's aim. A raised gun alone never strafes them, but a lock-on or held aim does. A strafe that ends mid-move (Shift twice, a locked-on gun lowered) goes on until the move keys change, or until they stop once all are let go (`strafeLatch`), rather than turning them to walk off. See `docs/npc-strafe.md`.
- **Running.** An npc runs whilst `anim.hurry`. Strafing, they walk, and run again once it stops.
  - A move's `fast` sets it either way for that move alone (`--fast`, `fast:false`). A plain move, or coming to rest, gives back their own pace (`setHurry`, e.g. the player's run).
  - A double tap of the w, a, s or d key runs (`w.player.setTapRun`), until those keys are let go or cancel out (`syncRun`).
- **Targeting.** A raised phaser targets whoever its line crosses (`w.npcFocus.target`). Its height is the muzzle's, so stand or crouch. A red dot marks where a shot would end, pulsing on whom it meets. Raised, stood or half crouched, the left hand steadies it unless psi or an item takes it, or `w.guns.steady(npcKey, false)`. A long press of `q` aims, until another: the view extends along the muzzle's line to the first wall or door (a far look). Raised, Space fires at once. So a click whilst aiming still picks, e.g. the floor or a switch. Touch has no way to fire yet. Lowered, Space does nothing, and a long press of `q` is a far look alone. Raised, a long press of `e` never lowers the gun: it lets go of any lock, an aim held (e.g. jsh `aim`) or an arrow key's. A tap lowers it, on release. See `docs/combat.md`.
- **Weapon slots.** `1` to `9` (by `e.code`) put that gun in hand, at once if one is there, as raised as it was, keeping any lock (`chooseGun`, `w.guns.choose`). See Weapon slots in `docs/inventory.md`.
- **Keyboard focus.** Tab on the World goes to the hud-toasts, Shift+Tab to the World menu (`docs/inventory.md`). A focused control keeps arrows, Enter, Space and Escape (`w.view.isControlKey`); letters still reach the World.
- **Closing the page.** Ctrl or cmd with the w-key closes it. So a close within `closeConfirmMs` of a key pressed over the World has the browser ask first (`beforeunload`, in `setupDom`). A reload doesn't ask.
- **Turning the player.**
  - A **look**: on touch, a two-finger tap (`w.player.onTouch`). `w.player.lookTowards` takes the floor point under the fingers' midpoint as `lookAt`.
  - `aimAtPointer` faces them to it for `lookHoldMs`, as gaze mode does the pointer. `LookMark` marks it with a cross, unless a finger drags it whilst following.
  - On a desktop, a look is a right click that picks something, but not an npc, a spot or a doable (`w.player.lookAtPick`). Sat, anything but an npc. The exception is a pick of the player themself, which is what a trackpad's two-finger tap is.
  - A long press of `f` turns on **follow.aim** (gaze mode, `w.player.gaze`, `followAim`), following too, and once on unlocks any arrow lock: they face the pointer, so a move strafes. A tap of `f` toggles following, but follow.aim goes back to followed. Ending following ends follow.aim. The follow hud-toast says "free", "followed" or "follow.aim", whose x leaves them followed. The cursor is a crosshair. A camera drag leaves their facing be.
    - It gives way whilst they handle an item, turn of their own accord or fade onto a seat (from `npc-pre-do`, not off one), and `gazeYieldSecs` after. Its hud-toast greys meanwhile.
  - Raised, the phaser's muzzle line passes through the point looked at, not their middle (`w.guns.bearingFor`).
  - Sat, they look over a shoulder at most, `sitLookMaxRad` (120°) off their facing. A tap further behind looks that far round, but the pointer steering there is ignored. Armed beside a corpse sat up, they turn at most `sitBesideRad` (60°) towards it, so the gun never crosses it (`clampBeside`).
  - The arrow keys look as the w, a, s and d keys head, onto the nearest world axis (`lookTurnByCode`, `w.player.lookAlong`). Two held look diagonally between them (`w.player.lookCodes`). Let go within `lookLetGoMs` of each other, the diagonal stays. A look lasts whilst its key is held, then `lookHoldMs`, with no cross and their look's reach kept. Raised, the body faces it exactly, not the muzzle's line. In follow.aim, a press locks their facing that way instead, overriding the pointer (`w.player.aimLock`, `lockAim`), two held a diagonal. A long press of `f` unlocks, as does leaving follow.aim. The "follow.aim" hud-toast shows its arrow before its x. Locked, the cursor is four arrows (`syncLockCursor`).
  - A long press of `q` (`longPressMs`) looks as far as sight goes along their facing (`setFarLook`), extending their frontier, recast as they turn or walk. Raised, the same look runs along the muzzle's line. It overrides any look whilst on. In gaze mode it casts along the pointer instead, and gaze mode stays on. The bar says "focal max". Another long press ends it, focusing 1.5m ahead (`farEndMetres`). A tap of `q` toggles psi instead.
  - A look caps their frontier at its distance (`w.player.look`). A tap or right-click sets it until another. It starts at 1.5m (`lookBase`, kept per World). In follow.aim, it is held at 1m (`followAimMetres`), unless a far look is on. See Following the player in `docs/camera.md`.

## Workers

See `docs/workers.md`.

- Under `packages/ui/world/src/worker/`: `physics.worker.ts` (rapier, `w.physics`) and `nav.worker.ts` (navmesh generation, room graph, raycasts on a `SegGrid`, `w.navWorker`). See `docs/workers.md`.
- The physics worker also says who stands in a box in front of an npc, each tick (`w.physics.boxHits`, `w.npc.whoStandsInBox`), for those jsh `dodgem` gives boxes (`w.npc.boxes`). A leaning skin draws up, a half crouch drops to full, and one who heeds, e.g. the player, walks round them. Never search nearby npcs by hand for these.
- The nav worker runs as two copies: `bulk` (navmesh, `park`, `pad`, `hide`...) and `fast` (rays, `sees`, quick queries). Post with `w.navWorker.post(msg, role?)`, never to a `Worker` directly.
- jsh's `jsh.worker.ts` in `packages/cli` wraps the nav one with jsh's plan ops (`park`, `pad`…), sent from `plan.main.ts`.
- The same worker holds spots and sight, asked from `perception.main.ts`: see `docs/perception.md`. Every jsh request goes through `worker.main.ts`.

## Which room an npc is in

`w.npc.npcToRoom`, changed by `enter-room` (`use-world-events`).

- A walker's room changes as they cross a door's centre LINE, not as their body leaves its "inside" sensor.
- `trackDoorway` notes the door on the sensor's `enter-collider`: its line, and the room to each side. A hull door's far room is the next geomorph's.
- `syncDoorways`, each tick, reads off the side they stand on (`w.e.insideDoorways`).
- The sensor's exit still fires its own `enter-room`, usually `reEntered`.
- A spawn sets the room itself.

## jsh commands

**Modules**
- Exports of `packages/cli/src/jsh/world/{act,audio,comms,core,demo,debug,decor,dodgem,graph,pred,sidestep,spot}.ts` become shell commands, and hot-reload. `modules.js` lists them.
- The default profile sources them all through `/etc/jsh-default.sh` (`world/jsh-default.sh`). A new module goes in both.
- Shell files reach `/etc` as exports of `scripts.js`, named `fooBarSh` for `/etc/foo-bar.sh`: `sources.ts` drops the `Sh` and kebab-cases the rest.
- An exported *function* becomes a command. Export an object to keep helpers out of the shell (see `parked` in `pred.ts`).
- The `*_mcp.ts` ones are Claude's, written through the [MCP server](#mcp-server).
- A later-sourced module may shadow an earlier one's command, never a builtin. Builtins win.
- A subfolder's modules are helpers, not commands, e.g. `world/scp/`, which `act.ts` imports.

**Only `packages/cli/src/jsh/world` knows of the World.** The shell (`packages/cli/src/shell`: builtins, `api`, sessions) and `packages/cli/src/jsh`'s own modules, e.g. `util.js`, must not import or mention it.

**Only `packages/cli/src/jsh/world` imports `@npc-cli/ui__world`**, values included. A constant only jsh uses lives there instead, e.g. `standConfig` in `act.ts`.

**The World never grows with an SCP.** It holds only World-grounded behaviours, e.g. walking up, gliding, pairing, pulling, morphing, exported for jsh as `@npc-cli/ui__world/actions`. An SCP's attack is a jsh module in `jsh/world/scp/`, with its own tuning (`docs/scp-attacks.md`).

**`api` methods are bound to `{ meta, node }` alone** (`provideProcessCtxt` in `shell/command.ts`).
- So inside `processApi`, `this` is not the api. `this.setPtags(…)` from another method is undefined at runtime, though it typechecks.
- Share logic via a `CmdService` method taking `meta`, e.g. `cmdService.setPtags(this.meta, …)`.

**Never spread a command's context** (`ct`, `JshCli.RunArg`).
- It is a Proxy (`provideProcessCtxt`): `api`, `args` and `w` exist only through its `get` trap.
- So `{ ...ct }` keeps only `etc`, `home`, `lib` and `shared`, and `api` is then `undefined`.
- Pass what is needed by name, e.g. `plan({ api: ct.api, w: ct.w, op })`.

**A long-running command must support kill**, or ctrl-c does nothing and only a page reload ends it.
- Register `const handlers = api.handleStatus({ cleanup })`, and have `cleanup` end the loop: unsubscribe, or resolve a promise the loop is racing.
- Never `await` something a kill cannot interrupt. `w.npc.nextTick()` never resolves whilst the World is paused, so race it: `Promise.race([w.npc.nextTick(), killed])`.
- On the way out, `handlers.dispose()`, then `throw api.getKillError()`.
- A wait on World state, e.g. until a flag clears, runs as a `Task` the command keeps: see `docs/tasks.md`.
- Examples: `events` in `core.ts` (async iterable) and `demo_corners` in `demo.ts` (frame callback).

**`pose` and `look` never track.** Each turns them once, to where its `at:` stands. `aim at:` tracks: the phaser, else `with:hand` points (alias `point`). `watch kate with:rob` keeps facing her, `via:head` the head alone. Each tracker holds on where its target was last seen whilst out of sight. A held arm draws in near others (`avoid`), as it must never be walked through. `sense` reports who senses whom, and moves no one.

**Args are parsed uniformly**: `api.jsArg(args, alias)`, then bare words from its result via `getFirstUnknownNaked` / `getUnknownNakeds` (`core.ts`). Never filter `args` by hand.

**A list argument is read by `listOf`** (`@npc-cli/util/legacy/generic`): `to:kate,rob`, `to:"kate rob"` or `to:'["kate","rob"]'`. An unquoted `$( … )` splits into words, as in bash, so a command also takes loose npc keys, e.g. `give phaser to:$( echo medic-{0..5} )`.

**An error ends its process**, as bash's `set -e`, so the statements after it never run. `set +e` lets it run on, `$?` holding the code. Subprocesses inherit it (`process.errexit`).

**Error messages are plain text**, never `ansi`: the shell colours them all (`shell/error-message.ts`).
- It picks out `` `code` ``, `"quoted"`, `<blank>`, `{a,b}`, `a | b`, `one of: a, b`, `--flag` and `key:value`, so write them so.
- A setting refused throws `settingError` (`jsh/world/settings.ts`), which lists what may be given, a line each.

**`wasd_delta` stays pure.** It only turns held keys into points, with meta, for `move` to act on. Anything done to the npc, e.g. heeding walls, goes in `move`, as functions it calls (`heedWalls` in `core.ts`). Another module turns a step through `w.e.keyedStep`, e.g. `dodgem`, never by `core` importing it.

**Watching every tick needs no process.** `w.e.addKeyedTick(key, tick)` runs after each npc tick, so only whilst unpaused. `w.e.keyedTick.delete(key)` stops it. See `sidestep.ts`.
- Keep its state on the tick, not in a module variable. A hot reload keeps the tick but makes the module's variables afresh. See Hot reloads in `docs/sidestep.md`.

**Pausing**: see `docs/jsh-pause.md`.

## MCP server

`scripts/src/mcp/server.ts` (in `.mcp.json`) drives the `pnpm dev` page over CDP, through `window.__devMcp` (`packages/app/src/dev-mcp-hooks.ts`). It covers jsh lines in a tty, their output, pointer presses on the World, the console and screenshots. See `docs/mcp.md`.

- Use `tty-1` alone, never more ttys, debug processes included.
- Before a query spawns or moves npcs, count down: `await __devMcp.getState().countdown(3, "spawning kate, rob")`. It throws if the user acts meanwhile: wait, then try again.
- To re-run a shot, respawn the npc where it began, then shoot, in one line: `spawn npc-0 at:'{…seat point and meta…}'; shoot rob at:npc-0`. Respawning revives at once, unlike `revive` and a walk back.
- Place npcs as play would. `w.npc.spawn` skips a room's `max-walkers`, so check `w.e.admitWalker(grKey, npcKey, false)` first, and put them outside a full room. Else results are wrong.
- **Every test must be visible to the user.** Test in the player's room, moving the player there if need be. Never light rooms by hand (`w.e.setRoomLit`): it goes stale.
  - Before EVERY run, check the npcs are on screen (`shot`): the player or camera may have moved since staging.
- Prototype in a tty. Keep what is reusable as exports of `packages/cli/src/jsh/world/*_mcp.ts`.
- Separately, `web-mcp-tools.ts` offers the ttys to a browser agent through WebMCP, once switched on in the main menu (`docs/mcp.md`, WebMCP).
- Whilst Claude drives it, a banner at the top of the page says "mcp testing".
  - Give `jsh`, `query` and `click` a `say`: one short line under it, your current thinking or next step, e.g. "standing pull: does rob's grip meet kate's arm?". Renew it as the plan changes.
- Unpause the World freely, without asking, e.g. before a test moves or turns anyone. Re-pause it after if it was paused.
  - Check `w.disabled` before EVERY run, a `lockstep replay` included. The user often pauses between runs.
- Test it yourself rather than asking the user to repro, and say what you are thinking as you go.
- Debugging `sidestep` or `separate`, hand the user a repeatable example: a `lockstep record` they can `lockstep play`.
  - Say what is staged by hand, the npcs' start places and moves, and what to watch for.
  - Make the case arise as in play, e.g. a bend from `sidestep bend:corner`, not `w.e.redirect` called directly.
- A result ending `[user input since last call: …]` means the user is using the page. Wait a few seconds and call again, at most twice: once a result has none, carry on, re-reading any state the test relies on first. Still busy after that, stop and ask.
- If state seems off mid-test, ask whether they interacted before calling it a bug.

**Before EVERY call, write its input as a code fence**: the `jsh` line as `sh`, the `query` function as `js`, else its arguments. That message is the fence ALONE, with no other text. The VS Code extension shows a call's result but not its input, and it drops a fence that follows prose.

## Full page reloads

A reload loses the user's place, e.g. a test they paused, a menu they opened or a pose held. Avoid one.

- **Never import or fetch a module's URL from an MCP query**, not even with a query string of its own (`?t=…`).
  - The dev server keeps it as a module no one imports. Each later edit to that file then reloads the page.
  - A page reload does not clear it: only a `pnpm dev` restart does.
- **Call World code through `w` instead.** A dry run goes through a DEV helper on a World object, e.g. `w.debug.falls.fit`.
  - Or test by play, recording an instance method by wrapping it. The wrapper calls `Object.getPrototypeOf(this)`, so hot updates still reach it.
- **An edit that reloads the page for no clear reason**: look first for such a query. Else ask the user to restart `pnpm dev`, which clears a stale module graph.
- What the dev server never sees without a restart is under Working rules, e.g. a Vite plugin's edits.

## Gotchas

**TSL shaders**
- **`positionLocal` is the raw geometry attribute.** For `BoxGeometry(1,1,1)` it is `[-0.5, 0.5]`, even after `geo.translate(0.5, 0.5, 0.5)`. Don't use it with `step()` assuming `[0,1]`. Use `uv()` for per-face detection on a box.
- **Edge/seam detection on boxes**: `uv()` gives `[0,1]` per face reliably.
  - Pre-compute physically-sized UV fractions as `seamPhysical / faceDimension`.
  - Tile N sub-panels with `uvCoord.x.mul(cols).fract()`, then detect seams with `step(seamW, subU).add(step(subU, seamW).clamp(0,1))`.
- **`DerivedGmsData.findRoomIdContaining`** throws `"Value is not of type 'long'"` on NaN or Infinity, e.g. from a divide-by-zero in a normal. Prefer a polygon ray-cast on `gm.rooms` (`gm.rooms.some(r => pointInPoly(px, py, r.outline))`), or rely on `meta.hull` filtering.
- **TS2590, "too complex to represent".** TSL types sit near tsc's limit, and pass or fail by the order files are checked in. So a fix at one line often moves the error to the next.
  - Name the node type rather than have it inferred: `varyingAs<"vec3">(node, name)` and `selectAs<"vec4">(cond, a, b)` (`service/tsl.ts`). Use them for a shader's every `varying`, not just the line reported.
  - Check with `pnpm types --force`: a plain `pnpm types` may reuse a stale build.

**TS2883, "inferred type cannot be named"**
- An exported arrow `const` taking e.g. `JshCli.Npc` fails `pnpm types`. Its whole type is inferred, and the alias resolves to a path no package `exports`.
- Export a `function` instead. Its parameter types are kept as written.

**Scripts importing the World**
- A script in `scripts/` imports World code by a package subpath, e.g. `@npc-cli/ui__world/gun-icon`, added to `exports` in its `package.json`. A relative path into `packages/ui/world/src` is TS6307: the file is not in the scripts project.

**three's mixer skips an unchanged value**
- An action rewrites a bone only when its value differs from what the mixer last wrote. A still limb's is written once.
- So code writing bones after the mixer puts back what it wrote before the next tick, else the bone keeps it. E.g. `turn.written` in `npc-animation`, `putBack` in `npc-morph`.

**`w.view.forceUpdate` runs a tick**
- It runs `w.npc.onTick` and `w.e.postNpcTick`, keyed ticks included, then renders.
- So never call it from code a tick or World event sets off, even on a microtask. The tick raises events, which call it again, and the page freezes. Ask for a frame with `w.r3f?.invalidate()` instead.
- It also costs a whole frame. To show a change whilst paused, run just what draws it, then invalidate, e.g. `setRing` runs `w.rings.onTick()`.
- To find a freeze like this, call the MCP `stack` tool a few times (`docs/mcp.md`).

**`wallSegs` and panel placement**
- `wallSegs` are in **local geomorph space**, like `gm.rooms` and `gm.bounds`. Apply the instance `transform` before any world-space comparison.
- A near-door endpoint check is too aggressive. Wall segments share endpoints with door segments, so `u.distanceTo(da) < threshold` excludes every wall next to a door. Use midpoint-to-segment distance instead: `distToSeg(mx, mz, da.x, da.y, db.x, db.y)`.
- Panel slot count: `Math.floor(availLen / slotWidth)` needs a trailing gap, so it gives 0 for a short segment that fits 1 panel. Use `availLen >= panelWidth ? Math.floor((availLen - panelWidth) / slotWidth) + 1 : 0`.
