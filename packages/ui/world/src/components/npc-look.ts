import type { UseStateRef } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { deltaAngle } from "maath/misc";
import * as THREE from "three/webgpu";
import type { Npc } from "./npc";
import { facingOf } from "./npc-geometry";
import type { State as WorldState } from "./World";

/**
 * Sets an npc's look from a `look` action. `hold: "on"` is its base, kept till ended, e.g. gaze mode's pointer.
 * `hold: secs` or `"over"` lies over it, till then or replaced. `at: null` ends that layer.
 * Without `hold`, a stood npc turns once (`npc.look`), and one sat or lain looks for `lookOnceSecs`
 */
export function setLook(w: UseStateRef<WorldState>, npc: Npc, action: Extract<JshCli.NpcAction, { type: "look" }>) {
  const { at, hold } = action;
  const look = (npc.looking ??= emptyLook());
  w.e.lookers.add(npc.key); // its tick lets them go once no look is left
  if (hold === "on") return void (look.base = targetOf(at));
  if (hold === undefined && at !== null && npc.posture === "stand" && at !== "pointer")
    return npc.look({ at, rate: action.rate });
  const target = targetOf(at);
  const secs = typeof hold === "number" ? hold : hold === "over" ? Infinity : lookOnceSecs;
  look.over = target === null ? null : { target, until: w.gameTime.now() + secs };
}

/** Each npc's look applied for this tick, by posture: sat or lain they turn their head. Before the player's controls */
export function syncLooks(w: UseStateRef<WorldState>) {
  for (const npcKey of w.e.lookers) {
    const look = w.n[npcKey]?.looking;
    if (look != null) syncLook(w, w.n[npcKey], look);
    // none left, their aim let go: no longer visited
    if (look == null || (look.base === null && look.over === null)) w.e.lookers.delete(npcKey);
  }
}

/** Their look yields to what they do of their own accord whilst `on`, e.g. fading onto a seat */
export function setDoing(npc: Npc, now: number, on: boolean) {
  (npc.looking ??= emptyLook()).doingUntil = on ? now + doingMaxSecs : 0;
}

function syncLook(w: UseStateRef<WorldState>, npc: Npc, look: NpcLook) {
  const now = w.gameTime.now();
  if (look.over !== null && now >= look.over.until) look.over = null;
  look.applied = null;
  look.inForce = false;
  const { face } = npc.anim;
  const release = () => void (face.aim === look.aim && (face.aim = null));
  if (look.base === null && look.over === null) return release(); // none left
  if (npc.anim.dead === true || (npc.hardPinned === true && npc.posture === "stand")) return release();
  // their gun's target is whom they face, as is a held aim's
  if (w.guns?.isLocked(npc.key) === true || w.guns?.holdsAim(npc.key) === true) return release();
  /** Crawling, or about to: a base look never turns them */
  const crawls = npc.anim.crawling === true || npc.anim.crawl.pending === true;
  // a base look yields to their own doings: a reach, a turn, a fade onto a seat (not off one)
  if (
    look.base !== null &&
    (w.e.handling.has(npc.key) || face.turn !== null || (now < look.doingUntil && npc.isFading()))
  )
    look.yieldUntil = now + yieldSecs;
  const baseOn = look.base !== null && crawls === false && now >= look.yieldUntil;
  const target = look.over?.target ?? (baseOn ? look.base : null);
  if (target === null) return release();
  look.inForce = true;

  const at = pointOf(w, npc, target, tmpAt);
  if (at === null) return; // e.g. the pointer whilst the camera is dragged: they keep their facing
  const { posture } = npc;
  if (posture !== "stand") release();
  const bearing = npc.anim.bearingOf(at);
  // sat, the pointer behind them is ignored. Else they turn as far as `turnTo` lets them
  if (posture === "sit" && target === "pointer" && Math.abs(deltaAngle(npc.rotation.y, bearing)) > sitLookMaxRad)
    return;
  // written in place: one per look, not one per tick
  const spot = (look.spot ??= { x: 0, y: 0, bearing: 0, over: false, target });
  spot.x = at.x;
  spot.y = at.y;
  spot.bearing = bearing;
  spot.over = look.over !== null;
  spot.target = target;
  look.applied = spot;
  w.r3f?.invalidate(); // a held look draws nothing of itself
  const armed = w.guns?.isArmed(npc.key) === true;
  if (posture === "lie") {
    // lain, they roll over and lift their head to look, held there once let go: armed, they point there instead
    if (armed) return w.guns.pointAt(npc.key, at);
    return void npc.anim.lookLain(at);
  }
  if (posture === "sit") {
    if (armed) clampBeside(npc, w.npc.near.inReach(npc.key, 0), at);
    w.guns?.pointAt(npc.key, at); // armed, the arm goes with them
    // sat they do not turn round: their head, and a little of their torso
    return void npc.anim.turnTo(at);
  }
  // armed, the muzzle's line through it rather than their middle. A heading faces it exactly
  const heading = typeof target === "object" && "turn" in target;
  look.aim.at = heading ? bearing : (w.guns?.bearingFor(npc.key, at) ?? bearing);
  // the aim's own ease alone, at rest too: a look for each shift of the pointer stuttered
  face.aim = look.aim;
  if (npc.isMoving() === true) face.turn = null; // else a look landing mid-move idles them
}

