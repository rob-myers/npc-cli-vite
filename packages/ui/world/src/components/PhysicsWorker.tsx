import { useStateRef } from "@npc-cli/util";
import { debug, pause, warn } from "@npc-cli/util/legacy/generic";
import { useContext, useEffect } from "react";
import { npcBoxDims } from "../const.both";
import { helper } from "../service/helper";
import { corpseOf, itemOf, npcBoxKinds, parsePhysicsBodyKey } from "../service/physics-bijection";
import { getDecorCollidersPayload, getPhysicsDoorsPayload } from "../service/worker-data";
import { useWorkerLoadRetry } from "./use-worker-load-retry";
import { WorldContext } from "./world-context";

/** Owns the physics worker — rapier, stepped on the npc positions sent each tick */
export default function PhysicsWorker() {
  const w = useContext(WorldContext);

  const state = useStateRef(
    (): State => ({
      boxHits: new Map(),
      physicsRebuilds: 0,
      pendingSettles: [],
      reloads: 0,
      worker: null as unknown as Worker,

      handlePhysicsCollision(npcKey, otherKey, isEnter) {
        const [type, subKey] = parsePhysicsBodyKey(otherKey);

        if (type === "npc") {
          return warn(`${"handlePhysicsCollision"}: unexpected otherKey: "${otherKey}"`);
        }

        if (type === "nearby" || type === "inside") {
          const door = w.door.byKey[subKey];
          if (door === undefined) {
            return warn(`${npcKey}: ignored collider of absent door: "${subKey}"`); // onchange map
          }
          w.events.next({
            key: isEnter === true ? "enter-collider" : "exit-collider",
            npcKey,
            type,
            meta: { ...door.connector.meta, ...helper.getGmDoorId(subKey) },
          });
        } else if (corpseOf(subKey) !== null || itemOf(subKey) !== null) {
          const [corpse, item] = [corpseOf(subKey), itemOf(subKey)];
          w.events.next({
            key: isEnter === true ? "enter-collider" : "exit-collider",
            npcKey,
            type,
            meta: corpse !== null ? { corpse } : { item },
          });
        } else {
          const decor = w.decor.byKey[subKey];
          if (decor === undefined) {
            return warn(`${npcKey}: ignored collider of absent decor: "${subKey}"`); // onchange map
          }
          w.events.next({
            key: isEnter === true ? "enter-collider" : "exit-collider",
            npcKey,
            type,
            meta: decor.meta,
          });
        }
      },
      onWorkerMessage(e: MessageEvent<WW.MsgFromWorker>) {
        const msg = e.data;
        if (msg?.type !== "npc-boxes") debug(`🤖 main thread received "${msg?.type}" from physics worker`);

        switch (msg.type) {
          case "npc-collisions": {
            msg.collisionEnd.forEach(({ npcKey, otherKey }) => {
              if (otherKey === undefined) {
                warn(`${npcKey}: ${"handlePhysicsWorkerMessage"} collider removed whilst colliding`);
                return;
              }
              state.handlePhysicsCollision(npcKey, otherKey, false);
            });
            msg.collisionStart.forEach(({ npcKey, otherKey }) => {
              state.handlePhysicsCollision(npcKey, otherKey, true);
            });
            break;
          }
          case "bodies-changed":
            break; // for the "colliders" overlay
          case "npc-boxes":
            state.boxHits.clear();
            for (const [npcKey, kind, inside] of msg.hits) state.boxHits.set(`${npcBoxKinds[kind]} ${npcKey}`, inside);
            break;
          case "physics-debug-data-response": {
            debug("physics debug data:", msg);
            break;
          }
          case "pong":
            // FIFO both ways, so everything posted before the ping has already been handled here
            state.pendingSettles.shift()?.();
            break;
          case "worker-hot-module-reload": {
            state.set({ reloads: state.reloads + 1 });
            break;
          }
          case "world-setup-response": {
            state.physicsRebuilds++;
            if (w.decor?.ready === true) w.decor.syncStaticColliders(); // a fresh world has only runtime ones
            w.npc?.syncCorpseColliders();
            break;
          }
          default:
            msg satisfies never;
        }
      },
      ping() {
        state.worker.postMessage({ type: "ping" } satisfies WW.MsgToWorker);
      },
      postPositions(positions) {
        // Float32Array caused issues: decode failed
        const positions64 = new Float64Array(positions);
        state.worker.postMessage({ type: "send-npc-positions", positions: positions64 } satisfies WW.MsgToWorker, [
          positions64.buffer,
        ]);
        // in lockstep, its replies land before the next step, e.g. box hits: a fresh map's worker may answer late
        if (w.gameTime.step !== null) void w.gameTime.hold(Promise.race([state.settle(), pause(settleMaxMs)]));
      },
      settle() {
        if (state.worker === null) return Promise.resolve(); // asked before the worker was up
        state.ping();
        return new Promise<void>((resolve) => state.pendingSettles.push(resolve));
      },
    }),
  );

  useEffect(() => {
    if (!w.threeReady) return;

    /**
     * 🔔 HMR can break if the webworker shares modules with main thread,
     * e.g. don't want full-page-reload on edit packages/ui/world/src/const.ts
     *
     * - we send specially craft payloads to worker
     * - this avoids e.g. parse via shared schema, or instantiate geomorphs.
     */
    const worker = new Worker(new URL("../worker/physics.worker.ts", import.meta.url), { type: "module" });
    state.worker = worker;
    w.physics = state;
    worker.addEventListener("message", state.onWorkerMessage);
    return () => {
      worker.removeEventListener("message", state.onWorkerMessage);
      worker.terminate();
      // no pong is coming; released rather than rejected, since a settle only ever means "as much
      // as the worker was going to say has been said" and a dead worker has said all it will
      for (const resolve of state.pendingSettles.splice(0)) resolve();
    };
  }, [w.threeReady, state.reloads]); // setup worker

  useWorkerLoadRetry(
    () => state.worker,
    () => state.set({ reloads: state.reloads + 1 }),
    [w.threeReady, state.reloads],
  );

  useEffect(() => {
    if (w.hash === 0) return;

    /**
     * - Webworker modules should be disjoint from other ui/world modules,
     *   otherwise multiple HMRs reloads breaks things
     * - So, we send specially crafted payloads to worker
     */
    state.worker.postMessage({
      type: "setup-physics",
      mapKey: w.mapKey,
      npcs: Object.values(w.npc?.npc ?? {})
        .filter((npc) => w.npc.bodies.has(npc.key))
        .map((npc) => ({
          npcKey: npc.key,
          position: npc.position,
        })),
      doors: getPhysicsDoorsPayload(w.gms),
      runtimeColliderDefs: getDecorCollidersPayload(Object.values(w.decor.runtime?.byKey ?? {})),
      boxSizes: npcBoxKinds.flatMap((kind) => {
        const { from, to, side, runAhead } = npcBoxDims[kind];
        return [from, to, side, runAhead];
      }),
    } satisfies WW.MsgToWorker);

    w.events.next({ key: "requested-physics" });
  }, [w.gmsHash, state.reloads]); // setup physics

  return null;
}

export type State = {
  /** Who the worker last saw in each box anyone is in, keyed `{kind} {npcKey}` */
  boxHits: Map<string, string[]>;
  physicsRebuilds: number;
  /** Resolvers awaiting a `pong`, oldest first — see `settle` */
  pendingSettles: (() => void)[];
  reloads: number;
  worker: Worker;
  handlePhysicsCollision(npcKey: string, otherKey: WW.PhysicsBodyKey, isEnter?: boolean): void;
  onWorkerMessage(e: MessageEvent<WW.MsgFromWorker>): void;
  ping(): void;
  /** Posts a tick's positions, `[uid, x, y, z, facing, boxKinds, …]`, and each box kind's `[from, to, side]` */
  postPositions(positions: number[]): void;
  /**
   * Resolves once the worker has answered everything posted before now, and we have handled its
   * replies. A ping is the marker: messages keep their order in both directions, so a `pong` can
   * only arrive after the responses to whatever went before it
   */
  settle(): Promise<void>;
};

/** In lockstep, the longest real ms a step waits on the physics worker's replies, should a reload lose its pong */
const settleMaxMs = 1000;
