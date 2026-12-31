import { Dialog } from "@base-ui/react/dialog";
import { cn, tw } from "@npc-cli/util";
import { CopyIcon, TrashIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { DebugModalProps } from "./debug";
import { helper } from "./helper";
import {
  isLockstepInput,
  type LockstepEntry,
  type LockstepRecording,
  type LockstepSource,
  latestName,
  lockstepStore,
} from "./lockstep-store";

/** The lockstep recordings kept: the latest, IndexedDB's and public ones, each one's contents on choosing it (`docs/lockstep.md`) */
export function LockstepModal({ open, onOpenChange, container }: DebugModalProps) {
  const [entries, setEntries] = useState<LockstepEntry[]>([]);
  const [chosen, setChosen] = useState<null | LockstepEntry>(null);
  const [rec, setRec] = useState<null | LockstepRecording>(null);
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState("");

  const refresh = () =>
    void lockstepStore.list().then(
      (next) => setEntries(next),
      (e) => setNote(`${e}`),
    );

  useEffect(() => {
    if (open) refresh();
  }, [open]);

  useEffect(() => {
    setRec(null);
    setConfirm(false);
    if (chosen === null) return;
    let live = true;
    void lockstepStore
      .load(chosen.name)
      .then((loaded) => live && setRec(loaded?.rec ?? null))
      .catch((e) => live && setNote(`${e}`));
    return () => void (live = false);
  }, [chosen]);

  const copyPlay = () => {
    if (chosen === null) return;
    const line = chosen.name === latestName ? "lockstep play" : `lockstep play ${chosen.name}`;
    void navigator.clipboard.writeText(line).then(() => setNote(`copied: ${line}`));
  };
  const remove = () => {
    if (chosen === null) return;
    if (confirm === false) return setConfirm(true);
    void lockstepStore.remove(chosen.name).then((gone) => {
      setNote(gone ? `removed ${chosen.name}` : `could not remove ${chosen.name}`);
      setChosen(null);
      refresh();
    });
  };
  /** Public ones are read-only outside DEV */
  const removable = chosen !== null && (chosen.source !== "public" || import.meta.env.DEV);

  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={container}>
        <Dialog.Backdrop className="absolute inset-0 z-50 bg-black/60" />
        <Dialog.Popup
          className={cn(
            "absolute left-1/2 top-1/2 z-50 -translate-x-1/2 -translate-y-1/2",
            "bg-slate-900 border border-slate-700 rounded-lg shadow-2xl",
            "max-w-5xl w-[94%] h-[90%] flex flex-col",
          )}
        >
          <div className="flex items-center justify-between gap-4 px-4 py-3 border-b border-slate-700">
            <div className="flex items-baseline gap-2">
              <Dialog.Title className="text-sm font-semibold text-slate-200">Lockstep recordings</Dialog.Title>
              <span className="text-xs text-slate-500">{note || "docs/lockstep.md"}</span>
            </div>
            <Dialog.Close className="p-1 hover:bg-slate-700 rounded cursor-pointer">
              <XIcon className="size-5 text-slate-400" />
            </Dialog.Close>
          </div>
          <div className="flex min-h-0 flex-1 flex-col sm:flex-row">
            <ul className="max-h-48 shrink-0 overflow-y-auto border-slate-700 p-2 sm:max-h-none sm:w-64 sm:border-r">
              {sources.map((source) => {
                const ofSource = entries.filter((x) => x.source === source);
                if (ofSource.length === 0) return null;
                return (
                  <li key={source}>
                    <div className={groupClass}>{source}</div>
                    {ofSource.map((entry) => (
                      <button
                        key={`${source}:${entry.name}`}
                        type="button"
                        className={cn(rowClass, chosen === entry && "bg-slate-700 text-slate-100")}
                        onClick={() => setChosen(entry)}
                      >
                        <span className="truncate font-medium">{entry.name}</span>
                        <span className="text-slate-500">
                          {entry.info.mapKey}, {(entry.info.steps / entry.info.hz).toFixed(1)}s, {entry.info.npcs} npcs,{" "}
                          {kb(entry.info.bytes)}
                        </span>
                      </button>
                    ))}
                  </li>
                );
              })}
              {entries.length === 0 && <li className="p-2 text-xs text-slate-500">none recorded</li>}
            </ul>
            <div className="min-h-0 flex-1 overflow-y-auto p-3 text-xs text-slate-300">
              {chosen === null ? (
                <p className="text-slate-500">choose a recording</p>
              ) : rec === null ? (
                <p className="text-slate-500">loading {chosen.name}…</p>
              ) : (
                <Contents
                  rec={rec}
                  entry={chosen}
                  actions={
                    <div className="flex gap-2">
                      <button type="button" className={buttonClass} onClick={copyPlay}>
                        <CopyIcon className="size-3.5" /> copy play line
                      </button>
                      {removable && (
                        <button type="button" className={cn(buttonClass, confirm && "text-red-300")} onClick={remove}>
                          <TrashIcon className="size-3.5" /> {confirm ? "confirm remove" : "remove"}
                        </button>
                      )}
                    </div>
                  }
                />
              )}
            </div>
          </div>
        </Dialog.Popup>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/** A recording's header, npcs, stage and timeline */
function Contents({ rec, entry, actions }: { rec: LockstepRecording; entry: LockstepEntry; actions: React.ReactNode }) {
  const secs = (step: number) => (step / rec.hz).toFixed(2);
  const timeline = [
    ...rec.moves.map(({ step, opts }) => ({
      step,
      who: opts.npcKey,
      what: `${moveLineOf(opts)}${isLockstepInput(opts) ? "" : ` # by ${opts.src}`}`,
    })),
    ...rec.acts.map(({ step, npcKey, action }) => ({ step, who: npcKey ?? "no one", what: actOf(action) })),
  ].sort((a, b) => a.step - b.step);
  const seated = rec.stage?.npcs?.npcs.filter((npc) => npc.decorKey !== undefined) ?? [];
  const carriers = Object.entries(rec.stage?.carried ?? {}).filter(([, had]) => had.items.length > 0);
  const { stalls } = rec;
  const asked = rec.moves.filter(({ opts }) => isLockstepInput(opts)).length;
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div className="text-sm text-slate-100">
          {entry.name} <span className="text-slate-500">({entry.source})</span>
        </div>
        {actions}
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
        <dt className="text-slate-500">map</dt>
        <dd>{rec.mapKey}</dd>
        <dt className="text-slate-500">length</dt>
        <dd>
          {rec.steps.length} steps at {rec.hz}hz, {secs(rec.steps.length)}s
        </dd>
        <dt className="text-slate-500">asked</dt>
        <dd>
          {asked} moves, {rec.moves.length - asked} by the World, {rec.acts.length} actions, {rec.samples.length} input
          samples
        </dd>
        <dt className="text-slate-500">player</dt>
        <dd>{rec.playerKey ?? "none"}</dd>
        <dt className="text-slate-500">stalls</dt>
        <dd>
          {stalls === null
            ? "-"
            : `${stalls.requests} requests, ${stalls.frames} frames, ${stalls.ms.toFixed(0)}ms, longest ${stalls.most.toFixed(0)}ms`}
        </dd>
        <dt className="text-slate-500">stage</dt>
        <dd>
          {rec.stage === null
            ? "none: an older recording, which needs the same npcs present"
            : `${rec.stage.npcs?.npcs.length ?? 0} npcs, ${seated.length} seated, ${carriers.length} carrying, ${rec.stage.doorLocks?.length ?? 0} doors locked`}
        </dd>
      </dl>
      <section>
        <div className={groupClass}>npcs</div>
        <table className="w-full font-mono">
          <tbody>
            {rec.start.map(({ npcKey, x, y, angle }) => (
              <tr key={npcKey}>
                <td className="pr-3">{npcKey}</td>
                <td className="pr-3 text-slate-400">
                  {rec.stage?.npcs?.npcs.find((npc) => npc.key === npcKey)?.skinKey ?? "-"}
                </td>
                <td className="text-slate-500">
                  ({x.toFixed(2)}, {y.toFixed(2)}) {angle.toFixed(2)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section>
        <div className={groupClass}>timeline: step, time</div>
        <table className="w-full font-mono">
          <tbody>
            {timeline.map(({ step, who, what }, i) => (
              <tr key={`${i} ${step}`}>
                <td className="pr-3 text-right text-slate-500">{step}</td>
                <td className="pr-3 text-right text-slate-500">{secs(step)}s</td>
                <td className="pr-3">{who}</td>
                <td className="text-slate-400">{what}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {timeline.length === 0 && <p className="text-slate-500">nothing asked</p>}
      </section>
    </div>
  );
}

/** A move as the jsh line which asks it, e.g. `move rob to:[15.7,5] fast:true` */
const moveLineOf = ({ npcKey, to, src: _src, auto: _auto, arrive: _arrive, ...flags }: JshCli.MoveOpts) =>
  `move ${npcKey} to:${pointOf(to)} ${argsOf(flags)}`.trimEnd();

/** A move's target as a jsh argument: its meta too if it is something to do, e.g. a seat */
function pointOf(to: JshCli.MoveOpts["to"]) {
  const { meta, ...point } = helper.parseGroundPoint(to);
  const [x, y] = [point.x, point.y].map((v) => Number(v.toFixed(2)));
  return typeof meta?.do === "string" ? `'${JSON.stringify({ x, y, meta })}'` : `[${x},${y}]`;
}

/** A player action, briefly */
function actOf(action: JshCli.NpcAction) {
  const { type, ...rest } = action;
  return `${type} ${argsOf(rest)}`.trimEnd();
}

/** `key:value` of each, as jsh takes them */
const argsOf = (opts: object) =>
  Object.entries(opts)
    .map(([k, v]) => `${k}:${typeof v === "number" && !Number.isInteger(v) ? v.toFixed(2) : JSON.stringify(v)}`)
    .join(" ");

const kb = (bytes: number) => `${(bytes / 1024).toFixed(1)} KB`;

const sources: LockstepSource[] = ["latest", "public", "db"];

const groupClass = tw("mt-2 mb-1 px-1 text-[0.6rem] uppercase tracking-wider text-slate-500");
const rowClass = tw(
  "flex w-full cursor-pointer flex-col items-start rounded px-2 py-1 text-left text-xs text-slate-300 hover:bg-slate-800",
);
const buttonClass = tw(
  "flex cursor-pointer items-center gap-1 rounded border border-slate-600 px-2 py-0.5 text-slate-300 hover:bg-slate-700",
);
