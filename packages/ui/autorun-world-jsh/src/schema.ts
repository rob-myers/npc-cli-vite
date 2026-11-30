import { BaseUiMetaSchema } from "@npc-cli/ui-sdk/schema";
import z from "zod";

export const AutorunUiMetaSchema = z.object({
  ...BaseUiMetaSchema.shape,
  uiKey: z.literal("Autorun"),
  /** The World whose autorun it shows */
  worldKey: z.templateLiteral(["world-", z.number()]).default("world-0"),
});

export type AutorunUiMeta = z.infer<typeof AutorunUiMetaSchema>;
