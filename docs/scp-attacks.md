# Attacks

An npc attacks another by jsh `act`, e.g. an SCP shoving a D-class. Carrying someone off is jsh `grab`, below. Its clips are lazy, in `current-lazy.glb`, and each victim's half is a clip of its own (`docs/blockbench.md`, The victim rig).

The code is `components/npc-shove.ts`, the per-npc state and its per-frame work `components/npc-attack.ts`, the tuning `shoveConfig` in `const.npc.ts`. `w.e.shove` routes to it, and each shove emits `npc-shoved` (`{ npcKey, by, down, way }`).

## The shove

```sh
act scp-682 shove:d-0          # done as the hands land
act scp-682 shove:d-0 wait     # done once its effect is over
act scp-682 shove:d-0 by:2     # stronger: stumbles up to 2m
act scp-682 shove:d-0 down     # knocked over, alive
```

1. **Clips.** It waits for the lazy clips (`w.npc.untilLazyClips`), loading them if need be. Suppressed, it fails `lazy clips suppressed`.
2. **Who.** The victim must stand free: not hurt, dead, downed, stumbling or hard pinned, e.g. sat. Else `not shovable`.
3. **Reach.** Mid-attack from here (`whileActing`), its victim makes way for no one (`docs/sidestep.md`), and `separate` never has it yield. Both agents' radii plus `reachGap`, give or take `reachSlack`, so a big SCP stands off further. It needs a clear line to them too (`lineClear`): no wall, nor a door shut or shutting. Not ready, it walks straight up to them, else round by the navmesh, e.g. through a door, until ready. Failing that, `out of reach`.
4. **Contact.** It turns to them, plays `attack_shove`, and glides hard pinned so its hands meet their chest `hitSecs` in (`glide`, ending `contactAt` apart, scaled by its width). The crowd neither pushes it off its line nor shuffles it off them. It follows through, then is pinned softly where it stands (`unpin`).
5. **The push** is the attacker's facing. The victim flinches at the chest (`pushFlinch`), less with a wall close behind.

**Statues** (`npc.isStatue`, a skin with `move=warp`, e.g. 173) never play an attack clip. They hold one frame of it, `statueFrames`, as their rest (`attack.statue`, `tickStatueHold`). So 173 arrives posed, hands out, and the hit lands at once. Once the shove's effect is over it snaps back to its rest pose (`endStatueHold`), never left reaching out.

## The stumble

Driven by hand, not the crowd: the victim is hard pinned and moved each frame (`stumble`).

- **How far.** `stumbleBy` (1m), or `by:`. Planned up front (`planStumble`, `roomToStumble`), slid along the navmesh so a wall or table edge turns it. A wall stops it `wallLean` short, as its clips lean the way they go. A door they may open is passed, and opened as they set off (`openDoors`). A locked one stops it.
- **Speed.** It sets off at `stumbleSpeed` as the hands land, keeps it up, then brakes hard to rest: no long creep on stalled feet. A shorter or longer stumble, e.g. `by:` or a knock-on, scales it by the root of the distance.
- **Gait.** The way they are pushed, in their own frame, picks `back`, `forward`, `left` or `right`. A jolt (`attack_stumble_{way}_victim`) for `joltSecs`, then its loop, paced to their speed by `stumbleStride[way]`. Each step is slid along the navmesh from where they are, so they follow a wall round rather than cut across it.
- **Crouched,** they stay so, in their crouch's gaits, less far (`crouchedKeep`) and slower.
- **The end** fades into their rest pose over `recoverSecs`. Hit, or sent on a move mid-stumble, theirs takes over.
- **A statue** barely moves: it slides `statueBy` (0.15m) as it stands, with no jolt, loop, brace or flinch. It knocks no one on, and `down` slides it too, as it never falls.

**Knock-on.** Whom they meet is knocked on as the bodies touch, and they follow them to where that stumble ends.

- Met is within `meetRad` (40°) of their line. Further off, they graze past and the crowd nudges them aside.
- One deep by default: a knocked-on npc meeting another flinches them. But the victim goes at least `leastBy` (0.5m), walls allowing, so the chain goes on as far as that takes, at most `maxKnockOns` npcs.
- Whom they meet who cannot be shoved, e.g. sat, only flinches.

**Bracing.** Stood with under `braceUnder` (0.15m) of room, they brace in place instead: `attack_brace_{way}_victim`, a teeter from the ankles and a catch. It never reaches towards the shover, only the way they are pushed.

## Knocked down

With `down` they fall as the dead do, alive (`knockDown`, see `docs/deaths.md`). A door they may open along the fall is opened first, so it fits through. They lie `downSecs` (3s), eyes open, then get up (`attack.downed`, `tickDowned`). Killed whilst down, they stay dead where they lie. A reload stands them up, as only the dead are saved.

## Grab and carry

```sh
grab rob with:scp-1000          # scp-1000 carries rob off to a room nobody sees
grab rob scp-1000               # the same
grab rob with:scp-1000 calmly   # walks, rather than runs
```

An attacker grabs its victim, lifts them, and carries them to a room the player can't see. It shuts the way in behind them, then leaves them dead, else as `w.e.carryDecide` says: `kill` (the default), `unconscious` or `escape`. What happens there is never shown.

