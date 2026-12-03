import { cn } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { Fragment, useEffect, useState } from "react";
import {
  boxClass,
  gridClass,
  headingClass,
  inputClass,
  labelClass,
  pickerClass,
  pickerPopupClass,
  rootClass,
  sectionClass,
} from "./pane-class";

/** Separate's SkipNet pane: each sighting's response, the watching limits, and what it has seen and done */
export function SeparateDebug({ w, s, counts, acts, yielders, backs, steps, sides, slows }: Props) {
  const [, setTick] = useState(0);
  // the counts change as walkers move: a cheap redraw, as React never hears of them
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), refreshMs);
    return () => clearInterval(id);
  }, []);
  /** Redraws, and gives the keys back to the World */
  const touch = () => {
    setTick((n) => n + 1);
    w.view.focus();
  };

  /** A section's heading, its caret showing or hiding its fields */
  const heading = (name: keyof SeparateOpen, label: string) => (
    <button
      type="button"
      className={cn(headingClass, "cursor-pointer hover:text-mac-text")}
      title={`debug: ${s.open[name] ? "hide" : "show"} ${label}`}
      onClick={() => {
        s.open[name] = !s.open[name];
        touch();
      }}
    >
      <span className="w-2">{s.open[name] ? "▾" : "▸"}</span>
      {label}
    </button>
  );
  /** A row per key of `values`, each written straight into it */
  const fields = <T extends Record<K, number>, K extends string>(
    values: T,
    keys: K[],
    scope: string,
    titles: Partial<Record<K, string>>,
  ) =>
    keys
      .map((key) => [key, values[key]] as const)
      .map(([key, value]) => (
        <Fragment key={`${scope}.${key}`}>
          <span className={labelClass} title={`debug: ${titles[key] ?? key}`}>
            {key}
          </span>
          <input
            type="number"
            step={0.1}
            defaultValue={value}
            aria-label={key}
            className={cn(inputClass, "justify-self-end")}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (Number.isFinite(n)) (values as Record<K, number>)[key] = n;
            }}
            onKeyDown={(e) => {
              e.stopPropagation(); // else wasd and the like reach the World
              if (e.key === "Enter") w.view.focus();
            }}
          />
        </Fragment>
      ));
  /** A row with a Picker over `options`, setting `set` */
  const pick = <T extends string>(
    label: string,
    value: T,
    options: readonly T[],
    title: string,
    set: (v: T) => void,
  ) => (
    <>
      <span className={labelClass}>{label}</span>
      <Picker
        value={value}
        options={options}
        title={`debug: ${title}`}
        className={pickerClass}
        popupClassName={pickerPopupClass}
        onChange={(v) => {
          set(v);
          touch();
        }}
      />
    </>
  );

  const [h, c] = [s.headOn, s.tooClose];
  const seen = counts();
  return (
    <div className={rootClass}>
      <div className={cn(boxClass, "bg-mac-text/[0.07]")}>
        <div className={sectionClass}>
          {heading("headOn", "head-on")}
          {s.open.headOn && (
            <div className={gridClass}>
              {pick("act", h.act, acts, "what one of two meeting head-on does", (v) => (h.act = v))}
              {h.act === "yield" && (
                <>
                  {pick(
                    "who",
                    h.who,
                    yielders,
                    "who yields: further from, or closer to, where they go, else the later npcKey",
                    (v) => (h.who = v),
                  )}
                  {pick(
                    "step",
                    h.step,
                    steps,
                    "sidestep steps them aside once the other's corners reach them, else as the other comes near",
                    (v) => (h.step = v),
                  )}
                  {pick(
                    "side",
                    h.side,
                    sides,
                    "their step keeps to their side of their room's doors, else may pass through one",
                    (v) => (h.side = v),
                  )}
                  {pick(
                    "back",
                    h.back,
                    backs,
                    "stepped aside whilst yielding: walk on from there, or back first",
                    (v) => (h.back = v),
                  )}
                  {fields(h, ["within", "maxSecs", "slack"], "headOn", headOnTitles)}
                </>
              )}
            </div>
          )}
        </div>
      </div>
      <div className={cn(boxClass, "bg-mac-text/[0.07]")}>
        <div className={sectionClass}>
          {heading("tooClose", "too close")}
          {s.open.tooClose && (
            <div className={gridClass}>
              {pick("act", c.act, slows, "what a walker too close behind another does", (v) => (c.act = v))}
              {c.act === "slow" && fields(c, ["least", "easeSecs"], "tooClose", tooCloseTitles)}
            </div>
          )}
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          {heading("watch", "watching")}
          {s.open.watch && (
            <div className={gridClass}>
              {fields(s.watch, Object.keys(s.watch) as (keyof SeparateWatch)[], "watch", watchTitles)}
            </div>
          )}
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass}>
            <span className="w-2" />
            {`seen, acted${w.gameTime.step === null ? "" : " (lockstep)"}`}
          </div>
          <div className={gridClass}>
            {seen.map(({ kind, seen, acted }) => (
              <Fragment key={kind}>
                <span className={labelClass}>{kind}</span>
                <span className="justify-self-end">{`${seen}, ${acted}`}</span>
              </Fragment>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

type Props = {
  w: JshCli.WorldState;
  s: SeparateSettings;
  /** Each kind seen and acted on, since `on` or the last `separate status` */
  counts(): { kind: string; seen: number; acted: number }[];
  acts: readonly HeadOnAct[];
  yielders: readonly Yielder[];
  backs: readonly SeparateBack[];
  steps: readonly StepWhen[];
  sides: readonly StepSide[];
  slows: readonly TooCloseAct[];
};

/** What separate's pane reads and sets, saved at `/shared/separate` */
export type SeparateSettings = {
  headOn: HeadOnResponse;
  tooClose: TooCloseResponse;
  /** The limits it watches walkers by: see `docs/separate.md` */
  watch: SeparateWatch;
  /** Which sections are open */
  open: SeparateOpen;
};

/** One of two meeting head-on (`who`) yields, pausing once they would meet `within` seconds, until it is safe or `maxSecs` */
export type HeadOnResponse = {
  act: HeadOnAct;
  who: Yielder;
  step: StepWhen;
  side: StepSide;
  back: SeparateBack;
  within: number;
  maxSecs: number;
  /** Walking on needs this much more than `margin` between their bodies, so a borderline gap keeps them waiting */
  slack: number;
};
export type HeadOnAct = "none" | "yield";
/** Further from where they go, closer to it, or the later npcKey */
export type Yielder = "further" | "closer" | "key";
/** When sidestep steps a yielder aside: `now`, once the other's corners reach them, else `near`, sidestep's own timing */
export type StepWhen = "now" | "near";
/** Whether a yielder's step keeps to their side of their room's doors, as if shut */
export type StepSide = "own" | "any";
/** Stepped aside whilst yielding: walk on from there, or go back to where they paused first */
export type SeparateBack = "stay" | "home";

/** A follower too close behind slows: to `least` of their top speed at no gap, eased over `easeSecs` */
export type TooCloseResponse = { act: TooCloseAct; least: number; easeSecs: number };
export type TooCloseAct = "none" | "slow";

export type SeparateWatch = {
  range: number;
  margin: number;
  lookSecs: number;
  facing: number;
  sameWay: number;
  closeGap: number;
  jamMargin: number;
  into: number;
  busyCount: number;
  busyWithin: number;
  speedMin: number;
};

export type SeparateOpen = { headOn: boolean; tooClose: boolean; watch: boolean };

const headOnTitles = {
  within: "they yield once they would meet within this, in game seconds",
  maxSecs: "the longest they yield, in game seconds",
  slack: "they walk on only if they would pass this much wider than a head-on's margin, in metres",
};

const tooCloseTitles = {
  least: "their slowest, a share of top speed, at no gap: full speed at closeGap",
  easeSecs: "their speed eases to its target with this time constant, in game seconds",
};

const watchTitles: Record<keyof SeparateWatch, string> = {
  range: "walkers further apart are not paired, in metres",
  margin: "head-on: their bodies under this apart, in metres. Too close: the leader this near the route",
  lookSecs: "head-on: how far ahead it looks, in game seconds",
  facing: "head-on: their ways' dot product below this, e.g. -0.5 for over 120° apart",
  sameWay: "too close: the leader's way's dot product with the route above this",
  closeGap: "too close: their bodies under this apart, in metres",
  jamMargin: "jam: their bodies under this apart, in metres",
  into: "jam: each steered into the other, their dot product above this",
  busyCount: "busy: this many walkers or more",
  busyWithin: "busy: each within this of another, centre to centre, in metres",
  speedMin: "slower, a walker is not taken to be going anywhere, in m/s",
};

/** How often the pane redraws its counts, in real milliseconds */
const refreshMs = 500;
