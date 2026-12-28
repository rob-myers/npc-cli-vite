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
      title={`debug: ${sectionTitles[name]}. Click to ${s.open[name] ? "hide" : "show"} it`}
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
      <span className={labelClass} title={`debug: ${title}`}>
        {label}
      </span>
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
              {pick(
                "act",
                h.act,
                acts,
                "what one of two meeting head-on does: nothing (none), or one pauses until clear (yield)",
                (v) => (h.act = v),
              )}
              {h.act === "yield" && (
                <>
                  {pick(
                    "who",
                    h.who,
                    yielders,
                    "who yields: further from where they go (further), closer to it (closer), or the later npcKey (key)",
                    (v) => (h.who = v),
                  )}
                  {pick(
                    "back",
                    h.back,
                    backs,
                    "stepped aside whilst yielding: walk on from there (stay), or go back to where they paused first (home)",
                    (v) => (h.back = v),
                  )}
                  {fields(h, ["within", "maxSecs"], "headOn", headOnTitles)}
                </>
              )}
              {pick(
                "redirect",
                s.redirect.acts.join(",") || "none",
                redirects,
                "before the act: a walker bends via one corner round one about to stop, met head-on (head-on), or ahead of a follower (stopper)",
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
              {pick(
                "act",
                c.act,
                slows,
                "what a walker too close behind another going their way does: nothing (none), or slows (slow)",
                (v) => (c.act = v),
              )}
              {c.act === "slow" && fields(c, ["least"], "tooClose", tooCloseTitles)}
            </div>
          )}
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass} title={`debug: ${countsTitle}`}>
            <span className="w-2" />
            {`seen, acted${w.gameTime.step === null ? "" : " (lockstep)"}`}
          </div>
          <div className={gridClass}>
            {seen.map(({ kind, seen, acted }) => (
              <Fragment key={kind}>
                <span className={labelClass} title={`debug: ${kind}: seen ${seen} times, acted on ${acted}`}>
                  {kind}
                </span>
                <span className="justify-self-end" title={`debug: ${kind}: seen ${seen} times, acted on ${acted}`}>
                  {`${seen}, ${acted}`}
                </span>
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
  headOn: "two walkers about to meet, coming at each other: who yields, how, and a redirect round one stopping",
  tooClose: "a walker too close behind another going their way",
};
const countsTitle = "each kind of sighting since the last separate reset: how many began, and how many were acted on";

const headOnTitles = {
  within: "they yield once they would meet within this, in game seconds",
  maxSecs: "the longest they yield, in game seconds",
};

const tooCloseTitles = {
  least: "their slowest, a share of top speed, at no gap",
};

/** How often the pane redraws its counts, in real milliseconds */
const refreshMs = 500;
