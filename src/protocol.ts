import { z } from "zod";
import { STREAM_PROTOCOL } from "./constants.js";

// --- Step 1: HTTP Ticket Exchange ---

export const OpenConnectionRequestSchema = z
  .object({
    consumerId: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
    subscriptions: z.array(z.literal("MESSAGE")).min(1),
    clientMeta: z
      .object({
        name: z.string().min(1),
        version: z.string().min(1),
      })
      .strict(),
  })
  .strict();

export type OpenConnectionRequest = z.infer<typeof OpenConnectionRequestSchema>;

export const OpenConnectionResponseSchema = z.object({
  endpoint: z.string().min(1),
  ticket: z.string().min(1),
  ticketId: z.string().min(1),
  expiresIn: z.number().positive(),
  heartbeatSeconds: z.number().positive(),
  protocol: z.literal(STREAM_PROTOCOL),
});

export type OpenConnectionResponse = z.infer<typeof OpenConnectionResponseSchema>;

// --- Server -> Client Frames ---

export const HelloFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("hello"),
  connectionId: z.string().min(1),
  deviceId: z.string().min(1),
  accountId: z.string().min(1),
  consumerId: z.string().min(1),
  cursor: z.union([z.string(), z.number()]),
  headCursor: z.union([z.string(), z.number()]),
  heartbeatSeconds: z.number().positive(),
  maxInFlightEvents: z.number().int().positive(),
  maxFrameBytes: z.number().int().positive(),
});

export type HelloFrame = z.infer<typeof HelloFrameSchema>;

export const StreamEventRecordSchema = z
  .object({
    eventId: z.string().optional(),
    serverId: z.union([z.string(), z.number()]).optional(),
    type: z.string().optional(),
    kind: z.string().optional(),
    timestamp: z.union([z.number(), z.string()]).optional(),
    chatId: z.string().optional(),
    peer: z.string().optional(),
    conversationId: z.string().optional(),
    senderId: z.string().optional(),
    senderName: z.string().optional(),
    fromUser: z.string().optional(),
    toUser: z.string().optional(),
    fromSelf: z.boolean().optional(),
    text: z.string().optional(),
    content: z.string().optional(),
    mentions: z.array(z.string()).optional(),
    mediaKind: z.enum(["image", "voice", "video", "file"]).optional(),
    mediaType: z.string().optional(),
    fileName: z.string().optional(),
    durationMs: z.number().optional(),
    quotedMessage: z
      .object({
        messageId: z.union([z.string(), z.number()]).optional(),
        serverId: z.union([z.string(), z.number()]).optional(),
        senderId: z.string().optional(),
        senderName: z.string().optional(),
        text: z.string().optional(),
      })
      .passthrough()
      .optional(),
    referMsg: z
      .object({
        messageId: z.union([z.string(), z.number()]).optional(),
        serverId: z.union([z.string(), z.number()]).optional(),
        senderId: z.string().optional(),
        senderName: z.string().optional(),
        text: z.string().optional(),
      })
      .passthrough()
      .optional(),
    quote: z
      .object({
        messageId: z.union([z.string(), z.number()]).optional(),
        serverId: z.union([z.string(), z.number()]).optional(),
        senderId: z.string().optional(),
        senderName: z.string().optional(),
        text: z.string().optional(),
      })
      .passthrough()
      .optional(),
  })
  .passthrough();

export type StreamEventRecord = z.infer<typeof StreamEventRecordSchema>;

export const EventFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("event"),
  connectionId: z.string().min(1),
  deliveryId: z.string().min(1),
  cursor: z.union([z.string(), z.number()]),
  streamKind: z.literal("SYNC_EVENTS"),
  events: z.array(StreamEventRecordSchema),
});

export type EventFrame = z.infer<typeof EventFrameSchema>;

export const AckedFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("acked"),
  connectionId: z.string().min(1),
  deliveryId: z.string().min(1),
  cursor: z.union([z.string(), z.number()]),
});

export type AckedFrame = z.infer<typeof AckedFrameSchema>;

