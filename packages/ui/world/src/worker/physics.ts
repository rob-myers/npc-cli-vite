import RAPIER, { ColliderDesc, RigidBodyType } from "@dimforge/rapier3d-compat";
import {
  addBodyKeyUidRelation,
  npcBoxKinds,
  npcToBodyKey,
  parsePhysicsBodyKey,
  runningBoxBit,
} from "../service/physics-bijection";
import { type WorkerStoreState, workerStore } from "./physics.store";

export const wallHeight: typeof import("../const.env")["wallHeight"] = 1.8;
const geomorphGridMeters: typeof import("../const.env")["geomorphGridMeters"] = 1.5;
const wallOutsetSgu: typeof import("../const.env")["wallOutsetSgu"] = 10;

const sguToWorldScale = (1 / 60) * geomorphGridMeters;
const wallOutset = wallOutsetSgu * sguToWorldScale;
const unitYAxis = { x: 0, y: 1, z: 0 } as const;

export function getColliderDefBodyKey(def: Pick<WW.PhysicsColliderDef, "type" | "colliderKey">): WW.PhysicsBodyKey {
  return `${def.type} ${def.colliderKey}`;
}

/**
 * - "nearby" door sensors: one per door.
 * - "inside" door sensors: one per door.
 */
function createDoorSensors(doors: WW.PhysicsDoorDef[]) {
  const state = workerStore.getState();

  return doors.flatMap((door) => {
    const { gdKey, center, angle, baseWidth, baseHeight } = door;

    const nearbyDef = {
      key: `nearby ${gdKey}` as const,
      width: baseWidth,
      height: baseHeight + 6 * wallOutset,
      angle,
    };

    const insideDef = {
      key: `inside ${gdKey}` as const,
      width: baseWidth - 2 * wallOutset,
      height: baseHeight,
      angle,
    };

    return [nearbyDef, insideDef].map((def) =>
      createRigidBody({
        type: RAPIER.RigidBodyType.Fixed,
        geomDef: {
          type: "rect",
          width: def.width,
          height: def.height,
        },
        position: { x: center.x, y: wallHeight / 2, z: center.y },
        angle,
        userData: {
          bodyKey: def.key,
          bodyUid: addBodyKeyUidRelation(def.key, state),
          type: "cuboid",
          width: def.width,
          depth: def.height,
          angle,
        },
      }),
    );
  });
}

export function createRigidBody({
  type,
  geomDef,
  position,
  angle,
  userData,
}: {
  type: RAPIER.RigidBodyType.Fixed | RAPIER.RigidBodyType.KinematicPositionBased;
  geomDef: WW.PhysicsBodyGeom;
  position: import("three").Vector3Like;
  angle?: number;
  userData: WW.PhysicsUserData;
}) {
  const state = workerStore.getState();

  const bodyDescription = new RAPIER.RigidBodyDesc(type).setCanSleep(true).setCcdEnabled(false);

  const colliderDescription = (
    geomDef.type === "circle"
      ? ColliderDesc.cylinder(wallHeight / 2, geomDef.radius)
      : ColliderDesc.cuboid(geomDef.width / 2, wallHeight / 2, geomDef.height / 2)
  )
    .setDensity(0)
    .setFriction(0)
    .setFrictionCombineRule(RAPIER.CoefficientCombineRule.Max)
    .setRestitution(0)
    .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
    .setSensor(true)
    // .setCollisionGroups(1) // 👈 breaks things
    .setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS)
    .setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.DEFAULT | RAPIER.ActiveCollisionTypes.KINEMATIC_FIXED)
    .setEnabled(true);

  const rigidBody = state.world.createRigidBody(bodyDescription);
  const collider = state.world.createCollider(colliderDescription, rigidBody);

  collider.setActiveEvents(RAPIER.ActiveEvents.COLLISION_EVENTS);
  collider.setActiveCollisionTypes(RAPIER.ActiveCollisionTypes.DEFAULT | RAPIER.ActiveCollisionTypes.KINEMATIC_FIXED);

  rigidBody.userData = userData;

  state.bodyKeyToBody.set(userData.bodyKey, rigidBody);
  state.bodyKeyToCollider.set(userData.bodyKey, collider);
  state.bodyHandleToKey.set(rigidBody.handle, userData.bodyKey);

  if (typeof angle === "number") {
    rigidBody.setRotation(getQuaternionFromAxisAngle(unitYAxis, angle), false);
  }
  rigidBody.setTranslation(position, false);
  // else its first step carries it to a stale next position
  if (type === RAPIER.RigidBodyType.KinematicPositionBased) rigidBody.setNextKinematicTranslation(position);

  return rigidBody as RAPIER.RigidBody & { userData: WW.PhysicsUserData };
}