/** Where `target` lies on the floor this tick, into `out`. `null` without one, e.g. no pointer */
function pointOf(w: UseStateRef<WorldState>, npc: Npc, target: LookTarget, out: Geom.VectJson) {
  if (target === "pointer") {
    const pointer = w.player.input.pointer;
    return pointer === null ? null : Object.assign(out, { x: pointer.x, y: pointer.z });
  }
  if (typeof target === "string") {
    const other = w.n[target];
    return other === undefined ? null : Object.assign(out, { x: other.position.x, y: other.position.z });
  }
  if ("turn" in target) {
    // a heading, wherever they walk
    const { x, z } = npc.position;
    return Object.assign(out, {
      x: x - Math.sin(target.turn) * lookAlongMetres,
      y: z - Math.cos(target.turn) * lookAlongMetres,
    });
  }
  return Object.assign(out, { x: target.x, y: target.y });
}

/** A look's target from an action's `at`: a world angle becomes a heading */
function targetOf(at: Extract<JshCli.NpcAction, { type: "look" }>["at"]): null | LookTarget {
  if (at === null || at === "pointer" || typeof at === "string") return at;
  if (typeof at === "number") return { turn: at };
  return { x: at.x, y: at.y };
}

/** Whether any npc looks at the pointer, so it is worth sampling */
export function pointerLooked(w: UseStateRef<WorldState>) {
  for (const npcKey of w.e.lookers) {
    const look = w.n[npcKey]?.looking;
    if (look != null && (look.base === "pointer" || look.over?.target === "pointer")) return true;
  }
  return false;
}

/** Sat and armed, `at` turned no further than `sitBesideRad` towards a corpse sat beside them, so the gun never crosses it */
function clampBeside(npc: Npc, others: Npc[], at: Geom.VectJson) {
  const { position: p, rotation } = npc;
  const ry = rotation.y;
  /** Radians they may turn to their right (negative) and left */
  let [lo, hi] = [-Math.PI, Math.PI];
  for (const other of others) {
    if (other.anim.dead !== true || other.anim.posture !== "sit") continue;
    const [dx, dz] = [other.position.x - p.x, other.position.z - p.z];
    const { along, across } = geomService.alongAcross(other.point, npc.point, facingOf(npc));
    if (Math.hypot(dx, dz) > besideMetres || Math.abs(along) > Math.abs(across)) continue; // not beside them
    if (across < 0) lo = -sitBesideRad;
    else hi = sitBesideRad;
  }
  const off = deltaAngle(ry, npc.anim.bearingOf(at));
  const turn = THREE.MathUtils.clamp(off, lo, hi);
  if (turn === off) return;
  const reach = Math.hypot(at.x - p.x, at.y - p.z);
  [at.x, at.y] = [p.x - Math.sin(ry + turn) * reach, p.z - Math.cos(ry + turn) * reach];
}

const emptyLook = (): NpcLook => ({
  base: null,
  over: null,
  aim: { at: 0, rate: 1, untilRest: false },
  yieldUntil: 0,
  doingUntil: 0,
  inForce: false,
  applied: null,
  spot: { x: 0, y: 0, bearing: 0, over: false, target: "pointer" },
});

/** An npc's look: a base kept till ended, and one over it, timed or till replaced */
export type NpcLook = {
  base: null | LookTarget;
  over: null | { target: LookTarget; until: number };
  /** Their own aim, eased by the anim — see `face.aim` */
  aim: { at: number; rate: number; untilRest: boolean };
  /** Game time until which the base look yields to their own doings */
  yieldUntil: number;
  /** Game time until which they are about to sit or lie: the base look yields to their fade onto it */
  doingUntil: number;
  /** A look was in force this tick, applied or waiting, e.g. on the pointer */
  inForce: boolean;
  /** Where this tick's look landed, its bearing, and whether the over one */
  applied: null | LookSpot;
  /** What `applied` points at whilst set, written in place. Absent on a look from before hmr */
  spot?: LookSpot;
};

/** Where a tick's look landed, its bearing, and whether the over one */
type LookSpot = { x: number; y: number; bearing: number; over: boolean; target: LookTarget };

/** What a look is at: the pointer, an npc, a heading (`turn`, a world angle) or a floor point */
export type LookTarget = "pointer" | string | { turn: number } | Geom.VectJson;

const tmpAt = { x: 0, y: 0 };
/** Game seconds a base look waits after their own doings */
const yieldSecs = 0.8;
/** Game seconds after `npc-pre-do` they are taken to have given up, should `npc-do` never come */
const doingMaxSecs = 3;
/** Game seconds a look without `hold` lasts, sat or lain */
const lookOnceSecs = 1.2;
/** Metres off a heading's point: any beyond a look's dead zone */
const lookAlongMetres = 2;
/** How far off their facing one sat may look at the pointer, over a shoulder */
const sitLookMaxRad = (2 * Math.PI) / 3;
/** Sat and armed, how far they may turn towards a corpse sat beside them, within `besideMetres` */
const [sitBesideRad, besideMetres] = [Math.PI / 3, 0.9];
