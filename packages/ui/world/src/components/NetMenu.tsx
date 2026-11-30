import { isWorldUiMeta } from "@npc-cli/ui-sdk/discriminator";
import { UiContext } from "@npc-cli/ui-sdk/UiContext";
import { cn, Spinner, Tip, tw, useStateRef } from "@npc-cli/util";
import { warn } from "@npc-cli/util/legacy/generic";
import { ArrowClockwiseIcon } from "@phosphor-icons/react";
import { type ReactNode, useContext, useEffect, useState } from "react";
import { useShallow } from "zustand/react/shallow";
import { isSamePage, type RemoteWorld, uidOf } from "../service/net-signaling";
import { queryClientApi } from "../service/query-client";
import { getWorldStore } from "../service/storage";
import type { State as WorldState } from "./World";
import { WorldContext } from "./world-context";

/**
 * Connection state at a glance, without opening the panel — a dot on the speech toggle icon.
 * Green connected/serving, yellow in-flight (connecting, syncing, reconnecting), red not found.
 */
export function NetBadge() {
  const w = useContext(WorldContext);
  const [, setTick] = useState(0);

  useEffect(() => {
    const sub = w.events.subscribe({ next: (e) => e.key === "net-changed" && setTick((x) => x + 1) });
    return () => sub.unsubscribe();
  }, []);

  const net = w.net;
  if (net === null || (net.mode === "idle" && net.phase === "idle" && net.reconnect === null)) return null;

  return (
    <span
      className={cn(
        "absolute top-0.5 right-0.5 size-2 rounded-full pointer-events-none",
        net.reconnect?.status === "not-found"
          ? "bg-red-400"
          : net.mode === "server" || net.phase === "connected"
            ? "bg-green-400"
            : "bg-yellow-400 animate-pulse",
      )}
    />
  );
}

/**
 * The other Worlds, a tab each, with what each is and a button to connect or disconnect — see `use-world-net`.
 * Candidates: same-page Worlds (via `uiStore`), plus other tabs' Worlds from the dev-ws roster. Lives in `WorldSpeech`'s panel.
 */
