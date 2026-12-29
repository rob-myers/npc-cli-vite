# Decorator

The panel `@npc-cli/ui__decorator` (uiKey `Decorator`), and the World's side of it: placing and
configuring **dynamic decor** — runtime decor points (abstract or icon), rects, circles and quads.
Nothing about it lives in another doc.

Decor is made two ways, both ending in `w.decor.create(def)`: placed on the panel's 2D map, or placed
in the 3D World from the shell, at picked points. It is configured in the 3D World, which needs
neither the panel nor a terminal.

| file | what it holds |
|---|---|
| `ui/decorator/src/Decorator.tsx` | the panel: finds the World (`useWorld`, from `ui/world`) |
| `ui/decorator/src/Editor.tsx` | the map pane: the tools, selection, keys, npc picker |
| `ui/decorator/src/NavMap2d.tsx` | the map as SVG: pan/zoom, clicks and marquees on it, the npc dots. A view left over no geomorph is reset |
| `ui/decorator/src/DecorLayer.tsx` | the decor drawn over the map, selectable and draggable |
| `ui/decorator/src/DecorMenu.tsx` | the map's context menu: add on empty map, edit a decor, edit the chosen graph; `HeightInput` |
| `ui/decorator/src/GraphLayer.tsx` | the chosen graph: its edges and nodes, draggable and selectable |
| `ui/decorator/src/GraphSidebar.tsx` | the graph tab: this map's graphs, new, delete, the chosen one's nodes, edges and selected meta, and other maps' graphs |
| `ui/decorator/src/GraphDialog.tsx` | another map's graph, read-only and drawn (`GraphShape.tsx`), in a dialog inside the panel |
| `ui/decorator/src/graph-edit.ts` | pure helpers over a graph: `snapped`, `movedNode`, `addedEdge`, `splitEdge`, `withMeta`... |
| `ui/decorator/src/DecorSidebar.tsx` | the map's decor as a list: select, rename, arrange, locate on the map |
| `ui/decorator/src/decor-edit.ts` | pure helpers over defs: `newDef`, `moved`, `nextKey`, `keysWithin`, `toMap` |
| `ui/decorator/src/schema.ts` | its meta: `worldKey`, `npcKeys`, `show`, the sidebar |
| `ui/decorator/src/storage.ts` | per World and map: where the map was left, how the list is arranged |
| `ui/decorator/src/history.ts` | undo/redo over the runtime defs and the map's graphs, one timeline |
| `util/src/hooks/use-svg-zoom.ts` | `useSvgZoom`, `preventPopupGestures` — shared with the World's debug modals |
| `ui/world/src/components/DecorInspector.tsx` | decorating in 3D: a label per runtime decor |
| `ui/world/src/components/PickMenu.tsx` | a menu per right-click on a decor, npc or door |
| `cli/src/jsh/world/decor.ts` | `decor`, `decor ls`, `decor rm` |

## It needs a live World

`meta.worldKey` names one (default `world-0`). A World puts its state in the query cache under its
key — `queryClientApi.set([worldKey], state)` — and REMOVES the query on unmount, setting a new one
on remount, e.g. over HMR. So the panel does not `useQuery` it: an observer of the removed query
would wait forever. `useWorld` reads `queryClientApi.get([worldKey])` off the cache's own events
(`useSyncExternalStore`), and the editor is keyed by the state OBJECT, so a remade World gets a
fresh editor. Until there is one with geomorphs, the panel says it is waiting — the snapshot is
`undefined` until then, since the state object is the same before and after its assets load, and
an unchanged snapshot does not re-render. Packages depend `ui/decorator → ui/world`, never the other
way.

## The map

An SVG in **world metres**: 2D `x/y` is world `x/z`. The viewBox is the union of every `gm.gridRect`,
panned and zoomed by `useSvgZoom`, which keeps the grabbed map point under the pointer (wheel about
the cursor, drag, pinch). Where the map was left is kept per World and map,
under one localStorage key `decorator:<world>:map:<map>` (`storage.ts`), and the map is remade per
`mapKey` so it starts from there.

It is drawn from each geomorph's own layout, not from the geomorph PNGs the debug **modals** select's "graphs"
shows behind its graphs — so it is where things really are:

