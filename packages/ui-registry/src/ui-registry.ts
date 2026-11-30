import Audio from "@npc-cli/ui__audio";
import Autorun from "@npc-cli/ui__autorun-world-jsh";
import Decorator from "@npc-cli/ui__decorator";
import Jsh from "@npc-cli/ui__jsh";
import MapEdit from "@npc-cli/ui__map-edit";
import SkipNet from "@npc-cli/ui__skip-net";
import Tabs from "@npc-cli/ui__tabs";
import Template from "@npc-cli/ui__template";
import World from "@npc-cli/ui__world";
import type { UiPackageDef } from "@npc-cli/ui-sdk";

/**
 * 1. Extend type `UiRegistry`
 * 2. Extend function `uiRegistryFactory`
 * 3. Extend lookup `mirrored` in packages/ui-sdk/src/schema.ts
 */
export type UiRegistry = {
  Audio: typeof Audio;
  Decorator: typeof Decorator;
  Jsh: typeof Jsh;
  Autorun: typeof Autorun;
  MapEdit: typeof MapEdit;
  SkipNet: typeof SkipNet;
  Tabs: typeof Tabs;
  Template: typeof Template;
  World: typeof World;
};

export const uiRegistryFactory = (): UiRegistry =>
  ({
    Audio,
    Decorator,
    Jsh,
    Autorun,
    MapEdit,
    SkipNet,
    Tabs,
    Template,
    World,
  }) satisfies Record<string, UiPackageDef>;

// preserving uiRegistry fixes hmr of lazy components
export let uiRegistry: UiRegistry;
if (import.meta.hot) {
  const curr = import.meta.hot.data.__UI_REGISTRY__;
  const next = uiRegistryFactory();
  if (!curr) {
    uiRegistry = import.meta.hot.data.__UI_REGISTRY__ = next;
  } else {
    for (const key of Object.keys(curr)) {
      if (curr[key]) {
        curr[key].schema = next[key as UiRegistryKey].schema;
      } else {
        curr[key] = next[key as UiRegistryKey];
      }
    }
    uiRegistry = curr;
  }
} else {
  uiRegistry = uiRegistryFactory();
}

export type UiRegistryKey = keyof typeof uiRegistry;

/** Sorted, as the ui picker lists them */
export const uiRegistryKeys = (Object.keys(uiRegistry) as UiRegistryKey[]).sort();
