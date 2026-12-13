# Portals

An oval on a wall, a dark corridor seen through it: the pocket. Npcs walk in, wait there, and walk out by it or a linked one. The ONLY doc for portals.

| file | what |
| --- | --- |
| `ui/world/src/components/Portals.tsx` | `w.portals`: portals, opening and shutting, finding a wall, links, who is pocketed |
| `ui/world/src/service/portal-shader.ts` | its look, `shaderConfig` |
| `ui/world/src/service/portal-aperture.ts` | what beyond one is hidden, and its depth |
| `ui/world/src/components/npc-portal.ts` | going in, across and out (`w.e.enterPortal`, `w.e.exitPortal`) |
| `ui/world/src/components/npc-material.ts` | `setPortalView`, an npc seen through one |
| `ui/world/src/components/NpcRings.tsx`, `NpcShadows.tsx` | a pocketed npc's ring and shadow |
| `cli/src/jsh/world/decor.ts`, `act.ts` | jsh `portal`, and `act … enter:`, `exit`, `link`, `unlink` |

## Making one

A decor rect with `meta.portal`, its quad hidden. It stands on the rect's long centre line, floor to `wallHeight`, just before a wall: off the navmesh, which starts about 0.2m out. It is no collider.

```sh
portal                           # each one's key, centre, how open, links, who is inside
portal open at:$( pick 1 )       # on the nearest clear wall
portal close portal-0            # it shuts, then a runtime one is removed
portal lost                      # who is in a shut one's pocket
```

- `w.portals.make({ near, face, transient })` opens one on `face`, else the nearest clear wall to `near` (`placeNear`). A transient one is not saved.
- **Clear** (`isPlaceClear`): a full wall, nothing between, slid clear of doors. A box its width, `obstacleClear` out from the wall, meets no decor or obstacle. Its edge is on the navmesh.
- `placesNear(near)` yields the nearest clear place on each wall within `reach`, each with its `edge`, and `null` after each wall, so a caller may spread the search over ticks.
- The Decorator's rect menu has a **portal** checkbox (`withPanel`).
- At most `MAX_PORTALS` (64).

## Its look

One instanced plane for all, placed in the vertex shader. Flat colours, as skins are drawn.

- Rounded above its middle (`squareness`: 2 an oval, 4 a rounder rect), square below, short of the ceiling (`padTop`) and barely of the floor (`padBottom`), so feet never cross its edge. It grows from its middle as it opens, with a near-black outline. `portal-aperture` cuts to the same shape.
- The corridor is faked: each pixel's line of sight meets a box `depth` (6m) deep. Flat faces, bold edge and seam lines. No texture.
- Faint hatching, as a shield's, fading in and out per portal.
- Bluish, fading smoothly to black by `darkAt` (4.5m), where those in its pocket wait.
- One-sided, after the walls (`renderOrder` 4.5), faded with its room.

## In and out

```sh
act kate enter:portal-0          # in, into its dark, pocketed
act kate enter:portal-1          # pocketed, to a linked one's dark at once
act kate exit                    # out by the portal she went in by
act kate exit:portal-1           # out by a linked one, else it fails
act link portal-{0..2}           # each to every other, both ways
act unlink portal-{0..1}         # those named from each other
act unlink portal-0              # one from all
```

- **In.** In the crowd to the navmesh's edge before it (`edgeOf`). This walk alone may be paused, and sending them elsewhere ends it. Then out of the crowd, body too, and on by hand into the dark at `dark` (4m), fading to black over the last `fadeBy`. All in one pocket wait at that spot, unseen. `w.portals.pocket` has them.
- **Out**, by that portal or a linked one (`isLinked`). From its dark, fading in, to its panel. They wait there till the edge is clear (`makeWay`), asking whoever is on it to step aside, at most `waitSecs`. Then onto the edge and into the crowd. Their room is the portal's.
- **Unstoppable.** Going in or out is never paused or stopped, e.g. by killing its `act` (`traverse`, `w.portals.passing`).
- **One at a time each side.** Entering waits at the edge, still pausable, whilst another walks in by that portal. Exiting waits in the dark whilst another walks out. One on the floor blocks no one.
- **Falling in** (`fallIn`): shoved to its edge, they fall on through it the way they are going (`attack_fall_back_victim`, `die_back` with their arms ending behind their head, else `die_forward`), squared to it, and lie there. It emits `npc-pocketed`.
- **Hauling in** (`haulIn`): one walks up (pausable, `walkUp`), then straight over whom lies there, stepping over their body (`anim.lying`, `docs/deaths.md`), past their head, and turns round. It takes their wrists (`attack_haul_grab`, which begins as they lie, then `attack_haul`: pairs, `npc-pair`), their chest kept where it lies (`attachAsLying`), and walks backwards into the dark at `haulSpeed`, both fading. The portal starts to shut once it has hauled them `shutAfter`. Then it lets go (`letGo`).
- **Lost.** Shut with someone inside, its key stays in `w.portals.pocket`, and no new portal takes it. They are hidden, ring and shadow too (`isLost`). They may leave by any portal. A spawn takes them out of it (`unpocket`).
- **Links** are pairwise: each portal's `meta.links`, kept both ways, saved with the map.
- **Pocketed**, `w.e.move` refuses them.
- **Picked** ones stay so. Their ring fades out and back in as it moves between meshes (`w.rings.refadeSelectRing`). The World emits `entered-portal` and `exited-portal`.
- **The player's light**, whilst they are in an open portal's pocket, shines from just before its panel (`lightFrom`), so the room stays lit as they pass the wall.
- **No phaser or breath** within: entering stows the phaser, `w.phasers.arm` refuses them, and `NpcBreath` skips them. Neither is masked by the oval.

## Seen through it

`apertureNodes` (`service/portal-aperture.ts`) reads each portal's ends, height and room slot from uniform arrays (`w.portals.apertures`). For a point beyond a portal:

- **`hidden`**: behind its plane, not seen through its oval. Discarded. The oval shrinks with the portal as it shuts (`sizes.z`), so whoever is beyond goes with it.
- **`depth`**: just behind its panel, their own depths squashed so limbs keep their order. So in front of all beyond the wall, behind all before it. Logarithmic, as the World's depth is.

Its users:
- **The npc** (`setPortalView`): its `alphaTestNode` and `depthNode`, swapped in only whilst pocketed. Their label is hidden then. Drawn after the portal (4.6).
- **Ring and shadow**: a second small mesh each, for the pocketed alone (4.55). The usual ones skip them.
- **Picking** works through the oval.

## Not yet

- A pocketed npc is saved where they stand: a reload puts them beyond the wall.
- A pick through the oval reaches the room beyond, e.g. its floor.
- The fake corridor's walls never hide those in it.
- Off-mesh links, so moves route through portals.
- An edit to `npc-material.ts` whilst pocketed leaves them unmasked till they exit.
