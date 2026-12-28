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

/** Trauma's SkipNet pane: each rule's outcome, and what follows a shot */
export function TraumaDebug({ w, s, whos, wheres, outcomes, apply }: Props) {
  const [, setTick] = useState(0);
  /** Redraws, applies the settings, and gives the keys back to the World */
  const touch = () => {
    apply();
    setTick((n) => n + 1);
    w.view.focus();
  };
  return (
    <div className={rootClass}>
      <div className={cn(boxClass, "bg-mac-text/[0.07]")}>
        <div className={sectionClass}>
          <div className={headingClass} title={rulesTitle}>
            <span className="w-2" />
            rules
          </div>
          <div className={rulesClass}>
            <span className="@max-[17rem]:hidden" />
            {wheres.map((where) => (
              <span key={where} className={labelClass} title={whereTitles[where]}>
                {where}
              </span>
            ))}
            {whos.map((who) => (
              <Fragment key={who}>
                <span className={cn(labelClass, "whitespace-nowrap @max-[17rem]:col-span-3")} title={whoTitles[who]}>
                  {who === "robot" ? "robot (energy)" : who}
                </span>
                {wheres.map((where) => (
                  <Picker
                    key={where}
                    value={s.rules[who][where]}
                    options={outcomes}
                    title={`${who}, ${where}`}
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
            after a shot
          </div>
          <div className={gridClass}>
            <span className={labelClass} title={getUpTitle}>
              get up
            </span>
            <input
              type="checkbox"
              checked={s.getUp}
              aria-label="get up"
              title={getUpTitle}
              className={checkClass}
              onChange={(e) => {
                s.getUp = e.target.checked;
                touch();
              }}
            />
            <span className={labelClass} title={riseTitle}>
              rise
            </span>
            <span className="flex items-center gap-1 justify-self-end">
              <input
                type="number"
                step={0.5}
                min={0}
                defaultValue={s.rise}
                aria-label="rise"
                title={riseTitle}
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
  getUp: boolean;
  /** Game seconds the decked lie before getting up */
  rise: number;
};
export type TraumaWho = "scp" | "soldier" | "civilian" | "robot";
export type TraumaWhere = "head" | "helmet" | "body";

const rulesTitle = "outcome by who and where";
const whoTitles: Record<TraumaWho, string> = {
  scp: "scp-* skins",
  soldier: "soldier skins, or part robot",
  civilian: "anyone else",
  robot: "other guns glance off",
};
const whereTitles: Record<TraumaWhere, string> = {
  head: "no helmet, or one pierced",
  helmet: "stopped by a helmet",
  body: "anywhere else",
};
const getUpTitle = "leave a seat or bed when shot";
const riseTitle = "seconds decked";

/** Narrow, each who is a line above its outcomes */
const rulesClass = tw(
  "grid grid-cols-[auto_repeat(3,auto)] items-center gap-x-2 gap-y-1 pl-3 mb-1 @max-[17rem]:grid-cols-[repeat(3,auto)] @max-[17rem]:pl-0",
);
const checkClass = tw("justify-self-end cursor-pointer accent-mac-select");
