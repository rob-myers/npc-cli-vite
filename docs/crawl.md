# Crawl

An npc may crawl on their belly, flat at a corpse's height. Their crowd agent stays at their head. Walkers steer round the head and walk over the rest, as over a corpse. A crawler never turns whilst down: they strafe, keeping their facing. To face another way they rise into a full crouch.

The World's side is `components/npc-crawl.ts`, with the crawl state, `setCrawl` and `setCrawlPending` in `npc-animation.ts`. Tuning is `crawlConfig` in `const.npc.ts`.

![a crawler from above: the lines cast, the corpse strip, and what walkers step over](crawl/body.svg)

## Getting down and up

![getting down and up: states, clips, and what ends a crawl at once](crawl/states.svg)

- **Pending.** `anim.setCrawlPending(true)` crouches them fully, where `crawl_low_down` starts, and tests the room at once. With none, they shake their head. Else `crawl.pending` holds until they rise. jsh `pose rob as:crawl`, a long `c` and the npc menu all ask this way.
- **Going down or up** plays `crawl_low_down` or `crawl_low_up` at `pace` (0.65), even mid-move. They are held still (`agent.speedScale` 0) and unturned till it ends, and a move then carries on. Only the full crouch has these clips.
- **Rising for any reason ends it**: a look, a turn, `c`, or the navmesh short of their body. Only a fresh ask takes them down again.
- **Asked to stand or half crouch going down**, they rise again at once from as far as they went (`abortCrawlDown`), into what was asked.
- **Whoever stands over them walks off first** (`clearOffBody`), to `offSide` (0.6m) beside their body, the player too. The rise holds on its first frame meanwhile (`transition.off`), at most `clearSecs` (1.5s).
- **In a falling body's way**, they rise in a hurry, `crawl_low_up` at `hurryPace` (1.6), then step aside (`makeWayFor`, scp-1000's `keepClear`). The fall's strip counts their whole body.
- **A teleport ends any crawl at once** (`fadeSpawn`, `endCrawl`), e.g. onto a bed: their body is let go, so no one goes on stepping over it, nor holds a door open for it.
- **Restored dead or hurt** they count as crawling to walkers, held in that clip, never posed live (`snapCrawl`).

## Room for their body

Each `checkSecs` (0.3s), as perception is, lines are cast from their head along the navmesh (navcat `raycast`, which stops at the first edge rather than sliding round a hole). Each may end up to `lineSlack` (0.4m) short of where it aims.

- **Before going down**, all four: back to their feet, to either side of their feet (`feetSide`, 0.15m), and ahead to their hands (`headAhead`, 0.45m).
- **Crawling**, only those the way they move, each reaching on by how far they crawl before the next cast. Lying still, none.
- **A corpse** under their body counts as no room (`corpseUnder`). Their strip is `corpseGap` (0.1m) smaller all round, so they may come a little into one.
- **An item on the floor** under their body, e.g. a box or a gun, counts as no room too (`itemUnder`, over `w.decor.itemBodies`). Their strip is whole. Crawling, it is tested where they will be by the next cast.

Short, they rise at once. The **low npcs** overlay (`Falls.tsx`) draws each line as last cast, a dot where the navmesh stopped it, and the corpse strip, redrawn each tick whilst they move.

## Walked over

- **Their body.** Once flat, their body is measured as a corpse's is (`bodyOf`, `service/corpse-body.ts`). It is placed where they are each tick, and measured again each `checkSecs` as they crawl, their limbs as they now are. A lowered head is measured as it starts down and as it arrives (`measureDipped`), uncapped so it is stood on as high as it is. A raised one is capped, as a corpse's.
- **Who is over it.** Each tick they look over their room (`w.npc.near.inReach`). Anyone within `overMargin` (0.35m) of the body has it added to their `overBody.on`, so their feet lift (`tickOverBody`, `docs/deaths.md`). A crawler is never jolted, and a still foot over a moving crawler is lifted afresh.
- **Doors.** The doorways their body lies across are held open, as a corpse's are (`markDoorways`), marked again each 5cm they move.

## The lowered head

A crawler blocking a walker lowers their head (`lowerHead`, also in `@npc-cli/ui__world/actions`): it pitches `lowered.dip` (1.1 rad) down over `lowered.dipSecs`, and they leave the crowd (`setCrowdless`), so walkers step over all of them. It comes up, back in the crowd, once no one has been within `lowered.clear` (0.6m) of it for `lowered.upSecs` (1s).

- jsh `sidestep` lowers an idle crawler's head when a walker's way crosses it within the lookout's `anticipateSecs` (0.7s), or when a walker is held up by them.
- jsh `separate` lowers a moving crawler's head in a head-on or a jam, and no one yields.

## Elsewhere

- **Player.** A long press of `c` crouched crawls, else shakes their head. Crawling, a tap rises into a full crouch, a long press a half one. Crawlers ignore gaze mode and the arrow keys. A double tap of w, a, s or d crawls `fastScale` (1.8) times faster.
- **jsh.** `pose rob as:crawl`, and any other pose, e.g. `pose rob as:crouch_half`, rises first. The npc menu's posture picker has **crawl**.
- **sidestep and separate.** A crawler never makes way, yields, slows or bends round others (`crawls` in `redirect.ts`). Their body is a capsule along it (`npc.floorBody`). A push or a fall meets the whole of it.
- **Shadow and ring** are a capsule along their body, growing with the crawl's blend (`bodyCapsule`). Everyone else's is a circle.
- **Hurt.** Shot crawling they stay down: `crawl_low_pacified` pacified, `crawl_low_dead` killed, with no fall. Wounded, the wound pose and clutch ease off, so no arm goes through the floor. Revived, decked or koed, they come round crawling.
- **Saved** with their map as crawling (`PersistedNpc.crouch`), the dead too, so walkers still step over them.
- **Guns.** Going down stows theirs. Crawling, or going down or up, none is drawn, raised or swapped (`Guns.arm`, `unstow`, `choose`).

## Clips

`crawl_low` (idle), `crawl_low_walk`, `crawl_low_backwards` (the walk reversed), `crawl_low_strafe_right` (left mirrored at load), `crawl_low_down`, `crawl_low_up`, `crawl_low_pacified`, `crawl_low_dead`, in `current.bbmodel` (`docs/blockbench.md`). The walk moves one side at a time: an arm and the leg on its side reach together whilst the other side stays planted. Elbows stay out, forearms flat, and each foot keeps its lane as the knee draws up. Their `gaitStride` is measured off the planted hand and foot.
