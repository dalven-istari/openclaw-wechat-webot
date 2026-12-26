import { createHash } from "node:crypto";
import { z } from "zod";
import type { OpenClawConfig } from "openclaw/plugin-sdk/channel-core";
import {
  CHANNEL_ID,
  CONSUMER_ID_REGEX,
  DEFAULT_CLOUD_BASE_URL,
  DEFAULT_LOCAL_BASE_URL,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_TIMEOUT_MS,
  DEFAULT_RPC_TIMEOUT_MS,
} from "./constants.js";

export const WechatWebotModeSchema = z.enum(["cloud", "local"]);
export type WechatWebotMode = z.infer<typeof WechatWebotModeSchema>;

export const WechatWebotPolicySchema = z.enum(["open", "allowlist", "disabled"]);
export type WechatWebotPolicy = z.infer<typeof WechatWebotPolicySchema>;

export const WechatWebotAccountConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    label: z.string().min(1).optional(),
    mode: WechatWebotModeSchema.optional(),
    baseUrl: z.string().url().optional(),
    deviceId: z.string().min(1).optional(),
    accountId: z.string().min(1).optional(),
    apiKey: z.string().min(1).optional(),
    consumerId: z.string().regex(CONSUMER_ID_REGEX).optional(),
    dmPolicy: WechatWebotPolicySchema.optional(),
    allowFrom: z.array(z.string().min(1)).optional(),
    groupPolicy: WechatWebotPolicySchema.optional(),
    groupAllowFrom: z.array(z.string().min(1)).optional(),
    requireMention: z.boolean().optional(),
    pollIntervalMs: z.number().int().min(100).optional(),
    pollTimeoutMs: z.number().int().min(1000).optional(),
    rpcTimeoutMs: z.number().int().min(1000).optional(),
  })
  .strict();

export type WechatWebotAccountConfig = z.infer<typeof WechatWebotAccountConfigSchema>;

export const WechatWebotChannelConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    mode: WechatWebotModeSchema.optional(),
    baseUrl: z.string().url().optional(),
    deviceId: z.string().min(1).optional(),
    accountId: z.string().min(1).optional(),
    apiKey: z.string().min(1).optional(),
    consumerId: z.string().regex(CONSUMER_ID_REGEX).optional(),
    dmPolicy: WechatWebotPolicySchema.optional(),
    allowFrom: z.array(z.string().min(1)).optional(),
    groupPolicy: WechatWebotPolicySchema.optional(),
    groupAllowFrom: z.array(z.string().min(1)).optional(),
    requireMention: z.boolean().optional(),
    pollIntervalMs: z.number().int().min(100).optional(),
    pollTimeoutMs: z.number().int().min(1000).optional(),
    rpcTimeoutMs: z.number().int().min(1000).optional(),
    defaultAccount: z.string().min(1).optional(),
    accounts: z.record(z.string().min(1), WechatWebotAccountConfigSchema).optional(),
  })
  .strict();

export type WechatWebotChannelConfig = z.infer<typeof WechatWebotChannelConfigSchema>;

export type ResolvedWechatWebotAccount = {
  accountKey: string;
  label?: string;
  enabled: boolean;
  configured: boolean;
  mode: WechatWebotMode;
  baseUrl: string;
  deviceId: string;
  accountId: string;
  apiKey: string;
  consumerId: string;
  dmPolicy: WechatWebotPolicy;
  allowFrom: string[];
  groupPolicy: WechatWebotPolicy;
  groupAllowFrom: string[];
  requireMention: boolean;
  pollIntervalMs: number;
  pollTimeoutMs: number;
  rpcTimeoutMs: number;
};

export const WECHAT_WEBOT_CONFIG_JSON_SCHEMA: Record<string, unknown> = {
  type: "object",
  additionalProperties: false,
  properties: {
    enabled: { type: "boolean" },
    mode: { type: "string", enum: ["cloud", "local"] },
    baseUrl: { type: "string" },
    deviceId: { type: "string" },
    accountId: { type: "string" },
    apiKey: { type: "string" },
    consumerId: { type: "string", pattern: "^[A-Za-z0-9_-]{16,64}$" },
    dmPolicy: { type: "string", enum: ["open", "allowlist", "disabled"] },
    allowFrom: { type: "array", items: { type: "string" } },
    groupPolicy: { type: "string", enum: ["open", "allowlist", "disabled"] },
    groupAllowFrom: { type: "array", items: { type: "string" } },
    requireMention: { type: "boolean" },
    pollIntervalMs: { type: "integer", minimum: 100 },
    pollTimeoutMs: { type: "integer", minimum: 1000 },
    rpcTimeoutMs: { type: "integer", minimum: 1000 },
    defaultAccount: { type: "string" },
    accounts: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        properties: {
          enabled: { type: "boolean" },
          label: { type: "string" },
          mode: { type: "string", enum: ["cloud", "local"] },
          baseUrl: { type: "string" },
          deviceId: { type: "string" },
          accountId: { type: "string" },
          apiKey: { type: "string" },
          consumerId: { type: "string", pattern: "^[A-Za-z0-9_-]{16,64}$" },
          dmPolicy: { type: "string", enum: ["open", "allowlist", "disabled"] },
          allowFrom: { type: "array", items: { type: "string" } },
          groupPolicy: { type: "string", enum: ["open", "allowlist", "disabled"] },
          groupAllowFrom: { type: "array", items: { type: "string" } },
          requireMention: { type: "boolean" },
          pollIntervalMs: { type: "integer", minimum: 100 },
          pollTimeoutMs: { type: "integer", minimum: 1000 },
          rpcTimeoutMs: { type: "integer", minimum: 1000 },
        },
      },
    },
  },
};

