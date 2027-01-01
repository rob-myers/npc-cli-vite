# Sidestep

jsh `sidestep` (`packages/cli/src/jsh/world/sidestep.ts`, in the default PROFILE) has idle npcs make way for a walker coming at them or held up by them. It is a keyed tick, not a process. A bare `sidestep`, as the profile's `sidestep on`, turns it on quietly, or keeps it running with any new settings. `sidestep config` (or `cfg`) prints its settings. `sidestep off` removes it, and ends any `--debug`. From its first run, the bar's options menu has a **sidestep** option, checked whilst on, running `sidestep on` or `off` (`powerOption`, `docs/inventory.md`).

![sidestep, overall](sidestep/sidestep-overview.svg)

Its parts, each a section below:
1. **lookout**: the idle npcs along each walker's path, soon met or holding them up (`SidestepLookout`). A walker looks only when due, not every tick, and only at their rooms' npcs and crowd neighbours.
2. **makeWay**: for each npc found, once per approach (at most every `askedSecs`), asks the nav worker for a step of the kind asked. It takes the step after `reactSecs` (0.05 to 0.15s), if they are still free.
3. **plan**: the worker works out the kind asked for, and tests its step.
4. **perform**: the step, noting home first.
5. **returnBack**: later, unless `stay`, back to their last spot or home.

The diagrams are in `docs/sidestep/`. `diagrams.py` there regenerates heldUp's stages, makeWay's, plan's and returnBack's, writing to the folder it is run from.

## lookout

`SidestepLookout` (`sidestep-lookout.ts`) decides who is in whose way, from its two methods' numbered stages. It is jsh's alone: `sidestep --report` is the way in.

**Walkers.** Only moving npcs look. The lookout keeps them from `started-moving`, `stopped-moving` and `removed-npcs`. Each holds cached candidates: their room, and its doors with the room beyond each. Those are placed when they start and on `enter-room`, never per look. Npcs in a room come from the live `w.npc.roomToNpcs`, and a door's `open` from `w.door.byKey`. Sidestep's own movers, stepping aside or going back, look too by default (`chain`), so one npc's step may set others off through a crowd. Untick `chain` in its pane, or `sidestep chain:false`, and they are passed over (`ownMove`): they make way, never ask for it.

