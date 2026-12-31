import { isScpClipPrefix } from "@npc-cli/media";
import type { UseStateRef } from "@npc-cli/util";
import { geomService } from "@npc-cli/util/geom-service";
import { keys, mapValues } from "@npc-cli/util/legacy/generic";
import type { buildGraph } from "@react-three/fiber";
import {
  createDefaultQueryFilter,
  createFindNearestPolyResult,
  type FindNearestPolyResult,
  findNearestPoly,
  getNodeByRef,
  moveAlongSurface,
  type NavMesh,
  type NodeRef,
  type QueryFilter,
  raycast,
  type Vec3,
} from "navcat";
import { crowd as crowdApi } from "navcat/blocks";
import type { mrt, uniform } from "three/tsl";
import * as THREE from "three/webgpu";
import { npcDims } from "../const.both";
import {
  agentConfig,
  crawlConfig,
  crowdConfig,
  decayConfig,
  defaultIdleAnimationClipKey,
  defaultNpcLabelColor,
  maxSkinPatches,
  npcConfig,
  npcFxKinds,
  npcLabelWeight,
  npcMaterialConfig,
  npcScale,
  otherNpcLabelColor,
  poseConfig,
  type SkinLayer,
  type SkinPart,
  skinPartGroups,
  skinParts,
} from "../const.npc";
import { type BodyShape, bodyShapeOf, fullBodyShape, skinSizeOf } from "../service/body-shape";
import { uprightClip } from "../service/clips";
import { setBodyShape } from "../service/geometry";
import { bodyPartPoint, bodyPartTop } from "../service/gun-beam";
import { helper } from "../service/helper";
import { type NpcMark, type NpcMarkLayer, npcMarkKeys, npcMarks } from "../service/npc-marks";
import { addBodyKeyUidRelation, npcToBodyKey } from "../service/physics-bijection";
import { decodeDoorAreaId, isDoorAreaId } from "../worker/nav-util";
import type { AnimationClipKey } from "./NPCs";
import { clipKeyOf, NpcAnimation } from "./npc-animation";
import { endCrawl } from "./npc-crawl";
import { isFxMapKind } from "./npc-fx-maps";
import { type NpcUniforms, setOverlayBackfaces } from "./npc-material";

/** A body on the floor: a capsule of `radius` about the segment `a` to `b` */
export type FloorBody = { a: Geom.VectJson; b: Geom.VectJson; radius: number };

export class Npc {
  key: string;
  /** for render cache bust */
  epochMs = 0;
  /** Their mesh's vertical scale, from their skin's `scale` and `height`: their agent unchanged */
  heightScale = 1;
  /** Their mesh's horizontal scale, from their skin's `scale`: at most `1`, so never wider than their agent */
  widthScale = 1;
  /** Their head's size, from their skin's `head` meta */
  headScale = 1;
  /** Their agent's radius: the usual, times their skin's `agentRadius`, so a big body keeps others off */
  agentRadius: number = npcDims.agentRadius;

  anim = new NpcAnimation(this);
  w: UseStateRef<import("./World").State>;
  /** Their look, held or timed, applied each tick — see `npc-look` */
  looking: null | import("./npc-look").NpcLook = null;

  agentId: string | null = null;
  /** Their crowd agent, set and cleared with `agentId` by `placeNpcAt` and `removeAgents` */
  agent: null | crowdApi.Agent = null;
  /** physics body */
  bodyUid: number;
  /** Object-picking id, which also indexes the label texture array. The UNIFORM is the state */
  pickIdUniform: THREE.UniformNode<"float", number>;
  /** navigation strategy */
  queryFilter!: QueryFilter;
  /** As `queryFilter`, but without the exemption for the node they stand on */
  strictQueryFilter!: QueryFilter;
  /** Passes a doorway only once its door has slid open, e.g. for whether their body would fit lying there */
  openDoorsFilter!: QueryFilter;

  bubbleOffset = new THREE.Vector3(0, 0, 0);
  geometry: THREE.BufferGeometry;
  graph: ReturnType<typeof buildGraph>;
  group: THREE.Group | null = null;
  material: THREE.MeshStandardNodeMaterial;
  /** npc outlines only i.e. `npcMask` output */
  maskMrt: ReturnType<typeof mrt>;
  /** synced with crowd agent */
  position: THREE.Vector3;
  rotation: THREE.Euler;
  skinnedMesh: THREE.SkinnedMesh;

  colorScale: THREE.UniformNode<"float", number>;
  labelRectUniform: THREE.UniformNode<"vec4", THREE.Vector4>;
  labelYShiftUniform: THREE.UniformNode<"float", number>;
  /** Their label's offset across their model, e.g. over their body pulled off a bed — see `npc-attack` */
  labelXZUniform: THREE.UniformNode<"vec2", THREE.Vector2>;
  /** The shift their pose asks of their label, and the least world height it hangs at — see `setLabelYShift` */
  labelShift: undefined | number;
  labelFloor: null | number = null;
  /** Their label's glide to a new shift, `t` from `0` to `1`, whilst under way — see `easeLabel` */
  labelMove: null | { from: number; to: number; t: number; secs?: number } = null;
  /** Their marks' colours and textures — see `setMark` */
  markUniforms: NpcUniforms["markUniforms"];
  /** The opacity each mark eases to whilst they stand: `0` for none — see `tickMarks` */
  marks: Record<NpcMarkLayer, number> = { under: 0, over: 0 };
  /** `1` whilst they are lit up — see `setNpcLit` and the `lit` getter */
  npcLit: THREE.UniformNode<"float", number>;
  /** `1` draws their body as a dot screen, but not their label or outline — see `NpcGhost` */
  dotScreen: THREE.UniformNode<"float", number>;
  /** `1` drops a ghost's share of their screen pixels — see `NpcGhost` */
  stipple: THREE.UniformNode<"float", number>;
  /** Drops their body below this bind-pose height, e.g. engulfed from the feet up */
  rise: THREE.UniformNode<"float", number>;
  /** Never stipples their body below this bind-pose height, e.g. scp-017 darkening from the feet up */
  solid: THREE.UniformNode<"float", number>;
  /** `1` turns `rise` and `solid` round: above the height, from the head down */
  down: THREE.UniformNode<"float", number>;
  /** `1` if their border is light: their skin's `outlineLight` meta, or whom scp-017 engulfs */
  outlineLight: THREE.UniformNode<"float", number>;
  /** `1` in the player's room, eased — see `NpcAnimation.tickRoomLit` */
  roomLit: THREE.UniformNode<"float", number>;
  roomSlot: THREE.UniformNode<"float", number>;
  /** Their room is dark, so nothing of them is drawn — see `syncNpcRoomSlots` */
  hidden = false;
  /** skin selection */
  skinIndexUniform: ReturnType<typeof uniform<"float", number>>;
  /** Their skin patches' uniforms — see `remapSkin` */
  skinPatchCount: NpcUniforms["skinPatchCount"];
  skinPatchFrom: NpcUniforms["skinPatchFrom"];
  skinPatchRects: NpcUniforms["skinPatchRects"];
  /** Parts of other skins shown over theirs, in the order drawn — see `remapSkin` */
  skinPatches: SkinPatch[] = [];
  /** `1` to show the head overlay's sides from within too */
  overlayBackfaces: ReturnType<typeof uniform<"float", number>>;
  /** The slice their eyes show — see `NpcAnimation.tickEyes` */
  eyesUniform: THREE.UniformNode<"float", number>;
  /** Their effect, an index of `npcFxKinds`, how much shows, and how much skin burning dithers away — see `setFx`, `syncSkinFx` */
  fxKind: THREE.UniformNode<"float", number>;
  fxAmount: THREE.UniformNode<"float", number>;
  fxDitherSkin: THREE.UniformNode<"float", number>;
  fxOrigin: THREE.UniformNode<"vec3", THREE.Vector3>;

