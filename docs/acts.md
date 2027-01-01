# Acts: jsh `act`

Npc behaviours on the spots about them, played by hand. `act <verb> <npc> …` (`cli/src/jsh/world/act.ts`) runs one on game time until done or killed. Run several as background jobs (`&`) to compose them. `from` names npcs, comma-separated. `rooms` limits the spots, else the whole map.

![act, its verbs](acts/acts-overview.svg)

Npc first, a verb takes its main option as `<verb>:<value>`: `act kate avoid:rob` is `act avoid kate from:rob`, as are `hide:rob` (`from:rob`), `nudge:rob` (`from:rob`), `follow:rob` (`at:rob`), `enter:portal-0` and `exit:portal-1` (`at:`), `push:rob` and `pull:rob` (`at:rob`, or `act kate push rob`; `shove` and `oust` are old names for them), `attack:rob` and `touch:rob` (`at:rob`), `mimic:rob` (`as:rob`), `as:ghost` (`as:ghost`), `face:g0r12-3` and `count:10` (`to:10`). Other options follow, e.g. `act kate avoid:rob away:3`. The verb may come first with its value, then the npc: `act as:ghost rob`. `follow`, `park`, `pad` and `squad` take several npcs, comma-separated or as words, `park` and `pad` planned together: `act park rob,kate`.

| Verb | Does |
| --- | --- |
| `count rob [from:1] [to:10] [every:1] [down]` | Says each number from `from` to `to`, either way. `from:3` alone counts down to 1, as does `down` from `to` |
| `face rob wall` | Looks towards their spot's nearest occluder. Also an npc or a spot key |
| `hide cal from:rob [away:6] [prefer:cover,corner]` | As `avoid`, judged strictly: every spot it will count as at must be unseen, with its room's doors open, as it opens one going in and may stand by one. So it goes further than `avoid` |
| `avoid cal from:rob [away:6] [prefer:cover,corner]` | To a spot none of them sees, `away` metres from them if one is, judged by that spot alone. Skips spots others stand at or head for. Already unseen, it stays put. Sat or lain, it first gets up beside its seat or bed. Blocked, it tries another, failing after 3. Seen on arrival, it fails saying why, e.g. which of its spots may be seen |
| `park rob,kate` | Against a nearby wall, clear of its corners, the room's doorways and others parked: they walk there, then face out. Marked parked (`pred.ts`). One with no clear spot stays put, and one blocked on the way stops: both are named in the error, e.g. `not parked: kate, rob blocked` |
| `pad kate rob [by:1]`, `pad kate rob walls:0.3 npcs:1` | Where there is room to walk right round them: `walls` metres from walls and doorways, `npcs` from others. `by` is `npcs`. Each defaults to `standConfig.padClearance`: 0.3 from walls, 0.6 from others. They walk there, and are marked padded with it. Those padded with at least as much room stay put, else they are padded again. One with no room, or blocked on the way, is named in the error, e.g. `not padded: kate, rob blocked` |
| `patrol test-patrol [npc:guard-0] [npcs:$( [] g1 g2 )] [watch:$( [] rob kate )] [say:Stop!] [secs:2] [lookSecs:2] [lookDeg:60]` | Walks a graph until killed, stopping at each node to look either side, else `path:<points>` or `cycle:<points>`. See Patrolling in `docs/graphs.md` |
| `push scp-682 at:d-0 [by:1] [wait]` | Walks up and pushes `at`, who stumbles `by` metres away. Sat, it shoves them off their seat. Done as the hands land, else with `wait` once its effect is over. Alias `shove`. See `docs/scp-attacks.md` |
| `deck scp-682 at:d-0 [by:1] [wait]` | As `push`, but knocks `at` over alive: decked, coming round after `trauma`'s `rise`. See `docs/scp-attacks.md` |
| `scare kate at:rob` | Faces `at` and scares them: sat or lying they fade to stand off it, then cower facing it a while. See Scared in `docs/scp-attacks.md` |
| `pull rob at:kate [by:0.7] [smooth]` | Walks up and pulls `at`: off their seat, bed or doable, e.g. a shower, else `by` metres towards it. Sat or lying, `by` more once up. `smooth` (alias `careful`, `carefully`) never pulls them onto the floor: lying, up without flailing; sat, faded off. Alias `oust`. See Pulled in `docs/scp-attacks.md` |
| `touch rob at:kate` | Walks up, or beside their seat or bed, and lays a palm on their face, harmlessly. Out of reach, e.g. on a top bunk, it says so. scp-049's touch is its attack. See A palm on the face in `docs/scp-attacks.md` |
| `kill vic [clip:die_side]` | Falls dead at once, by `clip`, a death clip, else as if shot in the chest. See `docs/deaths.md` |
| `revive vic` | Dead or unconscious, they get up. See `docs/deaths.md` |
| `stand kate` | Sat, they spring up off the seat into a clear spot just ahead (`sit_spring_up`), else fade off it. Lain, they get up. Their menu's **stand** does the same (`standUp`, `npc-spring-up.ts`) |
| `attack scp-049 at:d-0` | An SCP's own attack. The wearer of scp-035's mask passes it to `at`, who shoves them dead. Else by their skin: scp-017 leaps onto `at` and becomes them, then darkens, and they are gone; scp-049 touches `at`, who dies and rises a 049-2, sat or lying where they are, else pulled up first; a 049-2 claws them; scp-096 screams, sprints at them and mauls them dead; scp-173 snaps their neck, holding them up dead till it moves; scp-457 seizes them, setting them alight: they run flailing, fall dead and are left charred; scp-610 breathes into their face: they break free, stagger clawing at themselves, then the nerves spread and they move as it does; scp-650 is at once behind them, frozen in an attack's wind-up, harmless; scp-1000 and scp-682 grip them, a palm on their forehead, as they shudder, then shove them off. Paused, they let go and begin again once resumed, bar the engulf (`jsh/world/scp`, `docs/scp-attacks.md`) |
| `as:ghost rob`, `as:phantom rob` | Till killed, they look a ghost, which shots pass through (`npc.ghost`). A phantom is crowdless too: the crowd, `sidestep`, `separate` and `dodgem` ignore it, and it them (`npc.setCrowdless`, `docs/navcat.md`). Killed, they are as they were: their own effect and its amount, and crowdless only if they were |
| `mimic mtf-0 as:mtf-2 [secs:1]` | A disguise: their look, eased in over `secs`, and from halfway their clips, till killed. `as` is an npc or a skin, worn by no one perhaps (`npc-morph.ts`) |
| `follow kate at:rob [fast] [gap:1.2]` | Walks after them, knowing where they are, re-aimed as they move, through doors, waiting `gap` off facing them, until killed (`w.e.follow`, `docs/npc-moves.md`) |
| `squad mtf-0 mtf-1 mtf-2 to:<points>`, `pick meta.floor \| act squad $( picked )` | They walk to the corners of a regular polygon centred on each point in turn, or on the nearest walkable point of its room: a triangle for three, a square for four. Its sides are 1m, and it may sit up to 0.6m off the point to fit, turned any way. In a tight place its sides are 0.8m, else 0.65m. With no room even so, it goes about the nearest spot in that room where it fits (`docs/spots.md`). With none, e.g. in a narrow passage, they stand in a line instead, 0.7m apart, back from the point along their way there, out of doorways, whoever has least far to walk at the front. With no room for that either, it fails. Whoever takes which corner is chosen so that straight routes do not cross. They set off together, unless two would touch: then some wait, just long enough (`worker/stagger.ts`). From rest, any facing the other way turn round first. Anyone already walking stops to wait, e.g. at a doorway. The nav worker plans it (`worker/squad.ts`). Once they have 0.6m left on average, all turn for the next point at once, planned afresh from where they are, so they do not stop till the last. `--debug` draws the polygon and routes whilst it runs, and says who waits. Piped, a newer point overrides the last, and a failure is written, reading on. One blocked is named, e.g. `not in place: mtf-1 blocked` |
| `enter kate at:portal-0` | Walks into the portal and down the corridor beyond, where they wait, pocketed (`docs/portals.md`) |
| `exit kate [at:portal-1]` | Walks out of the pocket, by the portal they went in by, else one linked to it |
| `link portal-0 portal-1 …` | Links each portal to every other, both ways. No npc |
| `unlink portal-0 …` | Unlinks those named from each other, else one from all. No npc |
| `nudge kate [from:rob] [by:0.5]` | Walks `by` metres away from `from`, an npc or a point, else a random way, slid along the navmesh so a wall or a door they cannot pass stops them |

