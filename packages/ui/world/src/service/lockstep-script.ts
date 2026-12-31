import { helper } from "./helper";
import { isLockstepInput, type LockstepRecording } from "./lockstep-store";

/**
 * A recording as jsh lines: its npcs spawned, then what was asked, `wSleep`s between.
 * It plays roughly alike. Only `lockstep play` is exact
 */
export function scriptOf({ hz, mapKey, start, stage, moves, acts }: LockstepRecording) {
  const npcs = stage?.npcs?.npcs ?? [];
  const skins = new Map(npcs.map(({ key, skinKey }) => [key, skinKey]));
  const spawnOf = (npcKey: string, at: string) =>
    ["spawn", npcKey, skins.has(npcKey) ? `as:${skins.get(npcKey)}` : [], `at:${at}`].flat().join(" ");
  const stood = start.map(({ npcKey, x, y, angle }) => `${spawnOf(npcKey, pointOf({ x, y }))} angle:${short(angle)}`);
  const seated = npcs.flatMap(({ key, decorKey }) =>
    decorKey === undefined ? [] : spawnOf(key, `$( w decor.byKey.${decorKey} )`),
  );
  const asked = [
    ...moves
      .filter(({ opts }) => isLockstepInput(opts))
      .map(({ step, opts }) => ({ step, line: `${moveLineOf(opts)} &` })),
    ...acts.map(({ step, npcKey, action }) => ({ step, line: actLineOf(npcKey, action) })),
  ].sort((a, b) => a.step - b.step);

  const lines = [`# on ${mapKey}, roughly`, ...stood, ...seated];
  let slept = 0;
  for (const { step, line } of asked) {
    const secs = short(step / hz - slept);
    if (secs > 0) {
      lines.push(`wSleep ${secs}`);
      slept += secs;
    }
    lines.push(line);
  }
  return lines.join("\n");
}

/** A move as the jsh line which asks it, e.g. `move rob to:[15.7,5] fast:true` */
export const moveLineOf = ({ npcKey, to, src: _src, auto: _auto, arrive: _arrive, ...flags }: JshCli.MoveOpts) =>
  `move ${npcKey} to:${pointOf(to)} ${argsOf(flags)}`.trimEnd();

/** A move's target as a jsh argument: its meta too if it is something to do, e.g. a seat */
function pointOf(to: JshCli.MoveOpts["to"]) {
  const { meta, x, y } = helper.parseGroundPoint(to);
  return typeof meta?.do === "string" ? quoted({ x, y, meta }) : `[${short(x)},${short(y)}]`;
}

/** An action as a jsh line: its own command if one does just that, else `w e.act` */
function actLineOf(npcKey: null | string, action: JshCli.NpcAction) {
  switch (action.type) {
    case "arm":
      if (action.on === false) return `lower ${npcKey}`;
      break;
    case "door": {
      const { op, gdKey, held, keyless } = action;
      if (op !== "open" && op !== "close") break;
      const hold = held === undefined ? "" : held ? " --hold" : " --release";
      return `${op}${hold} ${gdKey}${keyless === true || npcKey === null ? "" : ` npc:${npcKey}`}`;
    }
    case "infiniteAmmo":
      return `ammo ${action.on ? "infinite" : "finite"}`;
    case "look":
      // behind, as a turn is waited for
      if (action.at === null || action.hold !== undefined) return `${actCallOf(npcKey, action)} &`;
      return `look ${npcKey} ${argsOf({ at: action.at, rate: action.rate })} &`;
    case "pose":
      return `pose ${npcKey} as:${action.clip}`;
    case "psi":
      if (action.on !== undefined) return `psi ${action.on ? "" : "off "}${npcKey}`;
      break;
    case "reload":
    case "stow":
      return `${action.type} ${npcKey}`;
  }
  return actCallOf(npcKey, action);
}

const actCallOf = (npcKey: null | string, action: JshCli.NpcAction) => `w e.act ${npcKey} ${quoted(action)}`;

/** `key:value` of each, as jsh takes them */
export const argsOf = (opts: object) =>
  Object.entries(opts)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}:${typeof v === "string" && /^[\w.-]+$/.test(v) ? v : quoted(v)}`)
    .join(" ");

/** As JSON, numbers short, and single-quoted if the shell would read it otherwise */
function quoted(value: unknown) {
  const json = JSON.stringify(value, (_, v) => (typeof v === "number" ? short(v) : v));
  return /^[\w.-]+$/.test(json) ? json : `'${json.replaceAll("'", `'\\''`)}'`;
}

/** To two decimals, never `-0` */
const short = (x: number) => Number(x.toFixed(2)) + 0;