  doorKeys = {} as { [key: `g${number}d${number}`]: boolean };
  labelStyle: JshCli.NpcLabelStyle = { color: defaultNpcLabelColor, speaking: false };
  last: JshCli.NpcLast = {
    /** Seen blocking area in navmesh */
    blockingArea: -1,
    /** Target ground point */
    dst: { x: 0, y: 0 },
    /** Target room */
    dstGrId: null as Geomorph.GmRoomId | null,
    /** World time (seconds) when NPC last became idle */
    idleTime: 0,
    /** Look target, a point or a world angle */
    look: { x: 0, y: 0 },
    /** World time (seconds) when the current move started */
    moveTime: 0,
    /** Position (used in stuck detection)  */
    point: { x: 0, y: 0 },
    /** Game time `point` was taken */
    pointSecs: 0,
    /** Ground covered per second over the last `stuckWindow` of a move, which paces the gait */
    headway: Infinity,
    stuckAccum: 0,
    nearest: Infinity,
    nearestAccum: 0,
    overlapAccum: 0,
    overlapAt: null,
    /** Distance to `dst` when the current move started */
    targetDistance: 0,
    /** Non-null iff `dst` was unreachable at time of plan  */
    unreachableResult: null,
  };
  spawns = 0;
  /** Settles when their `fadeSpawn` under way ends, else `null` */
  fading: null | Promise<void> = null;
  /** Held where they stand, unlike `pinTo`'s target: nothing moves them, not even a shove. See `setHardPin` */
  hardPinned = false;
  /** Whether the crowd ignores them, and they it: neither is parted from the other, e.g. a phantom — see `setCrowdless` */
  crowdless = false;

  resolve = {
    fade: (_k: string): void => {},
    look: (_k: string): void => {},
    move: (_k: string): void => {},
    /** First spawn only */
    spawn: (_k: string): void => {},
  };
  reject = {
    spawn: rejectNoop,
    move: rejectNoop,
    scale: rejectNoop,
    look: rejectNoop,
    worker: rejectNoop,
  };

  /** Their skin's own clips in place of some, else `null` — see `syncSkinClips` */
  skinClips: null | Record<AnimationClipKey, THREE.AnimationClip> = null;
  /** Whose clips they play, e.g. disguised, else `null` for their own skin's — see `setClipsOf` */
  clipsFrom: null | string = null;
  /** Their skin's `muzzleAvoid` meta. `tuck` tucks a raised phaser by walls and draws it in for people, else it flips */
  muzzleAvoid: "flip" | "tuck" = "flip";
  /** Any far turn draws in their raised gun, else only one that meets a wall or someone. The player goes by `w.player.drawsInOnTurn` instead */
  drawsInOnTurn = true;
  /** Their skin's `maxWeapons` meta: how many guns they carry */
  maxWeapons = 1;
  /**
   * Their skin's lean, drawn up until `until`, which `NPCs`' `syncWallAhead` and jsh `dodgem` set. Else `null`.
   * `calm` and `drawn` are its idle's takes (`syncUprightIdle`), and `upright` the turn between them over any pose (`tickLean`)
   */
  leans: null | {
    calm: THREE.AnimationClip;
    drawn: THREE.AnimationClip;
    until: number;
    upright: THREE.AnimationClip;
  } = null;
  /** A corner their walk goes via, then on to their agent's old target (`on`). See `walkVia` */
  via: null | {
    /** Where they were as the bend began */
    from: Geom.VectJson;
    at: Geom.VectJson;
    next: Geom.VectJson;
    off: { at: Geom.VectJson; by: number };
    on: { ref: number; position: [number, number, number] };
  } = null;
  /** Their skin's `move=warp` meta: every move fades straight there in `warpSecs`, `0` a blink. Else `null`, they walk */
  warpSecs: null | number = null;
  /** Their skin's `ignoreHits` meta, e.g. `ignoreHits=hit,armour`: shot so, they play nothing */
  ignoreHits: ReadonlySet<JshCli.ShotOutcome> = new Set();
  /** Their skin's `cannotDo` meta, e.g. `cannotDo=sit,lie`: those doables throw `not doable` */
  cannotDo: ReadonlySet<string> = new Set();

  get clips() {
    return this.skinClips ?? this.w.npc.clips;
  }

  /** Their body on the floor: a capsule about `a` to `b`. Crawling these are its head end and tail end, else one point */
  get floorBody(): FloorBody {
    const [at, radius] = [this.point, this.agent?.radius ?? this.agentRadius];
    if (this.anim.crawling === false) return { a: at, b: at, radius };
    const [bx, bz] = [Math.sin(this.rotation.y), Math.cos(this.rotation.y)];
    const [ahead, behind] = [crawlConfig.headAhead - radius, this.crawlLength - crawlConfig.headAhead - radius];
    return {
      a: { x: at.x - bx * ahead, y: at.y - bz * ahead },
      b: { x: at.x + bx * behind, y: at.y + bz * behind },
      radius,
    };
  }

  /** A statue, never seen to move: one whose skin warps it, e.g. 173 — see `statueFrames` */
  get isStatue() {
    return this.warpSecs !== null;
  }

  /** Which layer of the label texture array is theirs: their pick id */
  get labelLayerIndex() {
    return this.pickIdUniform.value;
  }

  /** Whether they are lit up — the uniform IS the state, so there is nothing to keep in step */
  get lit() {
    return this.npcLit.value === 1;
  }

  /** The way their head faces, as a rotation about the vertical: not always their body's, e.g. sat and turned, or lain on a side */
  get lookY() {
    return this.anim.getLookY();
  }

  /** Metres their body reaches crawling: their skin's `crawlLength` meta, else `crawlConfig.length` */
  get crawlLength(): number {
    const length = this.w.npc.getSkinMeta(this.skinKey ?? "").crawlLength;
    return typeof length === "number" ? length : crawlConfig.length;
  }

  /** The decorKey of the doable they are at, else `null` */
  get doing(): null | string {
    return this.w.npc.npcToDoable[this.key] ?? null;
  }

  /** The navmesh poly under them, which the crowd keeps under their feet: `null` without an agent */
  get nodeRef(): null | NodeRef {
    return this.agent?.corridor.path[0] ?? null;
  }

  /** Their pick id, which `compactPickIds` renumbers. The uniform IS the state */
  get pickId() {
    return this.pickIdUniform.value;
  }

  get point() {
    return { x: this.position.x, y: this.position.z };
  }

  /** Whether their current clip has them stood, sat or lain */
  get posture() {
    return this.anim.posture;
  }

  /** The move's intent, not the gait on show: it picks the arrival radii */
  get running() {
    return this.anim.fast;
  }

  get skinIndex() {
    return this.skinIndexUniform.value;
  }

  /** The skin they wear, e.g. `medic-0`: `null` if their index has none */
  get skinKey() {
    return this.w.npc.getSkinKeyBySkinIndex(this.skinIndex);
  }