- per `w.gms[gmId]`, inside `<g transform="matrix(gm.transform)">`, path data in the geomorph's own
  space: `hullPoly`, `rooms`, `walls`, `windows`, and `obstacles` (each `origPoly` through its own
  `transform`, and each its OWN path — merged, two overlapping ones would cancel and cut a hole). Memoised on `w.gmsHash`;
- the **navigable area** from `w.nav.toNavTris[gmId]` — the same triangles the floor draws, local to
  their geomorph. Memoised on `w.nav`;
- **doors** from `w.door.byKey`, in world space, so they are live: amber closed, green dashed open,
  red locked;
- room labels from the labelled decor points, each with its `grKey` beneath; a room without one shows
  its `grKey` at its centre, and every door its `gdKey`.

`meta.show` toggles `nav`, `labels`, `obstacles`, `grid` (1.5m, on by default) and `static` — the map's
own decor, faint, for context (off by default). The sidebar's width and whether it is out (not by default)
are `meta.sidebarWidth` / `sidebarOpen`. It is never narrower than its tabs (`minSidebarWidth`). The panel re-renders on
`map-settled`, `nav-updated`, `decor-ready` and the door events.

## Npcs are opt-in

None is shown until chosen. The picker is an openable multiselect that reads `Object.keys(w.n)`
**when it is opened**, so the list needs no subscription; a chosen npc that has gone is dropped the
next time it opens, and draws nothing meanwhile. `meta.npcKeys` keeps the choice.

A chosen npc is a dot with its key, moved straight through its ref on the World's own frames
(`w.e.addFrameCallback`) rather than by rendering — and only whilst at least one is chosen.

A dot dragged and dropped, or an npc placed by a click, is respawned there (`spawnNpc`). Onto a doable they
do it: the nearest decor point with `meta.do` within `doableReach` (0.4m), else a doable obstacle under the
drop, e.g. a bed, whose free point nearest the drop is taken (`doableAt`). A spawn that fails, e.g. `occupied`, says so in a
tooltip over where it was tried, for a few seconds (`SpawnErrorTip`).

## Type-checking

`ui/decorator/tsconfig.json` lists `../world/src` before `./src`. Every project re-checks the World's
sources, whose TSL types sit at TS2590's limit and pass or fail by the ORDER they are checked in;
this makes it the World's own. See the TODO on project references.

## The World's side

Runtime decor is the World's: `w.decor.create(def)` makes or REPLACES one — there is no update —
`w.decor.remove(...keys)`, `w.decor.rename(key, next)`. `create` copies the def's `meta` and finds
the room afresh, so a def made from an old decor — one the panel moved — does not carry that decor's
room along, and fades with the room it is now in. A rect or circle gets `meta.floor`; one with
`meta.item` can be carried — see `docs/inventory.md`. The defs are persisted per World and map
(`getWorldMapStore(w.key, w.mapKey).decor`) and replayed on boot. `use-world-events` now saves on
every `decor-created` / `decor-removed`, so whoever edits is saved; not whilst a map changes, which
removes the outgoing map's decor after saving it. `meta.noPersist` keeps a decor out of the save.

**Decorating** is **decor** in the player bar's options menu (`w.debug.toggleDecor`, `decorShown`, persisted, off by default):

- every runtime decor is drawn, whether or not `meta.shown` says so — `hasInstance` admits it, and
  the toggle rebuilds the runtime instances — so abstract decor can be seen and picked;
- `DecorInspector` labels each through `w.labels` (its key, or `meta.label`). It draws a text
  once, keeps its layer, and redraws once per tick however many labels came and went. Its ids are
  `decor:<key>`. The labels are occluded like any thing (`createLabelResources(…, { occluded: true })`),
  unlike room labels, which draw over all.

A right-click on any decor, static or runtime, opens its menu whilst the debug **context menu** is on
(a long press on touch). It is a `PickMenu`, pinned beside the decor until closed, else a docked tab: its type, img,
room and `meta`, and for runtime decor **shown** and a two-press trash can, its border red between. An npc's menu has
the same trash can, removing them, and beside it a **go to**. A plain click stays a
pick for e.g. `pick | decor`. Its fields are edited here in the Decorator, not in the World.

It is rendered by `<Debug>`, so needs neither the panel nor a terminal.

**A spot chosen in the World is followed here**: a `spot-chosen` event, e.g. a right click on the World's spots overlay, reveals it, and the World's bar says "decorator selected". The World chooses nothing itself, and `chooseSpot` here leaves its overlay alone. See `docs/perception.md`.