export function createRuntimeCollider(def: WW.PhysicsColliderDef) {
  const { colliderKey, x, y: z, angle, userData, ...geomDef } = def;
  const bodyKey = getColliderDefBodyKey(def);
  /** Rapier's turn about +y takes +x towards -z, where a rect's `angle` takes it towards +z */
  const turn = -(angle ?? 0);

  return createRigidBody({
    type: RAPIER.RigidBodyType.Fixed,
    geomDef,
    // place static collider on floor with height `wallHeight`
    position:
      geomDef.type === "circle"
        ? { x, y: wallHeight / 2, z }
        : // convert rect top-left to center
          {
            x: x + (geomDef.width / 2) * Math.cos(angle ?? 0) - (geomDef.height / 2) * Math.sin(angle ?? 0),
            y: wallHeight / 2,
            z: z + (geomDef.width / 2) * Math.sin(angle ?? 0) + (geomDef.height / 2) * Math.cos(angle ?? 0),
          },
    angle: turn,
    userData: {
      ...(geomDef.type === "circle"
        ? { type: "cylinder", radius: geomDef.radius }
        : { type: "cuboid", width: geomDef.width, depth: geomDef.height, angle: turn }),
      bodyKey,
      bodyUid: addBodyKeyUidRelation(bodyKey, workerStore.getState()),
      custom: userData,
    },
  });
}

/**
 * Assumes axis is normalized
 * @source https://github.com/mrdoob/three.js/blob/c3f685f49d7a747397d44b8f9fedd4fcec792fa7/src/math/Quaternion.js#L275
 */
function getQuaternionFromAxisAngle(axis: { x: number; y: number; z: number }, angle: number) {
  const halfAngle = angle / 2;
  const s = Math.sin(halfAngle);
  return {
    x: axis.x * s,
    y: axis.y * s,
    z: axis.z * s,
    w: Math.cos(halfAngle),
  };
}

/**
 * On worker HMR we need to restore npcs
 */
function restoreNpcs(npcs: WW.NpcDef[]) {
  const state = workerStore.getState();
  for (const { npcKey, position } of npcs) {
    const bodyKey = npcToBodyKey(npcKey);
    createRigidBody({
      type: RigidBodyType.KinematicPositionBased,
      geomDef: {
        type: "circle",
        radius: state.agentRadius,
      },
      position,
      userData: {
        bodyKey,
        bodyUid: addBodyKeyUidRelation(bodyKey, state),
        type: "npc",
        radius: state.agentRadius,
      },
    });
  }
}

function restoreRuntimeColliders(defs: WW.PhysicsColliderDef[]) {
  for (const runtimeColliderDef of defs) {
    createRuntimeCollider(runtimeColliderDef);
  }
}

export function sendPhysicsDebugData() {
  const state = workerStore.getState();
  const { vertices } = state.world.debugRender();

  const physicsDebugData = state.world.bodies.getAll().map((x) => ({
    parsedKey: parsePhysicsBodyKey((x.userData as WW.PhysicsUserData).bodyKey),
    userData: x.userData as WW.PhysicsUserData,
    position: { ...x.translation() },
    enabled: x.isEnabled(),
  }));

  // debug({physicsDebugData});
  self.postMessage({
    type: "physics-debug-data-response",
    items: physicsDebugData,
    lines: Array.from(vertices),
  } satisfies WW.MsgFromWorker);
}

export async function setupOrRebuildWorld(msg: WW.SetupPhysicsWorld) {
  const state = workerStore.getState();

  if (!state.world) {
    await RAPIER.init();
    state.world = new RAPIER.World({ x: 0, y: 0, z: 0 });
    state.world.timestep = 1 / state.fps; // in seconds
    state.eventQueue = new RAPIER.EventQueue(true);
  } else {
    state.world.forEachRigidBody((rigidBody) => state.world.removeRigidBody(rigidBody));
    state.world.forEachCollider((collider) => state.world.removeCollider(collider, false));
    state.bodyKeyToBody.clear();
    state.bodyKeyToCollider.clear();
    state.bodyHandleToKey.clear();
    // state.world.bodies.free();
    // state.world.colliders.free();
  }

  createDoorSensors(msg.doors);

  createDynamicBoxes(msg.boxSizes);

  restoreNpcs(msg.npcs);

  restoreRuntimeColliders(msg.runtimeColliderDefs);

  // fire initial collisions, since restored npcs may already be inside a sensor
  stepWorld(state);
}

export function stepWorld(state: WorkerStoreState) {
  // step twice to get collisions in same step e.g. spawn without move
  state.world.step(state.eventQueue);
  state.world.step(state.eventQueue);

  const collisionStart = [] as WW.NpcCollisionResponse["collisionStart"];
  const collisionEnd = [] as WW.NpcCollisionResponse["collisionEnd"];
  let collided = false;

  state.eventQueue.drainCollisionEvents((handle1, handle2, started) => {
    collided = true;
    const bodyKey1 = state.bodyHandleToKey.get(handle1) as WW.PhysicsBodyKey;
    const bodyKey2 = state.bodyHandleToKey.get(handle2) as WW.PhysicsBodyKey;

    // 🔔 currently only have npcs and door inside/nearby sensors
    (started === true ? collisionStart : collisionEnd).push(
      bodyKey1.startsWith("npc")
        ? { npcKey: bodyKey1.slice("npc ".length), otherKey: bodyKey2 }
        : { npcKey: bodyKey2.slice("npc ".length), otherKey: bodyKey1 },
    );
  });

  if ((collided as boolean) === true) {
    self.postMessage({
      type: "npc-collisions",
      collisionStart,
      collisionEnd,
    } satisfies WW.MsgFromWorker);
  }
  return collisionStart;
}

