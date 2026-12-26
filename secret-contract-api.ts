import { createSimpleChannelSecretContract } from "./src/sdk-compat.js";
import { CHANNEL_ID, PLUGIN_NAME } from "./src/constants.js";

export const {
  secretTargetRegistryEntries,
  collectRuntimeConfigAssignments,
} = createSimpleChannelSecretContract({
  channelKey: CHANNEL_ID,
  label: PLUGIN_NAME,
  accountFields: ["apiKey"],
  channelFields: ["apiKey"],
  mode: "account-inheritance",
});
