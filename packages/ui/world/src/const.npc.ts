/**
 * The npcs' tuning, imported by npc modules alone — never by `World`, `WorldView` or their hooks,
 * which would rebuild the world on every edit. What the world builds AROUND an npc, their size,
 * is `npcDims` in `const.both.ts` — a copy here rather than an import, so this file stays independent
 */

/** An npc's label, unless `label` or the predicates say otherwise */
export const defaultNpcLabelColor = "#ff9";
/** …and anyone else's but the player's */
export const otherNpcLabelColor = "#bbb";
/** An npc label's font weight, the player's and anyone else's. Bolder on touch, whose screens are small */
export const npcLabelWeight = { desktop: { player: 400, other: 100 }, touch: { player: 600, other: 300 } };

export const npcScale = 0.8;

export const npcShadowRadius = npcScale / 2.5;

/** A crowd agent's acceleration, speed and separation, by what they are doing */
export const agentConfig = {
  maxAcceleration: {
    idle: 4.0,
    /** An idle npc separating: `onTick` drops anyone at rest to this, else walk -> idle slides */
    idleSeparating: 0.25,
    walk: 18.0,
  },
  maxSpeed: {
    idle: 0.5,
    /** Separating idle npcs should not move by default */
    idleSeparating: 0.005,
    walk: 1.5,
    run: 3.5,
    /** A run's least, at `dist.walkNear` of a wall ahead. Just above `gait.runAbove`, so the run clip stays on */
    runLeast: 2,
    /** Backing away — see `w.e.move`'s `backwards` */
    backwards: 0.8,
    /** A shuffle's steady pace, a short walk's gait. Near the target it eases as the root of the distance (`arriveScale`) */
    shuffle: 0.25,
    /** Crouched, a shuffle's steady pace, quicker */
    crouchShuffle: 0.45,
    /** Half crouched, the stride quickened straight ahead */
    crouchRun: 1.2,
    /** Slower than this, over `time.stuckWindow`, a walker is still, for stuck detection */
    walkStill: 0.15,
    /** As `walkStill`, for a shuffle: it eases in slowly */
    shuffleStill: 0.02,
  },
  /**
   * Whilst a move is `fast` the gait on show follows their speed: run above one, back to walk
   * below the other — the gap is the hysteresis — and at least `minSecs` on each
   */
  gait: { runAbove: 1.9, walkBelow: 1.6, minSecs: 0.3 },
  /**
   * A fast move slows to a walk before arriving — its speed limit eased from run to walk. Navcat
   * only brakes within two radii, 0.15 s at a run: run -> idle, with no time for the gait to follow
   */
  walkIn: { from: 1.8, to: 0.9 },
  /** Within this of a walk's corner (`npc.via`), or past it, they head on to their target */
  viaReach: 0.2,
  /**
   * Under this speed, close to the target, they have settled — arrived, even short of the arrival
   * radius: a neighbour's separation can hold them off it, stepping on the spot until `stuck`
   */
  settleSpeed: 0.1,
  separationWeight: {
    /** Less pushable */
    idle: 0.1,
    /** Too large breaks arrival near other npc (tried 0.5) */
    walk: 1.5,
  },
} as const;

/**
 * NPC tuning: `npcConfig.dist` in meters, `npcConfig.time` in seconds, `npcConfig.angle` in radians.
 */
export const npcConfig = {
  angle: {
    /** Opening turn beyond which an npc shuffles round before walking off */
    turnBeforeMove: Math.PI * 0.75,
    /** A target further than this from their facing, and within `dist.backStep`, is backed onto — see `w.e.move` */
    backStep: (Math.PI * 2) / 3,
    /** Swerving round another, a walker faces at most this far off their way */
    swerveFace: Math.PI / 6,
  },
  dist: {
    /** Arrival radius when we slow down beforehand: on foot, a fast move included — see `walkIn` */
    arrive: 0.15,
    /** Arrival radius when gliding through, i.e. `arrive` is false */
    glide: { walk: 0.4, run: 0.8 },
    /** Arrival radius floor, else a zero-distance move never arrives */
    arriveMin: 0.02,
    /** Arrival radius is also capped at this fraction of `npc.last.targetDistance` */
    arriveFraction: 0.4,
    /** Manhattan distance below which a walk from rest shuffles, in `shuffle_step` gaits */
    shuffleTarget: 0.25,
    /** Within this of the closest reachable point we look rather than walk */
    blockedLook: 0.3,
    /** Look before teleporting onto a doable this close by */
    doableLook: 1.5,
    /** Fade onto a doable from within this. Further, within `doableLook`, a clear walk takes them closer first */
    doableFade: 0.8,
    /** Within this, a target behind them is backed onto — past a `wasd_delta --fast` step, so held `s` never turns them */
    backStep: 0.75,
    /** Metres nearer the target that counts as headway, whilst circling it */
    stuckEpsilon: 0.002,
    /** How far `roomAhead`'s ray leans out towards the side they move: to their hands */
    strafeWallSpan: 0.25,
    /**
     * With a wall this near, their right arm is drawn in: a run's swing reaches 0.8m with a gun.
     * Far enough on that the arm is in, or they walk, by the time they get there
     */
    armInNear: { walk: 1, run: 2.3 },
    /** A wall at least this square on (`roomAhead`'s `square`) has them walk too: a run's lean would put their head through */
    walkSquare: 0.7,
    /** Within this of a wall square ahead they walk. Further, up to `armInNear.run`, a straight run slows instead */
    walkNear: 1,
    /** A strafing run's guard: metres its fists reach ahead, and how high their underside is */
    strafeGuard: { reach: 0.6, bottom: 0.75 },
    /** Strafing, `walkNear` by way, blended. `strafeGuard` reaches past the navmesh's edge */
    strafeWalkNear: { run_ahead: 1, run_strafe_right: 0.4, run_backwards: 0, run_strafe_left: 0.4 },
    /** Rays this far either side of a square hit, both clear, make it a post, e.g. a thin wall between doors: they keep running */
    postHalf: 0.6,
    /** How far past a post's face those rays must run clear */
    postMargin: 0.3,
    /** Not strafing, `roomAhead`'s ray leans this share of `strafeWallSpan` right of the way they go, the gun's side */
    armInLean: 0.45,
    /** A wall within this to the right of the way they face draws their right arm in. It is where the arm swings */
    armInSide: 0.45,
    /** Within this of the target, getting no nearer for `stuckDuration` counts as circling */
    circling: 0.6,
    /** Idle centres nearer than this intersect. A body is wider than its crowd agent, which keeps them 0.4m apart */
    overlap: 0.5,
    /** How far from the other a step off them aims, centre to centre */
    overlapClear: 0.55,
    /** A shift off another shorter than this is skipped, as the navmesh allows no more, e.g. in a corner */
    overlapSkip: 0.1,
    /** At rest, pushed this far along x or z from where they are pinned, they are pinned where they now stand */
    repin: 0.15,
  },
  time: {
    /** Grace after a move starts, before stuck detection applies */
    stuckGrace: 0.5,
    /** Seconds over which a walker's headway is measured: so a jitter back and forth is no headway */
    stuckWindow: 0.1,
    /** How long an npc must stay motionless to count as stuck */
    /** try fix choke point slow down */
    stuckDuration: 0.8,
    /** How long two idle npcs overlap before one steps off */
    overlapDuration: 0.5,
    /** Idle this long they have come to rest, even from a run, whose pin is ahead of them */
    rest: 1,
    /** Minimum duration of a look at a door they may not pass */
    look: 0.5,
    /** A wall's draw-in of the right arm holds at least this, else taps at a wall shake it in and out */
    armInHold: 0.5,
  },
} as const;

/**
 * Crawling on their belly: a body's length from hands to toes by default (skin meta `crawlLength`), the hands
 * `headAhead` of their head. Short of the navmesh by more than `lineSlack`, they rise into a full crouch — see `tickCrawlMode`
 */
export const crawlConfig = {
  /** Going down, someone stepping where their body would lie this far through `crawl_low_down` has them back up */
  abortBefore: 2 / 3,
  /** Their body's lines are tested this often, as perception is */
  checkSecs: 0.3,
  /** Rising, their clip holds at most this long whilst someone walks off them */
  clearSecs: 1.5,
  /** Metres a crawler's body may come into a corpse's: their strip is this much shorter at each end and narrower each side */
  corpseGap: 0.1,
  /** A hurried crawl, e.g. the player's double tap, goes this much faster */
  fastScale: 1.8,
  /** Lines from their head also reach this far either side of their feet, so their legs miss a wall's end */
  feetSide: 0.15,
  headAhead: 0.45,
  /** Rising in a hurry, e.g. out of a falling body's way, `crawl_low_up` plays this much faster than authored */
  hurryPace: 1.6,
  length: 1.65,
  /** Their body's lines may pass the navmesh's edge this far: it stops `wallOutset` short of walls, more round obstacles */
  lineSlack: 0.4,
  /** A lowered head, out of the crowd — see `lowerHead` */
  lowered: {
    /** It comes up once no one has been within this many metres of it for `upSecs` */
    clear: 0.6,
    /** Radians it pitches, down as negative */
    dip: -1.1,
    /** Seconds it takes to dip, and to come up */
    dipSecs: 0.4,
    upSecs: 1,
  },
  /** Rising, whoever stands over them walks off to this far from their body's line */
  offSide: 0.6,
  /** Metres round a crawler's body another stands over it, so their feet lift */
  overMargin: 0.35,
  /** `crawl_low_down` and `crawl_low_up` play this much slower than authored */
  pace: 0.65,
  /** Short behind this long, a crawler rises, so a moment's wobble never has them up and down */
  riseSecs: 0.15,
  /** Settled this long, they go down */
  settleSecs: 0.1,
  /** Facing within this of where they steer, they are not turning, so may go down */
  steadyRad: 0.3,
} as const;

/** See `getAgentParams` in `components/NPCs.tsx` */
export const crowdConfig = {
  /** Neighbour search range (tried 0.5–1.5) */
  collisionQueryRange: 0.7,
  // collisionQueryRange: 1.7,
  /** Wall search range for avoidance: none, since the navmesh is already cut back from walls by a body's width */
  boundaryQueryRange: 0,
  /** Keeps a side once taken: `2` intersects less, `0.75` rounds npcs better */
  avoidanceWeightCurVel: 0.75,
  // avoidanceWeightCurVel: 1.5,
  /** navcat's is 20 */
  quickSearchIterations: 64,
  /** Enough to reach the sliced search */
  warmTicks: 4,
} as const;

/** `findNearestPoly` query box and tolerance, by accuracy */
export const closestPolyByAccuracy: Record<
  "0.005" | "0.1" | "0.5" | "4",
  { halfExtents: [number, number, number]; distance: number }
> = {
  "0.005": { halfExtents: [0.005, 0.005, 0.005], distance: 0.005 },
  "0.1": { halfExtents: [0.1, 0.1, 0.1], distance: 0.1 },
  "0.5": { halfExtents: [0.5, 0.5, 0.5], distance: 0.5 },
  /** A room's width or so: what a map edit leaves under someone whose floor it took */
  "4": { halfExtents: [4, 4, 4], distance: 4 },
};

export const npcSpawnConfig = {
  keyPattern: /^[a-z][a-z0-9-]*$/,
  /** Pick ids handed out before a spawn renumbers them */
  compactPickIdsAt: 200,
} as const;

/** See `NPCs.createMaterials` */
export const npcMaterialConfig = {
  /** Bind-pose height a rising wipe (`rise`, `solid`) dithers over, a tenth of a body */
  riseBand: 0.2,
  /** Metres from the camera over which a border fades to `least` of its opacity, and a light one to black: its width is fixed, so a far one reads thick */
  outlineFade: { near: 14, far: 22, least: 0.4 },
  labelHalfWidth: 0.425,
  labelHalfHeight: 0.10625,
  /** Eased to `overheadAmount` as the view elevation goes `overheadFrom` → `overheadTo` */
  rim: { power: 5, amount: 0.2, color: [0.55, 0.72, 0.7], overheadAmount: 0.05, overheadFrom: 0.45, overheadTo: 0.85 },
  /** Exposure is ADDED: `ambient` out of the light, the light taking what that leaves, `litAmbient` on top, and `theme.npcs.sameRoom` */
  ambient: 0.3,
  ambientInSight: 0.12,
  litAmbient: 0.4,
  /** Seconds the player's room's extra light eases over — see `theme.npcs.sameRoom` */
  sameRoomSecs: 0.4,
  /** A light of the npcs' own, from `faceShadeDir`: how far a face turned away darkens, one edge-on half as far */
  faceShade: 0.85,
  /** Where `faceShade`'s light comes from, in world space. Straight above is `[0, 1, 0]` */
  faceShadeDir: [0.25, 1, 0.25],
} as const;

