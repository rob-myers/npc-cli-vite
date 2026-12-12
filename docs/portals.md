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
portal                           # each one's key, centre, how open, links
portal open at:$( pick 1 )       # on the nearest wall
portal close portal-0            # it shuts, then a runtime one is removed
```

- `w.portals.make({ near, facing, transient })` takes the nearest face of a full wall, nothing between, fronting a room, slid clear of doors. Given `facing`, a wall behind `near`. A transient one is not saved.
- The Decorator's rect menu has a **portal** checkbox (`withPanel`).
- At most `MAX_PORTALS` (64).

## Its look

One instanced plane for all, placed in the vertex shader. Flat colours, as skins are drawn.

- An oval (`squareness` 2, else a rounded rect), grown from its middle as it opens, with a near-black outline.
- The corridor is faked: each pixel's line of sight meets a box `depth` (6m) deep. Flat faces, bold edge and seam lines, darker each `band` back. No texture.
- Faint hatching, as a shield's, fading in and out per portal.
- One-sided, after the walls (`renderOrder` 4.5), faded with its room.

## In, across and out

```sh
act kate enter:portal-0          # in, 3m down the corridor, pocketed
act kate exit                    # out by the portal she went in by
act kate exit:portal-1           # out by a linked one, else it fails
act link portal-{0..2}           # each to every other, both ways
act unlink portal-{0..1}         # those named from each other
act unlink portal-0              # one from all
```

- **In.** In the crowd to the navmesh's edge before it (`edgeOf`), then out of the crowd, body too, by hand (`walk`) down the corridor. `w.portals.pocket` then has them.
- **Out.** By hand to its panel. They wait there till the edge is clear (`makeWay`), asking whoever is on it to step aside, at most `waitSecs`. Then onto the edge and into the crowd. On the navmesh they are always in the crowd.
- **Across**, by a linked portal (`isLinked`). They walk on to `farDepth`, fading to black over the last `fadeBy`, and fade in as deep in the other's. Their room is the other's from then (`setRoom`).
- **Links** are pairwise: each portal's `meta.links`, kept both ways, saved with the map.
- **Pocketed**, `w.e.move` refuses them. A kill stops a walk where it is. `act` begins again once resumed. A kill mid-fade gives back their colour.

## Seen through it

`apertureNodes` (`service/portal-aperture.ts`) reads each portal's ends, height and room slot from uniform arrays (`w.portals.apertures`). For a point beyond a portal:

- **`hidden`**: behind its plane, not seen through its oval. Discarded.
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
- A portal shut with someone in its pocket leaves them there.
- An edit to `npc-material.ts` whilst pocketed leaves them unmasked till they exit.
