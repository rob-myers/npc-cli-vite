# TODO

- 🚧 extend SkipNet articles
  - ✅ support multipart articles
  - ✅ header and title styling
  - 🚧 npc-controls

- 🚧 add SCP articles
  - in similar style with link to wiki
  - 🚧 scp-173

- ❌ refine mocked psi actions
  - tell them to crouch/walk-backwards/strafe-left/right

- ✅ controls rethink:
  - free/follow/tethered via f key short/long
  - r would become reload
  - q is psi and also max-look
  - space is fire
  - point-n-shoot command, something like:
    - `pick meta.npc as:'meta.npcKey meta.part' | aim $( playerKey )`
- ✅ lockstep should support player better
- ❌ drop fast strafe?
- ✅ go through console warns
- ✅ lie look puts head back down when look behind
- ✅ icon to indicate stand/half-crouch/crouch also for mobile toggle
 - via npc contextmenu
- ❌ blue/hollow laser dot when not over someone
- ✅ fix for multiple tabs open overwriting saves
- 🚧 support basic multi-move
  - ✅ `act will kate follow:rob`
  - ✅ `act will kate follow:rob to:$( pick 1 )`
  - ✅ `act will kate follow:rob to:$( pick 2 )`
  - ✅ `pick --long | act will kate follow:rob`
  - using multi-select
- ✅ support `spawn mtf-2 scp-106 at:$( pick 2 )`
- ❌ wasd player doesn't intersect others but saw planned movement intersect heads
  - is player dynamic sensor only used by wasd?
- ❌ player has key for resetting focal length to short
- ❌ saw wasd avoidance oscillation against follower
- instability of many nearby npcs post-redirect-around-scp-1471-in-doorway-fix
- ✅ can we absorb shuffle into move?
  - ✅ sidestep return uses `exact` instead of `shuffle`
- ✅ non-tethered mode click-to-shoot command
  - ✅ `pick meta.npc as:meta | aim $( playerKey )` since meta extends `{ npcKey, bodyPart }`
  - ✅ can fire via context-menu
- ✅ tethered mode lock-on aim
  - player + tethered only
  - `pick --long --drift meta.npc as:meta | aim $( playerKey )`
- 🚧 saw `fire rob at:npc-0 part:head` fail without non-zero exit code
- partial drop shadows on chair
- when close enough to chair not to walk don't bother turning
  - also when arrive from side
- robots don't breathe, have own idle/walk/run
- drop "prev pick" toast
- player only picks up guns when standing next to them
- prevent dropping a gun in a doorway, so guns don't intersect closed doors
- toast "phaser suppressed" -> "weapon suppressed"
  - phaser's can remain suppressed when move through shield
  - other weapons aren't but are suppressed when inside shield
- 301 bridge curved surface with sink needs refined walls behind it
- clean up `Guns.tsx` (post guns-refactor PR)
  - move a shot's flight, landings, avoidable tests, doors and rooms into a module of their own, e.g. `components/gun-flight.ts`
  - keep `Guns.tsx` to arming, aiming, casting and drawing
- smg bursts: keep earlier shots flying, rather than `landAll` on relaunch
  - else hits beyond 15m land early, and earlier tracers vanish mid-flight
- ✅ `look` should support npcs in chairs or bed
- saw bad sidestep when player was strafing and scp-610 pinned it to edge of navmesh
- can fire on mobile
- SkipNet protocols ui
  - succinct tooltips
  - discard some inputs
  - try to remove some Phasers parameters

After vid:

- reproduced tty copy issue by selecting with pointer then pointerup over World
- improve hmr on edit tty related files e.g. BaseTty theme and const
  - currently the component remounts, losing all state
- sidestep responsiveness?
- experiment with WebMCP + WebMCP Tools Chrome Extension
  - https://aistudio.google.com/api-keys
- phaser of npc in unlit room also shown in sense-mode
- improve `phaser` command readability
- might be nice idea for the command `jobs` to toggle open the jobs panel in Jsh
  - this could go in jsh/util.js
- should we kill processes with ptag WORLD in tty with WORLD_KEY?
  - alternatively could provide WORLD={worldKey} and kill based on that?
- clarify that even though two npcs won't get in cupboard by default, we could add decor do=stand points to make it work
- hand-to-hand attacks?
  - grabbing
  - slashing
- `lockstep` and player?
- currently a right-angle crossing is left to navcat's avoidance
- clean up npc contextmenu

