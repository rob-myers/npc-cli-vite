# Pending: tall npcs by a longer rig, not a stretched mesh

Built, measured, then set aside. The whole change is `tall-rig.patch` beside this note (`git apply docs/pending/tall-rig.patch` from the repo root, against `d5da28a36`).

## The problem

A skin's `height` meta scales the skinned mesh `(w, h, w)` (`syncSkinShape` in `npc.ts`, again in `NpcInstance.tsx`). Skinning poses the body first, so the stretch lands on the posed body. A limb part's length then depends on its pose: hanging down it gets the full stretch, held level none.

- scp-1000 (height 1.2): the right forearm is 0.37m standing, 0.31m in `check_wrist`. Its upper arm stays 0.35m.
- Full crouch: level thighs 0.31m, upright shins 0.37m.
- Box corners skew to 78-104 degrees, against 90 on a plain npc. Hard to see.

It turned out not to be what made scp-1000's arms look wrong in the crush. That was `stoop`, fixed on its own (`docs/skins.md`).

## The fix, as built

Bind rotations are all identity, so each bone's own axis is `y` in the bind pose.

- Vertices lengthen about their joint: `y' = J.y + h * (y - J.y)` (`shapePositions`, given `jointAt` from `jointsAt(skeleton)` in `geometry.ts`). The head keeps its proportion.
- Bone rest translations `y * h`, per npc (`bone.userData.rest`).
- Clips: a copy per height, position tracks `y * h` (`w.npc.clipAtHeight`, cached).
- The mesh scales uniformly by `npcScale * widthScale`.
- `headYOf` reads a head table per height (`headYByPoseAt`). Gaits pace by stride `* tall`, so do shove stumbles. `labelShiftFor`, `holdToFrame`, the phaser's `wallAhead` and the culling sphere adjusted.
- A height change after spawn re-saves the mixer's originals (`saveOriginalState`) and re-poses.
- Blockbench `npc-preview`: uniform scale, `jointAt` from group origins, and `lengthen(rig, tall)` scales each group's `mesh.position.y`, remembering its own value.

Measured after: scp-1000's forearm a constant 0.366m (1.2 * 0.305) in every pose, corners square.

## Why set aside

It costs per-height clip copies, per-height head tables and gait pacing changes, for a difference that was hard to see. Revisit if a much taller skin makes bent limbs look stubby.
