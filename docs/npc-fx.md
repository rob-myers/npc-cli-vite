# Npc fx

Effects on an npc's look, all drawn by the npc material itself (`components/npc-material.ts`). None adds a draw call. The costliest adds one texture fetch.

## Setting one

- A skin's meta gives its wearer one: `fx=noir`, with `fxAmount=0.5` for half of it. Burning, `fxDitherSkin=0.7` dithers out that share of the body wherever no flame shows (`npc.fxDitherSkin`), for a body made of fire. scp-457's skin is see-through itself: a ring of fire on each face, flames licking out from it. It is applied at spawn and when the skin changes (`syncSkinFx`), so a reload of the skins keeps one set by hand.
- jsh `fx` lists them, and `fx rob ghost` sets one. So does the **fx** select in their menu (`PickMenu`).
- `npc.setFx(kind, amount)` sets two uniforms, `fxKind` (an index of `npcFxKinds`) and `fxAmount`.

## How it is drawn

- Each effect is a uniform branch on `fxKind` in the material, so an npc without it skips it.
- An effect may not add a vertex attribute: the mesh already uses all eight vertex buffers WebGPU allows.
- The sparks of `embers` and `burning` are drawn apart, by `NpcEmbers`.
- A `burning` flame is all glow, added after the light, whatever it is, for burning npcs alone (`flameGlow`). Its share rides above `1` in the effect's alpha, so it still costs one fetch.
- `burning`'s flicker and the embers run on game time (`w.npc.gameSecsNode`, set each tick), so they hold whilst paused.

## Marks

A mark is painted on the ground at an npc's feet, e.g. a red circle for an enemy. It is apart from their select ring, and from their effect.

- `npc.setMark({ key: "circle", color: "red" })` sets one, and a `null` colour takes it away.
- jsh: `mark rob circle:red` or `mark npc:rob circle:red`. `mark rob circle:none` takes it away, and `mark rob` every one.
- A mark's key fixes its layer, `under` or `over` (`npcMarks`). Each layer shows one, so an npc may show two at once. The player's strafe `compass` is `over` (`docs/npc-strafe.md`).
- The keys are `circle`, inside the select ring, and `compass`, four small open chevrons on it.
- They show only whilst the npc stands: not sat, lain or crawling. They fade with the label, are never picked, and are not saved.
- They add no draw call. A second quad is merged into the npc's geometry beside the label's, and the vertex shader lays it flat, unskinned (`marksColor`, `vertexPosition`). Without a mark it has no size.
- Each is a layer of `w.texNpcBase`, drawn in white and tinted by the material. To add one, add it to `npcMarks`, and its drawing to `draw`, in `service/npc-marks.ts`, then reload. The World menu's debug **npc maps** shows them all, below the baked effects.

## The effects

