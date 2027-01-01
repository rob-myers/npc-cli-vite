import type { UseStateRef } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { deltaAngle } from "maath/misc";
import type { FindNearestPolyResult } from "navcat";
import { crowd as crowdApi } from "navcat/blocks";
import * as THREE from "three/webgpu";
import { type EyeFrame, type EyesKey, eyeFrames } from "../const.both";
import {
  agentConfig,
  bladeConfig,
  breathConfig,
  crawlConfig,
  deathConfig,
  defaultBreathTune,
  defaultFadeSecs,
  defaultIdleAnimationClipKey,
  dragConfig,
  eyesConfig,
  fadeSecs,
  fidgetClipKeys,
  flinchConfig,
  gaitStride,
  headShakeConfig,
  hitConfig,
  hitFlinchConfig,
  killFlinchConfig,
  lieAim,
  lieHeadMaxRad,
  lieRoll,
  npcConfig,
  npcMaterialConfig,
  npcScale,
  poseConfig,
  recoilConfig,
  sitArmVia,
  sitTurn,
  stanceConfig,
  strafeEaseSecs,
  strafeSpeed,
  supportConfig,
  talkConfig,
  upperFadeSecs,
} from "../const.npc";
import { bodyOf, type CorpseBody, corpseCollider } from "../service/corpse-body";
import { helper } from "../service/helper";
import type { AnimationClipKey } from "./NPCs";
import type { Npc } from "./npc";
import {
  type Grasp,
  hitDowned,
  landDowned,
  newAttack,
  tickDowned,
  tickGrasp,
  tickStatueHold,
  tickWoke,
} from "./npc-attack";
import { newClutch, restoreWound, type SavedWound, takeClutch, tickClutch } from "./npc-clutch";
import type { BodyTest } from "./npc-crawl";
import { clearOffBody, dipHead, easeHeadDip, hasRoom, measureDipped, someoneOnBody } from "./npc-crawl";
import { restoreDead } from "./npc-death";
import {
  deadPoseOf,
  dieClips,
  type Fall,
  fallOf,
  fells,
  finishRise,
  fitDeath,
  highEnough,
  inTheWay,
  mirrorOf,
  pushedBack,
  rebindFall,
  riseClips,
  seatTopple,
  startFall,
  startRise,
  tickFall,
  tickSettle,
} from "./npc-fall";
import { type Flinch, flinch, tickFlinch, undoFlinch } from "./npc-flinch";
import { newIdle, resetIdle, tickIdle, turnHeadGlance } from "./npc-idle";
import { newLean, tickLean } from "./npc-lean";
import {
  type BodyHull,
  liftOverBody,
  markDoorways,
  newOverBody,
  removeCorpseCollider,
  tickOverBody,
  undoOverBody,
} from "./npc-over-body";
import { centreHeld, tickHeld } from "./npc-pair";
import { pushSlump, type Slump, tickSlump, undoSlump } from "./npc-slump";
import { letGo, newStance, takeStance, tickStance } from "./npc-stance";
import { type Palm, tickPalm } from "./npc-touch-face";
import { dropWallRest, leaveWall, restOnWall, tickWallRest } from "./npc-wall-rest";
import {
  limpScale,
  newWoundPose,
  robotic,
  tickWounded,
  undoWounded,
  type WoundPose,
  woundCrouches,
} from "./npc-wounded";

const emptyMixer = new THREE.AnimationMixer({} as THREE.Object3D);
/** Stands in until the gltf loads, and for a clip it lacks */
export const emptyAnimationClip = new THREE.AnimationClip("empty-animation-clip");

/**
 * What an npc's skeleton is doing. One pose at a time, changed only by `setPose`; one `tick`;
 * and the transitions the world asks for. Inputs that vary per frame — `speed`, `face` — are
 * fields, written by whoever knows them (`onTick`, the net mirror, a jsh demo) and applied by
 * the next `tick`
 */
export class NpcAnimation {
  npc: Npc;
  mixer = emptyMixer;

  /** The clip on show — a KEY, so it survives a hot-reload's new clip objects */
  pose: AnimationClipKey = defaultIdleAnimationClipKey;
  /** Whether `pose` has them stood, sat or lain: kept, as it is read every tick */
  posture: PostureKey = postureOf(defaultIdleAnimationClipKey);
  /** Metres of the head's pivot above their feet, easing at `rate` to `goal`, its height in `pose` (`w.npc.headYByPose`) */
  headHeight = { y: 0, goal: 0, rate: 0 };
  /** What `startIdle` returns to, and the gait on show — which follows `speed`, see `syncGait` */
  idleClip = emptyAnimationClip;
  moveClip = emptyAnimationClip;
  /** They run where they can: their own pace (`setHurry`, e.g. the player's run), else a move's `fast` for that move */
  hurry = false;
  /** Their pace before a move's `fast` overrode it, given back as they rest or a plain move takes over */
  wasHurry = null as null | boolean;
  /** They may run. Not which gait shows — that is `moveClip` */
  get fast() {
    return (
      this.hurry === true &&
      this.backwards === false &&
      (this.crouched === false || this.halfRuns) &&
      this.wallStops() === false &&
      this.pace === 1
    );
  }
  /** Half crouched they may run straight ahead: not strafing, sneaking or shuffling. Fully crouched, never */
  get halfRuns() {
    return this.crouchLevel === 1 && this.strafe.on === false && this.sneak === false && this.shuffling === false;
  }
  /**
   * A wall close ahead (`ahead` square on, which a run's lean would reach), the room to it, and the clip their right arm
   * was drawn in with, held until `armInUntil` once clear. Only `setNearWall` lets it go
   */
  wall = {
    near: false as false | "ahead" | "beside",
    room: Infinity,
    /** Whether it stops them, rather than their step slipping past, e.g. through a door beside it */
    stops: false,
    armIn: null as null | AnimationClipKey,
    armInUntil: 0,
  };
  /** The move's INTENT: they back away, facing whence they go — see `w.e.move` */
  backwards = false;
  /** Strafing: they keep their facing, the gait blended by heading — see `syncStrafe` */
  strafe = {
    /** The move's own say, else `null`: then `always` or an aim decides, mid-move too */
    asked: null as null | boolean,
    /** Their own wish, kept across moves, e.g. the npc menu's badge */
    always: false,
    /** The move's INTENT: `asked`, else `always` or an aim — see `setStrafe` */
    on: false,
    /** `walk` is on show as the four directional gaits — see `setPose` */
    shown: false,
    /** The top speed this heading allows walking and running */
    top: { walk: strafeSpeed.walk, run: strafeSpeed.run_ahead },
    /** `walkNear` for this heading */
    walkNear: npcConfig.dist.walkNear as number,
  };
  /** Crawling on their belly, or about to — see `setCrawl`, and `tickCrawlMode` in `npc-crawl` */
  crawl = {
    /** Wanting to crawl, e.g. jsh `pose rob as:crawl` or the player's long `c`, until they rise — see `setCrawlPending` */
    pending: false,
    /** Seconds settled, else unsettled as negative */
    steadySecs: 0,
    /** Whether their body had navmesh under it when last tested, and seconds since */
    room: true,
    roomSecs: Number.POSITIVE_INFINITY,
    /** What their body's lines last found, for the low npcs overlay */
    tested: null as null | BodyTest,
    /** Their body flat on the floor, measured as they settle and placed where they are, for walkers to step over */
    body: null as null | CorpseBody,
    /** Who stands over their body, so lifts their feet — see `tickOverBody` */
    over: new Set<string>(),
    /** Head lowered and out of the crowd, blocking someone: seconds no one has been near it — see `lowerHead` in `npc-crawl` */
    lowered: null as null | { clearSecs: number; wasCrowdless: boolean },
    /** How far their head is dipped, `0..1`, eased towards `lowered` */
    dip: 0,
    /** Going down or rising in place, seconds into its clip — see `setCrawl` */
    transition: null as null | CrawlTransition,
  };
  /** Seconds the gait on show has been on, against `agentConfig.gait.minSecs` */
  gaitSecs = 0;
  /** true iff moving via agent in navmesh */
  moving = false;
  /** Stopped mid-stride, their gait goes on this many seconds more, as they slow — see `startIdle` */
  stopSecs = 0;
  /** Whilst a move short of `dist.shuffleTarget` steps on the spot — see `startShuffle` */
  shuffling = false;
  /** This move sneaks, half crouched, rather than striding: a move's `sneak`, e.g. a sidestep's */
  sneak = false;
  /** This move arrives within `dist.arriveMin`: a move's `exact`, e.g. a sidestep's return */
  exact = false;
  /** Whilst shuffling, the rest clip's upper body played on, as the shuffle keys the legs alone */
  restUpper = null as null | { action: THREE.AnimationAction; clip: THREE.AnimationClip };
  /**
   * Arrive is `true` iff when npc moves it should slow down before final destination.
   * It can be set via `npc.move` or alternatively via `npc.preventArrive` during move.
   */
  arrive = true;
  /** How fast they are going, which paces the gait */
  speed = 0;
  /** Whether their idle shows over a walk held up — see `syncStall` */
  stalled = false;

  /** The colour fade of `Npc.fadeIn`/`fadeOut`: `delta` per second towards `target`, `0` at rest */
  fadeState = { delta: 0, target: 1 };
  /** A clip over the RIGHT arm, eased in and out over the pose by `blend` — see `tickUpper` */
  upper = newUpper();
  /** …and one over the LEFT arm, so each hand has its own e.g. psi and a phaser: the head takes both, the right's last */
  upperLeft = newUpper();
  /** Their feet kept apart after a gait — see `npc-stance` */
  stance = newStance();
  /** The head, shared by both */
  upperHead = { entry: null as null | UpperBone };
  /** The head's turn to where it looks, eased towards it so it glides — see `aimHead` */
  headTurn = new THREE.Quaternion();
  /** World seconds at which they last rolled over in bed — see `rollOnto` */
  rolledAt = -Infinity;
  /**
   * A turn towards a point whilst sat, radians off their facing: eased to `target`, over hips, stomach, chest and head.
   * `want` is the turn asked for, unclamped, and `aim` the phaser's — see `tickTurnAim`. `head`: stood, the head's alone.
   * `held` is the torso's share for a hand at their head, eased — see `tickTurn`. `grip`: both hands on a gun, eased
   */
  turn = {
    target: 0,
    value: 0,
    bones: [] as UpperBone[],
    written: false,
    want: 0,
    aim: 0,
    head: false,
    held: 0,
    grip: 0,
  };
  /** Stood still, how far the hips and legs take an upper clip's torso turn: `value` radians, eased — see `tickBlade` */
  blade = { value: 0, root: null as null | UpperBone, stomach: null as null | UpperBone };
  /** Moving whilst steadying a gun, the stomach turns back the gait's turn of the chest by `weight` — see `tickSquare` */
  square = { weight: 0, stomach: null as null | UpperBone };
  /**
   * The left hand steadying their gun at `grip`, eased by `weight`. `base` is the pose's arm before the reach,
   * `wrote` what it wrote — see `tickSupport`
   */
  support = {
    on: false,
    grip: supportConfig.grip as readonly number[],
    weight: 0,
    written: false,
    base: [new THREE.Quaternion(), new THREE.Quaternion()],
    wrote: [new THREE.Quaternion(), new THREE.Quaternion()],
  };
  /** Their gun's kick and shake, which the right arm and the aim take on — see `tickRecoil` */
  recoil = newRecoil();
  /** Lain, a look whilst no arm aims: the head turns to `at` by `weight`, eased towards `on` — see `lookLain` */
  lieLook = { on: false, weight: 0, at: new THREE.Vector3() };
  /** Their breathing: `amount` eases to `on`, and `phase` is in breaths — see `tickBreath` */
  breath = {
    on: false,
    amount: 0,
    phase: Math.random(),
    /** Multiplies their tune's rate, and its reach and glow */
    pace: 1,
    swell: 1,
    /** The air in their lungs and the effort of breathing in, `0` to `1`, then their tune's — read by `NpcBreath` */
    full: 0,
    drive: 0,
    glow: 0,
    reach: 0,
    /** The bone their ghost is carried by, once found */
    chest: null as null | THREE.Object3D,
    /** The resting pose's clip whose clock their breath has taken — see `breathClock` */
    held: null as null | THREE.AnimationAction,
  };
  /** What their idle adds by chance, e.g. a glance — see `npc-idle` */
  idle = newIdle();
  /** Leant on a wall: metres their body slides back `by`, how far it has, and whether the lean holds their hard pin — see `npc-wall-rest` */
  wallRest = null as null | { by: number; slid: number; pinned: boolean };
  /** In pain, or pacified: the clip shown instead of idle, seconds into it, and what follows it — see `setHurt` */
  hurt = null as null | {
    key: AnimationClipKey;
    secs: number;
    next: null | AnimationClipKey;
    /** How fast its clip plays, e.g. a death's — see `deathConfig.dieRate` */
    rate?: number;
  };
  /** Killed: held still once their pain clip ends, until released — see `holdStill` */
  dead = false;
  /** Killed with no room to fall, they stagger to where there is first — see `fitDeath` */
  staggering = false;
  /** A shot's fall worked out but not begun, where it will lie, so others shot with them keep clear — see `withDeath` */
  landing = null as null | BodyHull;
  /** Their part in an attack: a shove's stumble or fall, or a statue's held pose — see `npc-attack` */
  attack = newAttack();
  /** Lying still by no fall, e.g. shoved into a portal: their body, for others to step over — see `npc-over-body` */
  lying = null as null | CorpseBody;
  /** Falling dead: where they stood, their hips' offset then, and the slide off a near wall — see `tickFall` */
  fall = null as null | {
    start: THREE.Vector2;
    /** Their hips' offset from the npc as they set off, taken on a rise's first frame */
    from: null | THREE.Vector2;
    shift: THREE.Vector2;
    hips: THREE.Object3D;
    /** Their facing then, and how far they turn as they fall, to fit */
    ry: number;
    turn: number;
    /** What `tickFall` last wrote to their root */
    wrote: THREE.Vector3;
    /** Their height as they set off, e.g. a seat's, eased to the floor */
    fromY?: number;
    /** Whether their body has hit the floor, and `npc-fell` been emitted */
    landed?: boolean;
    /** Lying still, where their body lies, for others to step over — see `npc-over-body` */
    body?: null | CorpseBody;
    /** Where their body will lie, worked out as they set off — see `landingBody` */
    lands?: null | BodyHull;
    /** Getting up: their get-up clip, their root held back as it lay, and a clip asked for meanwhile — see `startRise` */
    rising?: {
      key: AnimationClipKey;
      hold: THREE.Vector3;
      next?: AnimationClipKey;
      pinned?: boolean;
      stand?: Geom.VectJson;
      /** Decked, with `npc-woke` still to come — see `tickWoke` */
      waking?: boolean;
    };
    /** Seconds into its clip the fall began, e.g. from a crouch */
    begin?: number;
    /** Of its clip, the share its slide and turn ease in over, else `deathConfig.fitBy` */
    over?: number;
    /** Seconds into its clip they drop from a seat's height, else as the slide begins — see `deathConfig.sitSlide` */
    drop?: number;
    /** Getting up, they scoot first, lying: from `at` in game seconds over `cycles` of its clip, `back` feet first — see `startRise` */
    scoot?: { clip: AnimationClipKey; at: number; secs: number; cycles: number; back: boolean };
  };
  /** Risen, the hold on their root, fading with the rise's clip — see `tickSettle` */
  settle = null as null | { root: THREE.Object3D; action: THREE.AnimationAction; hold: THREE.Vector3 };
  /** Whilst hurt, a hand on their wound — see `npc-clutch` */
  clutch = newClutch();
  /** Shot and wounded: half crouched, limping, a hand on the wound — see `setWounded` */
  wounded = false;
  /** Whilst wounded, the head hangs and the chest heaves — see `npc-wounded` */
  woundPose?: WoundPose;
  /** Dead in a seat, they slump forwards — see `npc-slump` */
  slump?: Slump;
  /** Their hands on another's arm, e.g. pulling them off a bed — see `npc-attack` */
  grasp = null as null | Grasp;
  /** A palm on another's face — see `npc-touch-face` */
  palm = null as null | Palm;
  /** Their body over the floor whilst a clip carries it off their origin, e.g. pulled off a bed, else `null` */
  bodyAt = null as null | THREE.Vector3;
  /** Over a corpse, their feet lift — see `npc-over-body` */
  overBody = newOverBody();
  /** Seconds into a shake of the head, else `null` — see `shakeHead` */
  headShake = null as null | number;
  /** Radians their head tips back over its pose this tick, renewed each tick by whoever holds them, e.g. `reachShoulders` */
  headTilt = 0;
  /** Whether it tipped back last tick: one more tick at none puts it back */
  headTilted = false;
  /** Leans added over any pose: a stoop under a lintel, a leaning skin drawn up, a lean from someone beside them — see `tickLean` */
  lean = newLean();
  /** Whilst they speak: seconds left, seconds in, how far the head's motion is eased in, and whether `talk_left` is ours */
  talking = { secs: 0, t: 0, weight: 0, gesture: false };
  /** A jolt from a shot armour took, easing out, else `null` — see `flinch` */
  flinchAt = null as null | Flinch;
  /** Their eyes, ticked only whilst `busy`: blinking, or shifty — see `docs/skin-slices.md` */
  eyes = {
    busy: false,
    look: "open" as EyesKey,
    /** Seconds under this look */
    secs: 0,
    /** Blinks left, and seconds into this one */
    blinks: 0,
    blinkSecs: 0,
  };
  /** Facing: eased to `target` at `rate` (`0` holds) — unless a `turn` is under way, else `aim` sets both */
  face = {
    target: 0,
    rate: 0,
    /** Faced whilst set, moving or not: a point, tracked, or a world angle — `untilRest` if a look on the move set it */
    aim: null as null | { at: Geom.VectJson | number; rate: number; untilRest: boolean },
    /** A timed turn on the spot, setting off at `v0` and landing still — shuffling round if `longLook` — see `lookAt` */
    turn: null as null | {
      start: number;
      diff: number;
      duration: number;
      elapsed: number;
      longLook: boolean;
      v0: number;
    },
  };

  /** The player's is the World's, set in their bubble: anyone else's the default. Read each tick, so not a copy */
  get breathTune() {
    return (this.npc.key === this.w.player?.key ? this.w.npc.breathTune : undefined) ?? defaultBreathTune;
  }

  /** Knocked over or dead on the floor, till they start to get up: walked over, and out of the crowd */
  get fallen() {
    return this.fall != null && this.fall.rising === undefined;
  }

  /** Just stood from a crouch, whose pose is still fading out */
  get rising() {
    if (this.crouchLevel !== 0) return false;
    const weightOf = (key: AnimationClipKey) =>
      this.mixer.existingAction(this.npc.clips[key])?.getEffectiveWeight() ?? 0;
    return weightOf("crouch_half") > 0.05 || weightOf("crouch_cover") > 0.05;
  }

  /** How low they crouch: `0` stood, `1` half (`crouch_half`), `2` full (`crouch_cover`). Their gaits follow */
  get crouchLevel(): CrouchLevel {
    const key = clipKeyOf(this.idleClip);
    return key === "crouch_cover" ? 2 : key === "crouch_half" ? 1 : 0;
  }

  /** How they are, from their pose: shot down or hurt, else `normal` */
  get condition(): NpcCondition {
    if (this.dead === true) return "dead";
    const { downed } = this.attack;
    if (downed !== null) return downed.rise !== undefined ? "decked" : "koed";
    if (this.putDown) return "pacified";
    return this.wounded ? "wounded" : "normal";
  }

  /** Crouched at all, half or full, or crawling: never in a stood clip, e.g. a long look's shuffle */
  get crouched() {
    return this.crouchLevel > 0 || this.crawling === true;
  }

  /** On their belly, resting in `crawl_low` */
  get crawling() {
    return clipKeyOf(this.idleClip) === "crawl_low";
  }

  /** Crawling, or going down or up: nothing turns them */
  get inCrawl() {
    return this.crawling === true || this.crawl.transition !== null;
  }

