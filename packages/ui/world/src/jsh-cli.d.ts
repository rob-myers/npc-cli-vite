declare namespace JshCli {
  type Event =
    | { key: "carried"; npcKey: string }
    | {
        /** An item of `kind` changed hands, after their reach: taken up, else put down, maybe on the floor */
        key: "item-handled";
        npcKey: string;
        kind: string;
        taken: boolean;
        floor: boolean;
        /** An ammo case's ammo kind, e.g. `shell` */
        ammo?: string;
      }
    | { key: "decor-created"; decorKeys: string[] }
    | { key: "decor-removed"; decorKeys: string[] }
    | { key: "decor-ready" }
    | { key: "disabled" }
    | ({ key: "door-open" | "door-closed" | "door-opening" | "door-closing"; open: boolean } & ReturnType<
        import("./components/Doors").State["decodeInstanceId"]
      >)
    | ({ key: "door-locked" | "door-unlocked"; locked: boolean } & ReturnType<
        import("./components/Doors").State["decodeInstanceId"]
      >)
    | {
        /** A door was held or let go, or its `auto` or `proximity` changed */
        key: "door-toggled";
        gdKey: Geomorph.GmDoorKey;
        what: "held" | keyof import("./service/storage").DoorFlags;
        on: boolean;
      }
    | {
        /** A locked door refused to open for `npcKey`, who would have walked through it */
        key: "door-denied";
        gdKey: Geomorph.GmDoorKey;
        npcKey: string;
      }
    | { key: "enabled" }
    | ({ key: "enter-collider"; npcKey: string } & BaseColliderEvent)
    | { key: "enter-doorway"; npcKey: string; gmRoomId: Geomorph.GmRoomId; nextGmRoomId: Geomorph.GmRoomId }
    | {
        key: "enter-room";
        npcKey: string;
        gmRoomId: Geomorph.GmRoomId;
        /** Turned around in doorway and re-entered? */
        reEntered: boolean;
      }
    | ({ key: "exit-collider"; npcKey: string } & BaseColliderEvent)
    | {
        /** `onChangeMap` began, before the outgoing map's npcs are removed */
        key: "map-changing";
      }
    | {
        /** A map's key changed (DEV), so per-map state follows it — see `w.renameMap` */
        key: "map-renamed";
        from: string;
        to: string;
      }
    | {
        /** The map's pending keys have stopped changing i.e. it is ready */
        key: "map-settled";
      }
    | { key: "nav-updated" }
    | {
        /** The map's saved npcs are back, so whoever is missing is gone — see `restoreNpcs` */
        key: "npcs-restored";
      }
    | {
        /** This world's multiplayer role or connection phase changed — see `use-world-net` */
        key: "net-changed";
        mode: "idle" | "server" | "client";
        phase: string;
      }
    | PickEvent
    | { key: "removed-npcs"; npcKeys: string[] }
    | {
        /** Somebody was made the player, or the player's npc was removed (`null`) */
        key: "set-player";
        playerKey: null | string;
      }
    | { key: "spawned"; npcKey: string; gmRoomId: Geomorph.GmRoomId; spawns: number }
    | { key: "spawned-many"; npcKeys: string[] }
    | { key: "speech"; id: number; npcKey: string; words: string; epochMs: number; to?: string[]; speakers?: string[] }
    /** Line `id` of `npcKey` is said: the chunks each heard, by npcKey — see `docs/speech.md` */
    | { key: "speech-heard"; id: number; npcKey: string; heard: Record<string, number[]> }
    /** The player, `npcKey`, asks `to` to say line `id` again. Something, e.g. jsh `comms`, answers */
    | { key: "speech-repeat"; id: number; npcKey: string; to: string }
    | {
        /** `npcKey` asked `to` something, offering `replies` by key — see `WorldSpeech` */
        key: "talk-ask";
        threadKey: string;
        npcKey: string;
        to: string;
        text: string;
        replies: string[];
      }
    | { key: "talk-bye"; threadKey: string; npcKey: string; to: string }
    | {
        /** The player pressed reply `choice` to the ask of `to`. Something, e.g. jsh `comms`, tests its `needs` */
        key: "talk-choose";
        threadKey: string;
        npcKey: string;
        to: string;
        choice: string;
        needs: string[];
      }
    | {
        /** Reply `choice` was refused, its `failed` needs flashed */
        key: "talk-refused";
        threadKey: string;
        npcKey: string;
        to: string;
        choice: string;
        failed: string[];
      }
    | {
        /** `npcKey` answered the ask of `to` with reply `choice` */
        key: "talk-reply";
        threadKey: string;
        npcKey: string;
        to: string;
        choice: string;
      }
    | { key: "talk-tell"; threadKey: string; npcKey: string; to: string; text: string }
    /** `auto` when a behaviour asked for the move, e.g. sidestep */
    | { key: "started-moving"; npcKey: string; auto?: boolean }
    | {
        /** `npcKey`, idle, overlaps `otherKey`, so steps off them */
        key: "npc-overlap";
        npcKey: string;
        otherKey: string;
      }
    | {
        /** Arrived, or the move was stopped — not one cut short by the next move */
        key: "stopped-moving";
        npcKey: string;
      }
    | {
        /** Their guns were raised, else lowered */
        key: "guns";
        armed: boolean;
        npcKeys: string[];
      }
    | {
        /** Their phaser was put away, else drawn into their hand */
        key: "gun-stowed";
        npcKey: string;
        stowed: boolean;
      }
    | {
        /** The gun in their hand was swapped for another they carry, there and then */
        key: "gun-swapped";
        npcKey: string;
      }
    | {
        /** A shot left `by`'s phaser: at someone as its beam locks on, else along its aim */
        key: "gun-fired";
        by: string;
      }
    | {
        /** No shot left `by`'s gun: it was empty */
        key: "gun-empty";
        by: string;
      }
    | {
        /** A reload of `npcKey`'s gun began, else it is `done` */
        key: "gun-reload";
        npcKey: string;
        done: boolean;
      }
    | {
        /** A guard on a patrol saw someone they watch for — jsh `act patrol` */
        key: "guard-spotted";
        npcKey: string;
        seen: string;
        /** The graph walked, e.g. `graph/test-patrol`, else `null` for an unsaved path */
        graph: null | string;
      }
    | {
        /** How `npcKey` made way for `walker`, or `none` and why not — jsh `sidestep` */
        key: "sidestep";
        npcKey: string;
        walker: string;
        kind: string;
        /** Whether they found room to, as `kind` asked */
        ok: boolean;
        reason: string;
        /** Lines `sidestep --debug` draws: `[x, y, height]` on the xz plane */
        draw: {
          points: [number, number, number][];
          /** What it shows, which `--debug` colours for the theme */
          role: string;
          opacity?: number;
          discRadius?: number;
          dash?: number;
        }[];
      }
    | {
        /** A shot at no one ended: on a wall, door, obstacle or shield, else `alongMax` metres out */
        key: "gun-struck";
        by: string;
        at: { x: number; y: number; z: number };
        what: import("./service/gun-beam").StruckKind;
        /** What it struck, if decor */
        decorKey: null | string;
      }
    | {
        /** A phaser's beam reached `part` of them, and `clip` is its effect: `null` if their skin's `ignoreHits` has it */
        key: "npc-hit";
        npcKey: string;
        part: string;
        clip: null | import("./components/NPCs").AnimationClipKey;
      }
    | ({
        /** A phaser shot at them landed, or not: a `hit` also sends `npc-hit` */
        key: "npc-shot";
        outcome: ShotOutcome;
      } & Shot)
    | {
        /** A wounded robot sparked at the wound — see `npc-wounded` */
        key: "npc-sparked";
        npcKey: string;
      }
    | {
        /** Falling dead, their body hit the floor — see `tickFall` */
        key: "npc-fell";
        npcKey: string;
      }
    | {
        /** A foot of theirs came down on a corpse — see `npc-over-body` */
        key: "corpse-stepped";
        npcKey: string;
      }
    | {
        /** Their hurt clip changed, e.g. a pain clip went on to `collapsed`: `null` is released */
        key: "npc-hurt";
        npcKey: string;
        clip: null | import("./components/NPCs").AnimationClipKey;
        /** Killed: held still once the pain clip ends */
        dead: boolean;
      }
    | {
        /** Decked, they came round and are part-way up — see `tickWoke` */
        key: "npc-woke";
        npcKey: string;
      }
    | {
        /** Shoved by `by`: they stumble `way`, or with `down` are knocked over — see `docs/scp-attacks.md` */
        key: "npc-shoved";
        npcKey: string;
        by: string;
        down: boolean;
        way: StumbleWay;
      }
    | {
        /** Engulfed by `by`: they are gone — see `docs/scp-attacks.md` */
        key: "npc-engulfed";
        npcKey: string;
        by: string;
      }
    | {
        /** Masked by `by`: they wear scp-035's mask now, and `by` is brain dead — see `docs/scp-attacks.md` */
        key: "npc-masked";
        npcKey: string;
        by: string;
      }
    | {
        /** Touched dead by scp-049 `by`, they have risen `as` a 049-2 — see `docs/scp-attacks.md` */
        key: "npc-cured";
        npcKey: string;
        by: string;
        as: string;
      }
    | {
        /** Clawed by a 049-2 `by`: hurt — see `docs/scp-attacks.md` */
        key: "npc-clawed";
        npcKey: string;
        by: string;
      }
    | {
        /** Mauled dead by scp-096 `by` — see `docs/scp-attacks.md` */
        key: "npc-mauled";
        npcKey: string;
        by: string;
      }
    | {
        /** Slashed by scp-106 `by`: hurt — see `docs/scp-attacks.md` */
        key: "npc-slashed";
        npcKey: string;
        by: string;
      }
    | {
        /** Shoved by `by` into portal `portalKey`, falling into its pocket — see `docs/scp-attacks.md` */
        key: "npc-pocketed";
        npcKey: string;
        by: string;
        portalKey: string;
      }
    | {
        /** Stepped into, or out of, the pocket beyond portal `portalKey` — see `docs/portals.md` */
        key: "entered-portal" | "exited-portal";
        npcKey: string;
        portalKey: string;
      }
    | {
        /** About to look at (if close enough), then fade onto, a free doable */
        key: "npc-pre-do";
        npcKey: string;
      }
    | {
        /** Started doing `decorKey`, else (`null`) nothing */
        key: "npc-do";
        npcKey: string;
        decorKey: string | null;
      }
    | { key: "requested-physics" }
    | {
        /** Try close door after countdown and keep trying thereafter */
        key: "try-close-door";
        gdKey: Geomorph.GmDoorKey;
        meta?: Meta;
      }
    | {
        /** The rooms in view have changed — the debug room outlines follow it */
        key: "update-faded-rooms";
      }
    | {
        /** The spots overlay was turned on or off — see jsh `spots show` */
        key: "spots-overlay";
        shown: boolean;
      }
    | {
        /** A spot right-clicked on the World's overlay, for the Decorator to choose */
        key: "spot-chosen";
        spotKey: string;
      }
    | {
        /** Something about them shown on or off changed: lit, breathing, or a speech menu toggle e.g. picked */
        key: "npc-toggled";
        npcKey: string;
      }
    | {
        /** Their pose changed, e.g. walking, idling or sitting — see `anim.setPose` */
        key: "npc-posed";
        npcKey: string;
      };

  /** A phaser shot by `by` at `npcKey`'s `part` */
  type Shot = { by: string; npcKey: string; part: null | string };
  /** How a shot at someone ends: one whose line meets no part of them passes, and has none */
  type ShotOutcome = "hit" | "wounded" | "pacified" | "decked" | "koed" | "ghost" | "static" | "armour" | "kill";

  type ObjectPickKey = import("./service/pick").ObjectPickKey;
  type GroundPoint = import("./service/geometry").GroundPoint;
  type PointAnyFormat = import("./service/geometry").PointAnyFormat;

  type BaseColliderEvent =
    | { type: "circle" | "rect"; meta: Meta }
    | { type: "nearby" | "inside"; meta: Meta<Geomorph.GmDoorId> };

  type PickEvent = {
    key: "picked";
    clickId?: string;
    /** Which world the pick happened in — a client's forwarded picks carry its key */
    srcWorld?: `world-${number}`;
    meta: import("./components/WorldView").Picked & { nav: boolean; do: boolean };
    gmRoomId: Geomorph.GmRoomId | null;

    /** Was previous pointerdown held down long? */
    longDown: boolean;
    /** Was right mouse button being pressed?  */
    rightDown: boolean;
    /** Was shift key being pressed?  */
    shiftKey: boolean;
    /** The pointer drifted between down and up, e.g. dragging the camera: only `pick --drift` takes it */
    drifted?: boolean;
  } & ({ x: number; y: number; z: number } & Pick<import("three").Intersection, "distance" | "faceIndex" | "normal"> & {
      point: import("three").Vector3Tuple;
    });

  type NpcPickEvent = PickEvent & { meta: JshCli.PickEvent["meta"] & { type: "npc" } };

  type EnterColliderEvent = Extract<Event, { key: "enter-collider" }>;
  type ExitColliderEvent = Extract<Event, { key: "exit-collider" }>;

  type SpawnOpts = {
    npcKey: string;
    /**
     * - Navigable points always on ground
     * - Doable points may be above ground via `meta.y`.
     */
    at?: MaybeMeta<PointAnyFormat>;
    angle?: number;
    /** Position to look towards: overrides `angle` */
    facing?: PointAnyFormat;
    // /**
    //  * Skin to apply.
    //  * - `string` for skin shortcuts e.g. `mtf-0` or `mtf-0/-///`
    //  * - object permits brace-expansion of keys.
    //  */
    // as?: string | Record<string, SkinReMapValue>;
    /**
     * A skin's key, else a prefix e.g. `r`, else defaultSkinKey.
     * A piped `spawn` cycles through a prefix's matches.
     */
    as?: string;
    /** Spawned dead, lying in this clip, else `true` for one by their posture. Off the navmesh too */
    dead?: boolean | string;
  };

  type SpawnManyOpts = {
    /** Default "npc" */
    baseKey?: string;
    keys?: string[];
    ats: MaybeMeta<JshCli.PointAnyFormat>[];
    /**
     * Entries either:
     * - Radians, CW from north viewed from above
     * - an `JshCli.PointAnyFormat`
     */
    looks?: (number | JshCli.PointAnyFormat)[];
    skins?: string[];
    /** Skip any `w.npc.spawn` would refuse, or past a room's `maxWalkers`, returning why */
    verify?: boolean;
  };

  /** Where a point would spawn them, with the `error` that `w.npc.spawn` would throw */
  type SpawnCheck = {
    closePolyResult?: import("navcat").FindNearestPolyResult;
    doResult: FindDoMetaResult;
    error: null | "occupied" | "not placable" | "must be in some room";
    gmRoomId: null | Geomorph.GmRoomId;
  };

  /** An item mounted from outside the World, e.g. by jsh, which a SkipNet pane shows */
  type SkipNetItem = { key: string; title: string; Component: import("react").ComponentType };

  /** `npcKey` shoves `at`, who stumbles away `by` metres, else with `deck` is knocked over alive. `wait` for its effect to end — see `w.e.shove` */
  type ShoveOpts = {
    npcKey: string;
    at: string;
    deck?: boolean;
    kill?: boolean;
    wait?: boolean;
    by?: number;
    /** A portal's key: they are shoved to it, and fall in — see `npc-portal` */
    into?: string;
    signal?: AbortSignal;
  };

  /** `npcKey` leaps onto `at`, who is gone — see `jsh/world/scp/scp-017` */
  type EngulfOpts = { npcKey: string; at: string };

  /** `npcKey`, wearing scp-035's mask, passes it to `at` — see `jsh/world/scp/scp-035` */
  type MaskOpts = { npcKey: string; at: string; signal?: AbortSignal };

  /** `npcKey`, wearing scp-049's skin, touches `at`, who dies and rises a 049-2, else harmlessly — see `jsh/world/scp/scp-049`, `w.e.touchFace` */
  type TouchOpts = { npcKey: string; at: string; signal?: AbortSignal };

  /** `npcKey`, a 049-2, claws `at` — see `jsh/world/scp/scp-049` */
  type ClawOpts = { npcKey: string; at: string; signal?: AbortSignal };

  /** `npcKey`, wearing scp-096's skin, screams, sprints at `at` and mauls them — see `jsh/world/scp/scp-096` */
  type MaulOpts = { npcKey: string; at: string; signal?: AbortSignal };

  /** `npcKey`, wearing scp-106's skin, slashes `at` and takes them into a portal — see `jsh/world/scp/scp-106` */
  type PocketAttackOpts = { npcKey: string; at: string; signal?: AbortSignal };

  /** `npcKey` pulls `at` a step, else off their seat, bed or doable, `smooth` without flailing — see `w.e.pull` */
  type PullOpts = { npcKey: string; at: string; by?: number; smooth?: boolean; signal?: AbortSignal };

  /** `npcKey` goes in or out by a portal, `at` its key: out, by default the one they went in by — see `npc-portal` */
  type PortalOpts = { npcKey: string; at?: string; signal?: AbortSignal };

  /** `npcKey` walks after `at`, waiting `gap` metres off, running if `fast`, until `until()` holds — see `w.e.follow` */
  type FollowOpts = {
    npcKey: string;
    at: string;
    gap?: number;
    fast?: boolean;
    until?: () => boolean;
    signal?: AbortSignal;
  };

  /** Which way a shove stumbles them, in their own frame */
  type StumbleWay = "back" | "forward" | "left" | "right";

  /** Something an npc does, or has done to the World, through `w.e.act` alone, so lockstep may record it */
  type NpcAction = (
    | {
        /** Looks, applied each tick by posture: sat or lain they turn their head */
        type: "look";
        /** A point, an npc, a heading (world angle), the pointer, else `null` to end the look */
        at: null | "pointer" | string | number | Geom.VectJson;
        /** `"on"` its base, kept till ended. Seconds, or `"over"` till replaced, over the base. Else a turn once */
        hold?: number | "on" | "over";
        /** A turn once, this many times faster than usual */
        rate?: number;
      }
    | {
        /** Crouches, or stands */
        type: "crouch";
        /** `0` stood, `1` half crouched, `2` full */
        level: 0 | 1 | 2;
      }
    | {
        /** Goes down on their belly, or rises into a full crouch */
        type: "crawl";
        on: boolean;
      }
    | {
        /** Shows a clip whole, as jsh `pose … as:`, e.g. `lean_wall`, which finds a wall first */
        type: "pose";
        clip: AnimationClipKey;
      }
    | {
        /** Runs, or walks */
        type: "hurry";
        /** Else it flips */
        on?: boolean;
        /** The player's double tap: ended as the move keys are let go, and never over a run of their own */
        tap?: boolean;
      }
    | {
        /** Keeps their facing as they move, or not */
        type: "strafe";
        /** Else it flips */
        on?: boolean;
      }
    | {
        /** Raises their gun, or lowers it */
        type: "arm";
        /** Neither: raised, unlocked if locked on, else lowered */
        on?: boolean;
      }
    | {
        /** Lowered, raises it. Raised, fires, or an automatic starts */
        type: "fire";
        /** A single shot: `false` if none left */
        once?: boolean;
      }
    | {
        /** An automatic's fire ends, as its trigger is let go */
        type: "ceaseFire";
      }
    | {
        /** Reloads their gun from spares: `false` if it cannot */
        type: "reload";
      }
    | {
        /** Levels their gun, letting go of a held aim */
        type: "level";
      }
    | {
        /** Moves their held aim onto another part of whom it is on */
        type: "aimPart";
        part: string;
      }
    | {
        /** Draws another gun of theirs, holstering the one in hand */
        type: "draw";
        gunKey: string;
      }
    | {
        /** Puts their gun away */
        type: "stow";
      }
    | {
        /** Draws their stowed gun, lowered */
        type: "unstow";
      }
    | {
        /** Raises psi, or lowers it. Raising needs psi */
        type: "psi";
        /** Else it flips */
        on?: boolean;
      }
    | {
        /** Puts an item down: `false` with nowhere to put it */
        type: "dropItem";
        name: string;
      }
    | {
        /** Puts spares of an ammo kind down: `false` with nowhere to put them */
        type: "dropAmmo";
        ammo: string;
      }
    | {
        /** Adds spares of an ammo kind, returning how many */
        type: "ammo";
        ammo: string;
        count: number;
      }
    | {
        /** Firing spends nothing, for everyone: by no one (`null`) */
        type: "infiniteAmmo";
        on: boolean;
      }
    | {
        /** Opens, shuts, locks or holds a door */
        type: "door";
        gdKey: Geomorph.GmDoorKey;
        op: "open" | "close" | "toggle" | "lock" | "unlock" | "toggleLock" | "hold" | "letGo";
        /** Then held, else let go — see `w.door.setHeld` */
        held?: boolean;
        /** By no one, e.g. a game master's press, so access is not asked */
        keyless?: boolean;
      }
  ) & {
    /** A behaviour's, which a recording leaves out: a replay has the behaviour ask again */
    auto?: boolean;
  };

  /** The player's input read each tick: the move keys held (`keys` as `"wa"`), and the pointer's floor point in gaze mode */
  type PlayerSample = { keys: string; moving: boolean; pointer: null | { x: number; z: number } };

  type MoveOpts = {
    npcKey: string;
    to: MaybeMeta<JshCli.PointAnyFormat>;
    arrive?: boolean;
    fast?: boolean;
    /** Back away: face whence they came, slower, never running */
    backwards?: boolean;
    /** Back away from a target close behind them, rather than turning round — see `npcConfig.dist.backStep` */
    backstep?: boolean;
    /** Keep their facing, the gait blended by heading — by default whilst `npc.anim.face.aim` */
    strafe?: boolean;
    /** A target neither doable nor navigable becomes the navigable point nearest it, rather than throwing */
    near?: boolean;
    /** A push, e.g. a sidestep's: it moves them even whilst stood pacified, or collapsed */
    shove?: boolean;
    /** Asked by a behaviour, e.g. sidestep, not by input: `lockstep record` leaves it out, as the behaviour asks again */
    auto?: boolean;
    /** What asked for it: by default `move`, a move of its own. Else the World's own code, which a lockstep replay leaves to ask again */
    src?: "move" | "moveOntoDoable" | "withDeath" | "makeWayFor" | "clearOffBody";
    /** Fade onto or off a doable however far. Else only within `doableLook`, walking the rest */
    far?: boolean;
    /** Half crouched, sneak rather than stride: for this move alone */
    sneak?: boolean;
    /** Walk onto the target, within `dist.arriveMin`, rather than stopping short */
    exact?: boolean;
  };
  /** Whilst strafing, a look eases them round without stopping — see `npc.anim.face.aim` */
  type LookOpts = {
    /** An npcKey, a point, or a world angle (`rotation.y`, radians) */
    at: string | number | MaybeMeta<JshCli.PointAnyFormat>;
    minMs?: number;
    immediate?: boolean;
    /** Turn this many times faster than usual, e.g. startled */
    rate?: number;
  };

  type RaycastResult = {
    success: boolean;
    hit: null | Geom.VectJson;
    hitDoor: null | Geomorph.GmDoorKey;
    doors: Geomorph.GmDoorKey[];
    /** Decor keys of the shields it passed, nearest first, which stop no ray */
    shields: string[];
    /** The obstacles it passed, nearest first, which stop no ray: `dist` is metres from its start */
    obstacles: (WW.RaycastObstacle & { gmId: number })[];
    /** The decor it passed that stops a shot, nearest first, which stops no ray: as `obstacles` */
    decor: { decorKey: string; top: number; bottom: number; dist: number; leave: number }[];
    /** The rooms it passes through, in order: its first, then each beyond a door or window */
    rooms: Geomorph.GmRoomKey[];
    /** Metres from its start to where each of `rooms` begins */
    roomsFrom: number[];
    /** How many windows it passed */
    windows: number;
    /** Metres from its start to where a hull window first lets it out of the ship, which stops it not */
    out: null | number;
    /** Metres from its start to the first window it passed, which stops it not */
    window: null | number;
    /** Asked for by the rays overlay */
    debug?: RaycastDebug;
  };

  type RaycastDebug = {
    /** Metres along it to each door, window, obstacle or decor edge it crossed before it stopped */
    crossings: number[];
  };

  type NpcLabelStyle = {
    color: string;
    speaking: boolean;
    /** Square brackets round their name, e.g. jsh's `lastPicked` */
    bracketed?: boolean;
    /** `1` by default. Lower fades it, e.g. as scp-017 leaps into someone */
    opacity?: number;
  };

  type FindDoMetaResult = {
    type: "none" | "occupied" | "use-current" | "next-free";
    meta: Meta<BaseDoableMeta>;
  };

  type BaseDoableMeta = { decorKey?: string; groundPoint?: Geom.VectJson; y?: number; orient?: number };

  type Npc = import("./components/npc").Npc;

  type AnimationClipKey = import("./components/NPCs").AnimationClipKey;

  type NpcLast = {
    /** Target ground point */
    dst: MaybeMeta<Geom.VectJson>;
    /** Look target */
    look: Geom.VectJson | number;
    /** Seen blocking area in navmesh */
    blockingArea: number;
    /** Target room */
    dstGrId: Geomorph.GmRoomId | null;
    /** World time (seconds) when NPC last became idle */
    idleTime: number;
    /** World time (seconds) when the current move started */
    moveTime: number;
    /** Position (used in stuck detection)  */
    point: Geom.VectJson;
    /** Game time `point` was taken */
    pointSecs: number;
    /** Ground covered per second over the last `stuckWindow` of a move, which paces the gait */
    headway: number;
    /** Stuck detection: how long barely moving; the nearest to `dst` yet, and how long since */
    stuckAccum: number;
    nearest: number;
    nearestAccum: number;
    /** Seconds idle overlapping another — see `updateIdleOverlap` */
    overlapAccum: number;
    /** Where they last stepped off another, until the overlap ends or they move away */
    overlapAt: null | Geom.VectJson;
    /** Distance to `dst` when the current move started */
    targetDistance: number;
    unreachableResult: null | NpcUnreachableResult;
  };

  type NpcUnreachableResult = { blockingGdKey: Geomorph.GmDoorKey; nearbyPoint: Geom.VectJson };
}