## From the shell

`decor.ts` is sourced by the default profile. What is piped in says where:

```sh
pick 3 | decor type:point img:switch   # one at each pick
pick 1 | decor                         # an abstract point
pick 2 | decor type:rect               # each PAIR of picks is a rect's opposite corners
pick 1 | decor type:rect width:2 height:1
pick 1 | decor type:circle radius:1.5
pick 1 | decor type:point img:number-one scale:2
pick 1 | decor type:quad img:screen-0
decor to:[3,4.5] key:lamp meta:'{ label: "lamp" }'
decor ls | map key | decor rm
```

Keys are the next free `<type>-<n>` unless `key:` is given and free. Piped to, `key:` is a prefix,
e.g. `pick | decor key:shield-` gives `shield-0`, `shield-1`, counted from 0 each run and replacing any there. `meta.shown` defaults on, so
what was placed can be seen. A pick's own meta is dropped: only its `{ x, y }` is kept, and `Decor`
finds the room. `decor` yields each key it makes.

## Placing decor on the map

`DecorLayer` draws the runtime decor over the map, each as its 2D footprint: a point as its image
turned by `orient`, or a ring with a tick for its facing when abstract; a rect from its `points`; a
circle; a quad's image through its `transform`, its top edge marked, since a tilt stands it up
along that edge. A `<title>` names each, with its type and room.

**Tools** are on the toolbar: *select*, or *add* a point, rect, circle or quad — a click on empty
map places one, with the next free key (`nextKey`, `<type>-<n>`), `meta.shown` on, centred on the
click; the point and quad tools take an image, the quad tool a **tilt**, which puts its top at
`tiltedQuadHeight`. Keys pick a tool — V select, P point, R rect, C circle, Q quad — and Escape
returns to *select*. The toolbar's **height** is `y3d` for an added point or quad, empty being its
default; with the select tool it is the selection's instead, shown when they agree, and setting it
sets theirs. The tool select's title is "click to create" whilst a type is chosen.

In the sidebar's list, a rect or circle has a **collider** icon (lit whilst on) that toggles its
`meta.collider`, undoably. That gives the decor a physics sensor (`isColliderDecor`).

**The context menu** (`DecorMenu.tsx`, base-ui's `ContextMenu`; a long press on touch): on empty
map it adds a point, rect, circle or quad where it was opened, taking the toolbar's image, tilt and
height; on a decor it selects it and edits its image, a quad's tilt and scale, a rect or quad's angle, a point or quad's
height, or deletes it. A ctrl-click stays a fine-step press, and no menu opens whilst a press on the map is under way or
just after — `onPressing` sets `menuBlockedUntil` on the panel's state, never a window listener, and a
lost pointer capture or an unmount ends the press, so no block outlives it.

**Selecting**: click, shift-click to add or take away, shift-drag on empty map for a marquee
(`keysWithin`: decor whose bounds meet it), a click on empty map to clear, cmd/ctrl-A for all. A
press on a selected decor keeps the selection, so a drag moves it all; let go without dragging and
it narrows to that one. The
sidebar selects the same, and shows the same — there, cmd-click toggles one and shift-click takes
the run from the last plain click, as a file list would. Its rows are **dragged to arrange**
(pragmatic-drag-and-drop, as `MapEdit`'s inspector; a selected row brings the selection), the
`order` kept in the panel's store per World and map; a key not in it follows, by key. A `decor-removed` drops what went from the selection.

**Undo / redo** (cmd-Z, shift-cmd-Z or cmd-Y, the toolbar): `DecorHistory` keeps snapshots of the
runtime defs, one taken BEFORE each of the panel's edits — add, move, nudge, delete, rename — and
applies one back by touching only what differs. It knows nothing of edits made from the shell or a
World menu in between: undoing past one reverts it too. A number field's spinner or arrow keys commit each step at once, and
steps on one field of one decor within `mergeWithinMs` of each other join one snapshot (`mark(merge)`),
so one undo takes back the run; typing commits on Enter or blur.

**Moving**: drag any selected decor and the whole selection follows, through their `transform`s
rather than React, committed on release as one `w.decor.create` per decor (`moved`). Held during
the drag, shift puts the pressed decor's anchor on a 0.5m grid, ctrl or alt on a 0.1m one, the
rest keeping their places about it; a ctrl-press raises no context menu. A shift-press drags
too — it adds the decor at once, and only a shift-CLICK takes one away. Arrows nudge
by 0.1m, 0.5m with shift. Delete or Backspace deletes.

**Resizing**: a selected rect shows its four corners, a circle a point on its rim, a point with
an image the image's corner; dragging one redraws the def in place (`rectResized` keeps the
opposite corner put, in the rect's own turned frame; `circleResized` sets the radius;
`pointResized` sets the point's **`scale`**, a factor on its image's own size which the World
honours — `Decor` scales the instance and the bounds by it); a quad's
bottom-right corner scales it from its top line's middle (`quadResized`), where a tilt stands it up, its **scale** living in its
`transform` — `quadScale` reads it back, taken as uniform) and
commits it on release — one edit, so one undo. A selected rect or quad also has a **rotate** handle
beyond its top edge: `rotated` turns it about its centre to face the pointer, by 15° with shift
held and 5° with ctrl or alt. The context menu sets its angle in degrees (`turned`). A rect's is
its `angle`; a quad's is where its top faces, and a turn composes a rotation onto its `transform`,
so a scale or flip in it is kept. With shift held the sides go by 0.5m, with ctrl or
alt by 0.1m — a scale by 0.5 or 0.1. Nothing is smaller than 0.1m, or scaled under 0.1.

