# Npc skins

The ONLY doc for how npc skins get from source files to the GPU.

## Sources

`packages/app/public/skin` is a symlink to `packages/media/src/skin`:

- `{key}--{namemcUid}.png`: a 64px Minecraft skin, e.g. `ra-0--86403319024aa40f.png`
- `{key}.svg` (optional): an overlay drawn over it at 256px, i.e. the detail
  - a top-level `<g>` titled `meta foo=bar ...` becomes the skin's `meta` (e.g. `prefix`, `noEyes`, `overlayHeadBackfaces`)
  - a `<g>` titled `ignore` is dropped when rasterised

`manifest.json` there lists them (`byKey`, with `svgPath` and `meta`), rebuilt by `rebuildSkinManifest`.
Its `meta.eyes` is where the skin's eyes are, found in the png: see `docs/skin-slices.md`.

`spawn` takes a skin by key or prefix, e.g. `spawn rob at:[2,0,3] as:r`: the first skin whose
key begins with it (`w.npc.findSkinKey`), an exact key first, else `w.npc.defaultSkinKey`.
A piped `spawn` takes each skin of a prefix in turn, e.g. `pick 3 | spawn npc:d- as:d`, or of a list, `as:d-0,medic-1`.
Without `as`, a new npc whose key is a skin's wears it, e.g. `spawn mtf-0 scp-1000 at:$( pick 2 )` (`ownSkinOf`).
A respawn keeps what they wear.

## Sheets

`pnpm exec gen-skin-sheets` only lays them out: one **256px** cell per skin, written to `sheets.json`
(`skin`, `skinSheetDims`). It draws nothing.

There are two sheets, so a World boots on the skins worn at boot alone (`bootFamilies` in `gen-skin-sheets`):

- Sheet 0 holds the families d, medic, mtf, postdoc, ra and robot. The `skins-and-gltf` query waits for it alone.
- Sheet 1 holds the rest, e.g. scp, cultist, chaos and hazmat. It loads after (`loadSkinSheetsEach`).
- Until it arrives, its skins are a black body: base faces opaque, overlays clear (`drawLoadingSkin`). Then each layer is redrawn.
- A new family goes in sheet 1 unless added to `bootFamilies`.

**In DEV** the World draws each sheet itself (`service/skin-sheets`): per skin its svg, else its png,
nearest-neighbour. Those canvases feed `w.texSkin`
directly, and each is POSTed to `/api/skin-sheet/:sheetId`, where the dev server writes
`public/sheet/skin.{sheetId}.png` and runs `pngquant` on it — written only if its pixels changed.
The server writes only those sent from loopback. A page reached by a network address over unsecured https drew
the D-class skins orange, their `mix-blend-mode` lost.

**In production** no skin png or svg is fetched: `w.texSkin` (256px, one layer per npc) is drawn
from `skin.{sheetId}.png` alone. So **load a World in DEV before committing**, else it is stale —
`.githooks/pre-commit` warns when a staged skin png or svg is newer than the sheets.

A DEV World redraws the sheets (the `["skins-and-gltf"]` query) on:

- every load
- an svg edit (`skinSvgsChanged`)
- a png edit, which reruns `gen-skin-sheets` (`skinSheetsRebuilt`)
- the **skins** button in WorldMenu's dev scripts, which reruns `gen-skin-sheets`

Only a browser renders the svgs faithfully: skia-canvas and resvg did not.

An npc holds its skin as an index into the sheet's entries. A new skin shifts the indices, so the World
remaps each npc by key when the skins change (`NPCs.tsx`).

## Making a skin

### Finding one

- Candidates come from namemc.com's tag pages, e.g. `/minecraft-skins/tag/robot`. Each `a[href^="/skin/"]` is a skin id.
- Cloudflare refuses curl there, so read them in a browser, e.g. Claude in Chrome. Fetch tags a few seconds apart, else 403.
- The texture itself downloads plainly: `https://s.namemc.com/i/{id}.png`.
- Show candidates front and back on a contact sheet, numbered, to choose from.
- A slim skin leaves columns 54–55 of the right arm and 46–47 of the left empty, so it is transparent at texel (54, 25).
  - Some fill them with junk instead, e.g. d-4's magenta and mint. So look at each arm too.
  - A slim skin taken as classic shows its arms a column off, the junk down their backs.