  constructor(w: UseStateRef<import("./World").State>, init: NpcInit) {
    this.w = w;

    // Object.assign(this, init);
    this.key = init.key;
    this.colorScale = init.colorScale;
    this.geometry = init.geometry;
    this.graph = init.graph;
    this.labelRectUniform = init.labelRectUniform;
    this.labelYShiftUniform = init.labelYShiftUniform;
    this.labelXZUniform = init.labelXZUniform;
    this.markUniforms = init.markUniforms;
    this.npcLit = init.npcLit;
    this.dotScreen = init.dotScreen;
    this.stipple = init.stipple;
    this.rise = init.rise;
    this.solid = init.solid;
    this.down = init.down;
    this.outlineLight = init.outlineLight;
    this.roomLit = init.roomLit;
    this.roomSlot = init.roomSlot;
    this.material = init.material;
    this.maskMrt = init.maskMrt;
    this.pickIdUniform = init.pickIdUniform;
    this.position = init.position;
    this.rotation = init.rotation;
    this.skinnedMesh = init.skinnedMesh;
    this.skinIndexUniform = init.skinIndexUniform;
    this.skinPatchCount = init.skinPatchCount;
    this.skinPatchFrom = init.skinPatchFrom;
    this.skinPatchRects = init.skinPatchRects;
    this.eyesUniform = init.eyesUniform;
    this.overlayBackfaces = init.overlayBackfaces;
    this.fxKind = init.fxKind;
    this.fxAmount = init.fxAmount;
    this.fxDitherSkin = init.fxDitherSkin;
    this.fxOrigin = init.fxOrigin;

    this.bodyUid = addBodyKeyUidRelation(npcToBodyKey(this.key), w.npc.physics);
    this.syncSkinClips();
    this.anim.moveClip = this.clips.walk;
    this.anim.idleClip = this.clips[defaultIdleAnimationClipKey];
    this.syncSkinShape();
    this.syncSkinTraits();
    this.syncSkinFx();
  }

  /**
   * Whether this npc may use a nav node — the door areas of doors they cannot pass are refused.
   *
   * `exemptStanding` keeps the node under their own feet passable: they can be standing inside
   * such an area (spawned in a doorway, or a door locked whilst they stood in it) and the crowd
   * refuses to move an agent whose own node fails its filter. Searches only ever filter
   * NEIGHBOURS, so this lets them walk out of the doorway without letting them walk through it.
   * `w.e.move` uses `strictQueryFilter` — the same test without the exemption — to ask whether
   * they are standing somewhere they should not be
   */
  canPassNode(nodeRef: number, navMesh: NavMesh, exemptStanding: boolean): boolean {
    const node = getNodeByRef(navMesh, nodeRef);

    if (isDoorAreaId(node.area) === true) {
      const gmDoorId = decodeDoorAreaId(node.area);
      // locked to them, or into a room with `maxWalkers` already full
      if (!this.w.e.npcCanAccess(this.key, gmDoorId.gdKey) || this.w.e.refusesWalker(gmDoorId.gdKey, this.key)) {
        if (exemptStanding === true && nodeRef === this.nodeRef) {
          return true;
        }
        this.last.blockingArea = node.area;
        return false;
      }
    }

    return true;
  }

  distanceTo(point: JshCli.PointAnyFormat) {
    const groundPoint = helper.parseGroundPoint(point);
    return Math.hypot(this.position.x - groundPoint.x, this.position.z - groundPoint.y);
  }

  drawLabel(partialStyle?: Partial<JshCli.NpcLabelStyle>) {
    Object.assign(this.labelStyle, partialStyle);

    const { ct } = this.w.texNpcLabel;
    const { width, height } = ct.canvas;
    ct.clearRect(0, 0, width, height);
    const { opacity = 1 } = this.labelStyle;
    if (opacity <= 0) return void this.w.texNpcLabel.updateIndex(this.labelLayerIndex);

    // lighter unless they are the player: the theme's colour rather than the default yellow, thinner, and part see-through.
    // `system-ui` has the lighter weights, which plain `sans-serif` may not
    const isPlayer = this.w.player.is(this.key);
    const { color } = this.labelStyle;
    const ring = this.w.rings?.selectRingByNpc.get(this.key);
    /** Their select ring's colour whilst it is up */
    const selected = ring !== undefined && ring.fade.to > 0 ? `#${ring.color.getHexString()}` : null;
    const { labelColor = otherNpcLabelColor, labelOpacity = 0.35, labelHalo = "" } = this.w.getTheme().npcs;
    const weight = npcLabelWeight[this.w.touchDevice ? "touch" : "desktop"];
    // speaking's spaced brackets win
    const { speaking, bracketed } = this.labelStyle;
    const labelText = speaking ? `[ ${this.key} ]` : bracketed ? `[${this.key}]` : this.key;
    /** Brackets mark it already, so no italics too */
    const italic = selected !== null && labelText === this.key ? "italic " : "";
    ct.font = `${italic}${isPlayer ? weight.player : weight.other} 36px system-ui, sans-serif`;
    ct.textAlign = "center";
    ct.textBaseline = "middle";
    ct.letterSpacing = "0.1em";
    ct.fillStyle = selected || (isPlayer === false && color === defaultNpcLabelColor ? labelColor : color);
    // selected, a little clearer
    ct.globalAlpha = opacity * (isPlayer ? 1 : selected ? Math.max(labelOpacity, selectedLabelOpacity) : labelOpacity);
    // a halo beneath, so it reads on a light floor and a dark one
    if (isPlayer === false && labelHalo !== "") {
      Object.assign(ct, { strokeStyle: labelHalo, lineWidth: 7, lineJoin: "round" });
      ct.strokeText(labelText, width / 2, height / 2);
    }
    ct.fillText(labelText, width / 2, height / 2);
    ct.globalAlpha = 1;
    const m = ct.measureText(labelText);
    this.labelRectUniform.value.set(
      (width / 2 - m.actualBoundingBoxLeft - labelBoxPadPx) / width,
      (height / 2 - m.actualBoundingBoxAscent - labelBoxPadPx) / height,
      (width / 2 + m.actualBoundingBoxRight + labelBoxPadPx) / width,
      (height / 2 + m.actualBoundingBoxDescent + labelBoxPadPx) / height,
    );

    this.w.texNpcLabel.updateIndex(this.labelLayerIndex);
  }

  /** Fades each mark in or out: neither shows sat, lain or crawling */
  tickMarks(delta: number) {
    if (this.markUniforms === undefined) return; // from before hmr
    const stood = this.anim.posture === "stand" && this.anim.inCrawl === false;
    for (const layer of ["under", "over"] as const) {
      const { value } = this.markUniforms[layer];
      const goal = stood ? this.marks[layer] : 0;
      if (value.w === goal) continue;
      const step = delta / markFadeSecs;
      value.w = value.w < goal ? Math.min(goal, value.w + step) : Math.max(goal, value.w - step);
      this.w.r3f?.invalidate();
    }
  }

  /** Moves their label on along `labelMove`, e.g. as they crouch. Nothing once it is there */
  easeLabel(delta: number) {
    const move = this.labelMove;
    if (move == null) return; // `undefined` on an npc made before a hot reload
    move.t = Math.min(1, move.t + delta / (move.secs ?? labelMoveSecs));
    this.labelYShiftUniform.value = move.from + (move.to - move.from) * move.t;
    if (move.t === 1) this.labelMove = null;
    this.w.r3f?.invalidate(); // the frameloop is on demand
  }

  /**
   * Fades them onto the nearest ground `strictQueryFilter` allows, if they stand inside the area of
   * a door they cannot pass — spawned in a doorway, or it locked whilst they stood there. No move
   * can start until they are off it: the crowd will not steer an agent whose own node fails its
   * filter.
   *
   * @returns whether they had to be moved
   */
  async ensureLegalPosition(): Promise<boolean> {
    if (this.agentId === null || this.anim.attack.pair !== null) {
      return false; // holding someone, a fade would drop them
    }

    const { x, y, z } = this.position;
    const allowed = findNearestPoly(
      createFindNearestPolyResult(),
      this.w.nav.navMesh,
      [x, y, z],
      legalPositionHalfExtents,
      this.strictQueryFilter,
    );

    const dx = allowed.position[0] - x;
    const dz = allowed.position[2] - z;
    const dist = Math.hypot(dx, dz);

    if (allowed.success !== true || dist < legalPositionEpsilon) {
      return false; // nowhere legal within reach, or they are standing somewhere legal already
    }

    // a little beyond it, since the nearest allowed point is ON the edge they must leave
    const beyond = (dist + legalPositionMargin) / dist;
    await this.fadeSpawn({ at: { x: x + dx * beyond, y: z + dz * beyond } });
    return true;
  }

