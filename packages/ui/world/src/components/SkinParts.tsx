import { cn, tw } from "@npc-cli/util";
import { tryLocalStorageGetParsed, tryLocalStorageSet } from "@npc-cli/util/legacy/generic";
import { Picker } from "@npc-cli/util/picker";
import { ArrowCounterClockwiseIcon, CaretDownIcon, CaretRightIcon, CheckIcon, CopyIcon } from "@phosphor-icons/react";
import { type ReactNode, useContext, useState } from "react";
import {
  defaultIdleAnimationClipKey,
  fromAnimationClipKey,
  type SkinLayer,
  type SkinPart,
  skinParts,
} from "../const.npc";
import Fold from "./Fold";
import type { Npc } from "./npc";
import { WorldContext } from "./world-context";

/**
 * An npc's skin remap in their menu, folded as `BreathControls` is: a humanoid outline, each part's skin picked beside it.
 * Its code shows above, to copy or edit — see `npc.remapSkin`
 */
export default function SkinParts({ npc, onChange, after }: { npc: Npc; onChange(): void; after?: ReactNode }) {
  const w = useContext(WorldContext);
  const [hover, setHover] = useState<Hover>(null);
  const [error, setError] = useState<null | string>(null);
  /** Folded whenever their menu opens */
  const [open, setOpen] = useState(false);
  const toggleOpen = () => setOpen(!open);
  /** Every part, else the head and face alone, for every npc and World */
  const [all, toggleAll] = useKeptToggle("skin-parts-all");
  const view = all ? views.all : views.head;
  /** A picker per layer, else one for both */
  const [layered, toggleLayered] = useKeptToggle("skin-parts-layers");
  const Caret = open ? CaretDownIcon : CaretRightIcon;
  /** Whether their remap's code is being edited, and whether it was just copied */
  const [editing, setEditing] = useState(false);
  const [copied, setCopied] = useState(false);
  const skins = w.npc?.skin.entries.map((entry) => entry.key) ?? [];
  /** The clip set they play instead of their own, by prefix, e.g. `scp_035` for skin `scp-035` */
  const clipsMeta = npc.clipsFrom === null ? null : w.npc?.getSkinMeta(npc.clipsFrom);
  const worn = npc.clipsFrom === null ? "own" : typeof clipsMeta?.clips === "string" ? clipsMeta.clips : npc.clipsFrom;

  /** Applies `spec` to their skin, shown even paused */
  const remap = (spec: string) => {
    try {
      npc.remapSkin(spec);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
    w.view.forceUpdate();
    onChange();
  };

  return (
    <div className="pointer-events-auto flex w-60 max-w-full flex-col gap-1 border-t border-white/20 pt-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className={cn(
            "flex cursor-pointer items-center gap-2 text-left hover:text-white",
            npc.skinRemap === "" && npc.clipsFrom === null ? "text-white/50" : "text-sky-300",
          )}
          onClick={() => (toggleOpen(), onChange())}
        >
          <Caret className="size-3 shrink-0" />
          remap
        </button>
        {(npc.skinRemap !== "" || npc.clipsFrom !== null) && (
          <span className="flex items-center gap-1 text-white/50">
            <ArrowCounterClockwiseIcon className="size-3" weight="bold" />
            reset
            <span className={resetGroupClass}>
              {npc.skinRemap !== "" && (
                <button type="button" className={resetClass} onClick={() => remap("reset")}>
                  skins
                </button>
              )}
              {npc.clipsFrom !== null && (
                <button type="button" className={resetClass} onClick={() => (npc.setClipsOf(null), onChange())}>
                  clips
                </button>
              )}
            </span>
          </span>
        )}
        {after !== undefined && <span className="ml-auto">{after}</span>}
      </div>
      {/* their remap's code, e.g. `head:medic-1 face+:scp-035`: copied by its icon, edited by a click */}
      {(npc.skinRemap !== "" || editing || open) && (
        <div className="flex min-w-0 items-center gap-1">
          {editing ? (
            <input
              autoFocus
              defaultValue={npc.skinRemap}
              placeholder="head:medic-1 mask:scp-035"
              spellCheck={false}
              className="min-w-0 flex-1 rounded border border-white/20 bg-black/60 px-1.5 py-0.5 font-mono text-[11px] text-white"
              onBlur={() => setEditing(false)}
              onKeyDown={(e) => {
                e.stopPropagation(); // keys stay with the field, not the World
                if (e.key === "Enter") remap(`reset ${e.currentTarget.value}`), setEditing(false);
                if (e.key === "Escape") setEditing(false);
              }}
            />
          ) : (
            <button
              type="button"
              title={npc.skinRemap === "" ? "type a remap" : `edit: ${npc.skinRemap}`}
              className="min-w-0 flex-1 cursor-text truncate rounded px-1 text-left font-mono text-[11px] text-white/60 hover:bg-white/10"
              onClick={() => setEditing(true)}
            >
              {npc.skinRemap === "" ? "head:medic-1 …" : npc.skinRemap}
            </button>
          )}
          {npc.skinRemap !== "" && (
            <button
              type="button"
              title="copy"
              className="cursor-pointer rounded p-0.5 text-white/60 hover:text-white"
              onClick={() => {
                void navigator.clipboard.writeText(npc.skinRemap);
                setCopied(true);
                setTimeout(() => setCopied(false), 1000);
              }}
            >
              {copied ? <CheckIcon className="size-3" /> : <CopyIcon className="size-3" />}
            </button>
          )}
        </div>
      )}
      {error !== null && <span className="text-[11px] text-red-400">{error}</span>}
      <Fold open={open} className="flex flex-col gap-1">
        {/* the clips they play, their own or a clip set's — see `npc.setClipsOf` */}
        <div className="flex items-center gap-2">
          <span className="text-[10px] leading-none text-white/50">clips</span>
          <div className="min-w-0 flex-1">
            <Picker
              value={worn}
              options={["own", ...clipSets]}
              title="clips played instead of their own"
              className={cn(pickerClass, worn === "own" && "opacity-50")}
              popupClassName="font-mono"
              onChange={(next) => (npc.setClipsOf(next === "own" ? null : next), onChange())}
            />
          </div>
        </div>
        {/* its height eases between views. Every part is kept, so those outside one fade */}
        <div className="shrink-0 overflow-x-auto [scrollbar-width:none]">
          <div
            className="relative overflow-hidden transition-[height] duration-300 ease-out"
            style={{ width: frame.width, height: view.height }}
          >
            <Figure npc={npc} hover={hover} onHover={setHover} shown={view.parts} />
            {partLayout.map(({ part, side, top }) => (
              <div
                key={part}
                inert={!view.parts.includes(part)}
                className={cn(
                  "absolute flex flex-col gap-0.5 transition-opacity duration-300",
                  !view.parts.includes(part) && "opacity-0",
                )}
                style={{ [side]: 0, top, width: frame.column }}
                onPointerEnter={() => setHover({ part, layer: null })}
                onPointerLeave={() => setHover(null)}
              >
                <span
                  className={cn(
                    "text-[10px] leading-none",
                    side === "right" && "text-right",
                    hover?.part === part ? "text-amber-200" : "text-white/50",
                  )}
                >
                  {part === "face" && !layered ? "mask" : part}
                </span>
                {pickersOf(npc, part, layered).map(({ layer, value, token }) => (
                  <div
                    key={token}
                    onPointerEnter={() => setHover({ part, layer })}
                    onPointerLeave={() => setHover({ part, layer: null })}
                  >
                    <Picker
                      value={value}
                      options={["own", ...skins, ...(value === "mixed" ? [value] : [])]}
                      title={layer === null ? part : `${part} ${layer}`}
                      className={cn(pickerClass, value === "own" && "opacity-50")}
                      popupClassName="font-mono"
                      onChange={(next) => next !== "mixed" && remap(`${token}:${next}`)}
                    />
                  </div>
                ))}
              </div>
            ))}
          </div>
        </div>
        <div className="flex justify-center gap-4">
          <Choice options={["head", "all"]} value={all ? "all" : "head"} onPick={() => (toggleAll(), onChange())} />
          <Choice
            options={["simple", "refined"]}
            value={layered ? "refined" : "simple"}
            onPick={() => (toggleLayered(), onChange())}
          />
        </div>
      </Fold>
    </div>
  );
}

