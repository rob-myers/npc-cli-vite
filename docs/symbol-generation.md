# Symbol generation

A **symbol** is a room or a piece of furniture, e.g. `office--026` or `console--051`. A **hull symbol** is
a whole geomorph, e.g. `g-101--multipurpose`. Each is one JSON file, usually drawn in MapEdit.

This doc is about writing that JSON directly, from the symbol's png. For where saves go, see
`docs/map-edit.md`. For obstacle sprites, see `docs/starship-sheets.md`.

- [How it fits together](#how-it-fits-together)
- [Tags](#tags)
- [Making a symbol](#making-a-symbol)
- [Doors, switches and windows](#doors-switches-and-windows)
- [Tracing obstacles](#tracing-obstacles)
- [Curved rooms and walls](#curved-rooms-and-walls)
- [Cleaning up an existing symbol](#cleaning-up-an-existing-symbol)
- [Making a hull symbol](#making-a-hull-symbol)
- [Example: 303](#example-303)
- [Removing a symbol](#removing-a-symbol)
- [When something breaks](#when-something-breaks)

## How it fits together

Symbols nest. `console--051` (a chair) is placed in `console--011` (a desk), which is placed in
`office--026`, which is placed four times in `g-101--multipurpose`.

`gen-assets-json` turns them into what the World reads, in three stages:

| stage | what happens | written to |
| --- | --- | --- |
| Parse | Each node's name is read as tags (`parseSymbolFromSavedFile`) | `assets-edit.json`, `symbol` |
| Flatten | Each symbol takes in the contents of those placed in it (`instantiateFlatSymbol`) | `assets-edit.json`, `flattened` |
| Lay out | Each hull symbol becomes a layout, with rooms, doors and obstacles (`createLayout`) | `layout/{gmKey}.json` |

The dev server runs it after each save. Flattening and layouts are in
`packages/ui/world/src/service/geomorph.ts`.

| file | what |
| --- | --- |
| `packages/media/src/starship-symbol/const.ts` | `symbolByGroup`, the list of known symbols |
| `packages/media/src/starship-symbol/output/{group}/{key}.png` | the source art |
| `packages/app/public/starship-symbol/{key}.png` | the same art, as read by MapEdit and the sheets |
| `packages/app/public/symbol/{key}.json` | the symbol |
| `packages/ui/map-edit/src/editor.schema.ts` | `MapNodeSchema`, the shapes a node can have |

## Tags

A node's name is its tags, separated by spaces. `foo` sets `meta.foo` to `true`, and `foo=bar` sets it to
`"bar"`. Numbers and lists work too, e.g. `y=0.7` or `slide=[0,-1]`.

### Tags on a node

| node | example name |
| --- | --- |
| Wall | `wall` |
| Door | `door e slide=[0,-1]` |
| Switch | `decor quad key=switch` |
| Obstacle | `obstacle table surface y=0.7` |
| Machinery | `obstacle y=1 h=0.7 tint=#444 skirtTint=#777` |
| Room label | `decor point label=office` |
| Placed symbol | `console--051 y=0.5` |

### Tags on a placed symbol

These change that one instance, and not the symbol itself.

| tag | effect on the instance |
| --- | --- |
| `y=0.8` | Raises its obstacles and decor by 0.8 |
| `doors=['e','w']` | Keeps only the optional doors tagged `e` or `w`. The rest become wall |
| `walls=['e']` | Adds the optional walls tagged `e` |
| `symbols=['seats']` | Keeps only the optional symbols tagged `seats` |
| `do:foo=bar` | Sets `foo` to `"bar"` on every do point inside |
| `obs:foo=bar` | Sets `foo` to `"bar"` on every obstacle inside |

`do:foo` and `obs:foo`, with no value, set `foo` to `true`.

**`do:` and `obs:` reach every level.** `console--011` places its chair as `console--051 y=0.6 obs:alcove`.
So that chair has `meta.alcove` in every `office--026`, and in the layout of g-101. If two levels set the same
tag, the outer one wins.

### Optional parts

A room can be reused where its doors or furniture differ.

| in the room | in its parent | with no such tag in the parent |
| --- | --- | --- |
| `door e optional` | `doors=['e']` keeps it, `doors=[]` keeps none | every door stays |
| `wall optional e` | `walls=['e']` adds it | no optional wall is added |
| `console--051 y=0.4 optional seats` | `symbols=['seats']` keeps it, `symbols=[]` keeps none | every symbol stays |

- Give a room an optional door on each side that could have one.
- A symbol's own key also works as its tag, e.g. `symbols=['console--051']`.
- A hull symbol has no parent, so its own optional symbols always stay.

### Heights

- An obstacle's `y` is the height of its top. Its `h` is how far it reaches down from there.
- An obstacle with `h` alone stands on the floor.
- A parent's `y` is added to the obstacle's own. Furniture whose parent sets its height should have no `y`,
  e.g. a shop is `obstacle machine tint=#555 skirtTint=#555`, placed as `shop--031 y=0.8`.
- A point on an obstacle, e.g. `decor point do=sit on`, sits 0.01 above its top. The point's own `y`
  overrides this, e.g. `do=stand on y=0` at a sink.

## Making a symbol

1. **List it.** Add its key to `symbolByGroup`. If its png is missing from `public/starship-symbol`, run
   `pnpm starship-pngs-to-public`.
2. **Look at the art**, both its png and the geomorphs that use it. They can differ: `medical--008` has its
   door on another wall in g-101.
3. **Measure the png** with a throwaway node script using `skia-canvas`, from `scripts/node_modules`.
   See [Tracing obstacles](#tracing-obstacles).
4. **Save the JSON** with `pnpm dev` running, by `POST /api/map-edit/file/symbol/{key}.json`. The body is the
   file. This validates it and updates `manifest.json`, then the dev server rebuilds the assets.
5. **Check the thumbnail**, `{key}.thumbnail.png`. Wait two seconds, or you will see the old one. It
   draws each node over a faint png, so a misplaced door or chair shows.
6. **Make its sprites** with `pnpm gen-starship-sheets`. Wait for the assets to rebuild first, or it misses the
   new obstacles.
7. **Look for lettering** in the sprites, `sheet/symbols.*.png`, e.g. HOLO or COMP. Hide it with a mask,
   `starship-symbol/mask/{key}.svg`, then repeat step 6.

The earlier project, `~/coding/npc-cli-next/media/symbol/*.svg`, has many of these rooms already, with their
optional doors. Its `{NNN}--hull.svg` files give the transform of each symbol in a geomorph, at 5 times our scale.

### Units and position

- A symbol's png has 5 px per unit. A node's `baseRect` is its png's size divided by 5.
- A room's `width` and `height` are multiples of 60, e.g. 120 x 180.
- A machine without walls has its png's own size, e.g. `machinery--155` is 104 x 220.
- A wall is 4 thick and centred on the room's edge, so half of it lies outside. This puts the png at about
  `(-2, -2)`, or further out where a door sticks out, e.g. `(-4.8, -2)`.
- The file's `bounds` is the rect of its png.

### Nodes

The first node is the symbol's own png, a locked `image`. The others go in groups named `symbols`,
`obstacles`, `doors` and `walls`.

- **Walls** are `rect`s, 4 thick. Run them straight across any door.
- **Placed symbols** are `symbol` nodes. Rotate one about its centre, by its `transform`.
- **Obstacles** are a `rect`, or a `path` where a rect won't do.
- **A label** is a `label` decor at half scale, or a tag on a door, e.g. `label=medical`. If a parent has its own label
  for a room, that one is used (`docs/floor.md`).

An `image` or `symbol` node has three position fields. The World reads `transform` alone. MapEdit and the
thumbnail read `offset`, and `cssTransform`, which is `transform` plus `offset`. For a placed symbol, `offset` is the
origin of its `bounds`, turned by the node's rotation.

Use existing furniture where you can:

| symbol | what |
| --- | --- |
| `console--051` | armchair |
| `extra--003--chair` | small chair |
| `extra--018--table` | round table |
| `couch-and-chairs--006` | sofa with end tables |
| `extra--010--machine` | COMP unit |
| `extra--001--fresher` | basin |
| `extra--002--fresher` | toilet |
| `counter--010` | sink set in a counter |
| `extra--025--plant seed=N` | potted plant (`docs/plants.md`) |

## Doors, switches and windows

### Doors

A door is a `rect` over the drawn door, 8 by 45. Its `slide` is the direction it opens in, and also decides which
way it faces. **It must face into the room:**

| the door is on the room's | slide |
| --- | --- |
| north wall | `[-1,0]` |
| east wall | `[0,-1]` |
| south wall | `[1,0]` |
| west wall | `[0,1]` |
| north-east diagonal | `[-0.71,-0.71]` |

- In general a door faces `(slide.y, -slide.x)`. To see this in the World, choose **door normals** in the debug
  **overlay** select.
- A door's label names the room it faces.
- A hull door always faces outwards, whatever its slide.
- A double door is two doors that meet with no gap. They must slide apart, so one of them faces out of its
  room, which is fine. They then open together (`partners`, `docs/doors.md`).

### Switches

Each door is followed by its two switches, one on each side of the wall, beside the door.

- **A switch's centre must be inside a room of the final layout**, clear of the wall. Otherwise it belongs to
  no room, and never fades in `sight` mode.
- It may lie outside its own symbol's rooms, if it lands in a room of the parent.
- Along a hull wall at `y=0`, a room starts at about `4.3`. So a 6-unit switch goes at `2`, not `0`.
- If a door fills its wall, there is no space beside it. Use whichever end has space, overlap the door's end
  slightly, or leave the switch out.
- Where two symbols meet at a door, check that its two switches are not swapped.

To list the switches in no room:

```js
Object.values(w.decor.byKey).filter((d) => d.meta.switch && !(d.meta.roomId >= 0))
```

### Windows

- A tiled strip along a wall is a window, not a shelf. Leave that wall out of the room. The parent then places
  `window--005` (120 long) or `window--007` (180 long) there.
- If a symbol has a `window` node of its own, add an obstacle with the same outline. The node only connects
  rooms, and the obstacle draws the wall above and below it. `window--001` uses
  `obstacle window y=1.8 h=0.2 dup={"force-y":0.4,h:0.4}`.

## Tracing obstacles

An obstacle's top is cut out of the png by its polygon. Anything outside the polygon is not drawn.

To trace one:

1. Sort pixels into transparent, dark (lines and walls) and light (grey fill).
2. Flood-fill from a point inside the obstacle.
3. Grow the result to take in the drawn border, about 7 px for a thin line.
4. Follow its outer edge, then simplify to within about 3 px.
5. Divide by 5 and add the image node's `transform`.

A machine without walls is one polygon round all its opaque pixels. The bounding boxes of connected dark pixels
are enough to place doors, chairs and lettering.

Check the polygon's edges:

- **The drawn border is inside it.** Trace the outside of the line, not the fill.
- **Few points.** A quarter circle needs four or five.
- **Square corners.** Tracing leaves a small chamfer at each. Replace it with the point where its neighbours meet.
- **Against a wall, stop 0.4 short of the wall's far side.** For a wall centred on `0` that is `-1.6`. If you stop at the
  near side, a thick line shows. If you reach the far side, `-2`, the obstacle flickers in the next room.
- **Against other art, stop at the far edge of the shared line.** Going further picks up bits of what lies
  beyond.
- **Between two obstacles, leave a gap of 0.4.** Sides that share an edge flicker. `medical--008`'s machines end
  at `59.9` and start at `60.3`.

## Curved rooms and walls

`office--089` is the example here.

### Measuring

1. Find the arc's centre. Try the room's corner first: here it is about `(0, 240)`, with radius 239.7.
2. Sample the png along rays from the centre, every few degrees. Each dark run is a line at that radius, e.g.
   the wall, the glass or a counter's edge.
3. Near each end, sample every half degree. An end is often a line along the ray, which is easy to miss.
4. Measure the whole band before drawing it. The glass here runs from 25.9° to 64.1°, where 28° was first guessed.

### Obstacles

- A straight segment lies inside its circle. If an edge must stay outside a line, push its points out by the sagitta,
  which is the furthest the segment strays from the arc.
- Keep an obstacle off a curved wall. One that pokes in is clipped along a straight line, which leaves a wedge
  (`docs/walls.md`). End it at the glass's inner edge instead.
- To check, every corner must be inside the room, unless it is in a straight wall.

### Walls

A wall that is not a rect is a `path` named `wall`. Each of its segments costs something in the lighting and the
navmesh, so use as few as look right.

- **Number of segments.** For radius `r`, give each segment an angle of at most `2 acos(1 - 1/r)`. It then strays at
  most 1 unit. A half circle of radius 228 takes 17 segments.
- **Straddle the arc.** Push each point out by half the sagitta.
- **No spare points.** End with `Z` rather than repeating the first point, and drop any on a straight run.

## Cleaning up an existing symbol

Use this when thick lines show around a symbol's obstacles.

1. Fill its obstacle polygons into a mask at 5 px per unit, offset by the image node's `transform`.
2. Mark each dark pixel within about 3 units outside the mask. Ignore the outlines of placed symbols, e.g. chairs.
3. Read off the far edge of each marked line, in units.
4. Move only the points that fall short. Save, check again, then run `pnpm gen-starship-sheets`.

| usual cause | fix |
| --- | --- |
| It stops at a wall's near side, e.g. `2` or `178` | Extend it to 0.4 short of the far side, `-1.6` or `181.6` |
| A simplified curve cuts inside its outline | Move the points of that bulge out by about 0.3 |
| Two obstacles share an edge | Leave a gap of about 0.4 between them |
| A circle is off-centre | Fit it to the outer edge, away from chairs. Use about 24 sides, 0.2 inside that edge |

Cleaned so far: `medical--008`, `table--009` and `console--033`.

## Making a hull symbol

A hull symbol is 1200 wide, in the same units. Its png is **1 px per unit**, not 5. A point in the art is its pixel
plus the image node's `cssTransform`, e.g. minus `(4, 62)` in g-302.

To find the png's position, centre its outer walls on `0`, `1200` and `600`. In g-303 they are 8 px thick, at x 2-9 and
y 3-10, so the png is at `(-6, -7)`.

### Placing symbols

Add one `symbol` node each to the `symbols` group, e.g. `office--006 doors=['e','w']`. The `transform` is a plain
matrix about the symbol's own origin. For a room at `(x0, y0)`:

| placement | transform |
| --- | --- |
| Quarter turn clockwise | `(0, 1, -1, 0, x0 + height, y0)` |
| Half turn | `(-1, 0, 0, -1, x0 + width, y0 + height)` |
| Mirrored in x | `(-1, 0, 0, 1, x0 + width, y0)` |

- **Start from the earlier project**, if it has the geomorph. Divide its translations by 5. Where it says
  `transform-origin: 50% 50%`, keep the centre of its box and put ours there, as sizes differ slightly.
- **Then fit to the art.** Where the two disagree, the art wins.
- **Check with an overlay.** The thumbnail of a hull symbol has no images. Draw the hull png, then each
  child's png in a colour, by its `cssTransform` at a scale of 0.2.

If you don't know where a symbol goes, search for it:

1. Draw its png over the hull's, by a candidate matrix. Use its image node's `cssTransform`, not its `transform`.
2. Score the dark pixels they share, less those in the child alone.
3. Try each turn, mirrored too. Try every 5° if right angles score badly.

The same search places furniture in a room, at 5 px per unit.

If art has no symbol:

- It is usually one not listed yet. Look in `packages/media/src/starship-symbol/output` for a png of 5 times its size.
- It may be drawn inside another. `stateroom--035`'s fresher is `fresher--002`. Place that, and stop the parent's walls
  short of it.
- An obstacle drawn in the hull itself looks blurred, as its png is 1 px per unit.
- If the closest symbol differs from the art, place it and say so. Don't delete what was placed by hand.

### Its own walls and doors

The hull symbol draws whatever its rooms do not enclose. Measure these from the art.

- **Hull walls must form a closed ring**, else there is no navmesh, and `spawn` says `not placable`. Put a
  `wall hull _window` rect under each window in a hull wall.
- **Inner walls** are `rect`s named `wall`, as thick as drawn: 4 or 8.
- **Hull doors come first**, named `door hull edge=…`. Other doors go after them, as a door's position in the list decides
  whether it is a hull door.
- **A door onto vacuum** is `door sealed`, as a hull door must have an `edge`. Doors can also be `locked` or `auto`.
- **Labels**: add one for each room that no placed symbol labels. Quote spaces: `label='repair bay'`.
- **Doors in a slanted wall** are left for a person. Rotated door rects are untested.

**A solid block**, e.g. a fuel tank, has two nodes:

1. A `path` round its outline, named `wall no-fill broad`.
2. Its ceiling, named `poly ceil fill=#5551 stroke=#333 strokeWidth=4`.

The ceiling is the outline with every edge moved in by the same distance. Compute it, as by eye it comes out uneven.
At a sharp tip, drop any edge that ends up reversed, and join its neighbours. Keep its top edge flush with any wall it
meets, as even 1 unit of difference upsets the floor's wiring.

To check the result, look at `rooms` in `layout/{gmKey}.json`. There are more as you close rooms.

## Example: 303

`g-303--passenger-deck` was built in milestones, each one loading as the map `303-only`. The first has the hull, its
walls and doors, and symbols we already had. Later ones add missing symbols.
`symbol-generation/diagrams.py` draws the diagram.

![303 by milestone](symbol-generation/303-milestones.svg)

| milestone | adds |
| --- | --- |
| M1 | the hull, solid blocks, doors and labels; `stateroom--036` x4, `low-berth--003`, `iris-valves--006` x2, `window--001` x6, `extra--005--chair` x7 |
| M2 | `stateroom--035` x4 |
| M3 | `office--089`, the curved room |
| M4 | `galley-and-mess-halls--006`, mirrored; the mess bar `extra--020--table`; `extra--019--table` |
| M5 | `medical-bed--006`, `console--022` |
| M6 | the map `301-303`, with 303 mirrored below 301 so their hull doors meet |
| M7 | `machinery--077` x2; `stateroom--100`, replacing walls and doors first drawn in the hull |

- The galley was the closest of its group, but differs from the art in its cubby, door and stove side.
- The locked room has no symbol. It is drawn in the hull.
- A room's art can be smaller than its grid. `office--089`'s png is 238.8 square, so its walls are at `7.5` and
  `232.5`.
- Edit a saved symbol rather than regenerating it. Its nodes keep their `id`s, so diffs stay small.

## Removing a symbol

There is no api for this. First replace every use of it, e.g. `iris-valves--005` by `iris-valves--006`.

1. Comment out its key in `symbolByGroup`, saying why.
2. Delete `symbol/{key}.json`, `symbol/{key}.thumbnail.png` and `starship-symbol/{key}.png`, with plain `rm`.
3. Remove it from `symbol/manifest.json`.
4. Remove it from `symbol`, `flattened` and `stratifiedSymbolNodes` in `assets-edit.json`. Write the file with
   `safeJsonCompact`. If any mention is left, the file no longer parses.
5. Run these in order:

```sh
pnpm starship-pngs-to-public
pnpm gen-assets-json --changedFiles '[]'
pnpm gen-starship-sheets
```

## When something breaks

| problem | what to do |
| --- | --- |
| Symbols or layouts are missing from the assets | One of the files failed to parse, so the rebuild started from empty. Run `pnpm gen-assets-json --force` |
| A change to `geomorph.ts` doesn't show in the layouts | Symbols that did not change are not flattened again. Run `pnpm gen-assets-json --force` |
| An assets file is cut short | The dev server may be running old code. Restart it, then force as above |
| New nodes vanish after a save in MapEdit | MapEdit had the old file open. Reload it there after saving through the api |

- A healthy `assets.json` has `map` and `hash`. A healthy `assets-edit.json` has `symbol`, `flattened` and
  `stratifiedSymbolNodes`.
- Don't run `gen-assets-json` whilst the dev server is running it, e.g. just after a save.
- Forcing never touches themes, which are in `theme.json`.
