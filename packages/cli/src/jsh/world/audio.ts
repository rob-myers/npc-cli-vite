import {
  chantOf,
  type DoorVoice,
  doorVoices,
  type Footfall,
  getAudio,
  type HoldKey,
  isDoorVoice,
  isSfxKey,
  isStepSet,
  type SampleBank,
  type SfxKey,
  type SfxOpts,
  type Side,
  sampleFiles,
  sfxKeys,
  stepSets,
  warmAudio,
} from "@npc-cli/ui__audio/engine";
import { gunConfig, gunLooks } from "@npc-cli/ui__world/const.env";
import { Task } from "@npc-cli/util";
import { isAcademic, isHelmeted, isRobot, isScp } from "./lib/skins";
import { heading, table } from "./sidestep-lookout";

type Foot = {
  side: Side;
  bone: NonNullable<ReturnType<NonNullable<JshCli.Npc["group"]>["getObjectByName"]>>;
  /** The lowest it has been lately, above their feet's ground, rising slowly to follow a crouch or a slope */
  floor: number;
  /** When it last lifted, in game seconds, else `null` whilst down */
  liftedAt: null | number;
};

type Feet = {
  group: NonNullable<JshCli.Npc["group"]>;
  feet: Foot[];
  /** Their position's height when last read */
  groundY: number;
  /** Whether they were moving when last read */
  moving: boolean;
  /** When last read, in game seconds */
  readAt: number;
};

function feetOf(group: Feet["group"], groundY: number): Feet {
  const feet = (["left", "right"] as const).flatMap((side) => {
    const bone = group.getObjectByName(`${side}foot`);
    return bone === undefined ? [] : [{ side, bone, floor: Number.POSITIVE_INFINITY, liftedAt: null }];
  });
  return { group, feet, groundY, moving: false, readAt: 0 };
}

/**
 * The feet that came down since last read: each lifted clear of its floor, then back near it.
 * A foot lifted longer than a stride sets its floor afresh. So do both, setting off, or the ground jumping, as
 * getting up off a chair.
 */
function footfalls(feet: Feet, groundY: number, moving: boolean, now: number) {
  const dt = Math.min(0.2, now - feet.readAt);
  feet.readAt = now;
  const jumped = Math.abs(groundY - feet.groundY) > feetConfig.jumpMetres || (moving && !feet.moving);
  feet.groundY = groundY;
  feet.moving = moving;
  landed.length = 0;
  for (const foot of feet.feet) {
    // the height the last render left it at, no matrix worked out afresh: a frame late at worst
    const height = foot.bone.matrixWorld.elements[13] - groundY;
    const stuck = foot.liftedAt !== null && now - foot.liftedAt > feetConfig.strideSecs;
    if (jumped || stuck) [foot.floor, foot.liftedAt] = [height, null];
    foot.floor = Math.min(height, foot.floor + dt * feetConfig.floorRise);
    if (height > foot.floor + feetConfig.liftMetres) foot.liftedAt ??= now;
    else if (foot.liftedAt !== null && height < foot.floor + feetConfig.plantMetres) {
      foot.liftedAt = null;
      landed.push(foot.side);
    }
  }
  return landed;
}

/** What `footfalls` returns, reused every tick */
const landed: Side[] = [];

/** A footfall of `npc`'s: whether running, and how hard, louder the faster */
function footfallOf(npc: JshCli.Npc, side: Side): Footfall {
  if (npc.anim.crouched) return { side, run: false, level: stepLevels.crouched };
  if (npc.isMoving() === false) return { side, run: false, level: stepLevels.turning };
  if (npc.anim.fast) return { side, run: true, level: stepLevels.running };
  return { side, run: false, level: npc.anim.strafe.on ? stepLevels.strafing : stepLevels.walking };
}

/** Each gait's step level, out of the steps' fader */
const stepLevels = { crouched: 0.12, turning: 0.15, walking: 0.35, strafing: 0.3, running: 0.5 };

const feetConfig = {
  /** How far above its floor a foot must rise to be lifted, and come back within to land, in metres */
  liftMetres: 0.03,
  plantMetres: 0.012,
  /** Metres a second a foot's floor rises by, so it follows a crouch or a step up */
  floorRise: 0.15,
  /** Longer lifted than this, a foot's floor is wrong, as after sitting: it is set afresh */
  strideSecs: 0.8,
  /** The ground moving this far between reads, as a spawn or getting off a chair, sets both feet's floors afresh */
  jumpMetres: 0.05,
};

/**
 * Plays a sound effect, heard where an npc is if given. `amount:` from `0` to `1`, e.g. a zap's length.
 * `gun:` sounds it as that gun's: its shot, impacts, reload and empty click
 * ```sh
 * sfx fire
 * sfx fire amount:0.2
 * sfx fire gun:shotgun
 * sfx reload gun:rifle amount:1
 * sfx armour rob
 * ```
 */
