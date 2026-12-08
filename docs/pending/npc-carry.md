# Pending: one npc carrying another

Not built. Wanted for a crush that walks off, for saving someone (carrying them out), and for hiding a body.

## What is there

- A crush pairs them (`npc-pair.ts`): the victim leaves the crowd, and each tick is placed in the attacker's frame by `pairAt`, their half of its clip in step (`tickHeld`).
- The attacker is hard pinned throughout. So a paused crush blocks the way, and cannot be walked.
- The attacker's agent stands at its own feet, with its own radius. Others may walk into the victim's body, legs or head.

## What carrying needs

- **A pair-sized agent.** Whilst paired, the attacker's agent stands at the pair's centre, the midpoint between their bodies. Its radius is half their spacing, plus the larger body radius, plus some for dangling limbs.
  - A hard-pinned agent is already written by hand each tick (`NPCs.tsx`), so it can be written at the centre instead. Letting go restores its own.
  - `setHardPin(true)` copies the agent's position onto the npc. Paired, it must not.
- **A navcat patch.** A neighbour is found within the seeker's `collisionQueryRange` (0.7m), centre to centre, whatever its radius. So a wide agent is seen only once a walker is inside it. That is why `agentRadius` is capped at half that range (`docs/navcat.md`).
  - Patch: find a neighbour within `collisionQueryRange + max(0, other.radius - own radius)`, and grow the grid's cell size by the largest radius.
  - Equal radii are unchanged. Big skins, e.g. `scp-1000`, are seen earlier, and the cap could go.
- **Walking whilst holding.** Gaits with the arms round someone, and a victim half for each, e.g. `carry_walk`. `tickHeld` reads the attacker's pose, so each gait needs its `_victim` half.

## A crush in a crowd

With no room to fall back, a crush refuses (`no room to fall`). Better, the victim crumples in place, slumping down its front: a new clip, ending on a corpse pose that fits a small space.
