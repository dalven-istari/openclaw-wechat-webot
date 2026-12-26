import {
  buildChannelConfigSchema,
  createChannelConfigUiHints,
  createChannelPluginBase,
} from "./sdk-compat.js";
import type {
  ChannelAgentTool,
  ChannelPlugin,
  OpenClawConfig,
} from "openclaw/plugin-sdk/channel-core";
import {
  listWechatWebotAccountIds,
  resolveDefaultAccountId,
  resolveWechatWebotAccount,
  WECHAT_WEBOT_CONFIG_JSON_SCHEMA,
  WechatWebotChannelConfigSchema,
  type ResolvedWechatWebotAccount,
} from "./config.js";
import { CHANNEL_ID, PLUGIN_NAME, PUBLIC_DOCS_URL } from "./constants.js";
import { EventDedupeCache } from "./dedupe.js";
import { processInboundEventFrame } from "./inbound.js";
import { WebotRpcClient } from "./rpc-client.js";
import {
  getActiveSession,
  registerActiveSession,
  removeActiveSession,
} from "./runtime.js";
import { WebotStreamClient } from "./stream-client.js";

export const wechatWebotUiHints = createChannelConfigUiHints({
  apiKey: {
    label: "WebOT API Key",
    help: "Bearer API key used to open a webot.stream.v1 ticket.",
    sensitive: true,
  },
  deviceId: {
    label: "Device ID",
    help: "Target WeChat WebOT deviceId.",
  },
  accountId: {
    label: "WeChat Account ID",
    help: "Target WeChat accountId bound to the device.",
  },
  baseUrl: {
    label: "API Base URL",
    help: "Defaults to https://api.wechatwe.bot (cloud) or http://127.0.0.1:28781 (local).",
  },
  consumerId: {
    label: "Stream Consumer ID",
    help: "Unique 16-64 char ID matching ^[A-Za-z0-9_-]{16,64}$.",
  },
  "accounts.*.apiKey": {
    label: "Account WebOT API Key",
    sensitive: true,
  },
});

export const wechatWebotConfigSchema = buildChannelConfigSchema(
  WechatWebotChannelConfigSchema,
  {
    jsonSchema: WECHAT_WEBOT_CONFIG_JSON_SCHEMA,
    uiHints: wechatWebotUiHints,
  },
);

function requireActiveRpc(cfg: OpenClawConfig, accountKey?: string | null): WebotRpcClient {
  const key = accountKey && accountKey.trim().length > 0
    ? accountKey.trim()
    : resolveDefaultAccountId(cfg);
  const session = getActiveSession(key);
  if (!session) {
    throw new Error(
      `wechat-webot: account "${key}" is not connected. Start the channel gateway first.`,
    );
  }
  return session.rpc;
}