  /** Their posture as a hit takes it: `crawl` whilst crawling or going down or up, else stood, sat or lain */
  get hitPosture() {
    return this.inCrawl ? "crawl" : postureOf(clipKeyOf(this.idleClip));
  }

  /** Put down, alive: sinking, or held in a clip until released, e.g. `pacified` or `collapsed` */
  get putDown() {
    const key = this.hurt?.key;
    return key !== undefined && this.dead !== true && (key === hitConfig.sink || onceClips.has(key) === false);
  }

  /** Running: the arms swing furthest */
  get running() {
    return this.moving === true && isRun(this.pose);
  }

  /** Collapsed on the floor: a move scoots them back-first in `collapsed_drag` */
  get dragged() {
    return this.hurt?.key === "collapsed" && this.dead !== true;
  }

  /** The four directional gaits a strafe blends: a short move's, else by how low they crouch, else running or walking as `pose` shows */
  get gaitKeys() {
    if (this.crawling === true) return crawlLowStrafeKeys;
    if (this.shuffling === true && this.crouchLevel === 0) return shuffleStepClipKeys;
    // half crouched, long strides, unless a sneak: a shuffle's, or a move's that asked
    if (this.crouchLevel === 1 && this.sneak === false && this.shuffling === false) return halfCrouchStrideClipKeys;
    if (this.crouchLevel > 0) return gaitSets[this.crouchLevel];
    return isRun(this.pose) && this.backwards === false ? runStrafeClipKeys : strafeClipKeys;
  }

  /** What they stand, sit or lie in at rest: the hurt clip whilst there is one */
  get restKey() {
    return this.hurt?.key ?? this.attack.statue?.key ?? clipKeyOf(this.idleClip);
  }

  get w(): UseStateRef<import("./World").State> {
    return this.npc.w;
  }

  constructor(npc: Npc) {
    this.npc = npc;
  }

  /** Swing an arm, by default the right, at the shoulder, by `weight` of the turn that lines its forearm up on `aim.at` */
  aimArm(aim: UpperAim, weight: number, u = this.upper) {
    const [entry, forearm] = [u.bones[0], u.bones[1]?.bone];
    const arm = entry?.bone;
    if (arm?.parent == null || forearm === undefined) return;
    arm.parent.updateWorldMatrix(true, false);
    arm.updateWorldMatrix(false, true); // just written, and read at once
    const shoulder = tmpShoulder.setFromMatrixPosition(arm.matrixWorld);
    const along = tmpAlong.set(0, -1, 0).transformDirection(forearm.matrixWorld);
    const from = forearm.localToWorld(tmpFrom.copy(aim.from)).sub(shoulder);
    const want = tmpWant.copy(aim.at).sub(shoulder);
    // the point of the line of fire as far from the shoulder as the target is: turned onto it, the line runs through
    const b = from.dot(along);
    const reach = Math.sqrt(Math.max(0, b * b - from.lengthSq() + want.lengthSq())) - b;
    from.addScaledVector(along, reach).normalize();
    const turn = turnWithin(arm.parent, from, want.normalize(), aim.maxRad ?? upperAimMaxRad, weight);
    if (turn === null) return;
    entry.written.copy(arm.quaternion.premultiply(turn));
  }

  /**
   * Ask the crowd for a path to `target`, pinned at rest. One crowd tick later its corners say
   * where the first leg heads, which `w.npc.turnBeforeMoving` turns to before `startMoving`
   * releases them — and the corridor is kept, so nothing is pathed twice
   */
  aimAt(target: { groundPoint: JshCli.GroundPoint; result: FindNearestPolyResult }) {
    const agent = this.npc.agent;
    if (!agent) {
      throw Error(`cannot move without agent: ${this.npc.key}`);
    }
    // whilst walking, doors should block npcs
    agent.queryFilter = this.npc.queryFilter;
    agent.separationWeight = agentConfig.separationWeight.walk;
    agent.maxSpeed = 0; // `startMoving` releases them

    crowdApi.requestMoveTarget(
      this.w.npc.crowd,
      this.npc.agentId as string,
      target.result.nodeRef,
      helper.groundPointToTuple(target.groundPoint),
    );

    const { last } = this.npc;
    // last.dst = groundPoint; // already set in `w.e.move`
    last.dstGrId = this.w.findRoomContaining(target.groundPoint);
    last.blockingArea = -1;
    last.point = this.npc.point;
    last.pointSecs = this.w.gameTime.now();
    // arrival radius is relative to this, else a short move starts arrived
    last.targetDistance = this.npc.distanceTo(target.groundPoint);
    Object.assign(last, { headway: Infinity, stuckAccum: 0, nearest: Infinity, nearestAccum: 0 });
  }

  /**
   * The bearing they aim along: their facing, sat, turned by `turn.aim`, or lain, `lieAim`'s `ahead` of it — `null` lain
   * in a clip it lacks
   */
  aimBearing() {
    const { rotation } = this.npc;
    if (this.posture === "sit") return rotation.y + this.turn.aim;
    if (this.posture !== "lie") return rotation.y;
    const lain = lieAim[this.pose];
    return lain === undefined ? null : rotation.y + lain.ahead;
  }

  /** Eases the head's turn towards `headGoal`'s, else back to none, and applies it */
  aimHead(aim: null | HeadAim, weight: number, delta: number) {
    const { entry } = this.upperHead;
    const chest = entry?.bone.parent;
    if (entry === null || chest == null) return;
    const goal = this.headGoal(aim, weight, entry, chest);
    const { headTurn } = this;
    headTurn.slerp(goal, 1 - Math.exp(-headTurnRate * delta));
    if (headTurn.angleTo(goal) < 1e-3) headTurn.copy(goal);
    else this.w.r3f?.invalidate(); // still on its way
    entry.written.copy(entry.bone.quaternion.premultiply(headTurn));
  }

  /** `face.aim.at` as a world angle, a point's from where they stand */
  bearingOf(at: Geom.VectJson | number) {
    return typeof at === "number"
      ? at
      : geomService.getThreeRotationY(at.y - this.npc.position.z, at.x - this.npc.position.x);
  }

  /** They blink, over whatever look they have */
  blink(count = 1) {
    this.eyes.blinks = count;
    this.eyes.blinkSecs = 0;
    this.tickEyes(0);
  }

  /** The clip a resting pose breathes by, which a breath runs by its own clock instead */
  breathClock() {
    return breathClips.has(this.pose) ? this.mixer.existingAction(this.npc.clips[this.pose]) : null;
  }

  /** They can aim at `at` as they are: sat, within `sitTurn`'s aim, lain, within their pose's `lieAim` */
  canAimAt(at: Geom.VectJson) {
    if (this.posture === "lie") return this.lieAimPoseFor(at) === this.pose;
    if (this.posture === "stand") return true;
    const off = deltaAngle(this.npc.rotation.y, this.bearingOf(at));
    return off >= sitTurn.aimFrom && off <= sitTurn.aimTo;
  }

  /** Their head faces ahead at once, rather than easing round: e.g. respawned unseen */
  faceAhead() {
    this.headTurn.identity();
    Object.assign(this.turn, { aim: 0, target: 0, value: 0, want: 0, head: false, held: 0 });
  }

  /**
   * The way their head faces, as a rotation about the vertical. Their own facing whilst it looks nearly straight up or down.
   * An idle glance is left out, else the camera follows it
   */
  getLookY() {
    const head = this.upperHead.entry?.bone;
    if (head == null) return this.npc.rotation.y;
    /** As last drawn, so a frame behind: whoever asks eases it anyway, and it saves walking the skeleton */
    const e = head.matrixWorld.elements;
    // the head's forward, its `-z`, in the world
    const x = -e[8];
    const y = -e[9];
    const z = -e[10];
    const flat = x * x + z * z;
    if (flat < lookFlatMin * (flat + y * y)) return this.npc.rotation.y;
    return Math.atan2(-x, -z) - (this.idle?.glance.yaw ?? 0);
  }

  /** Metres their head's pivot is above their feet in `key`, by the clip that plays, e.g. a skin's own */
  headYOf(key: AnimationClipKey) {
    const { headYByPose } = this.w.npc;
    return (headYByPose[this.npc.clips[key]?.name as AnimationClipKey] ?? headYByPose[key]) * this.npc.heightScale;
  }

  /** The turn's rate now, rad/s, `0` if none — a look superseding it sets off at it */
  getTurnRate() {
    const t = this.face.turn;
    if (t === null || t.duration === 0) return 0;
    const p = t.elapsed / t.duration;
    return (t.diff * 6 * p * (1 - p)) / t.duration + t.v0 * (1 - p) * (1 - 3 * p);
  }

  hasUpper(animKey: AnimationClipKey | null) {
    return this.upper.target === 1 && this.upper.key === animKey;
  }

  /** The head's turn from their facing to look at `aim`, by `weight`. Lain, from where it faces, so it lifts a little */
  headGoal(aim: null | HeadAim, weight: number, entry: UpperBone, chest: THREE.Object3D) {
    if (aim === null || weight <= 0) return tmpHeadGoal.identity();
    chest.updateWorldMatrix(true, false);
    const lain = this.posture === "lie";
    const ry = this.npc.rotation.y;
    const from = lain
      ? tmpFrom.set(0, 0, -1).applyQuaternion(chest.getWorldQuaternion(tmpQuat).multiply(entry.bone.quaternion))
      : tmpFrom.set(-Math.sin(ry), 0, -Math.cos(ry));
    const neck = tmpShoulder.copy(entry.bone.position).applyMatrix4(chest.matrixWorld);
    const want = tmpWant.copy(aim.at).sub(neck);
    const maxRad = lain ? lieHeadMaxRad : headAimMaxRad;
    const turn = turnWithin(chest, from, want.normalize(), maxRad, weight);
    return turn === null ? tmpHeadGoal.identity() : tmpHeadGoal.copy(turn);
  }

  /** Puts the head back to its pose, first reading the pose if the mixer has since moved it */
  headToPose({ bone, base, written }: UpperBone) {
    if (bone.quaternion.equals(written) === false) base.copy(bone.quaternion);
    bone.quaternion.copy(base);
  }

  /** The clip a hit on `part` plays, by whether they stand, sit or lie — `null` for none */
  hitClipFor(part: null | string, outcome?: HitOutcome, dir?: THREE.Vector3): null | AnimationClipKey {
    const region = hitConfig.region[part ?? ""];
    if (region === undefined) return null;
    if (this.npc.ignoreHits.has(outcome ?? "hit")) return null;
    if (outcome === undefined || outcome === "hit" || outcome === "wounded") return null; // it only flinches
    const posture = this.hitPosture;
    if (outcome === "pacified") return hitConfig.pacified[posture] as AnimationClipKey;
    return this.deathOf(part, dir).key;
  }

  /**
   * A kill on `part` along `dir`: its clip, and its fall fitted to the floor. Sat with no topple off the seat, they slump.
   * A corpse only jolts. If `under`, e.g. knocked off a seat, a fall may lie under chairs and tables
   */
  deathOf(part: null | string, dir?: THREE.Vector3, under = false, push = 0): Death {
    if (this.dead === true) return { key: this.hurt?.key ?? null, fall: null };
    if (hitConfig.region[part ?? ""] === undefined || this.npc.ignoreHits.has("kill")) return { key: null, fall: null };
    const posture = this.hitPosture;
    if (posture === "stand") {
      const key = deathConfig.die[pushedBack(dir, this.npc.rotation.y) ? "back" : "forward"];
      const fall = fitDeath(this, key, dir, under, push);
      return { key: fall.key, fall };
    }
    const fall = posture === "sit" ? seatTopple(this, dir) : null;
    return { key: fall?.key ?? deadPoseOf(this, posture) ?? null, fall };
  }

  /** Off the floor: their corpse's collider gone, the rise's hold let go, back in the crowd on the nearest poly if any */
  leaveFall(snap: boolean) {
    removeCorpseCollider(this);
    markDoorways(this, null);
    finishRise(this, snap);
    const pinned = this.fall?.rising?.pinned === true;
    this.fall = null;
    this.landing = null;
    const near = this.w.npc.getClosestPoly(this.npc.position, 0.5);
    if (near.success === true) this.w.npc.placeNpcAt(this.npc, near);
    if (pinned) this.npc.setHardPin(false); // held only whilst they got up
  }

  /** Hit whilst collapsed: a stood pain clip would stand them, so they stay down, jolted. Killed, they stop there */
  hitDown(impact?: HitImpact) {
    takeClutch(this.clutch, this, impact);
    if (impact?.outcome !== "kill") return;
    this.dead = true;
    this.holdStill();
    this.w.events.next({ key: "npc-hurt", npcKey: this.npc.key, clip: this.hurt?.key ?? null, dead: true });
  }

  /** Killed: their pose stops, eyes shut and not breathing. A clip played once stops at its end, else at `deadSecs` */
  holdStill() {
    this.holdPose();
    if (this.breath.on === true) this.setBreathing(false);
    this.setEyes("shut");
  }

  /** Their pose stops, a once clip at its end. A fall leaves a body others step over, the dead's or the knocked down's */
  holdPose() {
    const clip = this.npc.clips[this.restKey];
    const action = this.mixer.existingAction(clip);
    if (action !== null) {
      action.time = onceClips.has(this.restKey) ? clip.duration : deathConfig.deadSecs;
      action.paused = true; // `setPose` resets it, so the next pose plays
    }
    if (this.fall != null && this.fall.body == null) {
      // a rect sensor round their body as it lies
      this.fall.body = bodyOf(this.npc);
      if (this.fall.body !== null) this.w.physics.worker.postMessage(corpseCollider(this.npc.key, this.fall.body));
      markDoorways(this, this.fall.body); // where it lies, not where it was to
    }
  }

  /** Stood on a corpse already, e.g. a sensor made round them: lifted onto it at once */
  liftOverBody() {
    liftOverBody(this);
  }

  /**
   * Holds the right arm's muzzle (`aim.from`) on `hold` by `weight`, pointing along it turned towards `aim.at` by `aim.weight`.
   * The muzzle may slide along the line, so the upper arm keeps its length: the body moves under the gun
   */
  holdGun(aim: UpperAim, hold: THREE.Ray, weight: number, delta = 0) {
    const [entry, foreEntry] = this.upper.bones;
    const [arm, fore] = [entry?.bone, foreEntry?.bone];
    if (arm?.parent == null || fore === undefined) return;
    // in the chest's frame: the hold is brought in once, then the bones' own turns suffice
    arm.parent.updateWorldMatrix(true, false);
    const toChest = tmpToChest.copy(arm.parent.matrixWorld).invert();
    const origin = tmpOrigin.copy(hold.origin);
    if (aim.hold?.steady !== undefined) {
      const { y } = tmpWant.copy(arm.position).applyMatrix4(arm.parent.matrixWorld);
      const height = y - this.npc.position.y - this.headHeight.y;
      origin.y += breathBob(aim.hold.steady, height, this.moving, delta) * aim.hold.steady.share;
    }
    origin.applyMatrix4(toChest);
    const dir = tmpDir.copy(hold.direction).transformDirection(toChest);
    if (aim.weight > 0) {
      // turned towards `aim.at`, as `aimArm` would
      const toAt = tmpToAt.copy(aim.at).applyMatrix4(toChest).sub(origin).normalize();
      const off = dir.angleTo(toAt);
      const turn = Math.min(off, aim.maxRad ?? upperAimMaxRad) * aim.weight;
      if (off > 1e-4) dir.applyAxisAngle(tmpAxis.crossVectors(dir, toAt).normalize(), turn);
    }
    const upper = tmpUpper.copy(fore.position).applyQuaternion(arm.quaternion);
    const foreQuat = tmpForeQuat.multiplyQuaternions(arm.quaternion, fore.quaternion);
    const along = tmpAlong.set(0, -1, 0).applyQuaternion(foreQuat);
    /** Elbow to muzzle, once the forearm points along `dir` */
    const muzzle = tmpMuzzle
      .copy(aim.from)
      .applyQuaternion(foreQuat)
      .applyQuaternion(tmpAlign.setFromUnitVectors(along, dir));
    // the elbow `s` along the line from `hold`'s, as far from the shoulder as the upper arm is long
    const c = tmpWant.copy(origin).sub(muzzle).sub(arm.position);
    const b = c.dot(dir);
    const lengthSq = upper.lengthSq();
    const drop = c.addScaledVector(dir, -b).length(); // from the shoulder, square on to the line
    const root = Math.sqrt(Math.max(0, lengthSq - drop ** 2));
    let elbow = b < 0 ? -root : root; // the nearer `s`
    const steady = aim.hold?.steady;
    if (steady !== undefined) {
      const ahead = arm.position.dot(dir) - tmpToAt.copy(this.npc.position).applyMatrix4(toChest).dot(dir);
      const lower = steady.lower * toChest.getMaxScaleOnAxis();
      elbow = THREE.MathUtils.lerp(elbow, steadyAlong(steady, ahead, drop, lower, lengthSq, delta), steady.share);
    }
    const want = c
      .setLength(Math.sqrt(Math.max(0, lengthSq - elbow ** 2)))
      .addScaledVector(dir, elbow)
      .normalize();
    const swing = tmpAlign.setFromUnitVectors(upper.normalize(), want);
    entry.written.copy(arm.quaternion.premultiply(tmpPart.identity().slerp(swing, weight)));
    // the forearm along `dir`: that turn as the arm sees it
    along.set(0, -1, 0).applyQuaternion(foreQuat.multiplyQuaternions(arm.quaternion, fore.quaternion));
    const bend = tmpAlign.setFromUnitVectors(along, dir).premultiply(tmpInverse.copy(arm.quaternion).invert());
    bend.multiply(arm.quaternion);
    foreEntry.written.copy(fore.quaternion.premultiply(tmpPart.identity().slerp(bend, weight)));
  }

  /** A roll in bed is still fading in */
  isRolling() {
    return this.w.gameTime.now() - this.rolledAt < lieRoll.secs;
  }

  /** Kicks their gun up by about `kick` radians, and shakes it by `shake` for a while */
  kickRecoil(kick: number, shake: number) {
    const rc = (this.recoil ??= newRecoil()); // none on an npc from before a hot reload
    rc.speed += kick * recoilConfig.rate * Math.E; // peaks at `kick`
    if (shake > 0) [rc.shake, rc.shakeFor] = [shake, recoilConfig.shakeSecs];
    this.w.r3f?.invalidate();
  }

  /** Their seat is under a table: marked `meta.underTable` */
  isUnderTable() {
    const decorKey = this.npc.doing;
    return decorKey != null && this.w.decor.byKey[decorKey]?.meta.underTable === true;
  }

  /**
   * An upper clip was drawn with its own torso lean, yet only its arms and head are applied. Returns the
   * turn from the pose's torso, as it is this frame, to the clip's: those keys are corrected by it
   */
  leanOfUpper(u: Upper, torso: THREE.Interpolant[]) {
    const lean = tmpLean.identity();
    u.level.identity();
    for (const { bone } of u.torso) lean.multiply(bone.quaternion);
    lean.invert();
    for (const interpolant of torso) lean.multiply(tmpQuat.fromArray(interpolant.evaluate(u.time)));
    return lean;
  }

  /** Lain, the bearing nearest `at` that their pose aims along — `null` in a clip `lieAim` lacks */
  lieAimBearing(at: Geom.VectJson) {
    const lain = lieAim[this.pose];
    if (lain === undefined) return null;
    const { y } = this.npc.rotation;
    return y + clampArc(deltaAngle(y, this.bearingOf(at)), lain.from, lain.to);
  }

  /** Lain, the pose they aim at `at` from: their own if it can, else one to roll onto — `null` if none can */
  lieAimPoseFor(at: Geom.VectJson): null | AnimationClipKey {
    const off = deltaAngle(this.npc.rotation.y, this.bearingOf(at));
    const fits = (key: AnimationClipKey) => {
      const lain = lieAim[key];
      return lain !== undefined && off >= lain.from && off <= lain.to;
    };
    return fits(this.pose) ? this.pose : (lieKeys.find(fits) ?? null);
  }