- A legacy skin is 64×32: make it 64×64 in the png itself, its left limbs the right ones flopped face by face.
- A starter svg is the meta group and its image alone, widened if slim.

### The png

- A 64px Minecraft skin with CLASSIC arms, 4px wide. The model has no slim (3px) arms. A slim skin's arms
  must be widened in its svg's embedded image, repeating each 3px face's middle column.
- No base face may have a transparent texel. The material discards it, leaving a hole, e.g. half an unwidened slim arm.
  Check the embedded image, or that the svg paints over the gap, as postdoc-0's does.
- Named `{key}--{namemcUid}.png`, with TWO hyphens. One hyphen and `rebuildSkinManifest` skips it with a warning.
- The key's prefix is its family: `spawn x as:mtf` takes the first skin whose key begins `mtf`.

### The svg

- `{key}.svg`, `viewBox="0 0 256 256"`: 4 units to a skin pixel.
- First a top-level `<g>` titled `meta prefix={family}`. In it is the png as an `<image>` 256 square, with
  `image-rendering: pixelated`, its `href` a data URI. Everything after it draws over the skin.
- A flag in that title becomes `meta`, e.g. `meta prefix=mtf noEyes`.
- The meta group must stay top-level. Wrapped in another group, e.g. one masking the whole skin, its meta is never read: mask each top-level group instead (`cultist-0`).
  - A bare word is `true`. A value after `=` is parsed as JavaScript, else kept as a string (`tagsToMeta`). So `x=0.5` is a number and `prefix=mtf` the string `mtf`, but a value naming a global, e.g. `Math`, is that global.
- Avoid `<use>`. Boxy SVG re-saves each one as a full copy of what it names, the png included.
- Keep the `<title>`s: they are how a part is found in Boxy.

### What the model shows

- The OVERLAY layers render wherever they are opaque, as a shell a little outside the body. The npc
  material discards alpha under 0.9. So clear stray overlay pixels, and draw nothing part-transparent there.
- As in Minecraft, the overlay shows only its outer faces. A skin whose meta has `overlayHeadBackfaces` shows the head overlay's four sides from within too, e.g. a crew cut's rim seen across the head (`d-5`).
  - Its npc's material is double-sided, and `shownFace` discards every other back face (`setOverlayBackfaces`, `components/npc-material.ts`). Other npcs' stay single-sided.
- A skin's meta can thin its wearer: `limbs=0.5` for arms and legs half as wide, `legs=0.6` for the legs alone, `body=0.6` for a narrower torso, e.g. `scp-096`, `scp-106`, `scp-682`.
  - The vertices, base and overlay, move in the bind pose (`setBodyShape`, `service/geometry.ts`). Each limb narrows about its own axis, the torso about the body's.
  - The chest narrows half as much as the hips and stomach, keeping the shoulders. The arms keep their axes, a little away from the chest. The legs follow the hips in.
  - `headDepth=0.7` makes the head shallower front to back, its face kept where it is (`scp-106`).
  - `taper=0.35` narrows each limb toward its end to that share, and the torso toward the hips half as much (`scp-650`).
  - `armTaper=0.75` narrows the arms alone, else they take `taper` (`d-2`).
  - `headTop=0.7` narrows the head toward its top, e.g. a hood (`cultist-0`). Never round a head by masking its base: the texels cut away are holes.
  - `head=1.3` scales the head about its base, the neck (`scp-017`). It keeps its proportions under `height`, which would otherwise squash or stretch it.
  - `stoop=0.1` leans the torso forward and down above the waist, by that share of its height (`scp-1000`). The arms and head move with it by their bones, not their vertices, so they bend whole (`shiftJoints` in `geometry.ts`).
  - `agentRadius=1.5` makes their crowd agent that much wider (`npc.agentRadius`), so the crowd keeps others off a big body (`scp-1000`). Below `1` it is narrower, e.g. `scp-017`'s `0.65`, matching its `scale`. It is capped at half the crowd's neighbour range (`collisionQueryRange`): the crowd only parts two agents it finds as neighbours, so their radii must add up to no more than that.
  - The skin is drawn at full width as usual, and squeezed. Thinning a limb by transparent texels instead shows it hollow: through the gaps, its far faces are culled.
  - Every npc has its own geometry, so others are untouched. `npc.syncSkinShape` applies it with each skin, and restores it for the next.
  - Each shape is worked out once, then copied in (`w.npc.shapeCache`, keyed by shape, with the bind pose as `bind`). A glTF reload clears it.