The lifecycle is jsh: `grabbing` in `jsh/world/grab.main.ts`, a state machine other behaviours call directly. `grab` (`grab.ts`) is a thin command over it. It drives the World's primitives, which only hold and move: `w.e.grab`, `w.e.move` (which carries whoever it holds) and `w.e.letGo`, in `components/npc-carry.ts`, the pairing in `components/npc-pair.ts`.

1. **Who.** The victim must stand free, as for a shove, and not be a statue. Else `not grabbable`. The attacker must stand free too, holding no one, and never be a statue (`a statue cannot grab`).
2. **The grab** (`w.e.grab`). It walks into reach, then glides to exactly `pairAt` (where the victim rests in its clips, 0.6m), turning them round by the shoulders first if they face away (`attack_grab_turn`, else its mirror), and lifts them (`attack_grab_stand`). Mid-attack from here (`whileActing`), its victim makes way for no one (`docs/sidestep.md`), and `separate` never has it yield. Paused on the way, it starts afresh on resume. Killed before they're held, nothing is left to undo.
3. **The pair.** The victim leaves the crowd (`attachPair`). Each tick, after the attacker's, they are placed in its frame by `pairAt`, and their half of its clip plays on its clock (`tickHeld`). Their npc is moved to their body, so their shadow and selector follow (`centreHeld`). A taller attacker lifts them by its extra height (`raised`). `w.e.move` refuses them (`held`). A raised phaser is lowered.
4. **Holding.** Held, the attacker's rest is its hold (`pair.hold`, `attack_grab_hold`): the victim struggles in its arms. A leaning SCP with an upright idle (`{prefix}_breathe_avoid`, e.g. scp-106, scp-096) stands on it instead, drawn up, the hold laid over it. Walking up, lifting and carrying, it leans back by as much (`tickUpright`), so its head clears theirs. With someone just beyond them (`frontWithin`, 0.8m), it pulls them in (`attack_grab_hold_back`), until all are `frontLetGo` (1m) away, moving or not (`tickCarrying`). Its pose having no victim half, e.g. walking or reeling from a hit, they play its hold's half on their own clock (`heldKeyOf`).
5. **Carrying.** A paired attacker runs as any other, `w.e.move`, unless `calmly` (the walk up too). Its hold's arms are laid over its gait (`setUpper` both sides), and they go with it. Its agent stands midway to their body, so the crowd keeps off both (`agentShift`, `docs/navcat.md`). Paused (`kill --STOP`), its move ends and it stands holding them. Resumed, it walks on.
6. **Where.** `grabbing.chooseRooms`: nearby rooms by the room graph, nearest first, unseen by the player (`w.e.roomsInView`) and with no lit npc in or near (`w.e.litRooms`), and not tiny: a floor of at least `minFloorArea` (8m², so no fresher or locker), each with a navmesh point inside (`pointIn`). A room it can't reach (`locked`, `room full`) is passed over for the next.
7. **The door.** On the way, each door they leave the doorway of is shut at once, unless someone else is in it (`shutAsTheyGo`). A held door is shut too, and stays held. Arrived, if the room has one doorway open or shutting (a double door's halves, or a hull door's twin, counting once), it waits for the doorway to clear, shuts it, and waits until it's shut (`shutBehind`).
8. **The outcome** (`grabbing.decide`). Seen (either lit, or the room in view), only a throw (`attack_grab_drop`: dead, else unconscious) or a put-down (`escape`) plays. Unseen, they're laid there at once, dead or unconscious (`letGo`, `dropPair`). Escaping, they're put down and run back out.

**Killed** (the `grab` job), it puts them down alive (`attack_grab_release`, `releasePair`).

**Shot.** Whoever is hit reacts. Still paired, either only flinches over the hold, so neither's head swings into the other. Let go, a hit plays as any other. Whether it lets go is `w.e.carryInterrupt` (`{ npcKey, carrier, victim, outcome }`), else a `down` or `kill` of either, as the shot's outcome is decided (`w.phasers.decide`, else the debug phaser badge). Let go, they stand back in the crowd at once (`letGoAt`), unless hit themself, and `grab-interrupted` is emitted. The job ends `interrupted`.

**The throw** turns them both about it first, least first, so they fall back with room (`fallTurn`, `fallsBackFrom`). As it begins, whoever stands where they will fall steps aside (`inTheWayBack`). They slide as they fall to lie clear of walls and anyone left (`lieShiftBack`). The drop ends on `die_back`'s last frame, and `restoreDead` lays them there, saved with the map. Unconscious, they're downed until revived. A reload stands them up.

The grab's clips (`attack_grab_*`) load with `current.glb`, not lazily, so any behaviour may grab at once.

## Per frame

`npc-animation`'s `tick` runs these hooks for this. Each returns at once for an npc not in an attack:

- `tickStatueHold`, before the mixer: a statue's held frame.
- `tickHeld`, before the mixer: a held victim placed and kept in step.
- `tickSettle`, after `tickFall`: the hold on a risen npc's root fading out (`docs/deaths.md`).
- `centreHeld`, after the mixer: a held victim's npc moved to their body.
- `tickDowned`, inside `tickHurt`: knocked down.

The glide and the stumble wait on `w.npc.nextTick()`, one step per frame for each npc in a shove.
