import { heedConfig, poseConfig } from "@npc-cli/ui__world/const.npc";
import { listOf } from "@npc-cli/util/legacy/generic";
import { createElement } from "react";
import { sharedFolder } from "../../shell/session";
import { DodgemDebug } from "./dodgem-debug";
import { powerOption } from "./power";
import { dodgemRules, tracked } from "./pred";
import { addProtocol, removeProtocol } from "./protocols";
import { leanOut } from "./redirect";
import { settingError } from "./settings";
import { liveFn } from "./shared.service";

/**
 * Npcs dodge others close in front of them, seen in boxes the physics worker looks in — see `docs/dodgem.md`.
 * Leaners draw up, half crouchers crouch full, and those who heed walk round them: by default the player alone.
 * Off, none of them do
 *
 * ```sh
 * dodgem
 * dodgem off
 * dodgem list
 * dodgem heed enable:rob,kate
 * dodgem heed disable:rob
 * dodgem heed reset
 * ```
 */
export async function* dodgem(ct: JshCli.RunArg) {
  const { api, args, w } = ct;
  powerOption(ct, "dodgem", "enable dodging", dodgem, () => w.e.keyedTick.has(dodgemKey));
  const opts = api.jsArg(args) as Record<string, unknown>;
  const unknown = Object.entries(opts).find(([key]) => dodgemWords.includes(key) === false);
  if (unknown !== undefined) {
    const [key, value] = unknown;
    const takes = { "heed enable": "<npcKeys>", "heed disable": "<npcKeys>" };
    throw settingError({ key, value, commands: ["on", "off", "list", "heed reset"], takes });
  }
  if (opts.off === true) return off(w);
  if (opts.list === true) return yield* listed(w);
  if (opts.heed === true) {
    if (opts.reset === true) resetHeed(w);
    for (const npcKey of listOf(opts.enable)) setHeed(w.npc.get(npcKey).key, true);
    for (const npcKey of listOf(opts.disable)) setHeed(w.npc.get(npcKey).key, false);
    heeding.clear();
    if (w.e.keyedTick.has(dodgemKey)) syncBoxes(w); // at once, so it shows paused too
    return;
  }
  w.e.addKeyedTick(dodgemKey, live.tick);
  w.e.keyedStep.set(dodgemKey, live.step);
  placeFrontSensors(w);
  w.e.addKeyedListener(dodgemKey, live.listener);
  addProtocol(w, {
    key: "dodgem",
    title: "walking round those ahead",
    reset: () => {
      resetHeed(w);
      w.view.focus();
    },
    Component: () =>
      createElement(DodgemDebug, {
        w,
        heeders: () => heedRows(w),
        setHeed: (npcKey: string, heeds: null | boolean) => {
          setHeed(npcKey, heeds);
          if (w.e.keyedTick.has(dodgemKey)) syncBoxes(w); // at once, as `dodgem heed` does
        },
        boxes: () => [...listed(w)],
      }),
  });
  w.hud?.update();
}

/** A wasd step `to` turned past whom `npc` heeds, else `null`: unturned, or they heed no one. For jsh `move` (`w.e.keyedStep`) */
function step(w: JshCli.WorldState, npc: JshCli.Npc, to: Geom.VectJson) {
  if (!heeds(w, npc)) return null;
  const heeded = heededOf(w, npc, to);
  if (heeded === null) return null;
  // a turn into a wall, e.g. in a doorway, passes them the other way, else is not taken
  for (const side of [heeded.side, -heeded.side as 1 | -1]) {
    const at = turned(npc, heeded.other, to, side);
    const slid = at === null ? null : npc.getSlideResult({ x: at.x - npc.position.x, y: at.y - npc.position.z });
    if (at === null || slid === null) return null;
    if (slid.success && npc.distanceTo(slid.groundPoint) >= heedConfig.slideShare * npc.distanceTo(at)) {
      heeding.set(npc.key, { npcKey: heeded.other.key, side });
      return slid.groundPoint;
    }
  }
  return null;
}

/** Each tick: who has which box, and what each does for someone in it */
function tick(w: JshCli.WorldState) {
  if (w.client === true) return;
  const now = w.gameTime.now();
  for (const [npcKey, kinds] of syncBoxes(w)) {
    const npc = w.n[npcKey];
    if (npc === undefined) continue;
    if (npc.leans !== null && w.npc.whoStandsInBox(npc, "upright") !== undefined)
      npc.leans.until = now + poseConfig.holdSecs;
    if (kinds & bit.passer && w.npc.whoStandsInBox(npc, "passer") !== undefined) w.npc.lowerFor(npc);
    if (kinds & bit.heed) heedWalk(w, npc);
  }
}

