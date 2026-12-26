export const CHANNEL_ID = "wechat-webot";
export const PLUGIN_NAME = "WeChat (WebOT)";
export const PLUGIN_VERSION = "0.1.0";
export const PLUGIN_CLIENT_NAME = "openclaw-wechat-webot";
export const STREAM_PROTOCOL = "webot.stream.v1";

export const DEFAULT_CLOUD_BASE_URL = "https://api.wechatwe.bot";
export const DEFAULT_LOCAL_BASE_URL = "http://127.0.0.1:28781";
export const PUBLIC_SITE_URL = "https://wechatwe.bot";
export const PUBLIC_DOCS_URL = "https://docs.wechatwe.bot";

export const CONSUMER_ID_REGEX = /^[A-Za-z0-9_-]{16,64}$/;

export const DEFAULT_HEARTBEAT_SECONDS = 20;
export const DEFAULT_RPC_TIMEOUT_MS = 30_000;
export const DEFAULT_POLL_INTERVAL_MS = 500;
export const DEFAULT_POLL_TIMEOUT_MS = 60_000;
export const DEFAULT_RECONNECT_BASE_MS = 500;
export const DEFAULT_RECONNECT_MAX_MS = 30_000;
export const DEFAULT_CHUNK_BYTES = 256 * 1024;
export const DEFAULT_DEDUPE_MAX_ENTRIES = 10_000;
export const DEFAULT_DEDUPE_TTL_MS = 24 * 60 * 60 * 1000;

export const FATAL_HTTP_STATUSES = new Set([401, 403, 409]);

export const TERMINAL_SUCCESS_STATES = new Set([
  "SENT",
  "SUCCEEDED",
  "COMPLETED",
  "DELIVERED",
]);

export const TERMINAL_FAILURE_STATES = new Set([
  "FAILED",
  "CANCELLED",
  "CANCELED",
  "REJECTED",
  "EXPIRED",
]);

export const PENDING_OPERATION_STATES = new Set([
  "QUEUED",
  "PENDING",
  "IN_PROGRESS",
  "SENDING",
  "MAY_HAVE_SENT",
  "UNKNOWN",
]);
