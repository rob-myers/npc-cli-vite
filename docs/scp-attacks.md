# Attacks

An npc attacks another by jsh `act`, e.g. an SCP shoving a D-class: the shove and the bite exist yet. Its clips are lazy, in `current-lazy.glb`, and each victim's half is a clip of its own (`docs/blockbench.md`, The victim rig).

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

## Grab attacks

```sh
act scp-682 bite:d-0          # dropped dead
act scp-682 bite:d-0 faint    # dropped unconscious, until revived
act bite scp-682 d-0          # the same, verb first
act scp-682 choke:d-0         # held up by the throat instead
```

A grab attack walks up, seizes and lifts its victim, attacks, then throws them down. Each kind has its own clips (`grabClips`): the bite, `attack_crush_*`, and the choke, `attack_choke_*`. The steps below are shared, named by the bite's clips. The code is `components/npc-grab.ts`, the pairing `components/npc-pair.ts`, which knows a clip by its suffix (`_stand`, `_hold`, `_drop`, `_release`). `w.e.grab` routes to it, and each emits `npc-bitten` or `npc-choked` (`{ npcKey, by, faint }`).

- **Paused** (`kill --STOP`), it holds them as they struggle (`attack_crush_hold`, a loop), then plays on from where it was (`holdOn`). With someone just beyond them (`frontWithin`, 0.8m), it leans back, drawing them in (`attack_crush_hold_back`), until all are `frontLetGo` (1m) away. A statue holds its frame. Paused on the walk, the bite starts afresh on resume. Once their eyes shut, or limp in its arms, they hang as a rag doll instead (`attack_crush_hang`) until dropped, never back to their struggle. The drop then starts from the hang's pose, as after a turn before the throw. Once the throw begins (`attack_crush_drop`), it completes regardless.
- **Killed** before their eyes shut, it lowers them onto their feet and lets go (`attack_crush_release`, `releasePair`), alive. A statue snaps to rest, and only they play their half. Once their eyes shut a kill no longer stops it (`lifeless`): they end lifeless.

1. **Who.** The victim must stand free, as for a shove, and not be a statue. Else `not grabbable`. The attacker holds no one already.
2. **Where.** It stands `pairAt` from them (where the victim rests in its clips, 0.6m), straight at them, on the line between them (`grabSpot`). With no turn about that spot giving them room to fall back, it refuses: `no room to fall` (`fallTurn`, as before the throw). Only walls, the dead and those who make no way count, e.g. a statue: the living step aside, and the attacker moves.
3. **The grab.** Mid-attack from here (`whileActing`), its victim makes way for no one (`docs/sidestep.md`), and `separate` never has it yield. It walks there without slowing to arrive, and within `grabFrom` grabs at once: it glides hard pinned to exactly `pairAt`, turning to face them, and stays pinned to the end.
4. **The pair.** The victim leaves the crowd (`attachPair`). Each tick, after the attacker's, they are placed in its frame by `pairAt`, and their half of its clip plays on its clock (`tickHeld`). Their npc is moved to their body, so their shadow and selector follow (`centreHeld`). A taller attacker lifts them by its extra height, eased in and out as its clips lift and lower them (`raised`). `NPCs.tsx` ticks them after their holder, and moves their physics body, so doorways and rooms follow. `w.e.move` refuses them (`held`). A raised phaser is lowered.
5. **The clips.**
   - Facing away, `attack_crush_turn` (else its mirror, by the way they turn) wrenches them round by the shoulders: the code turns them, in step with it.
   - `attack_crush_stand` lifts them, from its middle if turned.
   - `attack_crush` is a bite: it rears back, lunges into their neck and worries it until they go limp, them shuddering in step. Their eyes shut 60% in.
   - Limp in its arms (`attack_crush_hang`), it turns them both about itself, least first, so they fall back with room (`fallTurn`, `fallsBackFrom`).
   - `attack_crush_drop`: a last shake, a tug, then one shove: its arms push them off its chest as its head tears free of their neck, and they fall back (`dropLetGo`, by drop, as they leave its hands). As it begins, whoever stands where they will fall steps aside (`inTheWayBack`). They slide as they fall to lie clear of walls and anyone left, worked out at the let-go (`lieShiftBack`).
6. **Lifeless.** The drop ends on `die_back`'s last frame, and `restoreDead` lays them there as a corpse, exactly where they lay (`dropPair`), saved with the map. With `faint` they are alive instead, downed until revived, eyes shut. A reload stands them up.

**The choke** holds them up by the throat at arm's length, with no new `pairAt`: the victim rig's rest is arm's length. `attack_choke_stand` grips their throat and lifts them clear of the floor, their hands to its wrists. In `attack_choke` they kick and claw, weakening, then hang limp. It has no hold back: paused, `attack_choke_hold` struggles and `attack_choke_hang` hangs. `attack_choke_drop` shoves them off from the throat, and they fall back. `attack_choke_release` sets them down, clutching their throat. Facing away, it turns them with the bite's `attack_crush_turn` first.

**Statues** may choke, never bite (`a statue cannot bite`). They hold the attack clip's last frame from the start, the victim in its arms at once, their root held to that frame. At `dropLetGo` the statue snaps back to its rest pose as they fall.

## Per frame

`npc-animation`'s `tick` runs these hooks for this. Each returns at once for an npc not in an attack:

- `tickStatueHold`, before the mixer: a statue's held frame.
- `tickHeld`, before the mixer: a held victim placed and kept in step.
- `tickSettle`, after `tickFall`: the hold on a risen npc's root fading out (`docs/deaths.md`).
- `centreHeld`, after the mixer: a held victim's npc moved to their body.
- `tickDowned`, inside `tickHurt`: knocked down.

The glide and the stumble wait on `w.npc.nextTick()`, one step per frame for each npc in a shove.