function createAgentTools(): ChannelAgentTool[] {
  const getRpc = (input: Record<string, unknown>, context?: Record<string, unknown>) => {
    const accountKey =
      typeof input.accountKey === "string"
        ? input.accountKey
        : typeof context?.accountId === "string"
          ? context.accountId
          : "default";
    const session = getActiveSession(accountKey);
    if (!session) {
      throw new Error(`wechat-webot: account "${accountKey}" is not connected`);
    }
    return session.rpc;
  };

  return [
    {
      name: "wechat_webot_read_self_profile",
      description: "Read the authenticated WeChat self profile on the connected WebOT device.",
      inputSchema: {
        type: "object",
        properties: { accountKey: { type: "string" } },
      },
      execute: (input, ctx) => getRpc(input, ctx).readSelfProfile(),
    },
    {
      name: "wechat_webot_list_conversations",
      description: "List saved WeChat conversations from the connected WebOT device.",
      inputSchema: {
        type: "object",
        properties: { accountKey: { type: "string" } },
      },
      execute: (input, ctx) => getRpc(input, ctx).querySavedConversations(),
    },
    {
      name: "wechat_webot_list_contacts",
      description: "List saved WeChat contacts from the connected WebOT device.",
      inputSchema: {
        type: "object",
        properties: { accountKey: { type: "string" } },
      },
      execute: (input, ctx) => getRpc(input, ctx).querySavedContacts(),
    },
    {
      name: "wechat_webot_list_chatrooms",
      description: "List saved WeChat @chatroom groups from the connected WebOT device.",
      inputSchema: {
        type: "object",
        properties: { accountKey: { type: "string" } },
      },
      execute: (input, ctx) => getRpc(input, ctx).querySavedChatRooms(),
    },
    {
      name: "wechat_webot_list_chatroom_members",
      description: "List members of a specific WeChat @chatroom group.",
      inputSchema: {
        type: "object",
        required: ["groupId"],
        properties: {
          accountKey: { type: "string" },
          groupId: { type: "string" },
        },
      },
      execute: (input, ctx) => {
        const groupId = String(input.groupId ?? "").trim();
        if (!groupId) {
          throw new Error("groupId is required");
        }
        return getRpc(input, ctx).querySavedChatRoomMembers(groupId);
      },
    },
    {
      name: "wechat_webot_send_media",
      description: "Send base64-encoded image, voice, video, or file media to a WeChat peer.",
      inputSchema: {
        type: "object",
        required: ["peer", "mediaKind", "dataBase64"],
        properties: {
          accountKey: { type: "string" },
          peer: { type: "string" },
          mediaKind: { type: "string", enum: ["image", "voice", "video", "file"] },
          dataBase64: { type: "string" },
          thumbnailBase64: { type: "string" },
          fileName: { type: "string" },
          durationMs: { type: "number" },
          mediaId: { type: "string" },
          operationId: { type: "string" },
        },
      },
      execute: async (input, ctx) => {
        const rpc = getRpc(input, ctx);
        const peer = String(input.peer ?? "");
        const mediaKind = String(input.mediaKind ?? "");
        const data = Buffer.from(String(input.dataBase64 ?? ""), "base64");
        const mediaId = typeof input.mediaId === "string" ? input.mediaId : undefined;
        const operationId = typeof input.operationId === "string" ? input.operationId : undefined;

        switch (mediaKind) {
          case "image":
            return rpc.sendImage({ peer, data, mediaId, operationId });
          case "voice":
            return rpc.sendVoice({
              peer,
              data,
              durationMs: Number(input.durationMs ?? 1000),
              mediaId,
              operationId,
            });
          case "video":
            return rpc.sendVideo({
              peer,
              video: data,
              thumbnail: Buffer.from(String(input.thumbnailBase64 ?? ""), "base64"),
              durationMs: Number(input.durationMs ?? 1000),
              mediaId,
              operationId,
            });
          case "file":
            return rpc.sendFile({
              peer,
              fileName: String(input.fileName ?? "attachment.bin"),
              data,
              mediaId,
              operationId,
            });
          default:
            throw new Error(`Unsupported mediaKind: ${mediaKind}`);
        }
      },
    },
  ];
}

