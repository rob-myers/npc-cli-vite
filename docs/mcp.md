# MCP server

The ONLY doc for the `npc-cli` MCP server. It lets Claude drive the running app: try a line in a tty, keep
what works as TypeScript, run it, and see what happened.

## Setup

- Run `pnpm dev`. It serves on `DEV_PORT`, 5173 by default.
- Claude Code starts the server from `.mcp.json` (`node --import=tsx scripts/src/mcp/server.ts`). `/mcp`
  lists it as `npc-cli`.
- On first use it attaches to Chrome on CDP port `NPC_MCP_CDP_PORT` (9382). If none is running, it
  launches a visible one with its own profile, and opens the dev page there.
- That Chrome is a second instance of your usual Chrome, kept apart from yours by its own profile.
  - Not another Chrome. Each has had an issue:
    - **Chrome Canary** drew at 60fps where the usual Chrome drew 120fps, on the same Mac (Canary 160, Chrome 156).
      Unexplained. Both were on battery in Low Power Mode.
    - **Chrome for Testing** cannot sign in to Google, so it has no Gemini in Chrome ("Ask Gemini").
  - It shares its app with yours, so the Dock and Cmd-Tab may bring yours forward.
  - Its launch flags stop Chrome throttling the page whilst its window is hidden or covered.
  - WebMCP is on in its profile, set by hand once: see [WebMCP](#webmcp).
- A windowless Chrome may still hold the port, e.g. one relaunched with `--no-startup-window --restart`.
  Quitting its windows leaves it running, and the MCP attaches to it again. Find it and end it:
  `pgrep -fl remote-debugging-port=9382`.
```sh
# Is anything serving the port?
curl -s http://127.0.0.1:9382/json/version

# If MCP not started, do what `openPage` in `cdp.ts` does
"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --remote-debugging-port=9382 \
  --user-data-dir="$TMPDIR/npc-cli-mcp-chrome" --no-first-run --disable-background-timer-throttling \
  --disable-backgrounding-occluded-windows --disable-renderer-backgrounding \
  --window-size=1400,900 http://localhost:5173/ &

# If one is running but has no window, ask it for one on the dev page:
curl -s -X PUT "http://127.0.0.1:9382/json/new?http://localhost:5173"
```
- Its profile is `$TMPDIR/npc-cli-mcp-chrome`, so its saved data and sign-in carry over between launches.
  One a newer Chrome has opened, e.g. Canary, makes an older one warn: delete the folder to start afresh.
- Each Claude session starts a server of its own, so old sessions leave theirs running. List them with the
  session each belongs to, its parent's `--resume` id if any. Killing one disconnects that session's `npc-cli`
  until `/mcp` reconnects it.
```sh
for pid in $(pgrep -f mcp/server.ts); do
  ppid=$(ps -o ppid= -p $pid | tr -d ' ')
  echo "$pid parent $ppid $(ps -o lstart= -p $pid) $(ps -o command= -p $ppid | grep -o -- '--resume=[^ ]*')"
done
# This session's has the parent `ps -o ppid= -p $$` prints, from Claude's own shell

```

## WebMCP

`packages/app/src/web-mcp-tools.ts` offers the jsh terminals to a browser agent through WebMCP
(`document.modelContext`), once switched on in the main menu: **WebMCP: on**, saved in localStorage (`web-mcp`, `src/web-mcp.ts`). It is off by default, and greyed out where the browser has no WebMCP. `main.tsx` loads it at boot only if on, in DEV and production. Switched off, the tools are unregistered.

- `list_terminals` gives each open tty's key, and whether it is shown or busy.
- `write_to_terminal {line, tty?, waitMs?}` types a line into a tty, by default the one shown, and returns what it printed.
  It refuses a busy tty, and says if the line is still running after `waitMs` (10s).

Where it is on:

- **Production**: by the origin trial, whose token goes in `index.html` as `<meta http-equiv="origin-trial" content="…">`.
- **localhost**: by the flag `chrome://flags/#enable-webmcp-testing` ("WebMCP for testing"), set once per profile.
  - For the MCP's Chrome, set it, then quit that Chrome and let the next MCP call relaunch it.
    Chrome's own Relaunch button keeps its old command line.
  - It is not a launch flag (`--enable-blink-features=WebMCP`), which shows an "unsupported flag" banner.
  - The profile lives in `$TMPDIR`, so set it again if macOS clears it.

Who calls the tools:

- Not yet the Gemini panel in Chrome. Google has said it will support WebMCP, with no date.
- The Model Context Tool Inspector extension lists and runs them, by hand or through Gemini with an API key
  (free from Google AI Studio).
- Only Chromium browsers have WebMCP. Firefox and Safari have not committed to it.

## The page side

`packages/app/src/dev-mcp-hooks.ts` is a zustand store, exposed as `window.__devMcp`. Its methods are on
`window.__devMcp.getState()`:

- opening ttys, running lines in them, and reading what they print;
- `query`, which runs a function on the World;
- `worldToClient`, which projects a world point onto the screen;
- `refetch(queryKey)`, which refetches the app's queries by key, e.g. `["skins-and-gltf"]`.

Loading:

- It is DEV only.
- It loads on first use (`window.__devMcpLoad`), once the World has a canvas, not at boot. It imports the
  shell, and loading that early changes the order the app's modules load in.
- That once broke the app: the shell's `wasm_exec.js` stubbed a global `process` with no `env`, and
  `polygon-clipping` read it on load. The stub now has an `env`.

## Tools

| Tool | What it does |
|---|---|
| `jsh({ cmd, tty?, waitMs?, typed? })` | Runs one line in a tty, `tty-1` by default, typed visibly unless `typed: false`. Returns once the prompt is back, else after `waitMs` (2000) with the command still running |
| `output({ tty?, since? })` | What was written to the tty since a previous result's `since` |
| `interrupt({ tty? })` | Ctrl-c: ends the foreground command, so the tty takes input again |
| `query({ fn, world?, depth? })` | Runs `fn`, JS source such as `w => w.gms[0].rooms.length`, on the World and returns JSON. Writes to no tty. It runs in the page, so `window` is in reach. `world: ""` runs it with no World, e.g. to inspect a panel |
| `click({ x, z, y? } \| { clientX, clientY }, long?, button? })` | A real pointer press, e.g. to answer `pick`. A world point is projected by the camera |
| `console({ since?, level? })` | The page's console and exceptions, e.g. an HMR error. `level: "debug"` shows Vite's `hot updated` lines. On a hung page it still returns what was logged before, ending `[page not responding]` |
| `shot()` | A screenshot |
| `stack()` | The page's JS call stack now, innermost first: paused, read and resumed. On a frozen page, called a few times, it shows where the loop is. Lines are of Vite's served code |

A call waiting over 5s pings the page (`pingMs` in `cdp.ts`). It fails with `page not responding` if the ping goes unanswered as long, e.g. on a hung main thread, so no call hangs for good. The server enables the debugger as it connects, which `stack` needs from before any hang: so make a call before reproducing a freeze. Any pause it did not ask for is left be, so DevTools breakpoints work. So a `debugger;` statement pauses the page whilst the server is connected, DevTools open or not. The debugger keeps at most 10MB of unused scripts' sources (`maxScriptsCacheBytes`).

Each result ends with a status line, e.g. `{"running":false,"exitCode":0,"since":42}`.

About ttys:

- A tty opens as a tab beside `tty-0` the first time it is used.
- A tty busy with a foreground command refuses a typed line. Read its output, or interrupt it.
- Run a long command as a background job (`… &`) to keep the tty free.
- Use `tty-1` alone. Never open more, e.g. for a debug process: run it there in the background.
- Each tty has its own `~` (`/home`). Data that two ttys share goes in `/shared`.

## Working

1. Prototype in a tty: pipelines, `map`, `w n.rob.anim.fast`.
2. Keep what is reusable as an exported function of a `packages/cli/src/jsh/world/*_mcp.ts` module.
   Write it like the commands in `core.ts`. A new module must be added to
   `modules.js` and to the profile's `source /etc/{…}.js.sh`.
3. Check it loaded: `jsh({ cmd: "declare -F" })`, or `console` for an error.
4. Run it, interactively if need be. For example, `jsh({ cmd: "events 'e => e.key === \"enter-collider\"' | foo &" })`,
   then `jsh({ cmd: "move rob to:[…]" })`, then `output()`.

A World query longer than a line of `w` is a JS function too, e.g. in a `debug_mcp.ts`. It reads the World
from `ct.w` and returns plain data.

## Rules

### The shared tty

- **The user watches the tty.** Keep lines short and typed (`typed: true`), e.g. `npcs`, `move …`, `say …`.
- **Read bulk or exploratory state with `query`.** Never a long `w '…'` that floods the tty.
- **To switch tabs, type a line there.** A typed line brings its tty to the front.

### World state

- **Unpause before a test moves, turns or arms anyone.** The World is often paused, e.g. after a reload.
  Then a `move` waits, a `look` never finishes, and just after load `npcs` may print `[]`. Unpause with
  `query` `w => w.setDisabled(false)`, and again after anything that pauses, e.g. `w.npcFocus.open`.
- **Put back the view settings a session changed**, unless asked to keep them. Follow
  (`w view.setFollow true`) and the fade mode are saved.
- **Choose the fade mode for the session's aim.** Use `sight` to see what the player sees. `sense` or
  `ship` are fine otherwise, e.g. to debug many npcs (`w view.setFadeRoomsMode ship`). In `sight` an unlit
  room cannot be picked, so a `click` there does nothing useful.
- **Subscribe to `w.events` with `{ next }`**, never a bare function. A bare function makes EVERY event
  throw "listener is not a function" until it is unsubscribed, which breaks the user's commands meanwhile.

### Clicking and the view

- **`click` a world point only when it is on-screen.** Otherwise point the camera there first with
  `w view.lookAt '{ x, y }'`. Turn follow off first, or it pulls back to the player.
- **To show the player, use `w view.holdFrontier`.** It frames them and their frontier, and follows them until
  the camera is next touched. The follow button and `f` only turn the follow on or off.

## While Claude drives the page

### Showing each call's input

The VS Code extension shows an MCP call's result (OUT) but not its input (IN). So Claude writes the input
in its own message, as a code fence, just BEFORE each call:

- the `jsh` line in an `sh` fence,
- the `query` function in a `js` fence,
- anything else as its arguments.

That message is the fence ALONE. With a sentence in front, the extension condenses the message and the
fence is lost. Putting the input in the result does not work either: the extension collapses a result.

The session transcript has both. Follow it with:

```sh
tail -f ~/.claude/projects/-Users-robmyers-coding-npc-cli-vite/<session-id>.jsonl | jq -c --unbuffered \
  'select(.type=="assistant") | .message.content[]? | select(.type=="tool_use" and (.name|startswith("mcp__npc-cli"))) | {name: (.name|sub("mcp__npc-cli__";"")), input}'
```

The Claude Code CLI shows the input inline, and `claude --resume` opens the same session there.

### "mcp testing"

A banner near the top of the page, below a World's hud-toasts, says "mcp testing" from Claude's first call in a turn until the turn ends
(`driving` in `dev-mcp-hooks.ts`). It is a plain element on `document.body` (`#dev-mcp-banner`), apart from any World.

- Every call starts it, except `console`, `shot` and a `click` at client coordinates.
- A `Stop` hook in `.claude/settings.local.json` ends it. The hook posts to `/api/dev-mcp/turn-end`, and
  `vite-plugin-dev-mcp` passes that to the page as the HMR event `dev-mcp:turn-end`.
- A `PreCompact` hook posts to `/api/dev-mcp/compact` alike, and the banner says "mcp compacting" until
  Claude's next call or the turn's end.
- Claude writes the user a line under it, its current thinking or next step: the `say` of `jsh`, `query` or
  `click` (`__devMcp.getState().note`, which puts the banner up first). Or `__devMcp.getState().say(text)` from a
  `query` with `world: ""` (`null` clears it). It lasts until replaced or the turn ends.
- Before spawning or moving npcs, Claude counts down there: `await __devMcp.getState().countdown(secs, text)` shows
  "{text} in 3…", and throws if the user presses, types or scrolls meanwhile, so nothing moves under them.
  Whilst the banner is down it does nothing, so jsh may call it, e.g. `debug_walks` naming each scenario.

### The user's own input

Whilst "mcp testing" is up, the page logs the user's `pointerdown`, `keydown` and `wheel`.

- Claude's own `click` is not logged: it marks itself first with `ignoreInputFor`.
- Each text result ends with `[user input since last call: …]` when there was any (`takeUserInput`).
- **That line means the user has taken over. Stop and ask before going on.**
- **If state seems off mid-test, ask whether the user interacted** before calling it a bug.

## Recipes

### Beds and decor

- **Into a bed without `pick`**: pipe the decor point itself, which carries `meta.do`:
  `w 'w => w.decor.byKey["g0r3-point-0_76-0_51-11_09"]' | move npc:rob`.
  - Find keys with `query` over `w.decor.byRoom`.
  - `w.decor.runtime.byKey` holds runtime decor only, not a map's own.
  - The shell drops a piped `undefined`, so a wrong key pipes nothing and still exits `0`. Check the key
    with `query` first.
- **Picking a bed or sofa** gives its obstacle's meta (`decorIds`). `move` takes its free point nearest
  the point picked.
- **A free bed in a room**: `w.gms[gmId].obstacles` meta has its kind (`bed`, `chair`), `roomId` and
  `decorIds`. A point is taken iff `w.e.doableToNpc[w.gms[gmId].decor[id].key]`. `w.decor.byRoom` and
  `w.decor.grid` index decor too.
- **Put points in decor, not in the command**, so they can be dragged in the Decorator:
  `decor to:[15.75,7.75] key:patrol-bot2-0`. Read them back by key prefix with `route patrol-bot2-`.

### Placing and moving

- **A room's centre may be off the navmesh**, e.g. under an obstacle, and then `move` fails with
  `not navigable`. Place away from the room's obstacles, read from `w.gms[gmId].obstacles` by `meta.roomId`.
- **Spawn with a skin, then look**: `spawn npc:bot0 at:[14.5,0,5] skin:robot-0`, then
  `look bot0 at:rob; look bot1 at:rob`. `;` chains lines.
- **A patrol is a background job**, so the tty stays free: `patrol_route bot2 patrol-bot2- | move bot2 &`.
  It follows a point that is moved whilst they head for it. `act pad` or `act park` anyone idling on its route
  first, e.g. in a doorway, else they block it.
- **`act pad` needs room.** In a crowded room it fails with `not padded: bot0`. `act park` stands them against a wall instead.
- **Check a facing** with `w.n[key].rotation.y`. Towards a point `(dx, dz)` away it is `-(atan2(dz, dx) + π/2)`.

### Speech

- **`say` names the npc by `with:`**: `say nominal as always with:bot1`. Without it the player speaks.
- **Escape an apostrophe**: `say captain\'s orders with:bot1`. An open quote leaves the tty at a `>` prompt,
  though `jsh` reports `exitCode: 0`. `interrupt` it.

## Recovering

Most edits hot-reload cleanly, and a reload resets the user's session (ttys, jobs, the paused World, the
view). So check with `query` what is actually stale before reaching for a reload, and patch it live if you can.

