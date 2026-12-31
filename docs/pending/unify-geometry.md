# Pending: one set of npc-vs-npc and npc-vs-geometry helpers

All three steps are done. This was the brief for them. It came out of a review of PR 108 (`more-intersect-fixes`).

## Goal

The same few 2D questions are answered by many private copies: how far is a point from a segment, do two segments cross, what floor does an npc's body cover, is it in this strip. Replace the copies with shared helpers, so that a fix or a new posture is handled once.

Success is less code, with the same behaviour in step 1 and only the listed changes in steps 2 and 3.

Line numbers are from the end of PR 108. Search by function name if they have moved.

## Before starting

- Branch from `main` once PR 108 is merged.
- Read `CLAUDE.md`, `docs/world-conventions.md`, then `docs/crawl.md`, `docs/combat.md` and `docs/sidestep.md`.
- Make one step at a time. Report each to the user before the next.
- Do not stage or commit unless asked.

Paths below are short for:

| Short | Full |
| --- | --- |
| `components/`, `service/` | `packages/ui/world/src/...` |
| `jsh/` | `packages/cli/src/jsh/world/` |
| `geomService` | `packages/util/src/geom/geom-service.ts`, imported as `@npc-cli/util/geom-service` |

2D is the xz plane: 2D `y` is 3D `z`. An npc faces `{ x: -sin(ry), y: -cos(ry) }`, and their right is `{ x: cos(ry), y: -sin(ry) }`.

## Behaviour that disagrees today

These matter more than the duplication. All are read from the code. None has been reproduced in the page.

**1. Whether a crawler is below a raised arm**

| Where | Skips as below the arm |
| --- | --- |
| `whoStandsInBox`, `components/NPCs.tsx:938` | dead, fallen, lying, crawling |
| `bodyLed`, `components/Guns.tsx:2093` | lying, and the dead unless sat or held up |
| `isNpcAlong`, `jsh/core.ts:2058` | lying only |

A crawler's posture is `"stand"`, so `bodyLed` should draw a gun in for someone crawling under it, whilst `whoStandsInBox` ignores them. `isNpcAlong` also counts the dead and the fallen, unless their posture is `"lie"`.

**2. Whether a crawler is a point or a long body**

- Whole body: `inStrip` (`components/npc-fall.ts:151`, by `bodyPointsOf`), `bodyOf` (`jsh/redirect.ts:35`, by `npc.crawlSpan`).
- One point: the push path in `components/npc-shove.ts:422`, `fallRoomBack` (`components/npc-fall.ts:793`), `stripClear` (`components/npc-fall.ts:1051`).

So someone may be pushed, or fall, across a crawler's legs.

**3. `geomService.getLineSegsIntersection` when collinear** (`geom-service.ts:161`)

- It returns a position along `q`, though documented as along `p`.
- It returns `null` when `q` lies wholly inside `p`.
- Callers: `Shields.tsx:80,127`, `Portals.tsx:81,325`, `npc-geometry.ts:34`, `Doors.tsx:185`, `lie-floor.ts:89`. Only `Shields.tsx:80` and `lie-floor.ts:89` use the number, and the latter ignores collinear. Check each before changing it.

## Duplicates

**Point to segment.** Shared: `geomService.getDistanceToSeg` (118) and `getClosestOnSeg` (76).

| Copy | Note |
| --- | --- |
| `toSeg`, `service/gun-arm.ts:359` | takes a flat `Seg` tuple, in a poll that avoids allocating |
| `segDist`, `jsh/redirect.ts:114` | |
| `distToSeg`, `service/spot-sight.ts:620` | |
| `distToSeg`, `components/Portals.tsx:330` | |
| `distToSeg`, `components/Plants.tsx:243` | |
| `distToSeg`, `jsh/worker/spots.ts:642` | in a worker |
| `closestOnSeg`, `jsh/worker/sidestep.ts:391` | in a worker |
| `isClearOfWalls`, `jsh/worker/plan.worker.ts:560` | inline and squared, over a flat array |
| `distToSeg`, `service/spots.ts:420` | already wraps `geomService` |

**Nearest point on a route.** `nearestOnRoute` (`jsh/redirect.ts:98`), `nearestOnPath` (`jsh/sidestep-lookout.ts:516`), `alongRoute` (`jsh/separate.ts:630`). Each returns some of: the point, the leg, its direction, the distance, the arc length. `offPath` (`sidestep-lookout.ts:502`) and `bodyOffPath` (`redirect.ts`) return the distance alone. The first and last skip legs of no length and return `null` for a route of one point; `nearestOnPath` returns that point.

