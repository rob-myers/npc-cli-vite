# Workers

Two web workers live under `packages/ui/world/src/worker/`. Each is owned by a component in
`packages/ui/world/src/components/`.

| worker | its job | owner | handle |
|---|---|---|---|
| `physics.worker.ts` | rapier: npc bodies, door sensors, decor colliders, boxes in front of npcs | `PhysicsWorker` | `w.physics` |
| `nav.worker.ts`, two copies | the navmesh, the room graph and its reachability query, raycasts; jsh's plan ops and perception via `jsh.worker.ts` | `NavWorker` | `w.navWorker`, jsh's `worker.main.ts` |

`w.nav` is the navmesh response the nav worker last sent. It is not the worker.

## Two copies of the nav worker

`NavWorker` spawns the same bundle twice (`w.navWorker.workers`), so quick answers never wait behind
long work:

- **`bulk`** makes the navmesh, and runs `park`, `pad`, and spot batches with `hide`, `hidden`,
  `list` or `view`;
- **`fast`** answers rays, `request-unreachable`, `boundary`, `nudge`, and every other spot batch:
  `sees`, `explain`, `makeWay`, `squad`...

`w.navWorker.post(msg, role?)` sends to one copy, or to both. `request(msg, signal, role)` awaits a
reply from one. jsh's `ask` picks the role (`roleOf` in `worker.main.ts`).

- **Both get** the room graph, door changes (`perception-door`), and jsh's setup, each on its first
  request.
- **Both get** the ray statics (`set-raycast-statics`), which `bulk` needs for each doable's sides (`doable-sides.ts`), sent back with the navmesh.
- **Only `fast` gets** doors and their ratios, and shields.
- **The navmesh.** `bulk` makes it. Main sends it on to `fast` (`set-navmesh`) as it arrives. Rays
  answer meanwhile: generating one for `101+edges` takes about 670 ms, whilst a ray answers in about
  50 ms of `fast` starting (it waited about 690 ms with one worker).

## Why two

They were once one worker. Splitting them means:

- nav work and jsh's ops never stall the physics step;
- each bundle carries only its own library: rapier in one, navcat in the other.

## Messages and payloads

- **Types.** Physics messages are `WW.MsgToWorker` / `MsgFromWorker`, and nav's are
  `WW.MsgToNavWorker` / `MsgFromNavWorker`, all in `world-worker.d.ts`. jsh's are in `packages/cli`'s
  `jsh-worker.d.ts`, merged into the same namespace.
- **Plain data.** Payloads are crafted plain data (`service/worker-data.ts`). A worker must share no
  module with the main thread, else an hmr of e.g. `const.env.ts` reloads the page.
- **Constants.** Those a worker needs are typed copies, for the same reason.

## Physics: npc bodies and sensors

- **Each tick** the npcs' positions are sent (`send-npc-positions`), and the worker steps.
- **Bodies.** An npc's body is kinematic. Every sensor, a door's or a decor collider's, is fixed.
- **Moving a body** uses `setNextKinematicTranslation`, never `setTranslation`. A teleport fights the
  body's pending next position, and its sensor events go missing.
- **`stepWorld` steps twice.** Rapier finds contacts before it moves its bodies, so one step reports
  where they were. With one step, an npc respawned into a collider got no `enter-collider` until
  they next moved.
- **A new body is made 1000 below and moved in** (`add-physics-npcs`), then stepped. A body made
  inside a sensor never enters it. Someone seated has no body, so a spawn off a chair into a doorway
  left the door shut.

## Physics: boxes in front of npcs

The worker says who stands in a box in front of an npc, each tick: along their facing, or for `heed` their heading. It replaced searches of nearby npcs on the main thread. jsh `dodgem` decides who has which box (`w.npc.boxes`) and reads them, through `w.npc.whoStandsInBox`, which skips the dead and those lying (`docs/dodgem.md`):