- A skin whose meta has `scale=0.5` is drawn half size, e.g. `scp-017`, and `height=1.25` a quarter taller, stretched upright alone, e.g. `scp-096` (`npc.widthScale`, `npc.heightScale`). Their shadow and select ring scale with `widthScale` (`NpcShadows`, `NpcRings`). Their label sits as far above their own head as a default npc's is above theirs, scaled with them, a bigger `head` raising it (`anim.labelShiftFor`).
  - A door's lintel is about 1.7m, and an npc stands about 1.53m. So past `height=1.12` they stoop (scp-106, at `1.12`, is stooped low enough already) to pass through a door, in the `duck` clip added over their gait (`docs/blockbench.md`). They stoop once their head is within 0.7m of its line, stood under it or their path crossing it. They stand once it is 0.35m past, or 0.9m off if they turn away (`doorwayDuck` in `const.env`, `syncDoorwayDuck` in `use-world-events`). Passing by, they stay upright. A crouch hides the stoop. Past `height=1.3` (`crouchAbove`) they crouch instead.
  - Their agent, gait and stance are unchanged by either. Their head height (`anim.headY`) scales with them, even mid-pose.
  - `scale` only shrinks: it is capped at `1`, since a wider body would reach past its agent, into walls and other npcs. Grow by `height` alone, upright.
- A skin's meta can give its wearer clips of their own: `clips=scp_096` plays `scp_096_walk` for `walk`, and so on — see `docs/blockbench.md`. `npc.setClipsOf(skinKey)` plays another skin's instead, e.g. disguised as its wearer (`npc.clipsFrom`), and `null` their own. Mid-walk too: `setPose` fades out any running clip of a set since swapped.
  - jsh `skin kate clips:scp-035` plays another skin's clips instead, e.g. a masked host's walk, and `clips:own` her own (`npc.setClipsOf`). A clip set worn without a skin goes by its prefix, any with its own idle: `clips:brain_dead` plays `brain_dead_breathe`, `brain_dead_walk`, `brain_dead_backwards` and `brain_dead_strafe_*`, the shared clips otherwise, at half pace and never running (`deathConfig.limpPace`). Saved with the map.
