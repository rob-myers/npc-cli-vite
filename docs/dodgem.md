# Dodgem

Npcs dodge others close in front of them, seen in boxes the physics worker looks in (`jsh/world/dodgem.ts`). Off, none of them do: no box is sent, and nothing is done for someone in front. The default profile runs it.

```sh
dodgem                        # on: its keyed tick
dodgem off                    # off: no boxes, nothing done
dodgem list                   # each npc with a box, its kinds, and any heed override
dodgem heed enable:rob,kate   # they heed
dodgem heed disable:rob       # he does not, his wasd steps too
dodgem heed reset             # heed back to the default: the player alone
```

## Who has which box

Each tick, after the npcs' (`w.e.addKeyedTick`), it sets `w.npc.boxes`: by npcKey, a bit per box kind, ordered as `npcBoxKinds` (`upright` 1, `passer` 2, `heed` 4). One body may carry several, e.g. a half-crouched leaning player has `7`.

It goes over those who may have one, never every npc: jsh `predicates` keeps who leans and who crouches (`tracked` in `pred.ts`, by `spawned` and `npc-posed`), and those who heed are the player and `dodgem heed`'s.

Whoever is in a box counts, bar the dead, the crowdless, and whoever is falling or low (`w.npc.whoStandsInBox`). Low is under a half-crouched gun, measured from what they are on (`npc.bodyOver`): e.g. crawling, lying or koed.

| Box | Who | Someone in it |
| --- | --- | --- |
| `upright` | Leaners, by their skin: an `npc.leans` from `{prefix}_breathe_avoid` | Draws them up, idle or not, `npc.leans.until`, `poseConfig.holdSecs` on (`docs/blockbench.md`) |
| `passer` | Every half croucher, and one lowered for someone (`w.npc.loweredFor`) | A full crouch, `w.npc.lowerFor`, rising `backSecs` after (`docs/combat.md`). Not one leaning on a wall, e.g. wounded (`docs/sidestep.md`, Bend) |
| `heed` | The player, unless `dodgem heed` says otherwise for an npc | They walk round them, below |

**Sat on a toilet**, off the navmesh with no agent, so no box: `dodgem` places a sensor before each toilet someone sits at, gone when they get up or are removed, a runtime decor rect never saved (`{decorKey}#front-sensor`, `meta.collider`, `noPersist`), 0.2m to 1m ahead, 1m wide (`frontSensorBox`). Whilst anyone stands in it, whoever sits there sits up into `sit_toilet_upright`, leaning again `poseConfig.holdSecs` after it empties (`onFrontSensor`, `syncSitUp`). No tick: only its enter and exit events.

The World keeps the wall halves, `syncWallAhead` and `lowerNearWalls` in `NPCs.tsx`, so a body never shows through a wall, dodgem or not.

Heed overrides are kept per map in `/shared/pred` (`dodgemRules`), so they outlive a hot reload. What they last heeded is kept in the module: lost to a hot reload, it is found again.

## Box sizes

Each kind has one size, `npcBoxDims` in `const.both.ts`, sent once with the worker's setup. Whilst they mean to run (`npc.anim.fast`, before the run clip shows) the `heed` box reaches its `runAhead` (0.7m) further: at 3.5 m/s they met before a box that short saw them, a wasd step re-aiming only every 0.1s. Two lengths, never one per speed. The `heed` box points where they are going (`w.npc.headingOf`), as they may set off before they have turned. The others point along their facing. See `docs/workers.md` for how the worker answers.

## Pane

Whilst on, the **dodgem** tab of SkipNet's **protocols** window (`dodgem-debug.tsx`) lists who heeds, each npc's own setting removable back to the default, adds another, and shows who has which box, live.

## Heed

One who heeds walks round npcs close ahead, so heads never meet (`heedConfig`).

- **Whom.** Whoever is in their `heed` box. Once heeded, they stay heeded whilst ahead and within `pass + release`, even out of the box, on the same side. The box turns with them, so their own turn would otherwise drop them, and they swayed back and forth. Each step they turn away from them. Within `deadAhead` (15°) of their way, they turn the way they last did, else they swayed side to side. Someone leaning on a wall is always passed on the side away from it.
- **How far.** Their way turns by the least that passes them at `pass`, away from them. One already off to the side turns them little or not at all. It turns at most `maxTurn` (35°), so near a doorway they no longer turn side-on into it. In contact, within both radii and `contactSlack`, it may turn `contactTurn` (90°), else heads met.
- **Wasd steps.** jsh `move` passes each step through `w.e.keyedStep` (`turnStep` in `core.ts`), where dodgem, whilst on, turns it. So `core` knows nothing of dodgem. The turned step slides along the navmesh. Blocked under `slideShare` of it, e.g. in a doorway, they pass the other way, else go straight: a step off the navmesh was dropped, and they walked on the spot.
- **Other walks,** e.g. to a clicked point: each tick, a walk heading at them bends through one corner abreast of them (`w.e.redirect`), until past them (`pastVia`). A walk ending within `pass` of them walks straight up.
