import type RAPIER from "@dimforge/rapier3d-compat";
import type { WithImmer } from "@npc-cli/ui-sdk/with-immer-type.d.ts";
import { create, type StoreApi, type UseBoundStore } from "zustand";
import { devtools } from "zustand/middleware";
import { immer } from "zustand/middleware/immer";

export const workerStore: UseBoundStore<WithImmer<StoreApi<WorkerStoreState>>> = create<WorkerStoreState>()(
  immer(
    devtools(
      (_set, _get): WorkerStoreState => ({
        world: undefined as any,
        eventQueue: undefined as any,
        bodyHandleToKey: new Map(),
        bodyKeyToBody: new Map(),
        bodyKeyToCollider: new Map(),
        bodyKeyToUid: {},
        bodyUidToKey: {},

        fps: 60,
        agentHeight: 1.5,
        agentRadius: 0.2,
        dynamicBoxes: [],
      }),
      { name: "physics.store", anonymousActionType: "physics.store" },
    ),
  ),
);

export type WorkerStoreState = PhysicsState &
  PhysicsBijection & {
    fps: number;
    agentHeight: number;
    agentRadius: number;
    /** Each box kind in front of an npc, made once at setup, ordered as `npcBoxKinds` */
    dynamicBoxes: { from: number; to: number; runAhead: number; shape: RAPIER.Cuboid }[];
  };

type PhysicsState = {
  world: RAPIER.World;
  eventQueue: RAPIER.EventQueue;
  bodyHandleToKey: Map<number, WW.PhysicsBodyKey>;
  bodyKeyToCollider: Map<WW.PhysicsBodyKey, RAPIER.Collider>;
  bodyKeyToBody: Map<WW.PhysicsBodyKey, RAPIER.RigidBody>;
};

export type PhysicsBijection = {
  bodyKeyToUid: { [bodyKey: WW.PhysicsBodyKey]: number };
  bodyUidToKey: { [bodyUid: number]: WW.PhysicsBodyKey };
};
