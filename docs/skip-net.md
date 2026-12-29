# SkipNet

SkipNet is the intranet holding SCPs. As a panel, `packages/ui/skip-net` (uiKey `SkipNet`), it is a column of World items beside tabs of documents, aligned with one World (`meta.worldKey`, default `world-0`). It replaced the Scenario panel. A saved `Scenario` ui is read as a `SkipNet` (`renamedUiKeys` in `ui.store.ts`).

It was once a desktop of overlapping windows, stacked when narrow. That was dropped for this simpler layout.

## Layout

Two columns (`Columns.tsx`). How they were left is saved in `meta.columns`.

- **Left column.** Each item mounted on the World, e.g. protocols, one above another. It is an `Allotment` pane, as in MapEdit: its gripped border resizes it, saved as `leftPx`, and slides it shut. A button beside the tabs shuts it too, saved as `leftShut`. Shut, only the button opens it, else a drag of the SkipNet pane's own left border could open it instead.
- **Narrow**, under `narrowPx` (640, `state.narrow` from a `ResizeObserver`), the left column is an overlay instead, which slides open and shut. Its gripped edge resizes it, saved as `drawerPx`, or drags it shut. Escape or a press outside closes it too.
- **Tabs.** Each is a document in `meta.windows`, the one with the highest `z` shown (`frontOf`). A tab once shown stays mounted, keeping its scroll. A document's pickers sit in a bar above it (`InTitle`, `TitleSlotContext`).
- **New tab.** The + button shows a directory tree over the document. Its collapsed folders are saved as `shutFolders`. Picking a document opens it, or shows the tab it already has. With no tabs open the tree always shows.
- **The tree's marks.** An open document is bold. An article's icon is yellow if any of its commands autoruns (`docs/autorun.md`), and has a blue dot if any of its names were changed.

## Documents

A document (`SkipNetWindow`) has an `id`, its `z`, and what it shows (`SkipNetContent`). Its `kind` is `article` or `chat`. A new SkipNet opens `npc-controls`. Saved windows of other kinds, from the old desktop, are dropped as they are read (`SkipNetUiMetaSchema`).

- **Opened from outside.** `meta.opening` is a document to open once SkipNet is shown, then cleared. The app's `openArticle` sets it (`intro-service.ts`), focusing the tab: the intro toast and the GlobalMenu's Intro video open `video/demo` this way.
- **Sessions.** An article runs in one session (`useWindowSession`). By default it is the first tty whose `WORLD_KEY` is SkipNet's World, else the first of all. Another may be picked in the bar above it (`SessionPicker`), saved as its `sessionKey`. A picked session since removed gives way to the default. The bar shows a spinner whilst a run starts, and "awaits {world}" whilst its World is not open.

## Light and dark

The chrome is greyscale, in `mac-*` colour tokens in `packages/app/src/styles/theme.css`: light and `.theme-dark`. Fences keep their `term-*` colours. An article's `prose` is inverted only in the dark theme. SkipNet is light unless its tab's menu chooses otherwise (`defaultTheme: "light"`).

## Articles

An article has a key, e.g. `npc-controls`, unique across the folders of `src/articles`. Its mdx files are:

- `{folder}/{key}.mdx`, its own file, shown first. It may be missing.
- `{folder}/{key}/*.mdx`, its sections, shown after in name order, e.g. `npc-controls/001-device-input.mdx`. The name only orders a section: a heading is its own `# …`.

A file may say where it comes from, e.g. `export const source = { "SCP Wiki": "https://…" }`: the bar above it shows "source", a press listing its links, the first file's that has one (`PartSource`). Links leaving an article open in a new tab.

Each file is shown in a frame of its own. Its sections share its key, so one tab, chat thread, fence ids and tree entry. They replaced the jobs library and the blog, and may replace items.