export function normalizeBaseUrl(rawUrl: string): string {
  return rawUrl.trim().replace(/\/+$/, "");
}

export function deriveConsumerId(accountKey: string, deviceId: string, accountId: string): string {
  const hash = createHash("sha256")
    .update(`${accountKey}:${deviceId}:${accountId}`)
    .digest("hex")
    .slice(0, 16);
  const safeKey = accountKey.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 24) || "default";
  const candidate = `openclaw-${safeKey}-${hash}`;
  return candidate.slice(0, 64);
}

export function getChannelSection(cfg: OpenClawConfig): WechatWebotChannelConfig {
  const channels = cfg.channels;
  if (typeof channels !== "object" || channels === null) {
    return {};
  }
  const raw = (channels as Record<string, unknown>)[CHANNEL_ID];
  if (typeof raw !== "object" || raw === null) {
    return {};
  }
  const parsed = WechatWebotChannelConfigSchema.safeParse(raw);
  if (parsed.success) {
    return parsed.data;
  }
  // Best-effort read for partial setups (e.g., setup-only inspection).
  return raw as WechatWebotChannelConfig;
}

export function listWechatWebotAccountIds(cfg: OpenClawConfig): string[] {
  const section = getChannelSection(cfg);
  const explicit = section.accounts ? Object.keys(section.accounts) : [];
  if (explicit.length > 0) {
    return explicit;
  }
  if (section.deviceId || section.accountId || section.apiKey || section.baseUrl) {
    return ["default"];
  }
  return ["default"];
}

export function resolveDefaultAccountId(cfg: OpenClawConfig): string {
  const section = getChannelSection(cfg);
  if (section.defaultAccount && section.defaultAccount.trim().length > 0) {
    return section.defaultAccount.trim();
  }
  const ids = listWechatWebotAccountIds(cfg);
  return ids[0] ?? "default";
}

export function resolveWechatWebotAccount(
  cfg: OpenClawConfig,
  accountKey?: string | null,
): ResolvedWechatWebotAccount {
  const section = getChannelSection(cfg);
  const key = (accountKey && accountKey.trim().length > 0 ? accountKey.trim() : resolveDefaultAccountId(cfg));
  const accountOverride: WechatWebotAccountConfig | undefined =
    section.accounts && Object.prototype.hasOwnProperty.call(section.accounts, key)
      ? section.accounts[key]
      : undefined;

  const mode: WechatWebotMode = accountOverride?.mode ?? section.mode ?? "cloud";
  const defaultBaseUrl = mode === "local" ? DEFAULT_LOCAL_BASE_URL : DEFAULT_CLOUD_BASE_URL;
  const rawBaseUrl = accountOverride?.baseUrl ?? section.baseUrl ?? defaultBaseUrl;
  const deviceId = (accountOverride?.deviceId ?? section.deviceId ?? "").trim();
  const accountId = (accountOverride?.accountId ?? section.accountId ?? "").trim();
  const apiKey = (accountOverride?.apiKey ?? section.apiKey ?? "").trim();
  const consumerId =
    accountOverride?.consumerId ??
    section.consumerId ??
    deriveConsumerId(key, deviceId, accountId);

  if (!CONSUMER_ID_REGEX.test(consumerId)) {
    throw new Error(
      `wechat-webot: invalid consumerId "${consumerId}" (must match ^[A-Za-z0-9_-]{16,64}$)`,
    );
  }

  const channelEnabled = section.enabled !== false;
  const accountEnabled = accountOverride?.enabled !== false;
  const enabled = channelEnabled && accountEnabled;
  const configured = Boolean(deviceId && accountId && apiKey);

  return {
    accountKey: key,
    ...(accountOverride?.label ? { label: accountOverride.label } : {}),
    enabled,
    configured,
    mode,
    baseUrl: normalizeBaseUrl(rawBaseUrl),
    deviceId,
    accountId,
    apiKey,
    consumerId,
    dmPolicy: accountOverride?.dmPolicy ?? section.dmPolicy ?? "allowlist",
    allowFrom: [...(accountOverride?.allowFrom ?? section.allowFrom ?? [])],
    groupPolicy: accountOverride?.groupPolicy ?? section.groupPolicy ?? "allowlist",
    groupAllowFrom: [...(accountOverride?.groupAllowFrom ?? section.groupAllowFrom ?? [])],
    requireMention: accountOverride?.requireMention ?? section.requireMention ?? true,
    pollIntervalMs: accountOverride?.pollIntervalMs ?? section.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS,
    pollTimeoutMs: accountOverride?.pollTimeoutMs ?? section.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS,
    rpcTimeoutMs: accountOverride?.rpcTimeoutMs ?? section.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS,
  };
}