  /**
   * Turn to face `target` (radians) over a duration set by the arc, shuffling round a long one, and resolve
   * `npc.resolve.look` on landing — setting off at `fromRate`, a superseded look's, rather than restarting
   */
  lookAt(target: number, minMs: number, rate = 1, fromRate = 0) {
    if (this.crawling === true) this.setCrawl(false); // never turned whilst down: a look raises them
    const start = this.npc.rotation.y;
    const diff = deltaAngle(start, target);
    const arc = Math.abs(diff);
    /** A statue is never seen to turn: it is round at once, as it warps */
    const statue = this.npc.isStatue;
    // a shuffle under way carries on, crossfading to idle as the turn lands. Crouched they turn on the spot: it is stood
    const longLook =
      !statue && this.crouched === false && (arc > longLookAngle || (fromRate !== 0 && this.pose === "shuffle"));
    let duration =
      statue || arc < 0.001 ? 0 : Math.max(Math.max(minLookSecs, (2 * arc) / (2 * Math.PI)) / rate, minMs / 1000);
    // fresh, a quadratic ease-out: it sets off at `2 * arc / duration`
    let v0 = duration === 0 ? 0 : (2 * diff) / duration;
    if (fromRate !== 0 && !statue) {
      v0 = fromRate;
      // sooner, else it overshoots: at `3 * arc / |v0|` it is a cubic ease-out
      if (v0 * diff > 0 && Math.abs(v0) * duration > 3 * arc) duration = (3 * arc) / Math.abs(v0);
      duration = Math.max(duration, minStopSecs);
    }
    this.face.turn = { start, diff, duration, elapsed: 0, longLook, v0 };
    this.face.rate = 0;

    if (longLook === true) {
      this.setPose("shuffle");
      // a `minMs` slow enough to drag it out shuffles gently, where the default rate gives 2
      const rate = duration > 0 ? arc / duration : lookShuffleRate;
      this.mixer.timeScale = THREE.MathUtils.clamp(rate / lookShuffleRate, minLookShuffleScale, maxLookShuffleScale);
    } else if (this.pose === "shuffle") {
      this.setPose(this.restKey); // a short look superseding a long one
    }
  }

  /** Held up mid-walk, e.g. at the navmesh's edge, their idle shows until their headway returns: so no stride freezes */
  syncStall() {
    const stalled = this.stalled === true;
    if (stalled ? this.speed < stallAbove : this.speed >= stallBelow) return; // nearly always
    if (this.moving === false || this.strafe.shown === true) return; // stopping, or a strafe's blend
    if (this.w.gameTime.now() - this.npc.last.moveTime < npcConfig.time.stuckGrace) return; // setting off
    this.setPose(stalled ? clipKeyOf(this.moveClip) : this.restKey, { fade: stallFadeSecs });
    this.stalled = !stalled;
  }

  /** Ends a look's turn still running, as if landed: else, walking on, its landing fades the walk out */
  endTurn() {
    if (this.face.turn === null) return;
    [this.face.turn, this.face.rate] = [null, 0];
    this.npc.resolve.look("lookAt");
  }

  /** Lain, look towards `at` as a phaser aims: rolled to the pose that reaches it, the head lifting to it, and held there */
  lookLain(at: Geom.VectJson) {
    if (this.posture !== "lie" || this.dead === true) return; // a corpse never rolls to look
    /** None reaches it, e.g. behind them: onto their back, to look back */
    const pose = this.lieAimPoseFor(at) ?? "lie";
    if (this.isRolling() === false) this.rollOnto(pose); // a roll cut short by the next jerks them
    this.lieLook.on = true;
    this.lieLook.at.set(at.x, this.npc.position.y + this.headHeight.y, at.y);
    this.w.r3f?.invalidate();
  }

  /** The agent's top speed for the move's intent: a strafe's is then `syncStrafe`'s, by heading */
  maxSpeedFor() {
    const { maxSpeed } = agentConfig;
    if (this.dragged === true) return dragConfig.speed;
    if (this.strafe.on === true && this.crouched === false)
      return this.pace * (this.fast === true ? strafeSpeed.run_ahead : strafeSpeed.walk);
    if (this.backwards === true && this.crouched === false) return this.pace * maxSpeed.backwards;
    return this.pace * (this.fast === true ? this.runSpeed() : this.walkSpeed());
  }

  /** Their share of every gait's speed: brain dead, a sleepy walk, never a run */
  get pace() {
    return this.npc.clipsFrom === deathConfig.limpSet ? deathConfig.limpPace : 1;
  }

  /** A straight run's top speed. A wall square ahead slows it to `runLeast` at `walkNear` */
  runSpeed() {
    const { run, runLeast, crouchRun } = agentConfig.maxSpeed;
    if (this.crouched === true) return crouchRun; // a wall square ahead has them stride instead (`wallStops`)
    if (this.wall.near !== "ahead") return run;
    const { armInNear, walkNear } = npcConfig.dist;
    const t = THREE.MathUtils.clamp((this.wall.room - walkNear) / (armInNear.run - walkNear), 0, 1);
    return runLeast + (run - runLeast) * t;
  }

  /** A walk's top speed: crouched, their crouch's gait ahead */
  walkSpeed() {
    return this.crouched === true ? strafeSpeed[this.gaitKeys[0]] : agentConfig.maxSpeed.walk;
  }

  /** Whether a wall square ahead has them walk: within `walkNear`, strafing its share by heading */
  wallStops() {
    return (
      this.wall.near === "ahead" && this.wall.room < (this.strafe.on ? this.strafe.walkNear : npcConfig.dist.walkNear)
    );
  }

  /** As the pose left the arm, before `held` reached with it, unless its clip has written it since */
  putBackArm(side: Side, held?: { written: boolean; base: THREE.Quaternion[]; wrote: THREE.Quaternion[] }) {
    if (held?.written !== true) return;
    const { bones } = this.upperOf(side);
    for (let i = 0; i < 2; i++) {
      const bone = bones[i]?.bone;
      if (bone?.quaternion.equals(held.wrote[i]) === true) bone.quaternion.copy(held.base[i]);
    }
    held.written = false;
  }