- A skin's meta `voice=female` gives its wearer a woman's voice, e.g. a wound's gasp (`docs/audio.md`). Without it, a man's.
- A skin's meta `move=warp` has every move fade straight there instead of a walk (`w.e.warpTo`, as jsh `warp` does), stopping at a door they can't pass. It blinks, unless `warpSecs=0.3` fades over that many seconds (`scp-173`, `scp-650`).
- A skin's meta `cannotDo=sit,lie` refuses those doables: moving, fading or spawning onto one throws `not doable` (`npc.cannotDo`, checked in `findFreeDoMeta`). `scp-173` and `scp-650` stand only.
- A skin's meta `immune=scp-049` spares its wearer that SCP's attack, e.g. the mtf skins and scp-049's touch: see `docs/scp-attacks.md`.
- A skin's meta `muzzleAvoid=tuck` has a raised phaser tuck by walls and draw in for people, rather than flip, e.g. `mtf-*` and `chaos-*`: see `docs/combat.md`, Which clip.
- A skin's meta `ignoreHits=hit,armour` lists the shot outcomes they play nothing for: no pain clip, no flinch (`npc.ignoreHits`). `scp-173` ignores `hit`, `armour`, `down` and `kill`: a shot never moves it, nor kills it.
- A skin's meta `outlineLight` gives its wearer a grey border, not black (the theme's `npcs.outlineLight`, `0` to `1`), e.g. `scp-017`, which is black itself. Beside another npc behind them, a light border wins (`service/npc-outline.ts`).
- A skin's meta can give its wearer an effect, e.g. `fx=noir`: see `docs/npc-fx.md`.
- A skin's meta `worn=face+` names parts worn, not flesh, e.g. scp-035's mask: the flesh effects (`decay`, `nerves`) leave them be, on its wearer or in a remap (`docs/npc-fx.md`, Worn parts).
- **Skin remaps.** An npc may show other skins' parts over theirs, e.g. a medic's head, or scp-035's mask: `npc.remapSkin("head:medic-1 mask:scp-035")`, jsh `skin rob head:medic-1`, or their menu's **remap** toggle (`PickMenu`), which opens below it a **clips** picker, for a clip set played instead of their own (`npc.setClipsOf`), then a humanoid outline with each part's skin picked beside it, both layers at once, bar the face's overlay alone (labelled **mask**), else base and overlay apart (**simple** or **refined**) (an overlay a shell just outside its part), the remap's code (copied by its icon, edited by a click), and **reset**: **skins** for the remap, **clips** for a clip set, each shown whilst one is worn (`SkinParts.tsx`). It shows the head and face alone, else every part (**head** or **all**), eased between. Both toggles are kept for every npc and World.
  - A token is `{part}[-|+]:{skin}[@{part}]`: `head-` the head's base, `head+` its overlay, `head` both. Parts are `skinParts` (`all head face body rightArm leftArm rightLeg leftLeg`), groups `skinPartGroups` (`arms legs`). `mask` is `face+`. `@` reads another part of that skin, `own` takes one back, `reset` all. The old `Base` and `Overlay` still parse.
  - Each token becomes a patch: a rect of the skin's 64px layout, the same in every layer of the texture array. The shader picks one layer and uv per pixel from at most `maxSkinPatches`, so still one texture fetch, in a uniform branch an npc without patches skips (`patched`, `npc-material.ts`). A patch's share dithers it in. Larger parts draw first, so a face covers its head whatever order they were set in.
  - A patch is the npc's own, saved with their map as `skinRemap`, else placed `by` another, e.g. a morph, drawn over theirs and never saved. A mimic of an npc shows their remap too (`npc-morph.ts`, jsh `act mtf-0 mimic:rob`).
  - The layer is picked by `mix` and `step`, never `select` of two texture reads: a texture read under a per-pixel test broke the npc shader.
- The torso is three cuboids, chest, stomach and hips. The chest's top samples the body top, under the head.
  - Every other top and bottom samples the body bottom, its lower edge at the front. A bend or crouch bares them at the seams.
  - So paint the body bottom as a slice through the torso, e.g. a coat's back and a shirt's front (`ra-1`).
- The head layer's unused corner, texels (0–8, 0–4), is sampled twice. The feet take (1–7, 0–4), and the torso overlay's tops and bottoms take all of it.
  - So anything opaque there shows at the seams between chest, stomach and hips, e.g. white lines (`d-4`).
  - Keep it transparent, as d-0's is. Then no feet are drawn.
- The rest of the template's unused corners are never drawn.
- The head is narrower than the chest, so the body top shows on the shoulders, either side of the neck. Paint it as the suit, in its clip too, never left black (`d-2`).

### Where each face is

In skin pixels, as `[x, y]` of a face's top-left corner. Multiply by 4 in the svg. Faces are 4 wide on a limb, the head's 8.

