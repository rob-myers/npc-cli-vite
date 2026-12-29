declare namespace WW {
  /** To the physics worker — `worker/physics.worker.ts` */
  type MsgToWorker = { type: "ping" } | PhysicsMsgToWorker;

  /** To the nav worker — `worker/nav.worker.ts` */
  type MsgToNavWorker =
    | { type: "ping" }
    | {
        /** To bulk alone, which sends it back */
        type: "request-tiled-navmesh";
        mapKey: string;
        /** The layout it is for, sent back with the navmesh */
        gmsHash: number;
        gmGeoms: WW.GmGeomForNav[];
        /** Each doable, whose sides are sent back too */
        doables: NavDoable[];
      }
    | {
        /** A navmesh made already: bulk's to fast, or main's to a respawned pair. Nothing is sent back */
        type: "set-navmesh";
        navMesh: import("navcat").NavMesh;
      }
    | {
        /** The walls and obstacles rays meet, per map: to both, before bulk makes the navmesh */
        type: "set-raycast-statics";
        gmGeoms: WW.GmGeomForNav[];
        rayCast: RaycastSetupData;
      }
    | RoomGraphMsgToWorker
    | {
        /** Every shield there is, in world space: a ray notes those it passes */
        type: "set-raycast-shields";
        shields: { key: string; points: Geom.VectJson[] }[];
      }
    | {
        /** The decor that stops a shot: all of it if `full`, else `boxes` added or replaced and `removed` gone */
        type: "set-raycast-decor";
        full: boolean;
        boxes: RayDecor[];
        removed: string[];
      }
    | {
        /** Every door, as `Doors` builds them: on each build, and to a fresh worker */
        type: "set-raycast-doors";
        doors: RayDoor[];
      }
    | {
        /** Doors whose open ratio changed, by gdKey: posted only whilst they move */
        type: "set-door-ratios";
        ratios: { [gdKey: string]: number };
      }
    | {
        /** Answered by a `NavWorkerReply` whose `output` is a `JshCli.RaycastResult` */
        type: "get-raycast";
        uid: string;
        src: Geom.VectJson;
        dst: Geom.VectJson;
        /** The room `src` is in */
        grKey: Geomorph.GmRoomKey;
        /** Answer with `debug` too, for the rays overlay */
        debug?: boolean;
      }
    | {
        /** Answered by a `NavWorkerReply` whose `output` has a `JshCli.RaycastResult` per cast, `null` where it failed */
        type: "get-raycasts";
        uid: string;
        casts: Omit<GetRaycast, "type" | "uid">[];
      };

  type RoomGraphMsgToWorker =
    | {
        /** The room graph itself, on map change and on worker reload */
        type: "request-room-graph";
        mapKey: string;
        /** `gmRoomGraph.plainJson()`, rebuilt worker-side into a real `GmRoomGraph` */
        roomGraph: Graph.GmRoomGraphJson;
      }
    | {
        /** Can this npc reach `dstIndex` from `srcIndex`, given the doors they may pass? */
        type: "request-unreachable";
        uid: string;
        srcIndex: number;
        dstIndex: number;
        /** Node indices of the doors this npc has been granted */
        accessDoorIndices: number[];
        /**
         * Which doors are locked, and which stand open — a flag per NODE index, so a door's state
         * is read at the same index the graph knows it by. Sent with every query rather than as it
         * changes: doors open and close constantly, and this way nothing has to stay in step
         */
        locked: Uint8Array;
        open: Uint8Array;
      };

  type RequestRoomGraph = Extract<RoomGraphMsgToWorker, { type: "request-room-graph" }>;
  type RequestUnreachable = Extract<RoomGraphMsgToWorker, { type: "request-unreachable" }>;

  type PhysicsMsgToWorker =
    | {
        type: "add-physics-npcs";
        npcs: NpcDef[];
      }
    | {
        type: "add-physics-colliders";
        colliders: PhysicsColliderDef[];
      }
    | {
        type: "get-physics-debug-data";
      }
    | {
        type: "remove-physics-bodies";
        bodyKeys: WW.PhysicsBodyKey[];
      }
    | {
        type: "remove-physics-colliders";
        colliders: { type: "circle" | "rect"; colliderKey: string }[];
      }
    | {
        // 🔔 Float32Array caused issues i.e. decode failed
        type: "send-npc-positions";
        /** `[uid, x, y, z, facing, heading, boxKinds, …]`: a bit per box in front, ordered as `npcBoxKinds`, then `runningBoxBit` */
        positions: Float64Array;
      }
    | {
        type: "setup-physics";
        mapKey: string;
        npcs: NpcDef[];
        doors: PhysicsDoorDef[];
        runtimeColliderDefs: WW.PhysicsColliderDef[];
        /** `[from, to, side, runAhead]` of each box kind, ordered as `npcBoxKinds` (`npcBoxDims`) */
        boxSizes: number[];
      };

  type AddPhysicsColliders = Extract<PhysicsMsgToWorker, { type: "add-physics-colliders" }>;
  type AddPhysicsNPCs = Extract<PhysicsMsgToWorker, { type: "add-physics-npcs" }>;
  type GetPhysicsDebugData = Extract<PhysicsMsgToWorker, { type: "get-physics-debug-data" }>;
  type RemovePhysicsBodies = Extract<PhysicsMsgToWorker, { type: "remove-physics-bodies" }>;
  type RemovePhysicsColliders = Extract<PhysicsMsgToWorker, { type: "remove-physics-colliders" }>;
  type SendNpcPhysicsPositions = Extract<PhysicsMsgToWorker, { type: "send-npc-positions" }>;
  type SetupPhysicsWorld = Extract<PhysicsMsgToWorker, { type: "setup-physics" }>;
  type GetRaycast = Extract<MsgToNavWorker, { type: "get-raycast" }>;
  type GetRaycasts = Extract<MsgToNavWorker, { type: "get-raycasts" }>;

  /** Colliders always on ground hence 2D position suffices */
  type PhysicsColliderDef = Geom.VectJson &
    PhysicsBodyGeom & {
      /** For gm decor this is a `decorKey`. */
      colliderKey: string;
      /** Only applicable when `type` is `"rect"` */
      angle?: number;
      userData?: Record<string, any>;
    };

  type PhysicsBodyGeom =
    | {
        /** Induces cylinder placed on floor with wall's height.  */
        type: "circle";
        radius: number;
      }
    | {
        /** Induces cuboid placed on floor with wall's height.  */
        type: "rect";
        /** x-ordinate */
        width: number;
        /** z-ordinate */
        height: number;
      };

  type NpcDef = {
    npcKey: string;
    position: import("three").Vector3Like;
  };

  /** From the physics worker */
  type MsgFromWorker = { type: "pong" } | { type: "worker-hot-module-reload" } | PhysicsMsgFromWorker;

  /** From the nav worker */
  type MsgFromNavWorker =
    | { type: "pong" }
    | {
        type: "worker-hot-module-reload";
        /** Only jsh's code changed, so the navmesh it last made still holds */
        keepNavMesh?: true;
      }
    | ({
        type: "tiled-navmesh-response";
        /** The layout it was made for */
        gmsHash: number;
        toNavTris: import("./worker/nav-util").GmFloorNavTris;
        /** DEV only, else empty */
        smallIslands: NavIsland[];
        doableSides: DoableSides;
      } & import("navcat/blocks").TiledNavMeshResult)
    | {
        type: "unreachable-result";
        uid: string;
        /** `null` iff the npc can get there — the door node they'd be stopped by otherwise */
        blocked: null | { doorIndex: number; roomIndex: number };
      };

  type PhysicsMsgFromWorker =
    | {
        type: "world-setup-response";
      }
    | {
        /** Bodies were added or removed, e.g. for the "colliders" overlay to refetch */
        type: "bodies-changed";
      }
    | {
        /** Each box in front of an npc that anyone stands in. Sent when there are some, or were last time */
        type: "npc-boxes";
        hits: [npcKey: string, kind: number, inside: string[]][];
      }
    | {
        type: "npc-collisions";
        collisionStart: { npcKey: string; otherKey: PhysicsBodyKey }[];
        collisionEnd: { npcKey: string; otherKey: PhysicsBodyKey }[];
      }
    | {
        type: "physics-debug-data-response";
        items: PhysicDebugItem[];
        /** [ux, uy, vx, vy, ...] */
        lines: number[];
      };

  type NpcCollisionResponse = Extract<MsgFromWorker, { type: "npc-collisions" }>;
  type NpcBoxesResponse = Extract<MsgFromWorker, { type: "npc-boxes" }>;
  type WorldSetupResponse = Extract<MsgFromWorker, { type: "world-setup-response" }>;
  type PhysicsDebugDataResponse = Extract<MsgFromWorker, { type: "physics-debug-data-response" }>;
  type TiledNavMeshResponse = Extract<MsgFromNavWorker, { type: "tiled-navmesh-response" }>;
  /** A doable in world coords. `front` if only got onto from there */
  type NavDoable = Geom.VectJson & {
    /** `{gmId}:{decorId}` */
    key: string;
    gmId: number;
    /** What it stands on, e.g. its chair */
    obstacleId: null | number;
    front: null | Geom.VectJson;
    /** Lain on, so measured from its bed's edge */
    lying: boolean;
  };
  /** Where a doable may be got onto from. One borrowed has the `at` and `refs` of the doable it is from */
  type DoableSide = {
    at: Geom.VectJson;
    /** A point to walk to each way round it, evenly from +x, and how near `at` a walker stops. `null` where something is between */
    stands: (null | (Geom.VectJson & { reach: number }))[];
    /** The polygons near enough to it with nothing between */
    refs: Set<import("navcat").NodeRef>;
  };
  /** By `NavDoable` key */
  type DoableSides = { [key: string]: DoableSide };
  /** A navmesh island no npc can walk out of, by its area in m² and its centre */
  type NavIsland = { area: number; at: Geom.VectJson };
  /** Which copy of the nav worker: `bulk` makes the navmesh and runs long ops, `fast` answers rays and quick queries */
  type NavRole = "bulk" | "fast";
  /** Another entry's request, answered by a `NavWorkerReply` with the same `uid` — see `NavWorker`'s `request` */
  type NavWorkerRequest = { type: string; uid: string };
  type NavWorkerReply = { uid: string; output?: unknown; error?: string };
  type UnreachableResult = Extract<MsgFromNavWorker, { type: "unreachable-result" }>;

  /**
   * Geomorph geometry for navigation mesh generation.
   * - We've carefully extracted the needed parts to avoid overlap with main thread.
   * - This avoids HMR issues e.g. on edit packages/ui/world/src/const.ts
   */
  type GmGeomForNav = {
    key: import("@npc-cli/media/starship-symbol").StarShipGeomorphKey;
    doorways: GmDoorwayForNav[];
    triangulation: Geom.TriangulationJson;
    determinant: number;
    worldBounds: Geom.RectJson;
    gridRect: Geom.RectJson;
    inverseMat3: Geom.AffineTransform;
    mat3: Geom.AffineTransform;
    mat4Array: number[]; // 16 numbers, column-major
  };

  type GmDoorwayForNav = {
    gmId: number;
    doorId: number;
    polygon: Geom.GeoJsonPolygon;
    /** Cut from the floor like a wall, rather than marked as a doorway */
    sealed: boolean;
  };

  type PhysicsDoorDef = {
    gdKey: `g${number}d${number}`;
    center: { x: number; y: number };
    angle: number;
    baseWidth: number;
    baseHeight: number;
  };

  type PhysicDebugItem = {
    parsedKey: PhysicsParsedBodyKey;
    userData: PhysicsUserData;
    position: import("three").Vector3Like;
    enabled: boolean;
  };

  type PhysicsParsedBodyKey =
    | ["npc" | "circle" | "rect", string]
    | ["nearby", Geomorph.GmDoorKey]
    | ["inside", Geomorph.GmDoorKey]; // sensor for door

  /**
   * Height is always fixed.
   */
  type PhysicsUserData = BasePhysicsUserData &
    (
      | { type: "npc"; radius: number }
      | { type: "cylinder"; radius: number }
      | { type: "cuboid"; width: number; depth: number; angle: number }
    );

  type BasePhysicsUserData = {
    bodyKey: WW.PhysicsBodyKey;
    /** This is the numeric hash of `bodyKey` */
    bodyUid: number;
    /** Custom UserData */
    custom?: Record<string, any>;
  };

  type PhysicsBodyKey =
    | `circle ${string}` // custom cylindrical collider
    | `npc ${string}` // npc {npcKey}
    | `nearby ${Geomorph.GmDoorKey}` // door neighbourhood
    | `inside ${Geomorph.GmDoorKey}` // inside door sensor
    | `rect ${string}`; // custom cuboid collider (possibly angled)

  type RaycastSetupData = {
    [gmKey: string]: {
      key: Geomorph.StarShipGeomorphKey;
      walls: Geom.GeoJsonPolygon[];
      /** Those off the floor, in the geomorph's own space */
      obstacles: (Omit<RaycastObstacle, "dist" | "leave"> & { outline: Geom.GeoJsonPolygon })[];
      /** Each window's centre line and its rooms, in the geomorph's own space: a ray passes it into the room beyond */
      windows: { seg: [Geom.VectJson, Geom.VectJson]; roomIds: (null | number)[] }[];
    };
  };

  /** A decor quad as a ray meets it: its outline in plan, world space, and its heights. See `quadBox` */
  type RayDecor = { decorKey: string; outline: Geom.VectJson[]; top: number; bottom: number };

  /** A door as a ray meets it: its centre line, the side its gap opens from, its rooms, how open it is */
  type RayDoor = {
    gdKey: Geomorph.GmDoorKey;
    src: Geom.VectJson;
    dst: Geom.VectJson;
    gapAtHighLambda: boolean;
    /** Either side; `null` beyond a hull door */
    grKeys: (null | Geomorph.GmRoomKey)[];
    ratio: number;
  };

  /** An obstacle a ray passed: its `top` and `bottom` metres off the floor. It is inside its outline from `dist` to `leave` metres */
  type RaycastObstacle = { obstacleId: number; top: number; bottom: number; dist: number; leave: number };
}