export const ServerPingPongFrameSchema = z.object({
  version: z.literal(1),
  type: z.union([z.literal("ping"), z.literal("pong")]),
  connectionId: z.string().min(1),
  timestamp: z.number(),
});

export type ServerPingPongFrame = z.infer<typeof ServerPingPongFrameSchema>;

export const ResponseHeadersSchema = z
  .object({
    contentType: z.string().optional(),
    etag: z.string().optional(),
    xRequestId: z.string().optional(),
    location: z.string().optional(),
  })
  .passthrough();

export const ResponseFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("response"),
  requestId: z.string().min(1),
  operationId: z.string().min(1),
  status: z.number().int(),
  headers: ResponseHeadersSchema.optional().default({}),
  body: z.unknown().optional(),
  bodyBase64: z.string().optional(),
});

export type ResponseFrame = z.infer<typeof ResponseFrameSchema>;

export const ErrorFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("error"),
  code: z.string().min(1),
  status: z.number().int(),
  title: z.string(),
  retryable: z.boolean(),
  requestId: z.string().optional(),
  detail: z.string().optional(),
});

export type ErrorFrame = z.infer<typeof ErrorFrameSchema>;

export const CloseFrameSchema = z.object({
  version: z.literal(1),
  type: z.literal("close"),
  code: z.union([z.string(), z.number()]),
  reason: z.string(),
  retryable: z.boolean(),
  retryAfterMs: z.number().nonnegative().optional(),
});

export type CloseFrame = z.infer<typeof CloseFrameSchema>;

export const ServerFrameSchema = z.discriminatedUnion("type", [
  HelloFrameSchema,
  EventFrameSchema,
  AckedFrameSchema,
  ServerPingPongFrameSchema.extend({ type: z.literal("ping") }),
  ServerPingPongFrameSchema.extend({ type: z.literal("pong") }),
  ResponseFrameSchema,
  ErrorFrameSchema,
  CloseFrameSchema,
]);

export type ServerFrame = z.infer<typeof ServerFrameSchema>;

// --- Client -> Server Frames (STRICT: NO extra fields allowed) ---

export const ClientAckFrameSchema = z
  .object({
    version: z.literal(1),
    type: z.literal("ack"),
    connectionId: z.string().min(1),
    deliveryId: z.string().min(1),
    cursor: z.union([z.string(), z.number()]),
  })
  .strict();

export type ClientAckFrame = z.infer<typeof ClientAckFrameSchema>;

export const ClientPingPongFrameSchema = z
  .object({
    version: z.literal(1),
    type: z.union([z.literal("ping"), z.literal("pong")]),
    connectionId: z.string().min(1),
    timestamp: z.number(),
  })
  .strict();

export type ClientPingPongFrame = z.infer<typeof ClientPingPongFrameSchema>;

export const ClientRequestHeadersSchema = z
  .object({
    contentType: z.string().optional(),
    ifMatch: z.string().optional(),
  })
  .strict();

export type ClientRequestHeaders = z.infer<typeof ClientRequestHeadersSchema>;

export const ClientRequestFrameSchema = z
  .object({
    version: z.literal(1),
    type: z.literal("request"),
    requestId: z.string().min(1),
    operationId: z.string().min(1),
    path: z.record(z.string(), z.string()),
    query: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])),
    headers: ClientRequestHeadersSchema,
    body: z.unknown().optional(),
  })
  .strict();

export type ClientRequestFrame = z.infer<typeof ClientRequestFrameSchema>;

export function buildAckFrame(
  connectionId: string,
  deliveryId: string,
  cursor: string | number,
): ClientAckFrame {
  return ClientAckFrameSchema.parse({
    version: 1,
    type: "ack",
    connectionId,
    deliveryId,
    cursor,
  });
}

export function buildPingFrame(connectionId: string, timestamp = Date.now()): ClientPingPongFrame {
  return ClientPingPongFrameSchema.parse({
    version: 1,
    type: "ping",
    connectionId,
    timestamp,
  });
}

export function buildPongFrame(connectionId: string, timestamp: number): ClientPingPongFrame {
  return ClientPingPongFrameSchema.parse({
    version: 1,
    type: "pong",
    connectionId,
    timestamp,
  });
}

