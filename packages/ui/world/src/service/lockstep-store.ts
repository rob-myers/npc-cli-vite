import { createSavedFiles, type SavedSource } from "./saved-files";
import type { MapStage } from "./storage";

/**
 * Lockstep recordings: one gzipped format, kept in IndexedDB or as `public/lockstep/{name}.lockstep` (`docs/lockstep.md`).
 * The latest is always IndexedDB's. Named ones are public files in DEV, unless asked otherwise.
 */
export const lockstepStore = {
  /** Every recording: the latest, IndexedDB's named ones, then public ones */
  async list(): Promise<LockstepEntry[]> {
    const named = await files.list();
    const latest = await files.db.get(latestKey);
    return latest === undefined ? named : [{ name: latestName, source: "latest", info: latest.info }, ...named];
  },
  /** `name`'s recording, IndexedDB's before a public one's, else `null`. Without a name, the latest */
  async load(name: string = latestName): Promise<null | { rec: LockstepRecording; source: LockstepSource }> {
    if (name === latestName) {
      await files.migrated();
      const latest = await files.db.get(latestKey);
      return latest === undefined ? null : { rec: await decodeRecording(latest.bytes), source: "latest" };
    }
    const found = await files.load(name);
    return found === null ? null : { rec: await decodeRecording(found.bytes), source: found.source };
  },
  /** Forgets `name`: IndexedDB's, else in DEV its public file. Whether there was one */
  async remove(name: string): Promise<boolean> {
    if (name !== latestName) return files.remove(name);
    await files.migrated();
    if ((await files.db.get(latestKey)) === undefined) return false;
    await files.db.delete(latestKey);
    return true;
  },
  /** Keeps `rec` as the latest, or as `name`: a public file in DEV unless `toDb`. Its size in bytes, and where */
  async save(rec: LockstepRecording, name: string = latestName, toDb = false) {
    const bytes = await encodeRecording(rec);
    const kept = { bytes, info: infoOf(rec, bytes.length) };
    if (name !== latestName) return { bytes: bytes.length, where: await files.save(name, kept, toDb) };
    await files.migrated();
    await files.db.put(latestKey, kept);
    return { bytes: bytes.length, where: "IndexedDB" };
  },
};

/** Whether a move is one of its own, which a replay asks. Else the World asked it, and will again (`src`) */
export const isLockstepInput = ({ src = "move" }: Pick<JshCli.MoveOpts, "src">) => src === "move";

/** Its size and length, as listed: from its header alone */
export function infoOf(rec: Omit<LockstepRecording, "steps"> & { stepCount: number }, bytes: number): LockstepInfo;
export function infoOf(rec: LockstepRecording, bytes: number): LockstepInfo;
export function infoOf(
  rec: LockstepRecording | (Omit<LockstepRecording, "steps"> & { stepCount: number }),
  bytes: number,
) {
  const stepCount = "steps" in rec ? rec.steps.length : rec.stepCount;
  return {
    mapKey: rec.mapKey,
    hz: rec.hz,
    steps: stepCount,
    npcs: rec.npcKeys.length,
    moves: rec.moves.filter(({ opts }) => isLockstepInput(opts)).length,
    acts: rec.acts.length,
    bytes,
  } satisfies LockstepInfo;
}

/**
 * One buffer, gzipped: a u32 header length, the JSON header, then each step's changed npcs.
 * A step has a byte per npc, set if they changed, then each changed one's hash and float32 fields
 */
export async function encodeRecording(rec: LockstepRecording) {
  const { steps, ...rest } = rec;
  const header = new TextEncoder().encode(JSON.stringify({ ...rest, version, stepCount: steps.length }));
  const width = lockstepStateFields.length;
  const npcs = rec.npcKeys.length;
  const masks = steps.map((step, s) =>
    Array.from({ length: npcs }, (_, i) => s === 0 || step.hashes[i] !== steps[s - 1].hashes[i]),
  );
  const rows = masks.reduce((sum, mask) => sum + mask.filter(Boolean).length, 0);
  const buffer = new ArrayBuffer(4 + header.length + steps.length * npcs + rows * (4 + width * 4));
  const view = new DataView(buffer);
  const bytes = new Uint8Array(buffer);
  view.setUint32(0, header.length, true);
  bytes.set(header, 4);
  let at = 4 + header.length;
  steps.forEach((step, s) => {
    masks[s].forEach((on, i) => void (bytes[at + i] = on ? 1 : 0));
    at += npcs;
    masks[s].forEach((on, i) => {
      if (on === false) return;
      view.setUint32(at, step.hashes[i], true);
      at += 4;
      for (let j = 0; j < width; j++, at += 4) view.setFloat32(at, step.values[i * width + j], true);
    });
  });
  return gzip(bytes);
}

