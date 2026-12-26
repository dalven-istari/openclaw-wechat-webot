import { defineChannelPluginEntry } from "./src/sdk-compat.js";
import { wechatWebotConfigSchema, wechatWebotPlugin } from "./src/channel.js";
import { CHANNEL_ID, PLUGIN_NAME } from "./src/constants.js";
import { setWechatWebotRuntime } from "./src/runtime.js";

export default defineChannelPluginEntry({
  id: CHANNEL_ID,
  name: PLUGIN_NAME,
  description: "WeChat channel via WeChat WebOT public stream API (webot.stream.v1).",
  plugin: wechatWebotPlugin,
  configSchema: wechatWebotConfigSchema,
  setRuntime: setWechatWebotRuntime,
  registerCliMetadata(api) {
    api.registerCli?.(
      () => {
        // CLI subcommands are registered by the host when loaded in full mode.
      },
      {
        descriptors: [
          {
            name: CHANNEL_ID,
            description: "Manage WeChat (WebOT) stream channel accounts.",
            hasSubcommands: false,
          },
        ],
      },
    );
  },
  registerCapabilities(api) {
    if (Array.isArray(wechatWebotPlugin.agentTools) && api.registerTool) {
      for (const tool of wechatWebotPlugin.agentTools) {
        api.registerTool(tool);
      }
    }
  },
});

export { wechatWebotPlugin, wechatWebotConfigSchema } from "./src/channel.js";
export { WebotStreamClient } from "./src/stream-client.js";
export { WebotRpcClient } from "./src/rpc-client.js";
export { EventDedupeCache } from "./src/dedupe.js";
export { evaluateInboundEvent } from "./src/routing.js";
export {
  listWechatWebotAccountIds,
  resolveDefaultAccountId,
  resolveWechatWebotAccount,
} from "./src/config.js";
export {
  RPC_OPERATIONS,
  WebotOperationError,
  WebotRpcError,
  WebotStreamFatalError,
} from "./src/protocol.js";
