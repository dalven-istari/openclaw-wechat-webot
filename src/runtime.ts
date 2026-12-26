import type { PluginRuntime } from "openclaw/plugin-sdk/channel-core";
import type { WebotRpcClient } from "./rpc-client.js";
import type { WebotStreamClient } from "./stream-client.js";

export type ActiveAccountSession = {
  accountKey: string;
  stream: WebotStreamClient;
  rpc: WebotRpcClient;
  selfWxid?: string;
  selfDisplayName?: string;
};

let currentRuntime: PluginRuntime | undefined;
const activeSessions = new Map<string, ActiveAccountSession>();

export function setWechatWebotRuntime(runtime: PluginRuntime): void {
  currentRuntime = runtime;
}

export function getWechatWebotRuntime(): PluginRuntime | undefined {
  return currentRuntime;
}

export function registerActiveSession(session: ActiveAccountSession): void {
  activeSessions.set(session.accountKey, session);
}

export function getActiveSession(accountKey: string): ActiveAccountSession | undefined {
  return activeSessions.get(accountKey);
}

export function listActiveSessions(): ActiveAccountSession[] {
  return [...activeSessions.values()];
}

export function removeActiveSession(accountKey: string): void {
  activeSessions.delete(accountKey);
}

export function clearActiveSessions(): void {
  activeSessions.clear();
}