### What hot reload misses

| Changed | Picked up? | What to do |
|---|---|---|
| `current.gltf`, e.g. exported from Blockbench | Yes: the dev server rewrites `current.glb`, then sends `currentGltfChanged`, which refetches `skins-and-gltf` | If not, e.g. the Vite client lost its connection, refetch: `window.__devMcp.getState().refetch(["skins-and-gltf"])` from a `query` |
| A new clip in that glTF | Yes, on that refetch: every clip of the glTF is registered, even before its key in `fromAnimationClipKey` reaches the npc modules | Nothing more |
| `const.npc`, `npc-animation.ts` or `npc.ts`, as the npcs' code reads them | Yes: `npc-hot` swaps the npcs onto the new classes (see below) | Nothing |
| `service/player-frontier.ts` | The old `w.view.playerFrontier` instance is kept, so the World goes black (a NaN camera) | Rebuild it (below) |
| Anything, after the page's Vite client lost its connection, e.g. a dev-server restart (`[vite] connected.` in the console) | No hot updates or custom events arrive: "mcp testing" stays up, as `dev-mcp:turn-end` never comes, and a `dev-mcp-hooks.ts` edit never goes live | `w => document.getElementById("dev-mcp-banner")?.remove()` hides the banner. Ask the user to reload |