export function sfx({ api, args, w }: JshCli.RunArg) {
  const opts: { amount?: unknown; gun?: unknown } = api.jsArg(args.filter((arg) => arg.includes(":")));
  const [key, npcKey] = args.filter((arg) => !arg.includes(":"));
  if (!isSfxKey(key)) throw Error(`expected one of ${sfxKeys.join(", ")}`);
  const amount = typeof opts.amount === "number" ? opts.amount : undefined;
  const gun = opts.gun as undefined | keyof typeof gunConfig;
  if (gun !== undefined && !(gun in gunConfig))
    throw Error(`gun: expected one of ${Object.keys(gunConfig).join(", ")}`);
  getAudio().sfx(key, {
    amount,
    ...(gun !== undefined && { look: { kind: gun, style: gunLooks[gun].style }, kind: gunConfig[gun].ammo }),
    ...(npcKey === undefined ? {} : heardAt(w, w.npc.get(npcKey).position)),
  });
}

/**
 * Lists the doors the player hears, with their voices. Else chooses a voice for one door, or for every door, until a
 * reload. `off` forgets what was chosen
 * ```sh
 * doorvoice
 * doorvoice smug
 * doorvoice g1d19 heavy
 * doorvoice off
 * ```
 */
export function doorvoice({ args, w }: JshCli.RunArg) {
  const { chosenVoices } = getAudio();
  const [first, voice] = args;
  if (first === "off") return void chosenVoices.clear();
  if (isDoorVoice(first)) return void chosenVoices.set("*", first);
  if (first !== undefined) {
    if (!(first in w.door.byKey)) throw Error(`no such door: ${first}`);
    if (!isDoorVoice(voice)) throw Error(`expected one of ${doorVoices.join(", ")}`);
    return void chosenVoices.set(first, voice);
  }
  const player = w.n[w.player.key];
  if (player === undefined) throw Error("no player");
  return [...doorsInReach(w, player)].map((gdKey) => `${gdKey} ${voiceOf(w.door.byKey[gdKey])}`).join("\n");
}

/**
 * Plays footsteps, one per footfall read off their feet each tick: the player's, and quieter those of npcs near them.
 * Also the phaser's sounds: raised, lowered, fired, and where each shot ends.
 * And the doors': sliding, locked, held, refusing someone (idempotent).
 * `set:` chooses the player's footsteps, as the desk does: tile, tile3 or tile4. See `docs/audio.md`
 * ```sh
 * sounds
 * sounds set:tile3
 * sounds info
 * sounds off
 * ```
 */
export function sounds({ api, args, w }: JshCli.RunArg) {
  if (args[0] === "info") return [...soundsInfo()].join("\n");
  const opts: { set?: unknown } = api.jsArg(args.filter((arg) => arg.includes(":")));
  if (opts.set !== undefined) {
    if (!isStepSet(opts.set)) throw Error(`expected one of ${stepSets.join(", ")}: ${opts.set}`);
    getAudio().setStepSet(opts.set);
  }
  if (args[0] === "off") {
    w.e.keyedListener.delete("sounds");
    w.e.keyedTick.delete("sounds");
    return;
  }
  /** Audio waits until the World has booted and the page is idle, as its samples would compete with the boot */
  let ready = false;
  void untilBootedAndIdle(w).then(() => {
    ready = true;
    warmAudio();
  });
  const hearing: Hearing = {
    npcKeys: new Set(),
    gdKeys: new Set(),
    settling: new Set(),
    seated: new Set(),
    deniedAt: new Map(),
    ratios: new Map(),
    moving: new Map(),
    doorsReadAt: 0,
  };
  w.e.addKeyedListener("sounds", (e, w) => {
    if (ready) onSoundsEvent(e, w, hearing);
  });
  /** Each heard npc's feet, the player's among them */
  const feet = new Map<string, Feet>();
  /** What sings whilst the player's psi is raised, as the desk chose it, and so which voice holds */
  let psi: null | { chosen: string; want: PsiKey; pick: number; held: null | PsiKey } = null;
  /** The chant last sung, not chosen at random next */
  let lastChant: undefined | number;
  /** The player, then the nearest `maxNear` npcs within `hearMetres`: their feet are read each tick */
  let heard: JshCli.Npc[] = [];
  let foundAt = Number.NEGATIVE_INFINITY;
  w.e.addKeyedTick("sounds", (w) => {
    if (!ready) return;
    const player = w.n[w.player.key];
    if (player === undefined) return;
    const now = w.gameTime.now();
    if (now - foundAt >= hearConfig.everySecs || heard[0] !== player) {
      foundAt = now;
      const inReach = npcsInReach(w, player);
      hearing.npcKeys = new Set([player.key, ...inReach.map(({ npc }) => npc.key)]);
      hearing.gdKeys = doorsInReach(w, player);
      for (const gdKey of hearing.ratios.keys()) {
        if (hearing.gdKeys.has(gdKey)) continue;
        hearing.ratios.delete(gdKey);
        hearing.moving.delete(gdKey) && getAudio().release("door", placeOf(w.door.byKey[gdKey]));
      }
      const near = inReach.filter(({ dist }) => dist < hearConfig.hearMetres).slice(0, hearConfig.maxNear);
      heard = [player, ...near.map(({ npc }) => npc)];
      const keys = new Set(heard.map(({ key }) => key));
      for (const key of feet.keys()) {
        if (keys.has(key)) continue;
        feet.delete(key);
      }
    }
    // a choir, whilst the player's psi is raised
    const chosen = w.e.isPsiRaised(player.key) === true ? getAudio().psiVoice : null;
    if (psi !== null && psi.chosen !== chosen) {
      psi.held !== null && getAudio().release(psi.held, "player");
      psi = null;
    }
    if (chosen !== null) {
      if (psi === null) {
        const choir = chosen === "choir" || (chosen === "random" && Math.random() < hearConfig.choirShare);
        const want = choir ? "choir" : "chant";
        const pick = chantOf(chosen) ?? getAudio().pickIndex("psi", lastChant);
        psi = { chosen, want, pick, held: null };
        if (want === "chant") lastChant = pick;
      }
      // the choir sings whilst a chant loads
      const key = psi.want === "chant" && !getAudio().hasSample("psi", psi.pick) ? "choir" : psi.want;
      if (psi.held !== null && psi.held !== key) getAudio().release(psi.held, "player");
      psi.held = key;
      getAudio().hold(key, "player", { level: 1, pan: 0, gain: 1, pick: psi.pick });
    }
    for (const npc of heard) {
      syncScp(w, npc, player);
      syncWounded(w, npc, player);
      syncBurning(w, npc, player);
      syncHeld(w, npc, player);
      if (npc.group == null) continue;
      // sat or lain, a foot moving is no step, as rolling over in bed: read afresh once up
      if (npc.isNotStanding()) {
        feet.delete(npc.key);
        continue;
      }
      let theirs = feet.get(npc.key);
      if (theirs?.group !== npc.group) feet.set(npc.key, (theirs = feetOf(npc.group, npc.position.y)));
      for (const side of footfalls(theirs, npc.position.y, npc.isMoving(), now)) {
        const footfall = footfallOf(npc, side);
        getAudio().footfall(
          npc === player ? footfall : { ...heardFrom(w, player, npc, footfall), set: setOf(npc.key) },
        );
      }
    }
    syncDoors(w, hearing, now);
    syncPortals(w, player);
  });
}