export const fromAnimationClipKey = {
  attack_claw: true,
  attack_engulf: true,
  attack_engulf_victim: true,
  attack_grab_turn: true,
  attack_grab_turn_victim: true,
  attack_grab_turn_mirror: true,
  attack_grab_turn_mirror_victim: true,
  attack_mask: true,
  attack_mask_victim: true,
  attack_maul: true,
  attack_maul_victim: true,
  attack_shove: true,
  attack_slash: true,
  attack_yank: true,
  attack_yank_low: true,
  attack_yank_shoulders: true,
  attack_yank_shoulders_side: true,
  attack_yank_shoulders_side_mirror: true,
  attack_yank_up: true,
  attack_pull_for_seated_fade: true,
  attack_throw_back: true,
  attack_throw_side: true,
  attack_throw_side_mirror: true,
  attack_pull_seated_back: true,
  attack_pull_for_seated_fade_mirror: true,
  attack_pulled_off_victim: true,
  attack_pulled_off_right_victim: true,
  attack_pulled_off_high_victim: true,
  attack_pulled_off_high_right_victim: true,
  attack_pulled_off_smooth_victim: true,
  attack_pulled_off_smooth_right_victim: true,
  attack_pulled_off_slip_victim: true,
  attack_pulled_off_slip_right_victim: true,
  attack_pulled_off_end_victim: true,
  attack_pulled_resist_mirror_victim: true,
  attack_pulled_resist_victim: true,
  attack_touch: true,
  attack_touch_left: true,
  attack_touch_low: true,
  attack_touch_low_left: true,
  attack_touch_mid: true,
  attack_touch_mid_left: true,
  attack_touch_victim: true,
  attack_haul: true,
  attack_haul_victim: true,
  attack_haul_grab: true,
  attack_haul_grab_victim: true,
  attack_fall_back_victim: true,
  attack_brace_back_victim: true,
  attack_brace_forward_victim: true,
  attack_brace_left_victim: true,
  attack_brace_right_victim: true,
  attack_stumble_back_victim: true,
  attack_stumble_forward_victim: true,
  attack_stumble_left_victim: true,
  attack_stumble_right_victim: true,
  attack_stumble_back_loop_victim: true,
  attack_stumble_forward_loop_victim: true,
  attack_stumble_left_loop_victim: true,
  attack_stumble_right_loop_victim: true,
  backwards: true,
  bot_breathe: true,
  bot_run: true,
  bot_walk: true,
  brain_dead_backwards: true,
  brain_dead_breathe: true,
  brain_dead_strafe_left: true,
  brain_dead_strafe_right: true,
  brain_dead_walk: true,
  breathe: true,
  breathe_deep: true,
  breathe_shift: true,
  breathe_shift_left: true,
  burning_flail: true,
  check_wrist: true,
  collapse: true,
  collapsed: true,
  collapsed_drag: true,
  crawl_low: true,
  crawl_low_backwards: true,
  crawl_low_dead: true,
  crawl_low_down: true,
  crawl_low_pacified: true,
  crawl_low_strafe_left: true,
  crawl_low_strafe_right: true,
  crawl_low_up: true,
  crawl_low_walk: true,
  crouch: true,
  crouch_backwards: true,
  crouch_cover: true,
  crouch_half: true,
  crouch_half_backwards: true,
  crouch_half_strafe_left: true,
  crouch_half_run: true,
  crouch_half_strafe_right: true,
  crouch_half_stride: true,
  crouch_half_stride_backwards: true,
  crouch_half_walk: true,
  crouch_left: true,
  crouch_strafe_left: true,
  crouch_strafe_right: true,
  crouch_walk: true,
  die_back: true,
  die_back_mirror: true,
  die_brain_dead: true,
  die_brain_dead_mirror: true,
  die_forward: true,
  die_forward_mirror: true,
  die_side: true,
  die_side_mirror: true,
  die_back_tucked: true,
  die_back_tucked_mirror: true,
  die_forward_tucked: true,
  die_forward_tucked_mirror: true,
  die_side_tucked: true,
  die_side_tucked_mirror: true,
  die_collapse: true,
  drop: true,
  drop_left: true,
  duck: true,
  get_up_back: true,
  get_up_back_mirror: true,
  get_up_forward: true,
  get_up_forward_mirror: true,
  get_up_side: true,
  get_up_side_mirror: true,
  idle: true,
  infected_claw: true,
  lean_wall: true,
  lie: true,
  lie_left: true,
  lie_pacified: true,
  lie_pain_head: true,
  lie_pain_high: true,
  lie_pain_low: true,
  lie_right: true,
  lie_scoot_back: true,
  lie_scoot_side: true,
  lie_scoot_side_mirror: true,
  lie_stretch: true,
  pacified: true,
  pain_arm_left: true,
  pain_arm_right: true,
  pain_head: true,
  pain_high: true,
  pain_leg_left: true,
  pain_leg_right: true,
  pick_up: true,
  pick_up_left: true,
  point: true,
  point_avoid: true,
  psi: true,
  robot_die_back: true,
  robot_die_back_mirror: true,
  robot_die_forward: true,
  robot_die_forward_mirror: true,
  robot_get_up_back: true,
  robot_get_up_back_mirror: true,
  robot_get_up_forward: true,
  robot_get_up_forward_mirror: true,
  reload_long: true,
  reload_pistol: true,
  rub_chin: true,
  run: true,
  run_ahead: true,
  run_backwards: true,
  run_strafe_left: true,
  run_strafe_right: true,
  scp_017_breathe: true,
  scp_017_lie: true,
  scp_017_sit: true,
  scp_017_walk: true,
  scp_035_breathe: true,
  scp_035_walk: true,
  scp_049_breathe: true,
  scp_049_walk: true,
  scp_049_2a_backwards: true,
  scp_049_2a_breathe: true,
  scp_049_2a_strafe_left: true,
  scp_049_2a_strafe_right: true,
  scp_049_2a_walk: true,
  scp_049_2b_backwards: true,
  scp_049_2b_breathe: true,
  scp_049_2b_strafe_left: true,
  scp_049_2b_strafe_right: true,
  scp_049_2b_walk: true,
  scp_096_backwards: true,
  scp_096_breathe: true,
  scp_096_breathe_avoid: true,
  scp_096_rage_breathe: true,
  scp_096_rage_run: true,
  scp_096_run: true,
  scp_096_scream: true,
  scp_096_shuffle: true,
  scp_096_strafe_left: true,
  scp_096_strafe_right: true,
  scp_096_walk: true,
  scp_1000_breathe: true,
  scp_1000_breathe_avoid: true,
  scp_1000_transmit: true,
  scp_1000_transmit_victim: true,
  scp_1000_walk: true,
  scp_106_backwards: true,
  scp_106_breathe: true,
  scp_106_breathe_avoid: true,
  scp_106_strafe_left: true,
  scp_106_strafe_right: true,
  scp_106_walk: true,
  scp_1471_breathe: true,
  scp_1471_breathe_avoid: true,
  scp_1471_walk: true,
  scp_173_breathe: true,
  scp_173_snap: true,
  scp_173_snap_victim: true,
  scp_457_breathe: true,
  scp_457_grab: true,
  scp_457_grab_victim: true,
  scp_457_walk: true,
  scp_650_loom: true,
  scp_610_breathe: true,
  scp_610_infect: true,
  scp_610_infect_victim: true,
  scp_610_run: true,
  scp_610_walk: true,
  scp_682_breathe: true,
  scp_682_transmit: true,
  scp_682_transmit_victim: true,
  scp_682_walk: true,
  shower: true,
  shrug: true,
  shuffle: true,
  shuffle_step: true,
  shuffle_step_back: true,
  shuffle_step_left: true,
  shuffle_step_right: true,
  sit: true,
  sit_lean_forward: true,
  sit_pacified: true,
  sit_pain_head: true,
  sit_pain_high: true,
  sit_pain_low: true,
  sit_reach: true,
  sit_rub_chin: true,
  sit_shrug: true,
  sit_scared: true,
  scared: true,
  sit_die_back: true,
  sit_die_back_mirror: true,
  sit_die_forward: true,
  sit_die_forward_mirror: true,
  sit_die_side: true,
  sit_die_side_mirror: true,
  robot_sit_die_side: true,
  robot_sit_die_side_mirror: true,
  robot_sit_die_back: true,
  robot_sit_die_back_mirror: true,
  robot_sit_die_forward: true,
  robot_sit_die_forward_mirror: true,
  robot_sit_pacified: true,
  sit_spring_off: true,
  sit_spring_up: true,
  sit_toilet: true,
  sit_toilet_upright: true,
  squeeze_left: true,
  squeeze_right: true,
  strafe_left: true,
  strafe_right: true,
  talk_left: true,
  phaser_aim: true,
  phaser_aim_avoid: true,
  phaser_aim_avoid_out: true,
  phaser_aim_tuck: true,
  phaser_aim_draw_in: true,
  phaser_holster: true,
  phaser_holster_crouch: true,
  walk: true,
  wash_hands: true,
};

/** Clips made at load by mirroring another (`mirrorClip`), so not in the glTF: each by the clip it mirrors */
export const mirroredClips: Partial<Record<ClipKey, ClipKey>> = {
  attack_pulled_resist_mirror_victim: "attack_pulled_resist_victim",
  attack_yank_shoulders_side_mirror: "attack_yank_shoulders_side",
  attack_pull_for_seated_fade_mirror: "attack_pull_for_seated_fade",
  attack_throw_side_mirror: "attack_throw_side",
  attack_brace_right_victim: "attack_brace_left_victim",
  attack_grab_turn_mirror: "attack_grab_turn",
  attack_grab_turn_mirror_victim: "attack_grab_turn_victim",
  attack_stumble_right_loop_victim: "attack_stumble_left_loop_victim",
  breathe_shift_left: "breathe_shift",
  crawl_low_strafe_left: "crawl_low_strafe_right",
  crouch_left: "crouch",
  crouch_strafe_left: "crouch_strafe_right",
  die_back_mirror: "die_back",
  die_brain_dead_mirror: "die_brain_dead",
  die_forward_mirror: "die_forward",
  die_side_mirror: "die_side",
  die_back_tucked_mirror: "die_back_tucked",
  die_forward_tucked_mirror: "die_forward_tucked",
  die_side_tucked_mirror: "die_side_tucked",
  drop_left: "drop",
  sit_die_back_mirror: "sit_die_back",
  sit_die_forward_mirror: "sit_die_forward",
  sit_die_side_mirror: "sit_die_side",
  robot_sit_die_side_mirror: "robot_sit_die_side",
  robot_sit_die_back_mirror: "robot_sit_die_back",
  robot_sit_die_forward_mirror: "robot_sit_die_forward",
  robot_die_back_mirror: "robot_die_back",
  robot_die_forward_mirror: "robot_die_forward",
  robot_get_up_back_mirror: "robot_get_up_back",
  robot_get_up_forward_mirror: "robot_get_up_forward",
  get_up_back_mirror: "get_up_back",
  get_up_forward_mirror: "get_up_forward",
  get_up_side_mirror: "get_up_side",
  lie_right: "lie_left",
  lie_scoot_side_mirror: "lie_scoot_side",
  attack_pulled_off_right_victim: "attack_pulled_off_victim",
  attack_pulled_off_high_right_victim: "attack_pulled_off_high_victim",
  attack_touch_left: "attack_touch",
  attack_touch_low_left: "attack_touch_low",
  attack_touch_mid_left: "attack_touch_mid",
  attack_pulled_off_smooth_right_victim: "attack_pulled_off_smooth_victim",
  attack_pulled_off_slip_right_victim: "attack_pulled_off_slip_victim",
  pain_arm_right: "pain_arm_left",
  pain_leg_right: "pain_leg_left",
  pick_up_left: "pick_up",
  squeeze_right: "squeeze_left",
};