Touching a file does not help: Vite sends no update for a file whose content is unchanged. So touching
`NPCs.tsx` does not bump its query key.

### Npcs and their classes

`service/npc-hot.ts` accepts Vite's hot updates of `npc.ts` and `npc-animation.ts` itself, and swaps every npc
onto the new class (`swapNpcClasses`). React alone may miss one, e.g. the second of two saves a second apart,
which never re-renders `NPCs`. `NPCs`' `devHotReload` does the same swap when it runs, then the materials.

### A black World after editing `service/player-frontier.ts`

The camera is NaN: HMR keeps the old `w.view.playerFrontier` instance, but its callers now use the new shape.
A reload would not restore it, as `persistCamera` never saves a non-finite camera. Rebuild it live:

```js
async w => {
  const v = w.view, c = v.controls;
  const mod = await import(`/@fs/<repo>/packages/ui/world/src/service/player-frontier.ts?t=${Date.now()}`);
  v.playerFrontier = mod.createPlayerFrontier(() => v.playerLight, () => w.r3f?.invalidate());
  c.maxDistance = v.ctrlOpts.maxDistance; c.minDistance = v.ctrlOpts.minDistance; // NaN too
  v.resetCamera(); // turns the follow off: put it back
}
```

## Editing the MCP

| Edited | Then |
|---|---|
| `server.ts` or `cdp.ts` | Reconnect the server: `/mcp`, then `npc-cli`. |
| `dev-mcp-hooks.ts` | Usually nothing: it accepts its own hot update, so a save re-runs it in place, and the new store starts each tty's output counter (`since`) again. Check a new method is live with `typeof window.__devMcp.getState().<name>`: on 2026-10-16 `refetch` was not, and needed a reload. |
| `vite-plugin-dev-mcp.ts`, or anything else `vite.config.ts` loads | Restart the dev server, as Node keeps the old module. Then reload the page: after a restart its patched Vite client stays disconnected, so no HMR reaches it. |