/** The npcs in reach of the player, through open doors, within `reachMetres`, nearest first */
/** Resolves once the World has booted, then once the page is idle */
async function untilBootedAndIdle(w: JshCli.WorldState) {
  await new Task().until(() => w.e.bootedAt > 0, bootWaitMs);
  await new Promise((resolve) =>
    "requestIdleCallback" in window ? requestIdleCallback(resolve) : setTimeout(resolve, 1000),
  );
}

/** How long audio waits for the World to boot, before starting anyway */
const bootWaitMs = 60000;

function npcsInReach(w: JshCli.WorldState, player: JshCli.Npc) {
  const { x, z } = player.position;
  return w.npc.near
    .inReach(player.key, hearConfig.doors)
    .filter((npc) => npc !== player)
    .map((npc) => ({ npc, dist: Math.hypot(npc.position.x - x, npc.position.z - z) }))
    .filter(({ dist }) => dist < hearConfig.reachMetres)
    .sort((a, b) => a.dist - b.dist);
}

/**
 * An SCP near the player, by its skin or scp-035's mask, louder moving, and its attack as the clip plays, voiced or not.
 * Fading steeply with distance, gone by `scpHearMetres`, else gently by `scpCarryMetres` if it `carries`, e.g. a scream
 */
function syncScp(w: JshCli.WorldState, npc: JshCli.Npc, player: JshCli.Npc) {
  const voice =
    scpVoices[npc.clipsFrom ?? ""] ?? scpVoices[npc.skinKey ?? ""] ?? (scp035(npc) ? scpVoices["scp-035"] : undefined);
  /** Wearing another's clips, not its skin, e.g. one scp-610 infected */
  const worn = npc.clipsFrom != null && npc.clipsFrom !== npc.skinKey;
  const attack = scpAttacks[npc.anim.pose];
  if ((voice === undefined && attack === undefined) || npc.anim.dead) return;
  const dist = Math.hypot(npc.position.x - player.position.x, npc.position.z - player.position.z);
  /** Where it is heard, by how far `carries` goes, else `null` out of earshot */
  const heardBy = (carries = false) => {
    const near = Math.max(0, 1 - dist / (carries ? hearConfig.scpCarryMetres : hearConfig.scpHearMetres));
    if (near === 0) return null;
    const at = heardAt(w, npc.position);
    at.gain *= carries ? near : near * near; // a fresh object each call, so scaled in place
    return at;
  };
  // attacking, as far through its clip, else through its loop
  const acting = attack && npc.anim.mixer.existingAction(npc.clips[npc.anim.pose]);
  const attackAt = attack && heardBy(attack.carries);
  if (attack && acting && attackAt) {
    const through = acting.time / acting.getClip().duration;
    const level = attack.loops === true ? through % 1 : Math.min(1, through);
    getAudio().hold(attack.key, npc.key, { level, ...attackAt, pick: attack.pick ?? voice?.pick });
  }
  const at = voice && heardBy(voice.carries);
  if (!voice || !at) return;
  const [vx, , vz] = npc.agent?.velocity ?? [0, 0, 0];
  const level = Math.min(1, Math.hypot(vx, vz) / hearConfig.scpFullSpeed);
  getAudio().hold(voice.key, npc.key, { level, ...at, pick: (worn ? voice.wornPick : undefined) ?? voice.pick });
}