/** A rest clip that breathes as its base: a fidget once a cycle, or a held idle such as `shower`. See `gen-clip-keys` */
export const fidgetClipKeys = [
  "rub_chin",
  "shrug",
  "sit_lean_forward",
  "sit_rub_chin",
  "sit_shrug",
  "lie_stretch",
  "shower",
  "wash_hands",
  "sit_toilet",
  "sit_toilet_upright",
] as const satisfies import("./components/NPCs").AnimationClipKey[];

export const defaultIdleAnimationClipKey = "breathe" satisfies import("./components/NPCs").AnimationClipKey;

/** Fallback for @see {fadeSecs} */
export const defaultFadeSecs = 0.3;
/** Seconds into or out of a half crouch, stood or moving */
export const halfCrouchFadeSecs = 0.18;
/** Seconds standing from a full crouch: the hips rise twice as far as from a half */
export const fullCrouchRiseSecs = 0.6;

/** Easing an upper-body clip in or out, over the pose — see `NpcAnimation.setUpper` */
export const upperFadeSecs = 0.4;

/** One lain rolls over at most once per `secs`, as long as the longest fade between their poses */
export const lieRoll = { secs: 0.6 } as const;

/**
 * One lain aims `ahead`, and anywhere from `from` to `to`: radians off their facing, which is towards their feet,
 * and positive to their left. On a side, they reach further down the bed than up it
 */
export const lieAim: Partial<Record<string, { ahead: number; from: number; to: number; drawIn?: boolean }>> = {
  /** On their back, not to their left at all: the arm aiming, their right, would lie across their body */
  lie: { ahead: 0, from: -Math.PI / 4, to: 0 },
  /** The arm aiming is on top, so a wall draws it in as one sat, not down by their side */
  lie_left: { ahead: Math.PI / 2, from: Math.PI / 9, to: (2 * Math.PI) / 3, drawIn: true },
  lie_right: { ahead: -Math.PI / 2, from: (-2 * Math.PI) / 3, to: -Math.PI / 9 },
};

/** The most one lain lifts or turns their head to look where they aim */
export const lieHeadMaxRad = Math.PI / 6;

/**
 * One sat turns towards a point without turning round: `maxRad` either way, the torso taking `body` of it and the head the rest.
 * A phaser aims from `aimFrom` to `aimTo`, radians off their facing and positive to their left
 */
export const sitTurn = {
  maxRad: Math.PI / 2,
  aimFrom: (-2 * Math.PI) / 3,
  aimTo: (2 * Math.PI) / 3,
  /** Past this to their left, the torso turns with the gun: the arm aiming, their right, would cross their chest */
  aimTorsoFrom: Math.PI / 4,
  /** Both hands on the gun, the torso turns to keep it this far to its left: else the left arm falls short, crossing the right */
  gripTorsoFrom: (35 * Math.PI) / 180,
  body: 0.25,
  /** The most the neck turns towards a hand at their head, e.g. psi: past it the arm would cross the head, so the torso turns */
  heldNeckRad: Math.PI / 6,
  rate: 6,
} as const;

/**
 * One sat raises an arm past a table's edge: first its elbow is drawn `back` upper arms along the forearm's line.
 * They near that by `there` of the way, and leave for the clip's from `onFrom`. It takes `slow` times as long.
 * A near straight arm has no such line, so its elbow drops instead, wholly when straight and not at all from `straight`
 */
export const sitArmVia = { back: 1, there: 0.5, onFrom: 0.4, slow: 1.6, straight: 0.3 } as const;

/**
 * Stood still in a clip that turns the torso, the hips and legs take `rad` of its turn by clip, eased at `rate`.
 * The stomach turns back as much, so above it nothing moves
 */
/**
 * Half crouched, someone in their `passer` box (`npcBoxDims`) drops them to a full crouch: their lean would meet them.
 * Clear for `backSecs`, they rise. So does navmesh room ahead under `wallRoom`, cast at most every `wallSecs`, once moved
 * `wallMoved` metres or turned `wallTurned` radians
 */
export const passerConfig = {
  backSecs: 1.5,
  wallRoom: 0.2,
  /** Metres a wall cast reaches: the most any caller asks of it */
  wallCast: 1,
  wallSecs: 0.1,
  wallMoved: 0.05,
  wallTurned: 0.1,
} as const;

/**
 * A heeding npc (jsh `dodgem`): a step or walk towards someone in their `heed` box (`npcBoxDims`) turns to pass them
 * `pass` metres from their centre
 */
export const heedConfig = {
  pass: 0.6,
  /** The most a step or walk turns to pass them */
  maxTurn: (35 * Math.PI) / 180,
  /** The most it turns once in contact, within both radii and `contactSlack` */
  contactTurn: Math.PI / 2,
  contactSlack: 0.05,
  /** Radians off their way within which they turn the way they last did, as heading dead at them */
  deadAhead: (15 * Math.PI) / 180,
  /** Metres beyond `pass` they still heed whom they last heeded */
  release: 0.2,
  /** Share of a turned step the navmesh must let them take, else they pass the other way */
  slideShare: 0.5,
} as const;

export const bladeConfig = {
  rad: { phaser_aim_tuck: (25 * Math.PI) / 180 } as Partial<Record<string, number>>,
  rate: 6,
} as const;

/**
 * The left hand steadying a raised phaser: `grip` in the right forearm's frame, as `gunBoxes`, below the
 * barrel ahead of the handle. Model units. It reaches there over `secs`.
 * Its elbow heads `elbow` from the shoulder, in their frame, so a reach across them stays in front of the chest
 */
export const supportConfig = {
  grip: [0, -0.44, 0],
  secs: 0.25,
  elbow: { ahead: 1, up: -0.7, out: 0.3 },
} as const;

/**
 * A gun's kick, a critically damped spring of `rate` per second. The upper arm takes `upper` of it, the forearm the rest.
 * A shake lasts `shakeSecs` after a shot, fading over its last `fadeSecs`
 */
export const recoilConfig = { rate: 16, upper: 0.4, shakeSecs: 0.2, fadeSecs: 0.1, shakeHz: 17 } as const;

/** A "no": the head turns one way then the other `turns` times, `rad` at most, in `secs`. Over `1`, `slowing` gives the later turns more of the time */
export const headShakeConfig = { secs: 0.75, turns: 1, rad: 0.45, slowing: 1.6 } as const;

/**
 * Whilst they speak the head moves, eased in and out over `easeSecs`: it dips up to `pitch` about `hz` times a second,
 * as words come, and sways up to `sway` either way
 */
export const talkConfig = { pitch: 0.12, sway: 0.08, hz: 2.5, swayHz: 0.6, easeSecs: 0.25 } as const;

/**
 * A shot armour took jolts them: radians the struck part turns at most, and seconds to that and in all.
 * Each bone it hangs from turns `falloff` as far as the one below.
 */
export const flinchConfig: FlinchTune = { rad: 0.3, peakSecs: 0.06, secs: 0.45, falloff: 0.5, damping: 0.4 };

/** A hit jolts them twice as hard, peaking later. Whilst hurt they stay turned `hold` of the way. An arm turns `arms` as far */
export const hitFlinchConfig: FlinchTune = { ...flinchConfig, rad: 0.6, peakSecs: 0.1, hold: 0.3, arms: 0.4 };

/** A scare's jolt, away from whoever scared them: sharp, the arms flung a little */
export const scareFlinchConfig: FlinchTune = { ...flinchConfig, rad: 0.35, peakSecs: 0.07, arms: 0.6 };

/**
 * Scared off a seat — see `npc-scare.ts`. Metres the scarer walks within first.
 * Seconds they sit startled before they go, and look scared after
 */
export const scareConfig = { near: 1.2, reactSecs: 0.4, holdSecs: 2.5 };

/** A kill jolts as a hit does, damped so it barely swings back, held in a seat until they slump (`slump.holdSecs`) */
export const killFlinchConfig: FlinchTune = { ...hitFlinchConfig, damping: 0.85, hold: 0.8, secs: 0.15 };

/** A foot landing on a corpse jolts it a little */
export const stepFlinchConfig: FlinchTune = { ...flinchConfig, rad: 0.12, peakSecs: 0.05, secs: 0.3 };

/** A shudder's kicks: small and quick, the arms barely turned */
export const shudderFlinchConfig: FlinchTune = { ...flinchConfig, rad: 0.07, peakSecs: 0.03, secs: 0.2, arms: 0.3 };

/** Seconds between a shudder's kicks */
export const shudderSecs = 0.05;

export type FlinchTune = {
  /** Radians a bone turns at its first peak, `peakSecs` after a hit */
  rad: number;
  peakSecs: number;
  /** Seconds a hold eases in or out over */
  secs: number;
  falloff: number;
  /** The spring's damping ratio: under `1` it swings past rest and back, lower wobbling longer */
  damping: number;
  hold?: number;
  /** How far it turns an arm, of `rad`, and what the arm hangs from falls off from that. A full turn takes it into the body */
  arms?: number;
};

/**
 * Whilst hurt a hand goes to the wound, if in reach. It eases in and out over `easeSecs`,
 * and stays `lingerSecs` after they recover, unless they move.
 */
export const clutchConfig = {
  /** Metres off the torso or a limb the hand rests: its half-thickness, as the forearm lies along it */
  palm: 0.08,
  /** Metres off the head the hand rests: it meets it end-on */
  palmHead: 0.03,
  /** Metres the hand may cross past their middle, e.g. onto the other arm */
  cross: 0.25,
  /** How far over a level limb the hand goes, e.g. a cradled forearm, against `out` */
  over: 1.5,
  /** Metres from the shoulder a hand on its own side must be, else it takes the front: nearer, the arm folds up */
  sideMin: 0.25,
  /** Metres the elbow keeps off the chest: out past its side, or in front, and down from the reach */
  elbow: 0.1,
  /** Metres out from their middle the elbow keeps, its hand on the other arm, e.g. a cradled one */
  armSpread: 0.15,
  easeSecs: 0.5,
  lingerSecs: 1.5,
} as const;

/** Whilst wounded: how the head hangs, the chest heaves and they limp (radians) — see `npc-wounded` */
export const woundConfig = {
  easeSecs: 0.8,
  /** The head's hang, and its bob as they breathe in */
  droop: 0.35,
  bob: 0.06,
  /** The chest's hunch, and how far it straightens as they breathe in */
  hunch: 0.12,
  heave: 0.08,
  /** How far the chest bends towards the wound's side, and folds further over it */
  curl: 0.5,
  fold: 0.12,
  /** Metres the wound's side's arm drops at the shoulder */
  shoulderDrop: 0.05,
  /** A wounded arm held forward over the belly: its hand's metres in from their middle on its side, and in front, and its elbow's out past it */
  cradle: { inset: 0.05, ahead: 0.25, elbowOut: 0.1 },
  /** Walking, the gait runs this much faster whilst the wound's side's foot is down, and they lean over it */
  limp: 0.5,
  limpLean: 0.12,
  /** Metres lower one foot is than the other for it to bear their weight fully */
  limpFoot: 0.03,
  /** A wound off their legs limps by this share */
  armLimp: 0.4,
  /** Metres off their middle a wound curls them fully */
  curlFrom: 0.15,
  /** The stomach's share of the chest's turn, so the torso curves and its two boxes stay together */
  stomachShare: 0.5,
  /** Straightened for someone near: radians back the torso turns against a crouch's own lean, and the share of the hunch kept */
  straightBack: 0.15,
  straightKeeps: 0.5,
  /** Seconds the sideways curl takes to straighten for someone beside them, and seconds ahead a walker counts */
  straightenSecs: 0.15,
  besideLeadSecs: 0.5,
  /** Metres within which someone on the wound's side stops the sideways curl, e.g. beside them on a sofa */
  besideMetres: 0.8,
  /** Breaths a second: panting just after, settling over `settleSecs` */
  breathHz: 0.5,
  pantHz: 1.1,
  settleSecs: 6,
  /** A robot's wound: no breath or curl, a limp arm, twitches and sparks */
  robot: {
    hunch: 0.15,
    /** Radians the wound's side tilts them, stiffly */
    tilt: 0.12,
    /** Radians the head is stuck drooping, and cocked to the wound's side */
    droop: 0.25,
    cock: 0.35,
    /** Metres the wound's side's shoulder sags */
    shoulderDrop: 0.06,
    /** Share of the way the wound's side's arm hangs straight down */
    hang: 0.85,
    /** Radians the limp arm hangs out from their side, clear of the legs */
    spread: 0.22,
    /** Game seconds between twitches, drawn between the two */
    twitchEvery: [1.5, 4],
    /** Seconds a twitch takes to die away, and its shakes a second */
    twitchSecs: 0.18,
    twitchHz: 9,
    /** Radians a twitch jerks the limp arm, or the head */
    armTwitch: 0.2,
    headTwitch: 0.12,
    /** Share of twitches which spark */
    sparkShare: 0.6,
  },
} as const;

