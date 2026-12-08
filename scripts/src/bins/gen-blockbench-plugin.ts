#!/usr/bin/env node

/**
 * Bundles the Blockbench plugin `src/blockbench/npc-preview.ts` into `scripts/blockbench/npc-preview.js`,
 * the file Blockbench loads. Reload the plugin in Blockbench after each build.
 * ```sh
 * gen-blockbench-plugin
 * gen-blockbench-plugin --watch
 * ```
 */

import path from "node:path";
import { build } from "vite";
import { PROJECT_ROOT } from "../const.ts";

await build({
  configFile: false,
  logLevel: "warn",
  build: {
    lib: {
      entry: path.join(PROJECT_ROOT, "scripts/src/blockbench/npc-preview.ts"),
      formats: ["iife"],
      name: "npcPreview",
      fileName: () => "npc-preview.js",
    },
    outDir: path.join(PROJECT_ROOT, "scripts/blockbench"),
    emptyOutDir: false,
    minify: false,
    target: "chrome120",
    watch: process.argv.includes("--watch") ? {} : null,
    rollupOptions: {
      /** The plugin reaches Blockbench's `require` by a direct eval, on purpose */
      onwarn: (warning, warn) => warning.code === "EVAL" || warn(warning),
    },
  },
});
console.log("[gen-blockbench-plugin] wrote scripts/blockbench/npc-preview.js");
