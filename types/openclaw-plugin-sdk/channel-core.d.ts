import type { z } from "zod";

export type OpenClawConfig = {
  channels?: Record<string, unknown>;
  [key: string]: unknown;
};

export type PluginLogger = {
  debug?: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
};

export type PluginRuntime = {
  version?: string;
  channel?: {
    reply?: {
      dispatchReply?: (params: Record<string, unknown>) => Promise<unknown>;
    };
  };
  [key: string]: unknown;
};

export type PluginRegistrationMode =
  | "cli-metadata"
  | "setup-only"
  | "discovery"
  | "tool-discovery"
  | "full";

export type OpenClawPluginApi = {
  registrationMode?: PluginRegistrationMode;
  runtime?: PluginRuntime;
  config?: OpenClawConfig;
  logger?: PluginLogger;
  registerChannel: (params: { plugin: ChannelPlugin }) => void;
  registerTool?: (tool: ChannelAgentTool) => void;
  registerCli?: (
    register: (ctx: { program: unknown }) => void,
    options?: {
      descriptors?: Array<{
        name: string;
        description: string;
        hasSubcommands?: boolean;
      }>;
    },
  ) => void;
  [key: string]: unknown;
};

export type ChannelConfigUiHint = {
  label?: string;
  help?: string;
  placeholder?: string;
  sensitive?: boolean;
  advanced?: boolean;
};

export type ChannelConfigSchema = {
  schema: Record<string, unknown>;
  uiHints?: Record<string, ChannelConfigUiHint>;
  validate?: (value: unknown) => { success: boolean; data?: unknown; error?: unknown };
  parse?: (value: unknown) => unknown;
  zodSchema?: z.ZodTypeAny;
};

export type ChannelMeta = {
  id: string;
  label: string;
  selectionLabel?: string;
  detailLabel?: string;
  docsPath?: string;
  docsLabel?: string;
  blurb?: string;
  order?: number;
};

export type ChannelAgentTool = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  execute: (input: Record<string, unknown>, context?: Record<string, unknown>) => Promise<unknown>;
};

export type ChannelOutboundSendTextParams = {
  cfg: OpenClawConfig;
  accountId?: string | null;
  to: string;
  text: string;
  mentions?: string[];
  operationId?: string;
  replyToId?: string;
};

export type ChannelOutboundSendMediaParams = {
  cfg: OpenClawConfig;
  accountId?: string | null;
  to: string;
  mediaKind?: "image" | "voice" | "video" | "file";
  mediaUrl?: string;
  mediaBuffer?: Buffer;
  thumbnailBuffer?: Buffer;
  fileName?: string;
  durationMs?: number;
  mediaId?: string;
  operationId?: string;
  caption?: string;
};

export type ChannelOutboundResult = {
  channel: string;
  messageId: string;
  operationId?: string;
  state?: string;
  raw?: unknown;
};

export type ChannelGatewayContext<TResolvedAccount = unknown> = {
  cfg: OpenClawConfig;
  accountId: string;
  account: TResolvedAccount;
  abortSignal?: AbortSignal;
  runtime?: PluginRuntime;
  logger?: PluginLogger;
  onMessage?: (message: unknown) => Promise<void>;
  setStatus?: (status: Record<string, unknown>) => void;
};