/** A wounded npc near the player, the player too, breathing raggedly: quicker just after the wound, and moving. A robot's servos whine as it moves */
function syncWounded(w: JshCli.WorldState, npc: JshCli.Npc, player: JshCli.Npc) {
  const { wounded, dead, woundPose } = npc.anim;
  if (wounded !== true || dead === true) return;
  const dist = Math.hypot(npc.position.x - player.position.x, npc.position.z - player.position.z);
  const near = Math.max(0, 1 - dist / hearConfig.woundHearMetres);
  if (near === 0) return;
  const at = heardAt(w, npc.position);
  at.gain *= near * near;
  const kind = painKindOf(w, npc);
  if (kind === "robot") return void getAudio().hold("servo", npc.key, { level: npc.isMoving() ? 1 : 0, ...at });
  if (kind === null) return;
  const fresh = Math.exp(-(woundPose?.since ?? 0) / hearConfig.woundSettleSecs);
  const level = Math.max(fresh, npc.isMoving() ? hearConfig.woundMoving : 0);
  getAudio().hold("pain", npc.key, { level, ...at, pick: kind.startsWith("female") ? 1 : 0, kind });
}

/**
 * Anyone burning near the player, the player too, their fire louder the higher it climbs, the dead too until it dies down.
 * Alive, they scream from the moment it catches, carrying as an SCP's scream does
 */
function syncBurning(w: JshCli.WorldState, npc: JshCli.Npc, player: JshCli.Npc) {
  if (npc.fx?.kind !== "burning") return;
  const level = npc.flames;
  const dist = Math.hypot(npc.position.x - player.position.x, npc.position.z - player.position.z);
  const near = Math.max(0, 1 - dist / hearConfig.fireHearMetres);
  if (level > 0 && near > 0) {
    const at = heardAt(w, npc.position);
    at.gain *= near * near;
    getAudio().hold("fire", npc.key, { level, ...at });
  }
  // the living scream from the moment it catches, bar one whose skin burns, e.g. scp-457
  if (npc.anim.dead === true || w.npc.getSkinMeta(npc.skinKey ?? "").fx === "burning") return;
  const kind = painKindOf(w, npc);
  const carried = Math.max(0, 1 - dist / hearConfig.scpCarryMetres);
  if (kind === "robot" || carried === 0) return;
  const at = heardAt(w, npc.position);
  at.gain *= carried;
  const female = kind?.startsWith("female") === true;
  getAudio().hold("burnScream", npc.key, { level: 1, ...at, pick: female ? 1 : 0, kind: kind ?? undefined });
}

/**
 * A victim held in an attack cries out, carrying. One clawing at themselves whimpers.
 * Not robots, SCPs, nor the burning, who scream already
 */
function syncHeld(w: JshCli.WorldState, npc: JshCli.Npc, player: JshCli.Npc) {
  const key =
    npc.anim.attack.pair?.role === "victim" ? "held" : npc.anim.hasUpper(hearConfig.clawClip) ? "whimper" : null;
  if (key === null || npc.anim.dead === true || npc.fx?.kind === "burning") return;
  const kind = painKindOf(w, npc);
  if (kind === null || kind === "robot") return;
  const dist = Math.hypot(npc.position.x - player.position.x, npc.position.z - player.position.z);
  const carried = Math.max(0, 1 - dist / hearConfig.scpCarryMetres);
  if (carried === 0) return;
  const at = heardAt(w, npc.position);
  at.gain *= carried;
  getAudio().hold(key, npc.key, { level: 1, ...at, pick: kind.startsWith("female") ? 1 : 0, kind });
}

/** Each SCP's held voice by its clip set, else its skin, which of it, and whether it carries — see `syncScp` */
const scpVoices: Record<string, { key: HoldKey; pick?: number; wornPick?: number; carries?: boolean }> = {
  "scp-017": { key: "shadow" },
  "scp-035": { key: "decay" },
  "scp-049": { key: "doctor" },
  "scp-049-2a": { key: "ghoul", pick: 0 },
  "scp-049-2b": { key: "ghoul", pick: 1 },
  "scp-096": { key: "sobs" },
  "scp-610": { key: "flesh", wornPick: 1 }, // the infected, quieter
  scp_096_rage: { key: "wail", carries: true }, // `maulConfig.rageSet`
};

/** Each SCP attack's held voice by its clip, which of it, whether its clip loops, e.g. a haul's stride, and whether it carries */
const scpAttacks: Partial<Record<string, { key: HoldKey; pick?: number; loops?: boolean; carries?: boolean }>> = {
  attack_engulf: { key: "engulf" },
  attack_claw: { key: "claw" },
  attack_maul: { key: "maul", carries: true },
  attack_slash: { key: "slash" },
  attack_haul_grab: { key: "haul", pick: 0 },
  attack_haul: { key: "haul", pick: 1, loops: true },
  scp_1000_pound: { key: "pound", carries: true },
  scp_457_grab: { key: "ignite" },
};

/** Each portal near the player, held by how open it is, carrying as a scream does. Shut, it lapses */
function syncPortals(w: JshCli.WorldState, player: JshCli.Npc) {
  for (const portal of w.portals?.byKey.values() ?? []) {
    if (portal.open <= 0) continue;
    const at = { x: portal.centre.x, z: portal.centre.y };
    const dist = Math.hypot(at.x - player.position.x, at.z - player.position.z);
    const near = Math.max(0, 1 - dist / hearConfig.scpCarryMetres);
    if (near === 0) continue;
    const heard = heardAt(w, at);
    heard.gain *= near;
    getAudio().hold("portal", portal.key, { level: portal.open, ...heard });
  }
}

