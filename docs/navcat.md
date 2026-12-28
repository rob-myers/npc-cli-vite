# Navcat

The navmesh uses `navcat`, a recast/detour JS port. Npcs' agents live in a `crowd`, stepped each tick in `NPCs`' `onTick`. `navcat` is patched: see [The patch](#the-patch).

## Agents

- **To teleport an agent**, set `agent.position` **before** calling `requestMoveTarget`. Otherwise path-finding starts from the old poly, and the agent walks through walls instead of snapping to the destination.
- **An npc's poly** is `agent.corridor.path[0]`, which the crowd keeps under their feet. Read `npc.nodeRef` rather than `getClosestPoly(npc.position)`.
- The first corner's `nodeRef` is the poly *after* it, not the current one.
- **`agent.boundary` is always empty.** See [The patch](#the-patch), 2, for how to find the walls near an npc.

## Agent radius

An npc's agent radius is `npc.agentRadius`: `npcDims.agentRadius` (0.2m), times their skin's `agentRadius` meta (`docs/skins.md`), e.g. `scp-1000`'s `1.5`.

- It is capped at half `collisionQueryRange` (0.7m). The crowd only parts agents it finds as neighbours, within that range centre to centre, so any two must be neighbours before they touch.
- Separation goes by distance alone. Only collision uses the radii, pushing two apart to their sum.
- Door areas and the physics body stay sized for the usual radius, as a big body is no wider.
- Arrival slows within twice an agent's radius, so a bigger one eases in from further out.

## Short moves

A short move shuffles. From rest, a move within `dist.shuffleTarget` (0.25m, Manhattan), not backing away, shuffles rather than walks. It is the walk's gait, chosen by `setOff` (`isShuffle` in `npc-walk.ts`), never asked for.

- It plays the four `shuffle_step` clips, blended by heading as a strafe's are (`docs/npc-strafe.md`), not the turn's `shuffle`, keeping their facing. So it skips the opening turn.
- Walking up to a doable never shuffles: that short, it is a strafing `exact` walk, quicker (`moveOntoDoable`). From the floor, they first turn the way they will face on it.
- It lands within `arriveMin`, where a walk stops short.
- It is slow (`maxSpeed.shuffle`, 0.25m/s). Further, a strafing `exact` walk keeps their facing and lands as well (`docs/npc-moves.md`, Exact).

## Navpaths overlay

The paths navcat planned, drawn over the World: each moving agent's corners, and the picks and moves still to come.

### Turning it on

**navpaths** in the player bar's options menu (`PlayerMenu`, `WorldHud`) turns it on or off, saved per World
(`navpathsShown`). On, it draws whether the World is paused or playing.

### What it draws

`Navpaths` (`components/Navpaths.tsx`, `w.debug.navpaths`) is mounted by `Debug`. It has no mesh of its own. It draws
through Debug's polylines (`w.debug.setPolylines`) and text labels (`w.labels`):

- **Corners:** each moving agent's, in blue, from where they stand. An agent is moving whilst its target is more
  than `stillDist` from it. A seated npc has no agent, so none. Whilst on, it keeps the npcs a move was asked of
  (`planned`), from `started-moving` until `stopped-moving`. Whilst paused, its poll adds those with a move pending. A move whose destination has `meta.wasd`, as `wasd_delta` sends, is never
  added: its path is tiny and renewed each step, so it would only flicker.
- **Marks:** a small amber disc on the floor, labelled, e.g. `pick 2` or `rob 3`.
- **Destinations:** a moving agent no mark names gets one at its target, labelled by its npcKey.

### What it costs

- **Off:** nothing per frame. No interval, subscription or frame callback runs, and `sync` returns at once. Turned on
  mid-walk, an npc shows from their next move. Marks are
  still kept, a Map write per pick or leg, so turning it on mid-move shows them.
- **On:** `sync` writes the polylines each time, as they are cheap. It redraws the labels only when they change, as
  each redraw of `w.labels` costs a frame.
- **Playing:** `NavpathsLive`, mounted only whilst on, syncs each frame, so the corners keep up with a walk.
  Nothing renders through React. `w.labels` then asks for a frame rather than running a whole one.
- **Paused:** a pause holds the frames, so it syncs every `pausedSyncMs`, and at once on a pause or a play. A path
  asked for whilst paused has no corners until the crowd updates, so it runs a crowd update of no time
  (`refreshCorners`). That plans the path but moves no one, as a paused `w.view.forceUpdate` does.

### Marks from jsh

Marks are kept by group (`w.debug.navpaths.marks`), a process group `{sessionKey}:{pgid}`. So `pick` and `move` in
one command share their marks. `marksOf` in `jsh/world/core.ts` adds, replaces and clears them:

- **`pick`** marks each point it yields, `pick 1`, `pick 2`... They are cleared once its process group ends
  (`api.onGroupEnd`), so a `pick 3` left alone at the prompt clears too.
- **`move`** replaces its group's marks with its points still to come, labelled by npcKey: numbered if more than
  one, e.g. `move rob to:$( pick 3 )` relabels `pick 1`... as `rob 1`... A mark goes once its move settles, unless
  replaced since, and all go when `move` ends, however it ends.
- `pick | move rob` shows the latest pick as `rob`. A point with `meta.wasd` is not marked: `wasd_delta` tags all it
  sends so.

`api.onGroupEnd(cleanup)` runs `cleanup` once the process group ends: when its leader finishes, is killed, or, at
the prompt, when the typed command finishes (`ProcessMeta.groupCleanups`, run in `TtyShell.spawn`).

## The patch

`navcat` (the recast/detour port the crowd runs on) is patched via pnpm —
`patches/navcat@0.4.1.patch`, under `patchedDependencies` in `pnpm-workspace.yaml`. Seven changes
in `dist/blocks.js`, with types in `dist/blocks/agents/crowd.d.ts`, and one in `dist/index.js` (5).

### 1. Four corners, not three

`updateCorners` asks `findCorners` for `4`. An npc's intention (`npc.getCorners`) is
`[position, ...agent.corners]`, and three could stop short of the door about to be passed.

### 2. `boundaryQueryRange`: walls looked for less far than npcs

Navcat gathers neighbours and wall segments within one `collisionQueryRange`. Walls found far out
slow a walker for a goal beside one; a long range for npcs is what lets them plan round each other.
The optional agent param is used by `updateLocalBoundaries` in place of `collisionQueryRange`, for
the gather and its re-gather threshold. `getAgentParams` sets both; `devHotReload` re-applies them.

It is `0` (`crowdConfig`): the navmesh is already cut back from walls by a body's width, so avoidance takes
no walls, else a narrow strip of navmesh slows a walker as if they touched one.

So `agent.boundary.segments` is always empty. Code wanting the walls near an npc gathers them itself,
as the crowd would: `findLocalNeighbourhood` from their poly (`npc.nodeRef`), then
`getPolyWallSegments` on each poly found, kept within range. Two places do:

- `queryBoundary` in `plan.worker.ts`, for `park`. `debug_boundary npc:rob` draws what it finds.
- `wallNear` in `sidestep.ts`, so a collapsed npc keeps to a wall.

### 3. A corner given up stays given up

Each tick an agent steers at the first corner of its corridor. Navcat gives a corner up only
whilst the agent is within `MIN_TARGET_DIST` (1 cm) of it, tested afresh every tick. The patch
remembers, per agent, the corner steered at (`cornerTracked`) and the nearest they have been to
it (`cornerNearestSqr`); once that nearest is within *reach* the corner goes, and since a nearest
only falls, it never comes back. Both reset when the first corner moves elsewhere, and on a new
move (`requestMoveTarget`): the give-up is keyed by the corner's *position*, so without that a later
move whose first corner is the same point — say they were pushed back past it by an idle npc — drops
it at once, and they steer straight at the next corner, through the wall. The destination and
off-mesh corners are never given up.

Three cases, all seen as an npc rocking back and forth, the corner popping in and out in
`demo_corners`:

- **A hairpin.** The corner beyond lies behind them. Giving the first corner up turns them
  round, which carries them back out of the 1 cm, which hands it back. *Rule: given up for good.*
- **A skimmed corner.** Pressed against an idle npc (§4) they slide along its body, passing a
  corner a few centimetres off rather than over it — never within 1 cm, so steering swings
  round for it once they are past. *Rule: reach is half the agent's radius.*
- **A corner beside an idle npc.** Corners are navmesh vertices, and an npc left standing —
  parked along the boundary, or padded out in a room — may be within two radii of one. Their
  body then keeps a walker from coming even half a radius from it; they pass, swing back, and
  re-pass it for ever. *Rule: beside a near-still neighbour, reach grows by the nearest their body allows —
  `agent.radius + nei.radius - distance(neighbour, corner)`.*

The neighbours are only looked at with the corner under three radii off, and by squared
distances, so on most ticks the rule costs one comparison.

### 4. Pressed against an npc, the desired velocity folds onto their tangent

Avoidance scores a candidate partly by its distance from the desired velocity `dvel`. Touching an
npc with `dvel` pointing through them, every open candidate is a slide along their tangent, and a
slide differs from `dvel` more than standing still does, at any speed: they crawl, `updateStuck`
calls it still, the move is rejected. No parameter fixes it — the term is minimised at rest.

`sampleVelocityAdaptive` folds `dvel` onto the tangent of the first touched circle it points into,
at its speed; only the sampler's copy changes. The side is the lean of `dvel`, else the side bias's
(`-np`), and is kept whilst in contact (`query.foldSide`): a slide crosses lines a string-pulled
corner comes and goes over, and re-choosing each tick would turn them back at every flip. Contact
only (`0.02`): folding from wider, a corner just past their far side is folded away from for ever.

So pressed against an npc, a walker's `agent.velocity` slides round them at full speed, whilst `agent.desiredVelocity`
still points along their route, through them. Speed is then no sign of headway, nor velocity of their way.
So the gait is paced by their headway, `last.headway`, the ground covered over each `stuckWindow` since a move began,
which stuck detection also reads (`updateHeadway` in `NPCs.tsx`). Never above the speed, a squeeze past an idle npc,
or along a navmesh edge, shortens the stride instead of walking on the spot.

`agent.obstacleAvoidanceQuery.fold = false` turns the fold off for that agent. Folding round an npc whose far side
their next corner is just past, they circle them: off, they brush past. `NPCs` sets it each tick to `w.npc.fold`,
which jsh `sidestep on` sets false (`off` sets it back). Sidestep makes way itself, and a fold flipping side swung walkers about.

Against a walker the side is always their own right (`+1`). A walker is an agent with `agent.walking`,
which `startMoving` and `startShuffle` set and `startIdle` clears. Two walkers meeting head-on then
slide opposite ways and pass. By their leans alone they could pick the same way, and slide along each
other together for seconds (`separate --debug` shows it as a jam).

### 5. A path ending ON a mesh vertex keeps its END

In `dist/index.js`. `findStraightPath` appends the target last, flagged `END`. When the point before it
is the same point (the target is itself a vertex of the mesh, e.g. the mesh nearest a click just off
it), `appendVertex` merges the two, and navcat kept the earlier point's flags: no `END`. Detour copies
the flags across, and so does the patch.

Three things read that flag, so without it an npc walking to such a point crept in the last 40 cm
and ended `stuck` rather than arriving:

- `isAgentAtTarget`, which `NPCs.onTick` uses both to drop obstacle avoidance once nearly there
  (else the mesh's own edge holds them back) and to call the move arrived;
- navcat's slowing-down into the target.

`w.e.move` does its part too: a target off the mesh is aimed at the mesh nearest it, as nothing could
arrive at the point itself.

### 6. An agent's pace: `speedScale` and `glide`

In `dist/blocks.js`, two agent fields that `addAgent` sets, typed in `crowd.d.ts`.

- **`speedScale`** (`1`) scales `maxSpeed` wherever the crowd reads it: steering, `desiredSpeed`
  and the fastest velocity obstacle avoidance samples. So code setting `maxSpeed`, e.g. a
  gait or a walk-in, needs no knowledge of it. `separate`'s `slow` sets it for a follower too close.
- **`glide`** (`false`) skips `updateSteering`'s slowing within two radii of the path's end. A walk bent via a
  corner (`w.e.redirect`, `docs/npc-moves.md`) aims their agent at the corner, so they glide until sent on.

### 7. A crowdless agent: `crowdless`

In `dist/blocks.js`, an agent field (`false`) that `addAgent` sets, typed in `crowd.d.ts`. `updateNeighbours` skips any pair with a crowdless agent: it finds no neighbours, and no one finds it.

Every way the crowd parts or steers round others reads `agent.neis`: separation, obstacle avoidance, the collision push-back and a corner's reach (3). So a crowdless agent walks through others and they through it, whilst it still paths and steers along its corridor. So does `w.npc.near.beside`, which reads `neis` too.

`npc.setCrowdless` sets it, and `placeNpcAt` copies it onto each new agent, e.g. after a teleport. Outside the crowd, `whoStandsInBox` (`dodgem`), `sidestep` and `separate` leave crowdless npcs out too. jsh `act as:phantom rob` makes one.

### Editing the patch

```sh
pnpm patch navcat@0.4.1          # extracts WITH the current patch applied, prints the dir
# edit dist/blocks.js (or dist/index.js) and the .d.ts beside it, under the printed dir
pnpm patch-commit "$PWD/node_modules/.pnpm_patches/navcat@0.4.1"   # rewrites the patch, reinstalls
```

`patch-commit` changes the hash in `pnpm-lock.yaml` and navcat's path under `node_modules/.pnpm`:
restart the TypeScript server and the dev server. Delete the edit dir and any superseded
`node_modules/.pnpm/navcat@0.4.1_patch_hash=…` copy afterwards — a stale one is easily read by
mistake. `pnpm patch` refusing means an edit dir was never committed. Only `dist/` is patched;
`src/` is shipped for reference, not run.