| part | top | bottom | right | front | left | back | overlay |
| --- | --- | --- | --- | --- | --- | --- | --- |
| head | 8,0 | 16,0 | 0,8 | 8,8 | 16,8 | 24,8 | 32 to the right |
| body | 20,16 | 28,16 | 16,20 | 20,20 | 28,20 | 32,20 | 16 down |
| right arm | 44,16 | 48,16 | 40,20 | 44,20 | 48,20 | 52,20 | 16 down |
| right leg | 4,16 | 8,16 | 0,20 | 4,20 | 8,20 | 12,20 | 16 down |
| left arm | 36,48 | 40,48 | 32,52 | 36,52 | 40,52 | 44,52 | at 48,48 |
| left leg | 20,48 | 24,48 | 16,52 | 20,52 | 24,52 | 28,52 | at 0,48 |

- Faces of a part lie side by side as they wrap round it: right, front, left, back.
- A top's lower edge meets the front's upper edge.
- The body is 8 wide and 12 tall; a limb is 4 by 12. A limb's upper and lower halves are separate cuboids, so a knee or elbow is at half height.

### Eyes

- The eyes are found in the png, in the face front, as whites with pupils beside them — see `docs/skin-slices.md`.
- The eye slices are drawn from the RENDERED face. So leave the eye row alone, and the skin texel beside each eye.
- A face that should never blink, e.g. a masked one, takes `noEyes` in its meta.
- A head or head overlay that is a helmet takes `helmet`, e.g. `mtf-0`, `chaos-*`, `hazmat-0`, `robot-*`. jsh `trauma` reads it from whichever skin their head shows after a remap (`docs/combat.md`, Trauma).
- Check `meta.eyes` in `manifest.json` once the dev server has rebuilt it.
- It reads the svg's embedded image, as drawn, else the png. So an eye moved in the svg needs no change to the png (`d-2`).
- A white is grey and not dark (`tune` in `skin-eyes.ts`): chroma under 12, luminance at least 60. A warm white is missed, and grey hair that bright on a face row is taken for whites.
- Where it finds the wrong thing, e.g. a grey headband taken for whites, the svg's meta gives them: `eyes={open:[1,5,2,1],pupil:[2,5,1,1]}` (`d-3`).

### Shading

- Shade a skin as a cartoon: clear flat colours, with sharp-edged shadows at most. Complex shading reads badly at the size an npc is seen.
  - Soft gradients, blurs and noise textures look muddy, not detailed. So does the png's own 4×4 tonal blocking.
  - Flatten each material to one colour over its texels, then draw shadows as hard shapes in one darker tone. Examples are a band at a face's foot, a limb's inner face, and a crease at an elbow or knee (`medic-{1,4,5}`).
- An edge cut by alpha, e.g. a coat's V on the body overlay, steps at texel size, since the material discards alpha under 0.9. Draw both sides on the overlay instead, so the edge is a drawn colour edge (`medic-1`).
- An overlay ring round a lower leg, e.g. a cuff or shoe cover, juts out. Clear it from the embedded image and draw it on the base (`medic-4`, `medic-5`).

### Detail

- Draw at the svg's resolution, not the png's. A shape there is four times finer than a skin pixel, which is
  how a pixel visor becomes goggles, or a pixel helmet a smooth one.
- To change pixels themselves, e.g. recolour a suit, remove a stray braid or fill a transparent face, change
  the embedded image rather than painting over it.