/** Whether `npc` is scp-035: its skin, or wearing its mask */
const scp035 = (npc: JshCli.Npc) => npc.skinKey === "scp-035" || npc.skinRemap.includes(":scp-035");

/** `npc`'s footfall as the player hears it: quieter, fading out by `hearMetres`, panned across the view */
function heardFrom(w: JshCli.WorldState, player: JshCli.Npc, npc: JshCli.Npc, footfall: Footfall): Footfall {
  const [dx, dz] = [npc.position.x - player.position.x, npc.position.z - player.position.z];
  const near = Math.max(0, 1 - Math.hypot(dx, dz) / hearConfig.hearMetres);
  return { ...footfall, level: footfall.level * hearConfig.npcLevel * near * near, pan: panOf(w, dx, dz) };
}

/** An npc's own set of footsteps: random across npcs, the same each time for one */
const setOf = (npcKey: string) => stepSets[hashOf(npcKey) % stepSets.length];

/** A door's voice: chosen by hand, else its map's `meta.voice`, else one of them by its key */
function voiceOf(door: Geomorph.DoorState): DoorVoice {
  const { chosenVoices } = getAudio();
  const chosen = chosenVoices.get(door.gdKey) ?? chosenVoices.get("*");
  if (chosen !== undefined) return chosen;
  const { voice } = door.connector.meta;
  if (isDoorVoice(voice)) return voice;
  return doorVoices[hashOf(door.gdKey) % doorVoices.length];
}

/** Holds the sound of each heard door whilst it moves, `level` its speed. One that stops is let go */
function syncDoors(w: JshCli.WorldState, hearing: Hearing, now: number) {
  const dt = now - hearing.doorsReadAt;
  hearing.doorsReadAt = now;
  for (const gdKey of hearing.gdKeys) {
    const door = w.door.byKey[gdKey];
    if (door === undefined) {
      // gone, e.g. a map edit removed it
      hearing.ratios.delete(gdKey);
      hearing.moving.delete(gdKey);
      continue;
    }
    const ratio = w.door.openRatioArray[door.instanceId];
    const was = hearing.ratios.get(gdKey) ?? ratio;
    hearing.ratios.set(gdKey, ratio);
    const level = dt > 0 ? Math.min(1, Math.abs(ratio - was) / dt / hearConfig.doorSpeed) : 0;
    if (level > 0) {
      hearing.moving.set(gdKey, level);
      getAudio().hold("door", placeOf(door), { level, ...heardAt(w, centreOf(door)), voice: voiceOf(door) });
    } else if (hearing.moving.delete(gdKey)) getAudio().release("door", placeOf(door));
  }
}

/** A door's centre on the ground */
const centreOf = (door: Geomorph.DoorState) => ({ x: (door.src.x + door.dst.x) / 2, z: (door.src.y + door.dst.y) / 2 });

/** Where a door is, to the decimetre, so both sides of a hull door hold one voice */
function placeOf(door: Geomorph.DoorState) {
  const { x, z } = centreOf(door);
  return `${Math.round(x * 10)},${Math.round(z * 10)}`;
}

/** A string's hash, a non-negative integer */
function hashOf(key: string) {
  let hash = 0;
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0;
  return Math.abs(hash);
}

/** The doors of the rooms the player reaches through open doors, and of the rooms beyond those */
function doorsInReach(w: JshCli.WorldState, player: JshCli.Npc) {
  const at = w.npc.npcToRoom.get(player.key);
  if (at === undefined || w.gmRoomGraph.getNode(at.grKey) === null) return new Set<Geomorph.GmDoorKey>();
  // their room is depth 0, its doors 1, the rooms beyond 2, their doors 3
  const nodes = w.gmRoomGraph.getReachableUpTo(at.grKey, (node, depth) =>
    node.type === "room" ? depth >= 4 : node.type !== "door" || w.door.isSeenThrough(node.gdKey) === false,
  );
  return new Set(nodes.flatMap((node) => (node.type === "door" ? [node.gdKey] : [])));
}

const hearConfig = {
  /** Clawing at themselves in this upper clip, they whimper — see `syncHeld` */
  clawClip: "infected_claw" as JshCli.AnimationClipKey,
  /** Metres a second at which an SCP is heard moving fully, and beyond which it is not heard — see `syncScp` */
  scpFullSpeed: 1.5,
  scpHearMetres: 8,
  /** Metres a wounded npc's breathing is heard within, and seconds it takes to settle — see `syncWounded` */
  woundHearMetres: 6,
  woundSettleSecs: 6,
  /** How laboured it is whilst they move */
  woundMoving: 0.7,
  /** Metres a loud SCP voice carries, e.g. scp-096's screams, fading evenly: as far as npcs are heard at all */
  scpCarryMetres: 10,
  /** Metres a burning npc's fire is heard within — see `syncBurning` */
  fireHearMetres: 8,
  /** How often the npcs near the player are found, in game seconds */
  everySecs: 0.5,
  /** Beyond this, an npc's steps are not heard */
  hearMetres: 10,
  /** The most npcs whose steps are heard at once, the nearest */
  maxNear: 6,
  /** Beyond this, an npc's other sounds are not heard, as their phaser */
  reachMetres: 20,
  /** Doors away, through doors seen through, that npcs are heard from, e.g. across a small room between two */
  doors: 2,
  /** Whilst the desk chooses `random`, the share of psi raised to the choir, else to a chant */
  choirShare: 0.2,
  /** Game seconds before a door refusing someone is heard again */
  deniedSecs: 1.5,
  /** A door's open ratio per game second, as the World's `doorSpeed`: a moving door's full level */
  doorSpeed: 4,
  /** An npc's step beside the player, out of the player's own */
  npcLevel: 0.7,
};