/** Sets who has which box, a bit per kind (`w.npc.boxes`), and gives them: each tick, and at once as heed changes */
function syncBoxes(w: JshCli.WorldState) {
  const [{ boxes }, rules, { leaners, crouchers }] = [w.npc, dodgemRules.get(), tracked.get(w)];
  const dodgers = new Set([...leaners, ...crouchers, ...heeders(w, rules)]);
  for (const npcKey of boxes.keys()) if (!dodgers.has(npcKey)) boxes.delete(npcKey);
  for (const npcKey of dodgers) {
    const npc = w.n[npcKey];
    if (npc === undefined) continue;
    const kinds =
      (npc.leans !== null ? bit.upright : 0) |
      (npc.anim.crouchLevel === 1 || w.npc.loweredFor.has(npc.key) ? bit.passer : 0) |
      (heeds(w, npc, rules) ? bit.heed : 0);
    if (kinds === 0) boxes.delete(npc.key);
    else if (boxes.get(npc.key) !== kinds) boxes.set(npc.key, kinds);
  }
  return boxes;
}

/** A sensor before each toilet someone sits at. Old ones go, e.g. a toilet moved */
function placeFrontSensors(w: JshCli.WorldState) {
  w.decor.remove(...Object.keys(w.decor.byKey).filter((key) => key.endsWith(sensorSuffix)));
  inFrontSensor.clear();
  for (const [decorKey, npcKey] of Object.entries(w.npc.doableToNpc)) if (npcKey != null) placeFrontSensor(w, decorKey);
}

/** Before toilet `decorKey`, a sensor: a runtime decor rect, never saved, whose collider is static */
function placeFrontSensor(w: JshCli.WorldState, decorKey: string) {
  const d = w.decor.byKey[decorKey];
  if (d?.type !== "point" || d.meta.idle !== "sit_toilet" || typeof d.meta.orient !== "number") return;
  const { from, to, side } = frontSensorBox;
  const ry = -(d.meta.orient + 90) * (Math.PI / 180); // their facing, as `spawn` sets it: ahead is `-z`
  const [front, dir] = [
    { x: -Math.sin(ry), y: -Math.cos(ry) },
    { x: -Math.cos(ry), y: Math.sin(ry) },
  ];
  inFrontSensor.set(d.key, new Set());
  w.decor.create({
    type: "rect",
    key: `${d.key}${sensorSuffix}`,
    x: d.x + front.x * from - dir.x * side,
    y: d.y + front.y * from - dir.y * side,
    width: 2 * side,
    height: to - from,
    angle: Math.atan2(dir.y, dir.x),
    meta: { collider: true, frontOf: d.key, noPersist: true, shown: false },
  });
}

/** Removes each sensor whose toilet no one sits at, e.g. got up or removed */
function dropFrontSensors(w: JshCli.WorldState) {
  for (const toilet of inFrontSensor.keys()) {
    if (w.n[w.npc.doableToNpc[toilet] ?? ""] !== undefined) continue;
    inFrontSensor.delete(toilet);
    w.decor.remove(`${toilet}${sensorSuffix}`);
  }
}

/** Who stands in each front sensor, kept by its events. Whoever sits at the toilet sits up whilst anyone does */
function onFrontSensor(e: JshCli.Event, w: JshCli.WorldState) {
  if (e.key === "decor-ready") return placeFrontSensors(w); // its decor rebuilt, e.g. a map edit: toilets may have moved
  if (e.key === "npc-do") {
    dropFrontSensors(w);
    if (e.decorKey !== null) placeFrontSensor(w, e.decorKey);
  } else if (e.key === "removed-npcs") {
    dropFrontSensors(w);
    for (const [toilet, inside] of inFrontSensor) {
      const had = inside.size;
      for (const npcKey of e.npcKeys) inside.delete(npcKey);
      if (inside.size < had) syncSitUp(w, toilet);
    }
  } else if (e.key === "npc-posed") {
    const toilet = w.npc.npcToDoable[e.npcKey];
    if (typeof toilet === "string" && (inFrontSensor.get(toilet)?.size ?? 0) > 0) syncSitUp(w, toilet); // e.g. sat once inside
  } else if ((e.key === "enter-collider" || e.key === "exit-collider") && typeof e.meta.frontOf === "string") {
    const inside = inFrontSensor.get(e.meta.frontOf);
    if (inside === undefined) return; // removed since
    if (e.key === "enter-collider") inside.add(e.npcKey);
    else inside.delete(e.npcKey);
    syncSitUp(w, e.meta.frontOf);
  }
}