- To clear texels with ImageMagick, copy a transparent patch over them: `( -size WxH xc:none ) -geometry +X+Y -compose Copy -composite`. `-region … -alpha transparent` leaves them.
- Widening slim arms, clear each arm's 16px square first. Else the old layout's overlay texels show through the new one's gaps.
- A face is drawn cartoony, else it is lost at the size an npc is seen. Bold shapes with dark outlines, a few features exaggerated: big eyes with small pupils, a wide mouth, teeth as separate shapes with gaps (`scp-106`). Fine creases, soft shading and realistic proportions blur into mush.
- A screen for a face (`robot-2`, `robot-4`) is drawn near-black, its eyes in a bright core over a blurred glow. A dark grey screen reads faded in the World.
- A face of noisy texels reads as pixelated. Flatten them to a tone per row, its eye texels kept for detection, and draw brows, eyes, nose and mouth in the svg over them, each eye within its texels so a blink covers it (`d-5`). The face's shading overlays darken it most: keep its `face-shade` centre near white and the front's hard-light faint, else it reads darker than the arms.
- Fine detail on a face, e.g. glasses (`medic-1`), goes on the head overlay as opaque strokes, its pixel original cleared. The eye slices never touch the overlay.
- Hair at the back of the head is drawn on the head overlay as tufts, never as one even plane, which reads as a raised panel (`d-4`).
  - The back takes pointed clumps of differing lengths, hanging from its top edge with gaps between. A crown covers the rear of the top face, its tips pointing forward. Each side takes a short clump at its rear.
  - The top face's upper edge meets the back. The right side's rear is its left edge, and the left side's is its right edge.
  - The base hair under them takes each tuft's blurred shadow just past its tips, and strand lines carrying on from the tufts'.
  - Drawn over a filtered image, they take the same filter (`#punch`), else their browns do not match.
- Short coily hair is small seeded coils on the head overlay, each a dark clump with a C-shaped curl, ending raggedly above a taper (`d-1`). The base beneath is the hair's colour with fine curls, and below a ragged edge it is skin, with stubble thinning out. It takes `overlayHeadBackfaces`.
- Messy hair mixes the two layers (`d-2`).
  - The overlay takes short curved tufts of random size and mixed tones, each clipped to its face. On top they lie away from the crown, and elsewhere they hang down.
  - The base hair takes streaks along the same flow, clipped to its hair texels, and the tufts' blurred shadows.
  - A seeded random keeps it the same each time it is generated.
- A crew cut is a band of overlay hair round the rim of the head (`d-5`).
  - On the top face it is a narrow ring hugging the edge, half a texel to a texel wide, with a ragged inner edge. The base hair shows within it. It hangs a short way down the front, with a ragged lower edge.
  - Down the sides and back it hangs further, spiked, then breaks into flecks growing sparser with depth. That is how overlay hair dissipates, since anything part-transparent is discarded.
  - A full cap, or one notched along the rim, reads as a box.
  - Gradients give it form, darker toward the ragged edges. Fine short strokes texture it.
  - On the base, hair below the cap becomes skin, with stubble fading toward the neck.
- A beard is drawn on the head overlay, a darker copy on the base as its shadow, the lips on the base showing through its mouth (`postdoc-1`).
- Eyes are never too light, and brows never bold black. Mute an eye's white, darken its pupil, and draw the brows in a dark hair colour (`d-2`).
- Accessories and loose strands on the head overlay, e.g. clips, a knot, stray tufts, read as noise at this size. Remove them.
- Long hair below the head does not work, on the base or the overlay. Remove it from the body, each texel taking the nearest suit colour on its face (`d-4`).
- A D-class skin has a big D on its back, over a number made unreadable by `#worn`, and a chest patch with its own worn tag. Copy d-0's `inmate marks` group, changing the numbers.
  - On a white top they are dark, the patch's tag light (`d-3`).
  - A suit drawn on the body overlay too would hide them. Move them onto it, `translate(0 64)` (`d-5`).
- A blend layer paints a transparent texel in its own colour. So a clip, e.g. `suit-pale`, must cover only opaque texels: recompute it after any change to the image.
- A download may hide a watermark in its unused corners (`d-3`). Clear them, above all the base head's (0–8, 0–4).
- Small details drawn in texels read as low res, e.g. a stethoscope, a red cross, lapels, buttons or a speckled shirt (`medic-1`, `medic-2`, `medic-4`). Take them out of the embedded image, filling with the cloth beside them, and redraw them in the svg as crisp shapes in flat tones.
- Tattoos drawn in texels read as blotches. Take them out of the embedded image and redraw them as ink: strokes joining neighbouring tattoo texels within a face, dots for lone ones, clipped to the faces (`d-5`).
  - No stroke crosses an elbow or knee, at half a limb's height (texel row 26 for the right arm, 58 for the left). The halves are separate cuboids, so ink across the bend breaks as it bends.
