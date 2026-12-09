# Pending: cheaper npcs per frame

Not built. Many npcs cost the main thread more than anything else in a frame. Two ways to cut it are below, both large.

## Measured

On `301-101-301` with 253 idle npcs in 50 skins, in `ship` mode, so none hidden. The view was still and the World unpaused. Each part was timed in a `query` by wrapping it for 3s and putting it back after.

| Part of an 11.8ms frame (85 fps) | ms | Per npc |
| --- | --- | --- |
| Drawing npcs: three's own cost per object | ~3.4 | ~21µs per npc drawn |
| Drawing npcs: `Skeleton.update` (160 drawn, 16 bones each) | 1.5 | ~9µs |
| `anim.tick` | 1.9 | 7.5µs |
| Rest of `w.npc.onTick`: the crowd and positions | 1.9 | ~7.5µs |
| Rest of the render: the map and post-processing | 2.1 | |
| Everything else | ~1.0 | |

- Hiding every npc's `skinnedMesh` took the frame to 8.4ms (120 fps), and the outermost `gl.render` from 7.0ms to 2.1ms.
- Paused, nothing renders until asked. The view then turns at 120 fps, a render taking 4ms.
- drei's `<Stats>` counts the frames r3f draws, not what it could. In `frameloop="demand"` it shows how often a frame was asked for, and keeps its last value when none is.
- In `sight` mode, npcs in faded rooms are not drawn (`npc.hidden`, `docs/frame-cost.md`), so the draw cost falls with them. Their tick still runs.

## 1. Draw all npcs together

Each npc is a `SkinnedMesh` of its own (`buildNpcMesh` in `NPCs.tsx`), so each is a draw call, its own uniforms and bindings, and a `Skeleton.update`. Drawn as one instanced mesh, the ~5ms would mostly go.

- **Skinning.** Write every npc's bone matrices into one texture or storage buffer, a row per npc. The vertex shader reads its own row by instance index. `Skeleton.update` becomes one write of the lot.
- **Per-npc material state becomes per-instance data**: the skin's sheet cell, the eyes slice, `fx` (`static`, `noir`, `ghost`), tint, `npcScale`, the body shape, the room-fade dither and `keepInDark`, the outline mask (`syncOutlineMask`), and the exposure (`docs/lighting.md`).
- **Each npc's own shape stays.** A skin's height and width scale the mesh (`syncSkinShape`), and `setBodyShape` morphs it. Both become instance data.
- **Culling** is then by hand, or none. Frustum culling skipped 93 of 253 npcs here.
- **Picking** must tell npcs apart in the pick pass, e.g. by instance id.
- **What stays separate**: guns, beams, lungs (`docs/npc-breath.md`), rings and labels.
- Check three's `InstancedMesh` and `BatchedMesh` skinning support before writing a node of our own.

## 2. Cheaper idle animation

Every npc's mixer runs every tick, 7.5µs each even when idle.

- **Tick idle npcs less often** when far away or off screen, e.g. every second or fourth tick with the delta summed. Never one moving or turning.
- **Keep what play reads** (`docs/frame-cost.md`): the mixer whilst footsteps are heard, the gun, draw-in rays, and the head for sight. An idle npc has no footsteps.
- **Off screen**, `Skeleton.update` is already skipped by frustum culling, but `anim.tick` is not.
- Stagger them by npc, so a frame never ticks all the skipped ones at once.

## Checking it

- Spread 253 npcs over a map, a skin each in turn, then time every frame for 10s with them still, and again walking.
  A jsh `bench_sensors`, since removed, did so. It spread them by Mitchell's best candidate over navcat's
  `findRandomPoint`, and gave each walker a seeded random target whenever idle.
- Compare frame time before and after, in `ship` and `sight`. Leave warpers out of the walking, e.g. scp-173: each warp
  forces a whole tick (`w.view.forceUpdate`).
- Measure on a freshly loaded page (`docs/frame-cost.md`, Measuring).