export type ChannelPlugin<TResolvedAccount = unknown> = {
  id: string;
  meta: ChannelMeta;
  capabilities?: {
    chatTypes?: Array<"direct" | "group" | "channel" | "thread">;
    media?: boolean;
    reactions?: boolean;
    threads?: boolean;
    polls?: boolean;
  };
  reload?: {
    configPrefixes: string[];
    accountScopedRestart?: boolean;
  };
  configSchema?: ChannelConfigSchema;
  config: {
    listAccountIds: (cfg: OpenClawConfig) => string[];
    resolveAccount: (cfg: OpenClawConfig, accountId?: string | null) => TResolvedAccount;
    defaultAccountId?: (cfg: OpenClawConfig) => string;
    isEnabled?: (account: TResolvedAccount, cfg: OpenClawConfig) => boolean;
    isConfigured?: (account: TResolvedAccount, cfg: OpenClawConfig) => boolean;
    inspectAccount?: (
      cfg: OpenClawConfig,
      accountId?: string | null,
    ) => {
      enabled: boolean;
      configured: boolean;
      status?: string;
      [key: string]: unknown;
    };
    describeAccount?: (account: TResolvedAccount, cfg: OpenClawConfig) => Record<string, unknown>;
  };
  security?: {
    dm?: {
      channelKey: string;
      resolvePolicy: (account: TResolvedAccount) => string | null | undefined;
      resolveAllowFrom: (account: TResolvedAccount) => Array<string | number> | null | undefined;
      defaultPolicy?: string;
    };
    resolveDmPolicy?: (ctx: { account: TResolvedAccount; cfg: OpenClawConfig }) => {
      policy: string;
      allowFrom: string[];
    };
  };
  groups?: {
    resolveRequireMention?: (ctx: {
      cfg: OpenClawConfig;
      accountId?: string | null;
      groupId?: string | null;
    }) => boolean;
  };
  setup?: {
    resolveAccountId?: (params: { accountId?: string | null }) => string;
    validateInput?: (params: { cfg: OpenClawConfig; accountId?: string | null; input: Record<string, unknown> }) => string | null;
    applyAccountConfig: (params: {
      cfg: OpenClawConfig;
      accountId?: string | null;
      input: Record<string, unknown>;
    }) => OpenClawConfig;
  };
  outbound?: {
    deliveryMode?: "direct" | "gateway" | "hybrid";
    textChunkLimit?: number;
    sendText?: (params: ChannelOutboundSendTextParams) => Promise<ChannelOutboundResult>;
    sendMedia?: (params: ChannelOutboundSendMediaParams) => Promise<ChannelOutboundResult>;
  };
  gateway?: {
    startAccount?: (ctx: ChannelGatewayContext<TResolvedAccount>) => Promise<void | { stop?: () => Promise<void> }>;
    stopAccount?: (ctx: ChannelGatewayContext<TResolvedAccount>) => Promise<void>;
  };
  agentTools?: ChannelAgentTool[];
  secrets?: Record<string, unknown>;
};

export type DefineChannelPluginEntryOptions<TPlugin = ChannelPlugin> = {
  id: string;
  name: string;
  description: string;
  plugin: TPlugin;
  configSchema?: ChannelConfigSchema | (() => ChannelConfigSchema);
  setRuntime?: (runtime: PluginRuntime) => void;
  registerCliMetadata?: (api: OpenClawPluginApi) => void;
  registerFull?: (api: OpenClawPluginApi) => void;
  registerCapabilities?: (api: OpenClawPluginApi) => void;
};

export type DefinedChannelPluginEntry<TPlugin = ChannelPlugin> = {
  id: string;
  name: string;
  description: string;
  configSchema: ChannelConfigSchema;
  register: (api: OpenClawPluginApi) => void;
  channelPlugin: TPlugin;
  setChannelRuntime?: (runtime: PluginRuntime) => void;
};

export function defineChannelPluginEntry<TPlugin = ChannelPlugin>(
  options: DefineChannelPluginEntryOptions<TPlugin>,
): DefinedChannelPluginEntry<TPlugin>;

export function defineSetupPluginEntry<TPlugin>(plugin: TPlugin): { plugin: TPlugin };

export function createChannelPluginBase<TResolvedAccount>(
  options: ChannelPlugin<TResolvedAccount>,
): ChannelPlugin<TResolvedAccount>;

export function createChannelConfigUiHints(
  hints: Record<string, ChannelConfigUiHint>,
): Record<string, ChannelConfigUiHint>;