export async function decodeRecording(gzipped: Uint8Array<ArrayBuffer>): Promise<LockstepRecording> {
  const bytes = await gunzip(gzipped);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const headerLength = view.getUint32(0, true);
  const {
    stepCount,
    version: from,
    ...header
  } = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + headerLength))) as Omit<LockstepRecording, "steps"> & {
    stepCount: number;
    version: number;
  };
  const width = lockstepStateFields.length;
  const npcs = header.npcKeys.length;
  const steps: LockstepStep[] = [];
  /** Version 1 kept each changed row as float64s, from which the hash is exact */
  let rows = from === 1 ? new Float64Array(npcs * width) : null;
  let at = 4 + headerLength;
  for (let s = 0; s < stepCount; s++) {
    const mask = bytes.subarray(at, at + npcs);
    at += npcs;
    if (rows !== null) {
      rows = rows.slice();
      for (let i = 0; i < npcs; i++)
        if (mask[i] !== 0) for (let j = 0; j < width; j++, at += 8) rows[i * width + j] = view.getFloat64(at, true);
      steps.push(lockstepStepOf(rows));
      continue;
    }
    const prev = steps[s - 1];
    const step = {
      hashes: prev?.hashes.slice() ?? new Uint32Array(npcs),
      values: prev?.values.slice() ?? new Float32Array(npcs * width),
    };
    for (let i = 0; i < npcs; i++) {
      if (mask[i] === 0) continue;
      step.hashes[i] = view.getUint32(at, true);
      at += 4;
      for (let j = 0; j < width; j++, at += 4) step.values[i * width + j] = view.getFloat32(at, true);
    }
    steps.push(step);
  }
  const acts = (header.acts ?? []).map((act) => actOf(act, header.playerKey ?? null)).filter((act) => act !== null);
  return { ...emptyParts, ...header, acts, steps };
}

/** An action as kept, with its npc: an older recording's are the player's, renamed as they now are */
function actOf(kept: { step: number; npcKey?: null | string; action: unknown }, playerKey: null | string) {
  const { step } = kept;
  const npcKey = kept.npcKey !== undefined ? kept.npcKey : playerKey;
  const old = kept.action as { type: string } & Record<string, unknown>;
  const action = ((): null | JshCli.NpcAction => {
    if (kept.npcKey !== undefined) return old as JshCli.NpcAction;
    switch (old.type) {
      case "look":
        return { type: "look", at: { x: old.x as number, y: old.z as number }, hold: legacyLookSecs };
      case "lookAlong":
        return { type: "look", at: old.turn as number, hold: legacyLookSecs };
      case "run":
        return { type: "hurry", on: old.on as boolean, tap: true };
      case "release":
        return { type: "ceaseFire" };
      case "gun":
      case "gaze":
      case "tether":
      case "unlock":
      case "aimLock":
      case "lookKeys":
        return null; // a player's binding, not kept as an action
      default:
        return old as JshCli.NpcAction;
    }
  })();
  return action === null ? null : { step, npcKey, action };
}

/** A step as kept from each npc's float64 fields, `lockstepStateFields` to an npc */
export function lockstepStepOf(rows: Float64Array): LockstepStep {
  const width = lockstepStateFields.length;
  const hashes = Uint32Array.from({ length: rows.length / width }, (_, i) =>
    lockstepHash(rows.subarray(i * width, (i + 1) * width)),
  );
  return { hashes, values: Float32Array.from(rows) };
}

/** An npc's fields hashed bit for bit (FNV-1a), so any change shows */
export function lockstepHash(row: Float64Array) {
  const words = new Uint32Array(row.buffer, row.byteOffset, row.length * 2);
  let hash = 2166136261;
  for (const word of words) hash = Math.imul(hash ^ word, 16777619) >>> 0;
  return hash;
}

