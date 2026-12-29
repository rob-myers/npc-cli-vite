# npc-cli-vite — Claude notes

## Working rules

- **Never stage** (`git add`) unless asked. Once asked to stage a change, restage its files after each later edit to them. Committing is the user's.
- **Make every edit whole.** The dev page hot-reloads every save, so a name used before it is imported or declared breaks the render at once.
  - Write a new file FIRST, then add its import and its use (e.g. a JSX mount) to the importer in ONE write.
  - Then run `npx biome lint --only=correctness/noUndeclaredVariables <files>` on what was touched. It takes milliseconds.
  - Typecheck with `pnpm types --force` from the root: `tsgo` over every package in seconds. Not `pnpm typecheck` or `npx tsc`, which take minutes.
  - The running dev server never sees a new `exports` subpath in a `package.json`: only a restart does. Export from a path it already resolves instead, e.g. the package's root.
  - Nor does it see an edit to a Vite plugin, `scripts/src/vite-plugin-*.ts`: restart `pnpm dev`. A service a plugin loads by `ssrLoadModule` reloads by itself, e.g. `service/gen-assets-json.ts`.
  - Avoid reloading the whole page: see [Full page reloads](#full-page-reloads).
- **Comments are TERSE and sparing.**
  - One short line, never a paragraph, and only what the code doesn't already say. Prefer none to a restatement.
  - Attach one to the syntax it explains: a JSDoc on the `const` (or field, or function) beats a trailing or free-floating `//`.
  - A JSDoc is two lines at most. Give the "why" in a clause. Never recap a mechanism the reader can see.
- **Comments are CLEAR.**
  - A plain statement, subject first, one idea to a sentence. Say what the thing is or returns before why.
  - No stream of consciousness: no clauses strung together on commas, dashes and colons, no "X, so Y — unless Z: W".
  - A second idea is a second short sentence, or left out.
- **"The plan doc" is the plan review view** in the VS Code extension, opened by `ExitPlanMode` on the plan file (entering plan mode first if need be). It is never `code <file>` or a Claude Doc.
- **Commit messages are terse and clear.** A short subject, then a few bullets of a few words each, e.g. `- Folding the front window ends it.` No clauses, no explaining how.
  - Say what is done, as it behaves now. Never describe the old bug, which reads as the new behaviour.
  - It must make sense to someone who hasn't seen the code or the chat.
- **Clipboard markdown is plain ASCII** (e.g. a PR body via `pbcopy`). No typographic dashes, arrows, `±`, `°`, `§`, no emoji such as 🤖. Check with `grep -P '[^\x00-\x7F]'` first.

## Project structure

Pnpm monorepo. Key packages:

| Package | What |
| --- | --- |
| `packages/app` | Vite app entry, public assets (sheets, symbols, maps, decor, skins) |
| `packages/ui/world` | main 3D world: React Three Fiber components, camera, NPCs, lighting |
| `packages/cli` | terminal/shell (tty, jsh commands) |
| `packages/media` | static asset keys, symbol metadata, source images e.g. starship geomorphs |
| `packages/util` | shared geometry (`Mat`, `Vect`, `Rect`), services, TSL helpers |
| `scripts/src` | Vite plugins, map-edit API, asset processing (skia-canvas thumbnails) |

## Read before you start

| Before | Read |
| --- | --- |
| changing anything in `packages/ui/world` | `docs/world-conventions.md` |
| writing or changing a jsh command | `docs/jsh-commands.md` |
| changing keys, pointer, touch or gaze mode | `docs/player-input.md` |
| testing in the page through the `npc-cli` MCP | `docs/mcp.md`, Working rules |
| touching a topic below | its row in `docs/topics.md`, then its doc |
| writing a shader, or on an odd type error or freeze | `docs/gotchas.md` |

**Topics**, each in `docs/`. Each is the ONLY doc for its topic: update it rather than starting another.

`floor.md`, `doors.md`, `walls.md`, `lighting.md`, `crisp-fills.md`, Obstacle spritesheets `starship-sheets.md`, Npc skins `skins.md`, `npc-fx.md`, `blockbench.md`, Slices and eyes `skin-slices.md`, Strafing `npc-strafe.md`, `crawl.md`, `sidestep.md`, `separate.md`, `dodgem.md`, `npc-placement.md`, `npc-moves.md`, Stance `npc-stance.md`, Breath `npc-breath.md`, `navcat.md`, `workers.md`, `time.md`, `lockstep.md`, `tasks.md`, jsh pausing `jsh-pause.md`, WebRTC Worlds `web-rtc-worlds.md`, Decorator panel `decorator.md`, `inventory.md`, `combat.md`, `deaths.md`, Attacks `scp-attacks.md`, `psi.md`, `audio.md`, `camera.md`, `shields.md`, `portals.md`, MapEdit saving `map-edit.md`, `symbol-generation.md`, `memory.md`, Deploys and stale tabs `deploys.md`, Page load `page-load-perf.md`, Frame cost and faded rooms `frame-cost.md`, `plants.md`, `spots.md`, SkipNet `skip-net.md`, `autorun.md`, `acts.md`, `speech.md`, `graphs.md`, `perception.md`, `jsh-jobs.md`, MCP server `mcp.md`, `development.md`, `preview-checks.md`

## Conventions

- TSX/TS for almost everything. `camera-controls.js` and `CameraControls.jsx` are plain JS by design.
- A class-string constant is wrapped in `tw` (`@npc-cli/util`), e.g. `const barClass = tw("…")`, so Tailwind IntelliSense reads it. `tw` returns it as is: `cn` is for combining.
- A selector is a base-ui `Select`, never a native `<select>`. Its trigger is only as wide as what is chosen. Use `Picker`, from `@npc-cli/util/picker`.
- A tab has its own theme, chosen in its dots menu: `auto` (the page's), `light` or `dark` (`meta.theme`, else its def's `defaultTheme`). Its content gets `.theme-light` / `.theme-dark` and a `bg-background` of its own. Inside it, `UiContext.theme` and `useThemeName()` give the tab's theme (`themeOfUi`, `TabThemeContext`). Tokens in `theme.css` need a value in `.theme-light` too.
- A modal opened from a ui panel stays inside that panel, never over the whole page. Portal it into the panel's root (base-ui `Dialog.Portal container`) and position it `absolute`, not `fixed`.
- `useStateRef` (from `@npc-cli/util`) makes a stable ref-backed state object. Treat it like a class instance, not React state. Its methods go in alphabetical order.
  - Keep mutable data in it, not at module level, e.g. `movesBegun` in `use-world-events`. Its fields survive a hot reload, and new ones are added. A module-level `const` is made afresh, so in-flight work and fresh code see different copies.
- A frame loop (`useFrame`, `w.e.addFrameCallback`) never drives a React render: no `state.update()` from one, even on a change. Write to the DOM instead, e.g. `el.style`, as `NpcFocus` places and fades its marks.
- **A `service/` module never reads the World** (`w`, nor `npc.w`). It is given what it needs, e.g. `roomOutline.sync(rooms, gms)`, and its caller asks for a frame. A module built round the World lives in `components/`, e.g. `fade-rooms`, `speakers`.
  - `use-world`, the hook that finds a World in the query cache, is the one exception.
- Geometry in 2D uses `x/y` on the xz world plane: `y` in 2D is `z` in 3D. `parseGroundPoint` / `groudPointToTuple` (note the typo) convert.

**World**, the rules most often needed. The rest are in `docs/world-conventions.md`.
- Three.js WebGPU (`three/webgpu`) with TSL node materials (`three/tsl`), never GLSL strings.
- `w.n`, `w.view` and `w.r3f` may be null at mount: guard them.
- Npc actions, and every input, go through `w.e.act(npcKey, action)`, so lockstep records them.
- Keep `use-world-events` lean: a helper goes in a module of its own.
- Only npc modules import `const.npc`. An edit to `const.env` rebuilds the World.
- Find nearby npcs through `w.npc.near`, never by scanning `w.n`.
- An npc's body never shows through a wall, and never walks on the spot.
- Release every hard pin in a `finally`.
- Never call `w.view.forceUpdate` from a tick or World event: it freezes the page. Use `w.r3f?.invalidate()`.
- Post to the nav worker with `w.navWorker.post(msg, role?)`, never to a `Worker`.

**jsh**, likewise. The rest are in `docs/jsh-commands.md`.
- Only `packages/cli/src/jsh/world` knows of the World or imports `@npc-cli/ui__world`.
- The World never grows with an SCP: its attack is a jsh module in `jsh/world/scp/`.
- Never spread a command's context (`ct`): it is a Proxy.
- A long-running command must support kill.

## MCP server

The `npc-cli` MCP drives the `pnpm dev` page. The rest of its rules are in `docs/mcp.md`, Working rules.

- Use `tty-1` alone.
- Before EVERY call, write its input as a code fence, in a message of its own.
- Every test must be visible to the user: check the npcs are on screen (`shot`), and `w.disabled`, before each run.
- Count down before spawning or moving npcs: `await __devMcp.getState().countdown(3, "...")`.
- A result ending `[user input since last call: …]`: wait and retry twice at most, then ask.
- **Keep results small.** They fill the context. Return only the fields needed from `query`, pass `since` to `console`, and take a `shot` only when the look is in question.
- Keep `query` scripts short too. One used twice becomes an export of `jsh/world/*_mcp.ts`.

## Full page reloads

A reload loses the user's place. Avoid one.

- Never import or fetch a module's URL from an MCP query: each later edit to that file reloads the page. Call World code through `w`.
- A reload for no clear reason: look for such a query, else ask the user to restart `pnpm dev`.
