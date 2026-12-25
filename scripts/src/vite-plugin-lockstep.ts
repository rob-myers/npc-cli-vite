import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import type { Plugin } from "vite";

import { PROJECT_ROOT } from "./const.ts";

const LOCKSTEP_DIR = path.join(PROJECT_ROOT, "packages/app/public/lockstep");
/** As `lockstepApiPath` in the World's `service/lockstep-store.ts` */
const API_PATH = "/api/lockstep";
const FILE_PREFIX = `${API_PATH}/file/`;
const EXTENSION = ".lockstep";

/**
 * Lockstep recordings kept as `public/lockstep/{name}.lockstep` (`docs/lockstep.md`).
 * In DEV it lists, saves and deletes them. A build emits `lockstep/index.json`, their list.
 */
export function lockstepPlugin(): Plugin {
  return {
    name: "lockstep",

    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = decodeURIComponent(req.url?.split("?")[0] ?? "");
        if (url !== API_PATH && !url.startsWith(FILE_PREFIX)) return next();
        res.setHeader("Cache-Control", "no-store");
        try {
          if (url === API_PATH && req.method === "GET") {
            res.setHeader("Content-Type", "application/json");
            return res.end(JSON.stringify(readIndex()));
          }
          const name = url.slice(FILE_PREFIX.length);
          const filePath = path.join(LOCKSTEP_DIR, `${name}${EXTENSION}`);
          if (!/^[\w-]+$/.test(name) || !filePath.startsWith(LOCKSTEP_DIR + path.sep)) {
            res.statusCode = 400;
            return res.end(`invalid lockstep name: ${name}`);
          }
          if (req.method === "POST") {
            const chunks: Buffer[] = [];
            for await (const chunk of req) chunks.push(chunk as Buffer);
            const bytes = Buffer.concat(chunks);
            infoOf(bytes); // refuses what it cannot read
            fs.mkdirSync(LOCKSTEP_DIR, { recursive: true });
            fs.writeFileSync(filePath, bytes);
            return res.end("saved");
          }
          if (req.method === "DELETE") {
            if (!fs.existsSync(filePath)) {
              res.statusCode = 404;
              return res.end(`no such recording: ${name}`);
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
      this.emitFile({ type: "asset", fileName: "lockstep/index.json", source: JSON.stringify(readIndex()) });
    },
  };
}

/** Each recording's listing, by name. One that cannot be read is skipped with a warning */
function readIndex() {
  const index: Record<string, ReturnType<typeof infoOf>> = {};
  if (!fs.existsSync(LOCKSTEP_DIR)) return index;
  for (const filename of fs.readdirSync(LOCKSTEP_DIR).filter((x) => x.endsWith(EXTENSION))) {
    const name = filename.slice(0, -EXTENSION.length);
    try {
      index[name] = infoOf(fs.readFileSync(path.join(LOCKSTEP_DIR, filename)));
    } catch (e) {
      console.warn(`[lockstep] skipped ${name}: ${e instanceof Error ? e.message : e}`);
    }
  }
  return index;
}

/** A recording's listing, from its header: as `infoOf` in `service/lockstep-store.ts` */
function infoOf(gzipped: Buffer) {
  const bytes = zlib.gunzipSync(gzipped);
  const header = JSON.parse(bytes.subarray(4, 4 + bytes.readUInt32LE(0)).toString("utf8")) as Header;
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

type Header = { mapKey: string; hz: number; stepCount: number; npcKeys: string[]; moves: unknown[]; acts: unknown[] };