- Wires and plates drawn in texels read as noise (`robot-3`). Flatten the chassis and plates to one colour each, redraw the wires as round strokes joining their texels within a face (a dark shadow, the wire, a thin shine), and bevel each plate's edges.
- Light cloth, e.g. a white coat or pale scrubs, is one flat colour with hard shadow shapes (see Shading), never a noise texture (`medic-{1,4,5}`).
  - `medic-{0,2,3}` still have the older gradient form shading and faint fold and weave filters. These read as muddy.
  - White and pale blue still reading too light takes darker lines, not darker colours (`medic-2`). A multiply group of 1px strokes, unclipped, draws a firm seam where one colour meets another within a face, a lighter line round each face's edges, and a few folds at knees and elbows. One grey reads as dark blue on the blue and as grey on the white.
  - A gamma or scale filter darkening pale cloth turns it another colour, e.g. pale cyan into teal. Avoid it when the colour is the point.
  - Put `mix-blend-mode` on the clipped group itself. A clip isolates the group, so children blending inside it see an empty backdrop, and paint grey.
- A protective suit is one bold flat colour per suit, not a gradient (`hazmat-{0..2}`). Crumple, grime and soft creases over it read as busy.
  - Its detail is bold and sparse: a few discrete folds, each a crescent with a dark ink line, a seam, and its kit (a mic, a hose, a pocket, a strap).
  - A side is told apart by a big semi-transparent dark circle clipped to its faces, or an embossed panel (`hazmat-1`'s back).
- A skin needing only a little form takes one subtle multiply group over every face of its body and limbs, base and overlay, clipped to their opaque texels (`form-body`), and a lighter one over its head (`form-head`), as `ra-{1,2}` and `postdoc-{1,2}`.
- Bare skin takes d-0's per-face shading (its `suit` group), which gives limbs their form.
  - Bare forearms under `#punch` read near white. Clip a warm multiply, a faint mottle and that shading to their texels, with a shadow under the sleeve hem (`d-2`'s `arm skin`).
- A fringe on the head overlay reaching the brow row hides the eyes, as the camera looks down. End it a row higher (`d-2`). Leave a dark skin out of the contrast filter, which crushes it to black (`d-3`).
- A D-class suit is grey, whatever the download's colour. It is greyed (`saturation`), darkened (`multiply`) and blotched (`#blotches`), as d-0's is, all clipped to its own suit texels (`suit-pale`, a rect per run).
  - A pale download reads faded beside d-0 and d-1. Raise its contrast and saturation by a filter on its `<image>` (`#punch`), and darken its suit's multiply, e.g. `#707070` (`d-4`).
- A face is shaded as d-0's is, over its own features: darker toward its sides, under the fringe and at the chin. A pale face takes d-0's front spotlight faintly, else it is blown out (`d-4`).
- Medic-0's head shading reads well on most skins: a hard-light spotlight over the face and top of the head,
  and the sides and back a little darker.

### Checking

- The dev server rebuilds `manifest.json` on any skin png or svg change. A DEV World redraws the sheets.
- Check an svg written by hand or script with `xmllint --noout`. One that does not parse is not drawn.
- Spawn the skin next to the player, in `sight`, to see it lit as it will be.
- jsh `debug_skins rob as:` spawns one npc per skin in a circle about rob, facing them, named e.g. `mtf1`. `as:mtf` (or `prefix:`, `pre:`) keeps one family, `r:2.5` widens it. Without `as:`, it spawns none, so a typo never spawns every skin.
- Load a DEV World before committing, so `sheet/skin.N.png` and `sheet/skin-slices.N.png` are current.
- The dev server saves a sheet only when what it is drawn from changes: its layout, its skins' sources and meta, or the drawing code (`skin-sheet-hash.ts`). The hash is kept in the png. So another browser's rendering never rewrites it.
- It saves only from this machine, over http. A self-signed https page (`USE_HTTPS`) may draw them wrongly when certificate invalid.
