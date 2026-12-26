import { createHash, randomUUID } from "node:crypto";
import {
  DEFAULT_CHUNK_BYTES,
  DEFAULT_POLL_INTERVAL_MS,
  DEFAULT_POLL_TIMEOUT_MS,
  PENDING_OPERATION_STATES,
  TERMINAL_FAILURE_STATES,
  TERMINAL_SUCCESS_STATES,
} from "./constants.js";
import {
  RPC_OPERATIONS,
  WebotOperationError,
  WebotRpcError,
  type ResponseFrame,
} from "./protocol.js";
import type { WebotStreamClient } from "./stream-client.js";

export type OperationResult = {
  operationId: string;
  state: string;
  status: number;
  body: Record<string, unknown>;
  raw: ResponseFrame;
};

export type PollOptions = {
  pollIntervalMs?: number;
  pollTimeoutMs?: number;
};

export type SendTextParams = PollOptions & {
  peer: string;
  text: string;
  mentions?: string[];
  operationId?: string;
};

export type SendImageParams = PollOptions & {
  peer: string;
  data: Buffer;
  mediaId?: string;
  operationId?: string;
};

export type SendVoiceParams = PollOptions & {
  peer: string;
  data: Buffer;
  durationMs: number;
  mediaId?: string;
  operationId?: string;
};

export type SendVideoParams = PollOptions & {
  peer: string;
  video: Buffer;
  thumbnail: Buffer;
  durationMs: number;
  mediaId?: string;
  operationId?: string;
  chunkSizeBytes?: number;
};

export type SendFileParams = PollOptions & {
  peer: string;
  fileName: string;
  data: Buffer;
  mediaId?: string;
  operationId?: string;
  chunkSizeBytes?: number;
};

function asRecord(value: unknown): Record<string, unknown> {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return {};
}

function sha256Hex(buffer: Buffer): string {
  return createHash("sha256").update(buffer).digest("hex");
}

function extractState(body: Record<string, unknown>, defaultState: string): string {
  const raw = body.state ?? body.status;
  return typeof raw === "string" && raw.trim().length > 0
    ? raw.trim().toUpperCase()
    : defaultState;
}

function extractRevision(response: ResponseFrame, fallback: string | number): string | number {
  const body = asRecord(response.body);
  if (typeof body.revision === "string" || typeof body.revision === "number") {
    return body.revision;
  }
  if (typeof response.headers?.etag === "string" && response.headers.etag.length > 0) {
    return response.headers.etag;
  }
  return fallback;
}

function assertSuccessStatus(response: ResponseFrame): void {
  if (response.status >= 400) {
    const body = asRecord(response.body);
    const code = typeof body.code === "string" ? body.code : `HTTP_${response.status}`;
    const detail =
      typeof body.detail === "string"
        ? body.detail
        : typeof body.message === "string"
          ? body.message
          : typeof body.title === "string"
            ? body.title
            : `RPC ${response.operationId} returned ${response.status}`;
    const retryable =
      typeof body.retryable === "boolean"
        ? body.retryable
        : response.status === 429 || response.status >= 500;
    throw new WebotRpcError({
      message: `RPC ${response.operationId} failed (${response.status} ${code}): ${detail}`,
      code,
      status: response.status,
      retryable,
      requestId: response.requestId,
      detail,
    });
  }
}

async function delay(ms: number): Promise<void> {
  await new Promise<void>((resolve) => {
    setTimeout(resolve, ms).unref?.();
  });
}

export class WebotRpcClient {
  private readonly stream: WebotStreamClient;
  private readonly pollIntervalMs: number;
  private readonly pollTimeoutMs: number;
  private readonly chunkSizeBytes: number;