- `upright`: a leaning skin, e.g. scp-106 or scp-1000, draws up (`syncUprightIdle` in `npc-lean.ts`).
- `passer`: a half crouch drops to full (`w.npc.lowerFor`, `docs/combat.md`).
- `heed`: of those who heed, by default the player alone. A step or walk towards someone in it turns to pass them, heads apart. Walking or running, the head comes forward, so it met theirs at touching distance.

Their sizes are `npcBoxDims` in `const.both.ts`, each kind's `[from, to, side, runAhead]`, sent once with `setup-physics`: the worker makes one `Cuboid` per kind then. Whilst they mean to run, a box reaches its `runAhead` further, only `heed`'s above 0, the worker setting that `Cuboid`'s length per body.

- **Sent.** Each posted body is `[uid, x, y, z, facing, heading, boxKinds]`, written by `w.npc.pushBody`. `boxKinds` has a bit per box, ordered as `npcBoxKinds`, then `runningBoxBit` whilst they mean to run. Npcs off the navmesh have none. Idle npcs with boxes are posted every tick too, as they may turn.
- **Answered.** The worker steps, then casts each box from the posted place and facing or heading (`intersectionsWithShape`, `npcsInBoxes`). It replies `npc-boxes` with only the boxes someone is in, and not at all when none were last time either. `w.physics.boxHits` holds the latest, keyed `{kind} {npcKey}`.
- **A query, not a sensor.** A box made per query needs no body of its own to add, remove or respawn. Rapier reports a sensor's enter a step late, where a query sees the bodies just moved.
- **A tick late.** Replies arrive before the next tick, so a box sees where npcs stood a tick ago. Under load, a few ticks.
- **Through walls.** A box ignores them. Its reach is short, and a hit through one only leans someone back.
- **Cost.** 253 npcs walking on `301-101-301`, all boxed: the worker spends 0.5ms stepping and 1.5ms casting a tick, off the main thread.
- **Seen.** **colliders** in the debug overlay draws npc bodies as rings and boxes as outlines, red whilst someone is in one (`drawDynamicColliders` in `Debug.tsx`). It refetches whenever the worker's bodies change (`bodies-changed`).

## The jsh plug-in

Npc behaviour computations run on the nav worker: `park`, `boundary`, `pad` and `nudge`.
They are owned by `packages/cli`'s jsh, under `src/jsh/world/worker/`.

cli depends on world, not the other way round, so world's worker cannot import cli. Instead cli owns
the **entry** the world spawns:

- **`jsh.worker.ts`** imports the nav worker's listener and removes it. It registers its own, which
  handles jsh's messages first and hands the rest on: plan ops (`handle-message.ts`) and perception
  (`handle-perception.ts`).
- **`register.ts`** gives that entry to `overrideNavWorkerFactory` (world's
  `service/nav-worker-factory.ts`).
  - The app's entry, `packages/app/src/main.tsx`, imports it. So it is set before any World mounts,
    and only one nav worker is ever spawned.
  - World's own `nav.worker.ts` is the fallback.
- **Requests.** `w.navWorker.request(msg, signal, role)` posts one with a `uid`. `NavWorker`'s `default`
  case settles it from the reply with that `uid`: its `output`, else its `error`.
- **The navmesh.** The nav worker keeps the one it generates (`getNavMesh`). World exports
  `./worker/nav`, `./worker/nav-util` and `./nav-worker-factory` for the jsh side.

### The ops

`jsh-worker.d.ts` declares `WW.JshOp`, a union on `key` whose members carry their input.
`WW.JshOutput` says what each op gives. `plan.worker.ts` has one function per key: plain, async or
a generator. `handle-message.ts` drives them all the same way.

| op | input | output |
|---|---|---|
| `park` | `npcs: NpcQuery[]`, `parked` (everyone parked, with their seg) | a `ParkPlan` per npc, or `null` with no wall in reach |
| `boundary` | `npc` | the boundary segments within `parkQueryRange`, nearest first |
| `pad` | `npcs: NpcQuery[]`, `others` (everyone stood in their rooms), `by` | a `PadPlan` per npc: a spot `by` clear of walls, doorways and others, or `null` |
| `nudge` | `npc`, `to` | `to`, slid along the navmesh under the npc's door filter |

