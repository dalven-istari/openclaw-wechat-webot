import type { OpenClawConfig } from "./channel-core.js";

export type SecretTargetRegistryEntry = {
  id: string;
  targetType: string;
  configFile: string;
  pathPattern: string;
  secretShape: "secret_input" | "string";
  expectedResolvedValue: "string";
  includeInPlan: boolean;
  includeInConfigure: boolean;
  includeInAudit: boolean;
};

export type SecretDefaults = Record<string, unknown>;

export type ResolverContext = {
  assignments?: Array<{ path: string; value: unknown }>;
  warnings?: Array<{ path: string; message: string }>;
  resolve?: (input: unknown) => unknown;
  [key: string]: unknown;
};

export type SimpleChannelSecretContractParams = {
  channelKey: string;
  label: string;
  accountFields: readonly string[];
  channelFields: readonly string[];
  mode:
    | "account-inheritance"
    | "channel-surface"
    | "channel-only"
    | { kind: "surface-inheritance"; collectionFields: readonly string[] };
};

export type ChannelSecretContract = {
  secretTargetRegistryEntries: SecretTargetRegistryEntry[];
  collectRuntimeConfigAssignments: (params: {
    config: OpenClawConfig;
    defaults?: SecretDefaults;
    context: ResolverContext;
  }) => void;
};

export function createSimpleChannelSecretContract(
  params: SimpleChannelSecretContractParams,
): ChannelSecretContract;