export function NetMenu() {
  const w = useContext(WorldContext);
  const { uiStore } = useContext(UiContext);
  const big = w.touchDevice;
  const net = w.net;

  const samePageWorldKeys = uiStore(
    useShallow(({ byId }) =>
      Object.values(byId).flatMap((ui) =>
        isWorldUiMeta(ui.meta) && ui.meta.worldKey !== w.key ? ui.meta.worldKey : [],
      ),
    ),
  );

  const state = useStateRef(
    (): State => ({
      chosenUid: null,
      leaveArmed: false,
      roster: w.net?.signalingWs ? null : [],

      choose(uid) {
        state.set({ chosenUid: uid, leaveArmed: false });
      },
      dismissReconnect() {
        if (w.net === null) return;
        w.net.reconnect = null;
        getWorldStore(w.key).patch({ netParent: null }); // stop trying on later loads
        // via the bus, so the `NetBadge` clears too
        w.events.next({ key: "net-changed", mode: w.net.mode, phase: w.net.phase });
      },
      leave() {
        if (state.leaveArmed === false) return state.set({ leaveArmed: true });
        state.set({ leaveArmed: false });
        void w.net?.leave().catch(warn);
      },
    }),
  );

  useEffect(() => {
    // re-render on session changes, and follow other tabs' worlds whilst the panel is open
    const sub = w.events.subscribe({ next: (e) => e.key === "net-changed" && state.update() });
    const ws = net?.signalingWs;
    const offRoster = ws?.onRoster((roster) => state.set({ roster }));
    // an announce prompts a roster now, not at the next heartbeat
    ws?.announce({ worldKey: w.key, mapKey: w.mapKey, mode: net?.mode ?? "idle" });
    const timeoutId = window.setTimeout(() => state.roster === null && state.set({ roster: [] }), rosterWaitMs);
    return () => {
      sub.unsubscribe();
      offRoster?.();
      window.clearTimeout(timeoutId);
    };
  }, []);

  useEffect(() => {
    if (state.leaveArmed === false) return;
    const timeoutId = window.setTimeout(() => state.set({ leaveArmed: false }), confirmMs);
    return () => window.clearTimeout(timeoutId);
  }, [state.leaveArmed]);

  if (net === null) return null;

  const worlds: WorldTab[] = [
    ...samePageWorldKeys.map((worldKey): WorldTab => {
      // one in a never-viewed tab exists in `uiStore` but is unmounted, so a join would go nowhere
      const other = queryClientApi.get([worldKey]) as undefined | WorldState;
      return {
        uid: uidOf(worldKey),
        worldKey,
        target: worldKey,
        mapKey: other?.mapKey ?? null,
        where: "this page",
        mode: other?.net?.mode ?? "idle",
        clients: other?.net?.clients.size ?? null,
        npcs: other?.n == null ? null : Object.keys(other.n).length,
        live: other !== undefined,
      };
    }),
    // other tabs: same-page worlds also announce on the ws, so dropped here
    ...(state.roster ?? [])
      .filter((remote) => !isSamePage(remote.uid))
      .map(
        (remote): WorldTab => ({
          uid: remote.uid,
          worldKey: remote.worldKey,
          target: remote,
          mapKey: remote.mapKey,
          where: `tab ${remote.uid.split("/")[0]}`,
          mode: remote.mode,
          clients: null,
          npcs: null,
          live: true,
        }),
      ),
  ];
  const joinedUid = net.mode === "client" ? (net.server?.uid ?? null) : null;
  const chosen = worlds.find((x) => x.uid === state.chosenUid) ?? worlds.find((x) => x.uid === joinedUid) ?? worlds[0];

  const rowClassName = cn(
    "flex items-center gap-1 px-2 py-1 text-xs text-slate-300 border-b border-slate-700",
    big && "px-3 py-2 text-sm",
  );

  return (
    <div className={cn("flex flex-col text-xs text-slate-300", big && "text-sm")}>
      {net.mode === "server" && (
        <div className={rowClassName}>
          <span className="text-sky-300">
            serving {net.clients.size} client{net.clients.size === 1 ? "" : "s"}
          </span>
        </div>
      )}
      {net.mode !== "client" && net.reconnect !== null && (
        <div className={rowClassName}>
          {net.reconnect.status === "searching" ? (
            <span className="text-yellow-400">reconnecting to {net.reconnect.worldKey}…</span>
          ) : (
            <>
              <span className="text-red-300">{net.reconnect.worldKey} not found</span>
              <button
                type="button"
                className="ml-auto cursor-pointer text-slate-500 hover:text-slate-300"
                onClick={state.dismissReconnect}
              >
                dismiss
              </button>
            </>
          )}
        </div>
      )}

      {chosen === undefined ? (
        <div className="flex items-center gap-2 px-2 py-1 text-slate-500 italic">
          {state.roster === null && <Spinner className="size-3 border-2" />}
          {state.roster === null ? "finding worlds" : "no other worlds"}
        </div>
      ) : (
        <>
          <div className={rowClassName}>
            <div role="tablist" className="flex min-w-0 flex-1 gap-3 overflow-x-auto scrollbar-thin">
              {worlds.map((world) => (
                <button
                  key={world.uid}
                  type="button"
                  role="tab"
                  aria-selected={world === chosen}
                  className={cn(
                    "flex shrink-0 cursor-pointer items-center gap-1",
                    world === chosen
                      ? "text-slate-100 underline underline-offset-4"
                      : "text-slate-500 hover:text-slate-300",
                  )}
                  onClick={() => state.choose(world.uid)}
                >
                  {world.uid === joinedUid && (
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        net.phase === "connected" ? "bg-green-400" : "bg-yellow-400",
                      )}
                    />
                  )}
                  {world.worldKey}
                </button>
              ))}
            </div>
            <Tip content="re-read this page's worlds">
              <button
                type="button"
                className="shrink-0 cursor-pointer text-slate-500 hover:text-slate-300"
                onClick={() => state.update()}
              >
                <ArrowClockwiseIcon className={big ? "size-4" : "size-3.5"} />
              </button>
            </Tip>
          </div>

          <div role="tabpanel" className={cn("flex flex-col gap-1 px-2 py-2", big && "px-3")}>
            <WorldInfoRow label="map">{chosen.mapKey ?? "?"}</WorldInfoRow>
            <WorldInfoRow label="where">{chosen.where}</WorldInfoRow>
            <WorldInfoRow label="status">{statusOf(chosen, chosen.uid === joinedUid ? net.phase : null)}</WorldInfoRow>
            {chosen.npcs !== null && <WorldInfoRow label="npcs">{chosen.npcs}</WorldInfoRow>}

            {chosen.uid === joinedUid ? (
              <button
                type="button"
                className={cn(
                  worldButtonClass,
                  state.leaveArmed
                    ? "border-red-400/70 text-red-300"
                    : "border-slate-600 text-slate-300 hover:text-red-300",
                )}
                onClick={state.leave}
              >
                {state.leaveArmed ? "confirm" : "disconnect"}
              </button>
            ) : (
              <Tip content={chosen.mode === "client" ? "it is itself a client" : chosen.live ? undefined : "not open"}>
                <button
                  type="button"
                  // a client cannot be joined, nor a world not live in its tab
                  disabled={chosen.mode === "client" || chosen.live === false}
                  className={cn(
                    worldButtonClass,
                    "border-slate-600 text-sky-300 not-disabled:hover:border-sky-400/70 disabled:cursor-default disabled:text-slate-600",
                  )}
                  onClick={() => void net.join(chosen.target).catch(warn)}
                >
                  connect
                </button>
              </Tip>
            )}
          </div>
        </>
      )}
    </div>
  );
}

/** One fact about a world, its label dimmed */
function WorldInfoRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex gap-2">
      <span className="w-12 shrink-0 text-slate-500">{label}</span>
      <span className="truncate">{children}</span>
    </div>
  );
}

/** What a world is doing: `joined` our phase if we are its client */
function statusOf(world: WorldTab, joined: null | string) {
  if (joined !== null) return `joined (${joined})`;
  if (world.mode === "server") return world.clients === null ? "serving" : `serving ${world.clients}`;
  return world.mode === "client" ? "a client" : "idle";
}

type State = {
  /** The world whose tab is shown, by uid */
  chosenUid: null | string;
  /** Armed by a first press of disconnect, which a second within `confirmMs` confirms */
  leaveArmed: boolean;
  /** Other tabs' worlds, null until the dev server first sends them */
  roster: null | RemoteWorld[];
  /** Shows a world's tab, disarming disconnect */
  choose(uid: string): void;
  /** Stops trying to reconnect, now and on later loads */
  dismissReconnect(): void;
  /** Arms disconnect, else confirms it */
  leave(): void;
};

/** Another World, as its tab shows it. `target` is what `net.join` takes */
type WorldTab = {
  uid: string;
  worldKey: string;
  target: string | RemoteWorld;
  mapKey: null | string;
  where: string;
  mode: RemoteWorld["mode"];
  clients: null | number;
  npcs: null | number;
  live: boolean;
};

const worldButtonClass = tw("mt-1 cursor-pointer self-start rounded border px-2 py-0.5");

/** How long "finding worlds" waits for a roster */
const rosterWaitMs = 3000;
/** How long an armed `leave` waits for its confirm */
const confirmMs = 3000;
