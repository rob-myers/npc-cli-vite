import { cn, tw } from "@npc-cli/util";
import { Picker } from "@npc-cli/util/picker";
import { Fragment, useEffect, useState } from "react";
import {
  boxClass,
  gridClass,
  headingClass,
  labelClass,
  pickerClass,
  pickerPopupClass,
  rootClass,
  sectionClass,
} from "./pane-class";

/** Dodgem's SkipNet pane: who heeds those close ahead, and who has which box */
export function DodgemDebug({ w, heeders, setHeed, boxes }: Props) {
  const [, setTick] = useState(0);
  // boxes come and go as npcs move: a cheap redraw, as React never hears of them
  useEffect(() => {
    const id = setInterval(() => setTick((n) => n + 1), refreshMs);
    return () => clearInterval(id);
  }, []);
  /** Redraws, and gives the keys back to the World */
  const touch = () => {
    setTick((n) => n + 1);
    w.view.focus();
  };
  const rows = heeders();
  const unlisted = Object.keys(w.n)
    .filter((npcKey) => rows.every((row) => row.npcKey !== npcKey))
    .sort();
  const boxed = boxes();

  return (
    <div className={rootClass}>
      <div className={cn(boxClass, "bg-mac-text/[0.07]")}>
        <div className={sectionClass}>
          <div className={headingClass} title={`debug: ${heedTitle}`}>
            <span className="w-2" />
            heed
          </div>
          <div className={gridClass}>
            {rows.map(({ npcKey, heeds, own, spawned }) => (
              <Fragment key={npcKey}>
                <label
                  className={cn(rowClass, spawned === false && "opacity-50")}
                  title={`debug: ${npcKey} ${heeds ? "walks round" : "ignores"} those close ahead${own ? "" : ", by default"}`}
                >
                  <input
                    type="checkbox"
                    checked={heeds}
                    className={checkClass}
                    onChange={(e) => {
                      setHeed(npcKey, e.target.checked);
                      touch();
                    }}
                  />
                  {npcKey}
                  {!own && <span className={labelClass}>default</span>}
                </label>
                {own ? (
                  <button
                    type="button"
                    className={removeClass}
                    title={`debug: ${npcKey} back to the default`}
                    onClick={() => {
                      setHeed(npcKey, null);
                      touch();
                    }}
                  >
                    ×
                  </button>
                ) : (
                  <span />
                )}
              </Fragment>
            ))}
            {unlisted.length > 0 && (
              <Picker
                value={addKey}
                options={[{ value: addKey, label: "add…" }, ...unlisted]}
                title="debug: another npc who heeds"
                className={cn(pickerClass, "col-span-2 justify-self-start")}
                popupClassName={pickerPopupClass}
                onChange={(npcKey) => {
                  if (npcKey === addKey) return;
                  setHeed(npcKey, true);
                  touch();
                }}
              />
            )}
          </div>
        </div>
      </div>
      <div className={boxClass}>
        <div className={sectionClass}>
          <div className={headingClass} title={`debug: ${boxesTitle}`}>
            <span className="w-2" />
            boxes
          </div>
          <div className={gridClass}>
            {boxed.length === 0 && <span className={labelClass}>none</span>}
            {boxed.map(({ npcKey, boxes }) => (
              <Fragment key={npcKey}>
                <span>{npcKey}</span>
                <span className={cn(labelClass, "justify-self-end")}>{boxes.join(", ")}</span>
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
  /** Who heeds or has a setting of their own: the player, unless set otherwise, and whom `dodgem heed` names */
  heeders(): { npcKey: string; heeds: boolean; own: boolean; spawned: boolean }[];
  /** Whether `npcKey` heeds, else `null` for the default */
  setHeed(npcKey: string, heeds: null | boolean): void;
  /** Each npc with a box, and its kinds */
  boxes(): { npcKey: string; boxes: string[] }[];
};

const heedTitle = "who walks round those close ahead: by default the player alone";
const boxesTitle = "who has a box in front, by kind: upright (leaners), passer (half crouchers), heed";
const addKey = "";
const refreshMs = 500;

const rowClass = tw("flex min-w-0 items-center gap-1.5 cursor-pointer");
const checkClass = tw("cursor-pointer accent-mac-select");
const removeClass = tw("justify-self-end cursor-pointer px-1 text-mac-muted hover:text-mac-text");