type ClipKey = keyof typeof fromAnimationClipKey;
export type HitRegion = "head" | "torso" | `${"arm" | "leg"}_${"left" | "right"}`;

/** What a phaser hit does: the clip played, by where it lands and how they are — see `w.npc.hit` */
export const hitConfig = {
  /** Where a bone's part is */
  region: {
    head: "head",
    chest: "torso",
    stomach: "torso",
    hips: "torso",
    leftarm: "arm_left",
    leftforearm: "arm_left",
    rightarm: "arm_right",
    rightforearm: "arm_right",
    leftthigh: "leg_left",
    leftshin: "leg_left",
    leftfoot: "leg_left",
    rightthigh: "leg_right",
    rightshin: "leg_right",
    rightfoot: "leg_right",
  } as Record<string, undefined | HitRegion>,
  clips: {
    stand: {
      head: "pain_head",
      torso: "pain_high",
      arm_left: "pain_arm_left",
      arm_right: "pain_arm_right",
      leg_left: "pain_leg_left",
      leg_right: "pain_leg_right",
    },
    sit: {
      head: "sit_pain_head",
      torso: "sit_pain_high",
      arm_left: "sit_pain_low",
      arm_right: "sit_pain_low",
      leg_left: "sit_pain_low",
      leg_right: "sit_pain_low",
    },
    lie: {
      head: "lie_pain_head",
      torso: "lie_pain_high",
      arm_left: "lie_pain_low",
      arm_right: "lie_pain_low",
      leg_left: "lie_pain_low",
      leg_right: "lie_pain_low",
    },
  } satisfies Record<string, Record<HitRegion, ClipKey>>,
  /** Pacified, by posture, looped until released: every clip above plays once */
  pacified: { stand: "pacified", sit: "sit_pacified", lie: "lie_pacified", crawl: "crawl_low_pacified" } as Record<
    string,
    ClipKey
  >,
  /** What a pain clip played by hand goes into, looped until released */
  next: {
    collapse: "collapsed",
    pain_head: "pacified",
    pain_high: "collapsed",
    sit_pain_head: "sit_pacified",
    lie_pain_head: "lie_pacified",
  } as Partial<Record<ClipKey, ClipKey>>,
  /** Sinking where they stand into `collapsed`, e.g. played by hand */
  sink: "collapse" as ClipKey,
  /** Seconds a hurt clip fades in over, so its first jolt reads */
  fadeInSecs: 0.08,
  /** Seconds a held one, e.g. `pacified`, fades in over: no pain clip leads into it */
  holdFadeSecs: 0.35,
};

/** Killed: how they fall, fit and lie, and get up again — see `w.e.takeHit` */
export const deathConfig = {
  /** Killed stood, they fall dead the way the shot pushes, held on its last frame: shot from the front, `back` */
  die: { back: "die_back", forward: "die_forward" } satisfies Record<string, ClipKey>,
  /** Killed sat and pushed back with room, they topple back off the seat, landing as `die_back` */
  sitDie: "sit_die_back" as ClipKey,
  /** Killed sat and pushed forward with room, they pitch forward off the seat, landing as `die_forward` */
  sitDieForward: "sit_die_forward" as ClipKey,
  /** Killed sat and pushed to a side with room, they topple off the seat that way, landing as `die_side` */
  sitDieSide: "sit_die_side" as ClipKey,
  /** Metres a fall off a seat lands clear of it: they slide past its edge as they topple */
  sitClear: 0.02,
  /** Of a fall off a seat, how far in its slide begins and the share it eases in over: they tip before they leave it.
   * Back over the seat, sooner and quicker, and `further` metres on, clear of its back. They drop from its height at `drop`, once slid off, so their legs clear it */
  sitSlide: { from: 0.3, over: 0.4, back: { from: 0.1, over: 0.3, further: 0.2, drop: 0.4 } },
  /** Radians at most toppling back off a seat turns along the shot */
  sitShotTurn: 0.8,
  /** Radians off straight back a shot may push them, to topple them back when their side has no room */
  sitBackWithin: Math.PI / 3,
  /** Short of room behind a seat, the shares tried of that turn, and at each of `sitSlide.back.further` */
  sitBackShares: { turn: [1, 0.75, 0.5, 0.25, 0], further: [1, 0.5] },
  /** Clip set of one who has lost control of their body, e.g. `brain_dead_breathe`, `brain_dead_walk`. Shoved over, they fall limp */
  limpSet: "brain_dead",
  /** Their share of every gait's speed whilst wearing `limpSet`: sleepy */
  limpPace: 0.5,
  /** Metres past their hand, along the forearm, that the gun in it lands */
  letGoBy: 0.1,
  /** A limp body falls by these instead, along the same path */
  limp: { die_back: "die_brain_dead", die_back_mirror: "die_brain_dead_mirror" } as Partial<Record<ClipKey, ClipKey>>,
  /** A robot powers down instead, along the same path: a jolt, locked joints, a stiff topple */
  robotDie: {
    die_back: "robot_die_back",
    die_back_mirror: "robot_die_back_mirror",
    die_forward: "robot_die_forward",
    die_forward_mirror: "robot_die_forward_mirror",
    sit_die_back: "robot_sit_die_back",
    sit_die_back_mirror: "robot_sit_die_back_mirror",
    sit_die_forward: "robot_sit_die_forward",
    sit_die_forward_mirror: "robot_sit_die_forward_mirror",
    sit_die_side: "robot_sit_die_side",
    sit_die_side_mirror: "robot_sit_die_side_mirror",
  } as Partial<Record<ClipKey, ClipKey>>,
  /** A robot's dead pose in place of a human's, e.g. stiff in its seat */
  robotDead: { sit_pacified: "robot_sit_pacified" } as Partial<Record<ClipKey, ClipKey>>,
  /** Killed stood with no room to fall back or forward, they fall on a side where one has room, before staggering */
  sideDie: "die_side" as ClipKey,
  /** Killed with no fall that fits, they collapse where they stand by this: as `hitConfig.sink`, the head lolled */
  sinkDie: "die_collapse" as ClipKey,
  /** Each fitted fall's twin with its arms drawn in, a narrower body: tried where the fall's own does not fit */
  tucked: {
    die_back: "die_back_tucked",
    die_back_mirror: "die_back_tucked_mirror",
    die_forward: "die_forward_tucked",
    die_forward_mirror: "die_forward_tucked_mirror",
    die_side: "die_side_tucked",
    die_side_mirror: "die_side_tucked_mirror",
  } as Partial<Record<ClipKey, ClipKey>>,
  /** Deaths played by hand, never fitted to a shot: the way each falls (its mirror the other), and its hips' height as it lands */
  byHand: { die_side: { way: "left", fellHipsY: 0.3 }, sit_die_side: { way: "left", fellHipsY: 0.3 } } as Partial<
    Record<ClipKey, { way: "left" | "right" | "forward"; fellHipsY: number }>
  >,
  /**
   * Decked, they come round over `secs`: eyes fluttering half open (`blinks`), open at `openSecs`, then up.
   * `npc-woke`, their sigh, is `wokeAt` of the way through getting up
   */
  wake: { secs: 2.4, openSecs: 1.6, blinks: 3, wokeAt: 0.25 },
  /**
   * Getting up, a head whose path (sampled `headAt`) crosses a chair or table top slides them along their body, nearest first,
   * in `step`s up to `most`. Moved over `from` metres, they scoot there first, lying: `clip` loops, each cycle's first `push`
   * of it moving them `reach` metres, backwards feet first. It fades in and out over `fadeSecs`
   */
  riseScoot: {
    from: 0.1,
    clip: "lie_scoot_back" as ClipKey,
    /** A side get-up's own scoot, lying as it does, so nothing swings round */
    byRise: { get_up_side: "lie_scoot_side", get_up_side_mirror: "lie_scoot_side_mirror" } as Partial<
      Record<ClipKey, ClipKey>
    >,
    reach: 0.25,
    push: 0.6,
    fadeSecs: 0.3,
    step: 0.05,
    most: 1,
    /** Up to 0.6: after that, their head is above any top */
    headAt: [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6],
  },
  /** Revived, they get up by these, by the clip they fell by: one with none is let go at once */
  getUp: {
    die_back: "get_up_back",
    die_back_mirror: "get_up_back_mirror",
    sit_die_back: "get_up_back",
    sit_die_back_mirror: "get_up_back_mirror",
    sit_die_forward: "get_up_forward",
    sit_die_forward_mirror: "get_up_forward_mirror",
    sit_die_side: "get_up_side",
    sit_die_side_mirror: "get_up_side_mirror",
    robot_sit_die_side: "get_up_side",
    robot_sit_die_side_mirror: "get_up_side_mirror",
    robot_sit_die_back: "robot_get_up_back",
    robot_sit_die_back_mirror: "robot_get_up_back_mirror",
    robot_sit_die_forward: "robot_get_up_forward",
    robot_sit_die_forward_mirror: "robot_get_up_forward_mirror",
    die_brain_dead: "get_up_back",
    die_brain_dead_mirror: "get_up_back_mirror",
    die_forward: "get_up_forward",
    die_forward_mirror: "get_up_forward_mirror",
    robot_die_back: "robot_get_up_back",
    robot_die_back_mirror: "robot_get_up_back_mirror",
    robot_die_forward: "robot_get_up_forward",
    robot_die_forward_mirror: "robot_get_up_forward_mirror",
    die_side: "get_up_side",
    die_side_mirror: "get_up_side_mirror",
    die_back_tucked: "get_up_back",
    die_back_tucked_mirror: "get_up_back_mirror",
    die_forward_tucked: "get_up_forward",
    die_forward_tucked_mirror: "get_up_forward_mirror",
    die_side_tucked: "get_up_side",
    die_side_tucked_mirror: "get_up_side_mirror",
  } as Partial<Record<ClipKey, ClipKey>>,
  /** A death plays at a random rate between these, so no two fall in step */
  dieRate: [0.85, 1.15] as [number, number],
  /** Metres they lie either side of their middle: a wall nearer pushes them off it as they fall */
  lieWidth: 0.45,
  /**
   * A fall's body as it ends, outlined in at most `points`, and where its head is at `headAt` of its clip — see `bodyFits`.
   * How far below its rest it reaches too, at `lifts` times evenly through it, so a fall off a seat never dips below the floor
   */
  footprint: {
    points: 8,
    /** From halfway: before that, every fall's head is above any top */
    headAt: [0.5, 0.6, 0.7, 0.8, 0.9, 1],
    lifts: 16,
    /** Metres from the head bone's pivot, by the neck, along the head to the middle of its top */
    crown: 0.2,
  },
  /** Metres a shot felling them stood carries their fall back along it: at `least`, else its gun's push (`gunForce.stagger`) by `scale`. Short of room, these `shares` of it */
  fellPush: { least: 0.35, scale: 1.5, shares: [1, 0.6, 0.3] },
  /** Metres beyond their feet that getting up off their back stands them: anyone there is moved aside too */
  riseBack: 0.4,
  /** Metres either side a fall keeps clear of others and corpses: less than `lieWidth`, so bodies may overlap a little */
  othersWidth: 0.25,
  /** Of a shot's push, how far to a side it must be for a side fall to go that way alone: else either way */
  sidePush: 0.5,
  /** Metres of clear floor a fall dead needs along its way: behind them falling back, ahead falling forward, beside them on a side */
  lieLength: { back: 1.25, forward: 1.8, side: 1 },
  /** Radians a fall dead may turn to fit, tried in this order, before falling the other way */
  fitTurns: [0, 0.5, -0.5, 1, -1, 1.5, -1.5],
  /** Radians a fall dead turns off the shot's line at most, either way, at random but mostly little: so the dead do not lie aligned */
  fallJitter: 0.3,
  /** Of a fall's clip, how far in its turn and slide are done: before their body reaches out, e.g. into a wall */
  fitBy: 0.4,
  /** Metres their hips are off the floor as a fall dead lands, when `npc-fell` is emitted, e.g. for its thud */
  fellHipsY: 0.25,
  /** Metres a stood npc killed with no room to fall may stagger, nearer first, to fall where there is */
  staggerBy: [0.5, 1],
  /** Killed sat or lain, the pain clip goes on to this, held still at `deadSecs` into it. Stood, they `die` */
  dead: { sit: "sit_pacified", lie: "lie_pacified", crawl: "crawl_low_dead" } as Partial<Record<string, ClipKey>>,
  deadSecs: 0,
  /**
   * Dead in a seat, the killing jolt held `holdSecs`, they slump in it, head hung (radians), their hips back into it
   * (metres), over `easeSecs`. Upright, so they never reach out over the floor — see `npc-slump`
   */
  slump: {
    holdSecs: 0.6,
    easeSecs: 0.8,
    /** Slumped forwards: radians each bone bends, metres the hips slide back into the seat, and radians of lean to a side */
    forward: { pelvis: 0, stomach: 0.1, chest: 0.12, head: 0.5, hips: 0.08, side: 0.04, headSide: 0.2 },
    /** Slumped to a side: leaning that way, the head further, barely bent forwards, so it never reaches ahead */
    side: { pelvis: 0, stomach: 0, chest: 0.03, head: 0.15, hips: 0.08, side: 0.3, headSide: 0.5 },
    /** Slouched back, the fallback: the pelvis tipped back, the head dropped forwards. The hips stay put, as the thighs hang from the root */
    back: { pelvis: -0.6, stomach: 0.1, chest: 0.15, head: 0.45, hips: 0, side: 0.1, headSide: 0.15 },
    /** Metres someone sat or stood, or another seat, may be within 45° of the way they would slump: nearer, they slouch back */
    room: 0.8,
    /** Slouched back, pushed against the wall behind: metres their back leans behind their hips, its half-depth, and the most they slide.
     * They slide no further than the seat goes behind them, less `onSeat` */
    wall: { lean: 0.18, depth: 0.12, pushMax: 0.4, onSeat: 0.1 },
    /** Seconds the shot slams them back, and radians their thighs and shins lift as it does, clearing the seat's front.
     * Slumped, the share of that lift left as their legs go limp, and radians their knees fall apart */
    kick: { secs: 0.15, thighs: -0.6, shins: -0.4, settle: 0.5, splay: 0.25 },
    /** The share each death's amounts vary by, at random (`w.gameTime.random`, so `lockstep` repeats it) */
    vary: 0.25,
  },
};

