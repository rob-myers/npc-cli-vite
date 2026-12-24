import { attachPair, endStatueHold, letGo, pairAtOf, victimKeyOf } from "@npc-cli/ui__world/actions";
import { deathConfig } from "@npc-cli/ui__world/const.npc";
import * as THREE from "three/webgpu";
import { isPaused } from "../plan.main";

/**
 * `npcKey`, a statue wearing scp-173's skin, is at once before `at`, its hands about their head, their neck snapped:
 * dead, held up limp. Sat or lying, they are first stood nearby. Once it moves, either is gone or `signal` kills it, they drop
 */
export async function snap(w: JshCli.WorldState, { npcKey, at, signal }: SnapOpts) {
  await w.npc.untilLazyClips();
  const [by, victim] = [w.npc.get(npcKey), w.npc.get(at)];
  if (by === victim) throw Error("cannot snap themself");
  const was = holdOf(w, by);
  // resumed after a pause: it holds them still
  if (was?.victim === victim && held(w, by, victim)) return untilDropped(was, signal);
  if (victim.anim.dead) throw Error("already dead");
  const pairAt = pairAtOf(by, clip);
  if (pairAt === null) throw Error(`${clip}: no victim half`);
  was?.drop();
  if (w.npc.npcToDoable[victim.key] != null || victim.anim.posture !== "stand") await standNear(w, victim);
  const { ry, to } = placeBefore(w, victim, pairAt);
  victim.rotation.y = ry + pairAt.turn; // facing it, as its clip pairs them
  await w.npc.spawn({ npcKey: by.key, at: to, angle: ry });
  by.anim.attack.statue = { key: clip, secs: 0 };
  by.anim.setPose(clip, { force: true, fade: 0 });
  by.pinTo(w.npc.getClosestPoly(by.point, 0.1)); // softly, so its next move lets them drop
  attachPair(by, victim);
  victim.anim.dead = true;
  await untilDropped(holdUntilMoved(w, by, victim), signal);
}

/**
 * Where it stands before `victim`, facing them, as its clip pairs them: where they face if on the navmesh, else the
 * nearest way round them that is. Else throws
 */
function placeBefore(w: JshCli.WorldState, victim: JshCli.Npc, pairAt: PairAt) {
  for (const off of [0, 1, -1, 2, -2, 3, -3, 4].map((i) => (i * Math.PI) / 4)) {
    const ry = victim.rotation.y + off - pairAt.turn;
    const [s, c] = [Math.sin(ry), Math.cos(ry)];
    const to = {
      x: victim.position.x - (pairAt.x * c + pairAt.z * s),
      y: victim.position.z - (-pairAt.x * s + pairAt.z * c),
    };
    const near = w.e.navNear(to, 0.1);
    if (near !== null && Math.hypot(near.x - to.x, near.y - to.y) < 0.05) return { ry, to };
  }
  throw Error("no room before them");
}

/** Stands `victim` at once on the navmesh beside their seat or bed, facing as they did */
async function standNear(w: JshCli.WorldState, victim: JshCli.Npc) {
  const to = w.e.navNear(victim.point);
  if (to === null) throw Error("nowhere to stand");
  await w.npc.spawn({ npcKey: victim.key, at: to, angle: victim.rotation.y });
}

/** Its keyed tick, which drops `victim` once `by` moves on or either is gone */
function holdUntilMoved(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc) {
  const key = tickKeyOf(by);
  const at = by.position.clone();
  let dropped = () => {};
  const hold: Hold = Object.assign(
    () => {
      if (!held(w, by, victim) || by.position.distanceTo(at) >= 0.05) hold.drop();
    },
    {
      victim,
      dropped: new Promise<void>((resolve) => (dropped = resolve)),
      drop() {
        if (w.e.keyedTick.get(key) !== hold) return; // dropped already
        w.e.keyedTick.delete(key);
        drop(w, by, victim);
        dropped();
      },
    },
  );
  w.e.addKeyedTick(key, hold);
  return hold;
}

/** Until `hold` drops them. Killed, it drops them at once. Paused, it holds on */
function untilDropped(hold: Hold, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      if (signal === undefined) return;
      if (!isPaused(signal.reason)) hold.drop();
      reject(signal.reason);
    };
    if (signal?.aborted === true) return onAbort();
    signal?.addEventListener("abort", onAbort, { once: true });
    void hold.dropped.then(() => (signal?.removeEventListener("abort", onAbort), resolve()));
  });
}

/** Whether `by` still holds `victim` in its snap: a warp leaves its held frame, so its pose is looked at too */
function held(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc) {
  return (
    w.n[by.key] === by &&
    w.n[victim.key] === victim &&
    by.anim.pose === clip &&
    by.anim.attack.statue?.key === clip &&
    victim.anim.attack.pair?.with === by
  );
}

/** `victim` is let go and falls back dead, where a body fits, and `by` stands at rest. Respawned meanwhile, they live */
function drop(w: JshCli.WorldState, by: JshCli.Npc, victim: JshCli.Npc) {
  if (victim.anim.attack.pair?.with === by) letGo(by, victim);
  endStatueHold(by.anim, clip);
  if (w.n[victim.key] !== victim || victim.anim.hurt !== null) return; // gone, or fallen already
  victim.anim.dead = false; // else a corpse only jolts
  if (victim.anim.pose !== victimKeyOf(clip)) return; // e.g. respawned
  const back = new THREE.Vector3(Math.sin(victim.rotation.y), 0, Math.cos(victim.rotation.y));
  const head = victim.position.clone().setY(victim.position.y + 1.5);
  victim.anim.setHurt(deathConfig.die.back, { part: "head", at: head, dir: back, outcome: "kill" });
  w.e.makeWayFor(victim);
}

/** Its hold on someone, if any */
const holdOf = (w: JshCli.WorldState, by: JshCli.Npc) => w.e.keyedTick.get(tickKeyOf(by)) as Hold | undefined;

const tickKeyOf = (by: JshCli.Npc) => `snap ${by.key}`;

type SnapOpts = { npcKey: string; at: string; signal?: AbortSignal };
/** Where the victim rests in its frame — see `pairAtOf` */
type PairAt = NonNullable<ReturnType<typeof pairAtOf>>;
/** Its keyed tick holding `victim`: `dropped` settles once they drop */
type Hold = (() => void) & { victim: JshCli.Npc; dropped: Promise<void>; drop(): void };

const clip: JshCli.AnimationClipKey = "scp_173_snap";