  /** Brings an arm's hand to `to`, a world point, by `weight`. The elbow goes towards `elbowTo`, else stays its side */
  reachTo(side: Side, to: THREE.Vector3, weight: number, elbowTo?: THREE.Vector3) {
    const [upper, fore] = this.upperOf(side).bones;
    if (fore === undefined || upper.bone.parent === null) return;
    upper.bone.updateWorldMatrix(true, true);
    const shoulder = tmpShoulder.setFromMatrixPosition(upper.bone.matrixWorld);
    const reach = tmpWant.copy(to).sub(shoulder);
    const arm = tmpFrom.setFromMatrixPosition(fore.bone.matrixWorld).sub(shoulder);
    /** The forearm is as long as the upper arm */
    const tip = fore.bone.localToWorld(tmpTip.copy(fore.bone.position)).sub(shoulder);
    const [l1, l2] = [arm.length(), tip.distanceTo(arm)];
    const d = THREE.MathUtils.clamp(reach.length(), 1e-4, (l1 + l2) * 0.999);
    reach.normalize();
    // two bones to a point: the elbow lies `along` the reach and `out` from it, towards `elbowTo`, else where it is now
    const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, l1 * l1 - along * along));
    const hint = elbowTo ?? arm;
    const pole = tmpPole.copy(hint).addScaledVector(reach, -hint.dot(reach)).normalize();
    const elbow = tmpAlong.copy(reach).multiplyScalar(along).addScaledVector(pole, out).normalize();
    const swing = turnWithin(upper.bone.parent, arm.normalize(), elbow, Math.PI, weight);
    if (swing !== null) upper.written.copy(upper.bone.quaternion.premultiply(swing));

    fore.bone.updateWorldMatrix(true, false);
    const from = tmpFrom.setFromMatrixPosition(fore.bone.matrixWorld);
    const tipNow = fore.bone.localToWorld(tmpTip.copy(fore.bone.position)).sub(from).normalize();
    const want = reach.multiplyScalar(d).add(shoulder).sub(from).normalize();
    const bend = turnWithin(upper.bone, tipNow, want, Math.PI, weight);
    if (bend === null) return;
    // the forearm keeps its roll about its length, as an elbow does: else it turns within the cuff
    splitTwist(fore.bone.quaternion, tmpSwingFrom, tmpTwistFrom);
    splitTwist(fore.bone.quaternion.premultiply(bend), tmpSwingTo, tmpTwistTo);
    fore.written.copy(fore.bone.quaternion.multiplyQuaternions(tmpSwingTo, tmpTwistFrom));
  }

  /**
   * Brings an arm's hand to `to` by `weight`, its elbow a hinge towards `elbowTo`. The arm's plane sets its roll,
   * so it never takes a gait's. Its parent's world matrix must be current, as the gun's update leaves it
   */
  gripTo(side: Side, to: THREE.Vector3, weight: number, elbowTo: THREE.Vector3) {
    const [upper, fore] = this.upperOf(side).bones;
    const parent = upper?.bone.parent;
    if (fore === undefined || parent == null) return;
    upper.bone.updateMatrix();
    upper.bone.matrixWorld.multiplyMatrices(parent.matrixWorld, upper.bone.matrix);
    const shoulder = tmpShoulder.setFromMatrixPosition(upper.bone.matrixWorld);
    /** The upper arm's length, as the forearm's */
    const length = fore.bone.position.length() * tmpFrom.setFromMatrixScale(upper.bone.matrixWorld).x;
    const reach = tmpWant.copy(to).sub(shoulder);
    /** Half the elbow's bend: the arm is an isosceles triangle on `reach` */
    const half = Math.acos(THREE.MathUtils.clamp(reach.length() / (2 * length), 0, 0.999));
    reach.normalize();
    const pole = tmpPole.copy(elbowTo).addScaledVector(reach, -elbowTo.dot(reach)).normalize();
    const [cos, sin] = [Math.cos(half), Math.sin(half)];
    // at rest the arm hangs along `-y` and bends ahead, `-z`
    const down = tmpAlong.copy(reach).multiplyScalar(cos).addScaledVector(pole, sin);
    const bend = tmpBendDir.copy(reach).multiplyScalar(sin).addScaledVector(pole, -cos);
    tmpHinge.makeBasis(tmpHingeAxis.crossVectors(down, bend), down.negate(), bend.negate());
    const world = tmpGripQuat.setFromRotationMatrix(tmpHinge);
    upper.written.copy(upper.bone.quaternion.slerp(rotationOf(parent, tmpParentQuat).invert().multiply(world), weight));
    fore.written.copy(fore.bone.quaternion.slerp(tmpGripQuat.setFromAxisAngle(xAxis, 2 * half), weight));
  }

  /** The living where their fall lies, with where they step aside to — see `npc-fall` */
  inTheWay() {
    return inTheWay(this);
  }

  /**
   * Dead as restored, e.g. from a save, held at the end of `clip` — see `npc-death`.
   * By default sat or lain as their idle is, else fallen either way
   */
  /**
   * Crouch to `level`, or stand back up into the default idle with `0`. Only from standing, never sat or lain.
   * `snap`: at once, e.g. as restored
   */
  requestCrouch(level: CrouchLevel, snap = false) {
    if (level < 2) this.abortCrawlDown(); // going down, they rise again into what is asked
    if (level === 0) this.setCrawlPending(false); // standing up ends any crawl, rising first
    if (this.crawling === true) return; // flat, a crouch asked of them is ignored: they rise by `setCrawl` alone
    if (level === 0 && woundCrouches(this)) level = 1; // they stay crouched
    if (level === this.crouchLevel) return;
    if (level > 0 && (this.posture !== "stand" || this.npc.doing !== null)) return;
    this.idleClip = this.npc.clips[crouchIdleKeys[level]];
    if (this.crawl.transition !== null) return; // `crawl_low_up` ends into it
    if (this.moving === false) return this.setPose(this.restKey, { fade: snap ? 0 : undefined });
    this.showGait(); // mid-move, the other gaits
    this.syncMaxSpeed();
    this.w.events.next({ key: "npc-posed", npcKey: this.npc.key }); // their pose is still the gait
  }

  restoreDead(clip?: AnimationClipKey) {
    if (this.stance.held === true) letGo(this.stance); // a hold from standing would sink them through the floor
    const fall = deathConfig.die[Math.random() < 0.5 ? "back" : "forward"];
    const fallen = Math.random() < 0.5 ? (mirrorOf.get(fall) ?? fall) : fall;
    restoreDead(this, clip ?? deadPoseOf(this, this.hitPosture) ?? fallen);
  }

  /** Roll one lain onto `to`, a lie clip */
  rollOnto(to: AnimationClipKey) {
    const from = clipKeyOf(this.idleClip);
    if (isLieKey(from) === false || to === from) return;
    this.rolledAt = this.w.gameTime.now();
    this.idleClip = this.npc.clips[to];
    if (this.pose === from) this.setPose(to);
    this.w.r3f?.invalidate();
  }

  /** Breathe, or stop: eased either way, and nobody does until asked — see `docs/npc-breath.md` */
  setBreathing(on: boolean) {
    const { breath } = this;
    breath.on = on;
    // from where the pose's own breath has them, so nothing jumps
    const clock = on === true ? this.breathClock() : null;
    if (clock !== null) breath.phase = phaseOfClip(clock, this.breathTune.inhale);
    this.w.r3f?.invalidate();
    this.w.events.next({ key: "npc-toggled", npcKey: this.npc.key });
  }

  /** They stoop, e.g. under a lintel, over whatever gait they are in. Only whilst stood */
  setDuck(on: boolean) {
    this.lean.duck.on = on;
  }

  /**
   * Down on their belly from a full crouch, their gun put away, or back up into it, faster in a `hurry`.
   * Never sat, lain or at a doable. Either way its clip plays, even mid-move — see `startCrawlTransition`
   */
  setCrawl(on: boolean, hurry = false) {
    if (this.crawl.transition !== null) this.endCrawlTransition();
    if (on === false) this.crawl.pending = false; // risen for any reason: only a fresh ask takes them down again
    if (on === this.crawling) return;
    const pace = hurry ? crawlConfig.hurryPace : crawlConfig.pace;
    if (on === false) return this.startCrawlTransition("crawl_low_up", 0, clearOffBody(this.npc), pace); // standers walk off first
    if (this.crouchLevel === 0 || this.npc.doing !== null) return; // crouch first
    if (this.w.e.gunOf(this.npc.key) !== undefined) this.w.guns.stow(this.npc.key); // no gun whilst crawling
    this.startCrawlTransition("crawl_low_down");
  }

  /** Plays `crawl_low_down`, strafing as they never turn whilst down, or `crawl_low_up` into a full crouch, held still */
  startCrawlTransition(
    key: CrawlTransition["key"],
    elapsed = 0,
    off: CrawlTransition["off"] = null,
    pace: number = crawlConfig.pace,
  ) {
    if (key === "crawl_low_down") [this.strafe.asked, this.strafe.on, this.backwards] = [true, true, false];
    else {
      [this.strafe.asked, this.strafe.on] = [null, this.strafe.always || this.face.aim !== null];
      this.idleClip = this.npc.clips[crouchIdleKeys[2]];
    }
    this.crawl.transition = { key, elapsed, pace, off };
    if (this.npc.agent !== null) this.npc.agent.speedScale = 0; // till it ends
    this.setPose(key);
    const action = this.mixer.clipAction(this.npc.clips[key]);
    [action.time, action.timeScale] = [elapsed, pace];
  }

  /** Wanting to crawl, from a full crouch, unless there is no room, when they shake their head. Else not, rising if down */
  setCrawlPending(on: boolean) {
    const { crawl } = this;
    if (on === false) {
      crawl.pending = false;
      this.abortCrawlDown(); // going down, they rise again
      if (this.crawling === true) this.setCrawl(false); // a clip under way plays out
      return;
    }
    if (this.crawling === false && this.crouchLevel !== 2) this.requestCrouch(2); // where `crawl_low_down` starts
    if (this.crawling === false && (hasRoom(this.npc) === false || someoneOnBody(this.npc))) return this.shakeHead();
    [crawl.pending, crawl.room, crawl.roomSecs] = [true, true, 0];
  }

  /** Going down, someone steps where their body would lie: back up from as far as they got, no longer pending */
  abortCrawlDown() {
    const { crawl, npc } = this;
    if (crawl.transition?.key !== "crawl_low_down") return;
    crawl.pending = false;
    const through = crawl.transition.elapsed / npc.clips.crawl_low_down.duration;
    this.startCrawlTransition("crawl_low_up", (1 - through) * npc.clips.crawl_low_up.duration); // as far up as down
  }

  /** Ends `crawl_low_down` or `crawl_low_up`, resting in the crawl or the full crouch */
  endCrawlTransition() {
    const transition = this.crawl.transition;
    if (transition === null) return;
    this.crawl.transition = null;
    if (transition.key === "crawl_low_down") this.idleClip = this.npc.clips.crawl_low;
    if (this.npc.agent !== null) this.npc.agent.speedScale = 1;
    if (this.moving === false) this.setPose(this.restKey);
    else [this.showGait(), this.syncMaxSpeed()];
    this.w.events.next({ key: "npc-posed", npcKey: this.npc.key });
  }

  /** Wounded by `impact`, else healed: half crouched and clutching it, or not */
  setWounded(impact: null | HitImpact | SavedWound) {
    this.wounded = impact !== null;
    if (impact === null) this.clutch.wound = null;
    else if ("at" in impact) takeClutch(this.clutch, this, impact);
    else restoreWound(this.clutch, this, impact);
    if (impact !== null) (this.woundPose ??= newWoundPose()).since = 0; // panting afresh
    const crouch = woundCrouches(this);
    if (crouch || this.crouchLevel === 1) this.requestCrouch(crouch ? 1 : 0);
    this.syncMaxSpeed();
  }

  /** Ends any pain, put-down, fall or death. With none, their pose is left be, e.g. a gait mid-move */
  endHurt() {
    if (this.hurt !== null || this.fall != null || this.dead === true) this.setHurt(null);
  }

  /** A clip chosen by hand, ending pain, a stoop or a crouch. `duck` stoops over their pose, as a pose it would loop */
  showClip(clip: AnimationClipKey) {
    this.endHurt(); // a get-up's handover to their rest pose is no fade
    if (this.fall?.rising !== undefined) return void (this.fall.rising.next = clip); // shown once up
    if (this.crawling === true) this.setCrawlPending(false); // up first, into a full crouch
    this.setDuck(clip === "duck");
    this.requestCrouch(clip === "crouch_cover" ? 2 : clip === "crouch_half" ? 1 : 0);
    if (this.npc.clips[clip].blendMode === THREE.AdditiveAnimationBlendMode) return; // e.g. `duck`
    if (clip === "lean_wall") return void restOnWall(this.npc);
    if (this.crawl.transition === null) this.setPose(clip); // rising, their crouch shows once up
  }

  /** Their pose shown at once, as a tick would, e.g. whilst paused: the clips, then any upper pose and turned head */
  poseNow() {
    this.mixer.update(0);
    // a corpse fitted to the floor, as each tick does, else shown a frame as its clip lies
    rebindFall(this);
    tickFall(this);
    tickSettle(this);
    this.tickHead(0, this.tickUpper(0));
    this.tickTurn(0);
  }

  /** Their arms posed by `key` ease over from where they are, as its clip is swapped, e.g. by `Npc.setMuzzleAvoid` */
  reswapUpper(key: AnimationClipKey, secs = upperFadeSecs) {
    for (const u of [this.upper, this.upperLeft]) {
      if (u.key !== key || u.blend === 0) continue;
      for (const b of u.bones) b.from.copy(b.written);
      // one under way keeps its pace, e.g. drawn in by an obstacle
      Object.assign(u, { swap: 0, swapSecs: u.swap < 1 ? Math.min(secs, u.swapSecs) : secs });
    }
  }

  /** Their eyes take a look, whatever their pose */
  setEyes(look: EyesKey) {
    this.eyes.look = look;
    this.eyes.secs = 0;
    this.tickEyes(0);
  }

  /** A fresh skeleton: the bones an upper clip, or a shake of the head, writes */
  setGroup(group: THREE.Group) {
    const bonesOf = (...names: string[]) => names.flatMap((name) => newUpperBone(group.getObjectByName(name)) ?? []);
    for (const side of ["left", "right"] as const) {
      const bones = bonesOf(`${side}arm`, `${side}forearm`);
      Object.assign(this.upperOf(side), { torso: bonesOf("stomach", "chest"), bones });
    }
    this.upperHead.entry = bonesOf("head")[0] ?? null;
    this.turn.bones = bonesOf("hips", "stomach", "chest", "head");
    const [root = null, stomach = null] = bonesOf("skeleton-root", "stomach");
    Object.assign(this.blade, { root, stomach });
    this.breath.chest = null;
  }

  /** Their own pace again, once a move's `fast` is over — see `setOff` */
  endFast() {
    if (this.wasHurry == null) return; // e.g. from before a hot reload
    [this.hurry, this.wasHurry] = [this.wasHurry, null];
    this.syncMaxSpeed();
  }

  /** Run, or stop running, mid-move: the gait follows their speed — see `syncGait`. It is their own pace */
  setHurry(hurry: boolean) {
    this.hurry = hurry;
    if (this.wasHurry != null) this.wasHurry = hurry;
    this.syncMaxSpeed();
  }

  /**
   * Show `key` in place of idle: a pain clip once, a looped one e.g. pacified until `null` releases them.
   * Released, a fallen corpse gets up first. With `snap` they are let go at once, with no fade
   */
  setHurt(key: null | AnimationClipKey, impact?: HitImpact, { snap = false } = {}) {
    const dead = this.dead === true;
    /** Knocked down alive, until now */
    const wasDowned = this.attack.downed !== null;
    /** A clip asked for whilst they got up, shown once up */
    let asked: undefined | AnimationClipKey;
    if (impact !== undefined && impact.flinched !== true)
      flinch(
        this,
        impact.part,
        impact.at,
        impact.dir,
        dead ? flinchConfig : impact.outcome === "kill" ? killFlinchConfig : hitFlinchConfig,
      );
    if (key !== null && dead) return; // a corpse only jolts
    if (key !== null && this.attack.downed !== null) return hitDowned(this, impact);
    if (key === null && (dead || this.attack.downed !== null) && !snap && startRise(this) === true)
      return void (this.attack.downed = null);
    if (key === null) this.attack.downed = null;
    const kill = impact?.outcome === "kill";
    /** Knocked over, as a kill does: killed, decked or out cold */
    const fell = fells(impact?.outcome);
    /** As the shot worked it out, else fitted here */
    const fall = impact?.death !== undefined ? impact.death.fall : fallOf(this, key, impact?.dir, impact?.flinched);
    if (fall !== null) {
      key = fall.key;
      if (fell && key === hitConfig.sink) key = deathConfig.sinkDie;
      if (impact?.limp === true) key = deathConfig.limp[key] ?? key;
    }
    if (fall?.seated != null) {
      this.w.npc.setNpcDo(this.npc.key, null); // off the seat, so it is free
      this.idleClip = this.npc.clips[defaultIdleAnimationClipKey]; // got up, they stand
    }
    // a robot falls and lies dead by its own clips
    if (fell && key !== null && robotic(this.npc)) key = deathConfig.robotDie[key] ?? deathConfig.robotDead[key] ?? key;
    /** The looped clip they are in, e.g. pacified or collapsed: a pain clip goes back to it */
    const held = this.hurt !== null && onceClips.has(this.hurt.key) === false ? this.hurt.key : null;
    const pacified = held !== null && isPacified(held);
    if (key !== null && fell === false && pacified && (isPacified(key) || headClips.has(key))) return;
    if (key !== null && held === "collapsed" && postureOf(key) === "stand") return this.hitDown(impact);
    const changed = key !== (this.hurt?.key ?? null);
    /** Put down: collapsed or pacified after, as `hitConfig.next`. Else they recover. A clip set by hand always is */
    const down = impact === undefined || impact.outcome === "pacified";
    /** What follows the clip: killed, the dead pose. One pacified stays so, whatever else hits them */
    const next = kill
      ? key !== null && dieClips.has(key)
        ? null // held lying where it lands
        : (deadPoseOf(this, this.hitPosture) ?? null)
      : key !== null && down && pacified === false
        ? (hitConfig.next[key] ?? held)
        : held;
    const rate =
      key !== null && dieClips.has(key) ? THREE.MathUtils.lerp(...deathConfig.dieRate, this.w.gameTime.random()) : 1;
    if (key !== null && this.crawl.transition !== null) this.endCrawlTransition(); // hurt going down or up, it ends at once
    this.hurt = key === null ? null : { key, secs: 0, next, rate };
    if (key !== null) {
      this.dead = kill;
      // decked or out cold, held down: the decked come round `w.guns.deckedSecs` after landing — see `tickDowned`
      if (fell && !kill) {
        const rise = impact?.outcome === "decked" ? this.w.guns.deckedSecs : undefined;
        this.attack.downed = { until: Number.POSITIVE_INFINITY, rise };
        this.setEyes("shut"); // out cold, till they come round or are revived
      }
      if (!fell && key === hitConfig.pacified.lie) this.setEyes("half"); // dazed
      // dead or out cold in a seat, as the shot pushed them
      if (fell && impact !== undefined && postureOf(clipKeyOf(this.idleClip)) === "sit") pushSlump(this, impact.dir);
      this.settle = null;
      takeClutch(this.clutch, this, impact);
      if (fall !== null && dieClips.has(key)) startFall(this, fall);
    } else if (dead || wasDowned || this.eyes.look === "scared" || this.eyes.look === "half" || this.fall != null) {
      this.dead = false;
      this.setEyes("open");
      if (this.fall != null) {
        asked = this.fall.rising?.next;
        this.leaveFall(snap);
      }
    }
    const fade = key !== null ? hitConfig[onceClips.has(key) ? "fadeInSecs" : "holdFadeSecs"] : snap ? 0 : undefined;
    // a clip asked for as they got up blends in from the get-up below: its handover to their rest pose is no fade
    if (asked === undefined) this.setPose(this.restKey, { force: key !== null, fade });
    const action = key !== null ? this.mixer.existingAction(this.npc.clips[key]) : null;
    action?.setEffectiveTimeScale(rate);
    const { hurt } = this;
    // killed or knocked out straight into a looped pose, e.g. sat, with no clip to end first: held still at once
    if (kill && key !== null && onceClips.has(key) === false) this.holdStill();
    else if (fell && hurt !== null && onceClips.has(hurt.key) === false) {
      hurt.secs = this.npc.clips[hurt.key].duration; // nothing to play out
      landDowned(this);
    }
    if (key === hitConfig.sink) this.setEyes("scared"); // until released
    this.w.r3f?.invalidate();
    if (changed) this.w.events.next({ key: "npc-hurt", npcKey: this.npc.key, clip: key, dead: this.dead });
    if (asked !== undefined) this.showClip(asked);
  }

  /** Whether a wall is within `armInSide` ahead of them or to their right, the gun's side */
  isWallByArm() {
    const { armInSide } = npcConfig.dist;
    return this.roomBy("ahead") < armInSide || this.roomBy("right") < armInSide;
  }

  /** Metres of navmesh ahead of them or to their right, up to `depth`. `Infinity` off it */
  roomBy(way: "ahead" | "right", depth: number = npcConfig.dist.armInSide) {
    const { nodeRef, point, rotation } = this.npc;
    if (nodeRef === null) return Infinity;
    const [sin, cos] = [Math.sin(rotation.y), Math.cos(rotation.y)];
    const dir = way === "ahead" ? { x: -sin, y: -cos } : { x: cos, y: -sin };
    return this.npc.roomAhead(point, nodeRef, depth, dir, dir).room;
  }

  /**
   * A wall close ahead, `room` metres off, from `move` on each held step of `wasd_delta --nav`: whether it `stops` them.
   * Stood with a gun in hand, it draws their right arm in as `phaser_aim_avoid` whilst free, e.g. not raised nor reaching
   */
  setNearWall(next: false | "ahead" | "beside", room = Infinity, stops = false) {
    this.wall.near = next;
    this.wall.room = room;
    this.wall.stops = stops;
    this.syncMaxSpeed();
    const now = this.w.gameTime.now();
    if (next !== false) this.wall.armInUntil = now + npcConfig.time.armInHold;
    else if (this.wall.armIn !== null && now < this.wall.armInUntil) {
      // held a moment, then let go if still clear
      this.w.e.after(this.wall.armInUntil - now, () => this.wall.near === false && this.setNearWall(false));
      return;
    }
    /** Without a gun in hand the arm swings on: held still, it reads as carrying one */
    const want = next !== false && this.posture === "stand" && this.w.guns?.holds(this.npc.key) === true;
    // let go, or taken over e.g. raised: no longer ours
    if (this.upper.target === 0 || this.upper.key !== this.wall.armIn) this.wall.armIn = null;
    if (want === (this.wall.armIn !== null)) return;
    if (this.wall.armIn !== null) {
      this.setUpper(null, { byWall: false }); // no wall near by now: at rest by one, `startIdle` keeps it in
      this.wall.armIn = null;
    } else if (this.upper.target === 0) {
      this.wall.armIn = poseConfig.poses.aim.avoid;
      // the player's folds at the elbow first, else the gun swings out into the wall
      this.setUpper(this.wall.armIn, { byWall: false, fold: this.w.player?.is(this.npc.key) === true });
    }
  }

  /** The ONLY way the clip on show changes: everything else fades out as `next` fades in */
  setPose(next: AnimationClipKey, { fade = fadeSecs[this.pose]?.[next] ?? defaultFadeSecs, force = false } = {}) {
    // a new pose ends a stop under way. The same pose shown again, e.g. on new clips, leaves it be
    if (next !== this.pose) this.stopSecs = 0;
    this.stalled = false; // a pose shown ends a stall
    if (next !== "lean_wall") leaveWall(this.npc);
    if (next === this.pose && force === false) {
      return;
    }

    const shown = this.strafe.on === true ? (strafeSets.find((keys) => keys[0] === next) ?? [next]) : [next];
    /** Strafing from one set to another, e.g. walk to run: each gait takes its counterpart's weight */
    const from =
      this.strafe.shown === true && shown.length > 1 ? strafeSets.find((keys) => keys[0] === this.pose) : undefined;
    const weightOf = (i: number) =>
      from === undefined ? (i === 0 ? 1 : 0) : (this.mixer.existingAction(this.npc.clips[from[i]])?.weight ?? 0);
    const { clips } = this.npc;

    // the mixer saves a bone's rest as a clip first plays on it: never one still turned, e.g. sat
    const turned = this.turn.written ? this.turn.bones.filter((b) => b.bone.quaternion.equals(b.written)) : [];
    for (const b of turned) putBack(b);
    const action = this.mixer.clipAction(clips[next]);
    // held on its last frame, so it does not wrap as it fades out. A skin's own clip by its name, e.g. `scp_017_lie`
    const once = onceClips.has(next) || onceClips.has(clips[next].name as AnimationClipKey);
    action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = once;
    /** Already on show, e.g. walk as a strafe starts: restarting it would pop the feet and dip its weight */
    const kept = next === this.pose && action.isRunning();
    /** Still fading out, e.g. a crouch let go and taken again at once: restarted from nought, the bones would dip to rest */
    const fadingOut = kept === false && fade > 0 && action.isRunning() && action.getEffectiveWeight() > 0;
    if (fadingOut === true) fadeBackIn(action, fade);
    else if (kept === false) (fade > 0 ? action.reset().fadeIn(fade) : action.reset()).play();
    action.weight = weightOf(0); // `syncStrafe` weighs the four, fading or not
    for (const [i, key] of shown.slice(1).entries()) {
      const other = this.mixer.clipAction(clips[key]).reset().play();
      other.weight = weightOf(i + 1);
      if (kept === false && fade > 0) other.fadeIn(fade); // else `syncStrafe` eases them in from nought
    }
    for (const { bone, written } of turned) bone.quaternion.copy(written);
    this.strafe.shown = shown.length > 1;
    // walk <-> run: the phase carries over, else the feet pop
    const prev = this.mixer.existingAction(clips[this.pose]);
    if (kept === false && prev !== null && isGait(this.pose) && isGait(next)) {
      action.time = (prev.time / clips[this.pose].duration) * clips[next].duration;
    }
    // after `next` plays: a bone no action holds is reset to rest, upright, until the mixer next runs.
    // the shared clips too, so one from a set since swapped never plays on, e.g. a walk mid-disguise
    for (const clip of new Set([...Object.values(clips), ...Object.values(this.w.npc.clips)])) {
      // added over the pose, weighed by `tickLean`
      if (clip.blendMode === THREE.AdditiveAnimationBlendMode || shown.some((key) => clips[key] === clip)) {
        continue;
      }
      const hidden = this.mixer.existingAction(clip);
      if (hidden === null) {
        continue;
      }

      if (fade <= 0) {
        // a fade of no length weighs nothing until time moves on, which whilst paused it does not
        hidden.stop();
      } else {
        // fade out from current weight -- `fadeOut` starts from full weight
        hidden.weight = hidden.getEffectiveWeight();
        hidden.fadeOut(fade);
      }
    }
    if (this.pose === "shuffle") this.mixer.timeScale = 1; // see `lookAt`
    const { restUpper } = this;
    if (restUpper !== null && (shuffleStepClipKeys as AnimationClipKey[]).includes(next) === false) {
      // the shuffle's legs give way: its upper body hands back, in step if to the clip it came from
      if (clips[next] === restUpper.clip) action.time = restUpper.action.time;
      restUpper.action.fadeOut(Math.max(fade, minFadeSecs));
      this.restUpper = null;
    }
    /** Their label glides. A pose taken mid-glide glides on, e.g. a raised phaser's as they stand */
    const crouchMove = isCrouch(this.pose) || isCrouch(next) || this.npc.labelMove != null;
    const rising = riseClips.has(next); // their label rises with them, over the whole clip
    const { group } = this.npc;
    if (stanceConfig.on && group !== null && isStride(this.pose) && isStill(next)) {
      undoOverBody(this.overBody); // as posed: a corpse's lift, held as well, would lift them twice
      takeStance(this.stance, group, this.npc);
      tickOverBody(this.overBody, this, 0); // and put back at once, else a frame drawn without it
    }
    this.pose = next;
    this.posture = postureOf(next);
    // sat or lain they are elsewhere, and a hold easing out would slide them on the seat
    if (this.stance.held === true && this.posture !== "stand") letGo(this.stance);
    /** The pose they look to be in: a fall dead starts stood, but they end lain */
    const looks = dieClips.has(next) ? "lie" : next;
    this.headHeight.goal = this.headYOf(looks);
    if (fade > 0 && this.headHeight.y !== 0)
      this.headHeight.rate = Math.abs(this.headHeight.goal - this.headHeight.y) / fade;
    else this.headHeight.y = this.headHeight.goal; // e.g. their first pose
    this.npc.setBubbleHeight(bubbleHeightForClip(looks));
    this.npc.setLabelYShift(
      this.labelShiftFor(looks),
      crouchMove || looks !== next || rising,
      rising ? clips[next].duration : crouchMove ? fade : undefined, // a crouch's, in step with `headHeight`
    );
    this.w.events.next({ key: "npc-posed", npcKey: this.npc.key });
  }

  /** Their label's lift in `pose`: as far above their own head as a default npc's is above theirs, scaled with them */
  labelShiftFor(pose: AnimationClipKey, headY = this.headHeight.goal) {
    const shift = labelYShiftForClip(pose);
    const defaultHeadY = this.w.npc.headYByPose[pose];
    if (defaultHeadY === undefined || headY === 0) return shift; // e.g. before their first pose
    const { heightScale, headScale } = this.npc;
    return headY / (npcScale * heightScale) + shift - defaultHeadY / npcScale + (headScale - 1) * headHeight;
  }

  /** Start or stop strafing mid-move, as `face.aim` or `strafe.always` changes: stopping eases out in `syncStrafe` */
  setStrafe(on: boolean) {
    this.strafe.on = on || this.crawling; // crawling, always
    this.backwards = false;
    if (this.npc.agent !== null) this.npc.agent.maxSpeed = this.maxSpeedFor();
    this.showGait();
  }

  /**
   * Ease `key` in over an arm (and the head), or out with `null`, over `fadeSecs` — from another shown, in `swapSecs`.
   * `played`: start the clip at `0` and at full weight, for one whose first frame IS the pose e.g. `sit_reach`.
   * `past`: sat at a table (`isUnderTable`), the arm goes up and comes down by way of `sitArmVia`, past its edge.
   * `byWall`: stood, likewise, so the hand keeps in. Kept until given again, a lowering included, and taken only at rest or full.
   * `fold`: by Euler angles (`foldMix`), so the elbow bends before the forearm swings in, a swap's too. Kept until another key, a lowering included.
   * `onHead`: its hand is at their head, and stays there as the head turns — see `tickTurn`.
   * `snap`: shown or gone at once, e.g. as restored.
   * `hold`: let go holding still, its clip stopped where it is, e.g. flailing arms as they fall
   */
  setUpper(
    key: null | AnimationClipKey,
    {
      swapSecs = upperFadeSecs,
      fadeSecs = upperFadeSecs,
      side = "right" as Side,
      played = false,
      past = false,
      onHead = false,
      byWall = undefined as undefined | boolean,
      fold = false,
      snap = false,
      hold = false,
    } = {},
  ) {
    const u = this.upperOf(side);
    u.held = key === null && hold;
    if (side === "left") this.talking.gesture = false; // whoever sets it last owns it, e.g. a pose
    u.fadeSecs = fadeSecs;
    if (key !== null) Object.assign(u, { past, onHead, fold });
    // a fade's route is set as it starts: changed mid-fade, the arm would jump from one path to the other
    if (byWall !== undefined && (u.blend === 0 || u.blend === 1)) u.byWall = byWall;
    if (played === true) Object.assign(u, { time: 0, blend: 1 });
    if (key !== null && u.key !== null && key !== u.key && u.blend > 0) {
      // shown: ease over from where they are, in `swapSecs`
      for (const b of u.bones) b.from.copy(b.written);
      Object.assign(u, { swap: 0, swapSecs });
    }
    if (key !== null) u.key = key;
    u.target = key === null ? 0 : 1;
    if (snap === true) [u.blend, u.swap] = [u.target, 1];
  }

  /**
   * Their head moves for `secs` as they speak, over any pose or shake. `0` stops it.
   * With `gesture`, their left arm talks too whilst it may — see `canGesture`
   */
  talk(secs: number, gesture = false) {
    const { talking } = this;
    if (talking.weight === 0) talking.t = 0;
    talking.secs = secs;
    if (secs > 0 && gesture === true && this.canGesture()) {
      if (this.upperLeft.key !== "talk_left") this.setUpper("talk_left", { side: "left" });
      talking.gesture = true;
    } else this.endGesture();
    this.w.r3f?.invalidate();
  }

  /** Whether their left arm may talk: free or already ours, stood or sat, and no wall near */
  canGesture() {
    const { key } = this.upperLeft;
    const free = key === null || (key === "talk_left" && this.talking.gesture === true);
    const upright = this.posture === "stand" || this.posture === "sit";
    return free && upright && this.support.on === false && this.wall.near === false && this.hurt === null;
  }

  /** Lets go of `talk_left` if we set it, e.g. not a pose's */
  endGesture() {
    const { talking, upperLeft } = this;
    if (talking.gesture === true && upperLeft.key === "talk_left" && upperLeft.target === 1)
      this.setUpper(null, { side: "left" });
    talking.gesture = false;
  }

  /** A "no": they shake their head, over whatever pose or upper clip has it */
  shakeHead() {
    this.headShake = 0;
    this.w.r3f?.invalidate();
  }

  /** Down on their belly at once, pending, e.g. restored: no clip leads there */
  snapCrawl() {
    // dead or hurt, held in that clip: crawling only to walkers, never posed live
    if (this.dead === true || this.hurt !== null) return void (this.idleClip = this.npc.clips.crawl_low);
    if (this.crouchLevel !== 2) this.requestCrouch(2, true);
    if (this.crouchLevel !== 2) return; // e.g. at a doable
    this.crawl.pending = true;
    [this.strafe.asked, this.strafe.on, this.backwards] = [true, true, false]; // never turned whilst down: they strafe
    this.idleClip = this.npc.clips.crawl_low;
    this.setPose(this.restKey, { fade: 0, force: true });
  }

  /** `snapStill`, their clips and mixer's clock from nought: so a lockstep run blends the same, bit for bit */
  rewind() {
    this.mixer.stopAllAction();
    this.mixer.time = 0;
    this.snapStill();
    this.mixer.update(0); // else at their bind pose till a tick
  }

  /** Stood still at once, e.g. respawned: the rest pose without a fade, and no stance holding the feet where they were */
  snapStill() {
    this.setPose(clipKeyOf(this.idleClip), { fade: 0, force: true });
    dropWallRest(this);
    resetIdle(this);
    if (this.stance.held === true) letGo(this.stance);
  }

  /** Show the move's gait unless on show: a walk runs on into a move's next leg, a strafe let go eases out in `syncStrafe` */
  showGait() {
    if (this.crawl.transition !== null) return void (this.moving = true); // shown once down or up
    const [ahead, , back] = this.gaitKeys;
    // collapsed, the scoot. Else ahead, or a half turn round. A run not strafing swings its arms
    const clipKey =
      this.dragged === true
        ? "collapsed_drag"
        : this.backwards === true
          ? back
          : ahead === "run_ahead" && this.strafe.on === false
            ? "run"
            : ahead;
    // a look or a spawn in between puts idle on, and it must be shown again or they slide
    const shown =
      this.backwards === true || this.crouched || this.dragged
        ? this.pose === clipKey || (this.pose === "crouch_half_run" && clipKey === "crouch_half_stride")
        : isGait(this.pose);
    if (this.moving === true && shown === true && (this.strafe.on === false || this.strafe.shown === true)) return;
    this.moving = true;
    this.stopSecs = 0; // walking on, e.g. as a stop eased out
    this.moveClip = this.npc.clips[clipKey];
    this.gaitSecs = 0;
    this.setPose(clipKey, { force: this.strafe.shown !== this.strafe.on });
  }

  startIdle({ force = false } = {}) {
    this.endFast();
    this.npc.resolve.move("idle");
    this.npc.endVia();
    if (this.shuffling === true) [this.shuffling, this.strafe.on] = [false, false];

    const skip = !this.arrive && !force;
    this.arrive = true;

    if (skip) {
      return;
    }

    // at rest by a wall the arm stays in, else the next step flicks it. Else let go, e.g. killed or no longer the player
    this.setNearWall(this.wall.armIn !== null && this.isWallByArm() ? "beside" : false);
    this.npc.last.idleTime = this.w.gameTime.now();
    const agent = this.npc.agent;

    if (agent) {
      agent.separationWeight = agentConfig.separationWeight.idle;
      agent.walking = false;
      agent.maxAcceleration = agentConfig.maxAcceleration.idle;
      agent.maxSpeed = agentConfig.maxSpeed.idle;
      const [vx, , vz] = agent.velocity;

      // pin ahead by stopping distance v²/2a so agent decelerates without reversing
      const speed = Math.hypot(vx, vz);
      const pinAhead = speed ** 2 / (2 * agentConfig.maxAcceleration.idle);
      const pinX = this.npc.position.x + (vx / (speed || 1)) * pinAhead;
      const pinZ = this.npc.position.z + (vz / (speed || 1)) * pinAhead;
      const ahead = this.w.npc.getClosestPoly({ x: pinX, y: pinZ }, 0.1);
      // past an edge they are pressed against, ahead is off the navmesh: pinned where they stand instead
      if (this.npc.pinTo(ahead) === false) this.npc.pinTo(this.w.npc.getClosestPoly(this.npc.point, 0.1));
    }

    this.face.rate = 0;
    const { aim } = this.face;
    if (aim?.untilRest === true) this.face.aim = null;
    // still fast, e.g. paused mid-stride: their gait goes on until slowed, else they slide in the rest pose
    // going down or up rests once done
    if (this.crawl.transition === null) {
      if (this.moving === true && this.speed > stopBelow) this.stopSecs = this.speed / agentConfig.maxAcceleration.idle;
      else this.setPose(this.restKey, { force: this.moving });
    }
    this.moving = false;
    // a look on the move they arrived before finishing: the rest of it on the spot
    if (aim?.untilRest === true) this.lookAt(this.bearingOf(aim.at), 0, aim.rate);
  }

  /**
   * Show the gait — walk, from rest: `syncGait` breaks into a run — and release the agent `aimAt` pinned. A mirror npc
   * has no agent: its movement arrives over the network (see `use-world-net`)
   */
  startMoving(arrive = true) {
    this.shuffling = false; // e.g. a walk taking over a shuffle
    this.attack.statue = null; // a statue's held pose lasts until it moves
    this.endTurn(); // e.g. a look that took over `turnBeforeMoving`'s
    const agent = this.npc.agent;
    if (agent !== null) {
      // both on release: `onTick` drops the acceleration of anyone at rest, the pinned included
      agent.maxAcceleration = agentConfig.maxAcceleration.walk;
      agent.walking = true; // touching them, others slide to their own right: docs/navcat.md
      agent.maxSpeed = this.maxSpeedFor();
    }
    // after the turn, so a long one does not eat the stuck grace
    this.npc.last.moveTime = this.w.gameTime.now();
    this.arrive = arrive;
    this.showGait();
  }

  /** Steps whilst the crowd eases them a short way, keeping their facing: `syncStrafe` blends `shuffleStepClipKeys` by heading */
  startShuffle(to: Geom.VectJson) {
    const { agent } = this.npc;
    if (agent !== null) {
      agent.maxAcceleration = agentConfig.maxAcceleration.idle;
      agent.maxSpeed = this.shuffleSpeed();
      agent.walking = true;
    }
    this.npc.last.moveTime = this.w.gameTime.now();
    [this.arrive, this.backwards, this.strafe.on, this.strafe.shown] = [true, false, true, false];
    this.strafe.asked = true; // else, not aiming, it is let go as a walk
    this.shuffling = true;
    this.moving = true;
    const { clips, position, rotation } = this.npc;
    /** Stood, shuffle steps. Crouched, the crouch's own gaits: half crouched, a sneak */
    const keys = this.gaitKeys;
    this.moveClip = clips[keys[0]];
    if (this.crouched === false) {
      // the shuffle keys the legs alone: the rest clip carries on above them, from where it is
      const restClip = clips[this.restKey];
      const upper = this.mixer.clipAction(upperOf(restClip)).reset().play();
      upper.time = this.mixer.existingAction(restClip)?.time ?? 0;
      this.restUpper = { action: upper, clip: restClip };
    }
    this.setPose(keys[0]);
    // stepping the way they go from the first step, rather than eased round from ahead
    const heading = headingOf(rotation.y, to.x - position.x, to.y - position.z);
    keys.forEach((key, i) => void (this.mixer.clipAction(clips[key]).weight = gaitWeight(heading, i)));
  }

  /**
   * Shuffling or `exact`, undoes the crowd's slowdown within twice their radius of the target to its root.
   * So they ease in but arrive. Else `1`
   */
  arriveScale() {
    const { agent, position } = this.npc;
    if (agent === null || (this.shuffling === false && this.exact === false)) return 1;
    const [tx, , tz] = agent.targetPosition;
    const [d, r] = [Math.hypot(tx - position.x, tz - position.z), 2 * agent.radius];
    return Math.sqrt(r / Math.min(r, Math.max(d, npcConfig.dist.arriveMin)));
  }

  /** A shuffle's top speed: `maxSpeed.shuffle`, eased in by `arriveScale` */
  shuffleSpeed() {
    const { shuffle, crouchShuffle } = agentConfig.maxSpeed;
    return this.pace * (this.crouched === true ? crouchShuffle : shuffle) * this.arriveScale();
  }

  /** Whilst `fast` the gait follows `speed` — with hysteresis, and a least time on each — else walk. Strafing, by heading */
  syncGait(delta: number) {
    if (this.backwards === true || this.crawling === true) return; // one gait
    this.gaitSecs += delta;
    const half = this.crouchLevel === 1;
    const key = clipKeyOf(this.moveClip);
    const running = half ? key === "crouch_half_run" : isRun(key);
    const fast = this.fast;
    if (fast === false && running === false) return; // walking on, as most are
    const { runAbove, walkBelow, minSecs } = agentConfig.gait;
    const shown = half ? this.pose === key : isGait(this.pose);
    if (this.gaitSecs < minSecs || shown === false) return;
    // strafing or crouched, a walk tops out lower than `maxSpeed.walk`: the thresholds scale with it
    const scale = (this.strafe.on === true ? this.strafe.top.walk : this.walkSpeed()) / agentConfig.maxSpeed.walk;
    const next = fast && (running ? this.speed >= walkBelow * scale : this.speed > runAbove * scale);
    if (next === running) return;
    this.gaitSecs = 0;
    const [walk, run] = half
      ? ([this.gaitKeys[0], "crouch_half_run"] as const)
      : (["walk", this.strafe.on ? "run_ahead" : "run"] as const);
    this.moveClip = this.npc.clips[next ? run : walk];
    this.setPose(clipKeyOf(this.moveClip));
  }

  /** Mid-move, the agent's top speed follows a change of intent. Not whilst pinned (`0`), nor strafing (`syncStrafe`'s) */
  syncMaxSpeed() {
    const { agent } = this.npc;
    if (agent !== null && this.moving === true && this.strafe.on === false && agent.maxSpeed > 0)
      agent.maxSpeed = this.maxSpeedFor();
  }

  /** Weigh the directional gaits by heading relative to facing — the nearest two — and keep them in step, paced and sped by that way */
  syncStrafe(delta: number) {
    const { clips, agent, rotation } = this.npc;
    const keys = this.gaitKeys;
    const actions = keys.map((key) => this.mixer.clipAction(clips[key]));
    const [vx, , vz] = agent?.velocity ?? [0, 0, 0];
    const ease = 1 - Math.exp(-delta / strafeEaseSecs); // alike for all four, so they still sum to 1
    if (this.strafe.on === false) {
      // let go mid-move: all to `walk`, which then shows alone
      actions.forEach((action, i) => void (action.weight += ((i === 0 ? 1 : 0) - action.weight) * ease));
    } else if (Math.hypot(vx, vz) >= 0.05) {
      // creeping, their velocity swings about: the last weights are kept
      const heading = headingOf(rotation.y, vx, vz);
      actions.forEach((action, i) => void (action.weight += (gaitWeight(heading, i) - action.weight) * ease));
    }
    const blend = (byKey: Partial<Record<GaitKey, number>>, set: readonly GaitKey[] = keys) =>
      actions.reduce((sum, action, i) => sum + action.weight * (byKey[set[i]] ?? 0), 0);
    const strafeTop = this.strafe.top;
    strafeTop.walk = blend(strafeSpeed, strafeClipKeys);
    strafeTop.run = blend(strafeSpeed, runStrafeClipKeys);
    this.strafe.walkNear = blend(npcConfig.dist.strafeWalkNear, runStrafeClipKeys);
    // as fast as that way allows, running whilst `fast`. Stopping, they keep idle's, else they slide back
    if (agent !== null && this.moving === true && this.strafe.on === true)
      agent.maxSpeed = this.shuffling
        ? this.shuffleSpeed()
        : (this.fast === true
            ? strafeTop.run
            : this.pace *
              blend(strafeSpeed) *
              (this.hurry === true && this.crawling === true ? crawlConfig.fastScale : 1)) * this.arriveScale();

    const [walk] = actions;
    // `tick`'s pace, a cycle per ground the blend covers
    const timeScale = (walk.timeScale * walk.getClip().duration) / (blend(gaitStride) || 1);
    const phase = walk.time / walk.getClip().duration;
    actions.forEach((action, i) => {
      action.timeScale = timeScale;
      if (i === 0) return;
      // the third, `backwards` or `crouch_backwards`, is the first reversed: a half cycle on, the same foot swings
      const offset = i === 2 ? 0.5 : 0;
      action.time = ((phase + offset) % 1) * action.getClip().duration;
    });
    if (this.moving === true && this.strafe.on === false && walk.weight > 0.99) {
      const key = keys[0] === "run_ahead" ? "run" : keys[0]; // its arms swing again
      this.moveClip = clips[key];
      this.setPose(key, { force: true });
    }
  }

  /** The ONLY per-frame work: the mixers, the colour fade, the gait's pace, and the facing */
  tick(delta: number) {
    tickLean(this, delta);
    tickIdle(this, delta);
    tickWallRest(this, delta);
    tickStatueHold(this);
    tickHeld(this, delta);
    this.mixer.update(delta);
    const dy = this.headHeight.goal - this.headHeight.y;
    if (dy !== 0) this.headHeight.y += Math.sign(dy) * Math.min(Math.abs(dy), this.headHeight.rate * delta);
    rebindFall(this);
    tickFall(this);
    tickSettle(this);
    centreHeld(this);
    this.putBackArm(this.clutch?.side ?? "left", this.clutch); // first, as it writes last
    undoFlinch(this);
    undoWounded(this); // after the flinch's, as it writes before
    undoSlump(this);
    // as the pose and its arms' clips left them, before either reads them again
    if (this.turn.written === true) {
      for (const b of this.turn.bones) putBack(b);
      this.turn.written = false;
    }
    putBack(this.blade.root);
    putBack(this.blade.stomach);
    putBack(this.square?.stomach ?? null); // after the blade's, as it writes before
    this.putBackArm("left", this.support);
    this.putBackArm("right", this.recoil);
    undoOverBody(this.overBody);
    this.tickLieLook(delta);
    this.tickSquare(delta);
    this.tickHead(delta, this.tickUpper(delta));
    this.tickBlade(delta);
    this.tickTurn(delta);
    this.tickAimArm(delta);
    this.tickAimLeftArm();
    this.tickRecoil(delta);
    /** Their room is dark, so nothing of them is drawn: what is only for show waits — see `docs/frame-cost.md` */
    const shown = this.npc.hidden !== true;
    if (shown) this.tickSupport(delta);
    if (shown) this.npc.easeLabel(delta);
    this.tickHurt(delta);
    if (shown) this.tickBreath(delta);
    if (shown && this.eyes.busy === true) this.tickEyes(delta);
    const { stance } = this;
    if (stance.held === true && this.npc.group !== null)
      tickStance(stance, this.npc.group, isStill(this.pose), delta, this.npc);
    if (this.overBody !== undefined) tickOverBody(this.overBody, this, delta);
    if (shown) tickSlump(this, delta);
    if (shown) tickWounded(this, delta);
    tickFlinch(this, delta); // over what every other wrote
    // last, so the hand meets the wound where the flinch and stance leave it
    if (shown && this.clutch !== undefined) tickClutch(this.clutch, this, delta); // only for show
    tickGrasp(this, delta);
    tickPalm(this, delta);

    const { fadeState: f, face } = this;
    const { colorScale, rotation } = this.npc;

    const { aim } = face;
    // sat or lain their body keeps its facing, e.g. a seat's: else an aim not yet let go turns it. Crawling, nothing does
    // leant on a wall, nor does the player's own, e.g. `follow.aim`
    const turns = this.posture === "stand" && this.inCrawl === false && this.pose !== "lean_wall";
    if (aim && face.turn === null && turns) {
      face.target = this.bearingOf(aim.at);
      face.rate = aim.rate;
    }
    const { strafe } = this;
    const strafes = strafe.always || aim !== null;
    if (this.moving === true && strafe.asked === null && strafes !== strafe.on) {
      this.setStrafe(strafes); // e.g. armed mid-move
    }

    if (f.delta !== 0) {
      const step = colorScale.value + 0.5 * f.delta * delta;
      const next = f.delta < 0 ? Math.max(f.target, step) : Math.min(f.target, step);
      colorScale.value = next;
      if (next === f.target) {
        f.delta = 0;
        this.npc.material.needsUpdate = true;
        this.npc.resolve.fade("fade");
      }
    }
    if (shown) {
      this.tickRoomLit(delta);
      this.npc.tickMarks(delta);
    }

    const lowering = this.crawl.transition !== null; // down or up, held still in its clip
    if (lowering === false && this.stopSecs > 0 && (this.stopSecs -= delta) <= 0) this.setPose(this.restKey);
    if (lowering === false && (this.moving === true || this.stopSecs > 0)) {
      if (this.moving === true && this.shuffling === false) this.syncGait(delta);
      const key = clipKeyOf(this.moveClip);
      const action = this.mixer.clipAction(this.moveClip);
      if (this.shuffling === true && isCrouchGait(key) === false) {
        // at their speed, which the crowd eases to nothing: `syncStrafe` divides by the blend's stride
        action.timeScale = Math.max(this.speed, shufflePaceMin);
      } else if (isCrouchGait(key)) {
        // a cycle a stride, at their speed: a strafe divides by the blend's in `syncStrafe`
        const pace = Math.max(this.speed, crouchPaceMin);
        action.timeScale = this.strafe.shown === true ? pace : pace / gaitStride[key];
      } else if (key === "collapsed_drag") {
        action.timeScale = Math.max(this.speed, crouchPaceMin) / dragConfig.stride;
      } else {
        const pace = Math.max(this.speed, walkPaceMin);
        // a straight run a cycle a stride: a strafe divides by the blend's in `syncStrafe`
        action.timeScale =
          key === "run" && this.strafe.shown === false ? (pace * this.moveClip.duration) / gaitStride.run : pace;
        this.syncStall();
      }
      if (this.wounded) action.timeScale *= limpScale(this);
      if (this.strafe.shown === true) this.syncStrafe(delta);
    }

    if (lowering === true) {
      // nothing turns them going down or up: a look waits
    } else if (face.turn !== null) {
      const t = face.turn;
      t.elapsed += delta;
      // begin crossfading back early, so the shuffle has become idle just as the turn lands.
      // Clamped, else a turn shorter than the fade would start it before it had begun
      if (t.longLook === true) {
        const idleFade = Math.min(lookIdleFadeMs / 1000, t.duration);
        if (t.elapsed >= t.duration - idleFade) {
          t.longLook = false;
          this.setPose(this.restKey, { fade: idleFade });
        }
      }
      if (t.elapsed >= t.duration) {
        rotation.y = t.start + t.diff;
        face.target = rotation.y; // steering on from where it landed, not from before it
        face.turn = null;
        face.rate = 0;
        this.npc.resolve.look("lookAt");
      } else {
        // cubic Hermite, leaving at `v0` and landing still — a fresh look's `v0` makes it `2p - p²`
        const p = t.elapsed / t.duration;
        rotation.y = t.start + t.diff * p * p * (3 - 2 * p) + t.v0 * t.duration * p * (1 - p) * (1 - p);
      }
    } else if (face.rate > 0) {
      const turn = deltaAngle(rotation.y, face.target) * (1 - Math.exp(-5 * delta * face.rate));
      // a raised phaser swings no faster than `aimTurnRad`, slower as it draws in
      const { key, swap, target } = this.upper;
      const { aimTurnRad, drawTurnRad, poses } = poseConfig;
      const raised = target === 1 && (key === poses.aim.upper || key === poses.aim.avoid);
      const most = raised ? (key === poses.aim.avoid && swap < 1 ? drawTurnRad : aimTurnRad) * delta : Infinity;
      rotation.y += THREE.MathUtils.clamp(turn, -most, most);
    }
  }

  /** After `tickTurn`, so a sat turn of the torso is allowed for */
  tickAimArm(delta: number) {
    const r = this.upper;
    if (r.key === null || r.aim === null) return;
    const { hold } = r.aim;
    if (hold !== undefined && r.eased > 0) this.holdGun(r.aim, hold.line, hold.weight * r.eased, delta);
    if (hold?.weight === 1) return; // which aimed it too
    const weight = r.aim.weight * r.eased;
    if (weight > 0) this.aimArm(r.aim, weight);
  }

  /** The left arm's aim, e.g. reaching to a low table */
  tickAimLeftArm() {
    const { key, aim, eased } = this.upperLeft;
    if (key !== null && aim !== null && aim.weight * eased > 0) this.aimArm(aim, aim.weight * eased, this.upperLeft);
  }

  /** After the right arm aims: the left hand reaches the gun's `support.grip`, by `support.weight` */
  tickSupport(delta: number) {
    const s = this.support;
    const on = s.on === true && this.posture !== "lie";
    s.weight = THREE.MathUtils.clamp(s.weight + (on ? delta : -delta) / supportConfig.secs, 0, 1);
    if (s.weight === 0) return;
    const gun = this.upper.bones[1]?.bone; // the right forearm, which holds it
    const [upper, fore] = this.upperLeft.bones;
    if (gun === undefined || upper === undefined || fore === undefined) return;
    s.base[0].copy(upper.bone.quaternion);
    s.base[1].copy(fore.bone.quaternion);
    gun.updateWorldMatrix(true, false);
    const at = gun.localToWorld(tmpSupport.fromArray(s.grip ?? supportConfig.grip)); // none from before hmr
    const { ahead, up, out } = supportConfig.elbow;
    const elbow = tmpSupportElbow.set(-out, up, -ahead).applyAxisAngle(yAxis, this.npc.rotation.y);
    const weight = s.weight * s.weight * (3 - 2 * s.weight);
    // stood, a gait's arm swing would roll the arm: crouched, it barely swings
    if (this.crouched) this.reachTo("left", at, weight, elbow);
    else this.gripTo("left", at, weight, elbow);
    s.wrote[0].copy(upper.bone.quaternion);
    s.wrote[1].copy(fore.bone.quaternion);
    s.written = true;
  }

  /** Stood still, the hips and legs take part of the right arm's clip's torso turn, and the stomach turns back as much */
  tickBlade(delta: number) {
    const { blade, upper: r } = this;
    const { root, stomach } = blade;
    const hips = stomach?.bone.parent;
    if (root === null || stomach === null || hips == null) return;
    const still = this.moving === false && this.posture === "stand" && this.crouched === false;
    const want = still && r.key !== null ? (bladeConfig.rad[this.npc.clips[r.key].name] ?? 0) * r.eased : 0;
    if (want === 0 && blade.value === 0) return;
    blade.value += (want - blade.value) * (1 - Math.exp(-bladeConfig.rate * delta));
    if (Math.abs(want - blade.value) < 1e-4) blade.value = want;
    else this.w.r3f?.invalidate(); // still on its way
    if (blade.value === 0) return;
    /** The stomach's parent frame, as the pose has it */
    const above = tmpBladeAbove.copy(root.bone.quaternion).multiply(hips.quaternion);
    const turn = tmpBladeTurn.setFromAxisAngle(yAxis, -blade.value);
    root.base.copy(root.bone.quaternion);
    root.written.copy(root.bone.quaternion.premultiply(turn));
    // turned back by as much, so the chest and all above it stay put
    const back = tmpBladeBack.copy(above).invert().multiply(turn.invert()).multiply(above);
    stomach.base.copy(stomach.bone.quaternion);
    stomach.written.copy(stomach.bone.quaternion.premultiply(back));
  }

  /** Moving whilst the left hand steadies the gun, the chest faces ahead: else a run turns the shoulders, and the hand slips */
  tickSquare(delta: number) {
    const sq = (this.square ??= { weight: 0, stomach: null }); // none on an npc from before a hot reload
    // not crouched: its gaits barely turn the chest
    const on = this.support.on === true && this.moving === true && this.posture === "stand" && !this.crouched;
    sq.weight = THREE.MathUtils.clamp(sq.weight + (on ? delta : -delta) / supportConfig.secs, 0, 1);
    const root = this.blade.root?.bone;
    const stomach = this.blade.stomach?.bone;
    const chest = this.upper.torso[1]?.bone;
    if (sq.weight === 0 || root === undefined || stomach?.parent == null || chest === undefined) return;
    if (sq.stomach?.bone !== stomach) sq.stomach = newUpperBone(stomach);
    if (sq.stomach === null) return;
    chest.updateWorldMatrix(true, false);
    // the chest's turn about the vertical, off the skeleton's root: read off its side, which stays level as it leans
    const fromRoot = rotationOf(root, tmpSquareRoot).invert();
    const side = tmpSquareAhead.set(1, 0, 0).applyQuaternion(rotationOf(chest, tmpSquareTurn).premultiply(fromRoot));
    const w = sq.weight * sq.weight * (3 - 2 * sq.weight);
    const turn = tmpSquareTurn.setFromAxisAngle(yAxis, Math.atan2(side.z, side.x) * w);
    // as the stomach's parent sees it
    const above = fromRoot.multiply(rotationOf(stomach.parent, tmpSquareParent));
    const local = turn.premultiply(tmpSquareParent.copy(above).invert()).multiply(above);
    sq.stomach.base.copy(stomach.quaternion);
    sq.stomach.written.copy(stomach.quaternion.premultiply(local));
  }

  /** Works out the air in their lungs, for `NpcBreath` to draw, and has their body breathe with them */
  tickBreath(delta: number) {
    const { breath } = this;
    if (breath.on === false && breath.amount === 0) return; // nearly everyone, nearly always
    const tune = this.breathTune;
    breath.phase = (breath.phase + (delta * tune.rate * breath.pace) / 60) % 1;
    const step = delta / breathConfig.easeSecs;
    breath.amount = THREE.MathUtils.clamp(breath.amount + (breath.on ? step : -step), 0, 1);
    const full = lungVolume(breath.phase, tune.inhale);

    // their body moves by the pose's own clip, held at the moment it has them this full
    const clock = breath.on === true ? this.breathClock() : null;
    if (breath.held !== clock) {
      if (breath.held !== null) breath.held.timeScale = 1; // it carries on from where it was left
      breath.held = clock;
    }
    if (clock !== null) {
      clock.timeScale = 0;
      clock.time = clipTimeOf(full, breath.phase >= tune.inhale, clock.getClip().duration);
    }

    breath.full = full;
    // the effort of breathing in: none breathing out, which is recoil
    breath.drive = breath.phase < tune.inhale ? Math.sin((Math.PI * breath.phase) / tune.inhale) : 0;
    breath.glow = tune.glow * breath.swell;
    breath.reach = tune.reach * breath.swell;
    this.w.r3f?.invalidate();
  }

  /** Shows the frame their look, or a blink, is at */
  tickEyes(delta: number) {
    const { eyes } = this;
    const { blink, shifty } = eyesConfig;
    let frame: EyeFrame =
      eyes.look === "shifty"
        ? shifty.frames[Math.floor((eyes.secs += delta) / shifty.frameSecs) % shifty.frames.length]
        : eyes.look;

    if (eyes.blinks > 0) {
      const step = Math.floor((eyes.blinkSecs += delta) / blink.frameSecs);
      if (step < blink.frames.length) frame = blink.frames[step];
      else if (eyes.blinks === 1 || eyes.blinkSecs >= blink.frames.length * blink.frameSecs + blink.gapSecs) {
        eyes.blinks--;
        eyes.blinkSecs = 0;
      }
    }

    this.npc.eyesUniform.value = eyeFrames.indexOf(frame);
    eyes.busy = eyes.blinks > 0 || eyes.look === "shifty";
    this.w.r3f?.invalidate();
  }

  /** Turns the head over its pose: a shake, then talk. Nearly always nothing to do */
  tickHead(delta: number, posed = false) {
    const { entry } = this.upperHead;
    const { talking } = this;
    const was = easeHeadDip(this, delta); // a crawler's lowered head
    const dipping = was > 0 || this.crawl.dip > 0; // a last tick at none puts the head back
    const tilt = this.headTilt ?? 0; // undefined on an npc from before hmr
    const tilting = tilt !== 0 || this.headTilted === true;
    const glancing = this.idle?.glance.on === true;
    if (
      (this.headShake === null && talking.secs === 0 && talking.weight === 0 && !dipping && !tilting && !glancing) ||
      entry === null
    )
      return;
    // only if `tickUpper` has not, else this would undo its look e.g. a lain one
    if (posed === false) this.headToPose(entry);
    const { bone } = entry;
    this.turnHeadShake(bone.quaternion, delta);
    this.turnHeadTalk(bone.quaternion, delta);
    if (glancing) turnHeadGlance(this, bone.quaternion);
    dipHead(this, bone.quaternion);
    if (tilt !== 0) bone.quaternion.multiply(tmpQuat.setFromAxisAngle(talkAxis, -tilt));
    [this.headTilted, this.headTilt] = [tilt !== 0, 0];
    entry.written.copy(bone.quaternion);
    if (dipping) measureDipped(this, was);
  }

  /** Adds a shake's turn of the head to `q`, whilst one is under way */
  turnHeadShake(q: THREE.Quaternion, delta: number) {
    if (this.headShake === null) return;
    const { secs, slowing, turns, rad } = headShakeConfig;
    const p = Math.min(1, (this.headShake += delta) / secs);
    const t = 1 - (1 - p) ** slowing;
    /** Nought at either end */
    const angle = rad * Math.sin(2 * Math.PI * turns * t) * Math.sin(Math.PI * t);
    q.multiply(tmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, angle));
    if (p === 1) this.headShake = null;
  }

  /** Adds talk's dip and sway to `q`, eased in and out. Once the words are said, the gesture is let go */
  turnHeadTalk(q: THREE.Quaternion, delta: number) {
    const { talking } = this;
    if (talking.secs === 0 && talking.weight === 0) return;
    const { pitch, sway, hz, swayHz, easeSecs } = talkConfig;
    if (talking.secs > 0 && talking.secs <= delta) this.endGesture();
    talking.secs = Math.max(0, talking.secs - delta);
    talking.t += delta;
    const step = delta / easeSecs;
    talking.weight = THREE.MathUtils.clamp(talking.weight + (talking.secs > 0 ? step : -step), 0, 1);
    const { t, weight } = talking;
    /** Mostly downward, uneven as words are */
    const dip = 0.5 + 0.3 * Math.sin(2 * Math.PI * hz * t) + 0.2 * Math.sin(2 * Math.PI * hz * 1.7 * t + 1);
    q.multiply(tmpQuat.setFromAxisAngle(talkAxis, pitch * weight * dip));
    q.multiply(tmpQuat.setFromAxisAngle(THREE.Object3D.DEFAULT_UP, sway * weight * Math.sin(2 * Math.PI * swayHz * t)));
    this.w.r3f?.invalidate();
  }

  tickHurt(delta: number) {
    const { hurt } = this;
    if (hurt === null) return;
    if (this.attack.downed !== null) return tickDowned(this, delta); // e.g. out cold in a seat, till they wake
    if (onceClips.has(hurt.key) === false) return;
    const { duration } = this.npc.clips[hurt.key];
    if (this.dead === true && hurt.secs >= duration) return; // held on its last frame
    hurt.secs += delta * (hurt.rate ?? 1);
    tickWoke(this);
    if (hurt.secs < duration && !highEnough(this)) return; // e.g. a crouch asked for blends in early
    if (hurt.next === null) return this.dead === true ? this.holdStill() : this.setHurt(null);
    this.hurt = { key: hurt.next, secs: 0, next: null };
    this.setPose(hurt.next);
    if (this.dead === true) this.holdStill();
    this.w.events.next({ key: "npc-hurt", npcKey: this.npc.key, clip: hurt.next, dead: this.dead });
  }

  /** Eases `lieLook` in or out: out once they no longer lie */
  tickLieLook(delta: number) {
    const look = this.lieLook;
    if (this.posture !== "lie") look.on = false;
    if (look.on === false && look.weight === 0) return;
    look.weight = THREE.MathUtils.clamp(look.weight + (look.on ? delta : -delta) / upperFadeSecs, 0, 1);
    if (look.weight > 0 && look.weight < 1) this.w.r3f?.invalidate(); // still on its way
  }

  /** After the right arm aims, it pitches up by the kick, and shakes: before the left hand reaches the gun */
  tickRecoil(delta: number) {
    const rc = this.recoil;
    if (rc === undefined || (rc.value === 0 && rc.speed === 0 && rc.shakeFor === 0)) return;
    const { rate, upper: share, fadeSecs, shakeHz } = recoilConfig;
    // exact for a critically damped spring
    const [e, lead] = [Math.exp(-rate * delta), (rc.speed + rate * rc.value) * delta];
    [rc.value, rc.speed] = [(rc.value + lead) * e, (rc.speed - lead * rate) * e];
    if (Math.abs(rc.value) < 1e-4 && Math.abs(rc.speed) < 1e-3) [rc.value, rc.speed] = [0, 0];
    rc.shakeFor = Math.max(0, rc.shakeFor - delta);
    const amp = rc.shake * Math.min(1, rc.shakeFor / fadeSecs);
    const t = 2 * Math.PI * shakeHz * (rc.secs += delta);
    [rc.pitch, rc.yaw] = [rc.value + amp * Math.sin(t), 0.7 * amp * Math.sin(1.37 * t + 1)];
    this.w.r3f?.invalidate();

    const [upper, fore] = this.upper.bones;
    const parent = upper?.bone.parent;
    if (parent == null || fore === undefined) return;
    parent.updateWorldMatrix(true, false);
    upper.bone.updateWorldMatrix(false, true);
    const side = tmpRecoilSide.set(0, -1, 0).transformDirection(fore.bone.matrixWorld).cross(yAxis);
    if (side.lengthSq() < 1e-6) return; // the forearm upright
    rc.base[0].copy(upper.bone.quaternion);
    rc.base[1].copy(fore.bone.quaternion);
    const turn = tmpRecoilTurn.setFromAxisAngle(side.normalize(), rc.pitch);
    turn.premultiply(tmpRecoilYaw.setFromAxisAngle(yAxis, rc.yaw));
    /** Each bone's share of the world turn, in its parent's frame */
    const frame = rotationOf(parent, tmpRecoilFrame);
    const part = tmpRecoilPart.identity().slerp(turn, share);
    upper.bone.quaternion.premultiply(tmpRecoilLocal.copy(frame).invert().multiply(part).multiply(frame));
    frame.multiply(upper.bone.quaternion);
    part.identity().slerp(turn, 1 - share);
    fore.bone.quaternion.premultiply(tmpRecoilLocal.copy(frame).invert().multiply(part).multiply(frame));
    rc.wrote[0].copy(upper.bone.quaternion);
    rc.wrote[1].copy(fore.bone.quaternion);
    rc.written = true;
  }

  /** Lit more in the player's room, eased in and out as either changes room — see `theme.npcs.sameRoom`. Never the player or the dead */
  tickRoomLit(delta: number) {
    const { roomLit, roomSlot } = this.npc;
    const lit = this.dead !== true && this.w.player?.is(this.npc.key) !== true;
    const goal = lit && roomSlot.value === this.w.npc.playerRoom ? 1 : 0;
    if (roomLit === undefined || roomLit.value === goal) return; // undefined on an npc from before hmr
    const step = (goal === 1 ? delta : -delta) / npcMaterialConfig.sameRoomSecs;
    roomLit.value = THREE.MathUtils.clamp(roomLit.value + step, 0, 1);
    this.w.r3f?.invalidate();
  }

  /** Mostly the head's, about the vertical: the torso takes a little, shared by its bones. The thighs hang from the root, so stay put */
  tickTurn(delta: number) {
    const { turn } = this;
    if (this.posture !== "sit" && turn.head === false) turn.target = turn.want = 0;
    this.tickTurnAim(delta);
    /** How far an arm aims them: the torso then turns with the gun, not with their look */
    const aiming = this.posture === "sit" && this.upper.aim !== null ? this.upper.eased : 0;
    const gripping = this.support.on === true && this.posture === "sit";
    turn.grip = THREE.MathUtils.clamp(turn.grip + (gripping ? delta : -delta) / supportConfig.secs, 0, 1);
    /** Radians the torso turns right for both hands on the gun */
    const torsoGrip = THREE.MathUtils.clamp(turn.aim - sitTurn.gripTorsoFrom, sitTurn.aimFrom, 0);
    /** Radians the torso turns with the gun, past `aimTorsoFrom` to their left or gripped */
    const torsoAim =
      aiming * (Math.max(0, turn.aim - sitTurn.aimTorsoFrom) + THREE.MathUtils.smoothstep(turn.grip, 0, 1) * torsoGrip);
    if (turn.target === 0 && turn.value === 0 && torsoAim === 0) return void (turn.held = 0); // nearly everyone, nearly always
    const ease = 1 - Math.exp(-sitTurn.rate * delta);
    turn.value += (turn.target - turn.value) * ease;
    if (Math.abs(turn.value - turn.target) < 1e-3) turn.value = turn.target;
    else this.w.r3f?.invalidate(); // still on its way
    if (turn.value === 0 && torsoAim === 0) return void (turn.held = 0);
    const head = this.upperHead.entry?.bone;
    /** Each hand at their head, where the head has it now: it goes there again once that has turned */
    for (const side of sides) {
      const u = this.upperOf(side);
      const forearm = u.bones[1]?.bone;
      held[side] = head != null && forearm !== undefined && u.key !== null && u.onHead === true;
      if (head == null || forearm === undefined || held[side] === false) continue;
      forearm.updateWorldMatrix(true, false);
      head.updateWorldMatrix(true, false);
      head.worldToLocal(forearm.localToWorld(tmpHeld[side].copy(forearm.position)));
    }
    /** The torso's turn: a share of their look's, giving way whilst an arm aims to the gun's far to their left */
    const share = (1 - aiming) * (this.posture === "sit" ? sitTurn.body : 0) * turn.value + torsoAim;
    /** The neck's turn, were the torso to take only its share */
    const neckWant = turn.value - share;
    /** What the neck may not turn towards a hand at their head (their left is positive), which the torso takes */
    const heldWant =
      (held.left ? Math.max(0, neckWant - sitTurn.heldNeckRad) : 0) +
      (held.right ? Math.min(0, neckWant + sitTurn.heldNeckRad) : 0);
    // eased, as the hand comes and goes e.g. psi lowered
    turn.held += (heldWant - turn.held) * ease;
    if (Math.abs(turn.held - heldWant) < 1e-3) turn.held = heldWant;
    else this.w.r3f?.invalidate();
    const torso = share + turn.held;
    /** The head's turn on the torso: where they look, as far as the neck lets it from a torso turned with the gun */
    const neck = THREE.MathUtils.clamp(turn.value - torso, -sitTurn.maxRad, sitTurn.maxRad);
    /** Each bone's parent's world turn, carried down the chain, hips to head: one walk up the skeleton */
    const chain = turn.bones[0]?.bone.parent?.getWorldQuaternion(tmpChain);
    if (chain == null) return; // no skeleton yet
    const torsoEach = torso / (turn.bones.length - 1); // all but the head
    for (const { bone, base, written } of turn.bones) {
      base.copy(bone.quaternion);
      const angle = bone.name === "head" ? neck : torsoEach;
      const axis = tmpAxis.set(0, 1, 0).applyQuaternion(tmpQuat.copy(chain).invert());
      written.copy(bone.quaternion.premultiply(tmpQuat.setFromAxisAngle(axis, angle)));
      chain.multiply(bone.quaternion);
    }
    turn.written = true;
    for (const side of sides) {
      if (head == null || held[side] === false) continue;
      head.updateWorldMatrix(true, false);
      this.reachTo(side, head.localToWorld(tmpHeld[side]), this.upperOf(side).eased);
    }
  }

  /**
   * Eases `turn.aim` to `turn.want` within `sitTurn`'s aim, round the front: never across behind them, which the arm
   * cannot do. Past either end it goes to the end nearer what they look at
   */
  tickTurnAim(delta: number) {
    const { turn } = this;
    const goal = clampArc(turn.want, sitTurn.aimFrom, sitTurn.aimTo);
    if (turn.aim === goal) return;
    turn.aim += (goal - turn.aim) * (1 - Math.exp(-sitTurn.rate * delta));
    if (Math.abs(turn.aim - goal) < 1e-3) turn.aim = goal;
    else this.w.r3f?.invalidate();
  }

  /**
   * Slerp each arm from the pose towards its clip, by `blend` — and the head towards the left's, then the right's over it.
   * Returns whether it put the head back to its pose and wrote it.
   */
  tickUpper(delta: number): boolean {
    const l = this.upperLeft;
    const r = this.upper;
    this.tickUpperSide("left", delta);
    this.tickUpperSide("right", delta);
    const { entry } = this.upperHead;
    /** Lain, their look turns the head whilst no arm aims it */
    const look = r.aim === null && this.lieLook.weight > 0 ? this.lieLook : null;
    const turned = this.headTurn.w !== 1; // still easing back from a look
    if (entry === null || (l.key === null && r.key === null && look === null && turned === false)) return false;
    if (this.inCrawl === true) {
      // an arm's pose, made for standing, leaves a crawler's head to their clip
      releaseUpper(l);
      releaseUpper(r);
      return false;
    }
    this.headToPose(entry);
    const q = entry.bone.quaternion;
    if (l.key !== null && l.hasHead === true) q.slerp(l.head, l.eased);
    if (r.key !== null && r.hasHead === true) q.slerp(r.head, r.eased);
    if (l.key !== null) q.premultiply(l.level);
    if (r.key !== null) q.premultiply(r.level);
    entry.written.copy(q);
    if (r.key !== null && r.aim !== null) this.aimHead(r.aim, (r.aim.head ?? r.aim.weight) * r.eased, delta);
    else if (look !== null) this.aimHead(look, look.weight * look.weight * (3 - 2 * look.weight), delta);
    else this.aimHead(null, 0, delta); // back to none
    releaseUpper(l);
    releaseUpper(r);
    return true;
  }

  tickUpperSide(side: Side, delta: number) {
    const u = this.upperOf(side);
    if (u.key === null) return; // let go of: its blend is nought already
    const via =
      (u.past === true && this.posture === "sit" && this.isUnderTable()) ||
      (u.byWall === true && this.posture === "stand")
        ? tmpVias
        : null;
    const fadeSecs = u.fadeSecs * (via === null ? 1 : sitArmVia.slow);
    u.blend = THREE.MathUtils.clamp(u.blend + (u.target === 1 ? delta : -delta) / fadeSecs, 0, 1);
    if (this.npc.group === null) return;

    // sampled, not mixed: a mixer only writes a bone whose value changed, so a still clip would leave ours
    const clip = this.npc.clips[u.key];
    if (u.held !== true) u.time = (u.time + delta) % (clip.duration || 1);
    const { tracks, torso, adds, levels } = upperTracksOf(clip);
    // the right's draw leads both arms: in steadily, meeting each poll's goal by the next, out eased at a fade's pace
    if (side === "right")
      u.draw =
        u.drawTo < u.draw
          ? u.draw + (u.drawTo - u.draw) * (1 - Math.exp((-3 * delta) / upperFadeSecs))
          : Math.min(u.drawTo, u.draw + u.drawRate * delta);
    const { draw } = this.upper;
    /** Drawn in part-way, mixed from the aim */
    const under = draw < 1 && clip.name === "phaser_aim_draw_in" ? upperTracksOf(this.npc.clips.phaser_aim) : null;
    const t = (u.eased = u.blend * u.blend * (3 - 2 * u.blend));
    // a torso the right arm's clip turns already, the left arm turns with
    const lean =
      adds === false
        ? this.leanOfUpper(u, torso)
        : side === "left" && this.upper.key !== null && upperTracksOf(this.npc.clips[this.upper.key]).adds
          ? tmpLean.identity()
          : this.turnUpperTorso(u, torso, t, levels, under?.torso);
    u.swap = Math.min(1, u.swap + delta / u.swapSecs);
    const s = u.swap * u.swap * (3 - 2 * u.swap);
    // the pose's, unless its mixer left ours there — as a still pose e.g. `lie` does
    for (const { bone, base, written } of u.bones)
      if (bone.quaternion.equals(written) === false) base.copy(bone.quaternion);
    if (via !== null) setSitArmVia(u.bones, via);
    for (let i = 0; i < u.bones.length; i++) {
      const { bone, base, written, from } = u.bones[i];
      const track = tracks.get(bone.name);
      let q = track === undefined ? base : sampleUpper(tmpQuat, track, u.time, under?.tracks.get(bone.name), draw);
      if (track !== undefined && bone.parent?.name === "chest") q.premultiply(lean);
      if (s < 1) q = u.fold ? foldMix(from, q, s, tmpSwap) : tmpSwap.slerpQuaternions(from, q, s);
      if (via === null) {
        written.copy(u.fold ? foldMix(base, q, t, bone.quaternion) : bone.quaternion.slerpQuaternions(base, q, t));
        continue;
      }
      // drawn back, and on to the clip's before it gets there: one move, with no stop.
      // That leg eases swing and twist apart, so the arm doesn't roll about its length
      const { there, onFrom } = sitArmVia;
      const b = smooth((u.blend - onFrom) / (1 - onFrom));
      splitTwist(tmpPast.slerpQuaternions(base, via[i], smooth(u.blend / there)), tmpSwingFrom, tmpTwistFrom);
      splitTwist(q, tmpSwingTo, tmpTwistTo);
      tmpSwingFrom.slerp(tmpSwingTo, b);
      tmpTwistFrom.slerp(tmpTwistTo, b);
      written.copy(bone.quaternion.multiplyQuaternions(tmpSwingFrom, tmpTwistFrom));
    }
    const head = tracks.get("head");
    u.hasHead = head !== undefined;
    if (head !== undefined) sampleUpper(u.head, head, u.time, under?.tracks.get("head"), draw).premultiply(lean);
  }

  /** Stood, only their head turns to `at`, their body left as it is. `null` lets it go — see `tickTurn` */
  turnHeadTo(at: null | Geom.VectJson) {
    this.turn.head = at !== null;
    this.turnTo(at);
  }

  /** Turn towards `at`, a point or bearing, whilst sat, as far as they can without turning round — `null` to face ahead again */
  turnTo(at: null | number | Geom.VectJson) {
    if (this.dead === true) return; // a corpse's head stays put
    const off = at === null ? 0 : deltaAngle(this.npc.rotation.y, this.bearingOf(at));
    this.turn.want = off;
    const target = THREE.MathUtils.clamp(off, -sitTurn.maxRad, sitTurn.maxRad);
    if (target !== this.turn.target) this.w.r3f?.invalidate(); // else, at rest, no tick comes to ease it
    this.turn.target = target;
  }

  /**
   * For an `upperAddsTorso` clip: adds its stomach and chest turns to the pose's, eased by `t`, so the
   * torso really moves and still breathes. Sets `u.level`; returns no lean, unless `levels` (`upperLevelsArms`)
   */
  turnUpperTorso(u: Upper, torso: THREE.Interpolant[], t: number, levels = false, under?: THREE.Interpolant[]) {
    u.level.identity();
    u.torso.forEach(({ bone, base, written }, i) => {
      if (bone.quaternion.equals(written) === false) base.copy(bone.quaternion);
      const turn = tmpSwap.identity().slerp(sampleUpper(tmpQuat, torso[i], u.time, under?.[i], this.upper.draw), t);
      written.copy(bone.quaternion.copy(base).multiply(turn));
      // cancels both for the head: the stomach's turn as the chest sees it, then the chest's own
      if (i === 0) u.level.copy(turn).invert();
      else u.level.premultiply(tmpQuat.copy(base).invert()).multiply(base).premultiply(turn.invert());
    });
    if (levels === false) return tmpLean.identity();
    // the turn from the torso as written to the clip's own, as `leanOfUpper`
    const lean = tmpLean.identity();
    for (const { bone } of u.torso) lean.multiply(bone.quaternion);
    lean.invert();
    torso.forEach((it, i) => lean.multiply(sampleUpper(tmpQuat, it, u.time, under?.[i], this.upper.draw)));
    return lean;
  }

  upperOf(side: Side) {
    return side === "right" ? this.upper : this.upperLeft;
  }
}

