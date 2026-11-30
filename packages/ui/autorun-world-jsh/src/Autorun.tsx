import { AutorunEntries } from "./AutorunEntries";
import type { AutorunUiMeta } from "./schema";
import { autorunApi, useAutorun } from "./store";

/** A World's autorun: whether autorun is on, and the commands it runs */
export default function Autorun({ meta }: { meta: AutorunUiMeta }) {
  const { autorun } = useAutorun(meta.worldKey);
  return (
    <div className="size-full overflow-y-auto scrollbar-thin bg-background text-sm text-on-background">
      <div className="flex items-center gap-3 px-5 py-2.5 border-b border-term-border-subtle">
        <span className="font-mono text-xs text-term-muted">{meta.worldKey}</span>
        <label className="flex items-center gap-1.5 cursor-pointer text-xs">
          <input
            type="checkbox"
            className="size-3 cursor-pointer"
            checked={autorun}
            onChange={(e) => autorunApi.setAutorun(meta.worldKey, e.currentTarget.checked)}
          />
          autorun
        </label>
      </div>
      <AutorunEntries worldKey={meta.worldKey} />
    </div>
  );
}