async function gzip(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Moves localStorage's recordings in, from before IndexedDB */
async function migrate(putNamed: PutRecording, put: PutRecording) {
  for (const key of Object.keys(localStorage).filter((k) => k.startsWith(legacyPrefix))) {
    try {
      const json = localStorage.getItem(key);
      if (json !== null) {
        const rec = fromLegacy(json);
        const bytes = await encodeRecording(rec);
        const kept = { bytes, info: infoOf(rec, bytes.length) };
        if (key === `${legacyPrefix}last`) await put(latestKey, kept);
        else await putNamed(key.slice(`${legacyPrefix}saved:`.length), kept);
      }
    } catch (e) {
      console.warn(`lockstep: could not migrate ${key}`, e);
    }
    localStorage.removeItem(key);
  }
}

/** A recording as localStorage kept it: its steps base64, Float64s `width` to a step */
function fromLegacy(json: string): LockstepRecording {
  const { steps, width, ...rec } = JSON.parse(json) as Omit<LockstepRecording, "steps"> & {
    steps: string;
    width: number;
  };
  const all = new Float64Array(Uint8Array.from(atob(steps), (c) => c.charCodeAt(0)).buffer);
  const split = Array.from({ length: width === 0 ? 0 : all.length / width }, (_, i) =>
    lockstepStepOf(all.slice(i * width, (i + 1) * width)),
  );
  return { ...emptyParts, ...rec, steps: split };
}

/** Per npc per step: where, facing, velocity, and the velocity they want */
export const lockstepStateFields = ["x", "z", "angle", "vx", "vz", "want x", "want z"];

/** The name the latest recording goes by */
export const latestName = "latest";

const latestKey = "last";
/** localStorage's keys, before IndexedDB */
const legacyPrefix = "lockstep:";
const version = 2;
/** Seconds an older recording's look lasted: the player's tap */
const legacyLookSecs = 1.2;

/** What an older recording lacks */
const emptyParts = {
  stage: null,
  playerKey: null,
  acts: [],
  samples: [],
  stalls: null,
} satisfies Partial<LockstepRecording>;

const files = createSavedFiles<LockstepInfo>({
  ...{ kind: "lockstep", dbName: "lockstep", storeName: "recordings", extension: ".lockstep" },
  nameRegex: /^[\w-]+$/,
  migrate,
});

type PutRecording = (key: string, kept: { bytes: Uint8Array<ArrayBuffer>; info: LockstepInfo }) => Promise<unknown>;

export type LockstepRecording = {
  mapKey: string;
  hz: number;
  /** Where each npc on the navmesh stood and faced */
  start: { npcKey: string; x: number; y: number; angle: number; wallRest?: number }[];
  /** Each door's open ratio, by gdKey */
  doors: { [gdKey: string]: number };
  /** The map's state as recording began, set by a replay. `null` in an older one */
  stage: null | MapStage;
  /** Who was the player */
  playerKey: null | string;
  /** Whether firing spent nothing, as recording began: a World setting, not the stage's. Absent in an older one */
  infiniteAmmo?: boolean;
  npcKeys: string[];
  /**
   * Each move, after how many steps: the World's own too, told by `src`, which a replay skips.
   * `late`: asked whilst paused, so it set off after that step's actions
   */
  moves: { step: number; opts: JshCli.MoveOpts; late?: true }[];
  /** Each of the player's actions, after how many steps */
  /** Each action asked for, by whom (`null`: no one, e.g. a game master's door), after how many steps */
  acts: { step: number; npcKey: null | string; action: JshCli.NpcAction }[];
  /** The player's per-tick input whenever it changed, read in the tick after `step` */
  samples: { step: number; sample: JshCli.PlayerSample }[];
  /** How long worker requests held game time */
  stalls: null | { requests: number; frames: number; ms: number; most: number };
  /** Each step's npcs, in `npcKeys` order */
  steps: LockstepStep[];
};

/** Each npc's fields hashed, to tell any change, and as float32s, to show one */
export type LockstepStep = { hashes: Uint32Array; values: Float32Array };

export type LockstepInfo = {
  mapKey: string;
  hz: number;
  steps: number;
  npcs: number;
  moves: number;
  acts: number;
  bytes: number;
};

export type LockstepSource = "latest" | SavedSource;

export type LockstepEntry = { name: string; source: LockstepSource; info: LockstepInfo };
