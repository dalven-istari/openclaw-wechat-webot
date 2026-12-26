import type { WechatWebotPolicy } from "./config.js";
import type { StreamEventRecord } from "./protocol.js";

export type QuoteContext = {
  messageId?: string;
  senderId?: string;
  senderName?: string;
  text?: string;
};

export type NormalizedInboundMessage = {
  eventId?: string;
  serverId?: string;
  chatId: string;
  chatType: "direct" | "group";
  senderId: string;
  senderName?: string;
  text: string;
  rawText: string;
  mentions: string[];
  mentionedBot: boolean;
  mediaKind?: "image" | "voice" | "video" | "file";
  fileName?: string;
  durationMs?: number;
  quoteContext?: QuoteContext;
  timestamp: number;
  raw: StreamEventRecord;
};

export type GatingConfig = {
  dmPolicy: WechatWebotPolicy;
  allowFrom: string[];
  groupPolicy: WechatWebotPolicy;
  groupAllowFrom: string[];
  requireMention: boolean;
};

export type SelfIdentity = {
  wxid?: string;
  displayName?: string;
  aliases?: string[];
};

export function isGroupChatId(chatId: string): boolean {
  return chatId.endsWith("@chatroom");
}

function normalizeTimestamp(raw: number | string | undefined): number {
  if (typeof raw === "number" && Number.isFinite(raw)) {
    return raw < 1e12 ? raw * 1000 : raw;
  }
  if (typeof raw === "string") {
    const asNumber = Number(raw);
    if (Number.isFinite(asNumber)) {
      return asNumber < 1e12 ? asNumber * 1000 : asNumber;
    }
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }
  return Date.now();
}

function extractQuoteContext(event: StreamEventRecord): QuoteContext | undefined {
  const source = event.quotedMessage ?? event.referMsg ?? event.quote;
  if (!source) {
    return undefined;
  }
  const messageId =
    source.messageId !== undefined
      ? String(source.messageId)
      : source.serverId !== undefined
        ? String(source.serverId)
        : undefined;
  const ctx: QuoteContext = {
    ...(messageId ? { messageId } : {}),
    ...(source.senderId ? { senderId: source.senderId } : {}),
    ...(source.senderName ? { senderName: source.senderName } : {}),
    ...(source.text ? { text: source.text } : {}),
  };
  return Object.keys(ctx).length > 0 ? ctx : undefined;
}

function detectMediaKind(
  event: StreamEventRecord,
): "image" | "voice" | "video" | "file" | undefined {
  if (event.mediaKind) {
    return event.mediaKind;
  }
  const rawType = (event.mediaType ?? event.type ?? event.kind ?? "").toLowerCase();
  if (rawType.includes("image") || rawType.includes("img")) {
    return "image";
  }
  if (rawType.includes("voice") || rawType.includes("audio")) {
    return "voice";
  }
  if (rawType.includes("video")) {
    return "video";
  }
  if (rawType.includes("file") || rawType.includes("appmsg")) {
    return "file";
  }
  return undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function detectMentionAndCleanText(
  rawText: string,
  mentions: string[],
  self: SelfIdentity,
): { mentionedBot: boolean; text: string } {
  const candidateIds = new Set<string>();
  const candidateNames = new Set<string>();
  if (self.wxid) {
    candidateIds.add(self.wxid);
  }
  if (self.displayName) {
    candidateNames.add(self.displayName);
  }
  for (const alias of self.aliases ?? []) {
    if (alias.trim()) {
      candidateNames.add(alias.trim());
    }
  }

  let mentionedBot = mentions.some((m) => candidateIds.has(m) || candidateNames.has(m));
  let text = rawText;

  for (const label of [...candidateNames, ...candidateIds]) {
    const pattern = new RegExp(`@${escapeRegExp(label)}(?:\\u2005|\\s|$)`, "gi");
    if (pattern.test(rawText)) {
      mentionedBot = true;
      text = text.replace(pattern, " ");
    }
  }

  return {
    mentionedBot,
    text: text.replace(/\s+/g, " ").trim(),
  };
}

function matchesAllowList(target: string, allowList: string[]): boolean {
  if (allowList.includes("*")) {
    return true;
  }
  const normalizedTarget = target.trim().toLowerCase();
  return allowList.some((entry) => entry.trim().toLowerCase() === normalizedTarget);
}

export type GatingResult =
  | { accepted: true; message: NormalizedInboundMessage }
  | { accepted: false; reason: "empty" | "self" | "dm-disabled" | "dm-not-allowlisted" | "group-disabled" | "group-not-allowlisted" | "mention-required" };

/**
 * Normalizes a raw stream event and applies DM/group allowlist and @mention gating.
 */
export function evaluateInboundEvent(
  event: StreamEventRecord,
  gating: GatingConfig,
  self: SelfIdentity = {},
): GatingResult {
  const chatId = (event.chatId ?? event.conversationId ?? event.peer ?? event.fromUser ?? "").trim();
  const senderId = (event.senderId ?? event.fromUser ?? chatId).trim();

  if (!chatId || !senderId) {
    return { accepted: false, reason: "empty" };
  }

  if (event.fromSelf === true || (self.wxid && senderId === self.wxid)) {
    return { accepted: false, reason: "self" };
  }

  const chatType = isGroupChatId(chatId) ? "group" : "direct";

  if (chatType === "direct") {
    if (gating.dmPolicy === "disabled") {
      return { accepted: false, reason: "dm-disabled" };
    }
    if (gating.dmPolicy === "allowlist" && !matchesAllowList(senderId, gating.allowFrom)) {
      return { accepted: false, reason: "dm-not-allowlisted" };
    }
  } else {
    if (gating.groupPolicy === "disabled") {
      return { accepted: false, reason: "group-disabled" };
    }
    if (gating.groupPolicy === "allowlist" && !matchesAllowList(chatId, gating.groupAllowFrom)) {
      return { accepted: false, reason: "group-not-allowlisted" };
    }
  }

  const rawText = (event.text ?? event.content ?? "").toString();
  const mentions = Array.isArray(event.mentions) ? event.mentions.filter((m) => typeof m === "string") : [];
  const { mentionedBot, text } = detectMentionAndCleanText(rawText, mentions, self);

  if (chatType === "group" && gating.requireMention && !mentionedBot) {
    return { accepted: false, reason: "mention-required" };
  }

  const mediaKind = detectMediaKind(event);
  const quoteContext = extractQuoteContext(event);
  const serverId = event.serverId !== undefined ? String(event.serverId) : undefined;

  return {
    accepted: true,
    message: {
      ...(event.eventId ? { eventId: event.eventId } : {}),
      ...(serverId ? { serverId } : {}),
      chatId,
      chatType,
      senderId,
      ...(event.senderName ? { senderName: event.senderName } : {}),
      text,
      rawText,
      mentions,
      mentionedBot,
      ...(mediaKind ? { mediaKind } : {}),
      ...(event.fileName ? { fileName: event.fileName } : {}),
      ...(event.durationMs !== undefined ? { durationMs: event.durationMs } : {}),
      ...(quoteContext ? { quoteContext } : {}),
      timestamp: normalizeTimestamp(event.timestamp),
      raw: event,
    },
  };
}