**`NpcQuery`** is an npc as an op sees them:

- their point;
- their `nodeRef`, the corridor head (`npc.nodeRef`), looked up afresh if stale;
- their room;
- the doors they may not pass. The worker's query filter refuses those door areas, bar the one they
  stand on, as `Npc.canPassNode` does.

**The boundary.** There is no crowd on the worker. Its boundary is not navcat's local boundary,
which keeps only the 8 nearest segments: from a doorway, those are all its frame. `queryBoundary`
keeps every wall in range.

**Setup.** One `jsh-setup` per worker, map, layout and spots rev serves plan ops and perception.
`ensureSetup` in `worker.main.ts` sends it before the first request. It holds door frames, each
room's door keys, and what perception needs (`docs/perception.md`). Door access is sent per request,
so nothing goes stale.

**Yields.** Every `yield` of a generator op is a breath. The dispatcher turns it into an event-loop
yield (`scheduler.yield`, else a macrotask), so e.g. a raycast queued behind a long op still runs.
`park` yields once per npc.

### The client

`worker.main.ts` sends every jsh request (`ask`), setting the worker up first, and feeds it door
changes. `plan.main.ts` exports:

- **`plan({ api, w, op })`** runs one op under the shell's pause and kill. Its result type follows
  `op.key`.
- **`npcQuery(w, npc)`** builds the `NpcQuery`.
- **`awaitPausable(api, run)`** handles pause and kill.
  - A kill aborts `run`'s signal with the kill error.
  - A pause aborts it with `"paused"`, and reruns it once resumed.
  - `run` decides what an abort interrupts.
- **`requestDetached(w, op)`** sends one from no process, e.g. a keyed tick or an `act` verb, which waits on
  it through its own `Task`.

The ops are played by jsh `act park`, `act pad` and `act nudge` (`act.ts`, see `docs/acts.md`), and by
`sidestep.ts`. `debug_boundary` (`debug.ts`) draws exactly the segments `park` sees.

**To add an op:** add a member of `WW.JshOp`, an entry in `WW.JshOutput` and a function on `ops`.
Then call it with `plan({ api, w, op: { key, ... } })`.

**Parked npcs.** `act park` marks them (`parked.mark` in `pred.ts`) after the move. A move or respawn clears it, so an npc is
parked only if it was explicitly parked.

## Raycasts

`w.e.raycast(src, dst)` is one request (`get-raycast`). `w.e.raycasts` sends several as one
(`get-raycasts`), each `null` where it failed: every raised phaser's cast, per frame. `worker/ray-cast.ts`
walks a world-space `SegGrid` (`service/seg-grid.ts`) along each, every crossing nearest first.