/** What may sing whilst psi is raised */
type PsiKey = "choir" | "chant";

/** Whose sounds are heard, and which doors, found every `everySecs` */
type Hearing = {
  npcKeys: Set<string>;
  gdKeys: Set<Geomorph.GmDoorKey>;
  /** Npcs about to settle onto a doable (`npc-pre-do`), so one spawned onto it is not heard */
  settling: Set<string>;
  /** Npcs sat or lain on a doable, so getting off is heard */
  seated: Set<string>;
  /** When each door last refused someone, in game seconds */
  deniedAt: Map<Geomorph.GmDoorKey, number>;
  /** Each heard door's open ratio when last read */
  ratios: Map<Geomorph.GmDoorKey, number>;
  /** Each moving door's speed when last read, `0` to `1` */
  moving: Map<Geomorph.GmDoorKey, number>;
  doorsReadAt: number;
};

/** Plays what is heard. Without a player, all is */
function onSoundsEvent(e: JshCli.Event, w: JshCli.WorldState, hearing: Hearing) {
  const anyone = w.n[w.player.key] === undefined;
  const heard = (...npcKeys: string[]) => anyone || npcKeys.some((key) => hearing.npcKeys.has(key));
  const doorHeard = (gdKey: Geomorph.GmDoorKey) => anyone || hearing.gdKeys.has(gdKey);
  switch (e.key) {
    case "guns":
      for (const npcKey of e.npcKeys) heard(npcKey) && playAt(w, e.armed ? "raise" : "lower", npcKey);
      break;
    case "gun-stowed":
      heard(e.npcKey) && playAt(w, e.stowed ? "holster" : "draw", e.npcKey);
      break;
    case "npc-pre-do":
      hearing.settling.add(e.npcKey);
      break;
    case "npc-do": {
      // only one settling onto it, not one spawned there
      const settling = hearing.settling.delete(e.npcKey);
      const how = e.decorKey === null ? null : w.decor.byKey[e.decorKey]?.meta.do;
      const wasOn = hearing.seated.has(e.npcKey);
      how === "sit" || how === "lie" ? hearing.seated.add(e.npcKey) : hearing.seated.delete(e.npcKey);
      if (!heard(e.npcKey)) break;
      if (settling && (how === "sit" || how === "lie")) playAt(w, how, e.npcKey);
      else if (e.decorKey === null && wasOn) playAt(w, "stand", e.npcKey);
      break;
    }
    case "item-handled":
      heard(e.npcKey) &&
        playAt(w, e.taken ? "take" : "put", e.npcKey, { kind: e.ammo ?? e.kind, amount: e.floor ? 1 : 0 });
      break;
    case "gun-fired": {
      if (heard(e.by) === false) break;
      const look = w.guns?.lookOf(e.by);
      // a continuous gun hums whilst it fires, let go of once its shots stop. Else its look shapes a short zap
      if (look !== undefined && gunConfig[look.kind].fire === "continuous") humWhilst(w, e.by);
      else playAt(w, "fire", e.by, { amount: 0, look });
      break;
    }
    case "gun-empty":
      heard(e.by) && playAt(w, "empty", e.by, { kind: ammoKindOf(w, e.by) });
      break;
    case "gun-reload":
      heard(e.npcKey) && playAt(w, "reload", e.npcKey, { amount: e.done ? 1 : 0, kind: ammoKindOf(w, e.npcKey) });
      break;
    case "npc-shot": {
      // a static shot passes through as a ghost's does, and sounds the same
      heard(e.by, e.npcKey) &&
        playAt(
          w,
          e.outcome === "static" ? "ghost" : e.outcome === "ghost" || e.outcome === "armour" ? e.outcome : "hit",
          e.npcKey,
          { look: w.guns?.lookOf(e.by) }, // a firearm's round strikes as one
        );
      if (heard(e.npcKey) === false || w.n[e.npcKey] === undefined) break;
      const kind = painKindOf(w, w.n[e.npcKey]);
      if (kind === "robot") {
        if (e.outcome !== "armour" && e.outcome !== "ghost" && e.outcome !== "static") playAt(w, "robotHit", e.npcKey);
        if (e.outcome === "kill") playAt(w, "robotDown", e.npcKey);
      } else if (kind !== null && w.n[e.npcKey].anim.dead !== true) {
        const voice = reactionOf(e.outcome, kind); // the dead make no sound
        if (voice !== null) playAt(w, voice, e.npcKey, { kind });
      }
      break;
    }
    case "npc-woke": {
      const kind = heard(e.npcKey) && w.n[e.npcKey] !== undefined ? painKindOf(w, w.n[e.npcKey]) : null;
      if (kind !== null && kind !== "robot") playAt(w, "wake", e.npcKey, { kind }); // groggy
      break;
    }
    case "npc-shoved": {
      const kind = e.down && heard(e.npcKey) && w.n[e.npcKey] !== undefined ? painKindOf(w, w.n[e.npcKey]) : null;
      if (kind !== null && kind !== "robot") playAt(w, "grunt", e.npcKey, { kind }); // knocked over
      break;
    }
    case "npc-sparked":
      heard(e.npcKey) && playAt(w, "robotSpark", e.npcKey);
      break;
    case "gun-struck":
      // a charge soaked up, or a round chipping it
      e.what !== "nothing" &&
        heard(e.by) &&
        getAudio().sfx("struck", { ...heardAt(w, e.at), look: w.guns?.lookOf(e.by) });
      break;
    case "door-open":
    case "door-closed": {
      const amount = hearing.moving.get(e.gdKey) ?? 1;
      doorHeard(e.gdKey) && playAtDoor(w, e.key === "door-open" ? "opened" : "closed", e.gdKey, amount);
      break;
    }
    case "door-locked":
    case "door-unlocked":
      doorHeard(e.gdKey) && playAtDoor(w, e.key === "door-locked" ? "lock" : "unlock", e.gdKey);
      break;
    case "door-toggled":
      e.what === "held" && doorHeard(e.gdKey) && playAtDoor(w, e.on ? "hold" : "unhold", e.gdKey);
      break;
    case "door-denied": {
      const now = w.gameTime.now();
      if (!doorHeard(e.gdKey) || now - (hearing.deniedAt.get(e.gdKey) ?? -Infinity) < hearConfig.deniedSecs) break;
      hearing.deniedAt.set(e.gdKey, now);
      playAtDoor(w, "denied", e.gdKey);
      break;
    }
    case "npc-fell":
      heard(e.npcKey) && playAt(w, "fall", e.npcKey);
      break;
    case "corpse-stepped":
      heard(e.npcKey) && playAt(w, "tread", e.npcKey);
      break;
    case "npc-pocketed":
      heard(e.npcKey) && playAt(w, "fallIn", e.npcKey);
      break;
  }
}

