# Frame cost and faded rooms

The work the World does each frame for each npc, and how it is kept down. The ONLY doc for it. Page load is
`docs/page-load-perf.md`.

## Npcs in faded rooms

As their room fades out, an npc dissolves with it. Their body, their gun and their lungs drop a growing share of their
screen pixels, by the 4x4 dither the ghost effect uses (`bayer4`, `service/tsl.ts`). Once the room is dark nothing of
them is drawn, their outline included. A lit npc keeps theirs.

This is `sight` mode alone. In `sense` a dark room's npcs and guns stay, blacked out, but not their lungs. The dither's
floor `fx.keepInDark` (a uniform, `1 - sightNode`) skips it, and `hiddenFrom` waits on `sight` having arrived.

- **`npc.hidden`**: true whilst their room is dark and they are not lit. `syncNpcRoomSlots` sets it (`npc.setHidden`)
  for every npc, on each World tick and on each frame of a room fade. Whilst paused it changes only as rooms fade.
- **When a room goes dark is known as its fade starts.** `sync` works it out once per room (`fx.hiddenFrom(slot)`), so
  the flag is one comparison with the clock (`fx.now()`). An npc is hidden once their room is dark, and seen from the
  moment it starts fading in, whilst it is still dark. So nothing pops.
- **Hidden, their mesh is not drawn** (`skinnedMesh.visible`): no draw call, no skinning, nothing projected. Their bones
  still move, as three updates the world matrices of what it does not draw.
- **Hidden, their gun is not drawn**, nor their beam unless whoever it is on is seen (`Guns`, by `npc.hidden`). The
  gun's shader dithers it only whilst its room fades, a branch the whole gun takes alike.
- **Hidden, what is only for show waits** (`NpcAnimation.tick`): the left hand's grip (`tickSupport`), the label's glide,
  the breath (`tickBreath`), the eyes, the room tint, a hand on a wound (`tickClutch`), and the wounded's and seated
  dead's postures (`tickWounded`, `tickSlump`). Each picks up where it was as their room fades in. Wounded and seen,
  the posture is about 14µs a tick, and the clutch about 33µs whilst they walk.
- **Hidden, an idle's added clips wait** (`tickIdle`): the weight on one hip and the deep breaths, about 3µs a tick each.
  Their timers and chances go on, so lockstep's agree. Not under an arm's pose, as they would move a raised gun.
- **The wounded posture is worked out every other tick** (`reapply`): in between, each bone takes its last turn again in its own frame, and the shoulder its last drop. A breath is slow enough not to show it. About half its 15µs.
- **A still clutch reuses its last solve** (`reuseSolve`): the shoulder hangs from the chest, so while the arm's pose and
  the wound in the chest's frame are as they were, the arm takes the same two rotations, about 1µs a tick.
- **Hidden over a corpse, it is a uniform cuboid** (`overCuboids`): one box test, no bones read or written, about 0.3µs
  a tick against 9µs. Their hips still rise onto it, so they are about right when seen, and a step onto it is still heard.

### Only cosmetic work

Hidden, only what nothing else reads may wait. Never these, which play depends on, seen or not:

- **The mixer.** jsh `sounds` reads the foot bones of npcs heard through open doors (`docs/audio.md`).
- **The right arm and the gun.** A shot leaves from the gun's tip (`tipOf`).
- **The phaser's draw-in rays.** A drawn-in arm refuses a shot (`isDrawnIn`, `docs/combat.md`).
- **The chest held square (`tickSquare`) and the blade turn.** Each moves the shoulders, so the gun.
- **The head.** Sight takes the eyes from the head bone (`perception.main.ts`), and a phaser aims at it. So the head's
  turn, an idle's glance, the lain look and the stoop go on.
- **A hand on a wound** (`tickClutch`), which may be the gun hand.

## Exact and cheap, not polled

A pose solved every few frames and eased between lags what it follows: a hand polled at 10 Hz trails the gun by up to
100 ms. So per-frame work is made cheap rather than infrequent, and skipped only where nobody sees it.

- **No needless walks up the skeleton.** An `updateWorldMatrix(true, …)` or `getWorldQuaternion` walks every parent,
  eight for an arm, about 0.6 µs. Update once per tick, then read rotations off the `matrixWorld`s already current
  (`rotationOf` in `npc-animation.ts`). `gripTo` updates only the shoulder, from its parent's matrix, as the gun's update
  left it.
- **Return early for the common case.** `syncGait` returns at once for anyone walking without `fast`, as most are.

## Html over the canvas

- **What moves each frame has its own layer** (`will-change`), e.g. `PickMenu`'s menus. Else each move repaints it.
- **No `getAnimations` in a frame callback.** It forces a style pass. Keep the `Animation` instead (`createPulse`, `WorldHud`).
- **An unseen infinite animation is paused**, e.g. the veil's dot (`--world-veil-dot`).

## Measuring

- **Frame rate only on a fresh page.** A dev page that has hot-reloaded for hours, or seen its World rebuilt by an error,
  ran at 100 fps where a fresh load ran at 120. Reload first, or compare in a production preview (`docs/preview-checks.md`).
- **A function's cost** is timed in a `query` loop on the dev page, warmed up first, putting back what it moves after. A
  wrapper timing a method inside a live tick must never throw: one that did rebuilt the World.

Per npc per tick, steadying a raised gun:

| | µs |
| --- | --- |
| `tickSupport`, stood (`gripTo`) | 2.4 |
| `tickSquare` | 1.1 |

So 256 npcs steadying a gun on the move cost about 0.9 ms a frame, and hidden ones next to nothing.