**Do segments cross.** `segsHit` (`service/seg-grid.ts:104`), `segsCross` (`components/lie-floor.ts:128`), `crosses` (`jsh/redirect.ts:81`), inline in `segsDist`, and `getLineSegsIntersection`.

- Over 200,000 random pairs they never disagreed.
- They differ on touching: `crosses` and `segsDist` say no, the others yes.
- They differ on a collinear overlap: only `geomService` says yes.

**Segment to segment.** `segsApart` (`service/gun-arm.ts:366`), `segsDist` (`jsh/sidestep-lookout.ts:560`), `bodyDist` (`jsh/redirect.ts:63`).

**Polygons.**

- Convex hull: `service/corpse-body.ts:240`, `service/spot-sight.ts:595` (exported), `service/decor-box.ts:59` (with a tolerance).
- Inside a convex: `components/lie-floor.ts:116` and `service/spots.ts:399` take either winding, `service/spot-sight.ts:611` anticlockwise only.
- Even-odd: `contains` in `worker/ray-cast.ts:281`, `inPoly` in `service/spots.ts:412`.

**An npc's body on the floor.**

| Form | Where |
| --- | --- |
| `crawlSpan`: head and tail, or `null` | `components/npc.ts:267` |
| `bodyOf`: capsule `{ a, b, radius, out }` | `jsh/redirect.ts:35` |
| `bodyPointsOf`: one or three points | `components/npc-fall.ts:175` |
| `bodyCapsule`: for shadows and rings | `components/npc-crawl.ts:29` |
| `bodyStrip`, `someoneOnBody` | `components/npc-crawl.ts:98,250` |
| `bodyLed`: their shoulders' line, led by velocity | `components/Guns.tsx:2093` |
| `bodyOf`: a corpse's hull. Same name, another thing | `service/corpse-body.ts:35` |

**Along and across a way.** `dx * way.x + dz * way.y` with `dx * way.y - dz * way.x` is written inline in `inStrip`, `fallRoomBack`, `stripClear`, `someoneOnBody`, `npc-shove.ts:422`, `clampBeside` (`components/npc-look.ts:138`), `toBody` (`service/corpse-body.ts:194`) and `jsh/scp/scp-096.ts:155`.

**Facing.** Dozens of lines write the sine and cosine of `rotation.y` out, in over 30 files. `aheadOf` (`components/npc-geometry.ts:7`) covers a point ahead. `npc-spring-up.ts:169` and `npc-pull.ts:152` each have a private `facingOf` returning the vector, whilst `service/gun-arm.ts:479` exports a `facingOf` returning a bearing.

**Radius.** `agent?.radius ?? agentRadius` (`radiusOf`, `jsh/redirect.ts:123`), `npc.agentRadius`, and the constant `npcDims.agentRadius`. The constant ignores a skin with a wider body.

**A gun's underside over an obstacle.** `meetObstacles` (`service/gun-arm.ts:455`) and `wallAhead` (`components/Guns.tsx:1119`). They do not conflict today, as `wallAhead` looks only about 0.3m ahead.

## Proposed steps

**1. Pure helpers, no change in behaviour.** Done.

- `geomService` has `segsCross`, `getDistanceBetweenSegs`, `getConvexHull` and `convexContains`. `segsCross` counts touching, but not a collinear overlap.
- `getLineSegsIntersection` returns a position along `p` when collinear, and is right for a segment of no length.
- `facingOf(npc)` is the vector, in `npc-geometry.ts`. The bearing is `aimBearingOf`, in `gun-arm.ts`.
- `toSeg` and `isClearOfWalls` are gone. `segsApart` wraps `getDistanceBetweenSegs`.
- `rayCrosses` (`seg-grid.ts`) is the even-odd step, for `contains` and `inPoly`.
- Kept: `segsHit`, in the raycast's inner loop. It took 40ns against 47ns for `segsCross`.
- `gun-stand-unaware` replays identically before and after.

It was asked for as:


- Point the point-to-segment copies at `geomService`. Leave `toSeg` and `isClearOfWalls` unless a measurement shows no cost.
- Add to `geomService`: segments cross, distance between segments, convex hull, inside a convex of either winding. Move the callers over.
- Keep each caller's answer on touching, or show that it cannot matter there.
- Fix the collinear case of `getLineSegsIntersection`, or have callers ask only whether they cross.
- Add `facingOf(npc)` to `components/npc-geometry.ts`, the vector. Rename the bearing one in `gun-arm.ts`. Use it where a line gets shorter, not everywhere.