function isGait(key: AnimationClipKey) {
  return key === "walk" || isRun(key);
}

/** `run_ahead` is `run` with guard arms, run-strafing */
function isRun(key: AnimationClipKey) {
  return key === "run" || key === "run_ahead";
}

/** A pose that leaves the feet apart as it ends */
function isStride(key: AnimationClipKey) {
  return isGait(key) || key === "backwards" || (shuffleStepClipKeys as AnimationClipKey[]).includes(key);
}

/** Whether a clip has them sat, lain or stood: `sit` and `lie`, and the hurt clips and fidgets of each */
export function postureOf(robotKey: AnimationClipKey) {
  /** A robot's own clips stand, sit or lie as their human twins */
  const key = robotKey.replace(/^robot_/, "");
  return key === "sit" || (key.startsWith("sit_") && key !== "sit_reach" && !/^sit_(spring|die|knock)_/.test(key))
    ? "sit"
    : key === "lie" || key.startsWith("lie_")
      ? "lie"
      : "stand";
}

type PostureKey = ReturnType<typeof postureOf>;

/** The clips one lies at rest in, on their back then either side: not the hurt ones */
const lieKeys = ["lie", "lie_left", "lie_right"] as const satisfies AnimationClipKey[];
const isLieKey = (key: AnimationClipKey) => (lieKeys as readonly AnimationClipKey[]).includes(key);

