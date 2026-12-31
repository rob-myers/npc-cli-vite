import { createSavedFiles, type SavedSource } from "./saved-files";
import type { MapStage } from "./storage";

/**
 * Lockstep recordings: gzipped JSON, kept in IndexedDB or as `public/lockstep/{name}.json.gz` (`docs/lockstep.md`).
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
      const latest = await files.db.get(latestKey);
      return latest === undefined ? null : { rec: await decodeRecording(latest.bytes), source: "latest" };
    }
    const found = await files.load(name);
    return found === null ? null : { rec: await decodeRecording(found.bytes), source: found.source };
  },
  /** Forgets `name`: IndexedDB's, else in DEV its public file. Whether there was one */
  async remove(name: string): Promise<boolean> {
    if (name !== latestName) return files.remove(name);
    if ((await files.db.get(latestKey)) === undefined) return false;
    await files.db.delete(latestKey);
    return true;
  },
  /** Keeps `rec` as the latest, or as `name`: a public file in DEV unless `toDb`. Its size in bytes, and where */
  async save(rec: LockstepRecording, name: string = latestName, toDb = false) {
    const bytes = await encodeRecording(rec);
    const kept = { bytes, info: infoOf(rec, bytes.length) };
    if (name !== latestName) return { bytes: bytes.length, where: await files.save(name, kept, toDb) };
    await files.db.put(latestKey, kept);
    return { bytes: bytes.length, where: "IndexedDB" };
  },
};

/** Whether a move is one of its own, which a replay asks. Else the World asked it, and will again (`src`) */
export const isLockstepInput = ({ src = "move" }: Pick<JshCli.MoveOpts, "src">) => src === "move";

/** Its size and length, as listed */
function infoOf(rec: LockstepRecording, bytes: number): LockstepInfo {
  return {
    mapKey: rec.mapKey,
    hz: rec.hz,
    steps: rec.steps.length,
    npcs: rec.npcKeys.length,
    moves: rec.moves.filter(({ opts }) => isLockstepInput(opts)).length,
    acts: rec.acts.length,
    bytes,
  };
}

/** Gzipped JSON: all but its steps as they are, then a hash per step, and each npc's `changes` */
export async function encodeRecording(rec: LockstepRecording) {
  const { steps, ...rest } = rec;
  const hashes = toBase64(new Uint8Array(Uint16Array.from(steps, ({ hash }) => hash).buffer));
  const changes = Object.fromEntries(rec.npcKeys.map((npcKey, i) => [npcKey, changesOf(steps, i)]));
  const kept: Kept = { ...rest, version, stepCount: steps.length, fieldUnit, hashes, changes };
  return gzip(new TextEncoder().encode(JSON.stringify(kept)));
}

/** The steps where npc `i`'s rounded fields changed, by column */
function changesOf(steps: LockstepStep[], i: number): Changes {
  const width = lockstepStateFields.length;
  const at: number[] = [];
  const rows: (null | number)[][] = [];
  steps.forEach(({ values }, s) => {
    const row = Array.from(values.subarray(i * width, (i + 1) * width), unitsOf);
    const last = rows.at(-1);
    if (last?.every((x, j) => x === row[j])) return;
    at.push(s + 1);
    rows.push(row);
  });
  const columns = lockstepStateFields.map((field, j) => {
    const deltas = deltasOf(rows.map((row) => row[j]));
    return [field, steadyFields.has(field) ? deltasOf(deltas) : deltas];
  });
  return { step: deltasOf(at) as number[], fields: Object.fromEntries(columns) };
}

/** A field as a whole number of `fieldUnit`s, never `-0`. `null` for an npc gone */
export const unitsOf = (value: number) => (Number.isFinite(value) ? Math.round(value / fieldUnit) + 0 : null);

/** Each whole number less the one before, so `sumsOf` gives them back exactly. `null` is passed over */
function deltasOf(xs: (null | number)[]) {
  let last = 0;
  return xs.map((x) => {
    if (x === null) return null;
    const delta = x - last;
    last = x;
    return delta;
  });
}

function sumsOf(deltas: (null | number)[]) {
  let sum = 0;
  return deltas.map((delta) => (delta === null ? null : (sum += delta)));
}

/** The steps from `hashes` and `changes` */
function stepsOf({ npcKeys, stepCount, fieldUnit: unit, hashes, changes }: Kept) {
  const width = lockstepStateFields.length;
  const hashAt = new Uint16Array(fromBase64(hashes).buffer);
  const npcs = npcKeys.map((npcKey) => {
    const { step, fields } = changes[npcKey];
    const columns = lockstepStateFields.map((field) => {
      const sums = sumsOf(fields[field]);
      return steadyFields.has(field) ? sumsOf(sums) : sums;
    });
    return { rowAt: new Map(sumsOf(step).map((s, row) => [s, row])), columns };
  });
  const steps: LockstepStep[] = [];
  for (let s = 0; s < stepCount; s++) {
    const values = steps[s - 1]?.values.slice() ?? new Float32Array(npcs.length * width);
    npcs.forEach(({ rowAt, columns }, i) => {
      const row = rowAt.get(s + 1);
      if (row === undefined) return;
      columns.forEach((column, j) => void (values[i * width + j] = (column[row] ?? Number.NaN) * unit));
    });
    steps.push({ hash: hashAt[s], values });
  }
  return steps;
}