/** Over a corpse, a sole clears their body by `clear`. Its sensor is `margin` wider */
export const corpseConfig = {
  clear: 0.03,
  /** Metres a foot sinks into a part underfoot: a body gives, so a step onto it is no chair. The same however high it lies */
  sink: 0.08,
  /** Metres its sensor reaches past the body: a striding foot lifts before it lands */
  margin: 0.6,
  /** The same for an item on the floor, far smaller than a body */
  itemMargin: 0.1,
  /** Metres in from their body's edge its height ramps up over, so a foot lifts smoothly across it */
  ramp: 0.1,
  /** Metres a second their hips rise or drop at most, as they step on or off, easing towards it by `riseEase` a second */
  speed: 4,
  riseEase: 12,
  /** Metres a second their hips drop at most whilst stood on it: their feet shuffling into place never bob them */
  stoodDrop: 0.15,
  /** Metres a second a foot's lift eases down, stepping off or over a gap */
  settle: 1.5,
  /** Metres a second it eases up: walking, it starts `lookAhead` metres early, so it is up before the body */
  lift: 3,
  lookAhead: 0.3,
  /** Metres a foot's sole is up in its own stride when swinging: only a swinging foot looks ahead, a planted one stays put */
  swingAbove: 0.03,
  /** Metres about each sole point the body is sampled too: a gap narrower than twice this, e.g. between legs, holds the foot up */
  fill: 0.15,
  /** How quickly each leg's turn follows its solve, a share per second, and its radians a second at most */
  legEase: 12,
  legTurnRate: 6,
  /** Metres a foot lifts by its knee alone: their hips rise to leave the higher foot no more */
  legReach: 0.2,
  /** Walking, their hips rise this share of the higher foot's lift at least: the body steps up onto it, and down off it */
  stepRise: 0.5,
};

/**
 * Effects an npc may show, by `fxKind`: a skin's `fx` meta, else jsh `fx` — see `docs/skins.md`.
 * Sorted, but `none` stays first: index `0` is the default.
 */
export const npcFxKinds = [
  "none",
  "burning",
  "decay",
  "embers",
  "ghost",
  "nerves",
  "noir",
  "shroud",
  "static",
] as const;

/**
 * An `embers` effect's sparks, rising off the body and fading: how many each, metres across, seconds each lasts,
 * metres it rises and drifts, and where on the body they start (metres out, and up as a share of height)
 */
export const emberConfig = {
  count: 20,
  size: 0.035,
  life: 3.6,
  rise: 0.45,
  drift: 0.05,
  spread: 0.18,
  from: 0.25,
  to: 1,
  /** New, then dying (linear) */
  hot: [1, 0.55, 0.12],
  cool: [0.6, 0.06, 0],
  glow: 1.2,
  /** How quickly each fades through its life: `1` evenly, higher sooner */
  fadeOut: 2.5,
  /** Metres they are drawn toward the camera, so those behind the body show over it */
  towardCamera: 0.35,
} as const;

/** Fire, e.g. scp-457 or anyone set alight: their skin charred, flames flickering, climbing from the feet as `fxAmount` goes to 1 */
export const burningConfig = {
  /** Model units their bind pose stands: it spreads `fxAmount` of this from `fxOrigin`, ragged by `ragged`, blurred over `edge` */
  height: 1.9,
  ragged: 0.2,
  edge: 0.08,
  /** Flame noise cells, model units across and up: tall tongues */
  flame: { across: 0.09, up: 0.3 },
  /** Char noise cells, model units across */
  charScale: 0.05,
  /** Burnt, the skin keeps `keep` of its colour, and is black where char noise is under `cover` */
  char: { keep: 0.25, cover: 0.55, color: [0.025, 0.018, 0.014] },
  /**
   * Flame noise over `from` burns, fully by `to`. It flickers by `flicker`, in waves rising `speed` rad/s, `waves` per unit of height.
   * From `fxAmount` 1 to 2 the flames die down, the noise lowered by up to `die`, leaving them charred
   */
  burn: { from: 0.5, to: 0.85, flicker: 0.25, speed: 7, waves: 9, die: 1 },
  /** A flame from its faintest to its hottest (linear): red, orange, yellow */
  colors: [
    [0.5, 0.03, 0],
    [1, 0.25, 0],
    [1, 0.75, 0.2],
  ],
  /** How bright a flame is: all its colour, whatever the light */
  glow: 1.8,
  /** Share of the way its flames and char are toned to sepia, muted as the other npcs' palette */
  sepia: 0.6,
} as const;

/** A shroud's cloth colour (linear): their rim alone shows their shape */
export const shroudConfig = { color: [0, 0, 0] } as const;

/** Decay, as scp-035's spent host: old and falling apart, whatever they wear — see `docs/skins.md` */
export const decayConfig = {
  /** Their body withered, multiplying their skin's own shape — see `npc.syncSkinShape` */
  wither: { limbs: 0.86, body: 0.92, taper: 0.85 },
  /** Their skin faded `fade` towards grey and dirtied by `grime` */
  age: { fade: 0.3, grime: 0.45 },
  /** Lines `width` wide where noise `scale` times the rot's crosses its middle, finer ones `fine` as wide */
  cracks: { scale: 1.4, width: 0.03, fine: 0.6, color: [0.03, 0.02, 0.01] },
  /** Holes rotted through, `share` of them at full effect, a charred `rim` round each */
  holes: { share: 0.14, rim: 0.05, color: [0.05, 0.03, 0.015] },
  /**
   * Stains `scale` model units across on their body as bound. `cover` is stained at full effect, with a `rim`,
   * lesions `deep` within and `pits` of them, each a `texel` across. `show` is how much skin shows through
   */
  rot: {
    texel: 0.012,
    scale: 0.2,
    cover: 0.32,
    rim: 0.05,
    deep: 0.3,
    pits: 0.12,
    drain: 0.6,
    show: 0.6,
    mould: [0.5, 0.48, 0.22],
    bruise: [0.34, 0.2, 0.24],
    rimColor: [0.12, 0.08, 0.03],
    deepColor: [0.04, 0.025, 0.012],
  },
} as const;

/** scp-610's nerves: a nervous system drawn in the skin's layout (`/fx/nerves.svg`), spreading from the spine over their skin */
export const nervesConfig = {
  /** Model units from the spine the last of them shows at, at full effect, and how ragged its spread is */
  reach: 0.8,
  ragged: 0.25,
  sheath: [0.32, 0.02, 0.05],
  core: [0.92, 0.16, 0.2],
  /** Muscle under the limbs' nerves, drawn with a green over 0.25: its body, and its striations over 0.45 */
  flesh: [
    [0.66, 0.24, 0.27],
    [0.86, 0.5, 0.46],
  ],
} as const;

/** A right palm laid on the face of one sat or lying — see `npc-touch-face` */
export const touchFaceConfig = {
  /** Metres from its spot beside their seat or bed it may stand */
  besideSlack: 0.3,
  /** Metres their face is over its feet, scaled with it, below which it stoops `attack_touch_low`, else `attack_touch_mid`, else stands */
  lowBelow: 0.85,
  midBelow: 1.3,
  /** Seconds it turns to them */
  turnSecs: 0.3,
  /** Seconds into the clip the palm meets their face, and it lets go */
  touchSecs: 0.8,
  letGoSecs: 2.1,
  /** Seconds into the clip the palm is laid on, and taken off */
  palmOn: [0.45, 1.8],
  /** Seconds the palm eases on or off */
  palmSecs: 0.3,
  /** Metres the palm stands off their face */
  palmGap: 0.02,
  /** Where on their cheek it lays it: shares of their head's height, and of the way from its middle to its front */
  cheek: { up: 0.4, forward: 0.6 },
  /** Metres its elbow goes out past the side of their head, and down */
  elbow: { out: 0.5, down: 0.3 },
  /** It slides in at `speed` m/s, at most `most` metres, till their cheek is within `share` of its arm's length */
  closeIn: { share: 0.8, speed: 0.6, most: 0.2 },
  /** Metres from its feet to their cheek, along the floor and scaled with it, beyond which it cannot reach their face */
  reach: 0.85,
} as const;

/** A lying clip's timings that drops them off a bed — see `pullConfig.ways` */
const dropOff = { edgeSecs: 0.45, sitSecs: 0.75, landSecs: 0.85, slide: false, edgeIn: 0.25 } as const;