## Working rules

`scripts/src/mcp/server.ts` (in `.mcp.json`) drives the `pnpm dev` page over CDP, through `window.__devMcp` (`packages/app/src/dev-mcp-hooks.ts`). It covers jsh lines in a tty, their output, pointer presses on the World, the console and screenshots. See `docs/mcp.md`.

- Use `tty-1` alone, never more ttys, debug processes included.
- Before a query spawns or moves npcs, count down: `await __devMcp.getState().countdown(3, "spawning kate, rob")`. It throws if the user acts meanwhile: wait, then try again.
- To re-run a shot, respawn the npc where it began, then shoot, in one line: `spawn npc-0 at:'{…seat point and meta…}'; shoot rob at:npc-0`. Respawning revives at once, unlike `revive` and a walk back.
- Place npcs as play would. `w.npc.spawn` skips a room's `max-walkers`, so check `w.e.admitWalker(grKey, npcKey, false)` first, and put them outside a full room. Else results are wrong.
- **Every test must be visible to the user.** Test in the player's room, moving the player there if need be. Never light rooms by hand (`w.e.setRoomLit`): it goes stale.
  - Before EVERY run, check the npcs are on screen (`shot`): the player or camera may have moved since staging.
- Prototype in a tty. Keep what is reusable as exports of `packages/cli/src/jsh/world/*_mcp.ts`.
- Separately, `web-mcp-tools.ts` offers the ttys to a browser agent through WebMCP, once switched on in the main menu (`docs/mcp.md`, WebMCP).
- Whilst Claude drives it, a banner at the top of the page says "mcp testing".
  - Give `jsh`, `query` and `click` a `say`: one short line under it, your current thinking or next step, e.g. "standing pull: does rob's grip meet kate's arm?". Renew it as the plan changes.