A point or quad with an image draws the same raster the World's sheet is packed from,
`/decor/<img>.thumbnail.png`, so it looks as it does in 3D.

The map itself owns presses on it (`NavMap2d`): a plain press pans, a press let go within a few px
is a click, and a shift-press is a marquee. Decor opt out of panning with `data-no-pan`, which
`useSvgZoom` respects, and handle their own presses. Client coordinates become map ones through the
SVG's own screen transform (`toMap`), which letterboxing does not fool.

The sidebar's crosshair centres the MAP on the decor (`centreOn`, zooming in to at least
`locateZoom`) — never the World's camera, which is the player's.

## A speaker on a wall

A speaker is a tilted quad of one of four images in `media/src/decor`. Hang it as a switch hangs,
beside one and level with it.

| img | size | height |
|---|---|---|
| `speaker-small` | 0.2m by 0.2m | 1.23 |
| `speaker-box` | 0.35m by 0.3m | 1.28 |
| `speaker-bar` | 0.6m by 0.2m | 1.23 |
| `speaker-column` | 0.25m by 0.55m | 1.4 |

- **In the Decorator**: the quad tool, a speaker image, tilt on, and its height. Tilt alone gives
  `tiltedQuadHeight` (1.35).
- **Its top edge** lies on the wall's face, with the image reaching into the room. A tilt stands it
  up about that edge, so it hangs flush.
- **Its height** is its top. A switch's centre is at 1.125m, so a speaker's height is that plus half
  its own.
- **Its sides** are dark grey, not black, from `decorSidesOfImg` in `const.env`. A new speaker image
  needs an entry there. A placed one's `meta.sides` overrides it.
- **To be spoken through**, it needs `meta.speaker`: `true`, or a channel such as `pa`. See Through a
  speaker in `docs/speech.md`.

From the shell, `decor` places a quad unturned, so its top edge runs along x and it faces +z:

```sh
decor to:[3,12.08] key:speaker-1 type:quad img:speaker-box y3d:1.28 meta:'{ tilt: true }'
```

On any other wall, give `w.decor.create` the turned transform, e.g. on a wall facing -x at x=4.476,
its top edge from z=12.94:

```js
w.decor.create({ type: "quad", key: "speaker-1", img: "speaker-box", y3d: 1.28,
  transform: [0, 1, -1, 0, 4.476, 12.94], meta: { shown: true, tilt: true } });
```

In a symbol, it is a MapEdit image node of `speaker-box` named `decor quad speaker y=1.28 tilt speaker=pa`, as a
screen's is `decor quad screen y=1.6 tilt` (e.g. `symbol/lab--018.json`).

## Graphs

The sidebar's **graph** tab lists this map's graphs, and draws the chosen one, editable in DEV. See In the Decorator in `docs/graphs.md`.

## Not built yet

Rotate handles for points, snapping, duplicate, copy/paste.