/** An attacker pulling someone sat or lying off onto the floor, stumbling to their feet — see `pullOff` */
export const pullConfig = {
  /** Metres high a bed is high, e.g. a top bunk: it reaches up for them, and they land deeper */
  highBed: 0.8,
  /** Metres up, scaled with it, its stoop passes. Something over them there, e.g. a top bunk, has it crouch (`attack_yank_low`) */
  lowSpan: [0.9, 1.7],
  /** Metres at least from a seat it stands, so its lean misses their head */
  sitReach: 0.8,
  /** Metres from one standing it stands, so its hands reach their arm hanging at their side */
  standReach: 0.55,
  /** Metres one standing is pulled unless told, as far as the navmesh lets them */
  by: 0.7,
  /** Metres within which it strafes to where it pulls from, facing them, rather than turning round and back */
  strafeWithin: 1.5,
  /**
   * Metres at most to the navmesh: `across` from their chest beside their bed, else that side is not clear.
   * `end` from their hips past their feet. `along` towards their feet, when neither those nor its end is clear
   */
  reach: { across: 1.2, along: 1, end: 2 },
  /** Metres short of where it stands to pull them it may stop, else it is out of reach, e.g. sent elsewhere */
  standSlack: 0.35,
  /** Metres more than both radii it steps back as it pulls them, from where they land, so the crowd need not part them */
  backGap: 0.05,
  /** Metres further off it stands on the side of their free arm, which flails, when no room on their held arm's */
  freeArmGap: 0.3,
  /** Seconds into `attack_yank` it takes hold, and seconds they are pulled over, sat */
  grabSecs: 0.4,
  pullSecs: 0.35,
  /** Metres high the bed `attack_pulled_off_victim` takes them off is, and seconds they then blend into standing */
  bedHeight: 0.5,
  standSecs: 0.5,
  /** Seconds they are rolled onto their side as it takes hold */
  rollSecs: 0.3,
  /**
   * Per lying clip, seconds into it they reach the bed's edge, `edgeIn` short of where they land, sit on it, and land.
   * A `slide` lowers them eased, else they drop. Off its end, their hips lead, else their chest
   */
  ways: {
    attack_pulled_off: dropOff,
    attack_pulled_off_smooth: dropOff,
    attack_pulled_off_high: dropOff,
    attack_pulled_off_slip: { ...dropOff, sitSecs: 1, landSecs: 1.45, slide: true },
    attack_pulled_off_end: { edgeSecs: 0.55, sitSecs: 0.85, landSecs: 1.1, slide: false, edgeIn: 0.4 },
  },
} as const;

/** An attacker's hands on another's arm or ankles, e.g. pulling them off a bed — see `tickGrasp` */
/** Pulling someone sat off their seat by both shoulders — see `npc-pull.ts` */
export const shoulderConfig = {
  /** Degrees off their facing within which it pulls from in front, or from behind */
  frontDeg: 45,
  /** Degrees off side-on within which it pulls from the side: elsewhere it is unproven, so not tried */
  sideDeg: 20,
  /** Share of an upper arm below its top that each hand holds */
  downShare: 0.22,
  /** Share of its arm's length its hands keep in hand when it chooses where to stand */
  reachSlack: 0.08,
  /** Metres more its clip's lean reaches at the hold, from in front or behind, and its far hand from the side */
  leanReach: { front: 0.05, side: 0.2 },
  /** From the side, metres out, ahead and up its far elbow leans, so that forearm passes in front of their chest */
  farElbow: { out: 0.3, ahead: 0.15, up: 0.05 },
  /** Metres at least between its head and theirs */
  headGap: 0.24,
  /** Metres at most it stands from their shoulders, and the step it searches by */
  standMax: 1.2,
  standStep: 0.02,
  /** Metres at most it steps off the navmesh to reach them */
  offMesh: 0.3,
  /** From the side, degrees it faces past them, its chest turned back by its clip */
  sideFaceDeg: 27,
  /** From the side, metres it stands towards their front, so its far arm crosses in front of their chest */
  sideShift: 0.32,
  /** From the side, metres forward of their far shoulder's middle its far hand holds, scaled with them */
  farFront: 0.07,
  /** From the side, share of their far upper arm below its top its far hand holds: lower, so that forearm misses their chin */
  farDown: 0.55,
  /** From the side, radians their head tips back whilst held, so its far forearm misses their jaw */
  headTilt: 0.35,
  /**
   * From the side, metres they slide off their seat still sat, forward with it beside them, else `slide` towards it.
   * Then metres past where it stood it draws them as they stand. Seconds each takes, as its clip does from its hold.
   * With their seat's outline known, they slide till `slideClear` past its edge, scaled with them, its seconds stretched to suit
   */
  side: { forward: 0.3, slide: 0.35, past: 0.1, secs: [0.25, 0.3], slideClear: 0.15 },
} as const;

/** Sat with no proven hold, thrown off their seat, else pulled and faded off it — see `npc-throw`. Metres at usual size */
export const throwConfig = {
  /** Its clips: shoved off their back or a side (their right shoulder, else the mirror), pulled off their back, or faded */
  clips: {
    shove: { back: "attack_throw_back", side: "attack_throw_side", sideMirror: "attack_throw_side_mirror" },
    pull: "attack_pull_seated_back",
    /** Pulled to its left as they fade, else its mirror to its right */
    fade: "attack_pull_for_seated_fade",
    fadeRight: "attack_pull_for_seated_fade_mirror",
  },
  /** Seconds into its clip they are thrown, or fade */
  throwAt: 0.35,
  pullAt: 0.55,
  /** Metres it stands from their centre as its clip was keyed, shoving opposite the way they fall: before them, else beside them */
  throwGap: { back: 0.82, side: 0.98 },
  /** Metres it stands behind them pulling, as its clip was keyed */
  pullGap: 0.82,
  /** Metres its pull's clip steps it clear of where they land, in its own frame: to its right, and back. Radians it turns, to its left */
  pullStep: { x: 0.68, z: 0, turn: Math.PI / 3 },
  /** Metres a pull's stand may be off where its clip was keyed, so its hands meet them */
  pullSlack: 0.05,
  /** Metres its pull's hands reach ahead, and from their centre to their near side: front-on, and side-on at the shoulder */
  pullReach: 0.72,
  pullBody: { front: 0.1, side: 0.28 },
  /** Where they appear, facing it: metres ahead of it and aside, nearest the pull's end first */
  fadeAhead: [0.6, 0.45, 0.3],
  fadeAside: [0.3, 0.45, 0.6],
  /** Seconds its clip reaches before its hands land, over which it glides in: thrown, else pulled */
  reachSecs: { throw: 0.3, fade: 0.35 },
  /** Seconds it eases back onto the navmesh, and metres short of its walk it may stop */
  glideSecs: 0.25,
  walkSlack: 0.35,
} as const;

export const graspConfig = {
  /** Seconds its hands take to reach them, and let go */
  secs: 0.3,
  /** Metres out and down its elbows bend, so neither crosses it */
  elbowOut: 0.3,
  elbowDown: 0.2,
  /** Metres before it, and out to its own side, each hand holds at least: never folded into its body */
  ahead: 0.3,
  side: 0.1,
} as const;

/** One walking after another, knowing where they are (`act … follow:`) — see `npc-follow` */
export const followConfig = {
  /** Metres off, with a clear line, at which they stop and wait, facing them */
  gap: 1.2,
  /** Metres further off they must get before the follower sets off again */
  resumeBy: 0.5,
  /** Metres the target must move from the walk's target, and seconds between, before it is re-aimed */
  reaimBy: 0.4,
  reaimSecs: 0.25,
  /** Seconds before a blocked walk is tried again */
  retrySecs: 0.5,
} as const;

/**
 * A skin's parts: each one's base and overlay as `[x, y, width, height]` of its 64px layout, `all` the whole.
 * Each skin is a layer of the texture array, so a part is the same in each — see `npc.remapSkin`
 */
export const skinParts = {
  all: { base: [0, 0, 64, 64], overlay: null },
  head: { base: [0, 0, 32, 16], overlay: [32, 0, 32, 16] },
  face: { base: [8, 8, 8, 8], overlay: [40, 8, 8, 8] },
  body: { base: [16, 16, 24, 16], overlay: [16, 32, 24, 16] },
  rightArm: { base: [40, 16, 16, 16], overlay: [40, 32, 16, 16] },
  leftArm: { base: [32, 48, 16, 16], overlay: [48, 48, 16, 16] },
  rightLeg: { base: [0, 16, 16, 16], overlay: [0, 32, 16, 16] },
  leftLeg: { base: [16, 48, 16, 16], overlay: [0, 48, 16, 16] },
} as const;

/** Parts named together in a skin remap */
export const skinPartGroups = { arms: ["rightArm", "leftArm"], legs: ["rightLeg", "leftLeg"] } as const;

export type SkinPart = keyof typeof skinParts;
export type SkinLayer = "base" | "overlay";

/** The most skin patches an npc shows at once: a part's layer each */
export const maxSkinPatches = 16;

/** Ghost and static: a shot passes through them, as they become a stipple or a dot screen — see `NpcGhost` */
export const ghostConfig = {
  /** How much of either look their body takes, over `inSecs` as the shot locks on, which waits till then */
  amount: 1,
  /** A ghost's share of screen pixels dropped, at most */
  stipple: 0.5,
  inSecs: 0.2,
  /** The dots: radians the grid turns, per pixel so higher is smaller, as `dotScreen` in `extra-fx`, and how bright they read the body */
  dots: { angle: Math.PI / 2, scale: 4.9, gain: 1.6 },
  /** Seconds they stay so once it lands, else after it locked on, then come back over `outSecs` */
  holdSecs: 0.4,
  missSecs: 1.5,
  outSecs: 0.5,
};

/** Armour: struck, the shot glances off the face it met, in a spray of sparks — see `NpcArmour` */
export const armourConfig = {
  color: "#8fe6ff",
  /** The shot glancing off: metres a second, metres long and wide, seconds, and how white */
  ricochet: { speed: 9, length: 0.45, width: 0.03, life: 0.25, white: 0.6 },
  /** Sparks round it: how many, radians off it at most, metres a second, metres long and wide, seconds */
  sparks: { count: 10, spread: 0.9, speed: [1.5, 3.5] as [number, number], length: 0.05, width: 0.012, life: 0.35 },
  /** A wounded robot's sparks: fewer, with no ricochet */
  spark: { count: 5, spread: 0.7 },
  /** How fast a streak slows, and how bright it is */
  drag: 6,
  bright: 0.9,
};

/** Seconds a pain clip takes to go limp into pacified: it ends stood, not slumped */
export const pacifyFadeSecs = 0.8;

/**
 * Cross-fade seconds `fadeSecs[src][dst]`, from one animation clip into another.
 * A missing destination falls back to @see {defaultFadeSecs}.
 */
export const fadeSecs: Record<
  keyof typeof fromAnimationClipKey,
  Partial<Record<keyof typeof fromAnimationClipKey, number>>
