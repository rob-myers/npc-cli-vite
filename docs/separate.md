# Separate

jsh `separate` (`packages/cli/src/jsh/world/separate.ts`, sourced by the default profile, off until asked) watches walkers for four things. Two might meet head-on, two might be jammed, one might follow another too closely, or several might crowd one spot. It only sees, as yet: nobody is moved. It is a keyed tick. `separate --debug` is a process besides, running until killed: it draws what it sees, and says each sighting as it begins, and a jam as it ends, e.g. `jam kate/hazmat-0 over, 0.4s`. Killing it leaves `separate` on. From its first run, a hud-toast stays over the bar: `separate`, green whilst on, with a power button, as `sidestep`'s (`docs/sidestep.md`).

```sh
separate on        # watch
separate --debug   # watch, drawing and saying what it sees, until killed
separate status    # tables what it saw since the last status
separate off
```

The diagrams are in `docs/separate/`. `diagrams.py` there regenerates them, writing to the folder it is run from.

## Walkers

A walker is an npc with an agent, moving (`isMoving()`) and with corners left. It looks at them every `lookEverySecs` (0.1s) of game time, so not whilst paused.

`--debug` draws every tick all the same, from where the npcs are now, so its lines never jump with the looks. A head-on's ring is a prediction, not where anyone stands, so it eases to each new one (`meetEaseSecs`).

A walker's **route** is where they stand, then their corners (up to four, `docs/navcat.md`). Head-ons and too close both read it.

## Head-on

![head-on](separate/head-on.svg)

Two walkers are about to meet, coming at each other (`headOns`). Each pair within `range` (2.5m) is tested:

1. Each walks on along their route at their current speed, standing still after the last corner. Under `speedMin` (0.1 m/s) they are not taken to be going anywhere.
2. Where they come nearest within `lookSecs` (2s) is found in closed form, one straight stretch at a time (`meetingOf`).
3. It is head-on if that is later than now, their centres are within both radii plus `margin` (0.3m) of each other, and there they go more than 120° apart (`facing`, a dot product under -0.5).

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

`separate status` tables what it saw, in game time since `separate on` or the last status, then starts counting afresh. Anything still in sight carries over, counted once.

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

## Tuning

All in `separateConfig`, at the foot of `separate.ts`. It hot-reloads, and `separate on` again takes the new values.
