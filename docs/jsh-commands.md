# jsh commands

How a jsh command of the World is written.

**Modules**
- Exports of `packages/cli/src/jsh/world/{act,audio,comms,core,demo,debug,decor,dodgem,graph,pred,sidestep,spot}.ts` become shell commands, and hot-reload. `modules.js` lists them.
- The default profile sources them all through `/etc/jsh-default.sh` (`world/jsh-default.sh`). A new module goes in both.
- Shell files reach `/etc` as exports of `scripts.js`, named `fooBarSh` for `/etc/foo-bar.sh`: `sources.ts` drops the `Sh` and kebab-cases the rest.
- An exported *function* becomes a command. Export an object to keep helpers out of the shell (see `parked` in `pred.ts`).
- The `*_mcp.ts` ones are Claude's, written through the [MCP server](#mcp-server).
- A later-sourced module may shadow an earlier one's command, never a builtin. Builtins win.
- A subfolder's modules are helpers, not commands, e.g. `world/scp/`, which `act.ts` imports.

**Only `packages/cli/src/jsh/world` knows of the World.** The shell (`packages/cli/src/shell`: builtins, `api`, sessions) and `packages/cli/src/jsh`'s own modules, e.g. `util.ts`, must not import or mention it.

**Only `packages/cli/src/jsh/world` imports `@npc-cli/ui__world`**, values included. A constant only jsh uses lives there instead, e.g. `standConfig` in `act.ts`.

**The World never grows with an SCP.** It holds only World-grounded behaviours, e.g. walking up, gliding, pairing, pulling, morphing, exported for jsh as `@npc-cli/ui__world/actions`. An SCP's attack is a jsh module in `jsh/world/scp/`, with its own tuning (`docs/scp-attacks.md`).

**`api` methods are bound to `{ meta, node }` alone** (`provideProcessCtxt` in `shell/command.ts`).
- So inside `processApi`, `this` is not the api. `this.setPtags(…)` from another method is undefined at runtime, though it typechecks.
- Share logic via a `CmdService` method taking `meta`, e.g. `cmdService.setPtags(this.meta, …)`.

**Never spread a command's context** (`ct`, `JshCli.RunArg`).
- It is a Proxy (`provideProcessCtxt`): `api`, `args` and `w` exist only through its `get` trap.
- So `{ ...ct }` keeps only `etc`, `home`, `lib` and `shared`, and `api` is then `undefined`.
- Pass what is needed by name, e.g. `plan({ api: ct.api, w: ct.w, op })`.

**A long-running command must support kill**, or ctrl-c does nothing and only a page reload ends it.
- Register `const handlers = api.handleStatus({ cleanup })`, and have `cleanup` end the loop: unsubscribe, or resolve a promise the loop is racing.
- Never `await` something a kill cannot interrupt. `w.npc.nextTick()` never resolves whilst the World is paused, so race it: `Promise.race([w.npc.nextTick(), killed])`.
- On the way out, `handlers.dispose()`, then `throw api.getKillError()`.
- A wait on World state, e.g. until a flag clears, runs as a `Task` the command keeps: see `docs/tasks.md`.
- Examples: `events` in `core.ts` (async iterable) and `demo_corners` in `demo.ts` (frame callback).

**`pose` and `look` never track.** Each turns them once, to where its `at:` stands. `aim at:` tracks: the phaser, else `with:hand` points (alias `point`). `watch kate with:rob` keeps facing her, `via:head` the head alone. Each tracker holds on where its target was last seen whilst out of sight. A held arm draws in near others (`avoid`), as it must never be walked through. `sense` reports who senses whom, and moves no one.

**Args are parsed uniformly**: `api.jsArg(args, alias)`, then bare words from its result via `getFirstUnknownNaked` / `getUnknownNakeds` (`core.ts`). Never filter `args` by hand.

**A list argument is read by `listOf`** (`@npc-cli/util/legacy/generic`): `to:kate,rob`, `to:"kate rob"` or `to:'["kate","rob"]'`. An unquoted `$( … )` splits into words, as in bash, so a command also takes loose npc keys, e.g. `give phaser to:$( echo medic-{0..5} )`.

**An error ends its process**, as bash's `set -e`, so the statements after it never run. `set +e` lets it run on, `$?` holding the code. Subprocesses inherit it (`process.errexit`).

**Error messages are plain text**, never `ansi`: the shell colours them all (`shell/error-message.ts`).
- It picks out `` `code` ``, `"quoted"`, `<blank>`, `{a,b}`, `a | b`, `one of: a, b`, `--flag` and `key:value`, so write them so.
- A setting refused throws `settingError` (`jsh/world/settings.ts`), which lists what may be given, a line each.

**`wasd_delta` stays pure.** It only turns held keys into points, with meta, for `move` to act on. Anything done to the npc, e.g. heeding walls, goes in `move`, as functions it calls (`heedWalls` in `core.ts`). Another module turns a step through `w.e.keyedStep`, e.g. `dodgem`, never by `core` importing it.

**Watching every tick needs no process.** `w.e.addKeyedTick(key, tick)` runs after each npc tick, so only whilst unpaused. `w.e.keyedTick.delete(key)` stops it. See `sidestep.ts`.
- Keep its state on the tick, not in a module variable. A hot reload keeps the tick but makes the module's variables afresh. See Hot reloads in `docs/sidestep.md`.

**Pausing**: see `docs/jsh-pause.md`.

## Saving a level

jsh `level save` keeps the current map's state by name: its npcs, what they carry, its doors and decor (`w.e.saveMapState`, `restoreMapState`).

```sh
level save foo     # replaces any earlier foo
level save foo --db
level load foo     # or restore
level saved
level remove foo   # or rm
```

- A save belongs to its map, whichever World saved it (`service/level-store.ts`).
- In DEV it is `packages/app/public/level/{mapKey}/{name}.json`, written through the dev server, so it may be committed and ships with the build. `--db` keeps it in IndexedDB instead, as prod always does.
- `level load` takes a map's key too, changing map (`level list` lists them), and `load` may be left out: `level foo`, `level 301-303`. So a save can't be named as a map or a subcommand is.
- Loading a name looks in IndexedDB first, then the public folder.
- Lockstep recordings share the store (`service/saved-files.ts`, `vite-plugin-saved-files.ts`).
- Named saves from before, in localStorage, move to IndexedDB once.
- The WorldMenu's **state** picker lists the same saves, beside **reset**.
