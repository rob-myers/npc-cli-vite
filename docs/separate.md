# Separate

jsh `separate` (`packages/cli/src/jsh/world/separate.ts`, sourced and run by the default profile, as `separate on`, as is `sidestep on`) watches walkers for four things. Two might meet head-on, two might be jammed, one might follow another too closely, or several might crowd one spot. It responds as its SkipNet pane says (see Responses), by default to a head-on alone, by `yield`. It is a keyed tick. `separate --debug` is a process besides, running until killed: it draws what it sees, and says each sighting as it begins, and a jam as it ends, e.g. `jam kate/hazmat-0 over, 0.4s`. Killing it leaves `separate` on. From its first run, a hud-toast stays over the bar: `separate`, green whilst on, with a power button, as `sidestep`'s (`docs/sidestep.md`).

```sh
separate           # watch, as separate on: a running one is kept
separate on head-on:yield who:key   # watch and respond, setting the pane's choices
separate --debug   # watch, drawing and saying what it sees, until killed
separate log       # tables what it saw since the last reset
separate reset     # starts afresh: counts cleared, those it paused walked on
separate off
```

The diagrams are in `docs/separate/`. `diagrams.py` there regenerates them, writing to the folder it is run from.

## Walkers

A walker is an npc with an agent, moving (`isMoving()`) and with corners left. Each look takes them from those the World says are moving (`w.e.moving`, kept as `started-moving` and `stopped-moving` go out), never every npc. It looks at them every `lookEverySecs` (0.1s) of game time, so not whilst paused.

`--debug` draws every tick all the same, from where the npcs are now, so its lines never jump with the looks. A head-on's ring is a prediction, not where anyone stands, so it eases to each new one (`meetEaseSecs`).

A walker's **route** is where they stand, then their corners (up to four, `docs/navcat.md`). Head-ons and too close both read it.

## Head-on

![head-on](separate/head-on.svg)

Two walkers are about to meet, coming at each other (`headOns`). Each pair within `range` (2.5m) is tested, or further for a pair closing fast: as far as their two speeds take them in 0.85s, so a yield is seen in time:

1. Each walks on along their route at their current speed, standing still after the last corner. Under `speedMin` (0.1 m/s) they are not taken to be going anywhere.
2. Where they come nearest within `lookSecs` (2s) is found in closed form, one straight stretch at a time (`meetingOf`).
3. It is head-on if that is later than now, their centres are within both radii of each other, so their bodies would meet, and there they go more than 120° apart (`facing`, a dot product under -0.5). Nearer than both radii plus `margin` (0.3m), they just brush past, left to the crowd and sidestep's brush.

Nearest now means they are already parting, so it is not one.

`--debug` draws each one's route, blue and green, and an amber ring where they come nearest: inside it, they would touch.

Who would yield is never the player, else whoever is further from their destination. It is only shown, in the status's **now** table.

## Too close

![too close](separate/too-close.svg)

A follower is less than `closeGap` (1m) behind a leader going their way (`tooClose`). The gap is between their bodies, i.e. the distance less both radii.

1. The leader is on the follower's route ahead: its nearest point is within both radii plus `margin` (0.3m) of them, and past where the follower stands.
2. The leader goes the follower's way: the start of the leader's route is within 60° of the follower's route there (`sameWay`, a dot product of at least 0.5).

One coming the other way along the route is not too close: that is a head-on. Each follower has one leader at most, the nearest.

`--debug` draws a dashed amber arrow from follower to leader.

## Jam

![jam](separate/jam.svg)

Two walkers are touching, each still steering into the other (`jams`).

1. Their centres are within both radii plus `jamMargin` (0.1m).
2. Each one's desired velocity, the way they want to go before the crowd's avoidance, is within 60° of the other (`into`, a dot product of at least 0.5).

The crowd may be moving them some other way meanwhile, e.g. both sliding along together. Two passing each other are not jammed, as neither wants to go into the other.

A brief brush shows as a jam for a tick or two. A long one is trouble. Two walkers each folding round the other to the same side used to slide along together for seconds, until the navcat patch had walkers both slide to their own right (`docs/navcat.md`, The patch, 4).

