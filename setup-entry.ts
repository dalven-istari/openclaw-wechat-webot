import { defineSetupPluginEntry } from "./src/sdk-compat.js";
import { wechatWebotPlugin } from "./src/channel.js";

export default defineSetupPluginEntry(wechatWebotPlugin);
