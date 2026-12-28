import RAPIER from "@dimforge/rapier3d-compat";
import { ExhaustiveError } from "@npc-cli/util/exhaustive-error";
import { debug, warn } from "@npc-cli/util/legacy/generic";
import { addBodyKeyUidRelation, npcToBodyKey } from "../service/physics-bijection";
import {
  createRigidBody,
  createRuntimeCollider,
  exitWithin,
  getColliderDefBodyKey,
  npcsInBoxes,
  sendPhysicsDebugData,
  setupOrRebuildWorld,
  stepWithin,
  stepWorld,
} from "./physics";
import { workerStore } from "./physics.store";

/** The physics worker: rapier and nothing else — the navmesh and raycast are `nav.worker.ts` */
const onMessage = async (e: MessageEvent<WW.MsgToWorker>) => {
  const msg = e.data;
  if (msg?.type !== "send-npc-positions") {
    debug("🤖 worker received", JSON.stringify(msg?.type));
  }
  const state = workerStore.getState();

  switch (msg.type) {
    case "add-physics-colliders": {
      const added = [] as RAPIER.RigidBody[];
      for (const colliderDef of msg.colliders) {
        const bodyKey = getColliderDefBodyKey(colliderDef);
        if (state.bodyKeyToBody.has(bodyKey)) {
          warn(`🤖 worker: ${msg.type}: cannot re-add body: ${bodyKey}`);
          continue;
        }
        added.push(createRuntimeCollider(colliderDef));
      }
      if (added.length > 0) stepWithin(state, added);
      break;
    }
    case "add-physics-npcs": {
      for (const npc of msg.npcs) {
        const bodyKey = npcToBodyKey(npc.npcKey);
        if (state.bodyKeyToBody.has(bodyKey)) {
          warn(`worker: ${msg.type}: cannot re-add body: ${bodyKey}`);
          continue;
        }

        const at = { x: npc.position.x, y: state.agentHeight / 2, z: npc.position.z };
        // made out of the way and moved in: a body made inside a sensor never enters it
        const body = createRigidBody({
          type: RAPIER.RigidBodyType.KinematicPositionBased,
          geomDef: {
            type: "circle",
            radius: state.agentRadius,
          },
          position: { ...at, y: -1000 },
          userData: {
            bodyKey,
            bodyUid: addBodyKeyUidRelation(bodyKey, state),
            type: "npc",
            radius: state.agentRadius,
          },
        });
        body.setNextKinematicTranslation(at);
      }
      stepWorld(state);
      break;
    }
    case "get-physics-debug-data": {
      sendPhysicsDebugData();
      break;
    }
    case "ping":
      self.postMessage({ type: "pong" } satisfies WW.MsgFromWorker);
      break;
    case "remove-physics-bodies":
    case "remove-physics-colliders": {
      if (msg.type === "remove-physics-colliders") {
        const bodyKeys = msg.colliders.map((c) => getColliderDefBodyKey(c));
        exitWithin(
          state,
          bodyKeys.flatMap((bodyKey) => state.bodyKeyToBody.get(bodyKey) ?? []),
        );
        for (const bodyKey of bodyKeys) {
          const body = state.bodyKeyToBody.get(bodyKey);
          if (body === undefined) {
            continue;
          }
          state.bodyHandleToKey.delete(body.handle);
          state.bodyKeyToBody.delete(bodyKey);
          state.bodyKeyToCollider.delete(bodyKey);
          state.world.removeRigidBody(body);
        }
        return;
      }

      for (const bodyKey of msg.bodyKeys) {
        const body = state.bodyKeyToBody.get(bodyKey);
        (body as RAPIER.RigidBody)?.setNextKinematicTranslation({ x: 0, y: -1000, z: 0 });
      }

      // trigger exit colliders
      stepWorld(state);

      for (const bodyKey of msg.bodyKeys) {
        const body = state.bodyKeyToBody.get(bodyKey);
        if (body !== undefined) {
          state.bodyHandleToKey.delete(body.handle);
          state.bodyKeyToBody.delete(bodyKey);
          state.bodyKeyToCollider.delete(bodyKey);
          state.world.removeRigidBody(body);
        }
      }

      break;
    }
    case "send-npc-positions": {
      if (msg.positions.length === 0) break;

      /** `[uid, x, z, facing, heading, boxKinds, …]` of those with boxes in front */
      const boxed = [] as number[];
      const y = state.agentHeight / 2;
      for (let i = 0; i < msg.positions.length; i += 7) {
        const [uid, x, , z, facing, heading, kinds] = msg.positions.subarray(i, i + 7);
        // a kinematic body's own move, not a teleport, so its sensors see it come and go
        state.bodyKeyToBody.get(state.bodyUidToKey[uid])?.setNextKinematicTranslation({ x, y, z });
        if (kinds !== 0) boxed.push(uid, x, z, facing, heading, kinds);
      }
      stepWorld(state);
      const hits = npcsInBoxes(state, boxed);
      if (hits.length > 0 || hadHits) self.postMessage({ type: "npc-boxes", hits } satisfies WW.MsgFromWorker);
      hadHits = hits.length > 0;
      break;
    }
    case "setup-physics": {
      await setupOrRebuildWorld(msg);
      self.postMessage({ type: "world-setup-response" } satisfies WW.MsgFromWorker);
      break;
    }
    default:
      throw new ExhaustiveError(msg);
  }
};

self.addEventListener("message", async (e: MessageEvent<WW.MsgToWorker>) => {
  await onMessage(e);
  if (changesBodies.has(e.data?.type)) self.postMessage({ type: "bodies-changed" } satisfies WW.MsgFromWorker);
});

/** Whether the last `npc-boxes` named anyone: if not, and none now, it is not sent */
let hadHits = false;

/** Messages adding or removing bodies */
const changesBodies = new Set<WW.MsgToWorker["type"]>([
  "add-physics-colliders",
  "add-physics-npcs",
  "remove-physics-bodies",
  "remove-physics-colliders",
  "setup-physics",
]);

if (import.meta.hot) {
  import.meta.hot.accept((_newModule) => {
    debug("Handling worker hot-module-reload...");
    self.postMessage({ type: "worker-hot-module-reload" } satisfies WW.MsgFromWorker);
  });
}