- **What it holds.** Walls, door and window centre lines, and the edges of every obstacle above the
  floor. Walls, windows and obstacles come per map (`set-raycast-statics`, in each geomorph's own coords). Doors come
  from `Doors` (`set-raycast-doors`): on each build, and to a fresh worker.
- **What stops it.** A wall, or a door crossed outside its gap. The gap grows from one end by the
  door's open ratio (`gapAtHighLambda`). `Doors.onTick` posts the ratios that changed
  (`set-door-ratios`), so only whilst a door moves.
- **What it names.** The doors it passed and the rooms beyond, `src`'s first. A window leads it on into
  the room beyond, as an open door does. The obstacles and shields
  it met before stopping, nearest first. Not an obstacle it starts inside, e.g. a seat.
- **Hull doors.** Both records of one are in the grid, each with its own ratio. A ray crosses as many
  geomorphs as it reaches.
- **Shields** (`set-raycast-shields`) are a short list, tested edge by edge: few, and only rays count them.
- **Decor that stops a shot** (`stopsShots`: a quad, bar a switch or keycard) is in the grid, as the outline in plan
  of the cuboid `Decor` draws (`quadBox` in `service/decor-box.ts`). `Decor` sends it all once built, and to a fresh
  worker, then only what is created or removed (`set-raycast-decor`). The worker keeps it by key and puts it back
  in a rebuilt grid. A ray names what it passes, as obstacles, in `decor`.

The grid is apart from perception's sight grid. Sight keeps only what blocks it, and decides doors by
seen-through, not by ratio.

## Perception

Spots and sight, answered on the nav worker, have their own doc: `docs/perception.md`.

## Stability

- **Every request is answered.** A worker replies even on failure, so nothing on main waits on a
  promise nothing can resolve.
  - `request-unreachable` answers "reachable".
  - `jsh-plan` answers `error`, e.g. `"no navmesh"` whilst the nav worker is still generating it.
  - `get-raycast` answers `error` if the ray throws.
- **Teardown rejects what is pending.**
  - `NavWorker` rejects `pendingUnreachable` and its `pending` requests (rays, jsh's) with "worker
    terminated".
  - `PhysicsWorker` releases pending `settle`s.
  - A map change rejects with "map changed".
- **HMR is per worker.** Each owner has its own `reloads`, bumped by its worker's
  `worker-hot-module-reload`.
  - Editing nav code respawns both nav copies, which re-request the navmesh and room graph. The
    physics bodies are left alone, and vice versa.
  - Both copies post `worker-hot-module-reload`. Only `bulk`'s respawns the pair.
  - Editing jsh's worker code alone (`jsh.worker.ts` accepts it) reloads with `keepNavMesh`. The
    respawned pair is sent main's `w.nav.navMesh` (`set-navmesh`) instead of making it again.
    `nav-updated` is not emitted.
  - `setup-physics` carries the full npc and collider snapshot, so a respawned physics worker
    rebuilds its world.
- **A worker that fails to load is retried** (`use-worker-load-retry.ts`, dev only).
  - A syntax error saved at the wrong moment spawns a worker whose module never loads. It never
    speaks, and has no hmr client to hear the fix.
  - One that errors before speaking is respawned every 2s until it comes up, with its pair.
  - To respawn by hand: `w navWorker.set '{ reloads: 5 }'` (any new value).
- **Setup is per worker instance.** jsh's `ensureSetup` keys its map setup by `Worker`, so a
  respawned nav worker is set up again before its first request.
- **`settle` belongs to physics.** `openDoorwaysWithNpcs` awaits `w.physics.settle()`, a ping. Its
  pong arrives after everything posted before it, so the collider events it needs are in by then.
- **Ordering.** Physics setup no longer queues behind navmesh generation, so physics may be ready
  first. Nothing depends on the order today (`requested-physics` → room relationships, `nav-updated`
  → `warmCrowd`).
- **Keep worker modules disjoint** from the rest of `ui/world`. A module both import makes vite HMR
  fire more than once, which breaks worker re-initialisation.

## In short

See `docs/workers.md`.

- Under `packages/ui/world/src/worker/`: `physics.worker.ts` (rapier, `w.physics`) and `nav.worker.ts` (navmesh generation, room graph, raycasts on a `SegGrid`, `w.navWorker`). See `docs/workers.md`.
- The physics worker also says who stands in a box in front of an npc, each tick (`w.physics.boxHits`, `w.npc.whoStandsInBox`), for those jsh `dodgem` gives boxes (`w.npc.boxes`). A leaning skin draws up, a half crouch drops to full, and one who heeds, e.g. the player, walks round them. Never search nearby npcs by hand for these.
- The nav worker runs as two copies: `bulk` (navmesh, `park`, `pad`, `hide`...) and `fast` (rays, `sees`, quick queries). Post with `w.navWorker.post(msg, role?)`, never to a `Worker` directly.
- jsh's `jsh.worker.ts` in `packages/cli` wraps the nav one with jsh's plan ops (`park`, `pad`…), sent from `plan.main.ts`.
- The same worker holds spots and sight, asked from `perception.main.ts`: see `docs/perception.md`. Every jsh request goes through `worker.main.ts`.