function playAtDoor(w: JshCli.WorldState, key: SfxKey, gdKey: Geomorph.GmDoorKey, amount?: number) {
  const door = w.door.byKey[gdKey];
  if (door !== undefined) getAudio().sfx(key, { ...heardAt(w, centreOf(door)), voice: voiceOf(door), amount });
}

/**
 * How they sound wounded: `robot`, `null` for an SCP (no gasp), else their voice's traits as words, e.g.
 * `female muffled scared`, by their skin's `voice` meta, a helmet and being an academic
 */
function painKindOf(w: JshCli.WorldState, npc: JshCli.Npc) {
  const skinKey = npc.skinKey ?? "";
  if (isRobot(w, skinKey)) return "robot";
  if (isScp(w, skinKey)) return null;
  const voice = w.npc.getSkinMeta(skinKey).voice === "female" ? "female" : "male";
  return [voice, isHelmeted(w, npc) && "muffled", isAcademic(w, skinKey) && "scared"].filter(Boolean).join(" ");
}

/** A voice's reaction to a shot's `outcome`: scared, a pacified one gasps. `null` for none */
function reactionOf(outcome: JshCli.ShotOutcome, kind: string): null | SfxKey {
  if (outcome === "pacified") return kind.includes("scared") ? "gasp" : "groan";
  return reactions[outcome] ?? null;
}

/** Each situation `sounds` plays a sound in, by group: the sound, and its sample banks with their clips, else `synth` */
function* soundsInfo() {
  for (const [group, rows] of Object.entries(soundRows)) {
    yield heading(group);
    const samples = (banks: SampleBank[]) => banks.map((bank) => `${bank} ${sampleFiles[bank].length}`).join(", ");
    yield* table(
      ["when", "sound", "samples"],
      rows.map(([when, sound, banks]) => [when, sound, samples(banks) || "synth"]),
    );
  }
}

/** Their gun's ammo kind, which its reload and empty click sound by */
function ammoKindOf(w: JshCli.WorldState, npcKey: string) {
  return w.guns?.roundsOf(npcKey)?.ammo;
}

/** Holds a continuous gun's hum at `npcKey`, let go of `humSecs` after its last shot */
function humWhilst(w: JshCli.WorldState, npcKey: string) {
  const npc = w.n[npcKey];
  if (npc === undefined) return;
  const id = `${npcKey}/beam`;
  getAudio().hold("arc", id, { level: 1, ...heardAt(w, npc.position) });
  hums.get(id)?.();
  hums.set(
    id,
    w.e.after(humSecs, () => {
      hums.delete(id);
      getAudio().release("arc", id);
    }),
  );
}

