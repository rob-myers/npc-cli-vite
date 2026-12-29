import { tryLocalStorageGetParsed, tryLocalStorageSet } from "@npc-cli/util/legacy/generic";
import { CaretDownIcon, CaretRightIcon } from "@phosphor-icons/react";
import { type ReactNode, useState } from "react";
import { type BreathTune, breathTuneRanges, defaultBreathTune } from "../const.npc";
import Fold from "./Fold";
import type { State as WorldState } from "./World";

/** The player's breathing, as `tickBreath` moves them: folded away until asked for */
export default function BreathControls({ w }: { w: WorldState }) {
  const [kept, setTune] = useState(() => ({ ...w.npc.breathTune }));
  /** Over the defaults: a field added since is absent from a tune kept over hmr, here or in the World */
  const tune = { ...defaultBreathTune, ...kept };
  const [open, setOpen] = useState(() => tryLocalStorageGetParsed<boolean>(openStorageKey) === true);
  const Caret = open === true ? CaretDownIcon : CaretRightIcon;
  const apply = (partial: Partial<BreathTune>) => {
    w.npc.setBreathTune(partial);
    setTune({ ...w.npc.breathTune });
  };

  return (
    <div className="flex w-60 max-w-full flex-col gap-1 border-t border-white/20 pt-1">
      <div className="flex items-center gap-2">
        <button
          type="button"
          className="flex cursor-pointer items-center gap-2 text-left text-white/50 hover:text-white"
          onClick={() => {
            tryLocalStorageSet(openStorageKey, String(!open));
            setOpen(!open);
          }}
        >
          <Caret className="size-3 shrink-0" />
          breathing
        </button>
        {open === true && (
          <button
            type="button"
            className="cursor-pointer rounded border border-white/20 px-1.5 text-white/60 hover:text-white"
            onClick={() => apply(defaultBreathTune)}
          >
            reset
          </button>
        )}
      </div>
      <Fold open={open} className="flex flex-col gap-1">
        {sliderKeys.map((key) => (
          <Slider
            key={key}
            label={key}
            range={breathTuneRanges[key]}
            value={tune[key]}
            onChange={(value) => apply({ [key]: value })}
          >
            {tune[key].toFixed(decimals[key])}
          </Slider>
        ))}
      </Fold>
    </div>
  );
}

/** A labelled range, and beside it whatever shows its value */
function Slider(props: {
  label: string;
  /** `[min, max, step]` */
  range: readonly [number, number, number];
  value: number;
  onChange(value: number): void;
  /** A css background for the track, in place of the plain one */
  track?: string;
  children: ReactNode;
}) {
  const [min, max, step] = props.range;
  return (
    <label className="flex items-center gap-2">
      <span className="w-14 shrink-0 whitespace-nowrap text-white/50">{props.label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={props.value}
        onChange={(e) => props.onChange(Number(e.target.value))}
        className={
          props.track === undefined
            ? "min-w-0 flex-1 cursor-pointer accent-white"
            : "h-2 min-w-0 flex-1 cursor-pointer appearance-none rounded-full accent-white"
        }
        style={props.track === undefined ? undefined : { background: props.track }}
      />
      <span className="flex w-10 shrink-0 justify-end tabular-nums text-white/60">{props.children}</span>
    </label>
  );
}

const openStorageKey = "breath-controls-open";

const sliderKeys = Object.keys(breathTuneRanges) as (keyof typeof breathTuneRanges)[];

const decimals = { rate: 1, inhale: 2, reach: 3, glow: 1 } satisfies Record<keyof BreathTune, number>;