/** `off` held from `from` to `to`, radians: outside, at whichever end is nearer round the circle */
function clampArc(off: number, from: number, to: number) {
  if (off >= from && off <= to) return off;
  return Math.abs(deltaAngle(off, from)) <= Math.abs(deltaAngle(off, to)) ? from : to;
}

const isPacified = (key: AnimationClipKey) => Object.values(hitConfig.pacified).includes(key);
/** A head shot's clips: one on someone already pacified is not felt */
const headClips = new Set<AnimationClipKey>(Object.values(hitConfig.clips).map((byRegion) => byRegion.head));
/** Hit clips played once, all bar the pacified, which loop */
const hitOnceClips = Object.values(hitConfig.clips)
  .flatMap((byRegion) => Object.values(byRegion))
  .filter((key) => !isPacified(key));

/** A skin's own clips played once, then left, by their own names */
const skinOnceClips: AnimationClipKey[] = [
  "scp_017_lie",
  "scp_017_sit",
  "scp_096_scream",
  "scp_173_snap",
  "scp_1000_transmit",
  "scp_1000_transmit_victim",
  "scp_682_transmit",
  "scp_682_transmit_victim",
  "scp_457_grab",
  "scp_457_grab_victim",
  "scp_610_infect",
  "scp_610_infect_victim",
];

