import { type crowd, crowd as crowdApi } from "navcat/blocks";
import { agentConfig, npcConfig } from "../const.npc";
import type { Npc } from "./npc";
import { gaitClipKeys } from "./npc-animation";

/**
 * Whether walking `npc` has arrived: at its target, or settled close by, its gait faded in.
 * `arriving` is whether it is near enough to slow. `speed` its crowd speed, `now` game seconds
 */
export function hasArrived(npc: Npc, agents: crowd.Crowd, arriving: boolean, speed: number, now: number) {
  if (npc.via != null || npc.agentId === null) return false;
  const reached =
    crowdApi.isAgentAtTarget(agents, npc.agentId, arriveDistanceOf(npc)) === true ||
    // settled close by: past the grace, else a short move starts arrived. A shuffle, slowed by the crowd all the way,
    // arrives on the spot or not at all
    (arriving &&
      npc.anim.shuffling === false &&
      speed < agentConfig.settleSpeed &&
      now - npc.last.moveTime > npcConfig.time.stuckGrace) ||
    (now - npc.last.moveTime > npcConfig.time.stuckGrace && blockedAtTarget(npc, agents, now));
  return reached && moveClipFadedIn(npc); // last: it sums every gait's weight
}

/** Whether another agent stands on `agent`'s target — its neighbours are unsorted, so each is tested */
export function isTargetOccupied(agent: crowd.Agent, agents: crowd.Crowd) {
  const [tx, , tz] = agent.targetPosition;
  return agent.neis.some(({ agentId }) => {
    const other = agents.agents[agentId];
    return (
      other !== undefined && Math.hypot(other.position[0] - tx, other.position[2] - tz) < agent.radius + other.radius
    );
  });
}

/** Whether `npc` is held off its target by someone stood on it: close, with little headway. Tested every `checkSecs` */
function blockedAtTarget(npc: Npc, agents: crowd.Crowd, now: number) {
  const { agent } = npc;
  const { headway, reach, checkSecs } = occupiedArrive;
  if (agent === null || npc.anim.speed >= headway) return false;
  const [tx, , tz] = agent.targetPosition;
  if (Math.abs(tx - npc.position.x) > reach || Math.abs(tz - npc.position.z) > reach) return false;
  if (now < (checkedAt.get(npc) ?? Number.NEGATIVE_INFINITY) + checkSecs) return false;
  checkedAt.set(npc, now);
  return isTargetOccupied(agent, agents);
}

/** Metres from its target within which `npc` has arrived: a share of its move, within bounds */
function arriveDistanceOf(npc: Npc) {
  const { arrive, glide, arriveMin, arriveFraction } = npcConfig.dist;
  if (npc.anim.shuffling === true || npc.anim.exact === true) return arriveMin; // e.g. a shuffle settles them on the spot
  const base = npc.anim.arrive ? arrive : glide[npc.running ? "run" : "walk"];
  return Math.min(base, Math.max(arriveMin, arriveFraction * npc.last.targetDistance));
}

/** Whether its walk or run has faded in fully, or a stall shows their idle */
function moveClipFadedIn(npc: Npc) {
  if (npc.anim.stalled === true) return true;
  let sum = 0;
  for (const key of gaitClipKeys) sum += npc.anim.mixer.existingAction(npc.clips[key])?.getEffectiveWeight() ?? 0;
  return sum >= 0.99;
}

/** Game seconds each npc was last tested by `blockedAtTarget`: a cache, so a hot reload may lose it */
const checkedAt = new WeakMap<Npc, number>();

/** Arriving short of a target someone stands on: within `reach` on each axis, under `headway` metres a second */
const occupiedArrive = { headway: 0.2, reach: 0.5, checkSecs: 0.1 };