| Effect | Look | How |
| --- | --- | --- |
| `static` | A dot screen, as one shot so (`docs/combat.md`) | Screen space |
| `ghost` | A stipple dropping half their screen pixels | Screen space (`stippled`) |
| `noir` | The frame grade's grey | `noirTone`, `service/extra-fx.ts` |
| `shroud` | Cloth of `shroudConfig.color`, their rim alone showing their shape | Replaces the skin |
| `burning` | Charred, glowing flames flickering, toned to sepia, with embers. To `1` it spreads from `fxOrigin`, the feet unless set (`npc.setFx`'s `from`). From `1` to `2` the flames die down, the embers thinning, leaving them charred. E.g. `scp-457`, and its victims | Baked, from noise (`burningConfig`) |
| `embers` | Sparks rising off them, cooling as they fade | `NpcEmbers`, `emberConfig` |
| `decay` | scp-035's host: faded, grimed, cracked, rotting, holed. Their body withers a little (`npc.withered`) | Baked, from noise (`decayConfig`) |
| `nerves` | scp-610's: nerves in red over their skin and limbs of flesh, spreading from the spine | Baked, from an svg (`nervesConfig`) |

Each one's share grows with `fxAmount`.

## Baked effects

An effect painted on the body is baked once into a 256px texture in the skin's uv layout (`NpcFxMaps`, `components/npc-fx-maps.ts`, `w.npc.fxMaps`). The material reads it at the mesh's own `uv()` in one fetch, and thresholds it by `fxAmount` (`fxMapped`). So dozens of noise samples a pixel are paid once, by the GPU, rather than every frame.

![a baked effect, from first use: what its wearers show meanwhile](npc-fx/bake.svg)

- **The bake** draws the model at its uvs, each fragment given its bind position. A kind's `paint` turns that into rgba: noise, a distance, e.g. from the spine, or what a drawing holds there.
  - `burning` is noise alone: flame tongues stretched upright, char, and height up the body made ragged. Its flames flicker in the material, by a wave rising with time, so the map stays still.
  - `decay` is noise alone: stain, grime and hole noise, and the distance to a crack.
  - `nerves` reads its drawing, packing each texel's kind (sheath, core, muscle, striation) into one channel, beside the spread from the spine.
- **On first use.** Nothing is made at boot but a 1px placeholder for each. Until baked its wearers are hidden, e.g. scp-457. A failed bake shows them without it, never retried (`failed`).
- **Pitfalls**, each met once.
  - A target is drawn into before any material reads it. Else three remakes its texture as an attachment, and the materials' binding goes stale: they show nothing, or noise.
  - A re-bake draws into the same target. Never dispose one a material is bound to.
  - Each kind has its own placeholder. Two sharing one share one binding in the material, so both read whichever was baked first.
  - A bake waits for the World to boot. Before, `deferPipelines` skips a draw whose pipeline is not ready, so it would draw nothing, and an npc restored with `decay` would show no body at all.
  - It compiles with its target set, and draws a `Scene`, not a bare mesh. Else the draw cannot use the compiled pipeline and makes another synchronously, a stall on a cold GPU.
  - Its rows run down, as a texture's: the bake puts uv `v` at the top. The wrong way round, the head reads the legs.
  - `resetMaterials` alone leaves the mesh on its old material, so `setFx` then changes nothing. Respawn the npc instead.
- **Seeing them.** The World menu's debug **npc maps** shows each map in use as stored, then its channels alone (`FxMapsModal`, `service/debug.tsx`).
- **In DEV** an edit to an fx svg bakes again (`watch-fx-svgs.ts`, after a `pnpm dev` restart), as does any `NPCs` hot reload, e.g. of `const.npc` (`fxMaps.reset`).

### Worn parts

A skin's `worn` meta names its parts that are worn, not flesh, e.g. scp-035's `worn=face+`: its mask. The flesh effects, `decay` and `nerves`, leave them as they are wherever they show: on their own wearer, or on another by a skin remap. So a decaying host's mask stays whole. Effects on the whole look (`ghost`, `static`, `noir`, `shroud`) still apply.

- Names are remap tokens, e.g. `face+`, `head-`, `head` or a group's `arms+`, or `all`, comma separated. `head` takes in the face, its front.
- Each 4px cell of the skin layout has a part and layer id (`skinCellPartIds`), and each skin a bitmask of its worn ids (`wornBits`, refreshed as the skins load). Both are shared uniform arrays.
- Per pixel, the effect branch reads the id at the skin texel shown and tests its skin's bit in ints (`wornAt`): two lookups, no loop, and nothing for an npc without an effect. A float test may fall just short, e.g. `8 / 2^3` as `0.99999`.

### Drawing one

- An svg in the skin's 256px layout, `packages/app/public/fx/{kind}.svg`, named as its def's `source`. Faces are where `docs/skins.md` says (Where each face is), four units to a skin pixel.
- Draw each part where its faces are, and again in its overlay's place, else a jacket or hat hides it.
- A line crossing from face to face lines up at their shared edge, e.g. a rib wrapping round the torso, or a nerve from the torso's foot into a leg's top.
- Tell what each pixel is by colour, as the bake reads it: `nerves` takes a green over 0.25 as flesh, else nerve.
- `fx/nerves.svg` is written by `pnpm exec gen-nerves-svg` (`scripts/src/bins/gen-nerves-svg.ts`).

### Adding one

1. Add its kind to `npcFxKinds` and its tuning to `const.npc`.
2. Add a `paint` to `fxMapDefs`, with a `source` if it reads a drawing.
3. Add its branch to `fxMapped`, reading `fxMap(kind)`.

## Skin remaps

The other texture trick: an npc shows other skins' parts over theirs by offsetting uvs per part, still one fetch (`docs/skins.md`, Skin remaps).
