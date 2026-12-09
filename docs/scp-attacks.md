# Attacks

An npc attacks another by jsh `act`, e.g. an SCP shoving a D-class. Its clips are lazy, in `current-lazy.glb`, and each victim's half is a clip of its own (`docs/blockbench.md`, The victim rig).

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

## Pairing

`components/npc-pair.ts` holds one npc in another's attack, for a clip with a victim half. Nothing pairs yet: the SCPs' own attacks are to come.

- `attachPair(by, victim, twist)` takes the victim out of the crowd. Each tick, after the attacker's, `tickHeld` places them in its frame by `pairAt` and plays their half of its clip in step. `centreHeld` then moves the npc to their body, so their shadow and selector follow.
- A taller attacker lifts them higher (`raised`). A `_turn` clip twists them round, and from a `_drop` they fall at `dropLetGo`.
- `releasePair` lowers them onto their feet by a clip, `dropPair` leaves them dead or unconscious, and `letGoAt` lets go at once.
- Held, they refuse moves (`held`), and neither is faded to a legal place (`ensureLegalPosition`).

## Per frame

`npc-animation`'s `tick` runs these hooks for this. Each returns at once for an npc not in an attack:

- `tickStatueHold`, before the mixer: a statue's held frame.
- `tickHeld`, before the mixer: a held victim placed and kept in step.
- `tickSettle`, after `tickFall`: the hold on a risen npc's root fading out (`docs/deaths.md`).
- `centreHeld`, after the mixer: a held victim's npc moved to their body.
- `tickDowned`, inside `tickHurt`: knocked down.

The glide and the stumble wait on `w.npc.nextTick()`, one step per frame for each npc in a shove.
