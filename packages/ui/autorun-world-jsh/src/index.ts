import { defineUi } from "@npc-cli/ui-sdk/schema";
import { lazy } from "react";
import { AutorunUiMetaSchema } from "./schema";

export default defineUi({
  ui: lazy(() => import("./Autorun")),
  bootstrap: null,
  schema: AutorunUiMetaSchema,
});