> = {
  attack_claw: {},
  attack_engulf: {},
  attack_engulf_victim: {},
  attack_grab_turn: {},
  attack_grab_turn_victim: {},
  attack_grab_turn_mirror: {},
  attack_grab_turn_mirror_victim: {},
  attack_mask: {},
  attack_mask_victim: {},
  attack_maul: {},
  attack_maul_victim: {},
  attack_shove: {},
  attack_slash: {},
  attack_yank: {},
  attack_yank_low: {},
  attack_yank_shoulders: {},
  attack_yank_shoulders_side: {},
  attack_yank_shoulders_side_mirror: {},
  attack_yank_up: {},
  attack_pull_for_seated_fade: {},
  attack_throw_back: {},
  attack_throw_side: {},
  attack_throw_side_mirror: {},
  attack_pull_seated_back: {},
  attack_pull_for_seated_fade_mirror: {},
  attack_pulled_off_victim: {},
  attack_pulled_off_right_victim: {},
  attack_pulled_off_high_victim: {},
  attack_pulled_off_high_right_victim: {},
  attack_pulled_off_smooth_victim: {},
  attack_pulled_off_smooth_right_victim: {},
  attack_pulled_off_slip_victim: {},
  attack_pulled_off_slip_right_victim: {},
  attack_pulled_off_end_victim: {},
  attack_pulled_resist_mirror_victim: {},
  attack_pulled_resist_victim: {},
  attack_touch: {},
  attack_touch_left: {},
  attack_touch_low: {},
  attack_touch_low_left: {},
  attack_touch_mid: {},
  attack_touch_mid_left: {},
  attack_touch_victim: {},
  attack_haul: {},
  attack_haul_victim: {},
  attack_haul_grab: {},
  attack_haul_grab_victim: {},
  attack_fall_back_victim: {},
  attack_brace_back_victim: {},
  attack_brace_forward_victim: {},
  attack_brace_left_victim: {},
  attack_brace_right_victim: {},
  attack_stumble_back_victim: {},
  attack_stumble_forward_victim: {},
  attack_stumble_left_victim: {},
  attack_stumble_right_victim: {},
  attack_stumble_back_loop_victim: {},
  attack_stumble_forward_loop_victim: {},
  attack_stumble_left_loop_victim: {},
  attack_stumble_right_loop_victim: {},
  backwards: { crouch_half_backwards: halfCrouchFadeSecs },
  bot_breathe: {},
  bot_run: {},
  bot_walk: {},
  brain_dead_backwards: {},
  brain_dead_breathe: {},
  brain_dead_strafe_left: {},
  brain_dead_strafe_right: {},
  brain_dead_walk: {},
  breathe: { shuffle: 0.15, shuffle_step: 0.2, crouch_half: halfCrouchFadeSecs },
  breathe_deep: {},
  breathe_shift: {},
  breathe_shift_left: {},
  burning_flail: {},
  check_wrist: {},
  collapse: { collapsed: 0 },
  collapsed: {},
  collapsed_drag: {},
  crawl_low: { crawl_low_up: 0 },
  crawl_low_backwards: {},
  crawl_low_dead: { crawl_low: 0.5 },
  crawl_low_down: { crawl_low: 0 },
  crawl_low_pacified: { crawl_low: 0.5 },
  crawl_low_strafe_left: {},
  crawl_low_strafe_right: {},
  crawl_low_up: { crouch_cover: 0 },
  crawl_low_walk: {},
  crouch: {},
  crouch_backwards: {},
  crouch_cover: { breathe: fullCrouchRiseSecs },
  crouch_half: { breathe: halfCrouchFadeSecs },
  crouch_half_backwards: { backwards: halfCrouchFadeSecs },
  crouch_half_run: { crouch_half_stride: 0.25, walk: halfCrouchFadeSecs, run: halfCrouchFadeSecs },
  crouch_half_strafe_left: {},
  crouch_half_strafe_right: {},
  crouch_half_stride: { walk: halfCrouchFadeSecs, crouch_half_run: 0.25 },
  crouch_half_stride_backwards: { backwards: halfCrouchFadeSecs },
  crouch_half_walk: { walk: halfCrouchFadeSecs },
  crouch_left: {},
  crouch_strafe_left: {},
  crouch_strafe_right: {},
  crouch_walk: {},
  die_back: {},
  die_back_mirror: {},
  die_brain_dead: {},
  die_brain_dead_mirror: {},
  die_forward: {},
  die_forward_mirror: {},
  die_side: {},
  die_side_mirror: {},
  die_back_tucked: {},
  die_back_tucked_mirror: {},
  die_forward_tucked: {},
  die_forward_tucked_mirror: {},
  die_side_tucked: {},
  die_side_tucked_mirror: {},
  die_collapse: {},
  drop: {},
  drop_left: {},
  duck: {},
  get_up_back: {},
  get_up_back_mirror: {},
  get_up_forward: {},
  get_up_forward_mirror: {},
  get_up_side: {},
  get_up_side_mirror: {},
  idle: { shuffle: 0.15, shuffle_step: 0.2 },
  infected_claw: {},
  lean_wall: { walk: 0.4 },
  lie: { lie_left: 0.5, lie_right: 0.5 },
  lie_left: { lie: 0.5, lie_right: 0.6 },
  lie_pacified: {},
  lie_scoot_back: {},
  lie_scoot_side: {},
  lie_scoot_side_mirror: {},
  lie_pain_head: {},
  lie_pain_high: { lie_pacified: pacifyFadeSecs },
  lie_pain_low: { lie_pacified: pacifyFadeSecs },
  lie_right: { lie: 0.5, lie_left: 0.6 },
  lie_stretch: {},
  pacified: {},
  pain_arm_left: { pacified: pacifyFadeSecs },
  pain_arm_right: { pacified: pacifyFadeSecs },
  pain_head: {},
  pain_high: { collapsed: pacifyFadeSecs, pacified: pacifyFadeSecs },
  pain_leg_left: { pacified: pacifyFadeSecs },
  pain_leg_right: { pacified: pacifyFadeSecs },
  pick_up: {},
  pick_up_left: {},
  point: {},
  point_avoid: {},
  psi: {},
  robot_die_back: {},
  robot_die_back_mirror: {},
  robot_die_forward: {},
  robot_die_forward_mirror: {},
  robot_get_up_back: {},
  robot_get_up_back_mirror: {},
  robot_get_up_forward: {},
  robot_get_up_forward_mirror: {},
  reload_long: {},
  reload_pistol: {},
  rub_chin: {},
  run: { shuffle: 0.15, walk: 0.25 },
  run_ahead: { shuffle: 0.15, walk: 0.25 },
  run_backwards: {},
  run_strafe_left: {},
  run_strafe_right: {},
  scp_017_breathe: {},
  scp_017_lie: {},
  scp_017_sit: {},
  scp_017_walk: {},
  scp_035_breathe: {},
  scp_035_walk: {},
  scp_049_breathe: {},
  scp_049_walk: {},
  scp_049_2a_backwards: {},
  scp_049_2a_breathe: {},
  scp_049_2a_strafe_left: {},
  scp_049_2a_strafe_right: {},
  scp_049_2a_walk: {},
  scp_049_2b_backwards: {},
  scp_049_2b_breathe: {},
  scp_049_2b_strafe_left: {},
  scp_049_2b_strafe_right: {},
  scp_049_2b_walk: {},
  scp_096_backwards: {},
  scp_096_breathe: {},
  scp_096_breathe_avoid: {},
  scp_096_rage_breathe: {},
  scp_096_rage_run: {},
  scp_096_run: {},
  scp_096_scream: {},
  scp_096_shuffle: {},
  scp_096_strafe_left: {},
  scp_096_strafe_right: {},
  scp_096_walk: {},
  scp_1000_breathe: {},
  scp_1000_breathe_avoid: {},
  scp_1000_transmit: {},
  scp_1000_transmit_victim: {},
  scp_1000_walk: {},
  scp_106_backwards: {},
  scp_106_breathe: {},
  scp_106_breathe_avoid: {},
  scp_106_strafe_left: {},
  scp_106_strafe_right: {},
  scp_106_walk: {},
  scp_1471_breathe: {},
  scp_1471_breathe_avoid: {},
  scp_1471_walk: {},
  scp_173_breathe: {},
  scp_173_snap: {},
  scp_173_snap_victim: {},
  scp_457_breathe: {},
  scp_457_grab: {},
  scp_457_grab_victim: {},
  scp_457_walk: {},
  scp_650_loom: {},
  scp_610_breathe: {},
  scp_610_infect: {},
  scp_610_infect_victim: {},
  scp_610_run: {},
  scp_610_walk: {},
  scp_682_breathe: {},
  scp_682_transmit: {},
  scp_682_transmit_victim: {},
  scp_682_walk: {},
  shower: {},
  shrug: {},
  // brief, so it must fade quickly to be seen at all
  shuffle: { breathe: 0.15, idle: 0.15 },
  /** Slower to rest than to start, so the legs settle out of their last step */
  shuffle_step: { breathe: 0.4, idle: 0.4 },
  shuffle_step_back: {},
  shuffle_step_left: {},
  shuffle_step_right: {},
  sit: {},
  sit_lean_forward: {},
  sit_pacified: {},
  sit_pain_head: {},
  sit_pain_high: { sit_pacified: pacifyFadeSecs },
  sit_pain_low: { sit_pacified: pacifyFadeSecs },
  sit_reach: {},
  sit_rub_chin: {},
  sit_shrug: {},
  sit_scared: {},
  scared: {},
  sit_die_back: {},
  sit_die_back_mirror: {},
  sit_die_forward: {},
  sit_die_forward_mirror: {},
  sit_die_side: {},
  sit_die_side_mirror: {},
  robot_sit_die_side: {},
  robot_sit_die_side_mirror: {},
  robot_sit_die_back: {},
  robot_sit_die_back_mirror: {},
  robot_sit_die_forward: {},
  robot_sit_die_forward_mirror: {},
  robot_sit_pacified: {},
  sit_spring_off: { crouch_half: 0.1 },
  sit_spring_up: { breathe: 0.1 },
  sit_toilet: {},
  sit_toilet_upright: {},
  squeeze_left: {},
  squeeze_right: {},
  strafe_left: {},
  strafe_right: {},
  talk_left: {},
  phaser_aim: { shuffle: 0.15 },
  phaser_aim_avoid: {},
  phaser_aim_avoid_out: {},
  phaser_aim_tuck: {},
  phaser_aim_draw_in: {},
  phaser_holster: {},
  phaser_holster_crouch: {},
  walk: { shuffle: 0.15, run: 0.25, run_ahead: 0.25, crouch_half_walk: halfCrouchFadeSecs },
  wash_hands: {},
};

/** How an npc breathes: the player's is adjusted in their bubble, persisted — see `docs/npc-breath.md` */
export type BreathTune = {
  /** Breaths a minute */
  rate: number;
  /** The share of a breath spent breathing in */
  inhale: number;
  /** Metres their lungs swell at the top of a breath */
  reach: number;
  /** How bright their lungs and diaphragm are */
  glow: number;
};

export const defaultBreathTune: BreathTune = { rate: 14, inhale: 0.4, reach: 0.035, glow: 0.6 };

/** Lengths are the model's own units, in the chest bone's frame: forward is `-z` */
export const breathConfig = {
  /** How hard the lungs recoil breathing out: higher empties them sooner, leaving a longer pause */
  recoil: 6,
  /** Seconds breathing takes to come on, or to settle once off */
  easeSecs: 1,
  lung: {
    color: "#ff4d4d",
    /** Each lung's centre, the left's mirrored, and its radii with their lungs empty */
    centre: [0.1, 0.02, 0],
    radii: [0.07, 0.105, 0.08],
    /** How much of a lung shows face-on: the rest gathers at its silhouette, by `rimPower` */
    faceOn: 0.25,
    rimPower: 1.5,
    /** How bright they are empty, as a share of full */
    empty: 0.45,
  },
  diaphragm: {
    color: "#ff9aa8",
    /** The height of its rim, how far its dome rises above that, and its radii */
    y: -0.115,
    dome: 0.07,
    radii: [0.19, 0.115],
    /** How far its crown drops at the top of a breath, per `reach` */
    travel: 1.5,
    /** How bright it is at rest, as a share of contracting */
    rest: 0.3,
  },
  /**
   * Looked down on, the ghost lies over their head, so it goes faint. `fade` is from and to, as the cosine
   * between the way they are looked at and the way their chest stands: `0` is straight on, and full
   */
  above: { fade: [0.2, 0.6], left: 0.15 },
  /** Metres nearer the eye its depth is drawn, so it shows through their own body yet not a wall */
  depthBias: 0.4,
};

/** What an npc may be posed as — see jsh `pose` */
export type PoseKey = keyof typeof poseConfig.poses;

/** An arm's clip, and the one drawn in to whilst someone is near: `null` for none */
type PoseClips = { upper: keyof typeof fromAnimationClipKey; avoid: null | keyof typeof fromAnimationClipKey };

/** A pose of one arm. `sit` and `lie` override its clips for those postures */
export type PoseEntry = PoseClips & { side: "left" | "right"; sit?: PoseClips; lie?: PoseClips };

/**
 * jsh `pose` and `aim`: each one's upper clip, its arm, and the one drawn in to whilst someone or a wall is in its way.
 * A right arm's pose also points at whom it is `at`. `aim` is the phaser's, also read by `Guns`
 */
export const poseConfig = {
  poses: {
    /** `phaser_aim_avoid_out` holds the forearm out from the body, so the gun clears the upper arm */
    aim: { upper: "phaser_aim", avoid: "phaser_aim_avoid_out", side: "right" },
    point: { upper: "point", avoid: "point_avoid", side: "right" },
    check_wrist: { upper: "check_wrist", avoid: null, side: "right" },
    talk_left: { upper: "talk_left", avoid: null, side: "left" },
  },
  /** Metres an arm reaches from its shoulder to the fist */
  reach: 0.6,
  /** Metres from the arm within which someone's middle or head draws it in: a crouch leans the head out */
  bodyNear: 0.3,
  /** Metres an arm put out, with its hand and a held gun, clears whoever is below its line by */
  bodyUnder: 0.17,
  /** Metres further off someone must be before an arm they drew in comes out: an idle's sway never toggles it */
  clearM: 0.1,
  /** Radians a second at most a raised phaser lets its aim turn them */
  aimTurnRad: 5,
  /** Radians a second at most they turn whilst drawing it in. Slower, so the gun is in before it reaches a wall */
  drawTurnRad: 2,
  /** Metres a gun in hand reaches past the fist, so a right arm holding one draws in further off */
  gunNear: 0.18,
  /** Metres of navmesh along the arm within which a wall draws it in: its reach less the navmesh's 0.25m short of walls */
  wallNear: 0.4,
  /** Seconds they stay drawn in at least, and take to draw in */
  holdSecs: 0.5,
  drawInSecs: 0.15,
  /** Seconds the arm takes to come onto whom they pose `at`, from the fist's end in the right forearm's frame */
  aimSecs: 0.3,
  aimFrom: [0, -0.37, 0],
} as const;