  constructor(
    stream: WebotStreamClient,
    options: {
      pollIntervalMs?: number;
      pollTimeoutMs?: number;
      chunkSizeBytes?: number;
    } = {},
  ) {
    this.stream = stream;
    this.pollIntervalMs = options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    this.pollTimeoutMs = options.pollTimeoutMs ?? DEFAULT_POLL_TIMEOUT_MS;
    this.chunkSizeBytes = options.chunkSizeBytes ?? DEFAULT_CHUNK_BYTES;
  }

  private async pollOperation(params: {
    operationId: string;
    readOperationId: string;
    initialResponse?: ResponseFrame;
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
  }): Promise<OperationResult> {
    const intervalMs = params.pollIntervalMs ?? this.pollIntervalMs;
    const timeoutMs = params.pollTimeoutMs ?? this.pollTimeoutMs;
    const deadline = Date.now() + timeoutMs;

    if (params.initialResponse) {
      assertSuccessStatus(params.initialResponse);
      const body = asRecord(params.initialResponse.body);
      const state = extractState(
        body,
        params.initialResponse.status === 202 ? "QUEUED" : "SENT",
      );
      if (TERMINAL_SUCCESS_STATES.has(state)) {
        return {
          operationId: params.operationId,
          state,
          status: params.initialResponse.status,
          body,
          raw: params.initialResponse,
        };
      }
      if (TERMINAL_FAILURE_STATES.has(state)) {
        throw new WebotOperationError({
          operationId: params.operationId,
          state,
          message: `Operation ${params.operationId} ended in ${state}`,
          detail: body,
        });
      }
    }

    // Keep polling with the EXACT SAME operationId until terminal or timeout.
    while (true) {
      if (Date.now() >= deadline) {
        throw new WebotOperationError({
          operationId: params.operationId,
          state: "UNKNOWN",
          message: `Operation ${params.operationId} did not reach terminal state within ${timeoutMs}ms`,
        });
      }

      const response = await this.stream.sendRequest({
        operationId: params.readOperationId,
        path: { operationId: params.operationId },
      });
      assertSuccessStatus(response);

      const body = asRecord(response.body);
      const state = extractState(body, "UNKNOWN");

      if (TERMINAL_SUCCESS_STATES.has(state)) {
        return {
          operationId: params.operationId,
          state,
          status: response.status,
          body,
          raw: response,
        };
      }

      if (TERMINAL_FAILURE_STATES.has(state)) {
        throw new WebotOperationError({
          operationId: params.operationId,
          state,
          message: `Operation ${params.operationId} ended in ${state}`,
          detail: body,
        });
      }

      if (!PENDING_OPERATION_STATES.has(state)) {
        throw new WebotOperationError({
          operationId: params.operationId,
          state,
          message: `Operation ${params.operationId} returned unexpected state ${state}`,
          detail: body,
        });
      }

      await delay(intervalMs);
    }
  }

