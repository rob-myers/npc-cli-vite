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

/** Separate's SkipNet pane: each sighting's response, and what it has seen and done */
export function SeparateDebug({ w, s, counts, acts, yielders, backs, slows, redirects }: Props) {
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
      title={sectionTitles[name]}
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
          <span className={labelClass} title={titles[key]}>
            {key}
          </span>
          <input
            type="number"
            step={0.1}
            defaultValue={value}
            ref={(el) => {
              // jsh may change it meanwhile, e.g. `separate on within:2`: shown unless being typed in
              if (el !== null && el !== document.activeElement && el.valueAsNumber !== value) el.value = `${value}`;
            }}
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
      <span className={labelClass} title={title}>
        {label}
      </span>
      <Picker
        value={value}
        options={options}
        title={title}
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
              {pick("act", h.act, acts, actTitles[h.act], (v) => (h.act = v))}
              {h.act === "yield" && (
                <>
                  {pick("who", h.who, yielders, whoTitles[h.who], (v) => (h.who = v))}
                  {pick("back", h.back, backs, backTitles[h.back], (v) => (h.back = v))}
                  {fields(h, ["within", "maxSecs"], "headOn", headOnTitles)}
                </>
              )}
              {pick(
                "redirect",
                s.redirect.acts.join(",") || "none",
                redirects,
                "bend round whoever is stopping",
                (v) => (s.redirect.acts = v === "none" ? [] : (v.split(",") as RedirectAct[])),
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
              {pick("act", c.act, slows, slowTitles[c.act], (v) => (c.act = v))}
              {c.act === "slow" && fields(c, ["least"], "tooClose", tooCloseTitles)}
            </div>
          )}
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass} title={countsTitle}>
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
  /** Each kind seen and acted on, since it started or the last `separate reset` */
  counts(): { kind: string; seen: number; acted: number }[];
  acts: readonly HeadOnAct[];
  yielders: readonly Yielder[];
  backs: readonly SeparateBack[];
  slows: readonly TooCloseAct[];
  /** The picker's choices: `none`, each act, and both comma-separated */
  redirects: readonly string[];
};

/** What separate's pane reads and sets, saved at `/shared/separate` */
export type SeparateSettings = {
  headOn: HeadOnResponse;
  redirect: RedirectResponse;
  tooClose: TooCloseResponse;
  /** Which sections are open */
  open: SeparateOpen;
};

/** One of two meeting head-on (`who`) yields, pausing once they would meet `within` seconds, until it is safe or `maxSecs` */
export type HeadOnResponse = {
  act: HeadOnAct;
  who: Yielder;
  back: SeparateBack;
  within: number;
  maxSecs: number;
};
export type HeadOnAct = "none" | "yield";
/** A walker bends via one corner round one stopping, in a head-on or behind them, else the act runs — see `docs/separate.md` */
export type RedirectResponse = { acts: RedirectAct[] };
export type RedirectAct = "head-on" | "stopper";
/** Further from where they go, closer to it, or the later npcKey */
export type Yielder = "further" | "closer" | "key";
/** Stepped aside whilst yielding: walk on from there, or go back to where they paused first */
export type SeparateBack = "stay" | "home";

/** A follower too close behind slows: to `least` of their top speed at no gap */
export type TooCloseResponse = { act: TooCloseAct; least: number };
export type TooCloseAct = "none" | "slow";

export type SeparateOpen = { headOn: boolean; tooClose: boolean };

/** What each section is for, for its heading's tooltip */
const sectionTitles: Record<keyof SeparateOpen, string> = {
  headOn: "two walkers about to meet",
  tooClose: "a walker close behind another",
};
const countsTitle = "times seen, times acted on";

/** What each choice does, for its picker's tooltip whilst chosen */
const actTitles: Record<HeadOnAct, string> = { none: "do nothing", yield: "one pauses until clear" };
const whoTitles: Record<Yielder, string> = {
  further: "furthest from their goal",
  closer: "nearest to their goal",
  key: "later by name",
};
const backTitles: Record<SeparateBack, string> = { stay: "walk on from there", home: "return to where they paused" };
const slowTitles: Record<TooCloseAct, string> = { none: "do nothing", slow: "slow down" };

const headOnTitles = {
  within: "seconds before they would meet",
  maxSecs: "longest pause, in seconds",
};

const tooCloseTitles = {
  least: "slowest, as a share of top speed",
};

/** How often the pane redraws its counts, in real milliseconds */
const refreshMs = 500;