/**
 * A humanoid seen from the front, in a skin's own proportions, between the picker columns.
 * Each part's overlay is a shell just outside it, drawn when hovered or remapped
 */
function Figure({
  npc,
  hover,
  onHover,
  shown,
}: {
  npc: Npc;
  hover: Hover;
  onHover(hover: Hover): void;
  shown: readonly SkinPart[];
}) {
  const own = (npc.skinPatches ?? []).filter((p) => p.by === undefined);
  const remapped = (part: SkinPart, layer: SkinLayer) => own.some((p) => p.part === part && p.layer === layer);
  return (
    <svg
      width={frame.width}
      height={frame.height}
      viewBox={`0 0 ${frame.width} ${frame.height}`}
      className="pointer-events-none absolute inset-0"
      aria-hidden
    >
      {figureParts.map((part) => {
        const { x, y, width, height } = shapes[part];
        /** Lit if hovered, tinted if remapped */
        const tone = (layer: SkinLayer, [lit, tinted, plain]: string[]) =>
          hover?.part === part && (hover.layer ?? layer) === layer ? lit : remapped(part, layer) ? tinted : plain;
        return (
          <g key={part} className={cn("transition-opacity duration-300", !shown.includes(part) && "opacity-0")}>
            <rect
              x={x}
              y={y}
              width={width}
              height={height}
              rx={part === "face" ? 1 : 2}
              strokeWidth={1}
              className={cn(
                "transition-[fill,stroke] duration-300",
                shown.includes(part) && "pointer-events-auto",
                tone("base", [
                  "fill-amber-400/35 stroke-amber-300",
                  "fill-sky-400/25 stroke-sky-300/70",
                  "fill-white/5 stroke-white/35",
                ]),
              )}
              onPointerEnter={() => onHover({ part, layer: null })}
              onPointerLeave={() => onHover(null)}
            />
            <rect
              x={x - shell}
              y={y - shell}
              width={width + 2 * shell}
              height={height + 2 * shell}
              rx={3}
              strokeWidth={1}
              strokeDasharray="3 2"
              className={cn(
                "fill-none transition-[stroke] duration-300",
                tone("overlay", ["stroke-amber-300", "stroke-sky-300/70", "stroke-transparent"]),
              )}
            />
          </g>
        );
      })}
    </svg>
  );
}