- Unpause the World freely, without asking, e.g. before a test moves or turns anyone. Re-pause it after if it was paused.
  - Check `w.disabled` before EVERY run, a `lockstep replay` included. The user often pauses between runs.
- Test it yourself rather than asking the user to repro, and say what you are thinking as you go.
- Debugging `sidestep` or `separate`, hand the user a repeatable example: a `lockstep record` they can `lockstep play`.
  - Say what is staged by hand, the npcs' start places and moves, and what to watch for.
  - Make the case arise as in play, e.g. a bend from `sidestep bend:corner`, not `w.e.redirect` called directly.
- A result ending `[user input since last call: …]` means the user is using the page. Wait a few seconds and call again, at most twice: once a result has none, carry on, re-reading any state the test relies on first. Still busy after that, stop and ask.
- If state seems off mid-test, ask whether they interacted before calling it a bug.

**Before EVERY call, write its input as a code fence**: the `jsh` line as `sh`, the `query` function as `js`, else its arguments. That message is the fence ALONE, with no other text. The VS Code extension shows a call's result but not its input, and it drops a fence that follows prose.

## Full page reloads

A reload loses the user's place, e.g. a test they paused, a menu they opened or a pose held. Avoid one.

- **Never import or fetch a module's URL from an MCP query**, not even with a query string of its own (`?t=…`).
  - The dev server keeps it as a module no one imports. Each later edit to that file then reloads the page.
  - A page reload does not clear it: only a `pnpm dev` restart does.
- **Call World code through `w` instead.** A dry run goes through a DEV helper on a World object, e.g. `w.debug.falls.fit`.
  - Or test by play, recording an instance method by wrapping it. The wrapper calls `Object.getPrototypeOf(this)`, so hot updates still reach it.
- **An edit that reloads the page for no clear reason**: look first for such a query. Else ask the user to restart `pnpm dev`, which clears a stale module graph.
- What the dev server never sees without a restart is under Working rules, e.g. a Vite plugin's edits.