/** Clips played once, then left */
const onceClips = new Set<AnimationClipKey>([
  ...hitOnceClips,
  hitConfig.sink,
  deathConfig.sinkDie,
  ...dieClips,
  ...riseClips,
  "attack_engulf",
  "attack_engulf_victim",
  "attack_grab_turn",
  "attack_grab_turn_victim",
  "attack_grab_turn_mirror",
  "attack_grab_turn_mirror_victim",
  "attack_mask",
  "attack_mask_victim",
  "attack_maul",
  "attack_maul_victim",
  "attack_shove",
  "attack_claw",
  "attack_slash",
  "attack_yank",
  "attack_yank_low",
  "attack_yank_up",
  "attack_pull_for_seated_fade",
  "attack_throw_back",
  "attack_throw_side",
  "attack_throw_side_mirror",
  "attack_pull_seated_back",
  "sit_scared",
  "attack_pull_for_seated_fade_mirror",
  "attack_yank_shoulders",
  "attack_yank_shoulders_side",
  "attack_yank_shoulders_side_mirror",
  "attack_pulled_resist_victim",
  "attack_pulled_resist_mirror_victim",
  "sit_spring_off",
  "sit_spring_up",
  "attack_pulled_off_victim",
  "attack_pulled_off_right_victim",
  "attack_pulled_off_high_victim",
  "attack_pulled_off_high_right_victim",
  "attack_pulled_off_smooth_victim",
  "crawl_low_down",
  "crawl_low_up",
  "attack_pulled_off_smooth_right_victim",
  "attack_pulled_off_slip_victim",
  "attack_pulled_off_slip_right_victim",
  "attack_pulled_off_end_victim",
  "attack_haul_grab",
  "attack_haul_grab_victim",
  "attack_fall_back_victim",
  "attack_touch",
  "attack_touch_left",
  "attack_touch_low",
  "attack_touch_low_left",
  "attack_touch_mid",
  "attack_touch_mid_left",
  "attack_touch_victim",
  "attack_brace_back_victim",
  "attack_brace_forward_victim",
  "attack_brace_left_victim",
  "attack_brace_right_victim",
  "attack_stumble_back_victim",
  "attack_stumble_forward_victim",
  "attack_stumble_left_victim",
  "attack_stumble_right_victim",
  ...skinOnceClips,
]);

/** A pose stood still in, whose feet a stance may hold apart */
function isStill(key: AnimationClipKey) {
  return key === "idle" || key === "breathe" || key === "breathe_deep";
}

/** `it` at `time` into `out`, from `under`'s by `mix` if given — see `Upper.draw` */
function sampleUpper(
  out: THREE.Quaternion,
  it: THREE.Interpolant,
  time: number,
  under: undefined | THREE.Interpolant,
  mix: number,
) {
  out.fromArray(it.evaluate(time));
  return under === undefined ? out : out.copy(tmpUnder.fromArray(under.evaluate(time)).slerp(out, mix));
}
const tmpUnder = new THREE.Quaternion();

/**
 * How far ahead of the shoulder the elbow is, along the gun's line, by the shoulder's average place.
 * By its place this frame, each bob of a stride slid the gun far along its line
 */
function steadyAlong(steady: SteadyElbow, ahead: number, drop: number, lower: number, lengthSq: number, delta: number) {
  if (steady.ahead === null) [steady.ahead, steady.drop] = [ahead, drop - lower];
  const s = 1 - Math.exp(-delta / steadyConfig.secs);
  steady.ahead += (ahead - steady.ahead) * s;
  steady.drop += (drop - lower - steady.drop) * s;
  const bent = Math.sqrt(Math.max(0, lengthSq - (steady.drop + lower) ** 2));
  return THREE.MathUtils.clamp(bent - steadyConfig.counter * (ahead - steady.ahead), 0, Math.sqrt(lengthSq));
}
/** Seconds the shoulder is averaged over, and how much of its sway ahead the elbow undoes */
const steadyConfig = { secs: 0.4, counter: 0.5 };

/** Metres a gun held at rest rises with the shoulder's breath, from its average `height`. None on the move */
function breathBob(steady: SteadyElbow, height: number, moving: boolean, delta: number) {
  const { averageSecs, easeSecs, share, most } = bobConfig;
  steady.height ??= height;
  steady.height += (height - steady.height) * (1 - Math.exp(-delta / averageSecs));
  const to = moving ? 0 : THREE.MathUtils.clamp(share * (height - steady.height), -most, most);
  steady.bob = THREE.MathUtils.lerp(steady.bob ?? 0, to, 1 - Math.exp(-delta / easeSecs));
  return steady.bob;
}
/** The average outlasts a breath. `share` of the shoulder's rise is followed, `most` metres either way */
const bobConfig = { averageSecs: 2, easeSecs: 0.1, share: 0.8, most: 0.02 };

/** Per bone of `upperBodyBones`, the rotation of `clip` at a time, and likewise its `torso`'s — cached per clip */
function upperTracksOf(clip: THREE.AnimationClip) {
  let cached = upperTracks.get(clip);
  if (cached === undefined) {
    const interpolantOf = (name: string) => {
      const track = clip.tracks.find((t) => t.name === `${name}.quaternion`);
      // set per track by its interpolation, but untyped
      return (track as undefined | { createInterpolant(): THREE.Interpolant })?.createInterpolant();
    };
    const tracks = new Map(
      upperBodyBones.flatMap((name) => {
        const interpolant = interpolantOf(name);
        return interpolant === undefined ? [] : [[name, interpolant] as const];
      }),
    );
    const torso = ["stomach", "chest"].flatMap((name) => interpolantOf(name) ?? []);
    const [adds, levels] = [upperAddsTorso.has(clip.name), upperLevelsArms.has(clip.name)];
    upperTracks.set(clip, (cached = { tracks, torso, adds, levels }));
  }
  return cached;
}

/** Clockwise from ahead, a quarter turn apart — see `syncStrafe` */
const strafeClipKeys = ["walk", "strafe_right", "backwards", "strafe_left"] satisfies AnimationClipKey[];
/** As `strafeClipKeys`, crouched half or full */
const halfCrouchStrafeClipKeys = [
  "crouch_half_walk",
  "crouch_half_strafe_right",
  "crouch_half_backwards",
  "crouch_half_strafe_left",
] satisfies AnimationClipKey[];
/** The half crouch's gait: long alternating steps ahead and back, its strafes the sneak's */
const halfCrouchStrideClipKeys = [
  "crouch_half_stride",
  "crouch_half_strafe_right",
  "crouch_half_stride_backwards",
  "crouch_half_strafe_left",
] satisfies AnimationClipKey[];
const crouchStrafeClipKeys = [
  "crouch_walk",
  "crouch_strafe_right",
  "crouch_backwards",
  "crouch_strafe_left",
] satisfies AnimationClipKey[];
/** As `strafeClipKeys`, running */
const runStrafeClipKeys = [
  "run_ahead",
  "run_strafe_right",
  "run_backwards",
  "run_strafe_left",
] satisfies AnimationClipKey[];
/** As `strafeClipKeys`, a short move's subtle steps — see `startShuffle` */
const shuffleStepClipKeys = [
  "shuffle_step",
  "shuffle_step_right",
  "shuffle_step_back",
  "shuffle_step_left",
] satisfies AnimationClipKey[];
/** As `strafeClipKeys`, on their belly */
const crawlLowStrafeKeys = [
  "crawl_low_walk",
  "crawl_low_strafe_right",
  "crawl_low_backwards",
  "crawl_low_strafe_left",
] satisfies AnimationClipKey[];
/** Each blend, by crouch level */
const gaitSets = [strafeClipKeys, halfCrouchStrafeClipKeys, crouchStrafeClipKeys] as const;
/** Every blend, running and shuffling too */
const strafeSets = [
  ...gaitSets,
  halfCrouchStrideClipKeys,
  runStrafeClipKeys,
  shuffleStepClipKeys,
  crawlLowStrafeKeys,
] as const;
/** Every gait a move may show, crouched and shuffling too */
export const gaitClipKeys = new Set<AnimationClipKey>([...strafeSets.flat(), "run", "crouch_half_run"]);
type GaitKey = (typeof strafeSets)[number][number];
/** What they rest in, by crouch level */
const crouchIdleKeys = [defaultIdleAnimationClipKey, "crouch_half", "crouch_cover"] as const;
type CrouchLevel = 0 | 1 | 2;
/** Going down or rising in place, seconds into its clip. Rising, who walks off them first, and seconds held */
type CrawlTransition = {
  key: "crawl_low_down" | "crawl_low_up";
  elapsed: number;
  pace: number;
  off: null | { npcKeys: string[]; secs: number };
};
type CrouchGaitKey =
  | (typeof gaitSets)[1 | 2][number]
  | (typeof halfCrouchStrideClipKeys)[number]
  | (typeof crawlLowStrafeKeys)[number]
  | "crouch_half_run";
const crouchGaitKeys = new Set<AnimationClipKey>([
  ...halfCrouchStrafeClipKeys,
  ...halfCrouchStrideClipKeys,
  ...crouchStrafeClipKeys,
  ...crawlLowStrafeKeys,
  "crouch_half_run",
]);
const isCrouchGait = (key: AnimationClipKey): key is CrouchGaitKey => crouchGaitKeys.has(key);
/** Metres a second a crouched gait is paced at, however slowly they creep */
const crouchPaceMin = 0.2;
/** Metres a second a walk or run is paced at, held back: as slow as their headway, so never on the spot */
const walkPaceMin = 0.05;
/** Metres a second of headway under which a walk gives way to their idle, and over which it comes back */
const [stallBelow, stallAbove] = [0.1, 0.15];
/** Seconds a stall's idle takes to fade in or out */
const stallFadeSecs = 0.2;
/** The way `(dx, dz)` heads, relative to a facing of `rotationY`: `0` ahead, `π/2` to their right */
function headingOf(rotationY: number, dx: number, dz: number) {
  const [sin, cos] = [Math.sin(rotationY), Math.cos(rotationY)];
  return Math.atan2(dx * cos - dz * sin, -dx * sin - dz * cos);
}