**2. One floor body, one test for being below an arm.** Done. This changes behaviour.

- `npc.floorBody` is the capsule, replacing `crawlSpan`. The push path, `fallsBackTo` (once `fallRoomBack`), `stripClear` and `inStrip` use it.
- `npc.bodyOver(y)` is what of it rises over height `y`, else `null`. It goes by height, never by posture. `bodyLed`, `isNpcAlong` and `whoStandsInBox` use it.
- `geomService` has `alongAcross` and `segInStrip`.
- `gunUnderside` (`gun-arm.ts`) is the gun's underside, for `meetObstacles`, `wallAhead` and `bodyLed`. The obstacle test itself was left to step 3.
- After editing `redirect.ts`, restart `sidestep` and `separate` in the page: a running one keeps the old module.

It was asked for as:

- One capsule `{ a, b, radius }` for anyone living, built on `crawlSpan`. `redirect.ts` adds its own `out`.
- Use it in the push path, `fallRoomBack` and `stripClear`, so a crawler counts whole.
- One predicate for "below a raised arm", used by `bodyLed`, `whoStandsInBox` and `isNpcAlong`. Ask the user first whether a crawler should count as below it. `whoStandsInBox` says yes.
- One helper giving `{ along, across }` for a point, a way and an origin.

**3. Routes and guns.** Done, with no change in behaviour.

- `nearestOnRoute` (`jsh/world/route.ts`) replaces `nearestOnPath`, `alongRoute` and the worker's `nearestLeg`. `offPath` is there too. Workers may import it.
- A point as near to two legs gets the earlier.
- `gunClears` (`gun-arm.ts`) is whether a raised gun passes over an obstacle, for `meetObstacles` and `wallAhead`.
- `gun-stand-unaware`, and a run of walkers meeting, replay identically before and after.

`act park` and `act pad` send each npc's radius to the worker, so a wide npc keeps wider gaps. This changes behaviour for them alone.

It was asked for as:

- One nearest-on-route helper returning `{ at, i, dir, d, arc }`, or `null`.
- One function for whether a gun's underside clears an obstacle, for `meetObstacles` and `wallAhead`.

## Keep apart

These look alike but answer other questions.

- Navmesh rays: `npc.roomAhead`, `clearBeside`. They stop at the navmesh's edge, not at a wall.
- Worker raycasts, `worker/ray-cast.ts`. They know of doors, windows and heights.
- `w.e.solidGrid`, the grid of solid segments.
- The blockers of `lie-floor.ts`, a fitted lying body.
- Shots, which test bones and not the floor.
- Sight, which has a radius of its own.
- Shaders.

## Traps

- `segsHit` is in a hot loop. Measure before replacing it.
- `Guns.tsx` polls reuse a scratch `Seg` so as not to allocate. Keep that.
- Import `@npc-cli/util/geom-service`, never the `@npc-cli/util` barrel: editing what the barrel exports splits the query cache on hot reload, and the World needs a page reload. An edit to `geom-service.ts` may do so too, so warn the user.
- A new `exports` subpath in a `package.json` needs a restart of `pnpm dev`. Add to `geom-service.ts` instead.
- Workers import this code too. After an edit, check `w.navWorker.reloads` rose.
- A `service/` module never reads the World. Pass it what it needs.
- Find nearby npcs by `w.npc.near`, never by scanning `w.n`.
- Only `jsh/` may import `@npc-cli/ui__world`, never the other way.

## Checking it

The repo has no unit tests.

- **Pure helpers:** a scratch script outside the repo, run by `npx tsx`, comparing old and new over 200,000 random inputs. Include touching, collinear, zero-length and both windings, which random inputs miss.
- **Static:** `npx biome check <files>` and `pnpm types --force`.
- **Replay:** `lockstep play gun-stand-unaware` on map `301-only`, before the first edit and after each step. It had not been replayed since the last gun and crouch edits of PR 108, so take the baseline first. Step 2 may change a replay for good reason.
- **In the page, for step 2:**
  - a gun raised over a crawler
  - someone pushed towards a crawler's legs
  - someone falling back beside a crawler
  - a walker passing a crawler
  - an arm put out over someone lying, crawling and stood

## Fixed in PR 108, not to redo

- `distinctObstacles` (`service/gun-arm.ts`) keeps an obstacle's nearest distance, not the last ray's.
- A door made `proximity` opens only if someone is near.
- Someone leaning on a wall keeps leaning when a move is refused.
