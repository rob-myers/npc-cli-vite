import { shotOutcomes } from "@npc-cli/ui__world/const.env";
import { createElement } from "react";
import { ansi } from "../../shell/const";
import { sharedFolder } from "../../shell/session";
import { headSkinsOf, isCyborg, isHelmet, isRobot, isScp, prefixOf } from "./lib/skins";
import { powerOption } from "./power";
import { addProtocol, removeProtocol } from "./protocols";
import { settingError } from "./settings";
import { heading, table } from "./sidestep-lookout";
import { TraumaDebug, type TraumaSettings, type TraumaWhere as Where, type TraumaWho as Who } from "./trauma-debug";

/**
 * How a shot hurts whom: sets `w.guns.decide` from a rule table, who by where, and gets up anyone sat or lain it leaves alive.
 * ```sh
 * trauma off
 * trauma log
 * trauma reset
 * trauma soldier.head:hit civilian.helmet:hit
 * trauma rise:3
 * trauma kate:ghost
 * trauma kate:auto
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
  setSettings(api.jsArg(cmd === "on" || cmd === "reset" ? args.slice(1) : args) as Record<string, unknown>, w);
  start(w);
}

/** Decides each shot, and listens for those to get up */
function start(w: JshCli.WorldState) {
  if (tally.since === 0) tally.since = w.gameTime.now(); // counted from its first start
  apply(w);
  w.guns.decide = function traumaDecide({ npcKey, part, kind }) {
    const npc = w.n[npcKey];
    if (npc === undefined) return undefined;
    const own = settings.npcs[npcKey];
    const who = whoOf(w, npc);
    const outcome = own ?? outcomeOf(w, npc, who, part, energyGuns.includes(kind));
    const key = `${own === undefined ? who : npcKey} ${outcome}`;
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
  addProtocol(w, {
    key: "trauma",
    title: "what a shot does",
    reset: () => {
      Object.assign(settings, settingsFrom());
      apply(w);
      w.view.focus();
    },
    Component: () =>
      createElement(TraumaDebug, { w, s: settings, whos, wheres, outcomes: shotOutcomes, apply: () => apply(w) }),
  });
  w.hud?.update();
}

/** Puts its settings into the World */
function apply(w: JshCli.WorldState) {
  w.guns.riseOnHit = settings.getUp; // sat, they spring off as it lands
  w.guns.deckedSecs = settings.rise;
}

/** The debug badge decides again. Its decider is known by name, which survives a hot reload */
function stop(w: JshCli.WorldState) {
  w.e.keyedListener.delete(traumaKey);
  if (w.guns.decide?.name === "traumaDecide") w.guns.decide = null;
  w.guns.riseOnHit = false;
  removeProtocol(w, "trauma");
  w.hud?.update();
}

/** Tables its rules, and what it decided since the last reset */
function* log(w: JshCli.WorldState): Generator<string> {
  const on = w.e.keyedListener.has(traumaKey);
  const { getUp, rise } = settings;
  yield `${heading("rules")} ${ansi.Grey}${on ? "on" : "off"}, getUp ${getUp}, rise ${rise}s${ansi.Reset}`;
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
  const own = Object.entries(settings.npcs);
  if (own.length > 0) {
    yield `${heading("npcs")} ${ansi.Grey}whatever the rules${ansi.Reset}`;
    yield* table(["npc", "outcome"], own);
  }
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

/** `rules`' entries whose outcome is still one */
const validOf = (rules?: Partial<Record<string, string>>) =>
  Object.fromEntries(
    Object.entries(rules ?? {}).filter(([, outcome]) => shotOutcomes.includes(outcome as never)),
  ) as Record<string, JshCli.ShotOutcome>;
const isSoldier = (w: JshCli.WorldState, skinKey: string) => soldierPrefixes.includes(prefixOf(w, skinKey));
/** Whether skin `skinKey`'s helmet stops the shot: a robot's stops no energy */
const stopsShot = (w: JshCli.WorldState, skinKey: string, energy: boolean) =>
  isHelmet(w, skinKey) && !(energy && isRobot(w, skinKey));

/** Its settings at `/shared/trauma`, so a hot reload or a page reload keeps them: else the defaults */
function settingsOf(): TraumaSettings {
  const out = settingsFrom(sharedFolder.trauma as undefined | Partial<TraumaSettings>);
  sharedFolder.trauma = out;
  return out;
}

/** Those `saved`, else the defaults */
function settingsFrom(saved?: Partial<TraumaSettings>): TraumaSettings {
  return {
    rules: Object.fromEntries(
      // a saved outcome since renamed or dropped reverts to its default
      whos.map((who) => [who, { ...defaults.rules[who], ...validOf(saved?.rules?.[who]) }]),
    ) as TraumaSettings["rules"],
    npcs: validOf(saved?.npcs),
    getUp: saved?.getUp ?? defaults.getUp,
    rise: saved?.rise ?? defaults.rise,
  };
}

/** Sets settings from jsh's `key:value`s, e.g. `soldier.head:hit getUp:false rise:3 kate:ghost`. Only its own keys, and npcs' */
function setSettings(picks: Record<string, unknown>, w: JshCli.WorldState) {
  for (const [key, value] of Object.entries(picks)) {
    const [who, where] = key.split(".") as [Who, Where];
    if (whos.includes(who) && wheres.includes(where) && shotOutcomes.includes(value as never))
      settings.rules[who][where] = value as JshCli.ShotOutcome;
    else if (key === "getUp" && typeof value === "boolean") settings.getUp = value;
    else if (key === "rise" && typeof value === "number" && value >= 0) settings.rise = value;
    else if (key in settings.npcs && value === "auto") delete settings.npcs[key];
    else if (key in w.n && value === "auto")
      continue; // by the rules already
    else if (key in w.n && shotOutcomes.includes(value as never)) settings.npcs[key] = value as JshCli.ShotOutcome;
    else {
      const isRule = whos.includes(who) && wheres.includes(where);
      const more = { getUp: ["true", "false"], rise: "<seconds>" };
      throw settingError({
        key,
        value,
        commands: ["on", "off", "log", "reset"],
        takes:
          isRule || key in w.n
            ? { [key]: isRule ? shotOutcomes : [...shotOutcomes, "auto"] }
            : { "who.where": "<outcome>", "<npcKey>": "<outcome> | auto", ...more },
        parts: { who: whos, where: wheres, outcome: shotOutcomes },
      });
    }
  }
}

const whos: readonly Who[] = ["scp", "soldier", "civilian", "robot"];
const wheres: readonly Where[] = ["head", "helmet", "body"];
/** Outcomes that leave them alive and themselves, so up they get */
const survives: JshCli.ShotOutcome[] = ["hit", "wounded", "armour"];
const defaults: TraumaSettings = {
  rules: {
    scp: { head: "hit", helmet: "armour", body: "hit" },
    soldier: { head: "kill", helmet: "armour", body: "hit" },
    civilian: { head: "kill", helmet: "decked", body: "wounded" },
    /** Energy alone: else `armour` */
    robot: { head: "kill", helmet: "kill", body: "wounded" },
  },
  npcs: {},
  getUp: true,
  rise: 3,
};
/** Skin prefixes counted as soldiers */
const soldierPrefixes = ["mtf", "chaos"];
/** Gun kinds a robot does not shrug off, nor a robot's helmet */
const energyGuns = ["phaser", "lightning"];
/** Game seconds after a shot that someone sat or lain gets up */
const getUpSecs = 0.5;
/** Its keyed listener, and its option's name */
const traumaKey = "trauma";

const settings = settingsOf();
/** What it decided since the last `trauma reset`, by who and outcome, and how many it got up */
const tally = { since: 0, counts: new Map<string, number>(), gotUp: 0 };
