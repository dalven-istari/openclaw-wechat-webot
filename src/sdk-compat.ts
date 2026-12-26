import type { z } from "zod";
import type {
  ChannelConfigSchema,
  ChannelConfigUiHint,
  ChannelPlugin,
  DefineChannelPluginEntryOptions,
  DefinedChannelPluginEntry,
  OpenClawConfig,
  OpenClawPluginApi,
} from "openclaw/plugin-sdk/channel-core";
import type {
  ChannelSecretContract,
  ResolverContext,
  SecretDefaults,
  SecretTargetRegistryEntry,
  SimpleChannelSecretContractParams,
} from "openclaw/plugin-sdk/channel-secret-basic-runtime";

const EMPTY_CONFIG_SCHEMA: ChannelConfigSchema = {
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {},
  },
};

export function createChannelConfigUiHints(
  hints: Record<string, ChannelConfigUiHint>,
): Record<string, ChannelConfigUiHint> {
  return { ...hints };
}

export function buildChannelConfigSchema(
  schema: z.ZodTypeAny,
  options?: {
    jsonSchema?: Record<string, unknown>;
    uiHints?: Record<string, ChannelConfigUiHint>;
  },
): ChannelConfigSchema {
  return {
    schema: options?.jsonSchema ?? {
      type: "object",
      additionalProperties: true,
    },
    ...(options?.uiHints ? { uiHints: options.uiHints } : {}),
    zodSchema: schema,
    parse: (value: unknown) => schema.parse(value),
    validate: (value: unknown) => {
      const result = schema.safeParse(value);
      return result.success
        ? { success: true, data: result.data }
        : { success: false, error: result.error };
    },
  };
}

export function createChannelPluginBase<TResolvedAccount>(
  plugin: ChannelPlugin<TResolvedAccount>,
): ChannelPlugin<TResolvedAccount> {
  return plugin;
}

/**
 * Runtime-safe implementation matching OpenClaw's defineChannelPluginEntry contract.
 * Never reads `api.runtime` during `cli-metadata` or `setup-only` registration modes.
 */
export function defineChannelPluginEntry<TPlugin = ChannelPlugin>({
  id,
  name,
  description,
  plugin,
  configSchema,
  setRuntime,
  registerCliMetadata,
  registerFull,
  registerCapabilities,
}: DefineChannelPluginEntryOptions<TPlugin>): DefinedChannelPluginEntry<TPlugin> {
  let cachedSchema: ChannelConfigSchema | undefined;
  const resolveConfigSchema = (): ChannelConfigSchema => {
    if (!cachedSchema) {
      cachedSchema =
        typeof configSchema === "function"
          ? configSchema()
          : (configSchema ?? EMPTY_CONFIG_SCHEMA);
    }
    return cachedSchema;
  };

  return {
    id,
    name,
    description,
    get configSchema() {
      return resolveConfigSchema();
    },
    register(api: OpenClawPluginApi) {
      const mode = api.registrationMode;

      if (mode === "cli-metadata") {
        registerCliMetadata?.(api);
        return;
      }

      if (mode === "tool-discovery") {
        registerFull?.(api);
        registerCapabilities?.(api);
        return;
      }

      api.registerChannel({ plugin: plugin as ChannelPlugin });

      // Never access api.runtime during setup-only registration.
      if (mode === "setup-only") {
        return;
      }

      if (setRuntime) {
        setRuntime(api.runtime ?? {});
      }

      if (mode === "discovery") {
        registerCliMetadata?.(api);
        registerCapabilities?.(api);
        return;
      }

      if (mode !== undefined && mode !== "full") {
        return;
      }

      registerCliMetadata?.(api);
      registerFull?.(api);
      registerCapabilities?.(api);
    },
    channelPlugin: plugin,
    ...(setRuntime ? { setChannelRuntime: setRuntime } : {}),
  };
}

export function defineSetupPluginEntry<TPlugin>(plugin: TPlugin): { plugin: TPlugin } {
  return { plugin };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function createTargetEntry(
  channelKey: string,
  scope: "account" | "channel",
  field: string,
): SecretTargetRegistryEntry {
  const prefix =
    scope === "account"
      ? `channels.${channelKey}.accounts.*`
      : `channels.${channelKey}`;
  const pathPattern = `${prefix}.${field}`;
  return {
    id: pathPattern,
    targetType: pathPattern,
    configFile: "openclaw.json",
    pathPattern,
    secretShape: "secret_input",
    expectedResolvedValue: "string",
    includeInPlan: true,
    includeInConfigure: true,
    includeInAudit: true,
  };
}

/**
 * Runtime-safe implementation matching OpenClaw's createSimpleChannelSecretContract contract.
 */
export function createSimpleChannelSecretContract(
  params: SimpleChannelSecretContractParams,
): ChannelSecretContract {
  const secretTargetRegistryEntries: SecretTargetRegistryEntry[] = [
    ...params.accountFields.map((field) =>
      createTargetEntry(params.channelKey, "account", field),
    ),
    ...params.channelFields.map((field) =>
      createTargetEntry(params.channelKey, "channel", field),
    ),
  ];

  const collectionFields =
    typeof params.mode === "object"
      ? [...params.mode.collectionFields]
      : [...new Set([...params.accountFields, ...params.channelFields])];

  const collectRuntimeConfigAssignments = (collector: {
    config: OpenClawConfig;
    defaults?: SecretDefaults;
    context: ResolverContext;
  }): void => {
    const channels = collector.config.channels;
    if (!isPlainRecord(channels)) {
      return;
    }
    const channel = channels[params.channelKey];
    if (!isPlainRecord(channel)) {
      return;
    }

    const recordValue = (path: string, value: unknown, enabled: boolean): void => {
      if (value === undefined || value === null || value === "") {
        return;
      }
      if (!enabled) {
        collector.context.warnings?.push({
          path,
          message: `${params.label} surface is disabled.`,
        });
        return;
      }
      collector.context.assignments?.push({ path, value });
    };

    const channelEnabled = channel.enabled !== false;
    if (params.mode === "channel-only") {
      for (const field of collectionFields) {
        recordValue(`channels.${params.channelKey}.${field}`, channel[field], channelEnabled);
      }
      return;
    }

    for (const field of collectionFields) {
      recordValue(`channels.${params.channelKey}.${field}`, channel[field], channelEnabled);
    }

    const accounts = channel.accounts;
    if (isPlainRecord(accounts)) {
      for (const [accountKey, accountValue] of Object.entries(accounts)) {
        if (!isPlainRecord(accountValue)) {
          continue;
        }
        const accountEnabled = channelEnabled && accountValue.enabled !== false;
        for (const field of params.accountFields) {
          recordValue(
            `channels.${params.channelKey}.accounts.${accountKey}.${field}`,
            accountValue[field],
            accountEnabled,
          );
        }
      }
    }
  };

  return {
    secretTargetRegistryEntries,
    collectRuntimeConfigAssignments,
  };
}