export const wechatWebotPlugin: ChannelPlugin<ResolvedWechatWebotAccount> =
  createChannelPluginBase<ResolvedWechatWebotAccount>({
    id: CHANNEL_ID,
    meta: {
      id: CHANNEL_ID,
      label: PLUGIN_NAME,
      selectionLabel: "WeChat via WebOT Stream",
      detailLabel: "WeChat (WebOT)",
      docsPath: "docs/guide.md",
      docsLabel: "WeChat WebOT",
      blurb: `Connect OpenClaw to WeChat using WeChat WebOT public stream API (${PUBLIC_DOCS_URL}).`,
      order: 80,
    },
    capabilities: {
      chatTypes: ["direct", "group"],
      media: true,
    },
    reload: {
      configPrefixes: [`channels.${CHANNEL_ID}`],
      accountScopedRestart: true,
    },
    configSchema: wechatWebotConfigSchema,
    config: {
      listAccountIds: (cfg) => listWechatWebotAccountIds(cfg),
      defaultAccountId: (cfg) => resolveDefaultAccountId(cfg),
      resolveAccount: (cfg, accountId) => resolveWechatWebotAccount(cfg, accountId),
      isEnabled: (account) => account.enabled,
      isConfigured: (account) => account.configured,
      inspectAccount: (cfg, accountId) => {
        const account = resolveWechatWebotAccount(cfg, accountId);
        return {
          accountKey: account.accountKey,
          enabled: account.enabled,
          configured: account.configured,
          mode: account.mode,
          baseUrl: account.baseUrl,
          deviceId: account.deviceId,
          accountId: account.accountId,
          apiKeyStatus: account.apiKey ? "configured" : "missing",
        };
      },
      describeAccount: (account) => ({
        accountKey: account.accountKey,
        label: account.label ?? account.accountKey,
        mode: account.mode,
        deviceId: account.deviceId,
        accountId: account.accountId,
        enabled: account.enabled,
        configured: account.configured,
      }),
    },
    security: {
      dm: {
        channelKey: CHANNEL_ID,
        resolvePolicy: (account) => account.dmPolicy,
        resolveAllowFrom: (account) => account.allowFrom,
        defaultPolicy: "allowlist",
      },
      resolveDmPolicy: ({ account }) => ({
        policy: account.dmPolicy,
        allowFrom: account.allowFrom,
      }),
    },
    groups: {
      resolveRequireMention: ({ cfg, accountId }) =>
        resolveWechatWebotAccount(cfg, accountId).requireMention,
    },
    setup: {
      resolveAccountId: ({ accountId }) =>
        accountId && accountId.trim().length > 0 ? accountId.trim() : "default",
      validateInput: ({ input }) => {
        const deviceId = typeof input.deviceId === "string" ? input.deviceId.trim() : "";
        const accountId = typeof input.accountId === "string" ? input.accountId.trim() : "";
        const apiKey = typeof input.apiKey === "string" ? input.apiKey.trim() : "";
        if (!deviceId) return "deviceId is required";
        if (!accountId) return "accountId is required";
        if (!apiKey) return "apiKey is required";
        return null;
      },
      applyAccountConfig: ({ cfg, accountId, input }) => {
        const channels = (cfg.channels ?? {}) as Record<string, unknown>;
        const existing = (channels[CHANNEL_ID] ?? {}) as Record<string, unknown>;
        const targetKey = accountId?.trim();

        if (targetKey && targetKey !== "default") {
          const accounts = (existing.accounts ?? {}) as Record<string, unknown>;
          return {
            ...cfg,
            channels: {
              ...channels,
              [CHANNEL_ID]: {
                ...existing,
                accounts: {
                  ...accounts,
                  [targetKey]: {
                    ...((accounts[targetKey] as Record<string, unknown> | undefined) ?? {}),
                    ...input,
                  },
                },
              },
            },
          };
        }

        return {
          ...cfg,
          channels: {
            ...channels,
            [CHANNEL_ID]: {
              ...existing,
              ...input,
            },
          },
        };
      },
    },
    outbound: {
      deliveryMode: "direct",
      sendText: async (params) => {
        const rpc = requireActiveRpc(params.cfg, params.accountId);
        const result = await rpc.sendText({
          peer: params.to,
          text: params.text,
          mentions: params.mentions,
          operationId: params.operationId,
        });
        return {
          channel: CHANNEL_ID,
          messageId: String(result.body.serverId ?? result.body.messageId ?? result.operationId),
          operationId: result.operationId,
          state: result.state,
          raw: result.body,
        };
      },
      sendMedia: async (params) => {
        const rpc = requireActiveRpc(params.cfg, params.accountId);
        const kind = params.mediaKind ?? "file";
        if (!params.mediaBuffer) {
          throw new Error(`wechat-webot: mediaBuffer is required to send ${kind}`);
        }
        let result;
        if (kind === "image") {
          result = await rpc.sendImage({
            peer: params.to,
            data: params.mediaBuffer,
            mediaId: params.mediaId,
            operationId: params.operationId,
          });
        } else if (kind === "voice") {
          result = await rpc.sendVoice({
            peer: params.to,
            data: params.mediaBuffer,
            durationMs: params.durationMs ?? 1000,
            mediaId: params.mediaId,
            operationId: params.operationId,
          });
        } else if (kind === "video") {
          result = await rpc.sendVideo({
            peer: params.to,
            video: params.mediaBuffer,
            thumbnail: params.thumbnailBuffer ?? Buffer.alloc(0),
            durationMs: params.durationMs ?? 1000,
            mediaId: params.mediaId,
            operationId: params.operationId,
          });
        } else {
          result = await rpc.sendFile({
            peer: params.to,
            fileName: params.fileName ?? "attachment.bin",
            data: params.mediaBuffer,
            mediaId: params.mediaId,
            operationId: params.operationId,
          });
        }
        return {
          channel: CHANNEL_ID,
          messageId: String(result.body.serverId ?? result.body.messageId ?? result.operationId),
          operationId: result.operationId,
          state: result.state,
          raw: result.body,
        };
      },
    },
    gateway: {
      startAccount: async (ctx) => {
        const account = ctx.account;
        if (!account.configured) {
          throw new Error(
            `wechat-webot: account "${account.accountKey}" is missing deviceId, accountId, or apiKey`,
          );
        }

        const dedupe = new EventDedupeCache();
        let selfWxid: string | undefined;
        let selfDisplayName: string | undefined;

        const stream = new WebotStreamClient({
          baseUrl: account.baseUrl,
          deviceId: account.deviceId,
          accountId: account.accountId,
          apiKey: account.apiKey,
          consumerId: account.consumerId,
          rpcTimeoutMs: account.rpcTimeoutMs,
          logger: ctx.logger,
          onStatusChange: (status) => {
            ctx.setStatus?.({ accountKey: account.accountKey, status });
          },
          onFatalError: (error) => {
            ctx.logger?.error("Fatal WebOT stream error; stopping reconnect", {
              accountKey: account.accountKey,
              code: error.code,
              status: error.status,
              detail: error.detail,
            });
            ctx.setStatus?.({
              accountKey: account.accountKey,
              status: "fatal",
              error: error.message,
              code: error.code,
            });
          },
          onEventFrame: async (frame) => {
            await processInboundEventFrame({
              frame,
              account,
              dedupe,
              self: { wxid: selfWxid, displayName: selfDisplayName },
              dispatch: async (message) => {
                if (ctx.onMessage) {
                  await ctx.onMessage(message);
                  return;
                }
                const dispatcher = ctx.runtime?.channel?.reply?.dispatchReply;
                if (typeof dispatcher === "function") {
                  await dispatcher({
                    channel: CHANNEL_ID,
                    accountId: account.accountKey,
                    message,
                  });
                }
              },
            });
          },
        });

        const rpc = new WebotRpcClient(stream, {
          pollIntervalMs: account.pollIntervalMs,
          pollTimeoutMs: account.pollTimeoutMs,
        });

        registerActiveSession({
          accountKey: account.accountKey,
          stream,
          rpc,
        });

        await stream.start();

        try {
          const profile = await rpc.readSelfProfile();
          if (typeof profile.wxid === "string") selfWxid = profile.wxid;
          if (typeof profile.nickname === "string") selfDisplayName = profile.nickname;
          if (typeof profile.displayName === "string") selfDisplayName = profile.displayName;
          registerActiveSession({
            accountKey: account.accountKey,
            stream,
            rpc,
            selfWxid,
            selfDisplayName,
          });
        } catch (err) {
          ctx.logger?.warn("Unable to read WeChat self profile on startup", {
            error: err instanceof Error ? err.message : String(err),
          });
        }

        const stop = async () => {
          await stream.stop();
          removeActiveSession(account.accountKey);
        };

        ctx.abortSignal?.addEventListener("abort", () => {
          void stop();
        }, { once: true });

        return { stop };
      },
      stopAccount: async (ctx) => {
        const session = getActiveSession(ctx.accountId);
        if (session) {
          await session.stream.stop();
          removeActiveSession(ctx.accountId);
        }
      },
    },
    agentTools: createAgentTools(),
  });