/** One `Cuboid` per box kind in front of an npc, from each kind's `[from, to, side, runAhead]` */
function createDynamicBoxes(boxSizes: number[]) {
  const state = workerStore.getState();
  const h = state.agentHeight / 2;
  state.dynamicBoxes = Array.from({ length: boxSizes.length / 4 }, (_, k) => {
    const [from, to, side, runAhead] = boxSizes.slice(4 * k, 4 * k + 4);
    return { from, to, runAhead, shape: new RAPIER.Cuboid(side, h, (to - from) / 2) };
  });
}

/**
 * Each box in front of an npc that anyone is in, `heed`'s along their heading, the rest along their facing.
 * `boxed` is `[uid, x, z, facing, heading, boxKinds, …]`. `runningBoxBit` adds a box's `runAhead` to its far end
 */
export function npcsInBoxes(state: WorkerStoreState, boxed: number[]) {
  const hits = [] as WW.NpcBoxesResponse["hits"];
  /** Who is in the box being cast, reused for each */
  const found = [] as string[];
  const onHit = (collider: RAPIER.Collider) => {
    const key = state.bodyHandleToKey.get(collider.parent()?.handle ?? -1);
    if (key?.startsWith("npc ") === true) found.push(key.slice("npc ".length));
    return true;
  };
  boxAt.y = state.agentHeight / 2;
  for (let i = 0; i < boxed.length; i += 6) {
    const bodyKey = state.bodyUidToKey[boxed[i]];
    const own = state.bodyKeyToBody.get(bodyKey);
    if (own === undefined) continue;
    const [x, z, facing, heading, kinds] = boxed.slice(i + 1, i + 6);
    for (let kind = 0; kind < state.dynamicBoxes.length; kind++) {
      if ((kinds & (1 << kind)) === 0) continue;
      const { from, to, runAhead, shape } = state.dynamicBoxes[kind];
      const way = npcBoxKinds[kind] === "heed" ? heading : facing;
      [boxTurn.y, boxTurn.w] = [Math.sin(way / 2), Math.cos(way / 2)];
      const ahead = (kinds & runningBoxBit) === 0 ? 0 : runAhead;
      const mid = (from + to + ahead) / 2;
      shape.halfExtents.z = (to - from + ahead) / 2;
      [boxAt.x, boxAt.z] = [x - Math.sin(way) * mid, z - Math.cos(way) * mid];
      found.length = 0;
      const { EXCLUDE_FIXED } = RAPIER.QueryFilterFlags;
      state.world.intersectionsWithShape(boxAt, boxTurn, shape, onHit, EXCLUDE_FIXED, undefined, undefined, own);
      if (found.length > 0) hits.push([bodyKey.slice("npc ".length), kind, found.slice()]);
    }
  }
  return hits;
}

/** A box's centre and its turn about the vertical, reused by `npcsInBoxes` */
const boxAt = { x: 0, y: 0, z: 0 };
const boxTurn = { x: 0, y: 0, z: 0, w: 1 };

/** Steps, then reports each npc already inside a new sensor as entering it: rapier never does */
export function stepWithin(state: WorkerStoreState, sensors: RAPIER.RigidBody[]) {
  const started = stepWorld(state);
  const collisionStart = npcsWithin(state, sensors).filter(
    (p) => started.some((s) => s.npcKey === p.npcKey && s.otherKey === p.otherKey) === false,
  );
  if (collisionStart.length > 0)
    self.postMessage({ type: "npc-collisions", collisionStart, collisionEnd: [] } satisfies WW.MsgFromWorker);
}

/** Reports each npc inside a sensor about to be removed as leaving it: rapier never does */
export function exitWithin(state: WorkerStoreState, sensors: RAPIER.RigidBody[]) {
  const collisionEnd = npcsWithin(state, sensors);
  if (collisionEnd.length > 0)
    self.postMessage({ type: "npc-collisions", collisionStart: [], collisionEnd } satisfies WW.MsgFromWorker);
}

/** Each npc inside one of `sensors`, as rapier last stepped them */
function npcsWithin(state: WorkerStoreState, sensors: RAPIER.RigidBody[]) {
  const within = [] as WW.NpcCollisionResponse["collisionStart"];
  for (const sensor of sensors) {
    const otherKey = state.bodyHandleToKey.get(sensor.handle);
    if (otherKey === undefined) continue;
    state.world.intersectionPairsWith(sensor.collider(0), (collider) => {
      const bodyKey = state.bodyHandleToKey.get(collider.parent()?.handle ?? -1);
      if (bodyKey?.startsWith("npc ") === true) within.push({ npcKey: bodyKey.slice("npc ".length), otherKey });
    });
  }
  return within;
}
