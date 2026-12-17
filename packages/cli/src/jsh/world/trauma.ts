import { listOf } from "@npc-cli/util/legacy/generic";
import { ansi } from "../../shell/const";
import { sharedFolder } from "../../shell/session";
import { powerOption } from "./power";
import { heading, table } from "./sidestep-lookout";

/**
 * How a shot hurts whom: sets `w.guns.decide` from a rule table, who by where, and gets up anyone sat or lain it leaves alive.
 * ```sh
 * trauma off
 * trauma log
 * trauma reset
 * trauma soldier.head:hit
 * ```
 * see `docs/combat.md`.
 */
export async function* trauma(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  const [cmd] = args;
  powerOption(ct, traumaKey, "enable trauma: how shots hurt whom", trauma, () => w.e.keyedListener.has(traumaKey));
  if (cmd === "off") return void stop(w);
  if (cmd === "log") return yield* log(w);
  if (cmd === "reset") [tally.since, tally.counts, tally.gotUp] = [w.gameTime.now(), new Map(), 0];
  setSettings(api.jsArg(cmd === "on" || cmd === "reset" ? args.slice(1) : args) as Record<string, unknown>);
  start(w);
}

/** Decides each shot, and listens for those to get up */
function start(w: JshCli.WorldState) {
  if (tally.since === 0) tally.since = w.gameTime.now(); // counted from its first start
  w.guns.riseOnHit = settings.getUp; // sat, they spring off as it lands
  w.guns.decide = function traumaDecide({ npcKey, part }) {
    const who = whoOf(w, npcKey);
    const outcome = settings.rules[who][part === "head" ? "head" : "body"];
    const key = `${who} ${outcome}`;
    tally.counts.set(key, (tally.counts.get(key) ?? 0) + 1);
    return outcome;
  };
  w.e.addKeyedListener(traumaKey, (e, w) => {
    if (e.key !== "npc-shot" || settings.getUp === false || survives.includes(e.outcome) === false) return;
    const npc = w.n[e.npcKey];
    // the lain alone: the sat spring off or stay (`riseOnHit`)
    if (npc === undefined || e.npcKey === w.player.key || npc.anim.posture !== "lie") return;
    w.e.after(getUpSecs, () => {
      if (npc.anim.dead === true || npc.anim.posture !== "lie" || w.n[npc.key] !== npc) return;
      tally.gotUp++;
      void w.e.getUp(npc.key).catch(() => {});
    });
  });
  w.hud?.update();
}

/** The debug badge decides again. Its decider is known by name, which survives a hot reload */
function stop(w: JshCli.WorldState) {
  w.e.keyedListener.delete(traumaKey);
  if (w.guns.decide?.name === "traumaDecide") w.guns.decide = null;
  w.guns.riseOnHit = false;
  w.hud?.update();
}

/** Tables its rules, and what it decided since the last reset */
function* log(w: JshCli.WorldState): Generator<string> {
  const on = w.e.keyedListener.has(traumaKey);
  yield `${heading("rules")} ${ansi.Grey}${on ? "on" : "off"}, soldiers ${settings.soldiers.join(", ")}, getUp ${settings.getUp}${ansi.Reset}`;
  yield* table(
    ["who", "head", "body"],
    whos.map((who) => [who, settings.rules[who].head, settings.rules[who].body]),
  );
  const secs = (w.gameTime.now() - tally.since).toFixed(1);
  yield `${heading("decided")} ${ansi.Grey}over ${secs}s of game time, since the last reset${ansi.Reset}`;
  yield* table(
    ["who", "outcome", "times"],
    [...tally.counts].map(([key, times]) => [...key.split(" "), times]),
  );
  yield `${heading("got up")} ${tally.gotUp}`;
}

/** An SCP by its skin, a soldier by their skin's `prefix`, else a civilian */
function whoOf(w: JshCli.WorldState, npcKey: string): Who {
  const skinKey = w.n[npcKey]?.skinKey ?? "";
  const prefix = String(w.npc.getSkinMeta(skinKey).prefix ?? "");
  if (skinKey.startsWith("scp-") || prefix === "scp") return "scp";
  return settings.soldiers.includes(prefix) ? "soldier" : "civilian";
}

/** Its settings at `/shared/trauma`, so a hot reload or a page reload keeps them: else the defaults */
function settingsOf(): TraumaSettings {
  const saved = sharedFolder.trauma as undefined | Partial<TraumaSettings>;
  const out: TraumaSettings = {
    rules: Object.fromEntries(
      whos.map((who) => [who, { ...defaults.rules[who], ...saved?.rules?.[who] }]),
    ) as TraumaSettings["rules"],
    soldiers: saved?.soldiers ?? [...defaults.soldiers],
    getUp: saved?.getUp ?? defaults.getUp,
  };
  sharedFolder.trauma = out;
  return out;
}

/** Sets settings from jsh's `key:value`s, e.g. `soldier.head:hit soldiers:mtf,chaos getUp:false`. Only its own keys */
function setSettings(picks: Record<string, unknown>) {
  for (const [key, value] of Object.entries(picks)) {
    const [who, where] = key.split(".") as [Who, Where];
    if (whos.includes(who) && wheres.includes(where) && outcomes.includes(value as never))
      settings.rules[who][where] = value as JshCli.ShotOutcome;
    else if (key === "soldiers") settings.soldiers = listOf(value);
    else if (key === "getUp" && typeof value === "boolean") settings.getUp = value;
    else {
      const rules = whos.flatMap((who) => wheres.map((where) => `${who}.${where}:{${outcomes}}`));
      throw Error(`unknown setting: ${key}:${value}. Takes ${[...rules, "soldiers:", "getUp:"].join(" ")}`);
    }
  }
}

type Who = (typeof whos)[number];
type Where = (typeof wheres)[number];
type TraumaSettings = { rules: Record<Who, Record<Where, JshCli.ShotOutcome>>; soldiers: string[]; getUp: boolean };

const whos = ["scp", "soldier", "civilian"] as const;
const wheres = ["head", "body"] as const;
const outcomes: JshCli.ShotOutcome[] = ["hit", "wounded", "down", "ghost", "static", "armour", "kill"];
/** Outcomes that leave them alive and themselves, so up they get */
const survives: JshCli.ShotOutcome[] = ["hit", "wounded", "armour"];
const defaults: TraumaSettings = {
  rules: {
    scp: { head: "hit", body: "hit" },
    soldier: { head: "kill", body: "hit" },
    civilian: { head: "kill", body: "wounded" },
  },
  soldiers: ["mtf", "chaos"],
  getUp: true,
};
/** Game seconds after a shot that someone sat or lain gets up */
const getUpSecs = 0.5;
/** Its keyed listener, and its option's name */
const traumaKey = "trauma";

const settings = settingsOf();
/** What it decided since the last `trauma reset`, by who and outcome, and how many it got up */
const tally = { since: 0, counts: new Map<string, number>(), gotUp: 0 };