**Manners, not attacks.** Sidestep is for social norms alone. The victim of an attack under way, e.g. a shove walking up to them, makes way for no one (`attack.targetedBy`, `whyNot`'s `attacked`). Others make way for the attacker as for any walker. No one makes way for one stumbling (`ownMove`).
Not yet: a victim unaware of their attacker, e.g. coming from behind, should keep to manners, making way as for anyone. The mark should hold only whilst they sense them (`docs/perception.md`).

**Coming** (`coming`) runs over every walker each tick. Seen from above, with rob (`W`) walking right:

![coming, from above](sidestep/coming-box.svg)

Each npc goes through the stages in turn, and their outcome is tallied for the report (`ComingOutcome`): the test they failed, e.g. `failed-box`, else `passed-coming`.

A wounded npc the walker is on course for, due within `anticipateSecs`, straightens for them (`straighten`, `docs/combat.md`, Wounded), whether or not they are free to make way: until `straightenSecs` (0.5s) past the walker's arrival.

![coming's stages](sidestep/coming-stages.svg)

1. **due:** their next look has come. A walker with no one near looks once a second, not every tick.
2. **candidates:** those in their room, and beyond any open door of it within `reach` whose line their way crosses. So nobody is tested through a wall, and nobody else on the map is tested at all. `reach` is how far they go in `anticipateSecs`, plus both radii: 1.45m walking.
3. **box:** `|dx|` and `|dz|` within `reach`, a cheap square test before any distance or path work.
4. **ahead** of them. Someone behind the walker never needs to move.
5. **free**, and not yet made way for them this approach (`asked`, forgotten once that walker stops, goes or passes them, or after `askedSecs`). **Hemmed** (`hemmed`): the walker's path heads between them and another idle npc, too close together to pass: nearer their midpoint than half the distance between them. They need not have settled, as `heldUp`, so they make way as the walker comes, by a `turn` whatever their kind (`makeWay`'s `only`): a half-step widens the gap enough.
6. **on course:** their path, not just their heading, within both radii and `pathMargin` (0.1m) of them, so their bodies meet. So a walker turning a corner is judged by where they will go. With the fold off (`sidestep on`), a walker grazing them is held up, so a graze counts too.
   - **In a doorway** (`inDoorway`): stood inside a door of the walker's room that their path crosses (`w.e.npcToDoors[key].inside`), they are on course however far their body is from the path. The navmesh's gap through a door is about 0.8m, so one npc in it leaves no room to pass. The path may cross the door beyond that gap, and the crowd then slides the walker into them.
7. **soon:** reached within `anticipateSecs` (0.7s), the gap between their bodies over the walker's speed, and before the walker arrives where they are going.
   - A walker passing through, not arriving (`anim.arrive` false, e.g. a wasd step), has no arrival test. Their path is carried on `reach` along their heading (`carriedOn`), as a wasd step's ends 0.6m ahead. Else stages 6 and 7 failed until they nearly met.
8. **next look:** no sooner than they could reach the nearest candidate, measured as in the box, between `lookSecs` (0.1s) and `lookMaxSecs` (1s). An open door on their way counts as a candidate there, so they look again in time for whoever stands just beyond it. Anyone stopping or going has every walker look at once.

**Held up** (`heldUp`), the fallback each tick, for what `coming` misses, e.g. setting off beside someone. Seen from above, with rob (`W`) slowed:

![heldUp, from above](sidestep/heldup-box.svg)

![heldUp's stages](sidestep/heldup-stages.svg)

1. near: a crowd neighbour within `dist` (0.7m, the crowd's `collisionQueryRange`).
2. ahead.
3. on their way: within both agents' radii plus `pathMargin` (0.1m), so their bodies meet.
   - In a doorway on the walker's way (`inDoorway`, as `coming`), they pass both 2 and 3. A jammed walker's heading wobbles, and their path may miss them whilst the doorway does not.
4. free, and not yet asked by that walker this approach (`asked`, as `coming`).
5. slowed: headway along their path below `slowShare` of their top speed for `lingerSecs` (`headwayOf`). Not their speed: folding round whom they touch, they slide sideways at nearly full speed.

Like `coming`, it asks each npc once per approach. They are asked again once that walker stops, goes or passes them, or `askedSecs` (1s) on if still in the way. So a jammed walker, pushing on with almost no speed, has them make way again, and a `chain` can start. Until then `--debug` says `kate already tried for rob`.

**Free** (`whyNot`) means on the navmesh, idle and stood (or stood pacified, or collapsed and dragged), `stillSecs` past stopping or collapsing (only `ownSettleSecs` past sidestep's own step aside or return), and not already stepping. It tells `moving` apart from `busy` (mid-look or fading). A brush's turn side-on is not busy (`brushing`): a step aside takes it over. On their own way back, neither moving nor settling holds them (see returnBack). The player too, but only `playerStillSecs` (3s) past their own last walk, so their walking always wins. Holding a walker up (`heldUp`), they skip settling, as the walker's move fails `stuck` after 0.8s jammed: so `heldUp` asks even one who has just stopped. They are never sent back (see returnBack), and a hard-pinned npc at a doable (`hardPinned`) is never moved. One brushing past is neither ahead nor on their way. `--debug` says which set it off, e.g. `coming 0.4s`, `coming 0.4s, passing` (a walker passing through, see soon) or `held up`.

**A paused move** (`w.e.pausedMoves`, e.g. `separate`'s yield) is their own way of giving way. The lookout never asks them (`askable`): separate steps a yielder aside itself, else one still braking would be stepped aside for whoever comes up behind. A walker may still bend past them. They skip settling, so may step aside at once, and `returnBack` never walks them home whilst their move is under way, paused or resumed (`w.e.hasPendingMove`): their move takes them on. Other jsh asks for a step at once by `sidestepApi.makeWayNow(w, npcKey, walkerKey, cause, ownSide, only)`, as the lookout would, which says why not when refused, e.g. `stepping` or `sidestep is off`. With `ownSide`, their step keeps to their side of their room's doors, as if shut (the op's `ownSide`), e.g. as `separate` asks of a yielder. With `only`, the step is that kind, e.g. `separate`'s `turn` for a yielder who could not stop in time.

The report tables what `coming` tested: see sidestep --report.

**Bend** (`bendable`): a walker bends round an idle npc on their way via one corner, as one walk (`w.e.redirect`, `docs/npc-moves.md`), so the npc need not step aside. Each walker's own `bend` says whether (`corner`, else `none`, the default), from the pane's **bend** picker or `sidestep bend:corner`, per npc by `for:`.

A slow npc (`anim.pace` under 1, e.g. brain dead) is always bent round, whatever the walker's `bend`: once found `coming`, the walker tries a corner past them (`bendPast`), and asks them to make way only if there is none, or the bend fails. A brain dead body is too slow to step aside in time.

Someone leaning on a wall (`pose … as:lean_wall`) is always bent round too, and is never asked to make way: they are hard pinned.
- Only a pose of their own ends the lean and its pin (`leaveWall`): a move, another clip, a crouch, or a hit's clip. Then they make way as anyone does.
- The wounded are half crouched, and may lean too. Someone or a wall close ahead lowers any other half croucher (`docs/dodgem.md`), but not one leaning, as that would end the lean. They only straighten.
- The corner is on the side away from their wall (`leanOut`).
- A walker held up beside them is already too near for the usual clearance. They bend past by `squeeze` (0.7) of the gap, at most every `askedSecs`.
- By wasd, `dodgem` turns the player instead.

![a bend's corner, from above](sidestep/redirect-corner.svg)

- **Who:** every `lookSecs`, before `coming`, an idle npc within `ahead` (3m) of the walker, ahead of them, their corners passing nearer than both radii and `pass` (0.15m), and free. They need not have settled: a bend moves the walker, never them. Never a walker by wasd.
- **The corner:** `redirect.ts`'s `cornerPast`, as `separate`'s redirect. Beside where the npc stands, towards the walker's route, pushed out until both lines through it clear them by both radii and `pass`. It may add at most `longer` (1m), and the rest of the route must clear them too. The fast worker checks the straight lines reach it (`bendVia`, the `detour` op). It checks the crowd's own corners there and on clear them too: into a doorway they may hug its edge.
- **Not into a step aside:** refused if its lines pass within that clearance of where another npc is being stepped aside to (`stepping`'s `to`), else the walker follows them into it. `--debug` says `t4 doesn't bend past t1: t2 steps aside there`. Nor into a walker coming the other way: refused if they stand within both radii of its lines, e.g. `t0 doesn't bend past t2: t3 walks there`, else the two walk into each other.
- **Meanwhile** the npc counts as asked, so `coming` leaves them be. Refused, sidestep goes on as it would.
- **Once** a walk for each npc. `--debug` says `rob bends past hazmat-2: 0.08m further`, else why not, e.g. `doesn't bend past hazmat-0: their way on passes 0.45m off`.

**Brushed** (`brushed`), each tick, whatever the kind: a walker's arm passing at least `brushDepth` (3cm) into an idle npc's, its arms tested where they will be in `brushLeadSecs` (0.3s) at its velocity, so the brushed turn before contact. Each npc's arms are a line on the floor, hand, elbow, shoulder, across to the other shoulder and down the other arm, from their bones as drawn last frame. Arms are `armHalf` (6cm) either side of it. Each brush is noted once, as it begins, and again only once they part by `brushApart` (5cm). `--debug` says `rob's arm brushed hazmat-0`. The pane's **brushed** picker, or `sidestep brush:turn`, has one not stepping aside at that moment, asked or not, turn towards side-on to the walker's facing, the shorter way round, by at most `brushAngle` (π/4), unless busy. Their facing, not their velocity, which folds round whom they touch: so the two heads are squared, whose corners meet otherwise. The player turns too. A step still being planned does not stop it, as it may find no room: a step taken overrides the turn. A look under way, e.g. a step's last, gives way to it. One just setting off may be brushed mid-way through their opening turn: their walk ends the brush's turn as it starts (`docs/npc-moves.md`, The opening turn). That is the default: `brush:none` leaves them be.

## makeWay

![makeWay](sidestep/sidestep-makeway.svg)

`makeWay` runs for each npc the lookout finds, once per approach. It marks them stepping, so the lookout passes them by until it is over. It sends one `sidestep` plan op to the `fast` nav worker (`worker/sidestep.ts`, `planSidestep`), with the kind and every kind's tuning (`tune`) as its pane says. One still slowing, e.g. a yield paused mid-walk, is planned from where they will stop (`restOf`), else they would step back to where they were. It emits the plan as a `sidestep` World event. With a step, it pauses `reactSecs` (0.05 to 0.15s) so they seem to react, checks `whyNot` again, as they may have been moved or turned meanwhile, and if still free has them `perform` it. The walker walks on.

## plan

![plan](sidestep/sidestep-plan.svg)

The worker works out the kind asked for: where to, else why there is no room. Failing, it tries that kind's `else`, if any, in the same op (`orElse`). Every kind starts from the same ground, worked out once:
- `heading`: the walker's heading (desired velocity, else velocity), else from the walker towards the npc.
- `path`: where the walker stands, their next corners, then a straight leg on to where they go (`pathOnTo`), unless walking by wasd. The crowd keeps only their next four corners, so without the leg a spot on their last stretch looked clear. Then it is carried on `pathAhead` (2m) along `heading`, as a wasd step's path ends only 0.6m ahead. Every test against the walker's path uses it. Whether they come at someone at all is judged by their corners alone (`pathOf`).
- `way`: the direction of the stretch of `path` nearest the npc (`nearestOnRoute`). Round a corner, that is the walker's way past them, not where they head now.
- `across`: the normal of that stretch, towards the npc's side.
- **The way to step**: along `across`, to its outer side. Within `bendNear` (1.5m) of a corner of `path` turning by 20° or more (`bendLeast`), that is the outside of the bend (`outOfBend`, along `a - b` for the walker coming in along `a` and out along `b`), away from the path and what it bends round. Else the npc's own side.
- `walls`: the navmesh's edge within what this kind looks across: 2m (`reach`), `wall`'s `reach` if further, or for `back` the width `max` on.
- `width`: the room across `way` at the npc, the distance to the edge on their side plus the other side.
- Every step is slid along the navmesh (`slideTo`), so it stops at an edge or a door they cannot pass, and must move at least 0.2m (`minMove`) to count.

**Its step is tested** before it is taken. With no room, `to` is `null` and the reason says why, so they stay put and `--debug` says so in red, e.g. `npc-0 didn't avoid rob: wall, held up, against the wall`.
- It must move somewhere: a step to nowhere, e.g. `wall` already `against the wall`, fails.
- A navmesh route to it must exist (`routeOf`, over `pathTo`, navcat's `findPath`).
- Along that route, sampled each 0.1m (`sampleBy`), it must keep `pass` (0.6m) from the walker, who is taken to come `lead` (0.5m) on. Already nearer, it may come no nearer than they stand, less `closer` (5cm).
- Nor may it come nearer where the walker stands than both radii (`bodies`), or than they stand, less `closer`. So it never squeezes past them along a wall: `squeezes past rob 0.27m off`.
- It must end at least `pass` from the walker, or else widen the gap by `gain` (0.15m). So a short step across still makes way as the walker closes, while a nudge into a corner still touching them does not.
- Else it fails as `passes rob 0.31m off`, `ends 0.45m from rob` or `no route` (`tooNear`). So one pressed against an obstacle never walks round it past the walker.
- `tryStep` gives the route, else why. `aside` and `shuffle` keep the route they tried, so the final check tests only the other kinds' steps.

Tuning is in metres, its defaults (`tuneDefaults`) in brackets. The other limits below are constants, in the worker's `sidestepConfig`:

| kind | needs | does | tuning |
| --- | --- | --- | --- |
| `aside` | a spot within 2m clear of the way (`MapSpots.clearOf`), within 45° of the way to step, else room along it | strafe there, facing the walker | `by` (0.8): the step across |
| `turn` | room for a half-step | a half-step off the way, turned side-on | `by` (0.2) |
| `shuffle` | room for a short step across, own side else far side | a strafing `exact` walk there, keeping their facing | `by` (0.3) |
| `back` | narrow across the way, and wider within `max` | on along the walker's way, slid along the navmesh `backStep` at a time so it follows the passage, to where it widens, then `aside`'s `by` across | `max` (3) |
| `wall` | a wall within `reach`, not toward the way | step to it, face out | `reach` (1) |
| `doorway` | an open door of their room within `reach` they may pass, clear of the way | step `through` it, face back | `reach` (2) |
| `stand` | nothing | nothing | none |

**aside**
- First, the nearest spot (`MapSpots.clearOf`, nearest first, at most 4 tried: `spotTries`) that is:
  - within 2m, in their room, and a kind one may stand at (not a doable or a doorway);
  - within 45° of the way to step (`normalCos`), so they step off the walker's path, never along it nor across another stretch of it;
  - at least 0.6m from every leg of the walker's path, and from others and where others are stepping to;
  - reached without passing within 0.4m of the walker, on a straight line, and passing the route test;
  - reached by a short search (`cornersTo`, at most `spotCorners` corners) whose route is at most `detour` (0.5m) longer than the straight line. So a corner into a doorway or a gap passes, but not the way round a sofa.
- Else a `by` slide along the way to step, then the other way, each passing the route test.
- They strafe there, facing the walker.

**turn**
- A `by` half-step across `way` on their own side, at least half of it once slid.
- They turn to face `-across`, side-on to the walker's way, as the step begins (`faceFirst`), and strafe there turning. Being so short, the step usually shuffles: a move does within 0.25m, measured as `|dx| + |dz|`.

**shuffle**
- A `by` step across `way`, on their own side, else the far side, each passing the route test. Failing, it says why for each side, e.g. `own side ends 0.36m from rob, far side no room`.
- They walk there with `move`'s `exact`, strafing, so keeping their facing. Under 0.25m it shuffles, as any short move from rest does.

**back** is meant for corridors: in a narrow way, retreat along it to where it widens, then step aside.
- It needs `width` under `narrow` (1.4m), else `not narrow (Xm)`.
- Then it advances a point (`via`) along `way`, on ahead of the walker, 0.25m at a time up to `max`, each step slid along the navmesh from the last. So the point follows the passage and slides along walls, rather than running straight through them.
  - If a step moves less than a quarter of 0.25m, the passage has ended: `cannot back past Xm`.
  - At each point it measures the width again. The first at least 2m wide (`wide`) is where they go.
- From there it slides `aside`'s `by` towards the roomier side, else `no room aside Xm on`. They strafe both legs, facing the walker.
- With no point wide enough within `max`, it fails as `no wider within 3m`.
- In a room's corner, the width across `way` is usually over `narrow` (`not narrow`). In a narrow corner, `way` points on through the npc into it, so the point soon cannot go on.

**wall**
- The nearest navmesh edge within `reach` that is neither towards the walker's side (`across`) nor back towards the walker (`away`, from them to the npc). So one held up right behind them never steps to the wall they are coming from.
- They slide to the closest point on it and face away from it, strafing and facing the walker as they go.
- Already within 0.2m of it, there is no step (`against the wall`). It also fails with no such edge (`no wall within 1m, off their way`), or if the step would take them nearer the walker's path (`the wall is on their way`).
- Which side is theirs comes from where the walker passes. One walking through their very centre leaves it to chance.

**doorway**
- The nearest door of their room within `reach` that they may pass, that is open (seen through), and whose centre is at least 0.6m from the walker's path.
- They slide `through` (0.5m) it, to the far side from where they stand, which must be reached within 0.25m. Then they face the doorway's centre.
- It fails with `no open door within 2m` if none qualifies. A shut or locked door, or one on the walker's way, never qualifies.

**else**: what a kind tries when it finds no room. `none`, or another kind but `stand`. By default only `aside` has one, `back`, which fails unless the way is narrow. Only kinds with one are kept, e.g. `orElse: {aside: "back"}`. A per-npc rule's `null` overrides a default with none. So one in a cramped room or corridor, e.g. a fresher's neck between the walker and the door, backs out ahead of them. `--debug` names the kind taken, then why the first failed: `rob avoided kate: back, coming 0.1s, narrow 0.0m, wider 0.50m on; aside: no clear spot, nor room either side`. Both failing, it says both.

**stand**: nothing. They hold their ground, and the crowd's avoidance takes the walker round them. It never fails, and prints as green "avoided".

**Collapsed and dragged**: whatever the kind, they scoot `aside`'s `by` along a wall within 0.3m (`hug`), whichever way ends further from the walker's path. Else they go `aside`.

## perform

`perform` takes the planned step, maybe saying a line first (`says`).
- Home is noted before the step (unless `stay`), so one cut short keeps it. See returnBack.
- They strafe to `via`, then `to`, with `shove`, eased round as they go: to face the walker if the plan says (`faceWalker`), else to its `face` from the start (`faceFirst`, `turn`'s). A `shuffle` plan's move is `exact` too, and aims nowhere, keeping their facing. Then they look the way the plan faces (`face`).
- For a runner they step quicker, up to `maxPace` (2) times a walk, so as to be there before the runner reaches them (`paceFor`, their agent's `speedScale`). For a walker they step at a walk.
- A jsh `pose`, e.g. `as:point at:rob`, is kept through the step and the return, as both are `auto` (`docs/npc-moves.md`, Behaviour moves).
- After the step, home's `last` is where they stopped, and its `steps` one more. They settle only `ownSettleSecs` (0.3s) before they may make way again (`ownIdle`). Any other arrival settles `stillSecs` (2s).
- A step cut short says so in red, e.g. `npc-0 didn't avoid rob: turn, step cut short: stuck`. Cut short by `stuck` it still counts: where they stopped is its end. One taken over by another move (`move again`) leaves `last`, so home is forgotten as for any push.

## returnBack

![returnBack](sidestep/sidestep-return.svg)

`returnBack` runs each tick, sending them back as its pane's back picker says. Their first step aside notes where they stood: home. Each later step keeps it, noting where it began (`prev`) and ended (`last`), for whom, and how many. So `last` takes them back to where their latest step began, and `home` to where they first stood, however many steps aside they took. `stay` leaves them where they are.

- They go back once their latest walker has gone (`walkerGone`): `clear` (1.5m) of that spot, or `idle` (1m) of it once the walker has stopped, or sat at a doable off the navmesh, e.g. a sofa, or gone from the World. Both are constants (`sidestepConfig.returns`).
- They walk back (`returnTo`), an `exact` walk landing on the spot (`docs/npc-moves.md`, Exact). After a step keeping their facing (`shuffle`'s), it strafes, keeping it too. One within `returnExact` (3cm) of it is home already. A return broken off keeps home, to try again, but only `returnTries` (2) in a row. One taken over by another move, e.g. a jsh `move`, forgets it (`npc-6 forgets home: moved on`), else the next tick would walk them back over that move, before it had them moving: then they give it up, said as `npc-6 forgets home: gave up after 2 tries`. A step aside starts the count afresh. So a shuffle into place that sticks, e.g. along an edge with someone close, stops retrying.
- A return gives way: returning counts as free, neither `moving` nor `settling`, so a walker coming at them is avoided as usual. A step that interrupts it keeps home's `prev`.
- Whilst `last` or `home` is on, home is kept however far their steps take them, through doorways too. They forget it only on going back, or on being moved off their last step by anything else (`returnSlack`, 0.3m), e.g. a jsh `move`. `stay` clears it.
- `--debug` says when and why they forget it, as `npc-0 forgets home: pushed 0.42m off` in faint yellow. The report lists each home, how far off, after how many steps, and why they have not gone back yet (`due`, `returning`, `settling`, `rob 0.9m from it`...).

## Config and its SkipNet pane

- `sidestep` shows `SidestepDebug` (`sidestep-debug.tsx`) as the **sidestep** tab of SkipNet's **protocols** window (`addProtocol`, `docs/skip-net.md`), beside the others'. It is one column, as wide as its widest row, both pickers stretched to it:
  - a picker of the kind every npc tries next: `aside`, `turn`, `shuffle`, `back`, `wall`, `doorway`, `stand`;
  - a number field for each of that kind's tuning, e.g. `wall`'s `reach`. Its keys stay out of the World, and Enter gives the World the keys back;
  - a picker of that kind's `else` (`orElse`), then the else kind's own fields. `stand` has none;
  - a picker of where they go back to once the walker has gone: `last` (the default), `home` or `stay`.
  - Each picker heads a section. "make way" has a caret, which shows or hides its fields, as last left (`open`).
  - a picker of whether a walker bends round an idle npc, under "bend": `none` (the default) or `corner`. See Bend;
  - a picker of what one brushed does, under "brushed": `turn` (the default) or `none`. See Brushed;
  - a `chain` checkbox, on by default: sidestep's own movers look too, so steps may chain through a crowd.
  - All are kept in `/shared/sidestep` (`debugChoices`), which the watcher and the item both read and write, so a re-run, a hot reload or a page reload keeps them. Tuning added since keeps its default, and any since retired is dropped (`tuneOf`).
  - `sidestep kind:wall back:home reach:2` sets them from jsh (`setChoices`), e.g. for the examples below. A number tunes the kind. One it does not take is refused, listing what it does (`settingError`). `kind:none` is `stand`. `else:back` sets the kind's else, `else:none` clears it.
  - A "per npc in {mapKey}" section lists each npc's own rule on this map, greyed if not spawned, each with an x to remove it. It is not edited here.

### Retired settings

Once tuned in the pane and by jsh, now constants at their defaults, as no one tuned them. To bring one back, add it to `SidestepDebugState` and `ruleOf`, or to `tuneDefaults` and the worker op's `tune`.

| setting | was | now |
| --- | --- | --- |
| `aside`'s `detour` (0.5) | the most a route to a spot may add to the straight line | worker's `sidestepConfig.detour` |
| `back`'s `narrow` (1.4) | they back away only where the way is narrower | worker's `sidestepConfig.narrow` |
| `doorway`'s `through` (0.5) | how far past the doorway they step | worker's `sidestepConfig.through` |
| `clear` (1.5), `idle` (1) | go back once the walker is this far off, or this far once stopped | `sidestepConfig.returns` |
| `angle` (π/4) | the most one brushed turns | `sidestepConfig.brushAngle` |
| `ahead` (3), `pass` (0.15), `longer` (1) | a bend's reach, clearance and longest detour | `sidestepConfig.bend` |

## Per npc

- An npc's own rule overrides the pane's choices for them alone, field by field, e.g. only `kind`. It is kept in `/shared/map/{mapKey}/pred` (`sidestepRules`), so per map, and outlives the npc, so a respawn keeps it.
- A respawn otherwise starts them afresh: their home, why they were skipped and any fall are forgotten (`forget`). Each `lockstep` run starts with one, and its steps are marked `auto`, so a replay has sidestep step them again (`docs/lockstep.md`).
- `sidestep for:rob,kate kind:wall back:home reach:2` sets it, merged into any already there. `sidestep for:rob` prints rob's choices, and `sidestep for:rob reset` drops the rule.
- Each is read live (`choicesFor`): `kind` and `tune` by the npc making way, `back` by the npc going back, and `chain` by the mover. So `for:` needs no restart.
- `sidestep config` (or `cfg`) prints the pane's choices, then, if any, this map's rules as one object by npcKey.
- `sidestepConfig` in `sidestep.ts` holds the rest: `reactSecs`, `back` (the picker's default), `says` and the settle and return constants.
- Keep `reactSecs` short: a walker motionless for `stuckDuration` (0.8s) in all is stuck, and their move fails.
- A running `sidestep --debug` goes quiet once `sidestep.ts` hot-reloads. Kill it and run it again.

## Cost

- **Each tick**, on the main thread: `coming` for each walker due a look, at most every 0.1s and once a second with no one near, over their rooms' npcs; held-up for each walker with crowd neighbours, over those within 0.7m; `returnBack` over the homes kept. Sidestep's own movers are not walkers here, unless `chain`.
- **Once per approach**, per npc asked: one plan op on the `fast` nav worker, usually 1 to 3ms. Its boundary query reaches 2m, further only for `wall` and `back`. A route is path-searched once per step tried, `aside` trying at most 4 spots.
- **Debug only**: `skip`'s words and lines, and the drawing. The worker's `draw` lines and `coming`'s tally are built regardless, but are small.
- The report ends with what it cost meanwhile (`perfStatus`): worker requests per second, the mean and longest plan, from asking to its arrival, so including any queue on the worker, and the mean and longest tick, in real milliseconds.

## Examples

On map `101-only`, the World unpaused, with `sidestep --debug &` running. Each sets the kind, places kate, walks rob to his start, waits for kate to settle, then walks rob at her. rob is moved, never spawned.

`turn`: open floor, rob straight through her.
```sh
sidestep kind:turn back:last
spawn kate at:[15.07,0,18.97]
move rob to:[13.3,0,20.74]
wSleep 2.5
move rob to:[15.95,0,18.08]
# kate avoided rob: turn, coming 0.7s, path 0.00m off
```

`stand`: the same, with `kind:stand`.
```sh
# kate avoided rob: stand, coming 0.4s, holds their ground
```

`shuffle`: the same, with `kind:shuffle`. She strafes 0.3m across, keeping her facing, and back.
```sh
# kate avoided rob: shuffle, coming 0.7s, own side
```

`wall`: kate 0.6m from an edge. rob passes just west of her, so her own side, east, is the wall's.
```sh
sidestep kind:wall
move rob to:[15.42,0,17.5]
spawn kate at:[15.57,0,18.97]
wSleep 2.5
move rob to:[15.42,0,20.3]
# kate avoided rob: wall, coming 0.6s, wall 0.63m
```
rob straight through her centre leaves which side is hers to chance: `no wall within 1m, off their way`. From the wall's side, the step would pass him: `passes rob 0.06m off`.

`doorway`: kate 0.9m from door g0d21, held open, rob passing just north of her.
```sh
sidestep kind:doorway
open --hold g0d21
move rob to:[16,0,17.45]
spawn kate at:[14.75,0,17.3]
wSleep 2.5
move rob to:[14,0,17.45]
# kate avoided rob: doorway, coming 0.5s, door g0d21 open, 0.9m
open --release g0d21
```

`back` needs a way under 1.4m wide, which `101-only` lacks. Not yet set up.

## sidestep --report

`sidestep --debug`, which, as it ends (killed, replaced by another, or `sidestep off`), adds what sidestep did since it began, as coloured tables, written to its tty though the process has ended (`api.writeInfo`): titles cyan, headers grey, zeros dimmed, the `coming` count green. An empty table says `none`. For example:

```
over 102.7s
walkers
  walker  looks   next  doors
  npc-4       0  0.00s      8
tests where each stopped
  npc    tests  box  ahead  free  course  soon  coming
  kate     490  440     26     1      20     2       1
  npc-1    457  357     35    19      39     6       1
asked
  npc   walker  ago   now
  kate  rob     0.4s  moving 0.3s
homes back: home
  npc   off    steps  fails  why not back yet
  kate  0.31m      1      0  rob 1.1m from it
cost (real ms)
         count     /s    mean    most
  plans      3    0.0  1.80ms  2.90ms
  ticks   6100  120.1  0.04ms  0.31ms
```

- `over`: game seconds covered.
- walkers: each moving now, bar sidestep's own movers unless `chain`. Their looks by `coming`, when the next is due, and how many doors of their room they watch. A red `moving but untracked` names any moving npc the lookout missed: it never looks for them.
- asked: each npc asked to make way within `askedSecs`, or still making way, and whether free to again (`free`, `settling`…). One making way shows its stage and for how long (`planning`, `reacting`, `moving via`, `moving`, `looking`, kept in `s.stepping`), with `(respawned)` if the npc has been respawned since. One stuck at a stage is never asked again until `sidestep` is re-run.
- tests: each npc `coming` tested, from any walker, with each outcome's count in test order (`ComingOutcome`). `box` … `soon` are where a test stopped them; `coming` is how often they were asked to make way. Mostly `box` is right: it is the cheap first test. Npcs in one room share a count, as every look tests them all. Held-up is not counted here: see `--debug`.
- homes: each npc with a home to go back to, how far off, after how many steps, failed returns in a row, and why not back yet (`due`, `returning`, `stepping`, `settling`, `rob 1.1m from it`…).
- cost: plans are worker requests, timed from asking to the plan's arrival, so including any queue on the worker. Ticks are sidestep's own, on the main thread. See Cost.

## Debug

`sidestep --debug [npcs…]` says each choice until killed, as `kate avoided rob: wall, coming 0.4s, wall 0.28m`, else `kate didn't avoid rob: back, held up, not narrow (3.6m)`. "avoided" is green and "didn't avoid" red. Whilst it runs, the reasons none was made are said too, as they change, in faint yellow between the names (`skipSays`): `kate avoiding rob`, `kate already tried for rob`, `rob passed near kate`, `kate clear of rob`, `rob moves ignoring kate`, `kate too busy for rob`, `kate settling, ignores rob`… Each choice draws for `debugSecs`. A line names its role (`WW.SidestepRole`), and `--debug` colours it for the theme shown (`debugPalette`): the colours below are the dark theme's, vivid ones on light. Lines are wider and opaque on light too (`lineStyles`):

- blue: the walker's path, then dashed and without discs, the `pathAhead` it is taken on. A line's own `dash` and `discRadius` override `--debug`'s style. `Polyline.dash` (`Debug.tsx`) is drawn in the shader
- grey: room across it each side, up to the boundary's reach (2m for most kinds)
- red: the wall or door frame used
- green: their step, as the route it walks, via any `via`
- violet: their facing after
- held-up's skips, each with the walker's path (`skipStyles`):
  - faint green: `kate clear of rob`, the gap from them to the walker's path (`nearestOnRoute`), over 0.5m so their bodies won't meet
  - dashed amber: `rob passed near kate`, from the walker to them, level with or behind his heading
- teal: their way back, said as `kate returns: last 0.8m, rob 1.6m off` or `kate returns: home 1.2m after 2 steps, rob stopped 1.1m off`, else `kate didn't return: …` in red

Each plan's lines replace that npc's last, all of a tick's drawn together in one redraw (`flush`, `w.debug.setPolylines`, where `null` removes a line). It asks only for a frame (`w.r3f.invalidate`). `w.view.forceUpdate` would run a tick, whose events queue another `flush`, freezing the page. With `chain`, skips whose walker is sidestep's own mover go unsaid and undrawn: in a crowd there are too many. For a big crowd, `sidestep --debug:rob` keeps it to what involves rob, and `--debug:rob,kate` to either. Choices are World events (`key: "sidestep"`), so `events` shows them too. One `--debug` runs at a time: a new one ends the last (`endDebug`), whose cleanup leaves the new one's listener be.

## Hot reloads

Saving `sidestep.ts` swaps in the new module without reloading the page. Sidestep's tick and listener stay, running the code they were made with. The module's own variables start afresh.

So the running watcher, its lookout and state (`Watcher`), is kept on its tick, and every caller finds it there (`watcherOf`). Kept in a module variable, it would be forgotten by a reload whilst the tick ran on. Then, until the next `sidestep`:
- `separate` would yield to someone mid-step aside, as `sidestepApi.isStepping` would say they are not.
- `separate`'s paused yielder would stay where they are, as `sidestepApi.makeWayNow` would answer `sidestep is off`.
- `sidestep for:rob` and `sidestep config` would show the defaults, not the running choices.
- A `sidestep --report` started then would table nothing.

To run the new code, run `sidestep` again. It installs a fresh tick and listener from the current module, and carries the running state on, so steps under way and homes are kept. Only the lookout starts afresh.

## Auto-exit

`sidestep` also walks idle npcs out of rooms with `auto-exit`, by default (`leave`, `sidestep leave:false`). See Max walkers in `docs/npc-placement.md`.

## Walking scenarios

jsh `debug_walks` (`debug-walks.ts`, run by `debug.ts`) walks a crowd through set scenarios, flagging any that go wrong. Run it with `sidestep` and `separate` on, as the default profile has them, and their `--debug` too to see why.

```sh
debug_walks                       # lists this map's scenarios
debug_walks run &                 # runs them all, one line each, then those flagged
debug_walks run from:12 &
debug_walks run 41                # one alone
debug_walks run 41 record:walk-41 # one alone, as a lockstep recording saved by name
```

- Each map's scenarios are data, `debug-walks.{mapKey}.json`. Only `102-only` has any: 64, in two corridors, a room and doorway `g0d35`.
- A scenario is `{ name, starts, goals, fast, delays }`, one entry per npc. A `null` goal stays idle.
- They are head-ons, a line whose leader stops short, walkers through idle npcs, converging, a room swap and the doorway.
- Each spawns 2 to 5 npcs, `t0` to `t4`, points the camera at them, waits `delays`, then moves them, running if `fast`.
- It flags a stall (walking under 0.15m/s for 0.5s), a weave (heading over 25° either side of the goal within 2s), a failed move, and a timeout (16s).
- Follow is off whilst it runs. Whilst Claude drives the page, the "mcp testing" banner names each scenario.
- A kill removes `t0` to `t4`.
- `record:` respawns everyone in place first (`lockstepApi.record`), so the recording starts with the scenario's npcs. It leaves lockstep on.

## Known limits

**Two idle npcs just stopped across a walker's way.** `lockstep play scenario-46` (`V converge n5 r2`): `t4` and `t3` stop side by side in the vertical corridor as `t1` comes, 0.36m apart between bodies, `t4` against the navmesh's edge. `t1` is held up until `t3` steps aside.

- A bend goes round one npc, via one corner. Round `t4` its only corner lies in the gap, too narrow for `t1`.
- `t3` has only just stopped, so `coming` leaves it be until `stillSecs`: only held up does it step aside.
- `hemmed` misses it: `t3` is still arriving as `t1` bends, and `t1`'s route has no corners just after a resume.
- Tried and dropped: retrying the bend once past the first, chained corners, a shorter settle when a walker comes, pausing the walker, a smaller `pass`, and walker priority. Each fixed one part and broke another, e.g. `separate` yielding the walker to the npc stepping aside.
- Likely needs a route that treats idle npcs as obstacles, or the npcs settling into place before a walker reaches them.
