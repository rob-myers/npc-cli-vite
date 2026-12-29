import { tw } from "@npc-cli/util";
import { Component, type ReactNode } from "react";

/** One mounted item, else how to mount it */
export function ItemPane(props: { item?: JshCli.SkipNetItem; itemKey?: string; worldKey: string }) {
  const { item, itemKey, worldKey } = props;
  return (
    // a container its item lays out by, as wide as its column or article, so it scales with it
    <div className="@container size-full overflow-auto p-2">
      {item === undefined ? (
        <div className="text-mac-muted">{`run ${commandsOf(itemKey ?? "")} in a ${worldKey} session`}</div>
      ) : (
        <ItemBoundary item={item}>
          <item.Component />
        </ItemBoundary>
      )}
    </div>
  );
}

/** Shows an item's error in its place, wrapped, with a retry. A new item clears it */
class ItemBoundary extends Component<{ item: JshCli.SkipNetItem; children: ReactNode }, { error: null | Error }> {
  override state = { error: null as null | Error };
  static getDerivedStateFromError(error: unknown) {
    return { error: error instanceof Error ? error : Error(String(error)) };
  }
  override componentDidCatch(error: unknown) {
    console.error(`skip-net item ${this.props.item.key}:`, error);
  }
  override componentDidUpdate(prev: { item: JshCli.SkipNetItem }) {
    if (prev.item !== this.props.item && this.state.error !== null) this.setState({ error: null });
  }
  override render() {
    const { error } = this.state;
    if (error === null) return this.props.children;
    const { key } = this.props.item;
    return (
      <div className={errorClass}>
        <div className="text-red-300">{`${key} failed: ${error.message}`}</div>
        <div className="text-mac-muted">{`after a hot reload, re-run ${commandsOf(key)}. Stack in the console`}</div>
        <button type="button" className={retryClass} onClick={() => this.setState({ error: null })}>
          retry
        </button>
      </div>
    );
  }
}

/** The jsh that mounts an item, as said: its own key, unless mounted by others, e.g. protocols */
const commandsOf = (itemKey: string) => (mountedBy[itemKey] ?? [itemKey]).map((cmd) => `\`${cmd}\``).join(" or ");
/** Items mounted by commands of other names */
const mountedBy: Record<string, string[]> = { protocols: ["sidestep", "separate", "dodgem", "trauma"] };

const errorClass = tw("flex flex-col items-start gap-1 whitespace-pre-wrap break-words font-mono text-xs");
const retryClass = tw("cursor-pointer border border-mac-edge px-1.5 text-mac-text hover:bg-mac-select/15");