/** Whoever sits at `toilet` sits up whilst anyone is in its sensor, else leans again `holdSecs` after */
function syncSitUp(w: JshCli.WorldState, toilet: string) {
  const inside = inFrontSensor.get(toilet) ?? new Set();
  /** The one sat there, from `from` to `to` */
  const pose = (from: string, to: "sit_toilet" | "sit_toilet_upright") => {
    const npc = w.n[w.npc.doableToNpc[toilet] ?? ""];
    if (npc?.anim.pose === from) npc.anim.setPose(to, { force: true, fade: poseConfig.drawInSecs });
  };
  if (inside.size > 0) pose("sit_toilet", "sit_toilet_upright");
  else w.e.after(poseConfig.holdSecs, () => inside.size === 0 && pose("sit_toilet_upright", "sit_toilet"));
}

/** Stops it: no boxes, nothing done */
function off(w: JshCli.WorldState) {
  w.e.keyedTick.delete(dodgemKey);
  w.e.keyedStep.delete(dodgemKey);
  w.e.keyedListener.delete(dodgemKey);
  w.decor.remove(...Object.keys(w.decor.byKey).filter((key) => key.endsWith(sensorSuffix)));
  inFrontSensor.clear();
  w.npc.boxes.clear();
  w.physics.boxHits.clear(); // the worker is sent no box, so says nothing more
  heeding.clear();
  removeProtocol(w, "dodgem");
  w.hud?.update();
}

/** Who heeds, or has a setting of their own, for its pane */
function heedRows(w: JshCli.WorldState) {
  const rules = dodgemRules.get();
  const keys = new Set([w.player?.key, ...rules.keys()].filter((k): k is string => k !== undefined));
  return [...keys].map((npcKey) => ({
    npcKey,
    heeds: rules.get(npcKey) ?? npcKey === w.player?.key,
    own: rules.has(npcKey),
    spawned: npcKey in w.n,
  }));
}

/** Whether `npcKey` heeds those close ahead, else `null` for the default */
function setHeed(npcKey: string, heeds: null | boolean) {
  if (heeds === null) dodgemRules.get().delete(npcKey);
  else dodgemRules.get().set(npcKey, heeds);
  heeding.delete(npcKey);
}

/** Heed back to the default: the player alone */
function resetHeed(w: JshCli.WorldState) {
  dodgemRules.get().clear();
  heeding.clear();
  if (w.e.keyedTick.has(dodgemKey)) syncBoxes(w);
}

/** Each npc with a box, its kinds, and any heed override */
function* listed(w: JshCli.WorldState) {
  const rules = dodgemRules.get();
  for (const npc of Object.values(w.n)) {
    const kinds = w.npc.boxes.get(npc.key) ?? 0;
    const heed = rules.get(npc.key);
    if (kinds === 0 && heed === undefined) continue;
    const named = (Object.keys(bit) as (keyof typeof bit)[]).filter((kind) => kinds & bit[kind]);
    yield { npcKey: npc.key, boxes: named, ...(heed === undefined ? {} : { heed }) };
  }
}

/** Whether `npc` heeds others close ahead: as `dodgem heed` says, else the player alone */
function heeds(w: JshCli.WorldState, npc: JshCli.Npc, rules = dodgemRules.get()) {
  return rules.get(npc.key) ?? npc.key === w.player?.key;
}

/** Those who heed: the player unless `dodgem heed` says otherwise, and whom it enables */
function heeders(w: JshCli.WorldState, rules: Map<string, boolean>) {
  return [w.player?.key, ...rules.keys()].filter(
    (k): k is string => k !== undefined && (rules.get(k) ?? k === w.player?.key),
  );
}

/** A walk, not by wasd, heading at whom they heed: bent through one corner abreast of them (`w.e.redirect`) */
function heedWalk(w: JshCli.WorldState, npc: JshCli.Npc) {
  if (!npc.isMoving() || npc.via !== null || npc.last.dst.meta?.wasd === true) return;
  if (!heeding.has(npc.key) && w.npc.whoStandsInBox(npc, "heed") === undefined) return; // most ticks: no one close ahead
  const next = npc.getCornersPath()?.[1];
  if (next === undefined) return;
  const heeded = heededOf(w, npc, next);
  if (heeded === null) return;
  const { other, side } = heeded;
  const end = npc.last.dst;
  if (Math.hypot(end.x - other.position.x, end.y - other.position.z) < heedConfig.pass) return; // walking up to them
  const [gx, gy] = [next.x - npc.position.x, next.y - npc.position.z];
  /** As far along their way as `other` is, short of their next corner */
  const along = Math.min(1, npc.distanceTo(other.point) / Math.hypot(gx, gy));
  const at = turned(npc, other, { x: npc.position.x + along * gx, y: npc.position.z + along * gy }, side);
  if (at !== null) w.e.redirect(npc.key, at, next, { at: other.point, by: heedConfig.pass });
}