`--debug` draws a red ring round them.

## Busy

![busy](separate/busy.svg)

`busyCount` (3) or more walkers bunch up, each within `busyWithin` (1.5m) of another, centre to centre (`busySpots`). A chain counts as one cluster, so its ends may be further apart.

`--debug` draws a purple ring of radius `busyWithin` round their mean.

## Status

`separate log` tables what it saw, in game time since it started or the last `separate reset`. `separate reset` starts it afresh, as `off` then `on` would.

A sighting is counted once from when it is first seen until it is gone. Seen again later, it counts again (**times**).

| Table | Columns |
| --- | --- |
| head-on | pair, times, **seen ahead**: how long before meeting it was first seen, the least of each time |
| too close | follower, leader, times, **least gap** |
| jammed | pair, times, **longest** |
| busy | walkers, where, times, longest |
| now | what the last look saw, with who would yield a head-on |
| cost | the tick's real milliseconds: how many ticks, the mean and the most |

A head-on seen only a little ahead was seen late, e.g. one walker turning a corner into the other.

## Responses

Whatever the response, a wounded walker in any sighting straightens (`straighten`, `docs/combat.md`, Wounded), renewed each look, so they never lean into the other.


Its pane, the **separate** tab of SkipNet's **protocols** window (`separate-debug.tsx`, shown by `separate` or `separate on`, `addProtocol`), sets how it responds to each kind of sighting. The limits it watches by are constants (Tuning). A choice applies at once, and is saved at `/shared/separate`, so a re-run or a reload keeps it (`settingsOf`). jsh sets the same, e.g. `separate on head-on:yield who:key within:1.5 back:home`, refusing a key it lacks and listing those it has (`setSettings`). A head-on's response starts at `yield`, and too close's at `none`. The pane also counts each kind seen and acted on.

![a head-on: how separate responds](separate/headon-response.svg)