  async fadeIn(speed = 4) {
    await new Promise<string>((resolve, reject) => {
      this.rejectAll(new Error("fade in"));
      this.resolve.fade = resolve;
      this.reject.scale = reject;
      this.anim.fadeState.target = 1;
      this.anim.fadeState.delta = Math.abs(speed);
    });
  }

  async fadeOut(speed = 8) {
    await new Promise<string>((resolve, reject) => {
      this.rejectAll(new Error("fade out"));
      this.resolve.fade = resolve;
      this.reject.scale = reject;
      this.anim.fadeState.target = 0;
      this.anim.fadeState.delta = -Math.abs(speed);
    });
  }

  async fadeSpawn({
    at,
    angle,
    facing,
    facingTarget,
  }: {
    at: MaybeMeta<JshCli.PointAnyFormat>;
    /** Explicit spawn angle — overrides `facingTarget` */
    angle?: number;
    facing?: JshCli.PointAnyFormat;
    facingTarget?: boolean;
  }) {
    const groundTarget = helper.parseGroundPoint(at);

    // when doable, ring is centered/heighted at the doable's own position rather than the raw target
    const doResult = this.w.npc.findFreeDoMeta(at.meta ?? {}, this.key, groundTarget);
    // taken since they set off, e.g. sat on as they walked there: refused before any fade, as `spawn` would
    if (doResult.type === "occupied") throw Error("occupied");
    const ringAt = doResult.meta.groundPoint ?? groundTarget;
    const ringHeight = doResult.meta.y;
    const blink = this.warpSecs === 0;
    const speed = this.warpSecs === null || blink ? undefined : 2 / this.warpSecs;
    const done = Promise.withResolvers<void>();
    this.fading = done.promise;

    try {
      this.w.bubble.setShown(this.key, false);
      if (!blink) {
        this.w.rings.showSpawnRing(this.key, ringAt, ringHeight);
        await this.fadeOut(speed);
      }
      // hurt meanwhile, e.g. decked as they faded: spawning them would stand them up
      if (this.anim.hurt !== null || this.anim.dead === true) throw Error("hurt");

      await this.w.npc.spawn({
        npcKey: this.key,
        at,
        angle:
          angle ??
          (facingTarget
            ? geomService.getThreeRotationY(groundTarget.y - this.position.z, groundTarget.x - this.position.x)
            : undefined),
        facing,
      });
      this.anim.faceAhead(); // unseen, else the follow swings round after their head
      endCrawl(this); // a teleport ends any crawl, e.g. onto a bed: they never crawl again on leaving it
      if (this.agent !== null) this.agent.speedScale = 1;

      if (!blink) {
        this.w.rings.fadeOutSpawnRing(this.key);
        await this.fadeIn(speed);
      }
    } catch (e) {
      // teleport (or the fade preceding it) failed — drop the ring immediately, no fade
      this.w.rings.removeSpawnRing(this.key);
      throw e;
    } finally {
      // guarded in case of re-fade midway
      if (this.anim.fadeState.delta === 0) {
        this.colorScale.value = 1;
        this.w.bubble.setShown(this.key, true);
      }
      this.material.depthWrite = true;
      this.material.needsUpdate = true;
      this.skinnedMesh.computeBoundingSphere();
      if (this.fading === done.promise) this.fading = null;
      done.resolve();
    }
  }

  /**
   * Where they stand, then their corners, else `null` without corners.
   * Bending (`via`), their corners end at the bend, so it goes on to the corner past it
   */
  getCornersPath(): Geom.VectJson[] | null {
    const cornerGroundPoints = (this.agent?.corners ?? []).map(({ position }) => ({ x: position[0], y: position[2] }));
    if (cornerGroundPoints.length === 0) return null;
    if (this.via !== null) cornerGroundPoints.push({ x: this.via.next.x, y: this.via.next.y });
    return [this.point, ...cornerGroundPoints];
  }

  /** Just below the middle of their label's text, as `camera` sees it: the label faces it, so is offset along its up */
  getLabelBase(out: THREE.Vector3, camera: THREE.Camera, shift = this.labelYShiftUniform.value) {
    /** Its text's bottom, as a share of the label's half-height up from its middle: its `uv` runs down */
    const below = 1 - 2 * this.labelRectUniform.value.w;
    const up = tmpUp.setFromMatrixColumn(camera.matrixWorld, 1);
    return this.getLabelPosition(out, shift).addScaledVector(
      up,
      below * npcMaterialConfig.labelHalfHeight - labelBaseGap,
    );
  }

  /** Where their label hangs, in world space: lifted `shift`, by default as it is now */
  getLabelPosition(out = new THREE.Vector3(), shift = this.labelYShiftUniform.value) {
    const { x, z } = this.anim.bodyAt ?? this.position; // e.g. pulled off a bed
    return out.set(x, this.position.y + shift * npcScale, z);
  }

  /** Slide by `delta` from where they stand, stopped by walls and doors `filter` won't pass — `null` without an agent */
  getSlideResult(delta: Geom.VectJson, filter = this.queryFilter) {
    const { nodeRef } = this;
    if (nodeRef === null) return null;
    const { x, z } = this.position;
    const result = moveAlongSurface(this.w.nav.navMesh, nodeRef, [x, 0, z], [x + delta.x, 0, z + delta.y], filter);
    return { ...result, groundPoint: { x: result.position[0], y: result.position[2] } };
  }

  groupRef = (group: THREE.Group | null): void => {
    if (!group) {
      this.anim.mixer.stopAllAction();
      return;
    }
    this.group = group;

    // overwrite
    this.skinnedMesh = group.children[0] as THREE.SkinnedMesh;
    this.skinnedMesh.visible = this.hidden !== true; // a fresh mesh, e.g. a new skin, as dark as their room
    this.position = this.skinnedMesh.position;
    this.rotation = this.skinnedMesh.rotation;
    this.anim.mixer = new THREE.AnimationMixer(group);
    this.anim.setGroup(group);
    this.w.shadows?.onTick(); // its shadow waits on its mesh

    this.resolve.spawn("spawned");

    // fresh mixer needs pose + handle gltf hot-reload (?)
    const clipKey = this.anim.moving === true ? clipKeyOf(this.anim.moveClip) : this.anim.restKey;
    this.anim.setPose(clipKey, { fade: 0, force: true });
    this.anim.poseNow();
  };

  hasRing() {
    return this.w.rings.selectRingByNpc.has(this.key);
  }

  init() {
    this.skinnedMesh.computeBoundingSphere();

    this.queryFilter = {
      ...createDefaultQueryFilter(),
      passFilter: (nodeRef, navMesh) => this.canPassNode(nodeRef, navMesh, true),
    };

    this.strictQueryFilter = {
      ...createDefaultQueryFilter(),
      passFilter: (nodeRef, navMesh) => this.canPassNode(nodeRef, navMesh, false),
    };

    this.openDoorsFilter = {
      ...createDefaultQueryFilter(),
      passFilter: (nodeRef, navMesh) => {
        const { area } = getNodeByRef(navMesh, nodeRef);
        if (nodeRef === this.nodeRef || isDoorAreaId(area) === false) return true;
        const door = this.w.door.byKey[decodeDoorAreaId(area).gdKey];
        return door !== undefined && this.w.door.isHeadedOpen(door); // opening, it will be by the time they reach it
      },
    };
  }

  isFading() {
    return this.anim.fadeState.delta !== 0;
  }

  isLooking() {
    return this.anim.face.turn !== null;
  }

  isMoving() {
    return this.anim.moving;
  }

  /** Whether their current clip has them off their feet, i.e. `sit` or `lie` */
  isNotStanding() {
    return this.anim.posture !== "stand";
  }

  isStrafing() {
    return this.anim.strafe.on;
  }

