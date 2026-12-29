# Gotchas

Things that have bitten before. Mask SVG notes are in [starship-sheets](starship-sheets.md), and the
worker HMR one in [workers](workers.md).

## Graphics

- Decor SVG `width` and `height` take precedence over `viewBox`. Ensure they are also changed on
  resize in Boxy SVG.
- `skia-canvas`'s `loadImage` sporadically supports filters inside SVGs:
  - it seems to work for data-url `<image>` in skins;
  - it does not seem to work for decor with SVG paths, even when rasterized as `<image>`.
- Shaders can have at most 8 vertex attributes — check the console for errors.
- Height-related MapEdit symbol dimensions are already in metres, e.g. `y=1`, `h=1`.
- Boxy SVG: cutting a circle from a square leaves it empty when the circle's radius matches the
  square's half-width.
- Boxy SVG: transformed shapes may not be rendered correctly by `skia-canvas`. Converting to a path
  and reducing the transform seems to fix it.

## Scripts

- `pnpm gen-assets-json --force` recomputes stratification, in case it is out of sync.
- A Node script saying "Could not find a declaration file for module" on importing a JS path can be
  fixed by emitting declarations, e.g.

  ```sh
  cd packages/util/src/legacy
  npx tsc generic.js --declaration --allowJs --emitDeclarationOnly
  ```

## Geometry

- Hull doors can have `navRectId` `-1` if hull walls are not properly aligned.
- `gmId` detection: map transforms must be aligned to `(15 * n, 15 * n)`.

## General

- Jsh needs both `WORLD_KEY` and `CACHE_SHORTCUTS` to connect to a World, e.g.

  ```sh
  WORLD_KEY=world-0
  CACHE_SHORTCUTS="{ w: 'WORLD_KEY' }"
  ```

- Sometimes it is worth playing the World to debug out-of-sync updates.
- Confusing type errors arise when auto-added imports reference other packages via relative paths
  instead of e.g. `@npc-cli/foo`.
- Hot module reload can yield an unreachable, malformed state on adding a library.
- In VSCode, reconnect to an MCP server via `/mcp`, then click the button.

## Code

**TSL shaders**
- **`positionLocal` is the raw geometry attribute.** For `BoxGeometry(1,1,1)` it is `[-0.5, 0.5]`, even after `geo.translate(0.5, 0.5, 0.5)`. Don't use it with `step()` assuming `[0,1]`. Use `uv()` for per-face detection on a box.
- **Edge/seam detection on boxes**: `uv()` gives `[0,1]` per face reliably.
  - Pre-compute physically-sized UV fractions as `seamPhysical / faceDimension`.
  - Tile N sub-panels with `uvCoord.x.mul(cols).fract()`, then detect seams with `step(seamW, subU).add(step(subU, seamW).clamp(0,1))`.
- **`DerivedGmsData.findRoomIdContaining`** throws `"Value is not of type 'long'"` on NaN or Infinity, e.g. from a divide-by-zero in a normal. Prefer a polygon ray-cast on `gm.rooms` (`gm.rooms.some(r => pointInPoly(px, py, r.outline))`), or rely on `meta.hull` filtering.
- **TS2590, "too complex to represent".** TSL types sit near tsc's limit, and pass or fail by the order files are checked in. So a fix at one line often moves the error to the next.
  - Name the node type rather than have it inferred: `varyingAs<"vec3">(node, name)` and `selectAs<"vec4">(cond, a, b)` (`service/tsl.ts`). Use them for a shader's every `varying`, not just the line reported.
  - Check with `pnpm types --force`: a plain `pnpm types` may reuse a stale build.

**TS2883, "inferred type cannot be named"**
- An exported arrow `const` taking e.g. `JshCli.Npc` fails `pnpm types`. Its whole type is inferred, and the alias resolves to a path no package `exports`.
- Export a `function` instead. Its parameter types are kept as written.

**Scripts importing the World**
- A script in `scripts/` imports World code by a package subpath, e.g. `@npc-cli/ui__world/gun-icon`, added to `exports` in its `package.json`. A relative path into `packages/ui/world/src` is TS6307: the file is not in the scripts project.

**three's mixer skips an unchanged value**
- An action rewrites a bone only when its value differs from what the mixer last wrote. A still limb's is written once.
- So code writing bones after the mixer puts back what it wrote before the next tick, else the bone keeps it. E.g. `turn.written` in `npc-animation`, `putBack` in `npc-morph`.

**`w.view.forceUpdate` runs a tick**
- It runs `w.npc.onTick` and `w.e.postNpcTick`, keyed ticks included, then renders.
- So never call it from code a tick or World event sets off, even on a microtask. The tick raises events, which call it again, and the page freezes. Ask for a frame with `w.r3f?.invalidate()` instead.
- It also costs a whole frame. To show a change whilst paused, run just what draws it, then invalidate, e.g. `setRing` runs `w.rings.onTick()`.
- To find a freeze like this, call the MCP `stack` tool a few times (`docs/mcp.md`).

**`wallSegs` and panel placement**
- `wallSegs` are in **local geomorph space**, like `gm.rooms` and `gm.bounds`. Apply the instance `transform` before any world-space comparison.
- A near-door endpoint check is too aggressive. Wall segments share endpoints with door segments, so `u.distanceTo(da) < threshold` excludes every wall next to a door. Use midpoint-to-segment distance instead: `distToSeg(mx, mz, da.x, da.y, db.x, db.y)`.
- Panel slot count: `Math.floor(availLen / slotWidth)` needs a trailing gap, so it gives 0 for a short segment that fits 1 panel. Use `availLen >= panelWidth ? Math.floor((availLen - panelWidth) / slotWidth) + 1 : 0`.