/** The weight of the `i`th of four directional gaits, clockwise from ahead, for `heading` */
function gaitWeight(heading: number, i: number) {
  return Math.max(0, 1 - Math.abs(deltaAngle(heading, (i * Math.PI) / 2)) / (Math.PI / 2));
}

/** Metres a second a shuffle is paced at as it stops, so its steps barely move */
const shufflePaceMin = 0.02;

const upperTracks = new WeakMap<
  THREE.AnimationClip,
  { tracks: Map<string, THREE.Interpolant>; torso: THREE.Interpolant[]; adds: boolean; levels: boolean }
>();
/** Clips whose stomach and chest keys are ADDED to the pose's torso, moving it. Any other's only say how its arms lean */
const upperAddsTorso = new Set<string>(["sit_reach", "phaser_aim_tuck", "phaser_aim_draw_in"]);
/** `upperAddsTorso` clips whose arms hold as keyed on the clip's own torso, e.g. level whilst a crouch leans */
const upperLevelsArms = new Set<string>(["phaser_aim_draw_in"]);
/** The chest stays the pose's, though its lean is the clip's — see `tickUpper` */
const upperBodyBones = ["head", "rightarm", "rightforearm", "leftarm", "leftforearm"];

/** Seconds at least a shuffle's upper body takes to hand back, as a fade of nought pops */
const minFadeSecs = 0.05;
/** The bones above the hips, which a shuffle leaves to the rest clip */
const restUpperBones = new Set([...upperBodyBones, "stomach", "chest"]);
/** A clip's tracks for `restUpperBones` alone, cached per clip */
const upperClips = new WeakMap<THREE.AnimationClip, THREE.AnimationClip>();
function upperOf(clip: THREE.AnimationClip) {
  let upper = upperClips.get(clip);
  if (upper === undefined) {
    const tracks = clip.tracks.filter((t) => restUpperBones.has(THREE.PropertyBinding.parseTrackName(t.name).nodeName));
    upperClips.set(clip, (upper = new THREE.AnimationClip(`${clip.name}--upper`, clip.duration, tracks)));
  }
  return upper;
}

export type Side = "left" | "right";
const sides = ["left", "right"] as const;
/** Which hands are at their head, this tick — see `tickTurn` */
const held = { left: false, right: false };

/** Smoothstep, held outside `0` to `1` */
const smooth = (x: number) => THREE.MathUtils.smoothstep(x, 0, 1);
/** `q` as `swing * twist`, the twist being its turn about the bone's own length, local y for an arm */
function splitTwist(q: THREE.Quaternion, swing: THREE.Quaternion, twist: THREE.Quaternion) {
  twist.set(0, q.y, 0, q.w);
  if (twist.lengthSq() < 1e-12) twist.identity();
  else twist.normalize();
  swing.copy(q).multiply(tmpUntwist.copy(twist).invert());
}

/** `from` to `to` by `XZY` Euler angles: the elbow bends, then the forearm swings in, so the hand never swings out */
function foldMix(from: THREE.Quaternion, to: THREE.Quaternion, t: number, out: THREE.Quaternion) {
  const [a, b] = [tmpFoldFrom.setFromQuaternion(from, "XZY"), tmpFoldTo.setFromQuaternion(to, "XZY")];
  const mix = (x: number, y: number) =>
    x + (THREE.MathUtils.euclideanModulo(y - x + Math.PI, 2 * Math.PI) - Math.PI) * t;
  return out.setFromEuler(a.set(mix(a.x, b.x), mix(a.y, b.y), mix(a.z, b.z), "XZY"));
}

/** Writes the pose drawn back from the arm's: its elbow back along the forearm's line, the forearm pointed as before */
function setSitArmVia([arm, forearm]: UpperBone[], [toArm, toForearm]: THREE.Quaternion[]) {
  const elbow = tmpElbow.copy(forearm.bone.position).applyQuaternion(arm.base);
  const along = tmpForearmDir.set(0, -1, 0).applyQuaternion(forearm.base).applyQuaternion(arm.base);
  const len = elbow.length();
  const back = tmpDrawn.copy(elbow).addScaledVector(along, -sitArmVia.back * len);
  // near straight, it has no line to draw back along
  back.y -= len * Math.max(0, 1 - back.length() / (sitArmVia.straight * len));
  back.normalize();
  toArm.setFromUnitVectors(elbow.normalize(), back).multiply(arm.base);
  toForearm.copy(toArm).invert().multiply(arm.base).multiply(forearm.base);
}
/** A phaser hit: the part met, where and which way, and its outcome */
/** A kill's clip and its fall, if it falls — see `NpcAnimation.deathOf` */
export type Death = { key: null | AnimationClipKey; fall: null | Fall };

export type HitImpact = {
  part: string;
  at: THREE.Vector3;
  dir: THREE.Vector3;
  outcome: HitOutcome;
  /** Already flinched, e.g. as they sprang off a seat */
  flinched?: boolean;
  /** A kill's clip and fall, worked out once for the shot — see `deathOf` */
  death?: Death;
  /** Falls limp, e.g. shoved whilst `brain_dead` — see `deathConfig.limp` */
  limp?: boolean;
};

/** A shot that hits: they recover, are put down, or die */
export type HitOutcome = Extract<JshCli.ShotOutcome, "hit" | "wounded" | "pacified" | "decked" | "koed" | "kill">;

/** How an npc is: shot down or hurt, else `normal` — see `anim.condition` */
export type NpcCondition = "dead" | "decked" | "koed" | "normal" | "pacified" | "wounded";

/** A bone, the pose's rotation of it, ours as last written, and where a swap set out from — see `tickUpper` */
type UpperBone = { bone: THREE.Object3D; base: THREE.Quaternion; written: THREE.Quaternion; from: THREE.Quaternion };

/** `written` equals nothing, so the first tick reads the pose */
const newUpperBone = (bone?: THREE.Object3D): null | UpperBone =>
  bone === undefined
    ? null
    : { bone, base: new THREE.Quaternion(), written: new THREE.Quaternion(Number.NaN), from: new THREE.Quaternion() };

type Upper = ReturnType<typeof newUpper>;

/** `action`, fading out, faded back in over `secs` from its weight now: three's `fadeIn` starts from nought */
function fadeBackIn(action: THREE.AnimationAction, secs: number) {
  const now = action.getEffectiveWeight(); // `setPose` set its weight to this as it faded out
  (action as unknown as Fading)._scheduleFading(secs, now, 1);
}
/** Three's own fade, which takes a weight to fade from */
type Fading = { _scheduleFading(secs: number, from: number, to: number): void };

/** A bone as the pose left it, unless something since wrote over ours */
/** `o`'s world rotation, as its `matrixWorld` was last updated: no walk up its parents */
function rotationOf(o: THREE.Object3D, out: THREE.Quaternion) {
  o.matrixWorld.decompose(tmpDecomposed, out, tmpDecomposedScale);
  return out;
}
const tmpDecomposed = new THREE.Vector3();
const tmpDecomposedScale = new THREE.Vector3();

function putBack(b: null | UpperBone) {
  if (b?.bone.quaternion.equals(b.written) === true) b.bone.quaternion.copy(b.base);
}

/** An arm faded out of its clip goes back to the pose's own. A swap cut short goes too, else the next clip starts from it */
function releaseUpper(u: Upper) {
  if (u.blend !== 0 || u.target !== 0) return;
  u.key = null;
  u.aim = null;
  u.swap = 1;
}
const newUpper = () => ({
  key: null as null | AnimationClipKey,
  blend: 0,
  target: 0,
  /** Seconds it eases in or out over, as `setUpper` last said */
  fadeSecs: upperFadeSecs,
  /** Seconds into its clip */
  time: 0,
  /** Let go holding still: its clip stops where it is as it fades out — see `setUpper` */
  held: false,
  /** Sat at a table, it goes up and down by way of `sitArmVia` */
  past: false,
  /** Stood by a wall, likewise */
  byWall: false,
  /** Blended by `foldMix` rather than a slerp */
  fold: false,
  /** Its hand is at their head */
  onHead: false,
  /** Eased `0` to `1` from the last clip's pose to this one's — see `setUpper` */
  swap: 1,
  swapSecs: upperFadeSecs,
  /** How far `phaser_aim_draw_in` draws in, from `phaser_aim` at `0`. The right's leads both, towards `drawTo` */
  draw: 1,
  drawTo: 1,
  /** Its rate in, per second */
  drawRate: 0,
  /** Turns the right arm so its forearm, seen from `from` in its own frame, points `at` a world point — and the head to look there */
  aim: null as null | UpperAim,
  /** The pose's stomach and chest: read for the lean, or written by an `upperAddsTorso` clip */
  torso: [] as UpperBone[],
  /** Its arm, then its forearm */
  bones: [] as UpperBone[],
  /** `blend`, eased */
  eased: 0,
  /** Cancels an `upperAddsTorso` clip's torso turns for the head, so it stays level */
  level: new THREE.Quaternion(),
  /** Where its clip has the head, if it keys it */
  head: new THREE.Quaternion(),
  hasHead: false,
});
/** The least of a head's forward that must be level, squared, for it to say which way they look: under it they look up or down */
const lookFlatMin = 0.25;
/** The most an `UpperAim` swings the arms off their pose */
const upperAimMaxRad = Math.PI / 5;
/** …and the most it turns the head off their facing */
const headAimMaxRad = Math.PI / 4;
/** How fast the head's turn eases to where it should look, per second */
const headTurnRate = 10;
const tmpHeadGoal = new THREE.Quaternion();
const tmpChain = new THREE.Quaternion();
const tmpQuat = new THREE.Quaternion();
/** The head bone's side axis, which it dips about as they speak */
const talkAxis = new THREE.Vector3(1, 0, 0);
/** An arm bone's swing and twist, from and via and to — see `splitTwist` */
const tmpSwingFrom = new THREE.Quaternion();
const tmpFoldFrom = new THREE.Euler();
const tmpFoldTo = new THREE.Euler();
const tmpTwistFrom = new THREE.Quaternion();
const tmpSwingTo = new THREE.Quaternion();
const tmpTwistTo = new THREE.Quaternion();
const tmpUntwist = new THREE.Quaternion();
/** The arm and forearm drawn back, and a bone on its way there — see `setSitArmVia` */
const tmpVias = [new THREE.Quaternion(), new THREE.Quaternion()];
const tmpPast = new THREE.Quaternion();
const tmpElbow = new THREE.Vector3();
const tmpForearmDir = new THREE.Vector3();
const tmpDrawn = new THREE.Vector3();
const tmpSwap = new THREE.Quaternion();
const tmpLean = new THREE.Quaternion();
const tmpBladeAbove = new THREE.Quaternion();
const tmpBladeTurn = new THREE.Quaternion();
const tmpBladeBack = new THREE.Quaternion();
const yAxis = new THREE.Vector3(0, 1, 0);
const tmpSupportElbow = new THREE.Vector3();
const tmpSquareRoot = new THREE.Quaternion();
const tmpSquareAhead = new THREE.Vector3();
const tmpSquareTurn = new THREE.Quaternion();
const tmpSquareParent = new THREE.Quaternion();
const tmpBendDir = new THREE.Vector3();
const tmpHingeAxis = new THREE.Vector3();
const tmpHinge = new THREE.Matrix4();
const tmpGripQuat = new THREE.Quaternion();
const tmpParentQuat = new THREE.Quaternion();
const xAxis = new THREE.Vector3(1, 0, 0);
const tmpShoulder = new THREE.Vector3();
const tmpAlong = new THREE.Vector3();
const tmpWant = new THREE.Vector3();
const tmpFrom = new THREE.Vector3();
const tmpAxis = new THREE.Vector3();
const tmpTip = new THREE.Vector3();
const tmpPole = new THREE.Vector3();
const tmpMuzzle = new THREE.Vector3();
const tmpToChest = new THREE.Matrix4();
const tmpOrigin = new THREE.Vector3();
const tmpUpper = new THREE.Vector3();
const tmpForeQuat = new THREE.Quaternion();
const tmpInverse = new THREE.Quaternion();
const tmpPart = new THREE.Quaternion();
const tmpDir = new THREE.Vector3();
const tmpToAt = new THREE.Vector3();
const tmpAlign = new THREE.Quaternion();
const tmpHeld = { left: new THREE.Vector3(), right: new THREE.Vector3() };
const tmpSupport = new THREE.Vector3();
const tmpRecoilSide = new THREE.Vector3();
const tmpRecoilTurn = new THREE.Quaternion();
const tmpRecoilYaw = new THREE.Quaternion();
const tmpRecoilFrame = new THREE.Quaternion();
const tmpRecoilPart = new THREE.Quaternion();
const tmpRecoilLocal = new THREE.Quaternion();

/** The forearm's kick `value` and its `speed`, and `pitch` and `yaw` with the shake. `base` and `wrote` as `support`'s */
const newRecoil = () => ({
  value: 0,
  speed: 0,
  shake: 0,
  shakeFor: 0,
  secs: 0,
  pitch: 0,
  yaw: 0,
  written: false,
  base: [new THREE.Quaternion(), new THREE.Quaternion()],
  wrote: [new THREE.Quaternion(), new THREE.Quaternion()],
});

/**
 * The air in their lungs, `0` to `1`, at `phase` of a breath. In by muscle, a smooth rise.
 * Out by recoil, critically damped: quick at first, then all but still until the next
 */
function lungVolume(phase: number, inhale: number) {
  if (phase < inhale) return 0.5 - 0.5 * Math.cos((Math.PI * phase) / inhale);
  const atEnd = airLeft(1);
  return (airLeft((phase - inhale) / (1 - inhale)) - atEnd) / (1 - atEnd);
}

/** The share of a breath still in them `x` of the way through breathing out, before it is fitted to end on nought */
function airLeft(x: number) {
  const k = breathConfig.recoil;
  return (1 + k * x) * Math.exp(-k * x);
}

/** Poses at rest whose clip is one breath: empty at `0` and full halfway, whatever its length. Fidgets breathe as their base */
const breathClips = new Set<AnimationClipKey>([
  "idle",
  "breathe",
  "breathe_deep",
  "lean_wall",
  "sit",
  "lie",
  "lie_left",
  "lie_right",
  ...fidgetClipKeys,
]);

/** Seconds into such a clip at which it has them `volume` full */
function clipTimeOf(volume: number, exhaling: boolean, duration: number) {
  const up = ((duration / 2) * Math.acos(1 - 2 * THREE.MathUtils.clamp(volume, 0, 1))) / Math.PI;
  return exhaling === true ? duration - up : up;
}

/** The phase of a breath at which their lungs are as full as such a clip has them now */
function phaseOfClip(action: THREE.AnimationAction, inhale: number) {
  const { duration } = action.getClip();
  const time = ((action.time % duration) + duration) % duration;
  const volume = 0.5 - 0.5 * Math.cos((2 * Math.PI * time) / duration);
  if (time < duration / 2) return (inhale * Math.acos(1 - 2 * volume)) / Math.PI;
  // breathing out only ever falls, so it is halved onto
  let [from, to] = [inhale, 1];
  for (let i = 0; i < 20; i++) {
    const mid = (from + to) / 2;
    if (lungVolume(mid, inhale) > volume) from = mid;
    else to = mid;
  }
  return from;
}

/** `weight` of the turn from `from` onto `want`, world and unit, `maxRad` at most: about `parent`'s child, so in its frame */
function turnWithin(parent: THREE.Object3D, from: THREE.Vector3, want: THREE.Vector3, maxRad: number, weight: number) {
  const angle = from.angleTo(want);
  if (angle < 1e-4) return null;
  const axis = tmpAxis.crossVectors(from, want).normalize();
  axis.applyQuaternion(parent.getWorldQuaternion(tmpQuat).invert());
  return tmpQuat.setFromAxisAngle(axis, Math.min(angle, maxRad) * weight);
}

/** `weight` `0` to `1` eases it in: `at` and `from` are read each tick, so may be moved */
export type UpperAim = {
  at: THREE.Vector3;
  from: THREE.Vector3;
  weight: number;
  /** How far the head turns to look, where that is not as far as the arm swings (`weight`) */
  head?: number;
  /** The most it swings the arm off its pose, `upperAimMaxRad` unless given */
  maxRad?: number;
  /** Stood, the line its muzzle is held on, by `weight` — see `holdGun` */
  hold?: { line: THREE.Ray; weight: number; steady?: SteadyElbow };
};

/** A bent arm's shoulder over the last strides, in the chest's units: `null` until first held */
export type SteadyElbow = {
  /** Ahead of their middle, along the gun's line */
  ahead: null | number;
  /** From the gun's line, less its `lower` */
  drop: number;
  /** As `heldInOf`, eased as guns are swapped. The average counts by `share` */
  lower: number;
  share: number;
  /** The shoulder's average height from the head's, and how far the gun is off its line by breath, in metres */
  height?: number;
  bob?: number;
};

/** What a head looks at */
type HeadAim = { at: THREE.Vector3 };

/** A clip's key: the one a skin's clip stands in for, else its name — see `Npc.syncSkinClips` */
export function clipKeyOf(clip: THREE.AnimationClip) {
  return (clip.userData.clipKey ?? clip.name) as AnimationClipKey;
}

function bubbleHeightForClip(clipName: AnimationClipKey): number {
  const posture = postureOf(clipName);
  if (isHalfCrouch(clipName)) return 1.75;
  if (posture === "sit" || isLowClip(clipName)) return 1.4;
  if (posture === "lie") return 0.9;
  return 2;
}

/** Stood, yet about as low as one sat: collapsed on the floor, or crouched */
const isCrouch = (clipName: AnimationClipKey) => clipName.startsWith("crouch");
const isLowClip = (clipName: AnimationClipKey) => clipName.startsWith("collapsed") || isCrouch(clipName);
/** Crouched half: the head lower than stood, higher than sat */
const isHalfCrouch = (clipName: AnimationClipKey) => clipName.startsWith("crouch_half");

/** A head's height in model units: 8px */
const headHeight = 0.5;

/** The highest a label is lifted, standing — see `boundAnyPose` */
export const labelYShiftMax = 2.2;

function labelYShiftForClip(clipName: AnimationClipKey): number {
  const posture = postureOf(clipName);
  if (isHalfCrouch(clipName)) return 1.95;
  if (posture === "sit" || isLowClip(clipName)) return 1.6;
  if (posture === "lie") return 0.75;
  return labelYShiftMax;
}

/** Beyond this angle a look shuffles round rather than turning on the spot */
const longLookAngle = 30 * (Math.PI / 180);
/**
 * No look is quicker than this, however small the angle. The turn's peak rate is `2 * arc /
 * duration`, so a floor eases small turns off the 2π a bare `arc / π` would always give them —
 * and it meets that curve exactly at `arc = 0.3π`, so nothing jumps at the crossover.
 */
const minLookSecs = 0.3;
/** Slowing to a stop, their gait gives way to the rest pose under this speed */
const stopBelow = 0.3;
/** The least a superseding look takes, so a turn under way is slowed rather than stopped dead */
const minStopSecs = 0.15;
/**
 * How long a long look takes to crossfade from its shuffle back to idle. It starts this far
 * before the turn ends, so both finish together rather than the idle following on.
 */
const lookIdleFadeMs = 300;
/**
 * The mean turn rate (rad/s) the shuffle clip is played at 1x for. `duration` floors at `arc / π`,
 * so `arc / duration` never exceeds π — at π the clip never runs FASTER than its own pace
 */
const lookShuffleRate = Math.PI;
const minLookShuffleScale = 0.4;
const maxLookShuffleScale = 1;