/** By hold id, the release of a continuous gun's hum, put off by each shot */
const hums = new Map<string, () => void>();
/** What `sounds info` tables, by group: when, the sound (held ones marked), and its banks. Keep in step with `docs/audio.md` */
const soundRows: Record<string, [string, string, SampleBank[]][]> = {
  steps: [["a footfall: the player's, or an npc's near them", "step", ["tile", "tile3", "tile4"]]],
  guns: [
    ["raised", "raise", ["cloth", "grip", "click"]],
    ["lowered", "lower", ["click", "cloth", "grip"]],
    ["stowed, drawn", "holster, draw", ["grip", "click"]],
    ["fired: a cell gun, a firearm", "fire", ["zap", "shotPistol", "shotSmg", "shotShotgun", "shotRifle"]],
    ["a continuous gun firing", "arc (held)", ["zap", "shock", "static", "cloth"]],
    ["empty", "empty", ["click"]],
    ["reloading", "reload", ["click", "cloth", "clunk"]],
  ],
  shots: [
    ["hitting someone", "hit", ["shock"]],
    ["glancing off armour", "armour", ["armour"]],
    ["passing through a ghost", "ghost", ["static"]],
    ["striking a wall, door, obstacle or decor", "struck", []],
  ],
  voices: [
    ["shot: wounded, or pacified if scared", "gasp", ["gaspM", "gaspF"]],
    ["shot: pacified", "groan", ["groanM", "groanF"]],
    ["shot: decked, or knocked over by a shove", "grunt", ["gruntM", "gruntF"]],
    ["shot: koed", "gruntFade", ["gruntM", "gruntF"]],
    ["shot: killed", "gruntCut", ["gruntM", "gruntF"]],
    ["the decked coming round", "wake", ["wakeM", "wakeF"]],
    ["wounded, near the player", "pain (held)", ["breathM", "breathF"]],
    ["held in an attack", "held (held)", ["gaspM", "gaspF", "screamM", "screamF", "groanM", "groanF"]],
    ["clawing at themselves", "whimper (held)", ["gaspM", "gaspF", "groanM", "groanF"]],
  ],
  fire: [
    ["burning, near the player", "fire (held)", []],
    ["alive on fire", "burnScream (held)", ["screamM", "screamF", "gaspM", "gaspF"]],
  ],
  robots: [
    ["shot: hit, wounded or killed", "robotHit", ["armour", "clunk", "zap"]],
    ["a wounded robot twitching", "robotSpark", []],
    ["shot: killed", "robotDown", ["click"]],
    ["a wounded robot moving", "servo (held)", []],
  ],
  body: [
    ["sitting, lying, standing up", "sit, lie, stand", ["cloth"]],
    ["putting an item down", "put", ["armour", "book", "click", "thud"]],
    ["taking an item", "take", ["book", "click", "cloth", "grip"]],
    ["falling dead", "fall", ["book", "armour", "click", "cloth", "thud"]],
    ["a foot on a corpse", "tread", ["thud", "cloth"]],
  ],
  doors: [
    ["moving", "door (held)", []],
    ["opened, shut", "opened, closed", ["clunk"]],
    ["locked, unlocked", "lock, unlock", ["lock"]],
    ["held, let go", "hold, unhold", ["click"]],
    ["refusing someone", "denied", []],
  ],
  scps: [
    ["scp-017 near, engulfing", "shadow, engulf (held)", []],
    ["scp-035's host near", "decay (held)", []],
    ["scp-049 near", "doctor (held)", ["ponder"]],
    ["a 049-2 near, clawing", "ghoul, claw (held)", ["scream", "tear"]],
    ["scp-096 calm, raging, mauling", "sobs, wail, maul (held)", ["sob", "scream", "tear"]],
    ["scp-610 near", "flesh (held)", ["breathM"]],
    ["scp-106 slashing, hauling", "slash, haul (held)", ["tear"]],
    ["scp-457 setting someone alight", "ignite (held)", []],
    ["scp-1000 pounding someone", "pound (held)", ["thud", "tear", "armour"]],
    ["a portal open", "portal (held)", []],
    ["psi raised", "chant (held)", ["psi"]],
  ],
};

/** A shot's outcome's voice: a gasp as a wound lands, a grunt knocked down, cut off killed, fading out cold */
const reactions: Partial<Record<JshCli.ShotOutcome, SfxKey>> = {
  wounded: "gasp",
  decked: "grunt",
  koed: "gruntFade",
  kill: "gruntCut",
};
/** Game seconds a continuous gun's hum outlasts its last shot */
const humSecs = 0.25;

function playAt(w: JshCli.WorldState, key: SfxKey, npcKey: string, opts: SfxOpts = {}) {
  const npc = w.n[npcKey];
  if (npc !== undefined) getAudio().sfx(key, { ...heardAt(w, npc.position), ...opts });
}

/** Panned by where `at` is across the view, quieter the further it is from the view's centre, at the World's speed */
function heardAt(
  w: JshCli.WorldState,
  at: { x: number; z: number },
): Required<Pick<SfxOpts, "pan" | "gain" | "speed">> {
  const centre = w.view.controls?.target ?? w.r3f.camera.position;
  const [dx, dz] = [at.x - centre.x, at.z - centre.z];
  return {
    pan: panOf(w, dx, dz),
    gain: 1 / (1 + Math.max(0, Math.hypot(dx, dz) - heardConfig.nearMetres) / heardConfig.falloffMetres),
    speed: w.gameTime.scale,
  };
}

/** A pan for an offset `dx, dz` on the ground, by how far it lies along the camera's right */
function panOf(w: JshCli.WorldState, dx: number, dz: number) {
  const e = w.r3f.camera.matrixWorld.elements;
  const across = (dx * e[0] + dz * e[2]) / (Math.hypot(e[0], e[2]) || 1);
  return Math.max(-1, Math.min(1, across / heardConfig.panMetres)) * heardConfig.maxPan;
}

const heardConfig = {
  /** Metres across the view at which a sound is panned furthest */
  panMetres: 8,
  maxPan: 0.8,
  /** Within this, a sound is at full level */
  nearMetres: 4,
  /** Metres beyond `nearMetres` at which a sound is at half level */
  falloffMetres: 8,
};
