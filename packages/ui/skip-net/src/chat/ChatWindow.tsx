import { Spinner } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { lazy, Suspense, useContext } from "react";
import { articleKeys } from "../articles";
import { SkipNetContext } from "../context";
import { InTitle } from "../InTitle";
import type { SkipNetWindow } from "../schema";
import { titlePickerClass, titlePickerPopupClass } from "../title-picker";

const Comments = lazy(() => import("./Comments"));

/** A chat: a giscus thread, the general one or an article's, picked in the bar above it */
export function ChatWindow({ win }: { win: SkipNetWindow }) {
  const state = useContext(SkipNetContext);
  const threadKey = threadKeys.find((x) => x === win.threadKey) ?? threadKeys[0];
  return (
    <div className="size-full overflow-auto scrollbar-thin p-3 bg-mac-window">
      <InTitle>
        <Picker
          value={threadKey}
          options={threadKeys}
          onChange={(threadKey) => state.setWindow(win.id, { threadKey })}
          title="the thread shown"
          className={titlePickerClass}
          popupClassName={titlePickerPopupClass}
        />
      </InTitle>
      <Suspense fallback={<Spinner className="size-4 m-2" />}>
        <Comments threadKey={threadKey} />
      </Suspense>
    </div>
  );
}

/** The general thread, then one per article */
const threadKeys = ["general", ...articleKeys];
