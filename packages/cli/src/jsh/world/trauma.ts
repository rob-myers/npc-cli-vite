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
 * trauma soldier.head:hit civilian.helmet:hit
 * trauma energy:phaser,lightning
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
  w.guns.decide = function traumaDecide({ npcKey, part, kind }) {
    const npc = w.n[npcKey];
    if (npc === undefined) return undefined;
    const who = whoOf(w, npc);
    const outcome = outcomeOf(w, npc, who, part, settings.energy.includes(kind));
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
  const { soldiers, energy, getUp } = settings;
  yield `${heading("rules")} ${ansi.Grey}${on ? "on" : "off"}, soldiers ${soldiers}, energy ${energy}, getUp ${getUp}${ansi.Reset}`;
  const rowOf = (who: Who, label: string = who) => [label, ...wheres.map((where) => settings.rules[who][where])];
  yield* table(
    ["who", ...wheres],
    // a robot's rules are for energy guns alone: any other shot is armour
    whos.flatMap((who) =>
      who === "robot"
        ? [rowOf(who, "robot (energy)"), ["robot (kinetic)", ...wheres.map(() => "armour")]]
        : [rowOf(who)],
    ),
  );
  const secs = (w.gameTime.now() - tally.since).toFixed(1);
  yield `${heading("decided")} ${ansi.Grey}over ${secs}s of game time, since the last reset${ansi.Reset}`;
  yield* table(
    ["who", "outcome", "times"],
    [...tally.counts].map(([key, times]) => [...key.split(" "), times]),
  );
  yield `${heading("got up")} ${tally.gotUp}`;
}

/** Their rule's outcome. A robot shrugs off all but energy */
function outcomeOf(w: JshCli.WorldState, npc: JshCli.Npc, who: Who, part: null | string, energy: boolean) {
  return who === "robot" && !energy ? "armour" : settings.rules[who][whereOf(w, npc, part, energy)];
}

/** By their own skin, so an android is a robot. A cyborg is a soldier */
function whoOf(w: JshCli.WorldState, npc: JshCli.Npc): Who {
  const skinKey = npc.skinKey ?? "";
  if (isScp(w, skinKey)) return "scp";
  if (isRobot(w, skinKey)) return "robot";
  return isSoldier(w, skinKey) || isCyborg(w, npc) ? "soldier" : "civilian";
}

/** A headshot on a helmet that stops this gun, else on their head */
function whereOf(w: JshCli.WorldState, npc: JshCli.Npc, part: null | string, energy: boolean): Where {
  if (part !== "head") return "body";
  return headSkinsOf(npc).some((skinKey) => stopsShot(w, skinKey, energy)) ? "helmet" : "head";
}

/** The skins their head and its overlay show, after any remap */
function headSkinsOf(npc: JshCli.Npc) {
  return (["base", "overlay"] as const).map(
    (layer) =>
      npc.skinPatches.findLast((p) => p.part === "all" || (p.part === "head" && p.layer === layer))?.skinKey ??
      npc.skinKey ??
      "",
  );
}

/** A human with any robot part remapped onto them */
const isCyborg = (w: JshCli.WorldState, npc: JshCli.Npc) => npc.skinPatches.some((p) => isRobot(w, p.skinKey));
const isHelmet = (w: JshCli.WorldState, skinKey: string) => w.npc.getSkinMeta(skinKey).helmet === true;
const isRobot = (w: JshCli.WorldState, skinKey: string) => prefixOf(w, skinKey) === "robot";
const isScp = (w: JshCli.WorldState, skinKey: string) => skinKey.startsWith("scp-") || prefixOf(w, skinKey) === "scp";
const isSoldier = (w: JshCli.WorldState, skinKey: string) => settings.soldiers.includes(prefixOf(w, skinKey));
const prefixOf = (w: JshCli.WorldState, skinKey: string) => String(w.npc.getSkinMeta(skinKey).prefix ?? "");
/** Whether skin `skinKey`'s helmet stops the shot: a robot's stops no energy */
const stopsShot = (w: JshCli.WorldState, skinKey: string, energy: boolean) =>
  isHelmet(w, skinKey) && !(energy && isRobot(w, skinKey));

/** Its settings at `/shared/trauma`, so a hot reload or a page reload keeps them: else the defaults */
function settingsOf(): TraumaSettings {
  const saved = sharedFolder.trauma as undefined | Partial<TraumaSettings>;
  const out: TraumaSettings = {
    rules: Object.fromEntries(
      whos.map((who) => [who, { ...defaults.rules[who], ...saved?.rules?.[who] }]),
    ) as TraumaSettings["rules"],
    soldiers: saved?.soldiers ?? [...defaults.soldiers],
    energy: saved?.energy ?? [...defaults.energy],
    getUp: saved?.getUp ?? defaults.getUp,
  };
  sharedFolder.trauma = out;
  return out;
}

/** Sets settings from jsh's `key:value`s, e.g. `soldier.head:hit soldiers:mtf,chaos energy:phaser getUp:false`. Only its own keys */
function setSettings(picks: Record<string, unknown>) {
  for (const [key, value] of Object.entries(picks)) {
    const [who, where] = key.split(".") as [Who, Where];
    if (whos.includes(who) && wheres.includes(where) && outcomes.includes(value as never))
      settings.rules[who][where] = value as JshCli.ShotOutcome;
    else if (key === "soldiers") settings.soldiers = listOf(value);
    else if (key === "energy") settings.energy = listOf(value);
    else if (key === "getUp" && typeof value === "boolean") settings.getUp = value;
    else {
      const rules = whos.flatMap((who) => wheres.map((where) => `${who}.${where}:{${outcomes}}`));
      throw Error(`unknown setting: ${key}:${value}. Takes ${[...rules, "soldiers:", "energy:", "getUp:"].join(" ")}`);
    }
  }
}

type Who = (typeof whos)[number];
type Where = (typeof wheres)[number];
type TraumaSettings = {
  rules: Record<Who, Record<Where, JshCli.ShotOutcome>>;
  soldiers: string[];
  /** Gun kinds a robot does not shrug off, nor a robot's helmet */
  energy: string[];
  getUp: boolean;
};

const whos = ["scp", "soldier", "civilian", "robot"] as const;
const wheres = ["head", "helmet", "body"] as const;
const outcomes: JshCli.ShotOutcome[] = ["hit", "wounded", "down", "ghost", "static", "armour", "kill"];
/** Outcomes that leave them alive and themselves, so up they get */
const survives: JshCli.ShotOutcome[] = ["hit", "wounded", "armour"];
const defaults: TraumaSettings = {
  rules: {
    scp: { head: "hit", helmet: "armour", body: "hit" },
    soldier: { head: "kill", helmet: "armour", body: "hit" },
    civilian: { head: "kill", helmet: "armour", body: "wounded" },
    /** Energy alone: else `armour` */
    robot: { head: "kill", helmet: "kill", body: "wounded" },
  },
  soldiers: ["mtf", "chaos"],
  energy: ["phaser", "lightning"],
  getUp: true,
};
/** Game seconds after a shot that someone sat or lain gets up */
const getUpSecs = 0.5;
/** Its keyed listener, and its option's name */
const traumaKey = "trauma";

const settings = settingsOf();
/** What it decided since the last `trauma reset`, by who and outcome, and how many it got up */
const tally = { since: 0, counts: new Map<string, number>(), gotUp: 0 };