  /**
   * Killed at once, as by a shot in the chest from in front: they fall dead, staggering first if need be.
   * Else they fall by `clip`, a death played by hand, e.g. `die_side`
   */
  kill(clip?: AnimationClipKey) {
    const at = bodyPartPoint(this, "chest", new THREE.Vector3());
    const ry = this.rotation.y;
    const ahead = new THREE.Vector3(-Math.sin(ry), 0, -Math.cos(ry)); // their front is -z
    if (clip === undefined)
      return this.w.e.takeHit(this.key, "chest", { at, from: at.clone().add(ahead), outcome: "kill" });
    this.rejectAll(Error("killed"));
    this.anim.setHurt(clip, { part: "chest", at, dir: ahead.negate(), outcome: "kill" });
    this.w.events.next({ key: "npc-hit", npcKey: this.key, part: "chest", clip });
    this.w.e.makeWayFor(this);
  }

  /** Back to life: fallen, they get up first (`deathConfig.getUp`), else they are let go at once */
  revive() {
    this.anim.setWounded(null); // healed too
    this.anim.endHurt();
    this.reviveFx();
  }

  /** A revive's effect on their look: what death left, e.g. burning, gives way to their skin's own */
  reviveFx() {
    if (this.fxKind?.value === burningFxKind) this.syncSkinFx();
  }

  /**
   * Can look at `npcKey`, point or angle.
   */
  async look({ at, minMs = 0, immediate = false, rate = 1 }: JshCli.LookOpts) {
    if (this.w.client === true) throw Error("mirrored"); // the server turns them
    this.last.look =
      typeof at === "number" ? at : helper.parseGroundPoint(typeof at === "string" ? this.w.npc.get(at).position : at);

    if (this.anim.hurt !== null) throw Error("hurt");
    const cannotLook = npcCannotLookForClip[clipKeyOf(this.anim.idleClip)];
    if (cannotLook !== undefined) {
      throw Error(cannotLook);
    }

    const target = this.anim.bearingOf(this.last.look);
    if (immediate) {
      this.skinnedMesh.rotation.y = target;
      return;
    }
    if (this.anim.strafe.on === true && this.isMoving() === true) {
      this.anim.face.aim = { at: target, rate, untilRest: true }; // on the move: eased round, the move kept
      return;
    }

    try {
      await new Promise<string>((resolve, reject) => {
        const moving = this.isMoving();
        const fromRate = this.anim.getTurnRate(); // before `rejectAll` drops the turn
        this.rejectAll(new Error("look again"));
        if (moving === true) {
          // not strafing so come to stop
          this.w.npc.clearMomentum(this);
          this.anim.startIdle({ force: true });
        }
        this.resolve.look = resolve;
        this.reject.look = reject;
        this.anim.lookAt(target, minMs, rate, fromRate);
      });
    } catch (e) {
      if (e instanceof Error && e.message === "look again") {
        return; // the look which interrupted us owns the animation now
      }
      this.anim.startIdle({ force: true });
      throw e;
    }
  }

  pinTo(result: FindNearestPolyResult, overrideGroundPoint?: JshCli.GroundPoint): boolean {
    if (this.agentId === null || result.success === false) {
      return false;
    }
    return crowdApi.requestMoveTarget(
      this.w.npc.crowd,
      this.agentId,
      result.nodeRef,
      overrideGroundPoint ? helper.groundPointToTuple(overrideGroundPoint) : result.position,
    );
  }

  preventArrival() {
    if (this.isMoving()) {
      this.anim.arrive = false;
    }
  }

  /** Ends a walk's corner, if any: they no longer glide — see `walkVia` */
  endVia() {
    this.via = null;
    if (this.agent !== null) this.agent.glide = false;
  }

  rejectAll(err: Error) {
    const { reject } = this;
    this.reject = {
      spawn: rejectNoop,
      move: rejectNoop,
      scale: rejectNoop,
      look: rejectNoop,
      worker: rejectNoop,
    };
    this.endVia();
    // synchronously stop scale or look
    this.anim.fadeState.delta = 0;
    this.anim.face.turn = null;
    reject.worker(err); // stop waiting on the worker
    reject.spawn(err);
    reject.move(err);
    reject.scale(err);
    reject.look(err);
  }

  /**
   * Whether rays to `postHalf` either side of `postMargin` past `depth` along `dir` both run clear.
   * Then what lies `depth` along `dir` is narrow, e.g. a thin wall between doors
   */
  clearBeside(point: Geom.VectJson, nodeRef: NodeRef, dir: Geom.VectJson, depth: number, filter = this.queryFilter) {
    const { postHalf, postMargin } = npcConfig.dist;
    const [x, y] = [point.x + dir.x * (depth + postMargin), point.y + dir.y * (depth + postMargin)];
    return [postHalf, -postHalf].every((side) => {
      const end: Vec3 = [x - side * dir.y, 0, y + side * dir.x];
      return raycast(this.w.nav.navMesh, nodeRef, [point.x, 0, point.y], end, filter).t > 1;
    });
  }

  /**
   * What of their floor body rises over world height `y`, e.g. an arm's underside: else `null`, as when falling.
   * A crawler's may be their head's end alone
   */
  bodyOver(y: number): null | FloorBody {
    const { crawl, crawling, fall, landing } = this.anim;
    if (landing != null || (fall != null && fall.landed !== true && fall.rising === undefined)) return null;
    if (bodyPartTop(this, "head") <= y) return null;
    const body = this.floorBody;
    // `crawl.body`'s top leaves out a head higher than the rest
    return crawling && crawl.body != null && crawl.body.top <= y ? { ...body, b: this.point } : body;
  }

  /**
   * Room from `point` to a wall `along` a way, up to `depth`, by one ray leant out to the hands on `heading`'s side, e.g. at a corner.
   * `square` is how squarely it faces the way: `1` head-on, `0` alongside, a doorway's jamb or none. Heading back: `depth`
   */
  roomAhead(
    point: Geom.VectJson,
    nodeRef: NodeRef,
    depth: number,
    along: Geom.VectJson,
    heading: Geom.VectJson,
    filter = this.queryFilter,
  ): { room: number; square: number; dir: Geom.VectJson } {
    const unit = Math.hypot(along.x, along.y) || 1;
    const [sx, sz] = [along.x / unit, along.y / unit];
    const length = Math.hypot(heading.x, heading.y) || 1;
    const [ahead, right] = [(heading.x * sx + heading.y * sz) / length, (heading.y * sx - heading.x * sz) / length];
    const side = right * npcConfig.dist.strafeWallSpan;
    const [dx, dz] = [sx * depth - side * sz, sz * depth + side * sx];
    const ray = Math.hypot(dx, dz) || 1;
    /** The ray's own way, leant */
    const dir = { x: dx / ray, y: dz / ray };
    if (ahead < -Math.abs(right)) return { room: depth, square: 0, dir };
    const end: Vec3 = [point.x + dx, 0, point.y + dz];
    const hit = raycast(this.w.nav.navMesh, nodeRef, [point.x, 0, point.y], end, filter);
    if (hit.t > 1) return { room: depth, square: 0, dir };
    // a doorway's own side is a jamb, passed alongside: never square on
    const last = hit.path.at(-1);
    if (last !== undefined && isDoorAreaId(getNodeByRef(this.w.nav.navMesh, last).area))
      return { room: hit.t * depth, square: 0, dir };
    const [nx, , nz] = hit.hitNormal;
    return { room: hit.t * depth, square: Math.abs(nx * sx + nz * sz), dir };
  }

  /** Hidden whilst their room is dark: their mesh is not drawn, as nothing of them would show */
  setHidden(hidden: boolean) {
    if (hidden === this.hidden) return;
    this.hidden = hidden;
    if (this.skinnedMesh != null) this.skinnedMesh.visible = hidden === false;
  }