/**
 * Whom they heed going towards `to`, and which way they turn (`1` anticlockwise).
 * Whom they last heeded counts whilst ahead and near, even out of their box: their own turn takes it off them
 */
function heededOf(w: JshCli.WorldState, npc: JshCli.Npc, to: Geom.VectJson) {
  const last = heeding.get(npc.key);
  const held = last === undefined ? undefined : w.n[last.npcKey];
  const kept =
    held !== undefined && !held.anim.fallen && npc.distanceTo(held.point) <= heedConfig.pass + heedConfig.release;
  const other = kept ? held : w.npc.whoStandsInBox(npc, "heed");
  if (other === undefined || !isAhead(npc, other, to)) {
    heeding.delete(npc.key);
    return null;
  }
  const off = bearingOff(npc, other, to);
  const out = leanOut(other);
  /** Away from them, or from the wall they lean on. Nearly dead ahead, the way they last turned, else anticlockwise */
  const side: 1 | -1 =
    out !== null
      ? (to.x - npc.position.x) * out.y - (to.y - npc.position.z) * out.x >= 0
        ? 1
        : -1
      : Math.abs(off) < heedConfig.deadAhead && last?.npcKey === other.key
        ? last.side
        : off > 0
          ? -1
          : 1;
  heeding.set(npc.key, { npcKey: other.key, side });
  return { other, side };
}

/** `to` turned the `side` way by the least that passes `other` at `pass`: at most `maxTurn`, in contact `contactTurn`. Else `null` */
function turned(npc: JshCli.Npc, other: JshCli.Npc, to: Geom.VectJson, side: 1 | -1) {
  const { pass, maxTurn, contactTurn, contactSlack } = heedConfig;
  const [gx, gy] = [to.x - npc.position.x, to.y - npc.position.z];
  const dist = npc.distanceTo(other.point);
  const need = Math.asin(Math.min(1, pass / dist)) + side * bearingOff(npc, other, to);
  const turn = Math.min(dist <= npc.agentRadius + other.agentRadius + contactSlack ? contactTurn : maxTurn, need);
  if (!(turn > 0)) return null;
  const [angle, length] = [Math.atan2(gy, gx) + side * turn, Math.hypot(gx, gy)];
  return { x: npc.position.x + length * Math.cos(angle), y: npc.position.z + length * Math.sin(angle) };
}

/** Radians from their way towards `to` round to `other`, anticlockwise positive */
function bearingOff(npc: JshCli.Npc, other: JshCli.Npc, to: Geom.VectJson) {
  const way = Math.atan2(to.y - npc.position.z, to.x - npc.position.x);
  const d = Math.atan2(other.position.z - npc.position.z, other.position.x - npc.position.x) - way;
  return Math.atan2(Math.sin(d), Math.cos(d));
}

/** Whether `other` is ahead of them, going towards `to` */
function isAhead(npc: JshCli.Npc, other: JshCli.Npc, to: Geom.VectJson) {
  return Math.abs(bearingOff(npc, other, to)) < Math.PI / 2;
}

const dodgemKey = "dodgem";
/** All it may be given */
const dodgemWords = ["on", "off", "list", "heed", "enable", "disable", "reset"];

/** Metres before a toilet its sensor spans, and to either side */
const frontSensorBox = { from: 0.2, to: 1, side: 0.5 };
const sensorSuffix = "#front-sensor";

/** By toilet decorKey, who stands in its sensor, one for each sensor placed. Shared, so it outlives HMR */
const inFrontSensor = (sharedFolder.frontSensors ??= new Map()) as Map<string, Set<string>>;

/** Each box kind's bit, as `npcBoxKinds` orders them in the World */
const bit = { upright: 1, passer: 2, heed: 4 } as const;

/** By npcKey, whom they last heeded and which way they turn. Lost to a hot reload, it is found again */
const heeding = new Map<string, { npcKey: string; side: 1 | -1 }>();

/** Stable callers of this module's code, so the tick, step and listener added once follow HMR */
const live = {
  tick: liveFn("dodgem.tick", tick),
  step: liveFn("dodgem.step", step),
  listener: liveFn("dodgem.listener", onFrontSensor),
};