/** The frames a blink and a shifty look step through, by name in `eyeFrames` — see `docs/skin-slices.md` */
export const eyesConfig = {
  blink: { frames: ["half", "shut", "half"], frameSecs: 0.05, gapSecs: 0.2 },
  shifty: { frames: ["left", "right"], frameSecs: 0.6 },
  /** The face front, as fractions of a skin */
  face: { x: 32 / 256, y: 32 / 256, size: 32 / 256 },
} as const;

/**
 * Stood still after a gait, their feet stay roughly where they stopped — see `npc-stance`. `on: false`
 * for none of it. Lengths are in the model's own metres.
 * - `maxOff`: the furthest a foot is held from where the standing pose has it.
 * - `keep`, `maxSplit`: the share kept of how far apart the feet were, and the most.
 * - `minOff`: feet nearer the pose's places than this are not held at all.
 * - `maxShift`: the furthest the hips move to stand over the feet. `maxLean`: the slant left to the legs.
 * - `level`: ankles within this of one another count as both down, and the one ahead is the planted one.
 */
export const stanceConfig = {
  on: true,
  keep: 0.6,
  maxSplit: 0.24,
  maxOff: 0.2,
  minOff: 0.01,
  maxShift: 0.08,
  maxLean: 0.04,
  level: 0.02,
  fadeSecs: 0.45,
};

/** Metres a cycle of each directional gait covers — measured off the planted foot, `npcScale` included. Crouched, as keyed */
export const gaitStride = {
  walk: 0.84,
  strafe_right: 0.41,
  backwards: 0.7,
  strafe_left: 0.41,
  crouch_walk: 0.4,
  crouch_strafe_right: 0.25,
  crouch_backwards: 0.4,
  crouch_strafe_left: 0.25,
  crouch_half_walk: 0.3,
  crouch_half_strafe_right: 0.25,
  crouch_half_backwards: 0.3,
  crouch_half_strafe_left: 0.25,
  crouch_half_stride: 0.55,
  crouch_half_stride_backwards: 0.55,
  crouch_half_run: 0.55,
  crawl_low_walk: 0.256,
  crawl_low_backwards: 0.256,
  crawl_low_strafe_right: 0.128,
  crawl_low_strafe_left: 0.128,
  run: 2.23,
  run_ahead: 1.72,
  run_strafe_right: 0.8,
  run_backwards: 1,
  run_strafe_left: 0.8,
  shuffle_step: 0.12,
  shuffle_step_right: 0.12,
  shuffle_step_back: 0.12,
  shuffle_step_left: 0.12,
};
/** Metres per second strafing each way, blended as the gaits are — see `w.e.move`'s `strafe`. Crouched, any move */
export const strafeSpeed = {
  walk: 1.2,
  strafe_right: 0.73,
  backwards: 1,
  strafe_left: 0.73,
  crouch_walk: 0.5,
  crouch_strafe_right: 0.3,
  crouch_backwards: 0.4,
  crouch_strafe_left: 0.3,
  /** On their belly, slowest of all */
  crawl_low_walk: 0.25,
  crawl_low_strafe_right: 0.2,
  crawl_low_backwards: 0.25,
  crawl_low_strafe_left: 0.2,
  crouch_half_walk: 0.55,
  crouch_half_strafe_right: 0.45,
  crouch_half_backwards: 0.5,
  crouch_half_strafe_left: 0.45,
  /** Half crouched, long steps */
  crouch_half_stride: 0.75,
  crouch_half_stride_backwards: 0.6,
  /** Running, each way paced near a straight run's cadence. Ahead may differ from `maxSpeed.run` */
  run_ahead: 3,
  run_strafe_right: 1.7,
  run_backwards: 1.7,
  run_strafe_left: 1.7,
  /** A short move's, each way: the crowd slows it near the target, so it peaks far lower */
  shuffle_step: agentConfig.maxSpeed.shuffle,
  shuffle_step_right: agentConfig.maxSpeed.shuffle,
  shuffle_step_back: agentConfig.maxSpeed.shuffle,
  shuffle_step_left: agentConfig.maxSpeed.shuffle,
};
/** Seconds the directional gaits take to follow a change of heading — else a turnabout snaps */
export const strafeEaseSecs = 0.25;

/** What a stood idle adds to `breathe`, by chance or after a run: see `npc-idle`. Pairs are the least and most */
export const idleConfig = {
  /** Seconds these take to go once they do anything else */
  endSecs: 0.3,
  /** A glance: seconds between them and held, radians to a side and up or down, and the chance another follows at once */
  glance: { every: [4, 16], holdSecs: [0.6, 3], yaw: [0.15, 0.7], pitch: [-0.08, 0.1], again: 0.35, rate: 6 },
  /** Weight onto one hip, as `breathe_shift` has it at `at` seconds: between them and held, and to ease */
  shift: { every: [8, 30], holdSecs: [6, 20], easeSecs: 1.5, at: 3 },
  /** Breathing as if winded, by chance: between them, and growing so */
  deepen: { every: [20, 60], holdSecs: [4, 6] },
  /** Out of breath, `breathe_deep`: seconds of running to be fully so, to recover, and how much faster they then breathe */
  winded: { runSecs: 6, restSecs: 12, faster: 0.4 },
} as const;

/**
 * `lean_wall`: metres they look for a wall, and stand from it. They pass it over unless it is flat to `flatM` behind them.
 * Its clip reaches `reach` back, and their body slides `slideMax` at most to meet the wall, over `slideSecs`
 */
export const wallRestConfig = {
  within: 1.5,
  stand: 0.25,
  flatM: 0.03,
  reach: 0.235,
  slideMax: 0.15,
  slideSecs: 0.4,
} as const;

/**
 * A reload's clips by the hands its gun takes, and metres of room ahead each needs: nearer a wall, the muzzle stays up.
 * Then the left hand goes by `hand`: off the gun from `away` to `back`, and `at` these places in the right forearm's frame.
 * Times are shares of the reload
 */
export const reloadConfig = {
  clips: { 1: "reload_pistol", 2: "reload_long" },
  room: { 1: 0.55, 2: 0.75 },
  hand: {
    1: {
      ...{ away: 0.1, back: 0.36 },
      at: [
        [0.1, [0, -0.3, 0.1]],
        [0.3, [0, -0.3, 0.2]],
        [0.56, [0, -0.3, 0.2]],
        [0.63, [0, -0.3, 0.12]],
        [0.74, [-0.02, -0.36, -0.16]],
        [0.83, [-0.02, -0.27, -0.16]],
      ],
    },
    2: {
      ...{ away: 0.23, back: 0.42 },
      at: [
        [0.14, [-0.02, -0.34, 0.1]],
        [0.23, [-0.03, -0.34, 0.22]],
        [0.575, [-0.02, -0.34, 0.22]],
        [0.635, [-0.02, -0.34, 0.1]],
        [0.75, [-0.03, -0.55, -0.04]],
        [0.81, [-0.03, -0.45, -0.04]],
        [0.88, [-0.03, -0.55, -0.04]],
      ],
    },
  },
} as const;

/** A stoop under a lintel, added over any gait (`duck`, additive): seconds it takes to ease in or out */
export const duckConfig = { fadeSecs: 0.25 };

/** A lean from someone beside them (`squeeze_left`, additive): seconds to ease, and metres from their agent's edge to the other's middle */
export const squeezeConfig = { fadeSecs: 0.25, within: 0.4 };

/**
 * Off a seat: seconds a spring fades in, the most metres it goes, and radians a spring off turns at most.
 * Shot sat, pushed back past `frontCos` they stay sat instead — see `npc-spring-up`
 */
export const springConfig = {
  fadeSecs: 0.08,
  maxBy: 0.6,
  offTurn: 0.6,
  frontCos: -0.3,
};

/** A leaning skin's lean back (`tickLean`): the share of it whilst walking or running free. Attacking or holding someone, all of it */
export const uprightConfig = {
  moving: 0.35,
  /** Metres of floor ahead, times their height, under which a leaning skin draws up: its hunch would reach a wall or shut door */
  wallRoom: 0.45,
};

/** A walk drawn in by a wall square ahead (`tickWall`), else it puts their head and hands through */
export const wallLeanConfig = {
  /** Metres of navmesh ahead under which they draw in */
  room: 0.5,
  fadeSecs: 0.3,
  /** Radians turned back from the rest pose, to reach 0.245m: the wall is 0.25m past the navmesh */
  back: { torso: (3 * Math.PI) / 180, arms: (7 * Math.PI) / 180 },
};

/** One collapsed scoots back-first (`collapsed_drag`): metres a cycle covers, and metres per second */
export const dragConfig = { stride: 0.25, speed: 0.25 } as const;

/** A shove (`act … shove:`), and the stumble or fall it causes — see `docs/scp-attacks.md` */
export const shoveConfig = {
  /** Metres between the two agents' edges as the attacker shoves */
  reachGap: 0.25,
  /** Metres beyond its reach the attacker may stand and still shove: a crowd keeps bodies apart, so it may stop short */
  reachSlack: 0.25,
  /** Seconds into `attack_shove` its hands land */
  hitSecs: 0.45,
  /** Metres between their middles as `attack_shove`'s hands meet a chest, as authored. Scaled by the attacker's `widthScale` */
  contactAt: 0.55,
  /** Seconds the victim's jolt shows before they stumble */
  joltSecs: 0.25,
  /** Metres a shove stumbles them, unless a wall or someone stops it sooner */
  stumbleBy: 1,
  /** Metres short of a portal's edge a shove into it may stop, and still they fall through. Into one, how far through the stumble they fall */
  intoSlack: 0.5,
  intoFallAt: 0.8,
  /** Metres a statue slides, shoved: heavy, it barely moves */
  statueBy: 0.15,
  /** Metres a shove's victim stumbles at least, walls allowing: whom they meet is knocked on as far as it takes */
  leastBy: 0.5,
  /** Metres a second a `stumbleBy` stumble sets off at, braking to rest at its end. Braking evenly, a shorter one is slower */
  stumbleSpeed: 1.6,
  /** Crouched, lower and steadier, they stumble this share as far, at `crouchedSpeed`, in their crouch's gait */
  crouchedKeep: 0.6,
  crouchedSpeed: 0.9,
  /** Seconds a stumble's end fades into their rest pose */
  recoverSecs: 0.25,
  /** Metres of room behind them a contact's flinch needs in full: less, and it is less, so it never leans them through a wall */
  flinchRoom: 0.4,
  /** Metres short of a wall a stumble stops, beyond the navmesh's own outset: its clips lean the way they are pushed */
  wallLean: 0.25,
  /** Metres of room under which a stood victim braces in place, rather than stumbles */
  braceUnder: 0.15,
  /** Metres each way's stumble loop covers a cycle, which paces it: its planted feet's sweep */
  stumbleStride: { forward: 0.64, back: 0.55, left: 0.35, right: 0.35 },
  /** Radians off a stumble's line within which the bodies meet: further off, it grazes past */
  meetRad: (40 * Math.PI) / 180,
  /** Metres short of whom they meet a stumble ends */
  contactGap: 0.05,
  /** Metres whom the shoved meet stumble on, as the bodies meet: further only to make `leastBy` */
  knockOnBy: 0.4,
  /** How far through its stumble a deck or a `kill` falls, still moving */
  fallAt: 0.5,
  /** A deck or a `kill`: metres it stumbles them unless told, and how many times faster, a harsher push */
  deckBy: 1.6,
  deckHard: 1.5,
} as const;

/** The frame a statue holds of an attacker's clip, never seen to move — see `npc.isStatue` */
export const statueFrames: Partial<Record<ClipKey, number>> = { attack_shove: shoveConfig.hitSecs };