  setBubbleHeight(y: number) {
    this.bubbleOffset.y = y;
  }

  /** The least world height their label hangs at, else `null` — see `w.npc.liftBunkLabels` */
  setLabelFloor(y: null | number) {
    this.labelFloor = y;
    this.setLabelYShift(this.labelShift ?? this.labelYShiftUniform.value);
  }

  /** Raises their label by their rise over a corpse, at once, or the end of its glide */
  syncLabelLift() {
    if (this.labelShift === undefined) return;
    const to = this.labelShiftTo(this.labelShift);
    if (this.labelMove !== null) this.labelMove.to = to;
    else this.labelYShiftUniform.value = to;
  }

  /** Snaps their label to `shift`, else glides it over `secs` if `ease`, whilst they are seen and the World runs */
  setLabelYShift(shift: number, ease = false, secs = labelMoveSecs) {
    const glide = ease && this.labelShift !== undefined && !this.w.disabled && this.colorScale.value !== 0;
    this.labelShift = shift;
    const to = this.labelShiftTo(shift);
    const u = this.labelYShiftUniform;
    this.labelMove = glide ? { from: u.value, to, t: 0, secs } : null;
    if (!glide) u.value = to;
    this.w.r3f?.invalidate();
  }

  /** The uniform's value for a pose's `shift`: raised over a corpse, and no lower than its floor, e.g. a top bunk */
  private labelShiftTo(shift: number) {
    /** World metres per unit of shift, as their mesh is scaled */
    const scale = npcScale * this.heightScale;
    const lifted = shift + (this.anim.overBody?.rise ?? 0) / scale; // no `overBody` on an npc from before hmr
    return Math.max(lifted, ((this.labelFloor ?? -Infinity) - this.position.y) / scale);
  }

  /** Paints a mark at their feet, replacing any other of its layer. A `null` colour takes it away. It hides unless they stand */
  setMark({ key, color = "#fff", opacity = 1 }: NpcMark) {
    const index = npcMarkKeys.indexOf(key);
    if (index === -1) throw Error(`mark "${key}" not found: try ${npcMarkKeys.join(", ")}`);
    const layer = npcMarks[key];
    const layers = this.markUniforms.layers.value;
    const slot = layer === "under" ? "x" : "y";
    if (color === null) {
      if (layers[slot] === index) this.marks[layer] = 0; // else another mark is there
    } else {
      layers[slot] = index;
      const { r, g, b } = tmpMarkColor.set(color);
      const { value } = this.markUniforms[layer];
      value.set(r, g, b, value.w);
      this.marks[layer] = opacity;
    }
    if (this.w.disabled === true) this.tickMarks(Infinity); // no tick comes
    this.w.r3f?.invalidate();
  }

  /** Selector ring, whose colour their label takes, bracketed */
  setRing(color?: THREE.ColorRepresentation) {
    if (color) {
      this.w.rings.showSelectRing(this.key, color);
    } else {
      this.w.rings.hideSelectRing(this.key);
    }
    this.drawLabel();
    this.w.rings.onTick(); // shown at once, even paused: a whole `forceUpdate` costs a frame
    this.w.r3f?.invalidate();
  }

  setSkin(skinKey?: string) {
    const prevKey = this.skinKey;
    const skinIndex = this.w.npc.getSkinIndexBySkinKey(skinKey ?? "medic-0");
    if (skinIndex === -1) console.warn(`${this.key}: skin "${skinKey}" not found`);
    this.skinIndexUniform.value = skinIndex;
    this.syncSkinShape();
    this.syncSkinTraits();
    // the same skin again, e.g. a reload of the skins, keeps jsh `fx` and their clips
    if (this.skinKey === prevKey) return;
    this.syncSkinFx();
    const { pose } = this.anim;
    const held = this.anim.mixer.existingAction(this.clips[pose]);
    this.syncSkinClips();
    if (this.group === null) return;
    if (held?.paused !== true) return void this.anim.setPose(pose, { force: true });
    // a held pose, e.g. a corpse, is held again at once: faded in, they would rise from the bind pose
    held.stop();
    this.anim.setPose(pose, { force: true, fade: 0 });
    this.anim.holdPose();
  }

  /**
   * Their skin's `clips` meta, a prefix, plays each clip `{prefix}_{key}` in place of `key`, e.g. `scp_096_walk`.
   * Their move and idle clips follow.
   */
  syncSkinClips() {
    const prev = this.clips;
    const base = this.w.npc.clips;
    const meta = this.w.npc.getSkinMeta(this.clipsFrom ?? this.skinKey ?? "");
    /** A skin's clips, else a clip set worn alone, e.g. `brain_dead`: any prefix with its own idle */
    const prefix =
      typeof meta.clips === "string"
        ? meta.clips
        : this.clipsFrom !== null && base[`${this.clipsFrom}_${defaultIdleAnimationClipKey}` as AnimationClipKey]
          ? this.clipsFrom
          : null;
    if (prefix !== null && isScpClipPrefix(prefix)) this.w.npc.loadLazyClips(); // then syncs again
    this.muzzleAvoid = meta.muzzleAvoid === "tuck" ? "tuck" : "flip";
    this.maxWeapons = Math.max(1, Math.floor(Number(meta.maxWeapons)) || 1);
    this.skinClips =
      prefix !== null || this.muzzleAvoid === "tuck"
        ? mapValues(base, (clip, key) => {
            const own = base[`${prefix}_${key}` as AnimationClipKey];
            if (own === undefined || own.tracks.length === 0) return clip; // e.g. a clip since removed
            own.userData.clipKey = key; // so its pose is `key`
            return own;
          })
        : null;
    const idle = defaultIdleAnimationClipKey;
    const found = prefix === null ? undefined : base[`${prefix}_${idle}_avoid` as AnimationClipKey];
    const drawn = found !== undefined && found.tracks.length > 0 ? found : undefined;
    if (drawn !== undefined) drawn.userData.clipKey = idle; // so its pose is the idle's
    this.leans =
      this.skinClips !== null && drawn !== undefined
        ? { calm: this.skinClips[idle], drawn, until: 0, upright: uprightClip(this.skinClips[idle], drawn) }
        : null;
    /** The clip of the same key in their new set, from their old set or the shared one */
    const remap = (clip: THREE.AnimationClip) => {
      const key = keys(prev).find((k) => prev[k] === clip) ?? keys(base).find((k) => base[k] === clip);
      return key === undefined ? clip : this.clips[key];
    };
    if (this.anim.moveClip !== undefined) this.anim.moveClip = remap(this.anim.moveClip);
    if (this.anim.idleClip !== undefined) this.anim.idleClip = remap(this.anim.idleClip);
  }

  /**
   * Plays skin `skinKey`'s clips, e.g. disguised as its wearer, else `null` their own.
   * Their pose changes at once, over `fade` seconds if given, unless hurt: a fresh pose would stand them up
   */
  setClipsOf(skinKey: null | string, fade?: number) {
    this.clipsFrom = skinKey;
    this.syncSkinClips();
    if (this.group !== null && this.anim.hurt === null) this.anim.setPose(this.anim.pose, { force: true, fade });
  }

