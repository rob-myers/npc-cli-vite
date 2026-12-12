import path from "node:path";
import { devMessageFromServer } from "@npc-cli/ui__map-edit/map-node-api";
import type { ViteDevServer } from "vite";
import { PROJECT_ROOT } from "../const.ts";

/** The drawings npc effects bake from, e.g. `nerves.svg` — see `NpcFxMaps` */
const FX_PUBLIC_DIR = path.join(PROJECT_ROOT, "packages/app/public/fx");

export function watchFxSvgs(server: ViteDevServer) {
  let debounceTimer: ReturnType<typeof setTimeout> | null = null;

  const rebake = (filePath: string) => {
    if (!filePath.startsWith(FX_PUBLIC_DIR) || !filePath.endsWith(".svg")) return;
    if (debounceTimer) clearTimeout(debounceTimer);
    debounceTimer = setTimeout(
      () => server.hot.send({ type: "custom", event: devMessageFromServer.fxSvgsChanged }),
      200,
    );
  };

  server.watcher.add(path.join(FX_PUBLIC_DIR, "*.svg"));
  server.watcher.on("add", rebake);
  server.watcher.on("change", rebake);
}
