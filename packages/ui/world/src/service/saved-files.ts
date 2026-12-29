/**
 * Named files of one kind, each in IndexedDB or as `public/{kind}/{name}{extension}`: a public file in DEV, unless asked otherwise.
 * The dev server lists, writes and deletes public ones (`scripts/src/vite-plugin-saved-files.ts`). In prod they are read-only
 */
export function createSavedFiles<Info>({ kind, dbName, storeName, extension, nameRegex, migrate }: Opts<Info>) {
  type Kept = { bytes: Uint8Array<ArrayBuffer>; info: Info };
  const apiPath = `/api/${kind}`;
  const publicDir = `${import.meta.env.BASE_URL}${kind}/`;
  const fileUrl = (name: string) => `${apiPath}/file/${encodeURIComponent(name)}`;
  let dbPromise: undefined | Promise<IDBDatabase>;
  let migration: undefined | Promise<void>;

  const open = () =>
    (dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(storeName);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    }));

  /** Runs `run` on the store in one transaction, resolving with its request's result */
  async function request<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>) {
    const db = await open();
    return new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(storeName, mode).objectStore(storeName));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  /** IndexedDB by key, for what is never a public file, e.g. the latest recording */
  const db = {
    get: (key: string) => request<undefined | Kept>("readonly", (s) => s.get(key)),
    put: (key: string, kept: Kept) => request("readwrite", (s) => s.put(kept, key)),
    delete: (key: string) => request("readwrite", (s) => s.delete(key)),
    keys: async () => (await request("readonly", (s) => s.getAllKeys())).map(String),
  };

  /** The public ones by name: the dev server's, else the build's index */
  async function listPublic(): Promise<Record<string, Info>> {
    try {
      const res = await fetch(import.meta.env.DEV ? apiPath : `${publicDir}index.json`, { cache: "no-store" });
      return res.ok ? ((await res.json()) as Record<string, Info>) : {};
    } catch {
      return {};
    }
  }

  return {
    db,
    /** Moves in what an older version kept elsewhere, once per page load */
    migrated: () =>
      (migration ??= migrate?.((name, kept) => db.put(`${savedPrefix}${name}`, kept), db.put) ?? Promise.resolve()),
    /** Every named one: IndexedDB's, then public ones */
    async list(): Promise<SavedFile<Info>[]> {
      await this.migrated();
      const out: SavedFile<Info>[] = [];
      const keys = (await db.keys()).filter((k) => k.startsWith(savedPrefix)).sort();
      const kept = await Promise.all(keys.map(db.get)); // asked together, not one after another
      keys.forEach((key, i) => {
        const info = kept[i]?.info;
        if (info !== undefined) out.push({ name: key.slice(savedPrefix.length), source: "db", info });
      });
      const listed = await listPublic();
      for (const name of Object.keys(listed).sort()) out.push({ name, source: "public", info: listed[name] });
      return out;
    },
    /** `name`'s bytes, IndexedDB's before a public one's, else `null` */
    async load(name: string): Promise<null | { bytes: Uint8Array<ArrayBuffer>; source: SavedSource }> {
      await this.migrated();
      const kept = await db.get(`${savedPrefix}${name}`);
      if (kept !== undefined) return { bytes: kept.bytes, source: "db" };
      if (nameRegex.test(name) === false) return null;
      const res = await fetch(`${publicDir}${name}${extension}`, { cache: "no-store" }).catch(() => null);
      // a dev server answers a missing public file with the app's html
      if (res?.ok !== true || res.headers.get("content-type")?.includes("text/html") === true) return null;
      return { bytes: new Uint8Array(await res.arrayBuffer()), source: "public" };
    },
    /** Forgets `name`: IndexedDB's, else in DEV its public file. Whether there was one */
    async remove(name: string): Promise<boolean> {
      await this.migrated();
      const key = `${savedPrefix}${name}`;
      if ((await db.get(key)) !== undefined) {
        await db.delete(key);
        return true;
      }
      return import.meta.env.DEV && (await fetch(fileUrl(name), { method: "DELETE" })).ok;
    },
    /** Keeps `name`: a public file in DEV unless `toDb`, else in IndexedDB. Returns where */
    async save(name: string, kept: Kept, toDb = false): Promise<string> {
      await this.migrated();
      if (nameRegex.test(name) === false) throw Error(`${kind}: bad name: ${name}`);
      const key = `${savedPrefix}${name}`;
      if (import.meta.env.DEV === false || toDb) {
        await db.put(key, kept);
        return "IndexedDB";
      }
      const res = await fetch(fileUrl(name), { method: "POST", body: kept.bytes });
      if (res.ok === false) throw Error(`${kind}: save ${name}: ${(await res.text()) || res.status}`);
      await db.delete(key); // else an older one there is loaded instead
      return `public/${kind}/${name}${extension}`;
    },
  };
}

const savedPrefix = "saved:";

type Opts<Info> = {
  /** Its folder in `public`, and its dev server path `/api/{kind}` */
  kind: string;
  dbName: string;
  storeName: string;
  extension: string;
  /** As the dev server's plugin tests too */
  nameRegex: RegExp;
  migrate?(
    putNamed: (name: string, kept: { bytes: Uint8Array<ArrayBuffer>; info: Info }) => Promise<unknown>,
    put: (key: string, kept: { bytes: Uint8Array<ArrayBuffer>; info: Info }) => Promise<unknown>,
  ): Promise<void>;
};

export type SavedSource = "db" | "public";

export type SavedFile<Info> = { name: string; source: SavedSource; info: Info };