  /**
   * Shows other skins' parts over theirs, by tokens `{part}[-|+]:{skin}[@{part}]`: `-` the base, `+` the overlay, else both.
   * E.g. `head:medic-1`, `mask:scp-035` (`face+`), `arms:d-0`, `rightArm:d-0@leftArm`. `own` takes a part back, `reset` all.
   * Patches `by` another, e.g. a morph, cover their own, `share` of their pixels dithered in — see `skinParts`
   */
  remapSkin(spec: string, { by, share = 1 }: { by?: string; share?: number } = {}) {
    let patches = this.skinPatches ?? []; // none before hmr
    for (const token of spec.split(/\s+/).filter(Boolean)) {
      if (token === "reset") {
        patches = patches.filter((p) => p.by !== by);
        continue;
      }
      for (const { part, layer, from, skinKey } of skinTokenPatches(this.w, token)) {
        const key = `${part}.${layer}`;
        patches = patches.filter((p) => p.by !== by || p.key !== key);
        if (skinKey !== null) patches.push({ key, by, part, layer, from, skinKey, share });
      }
    }
    if (patches.length > maxSkinPatches) throw Error(`${this.key}: at most ${maxSkinPatches} skin patches`);
    // their own first, so another's, e.g. a disguise, covers them. Then larger parts first, so a face covers its head
    const areaOf = ({ part, layer }: SkinPatch) => {
      const [, , w, h] = skinParts[part][layer] ?? [0, 0, 0, 0];
      return w * h;
    };
    const order = (ps: SkinPatch[]) => ps.sort((a, b) => areaOf(b) - areaOf(a));
    this.skinPatches = [
      ...order(patches.filter((p) => p.by === undefined)),
      ...order(patches.filter((p) => p.by !== undefined)),
    ];
    this.syncSkinPatches();
  }

  /** Sets the share of the patches placed `by` another, e.g. a morph easing in, without remapping */
  shareSkin(by: string, share: number) {
    for (const [i, patch] of (this.skinPatches ?? []).entries()) {
      if (patch.by !== by) continue;
      patch.share = share;
      (this.skinPatchFrom.array as THREE.Vector4[])[i].y = share;
    }
  }

  /** Their own skin remap, as `remapSkin` takes it, e.g. `head:medic-1 face+:scp-035` */
  get skinRemap() {
    const own = (this.skinPatches ?? []).filter((p) => p.by === undefined);
    const tokens = own.flatMap((p) => {
      const twin = own.find((q) => q.part === p.part && q.layer !== p.layer);
      const both = twin?.skinKey === p.skinKey && twin.from === p.from;
      if (both && p.layer === "overlay") return []; // said once, by its base
      const layer = both || p.part === "all" ? "" : p.layer === "base" ? "-" : "+";
      return [`${p.part}${layer}:${p.skinKey}${p.from === undefined ? "" : `@${p.from}`}`];
    });
    return tokens.join(" ");
  }

  /** Writes their skin patches to their material, e.g. once the skins' layers have moved */
  syncSkinPatches() {
    const patches = this.skinPatches ?? []; // none before hmr
    for (const [i, { part, layer, from = part, skinKey, share = 1 }] of patches.entries()) {
      const [x, y, w, h] = (skinParts[part][layer] ?? [0, 0, 0, 0]).map((n) => n / 64);
      const [fx, fy] = (skinParts[from][layer] ?? [0, 0]).map((n) => n / 64);
      (this.skinPatchRects.array as THREE.Vector4[])[i].set(x, y, w, h);
      const index = this.w.npc.getSkinIndexBySkinKey(skinKey);
      (this.skinPatchFrom.array as THREE.Vector4[])[i].set(index, share, fx - x, fy - y);
    }
    this.skinPatchCount.value = patches.length;
  }

  /** Plays `clip` in place of the phaser's avoid clip, their arms easing over `secs` */
  setAvoidClip(clip: AnimationClipKey, secs?: number) {
    const key = poseConfig.poses.aim.avoid;
    const { clips } = this.w.npc;
    const own = clips[clip];
    const next = own.tracks.length > 0 ? own : clips[key];
    if (this.clips[key] === next) return;
    this.skinClips ??= { ...clips }; // their own, so no one else's changes
    this.skinClips[key] = next;
    this.anim.reswapUpper(key, secs);
  }

  /** Their skin's `move`, `warpSecs`, `ignoreHits`, `cannotDo`, `allAccess` and `outlineLight` meta */
  syncSkinTraits() {
    const { move, warpSecs, ignoreHits, cannotDo, allAccess, outlineLight, fxDitherSkin } = this.w.npc.getSkinMeta(
      this.skinKey ?? "",
    );
    if (this.outlineLight !== undefined) this.outlineLight.value = outlineLight === true ? 1 : 0;
    if (this.fxDitherSkin !== undefined) this.fxDitherSkin.value = typeof fxDitherSkin === "number" ? fxDitherSkin : 0;
    if (allAccess === true) this.w.e.npcAllAccess.add(this.key);
    else this.w.e.npcAllAccess.delete(this.key);
    this.warpSecs = move !== "warp" ? null : typeof warpSecs === "number" ? warpSecs : 0;
    this.ignoreHits = new Set(listOf(ignoreHits) as JshCli.ShotOutcome[]);
    this.cannotDo = new Set(listOf(cannotDo));
  }

  /** Their skin's `fx` meta, if any, else none */
  syncSkinFx() {
    const meta = this.w.npc.getSkinMeta(this.skinKey ?? "");
    this.setFx(typeof meta.fx === "string" ? meta.fx : "none", typeof meta.fxAmount === "number" ? meta.fxAmount : 1);
  }

  /** Their skin's meta shapes them: overlay back faces, their limbs, torso and head, their scale and height */
  syncSkinShape() {
    const meta = this.w.npc.getSkinMeta(this.skinKey ?? "");
    const num = (value: unknown, fallback = 1) => (typeof value === "number" ? value : fallback);
    delete this.skinnedMesh.userData.morphed; // see `npc-morph`
    setOverlayBackfaces(this, meta);
    setBodyShape(this.geometry, this.skinnedMesh.skeleton, this.withered(bodyShapeOf(meta)), this.w.npc.shapeCache);
    const prevHeight = this.heightScale;
    ({ width: this.widthScale, height: this.heightScale } = skinSizeOf(meta));
    this.skinnedMesh.scale.set(npcScale * this.widthScale, npcScale * this.heightScale, npcScale * this.widthScale);
    this.anim.headHeight.y *= this.heightScale / prevHeight;
    this.anim.headHeight.goal *= this.heightScale / prevHeight;
    this.headScale = num(meta.head);
    this.setLabelYShift(this.anim.labelShiftFor(this.anim.pose));
    // at most half the crowd's neighbour range, so any two are neighbours before they touch
    this.agentRadius = Math.min(crowdConfig.collisionQueryRange / 2, npcDims.agentRadius * num(meta.agentRadius));
    if (this.agent !== null) this.agent.radius = this.agentRadius;
  }

  /** Their effect and how much of it shows, as saved, else `undefined` for none */
  get fx() {
    const kind = npcFxKinds[this.fxKind?.value ?? 0];
    return kind === undefined || kind === "none" ? undefined : { kind, amount: this.fxAmount.value };
  }

  /** Whether they look a ghost, which shots pass through */
  get ghost() {
    return this.fxKind?.value === ghostFxKind;
  }

  /** How much of their fire shows, `0` to `1`: as `burning` climbs them, then dies down — see `burningConfig` */
  get flames() {
    if (this.fxKind?.value !== burningFxKind) return 0;
    const amount = this.fxAmount.value;
    return amount <= 1 ? amount : Math.max(0, 2 - amount);
  }

  /** The crowd ignores them, and they it, or not — see `crowdless` */
  setCrowdless(on: boolean) {
    this.crowdless = on;
    if (this.agent !== null) this.agent.crowdless = on;
  }

  /** Shows an effect of `npcFxKinds`, from `0` to `1` of it */
  setFx(kind: string, amount = 1, from?: THREE.Vector3Like) {
    if (this.fxKind === undefined) return; // before hmr
    const was = this.fxKind.value;
    this.fxKind.value = Math.max(0, (npcFxKinds as readonly string[]).indexOf(kind));
    this.fxAmount.value = amount;
    // where it spreads from, given, else their feet for a new effect
    if (from !== undefined) this.fxOrigin?.value.set(from.x, from.y, from.z);
    else if (this.fxKind.value !== was) this.fxOrigin?.value.set(0, 0, 0);
    if (isFxMapKind(kind)) this.w.npc.fxMaps?.ensure(kind, this.w);
    // decaying, their body withers: once, as it starts or ends
    if ((was === decayKind) !== (this.fxKind.value === decayKind)) this.syncSkinShape();
  }