- Each is a chunk of its own, loaded when first shown (`getArticle` in `articles.ts`). Folders follow `folderOrder`, and articles in each `articleOrder`. A stale `articleKey` gives way to the first (`articleKeyOf`).
- `@mdx-js/rollup` in `packages/app/vite.config.ts` compiles them with no highlighter, so their fences stay raw.
- `articleComponents` are in scope in each:
  - `pre` is `ShellFence`: see [Code fences](#code-fences).
  - `<Item itemKey="protocols" />` shows a World item in place (`npc-sidestep`).
  - `<Video id="…" />` is a YouTube video loaded on click (`article/Video.tsx`, lazy, so its library loads only with it), e.g. `video/demo`.
  - `<SideNote>…</SideNote>` is an info icon in the text, showing the note on hover or press (a base-ui Popover with `openOnHover`, since a Tooltip ignores presses).
  - `<ActivationProcedures>…</ActivationProcedures>` and `<Description>…</Description>` are sections under a label-maker tape heading (`<TapeTitle title="…" />`). `<FileSection title="…">` is one with any title (`article/FileSection.tsx`). Inside each, a blank line follows the opening tag and precedes the closing one, so MDX reads fences.
  - `<BoltIcon />` (`on` filled yellow), `<PlayIcon />`, `<CopyIcon />` and `<EditIcon />` are the fences' buttons' icons, inline in text (`article/icons.tsx`).
  - `mdx.d.ts` types these tags in the editor, as the global `MDXProvidedComponents` the MDX extension reads.
- Adding or renaming a file reloads the page. An edit swaps it in place, with no spinner: `react()` in `vite.config.ts` includes `.mdx`, and `vite-plugin-skip-net-articles` reloads its virtual modules only when their content changes.

## Code fences

An `sh` fence in an article (or one with no language) is a `ShellFence` (`article/ShellFence.tsx`). Its meta, after the language, sets how it shows. `rehypeFenceMeta` (`vite-plugin-skip-net-articles.ts`) passes it on as `metastring`.

| Meta | Does |
| --- | --- |
| `title="…"` | Its title bar's text. Else its count of commands. |
| `expanded` | Starts open. Else it starts collapsed. |
| `flat` | No title bar, never collapsed. So is a fence of a single command. |
| `rob=npc` | `rob` may be replaced by any npc's key. See Names, below. |

- **Commands.** It is split into commands (`splitExamples`) and highlighted (`toSegments`). A quoted javascript arg is highlighted as javascript, e.g. `call`'s first (`jsArgs` in `sh-tokens.ts`). Each row is its comment, a run button on its left, and copy and expand on its right. Its comment, of one or more lines, wraps on its row. Expanded, its command shows beneath, saved by command id in `meta.commandExpanded`. Comment lines after its last command show beneath its commands, without their `#`. One without a comment shows its command instead. Run runs it in its document's session: see [Running commands](#running-commands).
- **Id.** A fence's id is `{articleKey}#{hash of its source}` (`data-fence-id`), its commands' `{fence id}/{index}`. Both stay put whilst its names are replaced.
- **Collapsing.** A click on its title bar collapses it, saved by fence id in `meta.fenceCollapsed`.
- **Size.** It is at most 10rem tall, scrolling within, until a drag of its foot, its corner or the caret at its foot (whilst more is below) sets its height, never taller than its commands. A click of that caret scrolls it on. That is saved by fence id in `meta.fenceHeights`. A subtle fade shows more below.
- **Autorun.** A command marked `# @bootable` has a bolt, toggling it in its World's autorun. `# @bootable @default` is on unless toggled off: see `docs/autorun.md`.
- **Names.** `literal=kind` in its meta marks a literal its comments and commands may have replaced, e.g. ```` ```sh rob=npc kate=npc g0d1=door ````.
  - A kind is a key of `fenceKinds` (`article/fence-rules.ts`), each a pattern a value must match, e.g. `npc` is `npcSpawnConfig.keyPattern`. An unknown kind is ignored.
  - Only whole words are replaced, a word being letters, digits, `_` and `-`, so `rob` but not `rob-2`. All are replaced in one pass, so two names may swap (`substitute` in `autorun-world-jsh/store.ts`).
  - A collapsible fence shows an input at its title bar's right, with a reset beside it. A flat one shows an edit button, opening the same in a popover beside it: after copy if it has one command, else over its top-right edge. It has no resize grip. With many rules, a picker chooses which input shows (`article/FenceSubs.tsx`).
  - An invalid value is marked so, and the last valid one stays in use.
  - Its title, comments, commands, runs and copies use the replaced names. In its title and comments they are coloured as shell keywords (`<Subbed>`). Its values are saved by fence id in `meta.fenceSubs`.
  - Autorun keeps the original command, and its World's autorun the replacements of those it runs, by command id (`subs`). The bolt passes them on as it turns one on, and a change saves them, once typing pauses. They are applied as it runs.
  - The directory tree marks an article with names changed by a blue dot on its icon.

## Chat

A document of kind `chat` shows a giscus thread: GitHub Discussions in an iframe (`chat/ChatWindow.tsx`, `Comments.tsx` lazy, `giscus.config.ts`). Posting needs a GitHub sign-in.

- The bar above it picks the thread, saved as `threadKey`: `general`, or an article's key. Each is the discussion `skipnet/{threadKey}`.

## Running commands

`use-session-runner.ts` runs an article's commands:

- It mounts the tty if it is not mounted (`markEverSeen`).
- It waits for the tty's profile to finish, saying which World the profile awaits.
- It runs the command as a background process (`sourceExternal`).
- A spinner shows until that process leads, read from the session's `process-leader` messages. A command already running is not run again.

## Items

An item is a component jsh mounts on the World: `w.skipNet.add({ key, title, Component })`, keyed, and `w.skipNet.remove(key)` (`use-world-skip-net.ts`, `JshCli.SkipNetItem`). The left column shows each one mounted (`useSkipNetItems`, `ItemPane`), and an article may show one in place (`<Item>`). An error in one shows in its place, cleared by a new item with its key.

- jsh `sidestep`, `separate`, `dodgem` and `trauma` share one item, **protocols**, a tab for each that is on (`protocols.tsx`, `addProtocol`, `removeProtocol`). It goes once none is. Each tab ends in a button of its own, e.g. **reset sidestep**. It goes red until pressed again, then puts that tab's settings back to their defaults (`ProtocolPart.reset`), leaving sidestep's per-npc rules. Tooltips are a few words each. A picker's says what the current choice does.
- A World remount loses them: re-run what mounted them.
