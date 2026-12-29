import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { useStateRef } from "@npc-cli/util";
import { useContext, useEffect } from "react";
import { Columns } from "./Columns";
import { SkipNetContext, type State } from "./context";
import type { SkipNetUiMeta } from "./schema";
import { useSkipNetItems } from "./use-skip-net-items";
import { frontOf, newWindow, restack } from "./windows";

/** The intranet holding SCPs, aligned with one World. See `docs/skip-net.md` */
export default function SkipNet({ meta }: { meta: SkipNetUiMeta }) {
  const { uiStoreApi } = useContext(UiContext);

  const state = useStateRef(
    (): State => ({
      items: [],
      meta,
      narrow: false,
      rootEl: null,

      bringToFront(id) {
        const { windows } = state.meta;
        if (frontOf(windows)?.id !== id) state.setWindows(restack(windows, id));
      },
      close(id) {
        state.setWindows(state.meta.windows.filter((x) => x.id !== id));
      },
      open(content) {
        const { windows } = state.meta;
        const shown = windows.find((x) => x.kind === content.kind && x.articleKey === content.articleKey);
        if (shown !== undefined) return state.bringToFront(shown.id);
        state.setWindows([...windows, newWindow(windows, content)]);
      },
      setColumns(patch) {
        // patches the draft, as two may come before a render
        uiStoreApi.setUiMeta(state.meta.id, (draft) => {
          const meta = draft as SkipNetUiMeta;
          meta.columns = { ...meta.columns, ...patch };
        });
      },
      /** Its root's ref: narrow by its width, measured before the first paint */
      setupRoot(el) {
        state.rootEl = el;
        if (el === null) return;
        const sync = (width: number) => {
          const narrow = width < narrowPx;
          if (narrow !== state.narrow) state.set({ narrow });
        };
        sync(el.clientWidth);
        const observer = new ResizeObserver(([entry]) => sync(entry.contentRect.width));
        observer.observe(el);
        return () => observer.disconnect();
      },
      setWindow(id, patch) {
        state.setWindows(state.meta.windows.map((x) => (x.id === id ? { ...x, ...patch } : x)));
      },
      setWindows(windows) {
        uiStoreApi.setUiMeta(state.meta.id, (draft) => void ((draft as SkipNetUiMeta).windows = windows));
      },
    }),
  );

  state.meta = meta; // its handlers run long after this render
  state.items = useSkipNetItems(meta.worldKey);

  useEffect(() => {
    if (meta.opening === undefined) return;
    state.open(meta.opening);
    uiStoreApi.setUiMeta(meta.id, (draft) => void delete (draft as SkipNetUiMeta).opening);
  }, [meta.opening]);

  return (
    <SkipNetContext.Provider value={state}>
      <div
        ref={state.setupRoot}
        className="relative size-full flex flex-col bg-mac-window text-mac-text text-xs tracking-wide [--color-spinner:var(--color-mac-muted)]"
      >
        <Columns />
      </div>
    </SkipNetContext.Provider>
  );
}

/** A panel narrower than this shows its left column as an overlay */
const narrowPx = 640;
