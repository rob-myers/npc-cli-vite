import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Plugin } from "vite";

import { PROJECT_ROOT } from "./const.ts";

const PUBLIC_DIR = path.join(PROJECT_ROOT, "packages/app/public");

/**
 * Named files kept as `public/{kind}/{name}{extension}`: lockstep recordings and levels.
 * In DEV it lists, saves and deletes them, for the World's `service/saved-files.ts`. A build emits `{kind}/index.json`, their list.
 */
export function savedFilesPlugin(): Plugin {
  return {
    name: "saved-files",

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = decodeURIComponent(req.url?.split("?")[0] ?? "");
        const kind = kinds.find(({ key }) => url === `/api/${key}` || url.startsWith(`/api/${key}/file/`));
        if (kind === undefined) return next();
        res.setHeader("Cache-Control", "no-store");
        try {
          if (url === `/api/${kind.key}` && req.method === "GET") {
            res.setHeader("Content-Type", "application/json");
            return res.end(JSON.stringify(readIndex(kind)));
          }
          const name = url.slice(`/api/${kind.key}/file/`.length);
          if (!kind.nameRegex.test(name)) {
            res.statusCode = 400;
            return res.end(`invalid ${kind.key} name: ${name}`);
          }
          const filePath = path.join(PUBLIC_DIR, kind.key, `${name}${kind.extension}`);
          if (req.method === "POST") {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            const bytes = Buffer.concat(chunks);
            kind.infoOf(bytes); // refuses what it cannot read
            fs.mkdirSync(path.dirname(filePath), { recursive: true });
            fs.writeFileSync(filePath, bytes);
            return res.end("saved");
          }
          if (req.method === "DELETE") {
            if (!fs.existsSync(filePath)) {
              res.statusCode = 404;
              return res.end(`none saved: ${name}`);
            }
            fs.rmSync(filePath);
            return res.end("removed");
          }
          res.statusCode = 404;
          res.end("not found");
        } catch (e) {
          res.statusCode = 500;
          res.end(e instanceof Error ? e.message : String(e));
        }
      });
    },

    generateBundle() {
      for (const kind of kinds)
        this.emitFile({ type: "asset", fileName: `${kind.key}/index.json`, source: JSON.stringify(readIndex(kind)) });
    },
  };
}

/** Each file's listing, by name. One that cannot be read is skipped with a warning */
function readIndex({ key, extension, nameRegex, infoOf }: Kind) {
  const index: Record<string, object> = {};
  const dir = path.join(PUBLIC_DIR, key);
  if (!fs.existsSync(dir)) return index;
  for (const filename of fs.readdirSync(dir, { recursive: true, encoding: "utf8" })) {
    const name = filename.slice(0, -extension.length).replaceAll(path.sep, "/");
    if (!filename.endsWith(extension) || !nameRegex.test(name)) continue;
    try {
      index[name] = infoOf(fs.readFileSync(path.join(dir, filename)));
    } catch (e) {
      console.warn(`[${key}] skipped ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return index;
}

/** A recording's listing, from its header: as `infoOf` in `service/lockstep-store.ts` */
function lockstepInfoOf(gzipped: Buffer) {
  const bytes = zlib.gunzipSync(gzipped);
  const header = JSON.parse(bytes.subarray(4, 4 + bytes.readUInt32LE(0)).toString("utf8")) as LockstepHeader;
  return {
    mapKey: header.mapKey,
    hz: header.hz,
    steps: header.stepCount,
    npcs: header.npcKeys.length,
    moves: header.moves.length,
    acts: header.acts.length,
    bytes: gzipped.length,
  };
}

/** A level's listing: as `LevelInfo` in `service/level-store.ts` */
function levelInfoOf(bytes: Buffer) {
  const stage = JSON.parse(bytes.toString("utf8")) as { npcs: null | { npcs: unknown[] } };
  return { npcs: stage.npcs?.npcs.length ?? 0, bytes: bytes.length };
}

/** `nameRegex` is as in the World's stores. A level's is `{mapKey}/{name}` */
const kinds: Kind[] = [
  { key: "lockstep", extension: ".lockstep", nameRegex: /^[\w-]+$/, infoOf: lockstepInfoOf },
  { key: "level", extension: ".json", nameRegex: /^[\w+-]+\/[\w-]+$/, infoOf: levelInfoOf },
];

type Kind = { key: string; extension: string; nameRegex: RegExp; infoOf(bytes: Buffer): object };

type LockstepHeader = {
  mapKey: string;
  hz: number;
  stepCount: number;
  npcKeys: string[];
  moves: unknown[];
  acts: unknown[];
};
