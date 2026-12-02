import { type Ptags, sessionApi } from "@npc-cli/cli";
import { tokenCss, tokenizeShell } from "@npc-cli/cli/shell/sh-tokens";
import { ptagsOverrideStore } from "@npc-cli/cli/shell/storage";
import type { JshUiMeta } from "@npc-cli/ui__jsh/schema";
import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { cn, Tip, tw } from "@npc-cli/util";
import { CaretDownIcon, CaretUpIcon, XIcon } from "@phosphor-icons/react";
import { useContext, useMemo, useReducer, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { type AutorunEntry, autorunApi, ptagsStorageKeyOf, substitute, useAutorun } from "./store";
import { worldTtyOf } from "./ttys";

/** The commands a World autoruns, in order, each removable */
export function AutorunEntries({ worldKey }: { worldKey: string }) {
  const { entries, subs } = useAutorun(worldKey);
  /** Re-reads the saved ptag overrides, after one is forgotten */
  const [, reread] = useReducer((n: number) => n + 1, 0);
  const { uiStore } = useContext(UiContext);
  const sessionKeys = uiStore(
    useShallow(({ byId }) =>
      Object.values(byId).flatMap(({ meta }) => (meta.uiKey === "Jsh" ? (meta as JshUiMeta).sessionKey : [])),
    ),
  );

  const worldTty = worldTtyOf(worldKey);
  const isGone = (tty?: JshUiMeta["sessionKey"]) => tty === undefined || sessionKeys.includes(tty) === false;

  if (entries.length === 0) {
    return <div className="px-5 py-3 text-sm text-term-muted leading-snug">Nothing yet.</div>;
  }
  return (
    <ol className="flex flex-col">
      {entries.map((entry) => (
        <EntryRow
          key={entry.id}
          entry={entry}
          subs={subs?.[entry.id]}
          ptags={ptagsOverrideStore.load(ptagsStorageKeyOf(worldKey, entry.id)).overrides}
          onForgetPtag={(ptag) => {
            sessionApi.forgetSavedPtag(ptagsStorageKeyOf(worldKey, entry.id), ptag);
            reread();
          }}
          tty={entry.sessionKey ?? worldTty}
          gone={isGone(entry.sessionKey ?? worldTty)}
          onRemove={() => autorunApi.remove(worldKey, entry.id)}
        />
      ))}
    </ol>
  );
}

/** `tty` is where it runs, `gone` if there is none. Shown with its replacements, as it runs */
function EntryRow(props: {
  entry: AutorunEntry;
  subs?: Record<string, string>;
  /** Its process group's saved ptag overrides, e.g. `{ WORLD_PAUSABLE: false }` */
  ptags?: Ptags;
  onForgetPtag(ptag: string): void;
  tty?: JshUiMeta["sessionKey"];
  gone: boolean;
  onRemove(): void;
}) {
  const { entry, subs = {}, ptags = {}, tty, gone, onRemove } = props;
  const src = substitute(entry.src, subs);
  const comment = substitute(entry.comment, subs);
  /** e.g. `rob → kate` */
  const replaced = Object.entries(subs).filter(([from, to]) => from !== to);
  const [expanded, setExpanded] = useState(false);
  const toggle = () => setExpanded(!expanded);
  return (
    <li className="grid grid-cols-[1fr_auto] gap-x-3 px-5 py-2.5 border-b border-term-border-subtle last:border-b-0">
      <button type="button" className="min-w-0 text-left cursor-pointer" onClick={toggle}>
        <code className={cn(codeCss, "text-sh-comment")}>{comment || src}</code>
        <span className="block mt-0.5 text-xs text-term-muted">
          {gone ? <span className="text-term-danger">{tty === undefined ? "no tty" : `${tty} (gone)`}</span> : tty} ·{" "}
          {entry.articleKey}
          {replaced.map(([from, to]) => (
            <span key={from}>
              {" · "}
              <span className="font-mono">
                {from} → <span className="text-sh-keyword">{to}</span>
              </span>
            </span>
          ))}
        </span>
      </button>
      <span className="flex items-start gap-0.5">
        <Tip content={expanded ? "hide command" : "show command"}>
          <button type="button" className={iconButtonCss} onClick={toggle}>
            {expanded ? <CaretUpIcon className="size-3.5" /> : <CaretDownIcon className="size-3.5" />}
          </button>
        </Tip>
        <Tip content="remove">
          <button type="button" className={iconButtonCss} onClick={onRemove}>
            <XIcon className="size-3.5" />
          </button>
        </Tip>
      </span>
      {Object.keys(ptags).length > 0 && (
        <span className="col-span-2 mt-1.5 flex flex-wrap gap-1">
          {Object.entries(ptags).map(([ptag, value]) => (
            <Tip key={ptag} content="forget">
              <button type="button" className={ptagCss} onClick={() => props.onForgetPtag(ptag)}>
                {ptag}
                <span className="text-term-faint">={String(value)}</span>
                <XIcon className="size-3 ml-1" />
              </button>
            </Tip>
          ))}
        </span>
      )}
      {expanded && (
        <code className={cn(codeCss, "col-span-2 mt-2 px-2 py-1.5 rounded bg-term-fence text-sh-text")}>
          <Highlighted src={src} />
        </code>
      )}
    </li>
  );
}

/** `src` coloured as SkipNet's fences colour it */
function Highlighted({ src }: { src: string }) {
  const tokens = useMemo(() => tokenizeShell(src), [src]);
  return tokens.map(({ start, end, kind }) => (
    <span key={start} className={tokenCss[kind]}>
      {src.slice(start, end)}
    </span>
  ));
}

const codeCss = tw("block font-mono text-xs whitespace-pre-wrap wrap-break-word");
/** A saved override of its job's ptag, italic as in the Jobs panel */
const ptagCss = tw(
  "flex items-center px-1.5 py-0.5 rounded-sm border border-term-border-subtle font-mono text-xs italic text-term-muted cursor-pointer hover:bg-term-hover",
);
const iconButtonCss = tw("p-0.5 rounded cursor-pointer text-term-muted hover:bg-term-hover hover:text-term-foreground");
