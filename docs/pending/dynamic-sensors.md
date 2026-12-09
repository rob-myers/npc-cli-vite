# Pending: dynamic sensors in the physics world

Not built. Two per-tick tests on the main thread find "someone close in front" by hand, and are too complex. Replace both with sensors that move with an npc, in the rapier physics worker, whose enter and exit events say who is in front.

## The two tests to replace

Both are in `components/NPCs.tsx`, called from `onTick` for npcs with a crowd agent.

| | `isCloseAhead` (via `syncCloseAhead`) | `lowerForPasser` |
| --- | --- | --- |
| Who | Skins with an upright idle (`npc.uprightIdle`): scp-096, scp-106, scp-1000, scp-1471 | Npcs half crouched (`anim.crouchLevel === 1`), or lowered by it (`state.loweredFor`) |
| Box before them | 0 to `poseConfig.idleNear` (1m) along their facing, `idleWide` (0.5m) either side | `passerConfig.ahead` (0.15m) to `reach` (0.7m), `side` (0.3m) either side |
| Candidates | Npcs in rooms within one open door (`w.npc.near.inReach`), not the crowd's neighbours, whose 0.7m range is too short | The crowd's neighbours (`agent.neis`) |
| Who counts | Anyone. Holding someone counts always | Not the dead nor anyone lying. Moving towards them, or them moving towards it (`headsAlong`) |
| Effect | `uprightIdle.until = now + poseConfig.holdSecs` (0.5s). Still, their idle becomes the upright one. Moving, `tickLean` (`npc-lean.ts`) leans them back fully | A full crouch (`anim.setCrouch(2)`), held `backSecs` (1.5s) after. Also a wall check, which stays as is |

- The shared box test is `boxAhead(npc, { from, to, side })` in `components/npc-geometry.ts`.
- `isCloseAhead` is the complex one. It tests the last npc found first, then sleeps until the nearest could reach its box, both running (`agentConfig.maxSpeed.run`), using `max(|dx|, |dz|)`, waking on a door or room change, at most `uprightConfig.sleepMax` (1s). It is skipped whilst `npc.hidden`.
- That sleeping work is uncommitted in the working tree (`NPCs.tsx`, `npc-geometry.ts`, `npc.ts`, `const.npc.ts`, `docs/frame-cost.md`). Sensors would replace most of it. Keep `boxAhead` only if something still uses it.

## The physics worker now

See `docs/workers.md`. `worker/physics.worker.ts` handles messages, and `worker/physics.ts` builds bodies and steps.

- **Npc bodies.** One kinematic, position-based body per npc, round, of the agent's radius (`geomDef: { type: "circle" }`, `add-physics-npcs`), keyed by `npcToBodyKey`, with a numeric uid (`service/physics-bijection.ts`). A new body is made 1000 below and moved in, since a body made inside a sensor never enters it.
- **Positions.** `NPCs.tsx`'s `onTick` posts `send-npc-positions` once a tick, a flat `[uid, x, y, z, …]` array. The worker sets each body's next kinematic translation, so sensors see it come and go, then steps (`stepWorld`). No rotation is sent, as bodies are round.
- **Sensors today are static.** Door sensors (`inside` and `nearby` per door) and decor circles and rects (`add-physics-colliders`). They have `ActiveEvents.COLLISION_EVENTS` and `ActiveCollisionTypes.DEFAULT | KINEMATIC_FIXED`, so they see kinematic npc bodies.
- **Events.** `stepWorld` drains collision events and posts `npc-collisions`. The main thread raises `enter-collider` and `exit-collider` World events, which `use-world-events` routes (`onEnterCollider`, `onExitCollider`), e.g. to `w.e.doorToNpcs`.
- **Pause.** While the World is paused no tick runs, so no positions are posted and no events come.

## What dynamic sensors need

- **A sensor that moves with an npc.** It's a box offset ahead and turned with their facing. Either a second collider on the npc's body (then the body must turn, so send its facing), or its own kinematic body moved and turned each tick. Only npcs that use one get one.
- **Facing in the positions message.** Add `rotation.y` to the array, or send sensors' poses in their own message.
- **Npc meets npc.** Kinematic sensor against kinematic body needs `ActiveCollisionTypes.KINEMATIC_KINEMATIC` on the sensor. An npc's own body must not count.
- **Told apart from static sensors.** `userData.type` says what each body is. The new events must not reach door or decor handling.
- **Several shapes.** `isCloseAhead`'s box and `lowerForPasser`'s box differ. One sensor per use, or one per npc sized to the larger with the smaller tested on the main thread.
- **Who is inside, kept on the main thread.** A set per npc and use, filled by enter and exit events. The tests above then become a lookup, with the filters (dead, lying, moving towards) applied to the few inside.
- **Hidden npcs.** `isCloseAhead` only matters for show. Its sensor may be switched off whilst `npc.hidden`.
- **Lifecycle.** Add, remove and respawn the sensor with the npc's body: `remove-physics-bodies`, a skin change (upright idle gained or lost), a crouch change for `lowerForPasser`, and `setup-physics` (a respawned worker rebuilds from a snapshot).

## The message delay

- Positions go after the crowd updates. The worker steps, then posts events back, so a sensor's view is at least one tick old, and two or more under load.
- `isCloseAhead` must not react later than now. Its lean eases in over `defaultFadeSecs` (0.3s), and the head-on and side-on tests below catch any lateness.
- To offset the delay, lengthen the box by the closing speed times the lag, or keep `holdSecs`' hysteresis.

## Checking it

- **Head overlap**, as used for this work: an 8px cube on each head bone, the share of one's 7×7×7 points inside the other's (`head.matrixWorld`, local box `[-0.25, 0, -0.25]` to `[0.25, 0.5, 0.25]`), sampled every tick by `w.e.addKeyedTick`.
- **The test**: put mtf-1 3m from scp-106 at angles of 0°, ±45°, ±70°, ±90° off its facing, run it straight at scp-106, and take the worst overlap. Now it is 0% to about 1%. Do it with the World unpaused, and pause it again after.
- **`lowerForPasser`**: half crouch an npc, walk another at them, and check the full crouch comes as now.
- **Cost**: compare the frame time of many npcs before and after (`docs/frame-cost.md`, Measuring).

## Coming back

Report what was built, the message format, how a consumer reads "who is in front", and the test results. The session that wrote this resumes with phase 2 of grab and carry (scp-096 carrying through a doorway), then phase 3, removing SCP-939.