## World

### Animation and Npc

### Camera

- improve fov based on dimension

### Cleanliness

- fix precision in `assets.json`

- w.npc.npcToRoom -> w.npc.toRoom etc

- `npc.ts`: getters `navMesh` and `nodeRef` (`agent.corridor.path[0]`) instead of `this.w.nav.navMesh` / `this.w.npc.getNodeRef(agent)`
  - `docs/CLAUDE.md` already says "read `npc.nodeRef`", but it doesn't exist yet
  - getters, not stored copies: the navmesh is rebuilt on map change

- `nudge` and `demo_back_off` slide via the plan worker's `nudge` op; maybe `npc.getSlideResult` instead (check why it went via the worker)
  - ✅ demo_back_off

- NpcAnimation has too many properties

### Decor

- labels as decor point
  - ✅ already support room labels i.e. induced by decor point with label in room
  - provide example of label via dynamic decor
  - add docs/decor

### DevX

- improve hull symbol thumbnail e.g. add room outlines
- improve map thumbnail (🔔 currently blank)
- tsconfig project references with declaration output, so World is type-checked once
  - dependents re-check its sources; TSL types then hit TS2590 depending on file order
  - workaround: `ui/decorator/tsconfig.json` includes `../world/src` first
- improve hmr (avoid full page reload): packages/util/src/index.ts into individual barrels
  - e.g. for QueryClientApi

### Inventory

### Navigation

### Net

- BUG when world connected to a hidden tab
  - should probably always pause client when server paused
  - could show toast in client too
  - ensure World pauses on hide tab

### Performance

- consider pruning navcat of unused stuff

### Player

### Playground

- precompute tall obstacles by grKey (e.g. bunk beds) and avoid

- check mobile performance

### Shield

### Phaser and Psi

- psi: doppler effect?
  - arms, legs -> pain
  - head -> pacified, controlled
  - hips, stomach, chest -> stunned

### Unorganised Bugs

- BUG `watch rob with:d-5` does nothing whilst d-5 sits, presumably lying too
- BUG a lowered long gun pierces a nearby obstacle, e.g. a shotgun
  - seen at the navmesh's edge, pushing on to make more progress
  - unchecked guess: the lowered hold's obstacle checks (`swingHit`) still take the phaser's length

### Worker

### WorldSpeech

## Audio

## Blockbench

- dev scripts for `current.gltf`
  - (a) watch it, and refetch the browser's `skins-and-gltf` query on change (as `__devMcp.refetch` does)
  - (b) run gltf-transform on it to write a smaller `current.glb`: binary, `resample`, `prune`, `dedup`, maybe meshopt
    - measured: 857KB raw, 175KB gzipped; half of that is base64 and per-accessor JSON, and resampling keeps ~1/3 of the keys
    - after `gen-clip-keys`, which writes into the gltf
  - prod loads the glb; dev can load either, to test the glb
  - pre-commit hook runs (b) too, if quick enough
- robot clips: idle, walk and run, stiff and mechanical (`clips` meta on robot skins)

## Blog

- 🚧 main image improvements
  - larger World
  - 🚧 larger tty text (120%) 
  - 🚧 brighter (1x global, 0.7x npc)

## Decorator

## Inventory

- item textures and icons need an artist's eye

## HMR

- on hmr recreate tty session `move` stops working?
- hot reloading of `pick | move npc:rob` while change `move`?
  - maybe just clarify current setup vs previous "hot reloading"
- hmr `service/player-light.ts`: rebuild `w.view.playerLight` on its own hmr only
  - `reset.playerLight: true` does it on every `WorldView` hmr, rebuilding decor
  - e.g. a `playerLightEpoch` bumped via `import.meta.hot.data`, then re-apply theme uniforms, `syncWalls`, `w.update()`

## Jsh and Jobs

- Jobs: indicate stale processes after hmr

## MapEdit

- 🚧 extend existing symbols
- BUG MapEdit drafts fighting: with 2 instances open for same file

## Media

## Shell

- js in a jsArg value, e.g. `aim rob at:(Math.PI)`, is a ParseError
  - mvdan/sh: "a command can only contain words and redirects; encountered (" (`parse.ts`)
  - workaround: quote it, `aim rob at:'(Math.PI)'` — `parseJsArg` evaluates a value starting `(`

## Site

## Testing

- ask Claude for playwright test suite