/** Two options side by side, the one chosen lit, the other picked by a press */
function Choice({ options, value, onPick }: { options: readonly string[]; value: string; onPick(): void }) {
  return (
    <div className="flex overflow-hidden rounded border border-white/20 text-[11px]">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          className={cn(
            "px-1.5",
            option === value ? "bg-white/15 text-white" : "cursor-pointer text-white/40 hover:text-white",
          )}
          onClick={() => option !== value && onPick()}
        >
          {option}
        </button>
      ))}
    </div>
  );
}

/** A boolean kept in localStorage as `key`, and its toggle */
function useKeptToggle(key: string) {
  const [on, setOn] = useState(() => tryLocalStorageGetParsed<boolean>(key) === true);
  return [on, () => (tryLocalStorageSet(key, String(!on)), setOn(!on))] as const;
}

/** The skin their `layer` of `part` shows, else `own` */
function skinOf(npc: Npc, part: SkinPart, layer: SkinLayer) {
  return npc.skinPatches?.find((p) => p.by === undefined && p.part === part && p.layer === layer)?.skinKey ?? "own";
}

/** The part hovered, and its layer if a picker of one */
type Hover = null | { part: SkinPart; layer: null | SkinLayer };

/**
 * The pickers of `part`: one per layer if `layered`, else one for both, `mixed` where they differ.
 * Simple, the face's sets its overlay alone
 */
