import { createSavedFiles, type SavedFile } from "./saved-files";
import { type MapStage, takeLegacyMapSaves } from "./storage";

/** A map's named states, e.g. `public/level/{mapKey}/{name}.json` in DEV (`docs/jsh-commands.md`, Saving a level) */
export const levelStore = {
  /** Map `mapKey`'s: IndexedDB's, then public ones */
  async list(mapKey: string): Promise<LevelSave[]> {
    const prefix = `${mapKey}/`;
    return (await files.list()).flatMap((file) =>
      file.name.startsWith(prefix) ? { ...file, name: file.name.slice(prefix.length) } : [],
    );
  },
  async load(mapKey: string, name: string): Promise<null | MapStage> {
    const found = await files.load(`${mapKey}/${name}`);
    return found === null ? null : (JSON.parse(new TextDecoder().decode(found.bytes)) as MapStage);
  },
  /** Whether there was one */
  remove: (mapKey: string, name: string) => files.remove(`${mapKey}/${name}`),
  /** Moves map `from`'s to `to`, each staying where it is kept */
  async renameMap(from: string, to: string) {
    // public ones first: one of the same name in IndexedDB would hide them
    for (const { name, source } of (await levelStore.list(from)).reverse()) {
      const stage = await levelStore.load(from, name);
      if (stage === null) continue;
      await levelStore.save(to, name, stage, source === "db");
      await levelStore.remove(from, name);
    }
  },
  /** Returns where it is kept */
  save: (mapKey: string, name: string, stage: MapStage, toDb = false) =>
    files.save(`${mapKey}/${name}`, keptOf(stage), toDb),
};

function keptOf(stage: MapStage) {
  const bytes = new TextEncoder().encode(`${JSON.stringify(stage, null, 2)}\n`);
  return { bytes, info: { npcs: stage.npcs?.npcs.length ?? 0, bytes: bytes.length } };
}

const files = createSavedFiles<LevelInfo>({
  ...{ kind: "level", dbName: "level", storeName: "saves", extension: ".json" },
  nameRegex: /^[\w+-]+\/[\w-]+$/,
  async migrate(putNamed) {
    await takeLegacyMapSaves((mapKey, name, stage) => putNamed(`${mapKey}/${name}`, keptOf(stage)));
  },
});

export type LevelInfo = { npcs: number; bytes: number };

export type LevelSave = SavedFile<LevelInfo>;
