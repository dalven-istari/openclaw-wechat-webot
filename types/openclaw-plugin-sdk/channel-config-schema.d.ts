import type { z } from "zod";
import type { ChannelConfigSchema, ChannelConfigUiHint } from "./channel-core.js";

export function buildChannelConfigSchema(
  schema: z.ZodTypeAny,
  options?: {
    jsonSchema?: Record<string, unknown>;
    uiHints?: Record<string, ChannelConfigUiHint>;
  },
): ChannelConfigSchema;
