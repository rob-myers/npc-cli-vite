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

  /** A section's heading, saying what it is for, its caret showing or hiding its fields when it has any */
  const heading = (name: keyof SidestepOpen, label: string, hasFields: boolean) =>
    hasFields ? (
      <button
        type="button"
        className={cn(headingClass, "cursor-pointer hover:text-mac-text")}
        title={`debug: ${sectionTitles[name]}. Click to ${s.open[name] ? "hide" : "show"} its fields`}
        onClick={() => {
          s.open[name] = !s.open[name];
          touch();
        }}
      >
        <span className="w-2">{s.open[name] ? "▾" : "▸"}</span>
        {label}
      </button>
    ) : (
      <div className={headingClass} title={`debug: ${sectionTitles[name]}`}>
        <span className="w-2" />
        {label}
      </div>
    );
  /** A row per value, in metres unless `unit` says, written straight into `values` */
  const fields = (values: Record<string, number>, scope: string, titleOf: (key: string) => string, unit = "m") =>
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
          <span className={labelClass}>{unit}</span>
        </span>
      </Fragment>
    ));
  const tune = s.tune[s.kind];
  const orElse = s.orElse[s.kind] ?? "none";
  const elseTune = orElse === "none" ? {} : s.tune[orElse];
  const hasElse = s.kind !== "stand";
  const hasTune = Object.keys(tune).length + Object.keys(elseTune).length > 0;
  const hasReturns = s.back !== "stay";
  const ruleRows = rules.list();
  return (
    <div className={rootClass}>
      <div className={cn(boxClass, generalClass)}>
        <div className={sectionClass}>
          {heading("tune", "make way", hasTune)}
          <div className={gridClass}>
            <span className={labelClass} title={kindTitle}>
              kind
            </span>
            <Picker
              value={s.kind}
              options={kinds}
              title={kindTitle}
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
                <span className={labelClass} title={`debug: what ${s.kind} tries when it finds no room`}>
                  else
                </span>
                <Picker
                  value={orElse}
                  options={["none" as const, ...elses.filter((k) => k !== s.kind)]}
                  title={`debug: what ${s.kind} tries when it finds no room`}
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
          {heading("returns", "go back", hasReturns)}
          <div className={gridClass}>
            <span className={labelClass} title={backTitle}>
              to
            </span>
            <Picker
              value={s.back}
              options={backs}
              title={backTitle}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(back) => {
                s.back = back;
                touch();
              }}
            />
            {hasReturns && s.open.returns && fields(s.returns, "back", (key) => returnTitles[key])}
          </div>
        </div>

        <div className={sectionClass}>
          {heading("brush", "brushed", s.brush === "turn")}
          <div className={gridClass}>
            <span className={labelClass} title={brushTitle}>
              then
            </span>
            <Picker
              value={s.brush}
              options={brushes}
              title={brushTitle}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(brush) => {
                s.brush = brush;
                touch();
              }}
            />
            {s.brush === "turn" &&
              s.open.brush &&
              fields(
                s.brushTurn,
                "brush",
                () => "debug: the most they turn towards side-on, in radians: π/4 is 45°",
                "rad",
              )}
          </div>
        </div>

        <div className={sectionClass}>
          {heading("bend", "bend", s.bend === "corner")}
          <div className={gridClass}>
            <span className={labelClass} title={bendTitle}>
              walker
            </span>
            <Picker
              value={s.bend}
              options={bends}
              title={bendTitle}
              className={pickerClass}
              popupClassName={pickerPopupClass}
              onChange={(bend) => {
                s.bend = bend;
                touch();
              }}
            />
            {s.bend === "corner" && s.open.bend && fields(s.bendTune, "bend", (key) => bendTitles[key])}
          </div>
        </div>

        <label
          className={chainClass}
          title="debug: npcs stepping aside or going back look too, so one's step may set others off"
        >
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
          {heading("rules", `per npc in ${w.mapKey}`, true)}
          {s.open.rules && (
            <div className={gridClass}>
              {ruleRows.map(({ npcKey, text, spawned }) => (
                <Fragment key={npcKey}>
                  <span
                    className={cn(ruleClass, spawned === false && "opacity-50")}
                    title={`debug: sidestep for:${npcKey}`}
                  >
                    {npcKey} <span className={labelClass}>{text}</span>
                  </span>
                  <button
                    type="button"
                    className={removeClass}
                    title={`debug: remove ${npcKey}'s rule`}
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
  returns?: Partial<SidestepReturns>;
  brushTurn?: Partial<SidestepDebugState["brushTurn"]>;
  bendTune?: Partial<SidestepDebugState["bendTune"]>;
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
  returns: SidestepReturns;
  /** Which sections of fields are open */
  open: SidestepOpen;
  /** Npcs stepping aside or going back look too, as walkers: crowds may chain */
  chain: boolean;
  /** Npcs stood a while in a room with `auto-exit` walk out of it */
  leave: boolean;
  /** What an idle npc a walker's arm brushes does, unless making way */
  brush: SidestepBrush;
  /** `angle`: the most they turn towards side-on, in radians */
  brushTurn: { angle: number };
  /** Whether a walker bends round an idle npc on their way, rather than it stepping aside */
  bend: SidestepBend;
  /** In metres: idle npcs within `ahead`, cleared by `pass` beyond both bodies, adding at most `longer` */
  bendTune: { ahead: number; pass: number; longer: number };
};

/** The item's sections of fields: the kind's tuning, when they go back, and per-npc rules */
export type SidestepOpen = { tune: boolean; returns: boolean; rules: boolean; brush: boolean; bend: boolean };

/** A kind's fallback */
export type SidestepElse = Exclude<WW.SidestepYield, "stand">;

/** Metres their walker must be from the spot before they go back: `clear`, else `idle` once the walker has stopped */
export type SidestepReturns = { clear: number; idle: number };

/** A walker coming at an idle npc: bends via one corner round them, else nothing */
export type SidestepBend = "none" | "corner";

/** Brushed by a walker's arm: turn side-on to their way, or nothing */
export type SidestepBrush = "none" | "turn";

/** Once the walker has gone: back to where their latest step began, to where they stood before the first, or stay */
export type SidestepBack = "last" | "home" | "stay";

const kindTitle =
  "debug: how an idle npc makes way for a walker coming at them. aside: to a clear spot, else across. " +
  "turn: a half-step, side-on. shuffle: a short step across, keeping their facing. " +
  "back: on along a narrow way to where it widens. wall: to a wall, facing out. " +
  "doorway: through an open door of their room. stand: nothing";
const backTitle =
  "debug: once the walker has gone: back to where their latest step began (last), " +
  "to where they stood before the first (home), or not at all (stay)";
const brushTitle =
  "debug: when a walker's arm brushes an idle npc not stepping aside: turn towards side-on to their way (turn), or nothing";
const bendTitle =
  "debug: a walker coming at an idle npc on their way bends round them via one corner (corner), " +
  "so they need not step aside, or doesn't (none)";

/** What each section is for, for its heading's tooltip */
const sectionTitles: Record<keyof SidestepOpen, string> = {
  tune: "how an idle npc makes way for a walker coming at them, and its limits",
  returns: "where they go once the walker has gone, and when",
  brush: "what an idle npc does when a walker's arm brushes them",
  bend: "whether a walker bends round an idle npc rather than it stepping aside",
  rules: "each npc's own choices over these, set by sidestep for:{npc}",
};

/** Each kind's tuning, as its tooltip says it */
const tuneTitles: Partial<Record<WW.SidestepYield, Record<string, string>>> = {
  aside: {
    by: "how far they step across, if no clear spot, in metres",
    detour: "the most a route to a spot may add to the straight line, in metres",
  },
  turn: { by: "how far their half-step goes, in metres" },
  shuffle: { by: "how far they shuffle across, in metres" },
  back: {
    narrow: "they back away only where the way is narrower than this, in metres",
    max: "the furthest they back along it, looking for where it widens, in metres",
  },
  wall: { reach: "how far they look for a wall to step to, in metres" },
  doorway: {
    reach: "how far they look for an open door of their room, in metres",
    through: "how far past the doorway they step, in metres",
  },
};
const tuneTitle = (kind: WW.SidestepYield, key: string) => `debug: ${kind}: ${tuneTitles[kind]?.[key] ?? key}`;

const bendTitles: Record<string, string> = {
  ahead: "debug: idle npcs on a walker's way within this are bent round, in metres",
  pass: "debug: the corner clears both bodies by this, in metres",
  longer: "debug: the most the corner may add to the walker's way, in metres",
};

const returnTitles: Record<string, string> = {
  clear: "debug: back once their walker is this far from the spot, in metres",
  idle: "debug: or once their walker has stopped this far from it, in metres",
};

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