export function buildRequestFrame(params: {
  requestId: string;
  operationId: string;
  path: Record<string, string>;
  query?: Record<string, string | number | boolean>;
  headers?: { contentType?: string; ifMatch?: string };
  body?: unknown;
}): ClientRequestFrame {
  const headers: ClientRequestHeaders = {};
  if (params.headers?.contentType !== undefined) {
    headers.contentType = params.headers.contentType;
  } else if (params.body !== undefined) {
    headers.contentType = "application/json";
  }
  if (params.headers?.ifMatch !== undefined) {
    headers.ifMatch = params.headers.ifMatch;
  }

  const candidate: Record<string, unknown> = {
    version: 1,
    type: "request",
    requestId: params.requestId,
    operationId: params.operationId,
    path: { ...params.path },
    query: params.query ? { ...params.query } : {},
    headers,
  };
  if (params.body !== undefined) {
    candidate.body = params.body;
  }
  // Explicitly validates strict shape and guarantees bodyBase64 is omitted when unused.
  return ClientRequestFrameSchema.parse(candidate);
}

// --- Error Types ---

export class WebotStreamFatalError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable = false as const;
  readonly detail?: string;

  constructor(params: { message: string; code: string; status: number; detail?: string }) {
    super(params.message);
    this.name = "WebotStreamFatalError";
    this.code = params.code;
    this.status = params.status;
    this.detail = params.detail;
  }
}

export class WebotRpcError extends Error {
  readonly code: string;
  readonly status: number;
  readonly retryable: boolean;
  readonly requestId?: string;
  readonly detail?: string;

  constructor(params: {
    message: string;
    code: string;
    status: number;
    retryable: boolean;
    requestId?: string;
    detail?: string;
  }) {
    super(params.message);
    this.name = "WebotRpcError";
    this.code = params.code;
    this.status = params.status;
    this.retryable = params.retryable;
    this.requestId = params.requestId;
    this.detail = params.detail;
  }
}

export class WebotOperationError extends Error {
  readonly operationId: string;
  readonly state: string;
  readonly detail?: unknown;

  constructor(params: { operationId: string; state: string; message: string; detail?: unknown }) {
    super(params.message);
    this.name = "WebotOperationError";
    this.operationId = params.operationId;
    this.state = params.state;
    this.detail = params.detail;
  }
}

// --- RPC Operation IDs ---

export const RPC_OPERATIONS = {
  readSelfProfile: "readWechatSelfProfileOnDevice",
  sendTextOnce: "sendTextOnceOnDevice",
  readTextOperation: "readTextOperationOnDevice",
  uploadImageAsset: "uploadImageAssetOnDevice",
  sendImage: "sendImageOnDevice",
  readImageOperation: "readImageOperationOnDevice",
  uploadVoiceAsset: "uploadVoiceAssetOnDevice",
  sendVoice: "sendVoiceOnDevice",
  readVoiceOperation: "readVoiceOperationOnDevice",
  beginVideoAsset: "beginVideoAssetOnDevice",
  appendVideoAssetChunk: "appendVideoAssetChunkOnDevice",
  completeVideoAsset: "completeVideoAssetOnDevice",
  sendVideo: "sendVideoOnDevice",
  readVideoOperation: "readVideoOperationOnDevice",
  beginFileAsset: "beginFileAssetOnDevice",
  appendFileAssetChunk: "appendFileAssetChunkOnDevice",
  completeFileAsset: "completeFileAssetOnDevice",
  sendFile: "sendFileOnDevice",
  readFileOperation: "readFileOperationOnDevice",
  downloadChatImage: "downloadChatImageFileOnDevice",
  downloadChatVoice: "downloadChatVoiceFileOnDevice",
  downloadChatVideo: "downloadChatVideoFileOnDevice",
  downloadChatFile: "downloadChatFileFileOnDevice",
  querySavedConversations: "querySavedConversationsOnDevice",
  querySavedContacts: "querySavedContactsOnDevice",
  querySavedChatRooms: "querySavedChatRoomsOnDevice",
  querySavedChatRoomMembers: "querySavedChatRoomMembersOnDevice",
} as const;
