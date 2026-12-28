import { BaseUiMetaSchema } from "@npc-cli/ui-sdk/schema";
import z from "zod";

/** What a tab shows: an article or the chat */
export type SkipNetKind = "article" | "chat";

/** A document's kind, and what it shows */
export type SkipNetContent = {
  kind: SkipNetKind;
  /** The session its commands run in, else the first whose World is ours */
  sessionKey?: `tty-${number}`;
  /** The article's key, e.g. `npc-spawn` */
  articleKey?: string;
  /** The chat's thread, `general` or an article's key. Unset, `general` */
  threadKey?: string;
};

/** An open document, a tab. The one with the highest `z` is shown */
export type SkipNetWindow = SkipNetContent & { id: string; z: number };

export const SkipNetUiMetaSchema = z.object({
  ...BaseUiMetaSchema.shape,
  uiKey: z.literal("SkipNet"),
  /** The World it is aligned with */
  worldKey: z.templateLiteral(["world-", z.number()]).default("world-0"),
  windows: z
    .custom<SkipNetWindow[]>((x) => Array.isArray(x))
    /** Saved windows of kinds since gone are dropped, as is where each was on the old desktop */
    .transform((windows): SkipNetWindow[] =>
      windows
        .filter((x) => x.kind === "article" || x.kind === "chat")
        .map(({ id, z, kind, sessionKey, articleKey, threadKey }) => ({
          id,
          z,
          kind,
          sessionKey,
          articleKey,
          threadKey,
        })),
    )
    .default((): SkipNetWindow[] => [{ id: "w1", kind: "article", articleKey: "npc-controls", z: 1 }]),
  /** How its two columns were left */
  columns: z
    .object({
      /** The left column is hidden */
      leftShut: z.boolean().optional(),
      /** The left column's dragged width */
      leftPx: z.number().optional(),
      /** Its dragged width as an overlay */
      drawerPx: z.number().optional(),
      /** Folders collapsed in the tree */
      shutFolders: z.array(z.string()).optional(),
    })
    .optional(),
  /** A document to open once shown, asked for from outside e.g. by the app's intro toast */
  opening: z.custom<SkipNetContent>((x) => typeof x === "object" && x !== null).optional(),
  /** Each code fence's height by its id, once resized by its corner */
  fenceHeights: z.record(z.string(), z.number()).optional(),
  /** Each code fence's collapsed state by its id, once toggled */
  fenceCollapsed: z.record(z.string(), z.boolean()).optional(),
  /** Each fence command's expanded state by its id, `{fence id}/{index}`, once toggled */
  commandExpanded: z.record(z.string(), z.boolean()).optional(),
  /** Each code fence's replacements by its id, e.g. `{ rob: "sue" }` for ```` ```sh rob=npc ```` */
  fenceSubs: z.record(z.string(), z.record(z.string(), z.string())).optional(),
});

export type SkipNetUiMeta = z.infer<typeof SkipNetUiMetaSchema>;