  /** `shape` withered by `decay`, if they show it, else as it is */
  withered(shape: BodyShape): BodyShape {
    if (this.fxKind?.value !== decayKind) return shape;
    const { limbs, body, taper } = decayConfig.wither;
    const full = fullBodyShape(shape);
    return {
      ...shape,
      limbs: full.limbs * limbs,
      legs: full.legs * limbs,
      body: full.body * body,
      taper: full.taper * taper,
      armTaper: full.armTaper * taper,
    };
  }

  /** Holds them where their agent stands, e.g. at a doable on the navmesh, or lets them go as idle */
  setHardPin(pinned: boolean) {
    pinned = Boolean(pinned);
    if (this.anim.wallRest != null) this.anim.wallRest.pinned = false; // no longer a lean's to let go
    if (pinned === false && this.hardPinned === false) return; // every walk lets go, and few were held
    if (pinned === true && this.isMoving() === true) {
      // pinned, they never arrive: so their walk ends here
      this.anim.startIdle({ force: true });
      this.w.npc.postCrowdTickEvents.push({ key: "stopped-moving", npcKey: this.key });
    }
    this.hardPinned = pinned;
    const { agent } = this;
    if (agent === null) return;
    agent.maxSpeed = pinned ? 0 : agentConfig.maxSpeed.idle;
    agent.maxAcceleration = pinned ? 0 : agentConfig.maxAcceleration.idle;
    if (pinned === false) return;
    // its move target goes too: kept, it would walk on the spot once let go
    crowdApi.resetMoveTarget(this.w.npc.crowd, this.agentId as string);
    [agent.velocity, agent.desiredVelocity].forEach((v) => v.fill(0));
    [this.position.x, this.position.z] = [agent.position[0], agent.position[2]]; // where each tick puts them back
  }
}

/**
 * Skin `skinKey`'s `from` part (else `part`) shown over `layer` of `part` of theirs, `share` of its pixels (else all).
 * Placed `by` another, e.g. a morph, else their own — see `remapSkin`
 */
export type SkinPatch = {
  key: string;
  by?: string;
  part: SkinPart;
  layer: SkinLayer;
  from?: SkinPart;
  skinKey: string;
  share?: number;
};

/** One token of `remapSkin` as the patches it makes, a `null` skin taking a part back */
function skinTokenPatches(w: Npc["w"], token: string) {
  const usage = "{part}[-|+]:{skin|own}[@{part}]";
  // `mask` is the face's overlay. `Base` and `Overlay` are the old `-` and `+`, still in saved maps
  const [, name, which, value, from] =
    token.replace(/^mask:/, "face+:").match(/^(\w+?)(-|\+|Base|Overlay)?:([\w-]+?)(?:@(\w+))?$/) ?? [];
  if (name === undefined) throw Error(`skin remap "${token}": expected ${usage}`);
  const parts: readonly SkinPart[] | null =
    name in skinPartGroups
      ? skinPartGroups[name as keyof typeof skinPartGroups]
      : name in skinParts
        ? [name as SkinPart]
        : null;
  if (parts === null) throw Error(`skin remap "${token}": no part "${name}"`);
  if (from !== undefined && !(from in skinParts)) throw Error(`skin remap "${token}": no part "${from}"`);
  const skinKey = value === "own" ? null : w.npc.findSkinKey(value);
  if (skinKey !== null && !skinKey.startsWith(value)) throw Error(`skin remap "${token}": no skin "${value}"`);
  const layers: SkinLayer[] =
    which === undefined ? ["base", "overlay"] : [which === "-" || which === "Base" ? "base" : "overlay"];
  return parts.flatMap((part) =>
    layers.flatMap((layer) =>
      skinParts[part][layer] === null ? [] : [{ part, layer, from: from as SkinPart | undefined, skinKey }],
    ),
  );
}

export type NpcInit = {
  key: string;
  colorScale: THREE.UniformNode<"float", number>;
  geometry: THREE.BufferGeometry;
  graph: ReturnType<typeof buildGraph>;
  labelRectUniform: THREE.UniformNode<"vec4", THREE.Vector4>;
  labelYShiftUniform: THREE.UniformNode<"float", number>;
  labelXZUniform: THREE.UniformNode<"vec2", THREE.Vector2>;
  markUniforms: NpcUniforms["markUniforms"];
  npcLit: THREE.UniformNode<"float", number>;
  dotScreen: THREE.UniformNode<"float", number>;
  stipple: THREE.UniformNode<"float", number>;
  rise: THREE.UniformNode<"float", number>;
  solid: THREE.UniformNode<"float", number>;
  down: THREE.UniformNode<"float", number>;
  outlineLight: THREE.UniformNode<"float", number>;
  roomLit: THREE.UniformNode<"float", number>;
  roomSlot: THREE.UniformNode<"float", number>;
  material: THREE.MeshStandardNodeMaterial;
  maskMrt: ReturnType<typeof mrt>;
  /** Object-picking id, which also indexes the label texture array */
  pickIdUniform: THREE.UniformNode<"float", number>;
  position: THREE.Vector3;
  rotation: THREE.Euler;
  skinnedMesh: THREE.SkinnedMesh;
  skinIndexUniform: THREE.UniformNode<"float", number>;
  skinPatchCount: NpcUniforms["skinPatchCount"];
  skinPatchFrom: NpcUniforms["skinPatchFrom"];
  skinPatchRects: NpcUniforms["skinPatchRects"];
  eyesUniform: THREE.UniformNode<"float", number>;
  overlayBackfaces: THREE.UniformNode<"float", number>;
  fxKind: THREE.UniformNode<"float", number>;
  fxAmount: THREE.UniformNode<"float", number>;
  fxDitherSkin: THREE.UniformNode<"float", number>;
  fxOrigin: THREE.UniformNode<"vec3", THREE.Vector3>;
};

/** Pixels the label's text box reaches beyond its text */
const labelBoxPadPx = 2;
/** How opaque another npc's label is whilst they are selected, at least */
const selectedLabelOpacity = 0.6;

/** How far `ensureLegalPosition` looks for ground the npc is allowed to stand on */
const legalPositionHalfExtents: Vec3 = [1.5, 1, 1.5];
/** Nearer than this and they are already standing legally */
const legalPositionEpsilon = 0.01;
/** How far past the edge `ensureLegalPosition` puts them */
const legalPositionMargin = 0.05;

const npcCannotLookForClip: Record<string, string | undefined> = {
  sit: "not while sitting",
  sit_rub_chin: "not while sitting",
  sit_shrug: "not while sitting",
  sit_toilet: "not while sitting",
  sit_toilet_upright: "not while sitting",
  sit_lean_forward: "not while sitting",
  lie: "not while lying",
  lie_stretch: "not while lying",
  lie_left: "not while lying",
  lie_right: "not while lying",
};

export function rejectNoop(_e: Error): void {}

/** Seconds their label takes to glide to a new height */
const labelMoveSecs = 0.3;
/** Metres below their label's text its base is */
const labelBaseGap = 0.04;

const tmpUp = new THREE.Vector3();

/** A skin meta's comma-separated list, e.g. `ignoreHits=hit,armour` */
function listOf(value: unknown) {
  return typeof value === "string" ? value.split(",") : [];
}

const decayKind = npcFxKinds.indexOf("decay");
const ghostFxKind = npcFxKinds.indexOf("ghost");
const burningFxKind = npcFxKinds.indexOf("burning");

/** Seconds a mark takes to fade in or out */
const markFadeSecs = 0.15;
const tmpMarkColor = new THREE.Color();