  private async sendWithIdempotentPoll(params: {
    operationId: string;
    sendOperationId: string;
    readOperationId: string;
    body: Record<string, unknown>;
    pollIntervalMs?: number;
    pollTimeoutMs?: number;
  }): Promise<OperationResult> {
    let initialResponse: ResponseFrame | undefined;
    try {
      initialResponse = await this.stream.sendRequest({
        operationId: params.sendOperationId,
        body: params.body,
      });
    } catch (error) {
      // NEVER generate a new operationId on timeout or disconnect; poll the same ID.
      if (error instanceof WebotRpcError && !error.retryable) {
        throw error;
      }
      return this.pollOperation({
        operationId: params.operationId,
        readOperationId: params.readOperationId,
        pollIntervalMs: params.pollIntervalMs,
        pollTimeoutMs: params.pollTimeoutMs,
      });
    }

    return this.pollOperation({
      operationId: params.operationId,
      readOperationId: params.readOperationId,
      initialResponse,
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Profile & Lists ---

  async readSelfProfile(): Promise<Record<string, unknown>> {
    const response = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.readSelfProfile,
    });
    assertSuccessStatus(response);
    return asRecord(response.body);
  }

  async querySavedConversations(query: Record<string, string | number | boolean> = {}): Promise<unknown> {
    const response = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.querySavedConversations,
      query,
    });
    assertSuccessStatus(response);
    return response.body;
  }

  async querySavedContacts(query: Record<string, string | number | boolean> = {}): Promise<unknown> {
    const response = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.querySavedContacts,
      query,
    });
    assertSuccessStatus(response);
    return response.body;
  }

  async querySavedChatRooms(query: Record<string, string | number | boolean> = {}): Promise<unknown> {
    const response = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.querySavedChatRooms,
      query,
    });
    assertSuccessStatus(response);
    return response.body;
  }

  async querySavedChatRoomMembers(
    groupId: string,
    query: Record<string, string | number | boolean> = {},
  ): Promise<unknown> {
    const response = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.querySavedChatRoomMembers,
      path: { groupId },
      query,
    });
    assertSuccessStatus(response);
    return response.body;
  }

  // --- Outbound Text ---

  async sendText(params: SendTextParams): Promise<OperationResult> {
    const operationId = params.operationId ?? randomUUID();
    const body: Record<string, unknown> = {
      operationId,
      peer: params.peer,
      text: params.text,
    };
    if (params.mentions && params.mentions.length > 0) {
      body.mentions = params.mentions;
    }

    return this.sendWithIdempotentPoll({
      operationId,
      sendOperationId: RPC_OPERATIONS.sendTextOnce,
      readOperationId: RPC_OPERATIONS.readTextOperation,
      body,
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Outbound Image ---

  async sendImage(params: SendImageParams): Promise<OperationResult> {
    const mediaId = params.mediaId ?? randomUUID();
    const operationId = params.operationId ?? randomUUID();

    const uploadResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.uploadImageAsset,
      body: {
        mediaId,
        data: params.data.toString("base64"),
      },
    });
    assertSuccessStatus(uploadResp);

    return this.sendWithIdempotentPoll({
      operationId,
      sendOperationId: RPC_OPERATIONS.sendImage,
      readOperationId: RPC_OPERATIONS.readImageOperation,
      body: { operationId, mediaId, peer: params.peer },
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Outbound Voice ---

  async sendVoice(params: SendVoiceParams): Promise<OperationResult> {
    const mediaId = params.mediaId ?? randomUUID();
    const operationId = params.operationId ?? randomUUID();

    const uploadResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.uploadVoiceAsset,
      body: {
        mediaId,
        data: params.data.toString("base64"),
        durationMs: params.durationMs,
      },
    });
    assertSuccessStatus(uploadResp);

    return this.sendWithIdempotentPoll({
      operationId,
      sendOperationId: RPC_OPERATIONS.sendVoice,
      readOperationId: RPC_OPERATIONS.readVoiceOperation,
      body: { operationId, mediaId, peer: params.peer },
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Outbound Video (chunked) ---

  async sendVideo(params: SendVideoParams): Promise<OperationResult> {
    const mediaId = params.mediaId ?? randomUUID();
    const operationId = params.operationId ?? randomUUID();
    const chunkSize = params.chunkSizeBytes ?? this.chunkSizeBytes;

    const beginResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.beginVideoAsset,
      body: {
        mediaId,
        videoLength: params.video.byteLength,
        thumbnailLength: params.thumbnail.byteLength,
        durationMs: params.durationMs,
        expectedVideoSha256: sha256Hex(params.video),
        expectedThumbnailSha256: sha256Hex(params.thumbnail),
      },
    });
    assertSuccessStatus(beginResp);
    let revision: string | number = extractRevision(beginResp, 0);

    for (const part of [
      { name: "VIDEO" as const, buffer: params.video },
      { name: "THUMBNAIL" as const, buffer: params.thumbnail },
    ]) {
      let offset = 0;
      while (offset < part.buffer.byteLength) {
        const end = Math.min(offset + chunkSize, part.buffer.byteLength);
        const chunk = part.buffer.subarray(offset, end);
        const chunkResp = await this.stream.sendRequest({
          operationId: RPC_OPERATIONS.appendVideoAssetChunk,
          path: { mediaId },
          body: {
            part: part.name,
            offset,
            revision,
            data: chunk.toString("base64"),
          },
        });
        assertSuccessStatus(chunkResp);
        revision = extractRevision(chunkResp, revision);
        offset = end;
      }
    }

    const completeResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.completeVideoAsset,
      path: { mediaId },
      body: { revision },
    });
    assertSuccessStatus(completeResp);

    return this.sendWithIdempotentPoll({
      operationId,
      sendOperationId: RPC_OPERATIONS.sendVideo,
      readOperationId: RPC_OPERATIONS.readVideoOperation,
      body: { operationId, mediaId, peer: params.peer },
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Outbound File (chunked) ---

  async sendFile(params: SendFileParams): Promise<OperationResult> {
    const mediaId = params.mediaId ?? randomUUID();
    const operationId = params.operationId ?? randomUUID();
    const chunkSize = params.chunkSizeBytes ?? this.chunkSizeBytes;

    const beginResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.beginFileAsset,
      body: {
        mediaId,
        fileName: params.fileName,
        byteLength: params.data.byteLength,
        expectedSha256: sha256Hex(params.data),
      },
    });
    assertSuccessStatus(beginResp);
    let revision: string | number = extractRevision(beginResp, 0);

    let offset = 0;
    while (offset < params.data.byteLength) {
      const end = Math.min(offset + chunkSize, params.data.byteLength);
      const chunk = params.data.subarray(offset, end);
      const chunkResp = await this.stream.sendRequest({
        operationId: RPC_OPERATIONS.appendFileAssetChunk,
        path: { mediaId },
        body: {
          offset,
          revision,
          data: chunk.toString("base64"),
        },
      });
      assertSuccessStatus(chunkResp);
      revision = extractRevision(chunkResp, revision);
      offset = end;
    }

    const completeResp = await this.stream.sendRequest({
      operationId: RPC_OPERATIONS.completeFileAsset,
      path: { mediaId },
      body: { revision },
    });
    assertSuccessStatus(completeResp);

    return this.sendWithIdempotentPoll({
      operationId,
      sendOperationId: RPC_OPERATIONS.sendFile,
      readOperationId: RPC_OPERATIONS.readFileOperation,
      body: { operationId, mediaId, peer: params.peer },
      pollIntervalMs: params.pollIntervalMs,
      pollTimeoutMs: params.pollTimeoutMs,
    });
  }

  // --- Inbound Media Download ---

  async downloadChatMedia(
    kind: "image" | "voice" | "video" | "file",
    serverId: string | number,
  ): Promise<{ data: Buffer; contentType?: string; headers: Record<string, unknown> }> {
    const operationId =
      kind === "image"
        ? RPC_OPERATIONS.downloadChatImage
        : kind === "voice"
          ? RPC_OPERATIONS.downloadChatVoice
          : kind === "video"
            ? RPC_OPERATIONS.downloadChatVideo
            : RPC_OPERATIONS.downloadChatFile;

    const response = await this.stream.sendRequest({
      operationId,
      path: { serverId: String(serverId) },
    });
    assertSuccessStatus(response);

    if (typeof response.bodyBase64 !== "string") {
      throw new WebotRpcError({
        message: `Expected bodyBase64 from ${operationId} for serverId ${serverId}`,
        code: "MISSING_MEDIA_BODY",
        status: response.status,
        retryable: false,
        requestId: response.requestId,
      });
    }

    const contentType =
      typeof response.headers?.contentType === "string"
        ? response.headers.contentType
        : undefined;

    return {
      data: Buffer.from(response.bodyBase64, "base64"),
      ...(contentType ? { contentType } : {}),
      headers: response.headers ?? {},
    };
  }
}