export async function decodeRecording(kept: Uint8Array<ArrayBuffer>): Promise<LockstepRecording> {
  const gzipped = kept[0] === 0x1f && kept[1] === 0x8b; // a server may unzip a `.gz` on its way here
  const bytes = gzipped ? await gunzip(kept) : kept;
  const json = JSON.parse(new TextDecoder().decode(bytes)) as Kept;
  if (json.version !== version) throw Error(`lockstep: cannot read version ${json.version}`);
  const { version: _v, stepCount: _s, fieldUnit: _u, hashes: _h, changes: _c, ...rest } = json;
  return { ...rest, steps: stepsOf(json) };
}

/** A step as kept from each npc's float64 fields, `lockstepStateFields` to an npc */
export const lockstepStepOf = (rows: Float64Array): LockstepStep => ({
  hash: lockstepHash(rows),
  values: Float32Array.from(rows),
});

/** Everyone's fields hashed bit for bit, to 16 bits, so any change shows. One missed by chance shows a step later */
export function lockstepHash(rows: Float64Array) {
  const width = lockstepStateFields.length;
  return hashOfHashes(
    Uint32Array.from({ length: rows.length / width }, (_, i) =>
      fnv1a(new Uint32Array(rows.buffer, rows.byteOffset + i * width * 8, width * 2)),
    ),
  );
}

/** One hash of each npc's, to 16 bits */
function hashOfHashes(hashes: Uint32Array) {
  const hash = fnv1a(hashes);
  return (hash ^ (hash >>> 16)) & 0xffff;
}

function fnv1a(words: Uint32Array) {
  let hash = 2166136261;
  for (const word of words) hash = Math.imul(hash ^ word, 16777619) >>> 0;
  return hash;
}

const toBase64 = (bytes: Uint8Array) => btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(""));
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function gzip(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new CompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function gunzip(bytes: Uint8Array<ArrayBuffer>) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Per npc per step: where, facing, velocity, and the velocity they want */
export const lockstepStateFields = ["x", "z", "angle", "vx", "vz", "want x", "want z"];

/** The name the latest recording goes by */
export const latestName = "latest";

const latestKey = "last";
const version = 5;
/** A kept field's precision, in metres, radians or m/s: only shown, as the hash tells any change */
export const fieldUnit = 1e-4;
/** Fields that change steadily as they walk or turn, so kept as the change in their change */
const steadyFields = new Set(["x", "z", "angle"]);
const files = createSavedFiles<LockstepInfo>({
  ...{ kind: "lockstep", dbName: "lockstep", storeName: "recordings", extension: ".json.gz" },
  nameRegex: /^[\w-]+$/,
});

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
  /** Whether the player's strafe was on, as recording began: not the stage's either. Absent in an older one */
  strafe?: boolean;
  /** The shot debug badge as recording began: whether shown, its outcome, and **auto**. Absent in an older one */
  shotDebug?: { shown: boolean; forceShot: JshCli.ShotOutcome; shotAuto: boolean };
  npcKeys: string[];
  /**
   * Each move, after how many steps: the World's own too, told by `src`, which a replay skips.
   * `late`: asked whilst paused, so it set off after that step's actions
   */
  moves: { step: number; opts: JshCli.MoveOpts; late?: true }[];
  /** Each action asked for, by whom (`null`: no one, e.g. a game master's door), after how many steps */
  acts: { step: number; npcKey: null | string; action: JshCli.NpcAction }[];
  /** The player's per-tick input whenever it changed, read in the tick after `step` */
  samples: { step: number; sample: JshCli.PlayerSample }[];
  /** How long worker requests held game time */
  stalls: null | { requests: number; frames: number; ms: number; most: number };
  /** Each step's npcs, in `npcKeys` order */
  steps: LockstepStep[];
};

/** Everyone's fields hashed, to tell any change, and each npc's rounded, to show one: float32s till saved, then to `fieldUnit` */
export type LockstepStep = { hash: number; values: Float32Array };

/** A recording as kept, before gzip */
type Kept = Omit<LockstepRecording, "steps"> & {
  version: number;
  stepCount: number;
  /** What `changes`' fields are in units of */
  fieldUnit: number;
  /** Each step's hash, as base64 of 16 bits, low byte first */
  hashes: string;
  changes: { [npcKey: string]: Changes };
};

/** An npc's changes by column. Numbers are each less the one before, the first as it is */
type Changes = {
  /** The steps they changed at, from `1` */
  step: number[];
  /** By `lockstepStateFields`, in `fieldUnit`s: `null` once gone. `steadyFields` are less the one before twice over */
  fields: { [field: string]: (null | number)[] };
};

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
