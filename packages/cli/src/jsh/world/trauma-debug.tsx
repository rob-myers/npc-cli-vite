import { cn, tw } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { Fragment, useState } from "react";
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

/** Trauma's SkipNet pane: each rule's outcome, who counts as a soldier, energy guns, and what follows a shot */
export function TraumaDebug({ w, s, whos, wheres, outcomes, apply }: Props) {
  const [, setTick] = useState(0);
  /** Redraws, applies the settings, and gives the keys back to the World */
  const touch = () => {
    apply();
    setTick((n) => n + 1);
    w.view.focus();
  };
  /** A row editing a list, e.g. `mtf, chaos`, read by each shot */
  const list = (label: string, values: string[], title: string, set: (v: string[]) => void) => (
    <>
      <span className={labelClass} title={`debug: ${title}`}>
        {label}
      </span>
      <input
        type="text"
        defaultValue={values.join(", ")}
        aria-label={label}
        title={`debug: ${title}`}
        className={cn(inputClass, listClass)}
        onChange={(e) => set(e.target.value.split(/[\s,]+/).filter(Boolean))}
        onKeyDown={(e) => {
          e.stopPropagation(); // else wasd and the like reach the World
          if (e.key === "Enter") w.view.focus();
        }}
      />
    </>
  );

  return (
    <div className={rootClass}>
      <div className={cn(boxClass, "bg-mac-text/[0.07]")}>
        <div className={sectionClass}>
          <div className={headingClass} title={`debug: ${rulesTitle}`}>
            <span className="w-2" />
            rules
          </div>
          <div className={rulesClass}>
            <span />
            {wheres.map((where) => (
              <span key={where} className={labelClass} title={`debug: ${whereTitles[where]}`}>
                {where}
              </span>
            ))}
            {whos.map((who) => (
              <Fragment key={who}>
                <span className={cn(labelClass, "whitespace-nowrap")} title={`debug: ${whoTitles[who]}`}>
                  {who === "robot" ? "robot (energy)" : who}
                </span>
                {wheres.map((where) => (
                  <Picker
                    key={where}
                    value={s.rules[who][where]}
                    options={outcomes}
                    title={`debug: ${who} shot in the ${where}`}
                    className={cn(pickerClass, "justify-self-start")}
                    popupClassName={pickerPopupClass}
                    onChange={(v) => {
                      s.rules[who][where] = v;
                      touch();
                    }}
                  />
                ))}
              </Fragment>
            ))}
          </div>
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass}>
            <span className="w-2" />
            who and what
          </div>
          <div className={gridClass}>
            {list("soldiers", s.soldiers, "skin prefixes counted as soldiers", (v) => (s.soldiers = v))}
            {list("energy", s.energy, "gun kinds robots and their helmets do not shrug off", (v) => (s.energy = v))}
          </div>
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass}>
            <span className="w-2" />
            after a shot
          </div>
          <div className={gridClass}>
            <span className={labelClass} title={`debug: ${getUpTitle}`}>
              get up
            </span>
            <input
              type="checkbox"
              checked={s.getUp}
              aria-label="get up"
              title={`debug: ${getUpTitle}`}
              className={checkClass}
              onChange={(e) => {
                s.getUp = e.target.checked;
                touch();
              }}
            />
            <span className={labelClass} title={`debug: ${riseTitle}`}>
              rise
            </span>
            <span className="flex items-center gap-1 justify-self-end">
              <input
                type="number"
                step={0.5}
                min={0}
                defaultValue={s.rise}
                aria-label="rise"
                title={`debug: ${riseTitle}`}
                className={inputClass}
                onChange={(e) => {
                  const n = e.target.valueAsNumber;
                  if (!Number.isFinite(n) || n < 0) return;
                  s.rise = n;
                  apply();
                }}
                onKeyDown={(e) => {
                  e.stopPropagation(); // else wasd and the like reach the World
                  if (e.key === "Enter") w.view.focus();
                }}
              />
              <span className={labelClass}>s</span>
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

type Props = {
  w: JshCli.WorldState;
  s: TraumaSettings;
  whos: readonly TraumaWho[];
  wheres: readonly TraumaWhere[];
  outcomes: readonly JshCli.ShotOutcome[];
  /** Puts the settings into the World, e.g. the decked's `rise` */
  apply(): void;
};

/** What trauma's pane reads and sets, saved at `/shared/trauma` */
export type TraumaSettings = {
  rules: Record<TraumaWho, Record<TraumaWhere, JshCli.ShotOutcome>>;
  soldiers: string[];
  /** Gun kinds a robot does not shrug off, nor a robot's helmet */
  energy: string[];
  getUp: boolean;
  /** Game seconds the decked lie before getting up */
  rise: number;
};
export type TraumaWho = "scp" | "soldier" | "civilian" | "robot";
export type TraumaWhere = "head" | "helmet" | "body";

const rulesTitle = "each shot's outcome by who is shot and where";
const whoTitles: Record<TraumaWho, string> = {
  scp: "skins keyed scp-*",
  soldier: "skins of a soldier prefix, or a human with a robot's part",
  civilian: "anyone else",
  robot: "skins of prefix robot, shot by an energy gun: any other is armour",
};
const whereTitles: Record<TraumaWhere, string> = {
  head: "a headshot, with no helmet that stops it",
  helmet: "a headshot on a helmet that stops it",
  body: "anywhere else",
};
const getUpTitle = "sat, they spring off their seat as a shot lands. Lain, they get up after";
const riseTitle = "game seconds the decked lie before getting up";

const rulesClass = tw("grid grid-cols-[auto_repeat(3,auto)] items-center gap-x-2 gap-y-1 pl-3 mb-1");
const listClass = tw("w-40 text-left");
const checkClass = tw("justify-self-end cursor-pointer accent-mac-select");
