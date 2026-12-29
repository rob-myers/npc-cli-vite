# Doors

`components/Doors.tsx` draws the doors and holds their state: `w.door`, and `w.d` by gdKey (`g0d38`).
`use-world-events` decides who may change one: `w.e.toggleDoor` and `toggleLock`. A press, a menu or jsh changes one through `w.e.act(npcKey, { type: "door", … })`, so lockstep records it.
Their settings are `doorConfig` in `const.env`. Their sizes are with the walls': see `docs/walls.md`.

## A door's state

`Geomorph.DoorState`, built per map by `buildByKey`:

| Field | Meaning |
| --- | --- |
| `open` | Changes only once the door has finished opening or shutting. `w.door.isHeadedOpen(door)` is where it will rest. |
| `locked` | Only an npc with access opens it. Any npc may shut it. |
| `sealed` | Never opens, and is always locked. The navmesh takes it as wall: it has no doorway area, and the floor stops `wallOutset` short of it. |
| `auto` | Opens when an npc touches its "nearby sensor", unless locked. Every unsealed hull door is auto. |
| `proximity` | Stays open whilst anyone is near. Defaults to `auto`. |
| `held` | Kept open or shut as it is. See [Holding](#holding). |
| `hull` | Joins two geomorphs. Its twin on the other side is its partner (`partners`). Each geomorph draws a copy, its label facing in. A twinned copy's back is left undrawn (`NO_FACE`), else it fights the twin's front. |
| `partners` | Doors that move as one with it: a hull door's twin, or a double door's other half (`linkPartners`). They open, shut, hold and lock together. A double door is two doors of a geomorph meeting end to end, in line, within `partnerMeetMetres`, with no tag. A gap between two doors keeps them apart, e.g. g-103's locker doors. |

We could have non-`auto` doors which are `proximity` i.e. once manually opened they stay open if an npc is close.

Likewise we could have `auto` doors which are not `proximity` i.e. automatically open but close even if an npc remains standing nearby.

## Opening and shutting

- **A fallen body across its doorway**, dead or downed, keeps it open: no one may shut it, nor may it shut by itself.
  The fall marks the doorways its body lies across (`markDoorways` in `npc-over-body.ts`, `doorToNpcs[gdKey].lying`):
  as it starts, by its fitted footprint, and as it lands, by the body.
- **A fall may pass a shut door they may open** (`doorPassable` in `lie-floor.ts`): not held, and unlocked or theirs by
  key. Its `nearby` sensor opens it as their body reaches it, as for one walking in: falling, their collider follows
  their head, which leads (`fallLead`). Sat off the navmesh, e.g. on a sofa, they have no physics body, so the fall gives
  them one (`startFall`). A door they no longer lie across tries to shut again.
- **An npc coming by** opens it (`onEnterCollider`, and `started-moving` for one already near). An `auto` door opens
  for anyone. A manual one opens only for an npc whose path crosses it (`npcIntention`). One with no path, e.g. just
  spawned beside it, does not open it.
- **An opened door tries to shut** after `doorConfig.closeMs` (`tryCloseDoor`). It waits whilst anyone is in the
  doorway, or near it and moving, or near a `proximity` door at all (`canAutoCloseDoor`).
- **A press** on a door, its switch or its door spot toggles it, whilst **toggle doors** is on in the debug menu (`w.e.onPickDoor`).
- **Access** (`w.e.toggleDoor`): no npc, i.e. a press or jsh, always has it. Shutting needs none.
  Opening a locked door needs `w.e.npcCanAccess`: keys (see `docs/inventory.md`), or the door already open.
  A skin whose meta has `allAccess` opens every door bar a sealed one, keys or not, e.g. scp-096 (`w.e.npcAllAccess`). `requestUnreachable` sends them apart from `locked`, so the worker's cache holds.

## Locking

- `w.e.toggleLock`, jsh `lock` and `unlock`.
- The player's keys slot locks or unlocks the nearest door they hold keys to.
- A long press on a door, its switch or a door spot unlocks it, keyless, if it is locked and not held, open or shut.
  Neither locked nor held, a long press locks it if shut, or if on the door itself.
- An unlocked door that is open starts its usual close.
- **A walk past a door they may not pass** stops just outside it, past its door area, then fails `locked` (`walkTo`, from `testTargetUnreachable`). A full room's door counts as locked to them, failing `room full` (`docs/CLAUDE.md`, Max walkers).
  - `requestUnreachable` sends the worker a refused door as locked and never open, keys or not. Else an open door would let them through.
  - jsh `move_next` ignores both errors, `move_lazy` drops its pending moves, and `act` counts both as not arrived.

## Holding

A held door, locked or not, stays as it is:
- Open, it never shuts of itself.
- Shut, no npc coming by opens it, even an `auto` one. One walking into it still does, if they may. It then stays open.

Otherwise only a press, jsh without `as:`, or an npc asked to hold or let go changes it.

- `w.door.setHeld(door, held)` holds it as it is, or lets it go. Let go whilst open, it starts its usual close (`try-close-door`).
- `w.e.toggleDoor(gdKey, { open, close, held, npcKey })` opens or shuts it, then holds it or lets it go.
- A long press lets a held door go, if it is not locked, open or shut.
  Neither locked nor held, a long press on a switch or a door spot whilst it is open holds it.
- A long press on a door both locked and held lets it go if open, else unlocks it.
- An npc asked to open or shut a held door is refused, unless walking into it, or also asked to hold it or let it go.

## Switches

A door's switches are tinted by its state (`doorConfig.tint`, `syncLockTint`):

| | Unlocked | Locked |
| --- | --- | --- |
| Not held | green `unlocked` | red `locked` |
| Held | blue `held` | purple `heldLocked` |

## Menu

Whilst the debug **context menu** is on, a right-click on a switch (a long press on touch) opens its menu
(`PickMenu`). It toggles **open**, **held**, **locked**, **auto** and **proximity**, and stays open
whilst used. `w.door.setFlag` sets the last two, and emits `door-toggled`, as
`setHeld` does. A sealed door's rows are disabled.

## Events

| event | when |
| --- | --- |
| `door-opening`, `door-closing` | it starts to move. `open` is its state before |
| `door-open`, `door-closed` | it reaches either end, a snap open (`snapOpen`) included |
| `door-locked`, `door-unlocked` | `toggleLock` changed it. `locked` is its new state |
| `door-toggled` | `what` changed (`held`, `auto` or `proximity`), and `on` is its new value |
| `door-denied` | it stayed shut for an npc walking into it without a key (`w.e.toggleDoor`) |

Their sounds are jsh's: see `docs/audio.md`.

## Saved

- Per World and map (`getWorldMapStore`): `doorLocks` and `doorHolds`, both lists of gdKeys. `doorLocks` is
  exhaustive, so a door the map locks (`meta.locked`) but we unlocked stays unlocked.
- `doorFlags` holds, by gdKey, each `auto` and `proximity` that differs from the map's.
- `persistLocks` saves all three on each change. `buildByKey` restores them.
- A rebuild keeps each door's live state, unless the map or its geomorphs changed, e.g. a symbol saved in MapEdit. Then the saved state comes back, and on the same map each door stays open if it was. A rebuild drops pending closes, so each open door is asked to close again (`try-close-door`), which waits whilst anybody is in it.
- A reset of the map's state (`resetLocks`) locks just what the map asks for, holds none, and takes its `auto` and `proximity`.
- Restoring from another World takes its locks and holds (`applyLocks`).
- A client of a server World takes its locks and open doors, but not its holds: its switches show no hold.

## jsh

```sh
open g0d38          # a press: always allowed, bar a sealed door
close g0d38 g0d39
open --hold g0d38   # opened, and held open
close --hold g0d38  # shut, and held shut
open --release g0d38
open g0d38 as:rob   # as rob would: refused if locked and rob has no keys
close g0d38 as:rob  # anyone may shut it, unless it is held open
lock g0d38; unlock g0d38
```

A refusal is an error naming each door and why, e.g. `g0d38: locked: rob has no access` or `g0d38: held open`.
The rest of the doors given are still tried.
