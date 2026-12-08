# Pending: more upright gaits for some SCPs

Not built. Some SCPs walk and run stooped, their head out past their agent's radius, so it passes through whoever they press against, head to head. Start with `scp-1000` (`scp_1000_walk`), then check the other stooped gaits, e.g. `scp_106_walk`.

## What is there

- Stood still, a skin's `{prefix}_breathe_avoid` draws its idle up, e.g. `scp_106_breathe_avoid`: whilst someone stands within `poseConfig.idleNear` (1m) ahead (`syncIdleAvoid` in `NPCs`, `docs/blockbench.md`). Idle only.
- Moving, nothing draws a head in. A tall npc only stoops under a lintel (`setDuck`, `doorwayDuck`).
- Two walkers meeting head-on can stay pressed together for seconds, e.g. 1.8s with `sidestep` on, as it turns navcat's fold off (`docs/navcat.md`, patch 4). `separate`'s `yield` keeps most from meeting.

## What it needs

- A more upright take of each stooped gait, e.g. `scp_1000_walk_avoid`, its head within its agent's radius. Played whilst someone is close ahead and moving, as `syncIdleAvoid` does for an idle, and in step with the gait, so the legs never jump.
- Else one upper-body lean back, its spine and head only, blended over any gait as `duck` is: so it works whilst running too.
- Measure each gait's head reach ahead against its skin's `agentRadius`, as `docs/blockbench.md` does for `scp_106_*`.