function pickersOf(npc: Npc, part: SkinPart, layered: boolean) {
  const [base, overlay] = [skinOf(npc, part, "base"), skinOf(npc, part, "overlay")];
  if (layered) {
    return [
      { layer: "base" as const, value: base, token: `${part}-` },
      { layer: "overlay" as const, value: overlay, token: `${part}+` },
    ];
  }
  // the face's overlay alone, its features or a mask: its base goes with the head
  if (part === "face") return [{ layer: "overlay" as const, value: overlay, token: "face+" }];
  const value = skinParts[part].overlay === null || base === overlay ? base : "mixed";
  return [{ layer: null, value, token: part }];
}

/** The panel in pixels: its picker columns each side, the figure centred between */
const frame = { width: 240, height: 272, column: 62 };

/** Clip sets by prefix, each with its own idle, e.g. `scp_096`, `brain_dead` */
const clipSets = Object.keys(fromAnimationClipKey).flatMap((key) =>
  key.endsWith(`_${defaultIdleAnimationClipKey}`) ? [key.slice(0, -defaultIdleAnimationClipKey.length - 1)] : [],
);

/** Each part's pickers, by side and top: their right on the viewer's left, as seen from the front */
const partLayout: { part: Exclude<SkinPart, "all">; side: "left" | "right"; top: number }[] = [
  { part: "head", side: "left", top: 0 },
  { part: "rightArm", side: "left", top: 70 },
  { part: "body", side: "left", top: 140 },
  { part: "rightLeg", side: "left", top: 210 },
  { part: "face", side: "right", top: 0 },
  { part: "leftArm", side: "right", top: 70 },
  { part: "leftLeg", side: "right", top: 210 },
];

/** Drawn back to front, the face over the head */
const figureParts = ["head", "body", "rightArm", "leftArm", "rightLeg", "leftLeg", "face"] as const;

/** Each part in pixels, 7 to a skin texel: a head 8 square, the body 8 by 12, each limb 4 by 12, 1px apart */
const shapes: Record<(typeof figureParts)[number], { x: number; y: number; width: number; height: number }> = {
  head: { x: 92, y: 24, width: 56, height: 56 },
  face: { x: 100, y: 32, width: 40, height: 40 },
  body: { x: 92, y: 81, width: 56, height: 84 },
  rightArm: { x: 64, y: 81, width: 27, height: 84 },
  leftArm: { x: 149, y: 81, width: 27, height: 84 },
  rightLeg: { x: 92, y: 166, width: 27.5, height: 82 },
  leftLeg: { x: 120.5, y: 166, width: 27.5, height: 82 },
};

/** How far an overlay's shell stands outside its part, in pixels */
const shell = 2;

const pickerClass = tw("pointer-events-auto w-full justify-between border-white/20 bg-black/60 px-1 text-white");

/** What the panel shows: its parts, and how much of the frame from its top */
const views: Record<"all" | "head", { parts: readonly SkinPart[]; height: number }> = {
  all: { parts: figureParts, height: frame.height },
  head: { parts: ["head", "face"], height: 84 },
};

/** The resets after their label, one pill: a segment per override worn */
const resetGroupClass = tw(
  "flex items-center overflow-hidden rounded border border-amber-300/40 text-[11px] leading-none",
);
const resetClass = tw(
  "cursor-pointer border-l border-amber-300/30 px-1.5 py-0.5 text-amber-100 first:border-l-0 hover:bg-amber-400/25",
);
