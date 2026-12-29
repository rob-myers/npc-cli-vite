/// <reference path="./worker/jsh-worker.d.ts" />

import { cn, tw } from "@npc-cli/util";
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

/** Sidestep's SkipNet pane: the kind npcs try next, its limits, and where and when they go back */
export function SidestepDebug({ w, s, kinds, elses, backs, brushes, bends, rules }: Props) {
  const [, setTick] = useState(0);
  useEffect(() => rules.listen(() => setTick((n) => n + 1)), [rules]);
  /** Redraws, and gives the keys back to the World */
  const touch = () => {
    setTick((n) => n + 1);
    w.view.focus();
  };

  /** A section's heading, saying what it is for. With `opens`, a caret shows or hides its fields */
  const heading = (name: keyof typeof sectionTitles, label: string, opens?: keyof SidestepOpen) =>
    opens !== undefined ? (
      <button
        type="button"
        className={cn(headingClass, "cursor-pointer hover:text-mac-text")}
        title={sectionTitles[name]}
        onClick={() => {
          s.open[opens] = !s.open[opens];
          touch();
        }}
      >
        <span className="w-2">{s.open[opens] ? "▾" : "▸"}</span>
        {label}
      </button>
    ) : (
      <div className={headingClass} title={sectionTitles[name]}>
        <span className="w-2" />
        {label}
      </div>
    );
  /** A row per value, in metres, written straight into `values` */
  const fields = (values: Record<string, number>, scope: string, titleOf: (key: string) => string) =>
    Object.entries(values).map(([key, value]) => (
      <Fragment key={`${scope}.${key}`}>
        <span className={labelClass} title={titleOf(key)}>
          {key}
        </span>
        <span className="flex items-center gap-1 justify-self-end">
          <input
            type="number"
            step={0.1}
            min={0}
            defaultValue={Number(value.toFixed(3))}
            aria-label={key}
            className={inputClass}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (Number.isFinite(n)) values[key] = n;
            }}
            onKeyDown={(e) => {
              e.stopPropagation(); // else wasd and the like reach the World
              if (e.key === "Enter") w.view.focus();
            }}
          />
          <span className={labelClass}>m</span>
        </span>
      </Fragment>
    ));
  const tune = s.tune[s.kind];
  const orElse = s.orElse[s.kind] ?? "none";
  const elseTune = orElse === "none" ? {} : s.tune[orElse];
  const hasElse = s.kind !== "stand";
  const hasTune = Object.keys(tune).length + Object.keys(elseTune).length > 0;
  const ruleRows = rules.list();
  return (
    <div className={rootClass}>
      <div className={cn(boxClass, generalClass)}>
        <div className={sectionClass}>
          {heading("tune", "make way", hasTune ? "tune" : undefined)}
          <div className={gridClass}>
            <span className={labelClass} title={kindTitles[s.kind]}>
              kind
            </span>
            <Picker
              value={s.kind}
              options={kinds}
              title={kindTitles[s.kind]}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(kind) => {
                s.kind = kind;
                touch();
              }}
            />
            {hasTune && s.open.tune && fields(tune, s.kind, (key) => tuneTitle(s.kind, key))}
            {hasElse && (
              <div className={elseClass}>
                <span className={labelClass} title="if there is no room">
                  else
                </span>
                <Picker
                  value={orElse}
                  options={["none" as const, ...elses.filter((k) => k !== s.kind)]}
                  title="if there is no room"
                  className={pickerClass}
                  popupClassName={pickerPopupClass}
                  onChange={(k) => {
                    const { [s.kind]: _, ...rest } = s.orElse;
                    s.orElse = k === "none" ? rest : { ...rest, [s.kind]: k };
                    touch();
                  }}
                />
                {orElse !== "none" && s.open.tune && fields(elseTune, orElse, (key) => tuneTitle(orElse, key))}
              </div>
            )}
          </div>
        </div>

        <div className={sectionClass}>
          {heading("returns", "go back")}
          <div className={gridClass}>
            <span className={labelClass} title={backTitles[s.back]}>
              to
            </span>
            <Picker
              value={s.back}
              options={backs}
              title={backTitles[s.back]}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(back) => {
                s.back = back;
                touch();
              }}
            />
          </div>
        </div>

        <div className={sectionClass}>
          {heading("brush", "brushed")}
          <div className={gridClass}>
            <span className={labelClass} title={brushTitles[s.brush]}>
              then
            </span>
            <Picker
              value={s.brush}
              options={brushes}
              title={brushTitles[s.brush]}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(brush) => {
                s.brush = brush;
                touch();
              }}
            />
          </div>
        </div>

        <div className={sectionClass}>
          {heading("bend", "bend")}
          <div className={gridClass}>
            <span className={labelClass} title={bendTitles[s.bend]}>
              walker
            </span>
            <Picker
              value={s.bend}
              options={bends}
              title={bendTitles[s.bend]}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(bend) => {
                s.bend = bend;
                touch();
              }}
            />
          </div>
        </div>

        <label className={chainClass} title="one step may set off others">
          <input
            type="checkbox"
            defaultChecked={s.chain}
            className={checkClass}
            onChange={(e) => {
              s.chain = e.target.checked;
              touch();
            }}
            onKeyDown={(e) => e.stopPropagation()}
          />
          chain
          <span className={labelClass}>others look too</span>
        </label>
      </div>

      {ruleRows.length > 0 && (
        <div className={cn(boxClass, rulesClass)}>
          {heading("rules", `per npc in ${w.mapKey}`, "rules")}
          {s.open.rules && (
            <div className={gridClass}>
              {ruleRows.map(({ npcKey, text, spawned }) => (
                <Fragment key={npcKey}>
                  <span
                    className={cn(ruleClass, spawned === false && "opacity-50")}
                    title={spawned ? "own settings" : "not spawned"}
                  >
                    {npcKey} <span className={labelClass}>{text}</span>
                  </span>
                  <button
                    type="button"
                    className={removeClass}
                    title="remove"
                    onClick={() => {
                      rules.remove(npcKey);
                      touch();
                    }}
                  >
                    ×
                  </button>
                </Fragment>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

type Props = {
  w: JshCli.WorldState;
  s: SidestepDebugState;
  kinds: WW.SidestepYield[];
  elses: SidestepElse[];
  backs: SidestepBack[];
  brushes: SidestepBrush[];
  bends: SidestepBend[];
  rules: SidestepRules;
};

/** One npc's own sidestep over the defaults: only the fields it sets */
export type SidestepRule = Partial<Pick<SidestepDebugState, "kind" | "back" | "chain" | "leave" | "brush" | "bend">> & {
  tune?: Partial<Record<WW.SidestepYield, Record<string, number>>>;
  /** `null` overrides a default fallback with none */
  orElse?: Partial<Record<WW.SidestepYield, SidestepElse | null>>;
};

/** The per-npc rules as the pane lists them, greyed if not spawned, each removable */
export type SidestepRules = {
  list(): { npcKey: string; text: string; spawned: boolean }[];
  listen(onChange: () => void): () => void;
  remove(npcKey: string): void;
};

/** What the hud's sidestep item reads and sets: the watcher's own */
export type SidestepDebugState = {
  kind: WW.SidestepYield;
  back: SidestepBack;
  tune: WW.SidestepTune;
  /** What a kind tries when it finds no room. Absent: none */
  orElse: Partial<Record<WW.SidestepYield, SidestepElse>>;
  /** Which sections of fields are open */
  open: SidestepOpen;
  /** Npcs stepping aside or going back look too, as walkers: crowds may chain */
  chain: boolean;
  /** Npcs stood a while in a room with `auto-exit` walk out of it */
  leave: boolean;
  /** What an idle npc a walker's arm brushes does, unless making way */
  brush: SidestepBrush;
  /** Whether a walker bends round an idle npc on their way, rather than it stepping aside */
  bend: SidestepBend;
};

/** Whether the kind's tuning, and the per-npc rules, are open */
export type SidestepOpen = { tune: boolean; rules: boolean };

/** A kind's fallback */
export type SidestepElse = Exclude<WW.SidestepYield, "stand">;

/** A walker coming at an idle npc: bends via one corner round them, else nothing */
export type SidestepBend = "none" | "corner";

/** Brushed by a walker's arm: turn side-on to their way, or nothing */
export type SidestepBrush = "none" | "turn";

/** Once the walker has gone: back to where their latest step began, to where they stood before the first, or stay */
export type SidestepBack = "last" | "home" | "stay";

/** What each choice does, for its picker's tooltip whilst chosen */
const kindTitles: Record<WW.SidestepYield, string> = {
  aside: "step to a clear spot",
  turn: "half-step, side-on",
  shuffle: "short step across",
  back: "back up to where it widens",
  wall: "step to a wall",
  doorway: "step through an open door",
  stand: "do nothing",
};
const backTitles: Record<SidestepBack, string> = {
  last: "undo the last step",
  home: "return to where they began",
  stay: "stay there",
};
const brushTitles: Record<SidestepBrush, string> = { none: "do nothing", turn: "turn side-on" };
const bendTitles: Record<SidestepBend, string> = { none: "walk straight on", corner: "bend round idle npcs" };

/** What each section is for, for its heading's tooltip */
const sectionTitles = {
  tune: "when a walker comes at them",
  returns: "once the walker has gone",
  brush: "when a walker's arm touches them",
  bend: "when an idle npc is ahead",
  rules: "their own settings",
};

/** Each kind's tuning, as its tooltip says it */
const tuneTitles: Partial<Record<WW.SidestepYield, Record<string, string>>> = {
  aside: { by: "step, if no clear spot" },
  turn: { by: "step length" },
  shuffle: { by: "step length" },
  back: { max: "furthest back" },
  wall: { reach: "furthest wall" },
  doorway: { reach: "furthest door" },
};
const tuneTitle = (kind: WW.SidestepYield, key: string) => tuneTitles[kind]?.[key] ?? key;

/** One column, else side by side in a wide enough container, e.g. SkipNet stacked */
const generalClass = tw("bg-mac-text/[0.07] @sm:grid @sm:grid-cols-2 @sm:items-start @sm:gap-x-5");
const rulesClass = tw("bg-mac-select/20");
/** The kind's fallback and its fields, tinted */
const elseClass = tw(
  "col-span-2 grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 -mx-1 px-1 py-1 rounded bg-mac-select/15",
);
const chainClass = tw("flex items-center gap-1.5 pl-3 cursor-pointer @sm:col-span-2");
const checkClass = tw("cursor-pointer accent-mac-select");
const ruleClass = tw("min-w-0 break-words");
const removeClass = tw("justify-self-end cursor-pointer px-1 text-mac-muted hover:text-mac-text");