**head-on: `yield`.** One of the two pauses their move (`w.e.pauseMove`) once the meeting is `within` (1s) away, though seen up to `lookSecs` ahead. They walk on (`w.e.resumeMove`, retried whilst refused, e.g. mid-step) once clear: walking on along their route at their move's pace, they would meet no walker coming at them (`meetsWalkingOn`), not just the one they paused for. Meeting is coming within both bodies, `margin` and `slack` (0.2m), unless going their way. Those walking on this look count, so two paused never set off into each other. After `maxSecs` (3s) they go anyway, but never into a meeting `within` away.
- None yields to one about to stop (their route left under the redirect's `stillWithin`, 0.3m), e.g. finishing a walk with a short correction across another's way. The crowd's avoidance suffices, else a redirect. Nor to one stepping aside (`sidestepApi.isStepping`): they make way already.
- `who` yields: `further` from where they go (the default), `closer` to it, or the later npcKey (`key`). Never a player walking by wasd: those walks never arrive, so cannot pause. Nor an attacker walking up to its victim (`attack.acting`): the other yields.
- One who cannot stop before the meeting (their speed over `maxAcceleration.idle`, e.g. a runner) does not yield if the other can: the other yields in their place. If neither can, the one chosen still yields and brakes, and their step aside is a `turn`, side-on (`makeWayNow`'s `only`).
- It asks `sidestep` to step them aside at once (`sidestepApi.makeWayNow`), but only once the other's corners pass within both bodies and `margin` of them (`cornersReach`), retried whilst refused.
- Their step keeps to their side of their room's doors (`makeWayNow`'s `ownSide`).
- Stepped aside, their old route starts where they no longer stand. So, still, they ask the fast worker for their first corners afresh (`corners` op, `refreshRoute`), a bounded search to where their move goes (`Paused.dst`), and wait for it.
- `back`: with `stay` (the default) they walk on from wherever sidestep stepped them: sidestep never sends a paused npc back (`returnBack`). With `home`, they are first shoved back to where they paused.
- A paused npc is no walker, so it keeps them itself (`s.paused`), with their route and speed as they paused, and yields one of a pair once a meeting: not again within twice `maxSecs` (`actedAt`, kept from one sighting of them to the next).
- A respawn forgets an npc, and the next look comes at once (`forget`), so each `lockstep` run looks on the same steps.
- `--debug` says `hazmat-1 yields to hazmat-0, meeting in 0.9s`, `hazmat-1 walks on`, and why a step was not yet taken, e.g. `not stepped aside yet: busy`.
- The bar's options menu has a **separate** option from its first run, checked whilst on, running `separate on` or `off` (`powerOption`).
- `separate off` walks on whoever it paused. `separate log` tables those paused, for whom, how long is left, and `back`.

**too close: `slow`.** A follower too close behind a leader going their way slows, to `least` (0.4) of their top speed at no gap, full speed at `closeGap`, eased over `easeSecs` (0.3s) (their agent's `speedScale`, patched into navcat, `docs/navcat.md`). Side by side, each is behind the other, so only the one `who` yields slows. Never a player walking by wasd, nor an attacker. They ease back once clear. `--debug` says `hazmat-0 slows behind hazmat-2`.

**head-on: `redirect`**, its own picker beside the act, takes either or both, both by default:

- `head-on`: if one of a head-on pair is about to stop (their route left under `stillWithin`, 0.3m), the other bends via one corner round where they stop, as one walk (`w.e.redirect`, `docs/npc-moves.md`), before the act.
- `stopper`: a follower too close bends likewise round a leader whose stop is on their route (`stopsInWay`), else they would shove past them. Only if they would get there before the leader has stood `stoppedSecs` (0.5s), each at their move's pace: a leader long stood is idle, and the crowd steers round them. Once a move (`bentTo`, the walker's goal as bent, kept from one sighting of the pair to the next).
- Both run in `redirectPast`, before `slow`, which would mark a follower acted.

![a redirect's corner, from above](sidestep/redirect-corner.svg)

- The corner is both radii and `pass` (0.15m) from where they stop, towards the walker's route, so the bend is small.
- It must add at most `detour` (1m) to the walker's way to their next corner, and a head-on's meeting must be at least `soonest` (0.3s) off.
- The fast worker's `detour` op checks straight lines reach it and on from it (`slideTo`), and that the crowd's corners there and on clear the other (`cornersTo`). Meanwhile the act waits. Shared with sidestep's bend: `redirect.ts` (`cornerPast`, `bendVia`).
- Tried once a sighting. Refused, the act runs. `--debug` says `rob bends past hazmat-2, 0.40m further`, else why not, e.g. `not redirected past hazmat-2: detour 1.40m`.
- jsh: `separate on redirect:head-on,stopper`, `redirect:stopper` for one alone, `redirect:none` for neither.

**Not yet:** waiting at a busy spot's edge, and a jam's fallback pause.

## Tuning

The pane's settings start from `settingsDefaults`. The rest are constants in `separateConfig`, at the foot of `separate.ts`: the watching limits (`watch`), a redirect's (`redirect`), and the colours, heights and timings of drawing.

### Retired settings

Once in the pane and jsh, now constants or gone, as no one tuned them. To bring one back, add it to `SeparateSettings`, `settingsDefaults` and `setSettings`.

| setting | was | now |
| --- | --- | --- |
| `step` (`now`) | when sidestep steps a yielder aside: at once, or `near`, by its own timing as the other comes near | always at once. For `near`, start a pause with `stepNow: false` |
| `side` (`own`) | whether a yielder's step keeps to their side of their room's doors, or may go through one (`any`) | always their own. For `any`, pass `makeWayNow` `ownSide` as `false` |
| `slack` (0.2) | how much wider than `margin` a yielder needs to walk on | `separateConfig.slack` |
| `easeSecs` (0.3) | how fast a slowed walker's speed eases | `separateConfig.easeSecs` |
| `stillWithin`, `pass`, `detour`, `soonest` | a redirect's limits | `separateConfig.redirect` |
| `range`, `margin`, `lookSecs`, `facing`, `sameWay`, `closeGap`, `jamMargin`, `into`, `busyCount`, `busyWithin`, `speedMin` | the pane's "watching" section | `separateConfig.watch` |
