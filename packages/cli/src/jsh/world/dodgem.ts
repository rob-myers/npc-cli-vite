import { heedConfig, poseConfig } from "@npc-cli/ui__world/const.npc";
import { listOf } from "@npc-cli/util/legacy/generic";
import { powerOption } from "./power";
import { dodgemRules } from "./pred";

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
  powerOption(ct, "dodgem", "enable dodging", dodgem, () => w.e.keyedTick.has(dodgemKey)); // the tick outlives a hot reload
  const opts = api.jsArg(args) as Record<string, unknown>;
  if (opts.off === true) return off(w);
  if (opts.list === true) return yield* listed(w);
  if (opts.heed === true) {
    const rules = dodgemRules.get();
    if (opts.reset === true) rules.clear();
    for (const npcKey of listOf(opts.enable)) rules.set(w.npc.get(npcKey).key, true);
    for (const npcKey of listOf(opts.disable)) rules.set(w.npc.get(npcKey).key, false);
    heeding.clear();
    return;
  }
  w.e.addKeyedTick(dodgemKey, tick);
  w.e.keyedStep.set(dodgemKey, step);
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
  const [now, { boxes }, rules] = [w.gameTime.now(), w.npc, dodgemRules.get()];
  for (const npc of Object.values(w.n)) {
    const heed = heeds(w, npc, rules);
    const kinds =
      (npc.uprightIdle !== null ? bit.upright : 0) |
      (npc.anim.crouchLevel === 1 || w.npc.loweredFor.has(npc.key) ? bit.passer : 0) |
      (heed ? bit.heed : 0);
    if (kinds === 0) {
      boxes.delete(npc.key);
      continue;
    }
    if (boxes.get(npc.key) !== kinds) boxes.set(npc.key, kinds);
    if (npc.uprightIdle !== null && w.npc.whoStandsInBox(npc, "upright") !== undefined)
      npc.uprightIdle.until = now + poseConfig.holdSecs;
    if (kinds & bit.passer && w.npc.whoStandsInBox(npc, "passer") !== undefined) w.npc.lowerFor(npc);
    if (heed) heedWalk(w, npc);
  }
  for (const npcKey of boxes.keys()) if (w.n[npcKey] === undefined) boxes.delete(npcKey);
}

/** Stops it: no boxes, nothing done */
function off(w: JshCli.WorldState) {
  w.e.keyedTick.delete(dodgemKey);
  w.e.keyedStep.delete(dodgemKey);
  w.npc.boxes.clear();
  w.physics.boxHits.clear(); // the worker is sent no box, so says nothing more
  heeding.clear();
  w.hud?.update();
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

/** A walk, not by wasd, heading at whom they heed: bent through one corner abreast of them (`w.e.redirect`) */
function heedWalk(w: JshCli.WorldState, npc: JshCli.Npc) {
  if (!npc.isMoving() || npc.via !== null || npc.last.dst.meta?.wasd === true) return;
  if (!heeding.has(npc.key) && w.npc.whoStandsInBox(npc, "heed") === undefined) return; // most ticks: no one close ahead
  const next = npc.getCornersPath()?.[1];
  if (next === undefined) return;
  const heeded = heededOf(w, npc, next);
  if (heeded === null) return;
  const { other, side } = heeded;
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
  const kept = held !== undefined && npc.distanceTo(held.point) <= heedConfig.pass + heedConfig.release;
  const other = kept ? held : w.npc.whoStandsInBox(npc, "heed");
  if (other === undefined || !isAhead(npc, other, to)) {
    heeding.delete(npc.key);
    return null;
  }
  const off = bearingOff(npc, other, to);
  /** Away from them. Nearly dead ahead, the way they last turned, else anticlockwise */
  const side: 1 | -1 =
    Math.abs(off) < heedConfig.deadAhead && last?.npcKey === other.key ? last.side : off > 0 ? -1 : 1;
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

/** Each box kind's bit, as `npcBoxKinds` orders them in the World */
const bit = { upright: 1, passer: 2, heed: 4 } as const;

/** By npcKey, whom they last heeded and which way they turn. Lost to a hot reload, it is found again */
const heeding = new Map<string, { npcKey: string; side: 1 | -1 }>();