![hide and avoid](acts/hide-vs-avoid.svg)

A walk that stalls, e.g. blocked by the player, is given up.

An act pauses with the World, as any world command (`docs/jsh-pause.md`). Paused by hand or by the Jsh pane, the npc stops, and walks or looks on once resumed. Its waits count only whilst it runs, through its `Task` (`docs/tasks.md`). A kill stops every npc it moves.

`seen` asks who sees whom, and `sense` follows it: see `docs/perception.md`. `watch` turns them to keep facing someone.

## Parked, padded and other predicates

Predicates over npcs are Sets and Maps by npcKey in `/shared/map/{mapKey}/pred` (`packages/cli/src/jsh/world/pred.ts`), so per map.

- Most last only whilst the npc does, e.g. `picked`, `parked`, `padded`: removing them forgets it (`forget`).
- Some outlive them, still per map, e.g. `sidestep`'s per-npc rules (`sidestepRules`). A respawn keeps them.
- What applies to every map stays out of it, e.g. `/shared/sidestep`, sidestep's defaults.

**Parked npcs are jsh state**, not the World's: `parked`, persisted with the rest of `/shared`. It holds the wall segment each stands against.

- `park` and `pad` widen their gaps for a wide npc, e.g. `scp-1000`, by what their radius exceeds the usual. One may find no room where a usual npc does.
- `act park` records via `parked.mark`. A move, respawn or removal unparks.
- `padded` beside it is the same for `act pad`: by npcKey, the room they were stood with to walk right round them (`by`, from walls and from others).
- An npc is parked or padded, never both.
