import { randomUUID } from "node:crypto";
import WebSocket from "ws";
import {
  DEFAULT_HEARTBEAT_SECONDS,
  DEFAULT_RECONNECT_BASE_MS,
  DEFAULT_RECONNECT_MAX_MS,
  DEFAULT_RPC_TIMEOUT_MS,
  FATAL_HTTP_STATUSES,
  PLUGIN_CLIENT_NAME,
  PLUGIN_VERSION,
  STREAM_PROTOCOL,
} from "./constants.js";
import {
  buildAckFrame,
  buildPingFrame,
  buildPongFrame,
  buildRequestFrame,
  OpenConnectionRequestSchema,
  OpenConnectionResponseSchema,
  ServerFrameSchema,
  WebotRpcError,
  WebotStreamFatalError,
  type AckedFrame,
  type CloseFrame,
  type ErrorFrame,
  type EventFrame,
  type HelloFrame,
  type OpenConnectionResponse,
  type ResponseFrame,
} from "./protocol.js";

export type StreamLogger = {
  debug?: (message: string, meta?: Record<string, unknown>) => void;
  info: (message: string, meta?: Record<string, unknown>) => void;
  warn: (message: string, meta?: Record<string, unknown>) => void;
  error: (message: string, meta?: Record<string, unknown>) => void;
};

export type StreamClientOptions = {
  baseUrl: string;
  deviceId: string;
  accountId: string;
  apiKey: string;
  consumerId: string;
  rpcTimeoutMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  logger?: StreamLogger;
  fetchImpl?: typeof fetch;
  onHello?: (frame: HelloFrame) => void | Promise<void>;
  onEventFrame?: (frame: EventFrame) => Promise<void>;
  onAcked?: (frame: AckedFrame) => void;
  onFatalError?: (error: WebotStreamFatalError) => void;
  onReconnect?: (info: { attempt: number; delayMs: number; reason: string }) => void;
  onStatusChange?: (status: StreamConnectionState) => void;
};

export type StreamConnectionState =
  | "idle"
  | "opening"
  | "connecting"
  | "connected"
  | "reconnecting"
  | "stopped"
  | "fatal";

type PendingRequest = {
  requestId: string;
  operationId: string;
  resolve: (frame: ResponseFrame) => void;
  reject: (error: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export type SendRpcParams = {
  operationId: string;
  path?: Record<string, string>;
  query?: Record<string, string | number | boolean>;
  headers?: { contentType?: string; ifMatch?: string };
  body?: unknown;
  timeoutMs?: number;
};

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, "");
}

function parseRetryAfterMs(headerValue: string | null): number | undefined {
  if (!headerValue) {
    return undefined;
  }
  const asSeconds = Number(headerValue.trim());
  if (Number.isFinite(asSeconds) && asSeconds >= 0) {
    return Math.round(asSeconds * 1000);
  }
  const parsedDate = Date.parse(headerValue);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, parsedDate - Date.now());
  }
  return undefined;
}

const NOOP_LOGGER: StreamLogger = {
  info: () => {},
  warn: () => {},
  error: () => {},
};

export class WebotStreamClient {
  private readonly options: StreamClientOptions;
  private readonly logger: StreamLogger;
  private readonly fetchImpl: typeof fetch;
  private readonly rpcTimeoutMs: number;
  private readonly reconnectBaseMs: number;
  private readonly reconnectMaxMs: number;

  private ws: WebSocket | null = null;
  private state: StreamConnectionState = "idle";
  private connectionId: string | null = null;
  private lastCursor: string | number | null = null;
  private heartbeatTimer: ReturnType<typeof setInterval> | null = null;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private reconnectAttempt = 0;
  private stopped = false;
  private fatalError: WebotStreamFatalError | null = null;
  private pendingRequests = new Map<string, PendingRequest>();
  private helloWaiters: Array<{ resolve: (frame: HelloFrame) => void; reject: (err: Error) => void }> = [];
  private currentAbortController: AbortController | null = null;

  constructor(options: StreamClientOptions) {
    this.options = {
      ...options,
      baseUrl: normalizeBaseUrl(options.baseUrl),
    };
    this.logger = options.logger ?? NOOP_LOGGER;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.rpcTimeoutMs = options.rpcTimeoutMs ?? DEFAULT_RPC_TIMEOUT_MS;
    this.reconnectBaseMs = options.reconnectBaseMs ?? DEFAULT_RECONNECT_BASE_MS;
    this.reconnectMaxMs = options.reconnectMaxMs ?? DEFAULT_RECONNECT_MAX_MS;
  }

  get connectionState(): StreamConnectionState {
    return this.state;
  }

  get activeConnectionId(): string | null {
    return this.connectionId;
  }

  get lastAckedCursor(): string | number | null {
    return this.lastCursor;
  }

  get lastFatalError(): WebotStreamFatalError | null {
    return this.fatalError;
  }

  private setState(next: StreamConnectionState): void {
    this.state = next;
    this.options.onStatusChange?.(next);
  }

  async start(): Promise<HelloFrame> {
    this.stopped = false;
    this.fatalError = null;
    this.reconnectAttempt = 0;
    return this.connectOnce();
  }

  async stop(): Promise<void> {
    this.stopped = true;
    this.clearTimers();
    this.currentAbortController?.abort();
    this.currentAbortController = null;

    this.rejectAllPending(new Error("Stream client stopped"));
    this.rejectAllHelloWaiters(new Error("Stream client stopped"));

    const socket = this.ws;
    this.ws = null;
    this.connectionId = null;

    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      await new Promise<void>((resolve) => {
        const done = () => resolve();
        socket.once("close", done);
        socket.once("error", done);
        try {
          socket.close(1000, "client shutdown");
        } catch {
          done();
        }
        setTimeout(() => {
          try {
            socket.terminate();
          } catch {
            // ignore
          }
          done();
        }, 500).unref();
      });
    }

    if (this.state !== "fatal") {
      this.setState("stopped");
    }
  }

  async openTicket(): Promise<OpenConnectionResponse> {
    const url = `${this.options.baseUrl}/stream/v1/devices/${encodeURIComponent(this.options.deviceId)}/accounts/${encodeURIComponent(this.options.accountId)}/connections/open`;
    const body = OpenConnectionRequestSchema.parse({
      consumerId: this.options.consumerId,
      subscriptions: ["MESSAGE"],
      clientMeta: {
        name: PLUGIN_CLIENT_NAME,
        version: PLUGIN_VERSION,
      },
    });

    const controller = new AbortController();
    this.currentAbortController = controller;

    let response: Response;
    try {
      response = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.options.apiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      });
    } finally {
      if (this.currentAbortController === controller) {
        this.currentAbortController = null;
      }
    }

    if (!response.ok) {
      let payload: Record<string, unknown> = {};
      try {
        const text = await response.text();
        if (text) {
          payload = JSON.parse(text) as Record<string, unknown>;
        }
      } catch {
        // non-JSON error body
      }

      const code =
        typeof payload.code === "string"
          ? payload.code
          : response.status === 409
            ? "StreamConsumerOccupied"
            : `HTTP_${response.status}`;
      const detail =
        typeof payload.detail === "string"
          ? payload.detail
          : typeof payload.message === "string"
            ? payload.message
            : typeof payload.title === "string"
              ? payload.title
              : response.statusText;
      const retryableFlag =
        typeof payload.retryable === "boolean"
          ? payload.retryable
          : !FATAL_HTTP_STATUSES.has(response.status) && (response.status === 429 || response.status >= 500);

      if (FATAL_HTTP_STATUSES.has(response.status) || !retryableFlag) {
        throw new WebotStreamFatalError({
          message: `Failed to open stream ticket (${response.status} ${code}): ${detail}`,
          code,
          status: response.status,
          detail,
        });
      }

      const retryAfterMs =
        typeof payload.retryAfterMs === "number"
          ? payload.retryAfterMs
          : parseRetryAfterMs(response.headers.get("retry-after"));

      const err = new WebotRpcError({
        message: `Retryable ticket error (${response.status} ${code}): ${detail}`,
        code,
        status: response.status,
        retryable: true,
        detail,
      });
      if (retryAfterMs !== undefined) {
        (err as { retryAfterMs?: number }).retryAfterMs = retryAfterMs;
      }
      throw err;
    }

    const json = await response.json();
    return OpenConnectionResponseSchema.parse(json);
  }

  private async connectOnce(): Promise<HelloFrame> {
    if (this.stopped) {
      throw new Error("Stream client stopped");
    }

    this.setState(this.reconnectAttempt > 0 ? "reconnecting" : "opening");

    let ticketResp: OpenConnectionResponse;
    try {
      ticketResp = await this.openTicket();
    } catch (error) {
      if (error instanceof WebotStreamFatalError) {
        this.triggerFatal(error);
        throw error;
      }
      throw error;
    }

    if (this.stopped) {
      throw new Error("Stream client stopped");
    }

    this.setState("connecting");

    const socket = new WebSocket(ticketResp.endpoint, STREAM_PROTOCOL, {
      headers: {
        "X-Webot-Stream-Ticket": ticketResp.ticket,
      },
    });
    this.ws = socket;

    const helloPromise = new Promise<HelloFrame>((resolve, reject) => {
      this.helloWaiters.push({ resolve, reject });
    });

    let closeHandled = false;
    let suppressReconnect = false;
    let requestedRetryAfterMs: number | undefined;

    socket.on("message", (data) => {
      const text = typeof data === "string" ? data : data.toString("utf8");
      void this.handleRawMessage(text, (info) => {
        if (info.fatal) {
          suppressReconnect = true;
        }
        if (info.retryAfterMs !== undefined) {
          requestedRetryAfterMs = info.retryAfterMs;
        }
      });
    });

    socket.on("error", (err) => {
      this.logger.warn("WebOT stream socket error", { error: err.message });
    });

    socket.on("close", (code, reasonBuf) => {
      if (closeHandled) {
        return;
      }
      closeHandled = true;
      this.clearHeartbeat();
      if (this.ws === socket) {
        this.ws = null;
        this.connectionId = null;
      }
      const reason = reasonBuf.toString("utf8") || `ws closed (${code})`;
      this.rejectAllPending(new Error(`Stream disconnected: ${reason}`));
      this.rejectAllHelloWaiters(new Error(`Stream closed before hello: ${reason}`));

      if (!this.stopped && !suppressReconnect && !this.fatalError) {
        this.scheduleReconnect(reason, requestedRetryAfterMs);
      }
    });

    return helloPromise.then((hello) => {
      this.startHeartbeat(hello.heartbeatSeconds || ticketResp.heartbeatSeconds || DEFAULT_HEARTBEAT_SECONDS);
      return hello;
    });
  }

  private async handleRawMessage(
    rawText: string,
    onControl: (info: { fatal?: boolean; retryAfterMs?: number }) => void,
  ): Promise<void> {
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(rawText);
    } catch (err) {
      this.logger.warn("Ignoring malformed JSON frame from stream", {
        error: err instanceof Error ? err.message : String(err),
      });
      return;
    }

    const parsed = ServerFrameSchema.safeParse(parsedJson);
    if (!parsed.success) {
      this.logger.warn("Ignoring unrecognized stream frame", {
        issues: parsed.error.issues.map((i) => i.message),
      });
      return;
    }

    const frame = parsed.data;
    switch (frame.type) {
      case "hello":
        this.connectionId = frame.connectionId;
        this.reconnectAttempt = 0;
        this.setState("connected");
        this.resolveAllHelloWaiters(frame);
        await this.options.onHello?.(frame);
        break;

      case "event":
        await this.handleEventFrame(frame);
        break;

      case "acked":
        this.lastCursor = frame.cursor;
        this.options.onAcked?.(frame);
        break;

      case "ping":
        if (this.ws?.readyState === WebSocket.OPEN) {
          this.sendJson(buildPongFrame(frame.connectionId, frame.timestamp));
        }
        break;

      case "pong":
        // Heartbeat confirmed.
        break;

      case "response":
        this.handleResponseFrame(frame);
        break;

      case "error":
        this.handleErrorFrame(frame, onControl);
        break;

      case "close":
        this.handleCloseFrame(frame, onControl);
        break;
    }
  }

  private async handleEventFrame(frame: EventFrame): Promise<void> {
    try {
      if (this.options.onEventFrame) {
        await this.options.onEventFrame(frame);
      }
    } catch (error) {
      // Do NOT send ack if durable handoff fails so the server can redeliver.
      this.logger.error("Inbound event handoff failed; withholding ack", {
        deliveryId: frame.deliveryId,
        cursor: frame.cursor,
        error: error instanceof Error ? error.message : String(error),
      });
      return;
    }

    if (this.ws?.readyState === WebSocket.OPEN) {
      this.sendJson(buildAckFrame(frame.connectionId, frame.deliveryId, frame.cursor));
    }
  }

  private handleResponseFrame(frame: ResponseFrame): void {
    const pending = this.pendingRequests.get(frame.requestId);
    if (!pending) {
      return;
    }
    this.pendingRequests.delete(frame.requestId);
    clearTimeout(pending.timer);
    pending.resolve(frame);
  }

  private handleErrorFrame(
    frame: ErrorFrame,
    onControl: (info: { fatal?: boolean; retryAfterMs?: number }) => void,
  ): void {
    if (frame.requestId && this.pendingRequests.has(frame.requestId)) {
      const pending = this.pendingRequests.get(frame.requestId)!;
      this.pendingRequests.delete(frame.requestId);
      clearTimeout(pending.timer);
      pending.reject(
        new WebotRpcError({
          message: `RPC ${pending.operationId} failed (${frame.status} ${frame.code}): ${frame.detail ?? frame.title}`,
          code: frame.code,
          status: frame.status,
          retryable: frame.retryable,
          requestId: frame.requestId,
          detail: frame.detail,
        }),
      );
      return;
    }

    if (!frame.retryable || FATAL_HTTP_STATUSES.has(frame.status)) {
      onControl({ fatal: true });
      const fatal = new WebotStreamFatalError({
        message: `Stream fatal error (${frame.status} ${frame.code}): ${frame.detail ?? frame.title}`,
        code: frame.code,
        status: frame.status,
        detail: frame.detail,
      });
      this.triggerFatal(fatal);
      this.rejectAllHelloWaiters(fatal);
      this.closeActiveSocket(1008, frame.code);
      return;
    }

    this.logger.warn("Retryable stream error; reconnecting with fresh ticket", {
      code: frame.code,
      status: frame.status,
      detail: frame.detail,
    });
    this.closeActiveSocket(1011, frame.code);
  }

  private handleCloseFrame(
    frame: CloseFrame,
    onControl: (info: { fatal?: boolean; retryAfterMs?: number }) => void,
  ): void {
    if (!frame.retryable) {
      onControl({ fatal: true });
      const numericCode = typeof frame.code === "number" ? frame.code : 4000;
      const fatal = new WebotStreamFatalError({
        message: `Stream closed permanently (${frame.code}): ${frame.reason}`,
        code: String(frame.code),
        status: numericCode,
        detail: frame.reason,
      });
      this.triggerFatal(fatal);
      this.rejectAllHelloWaiters(fatal);
      this.closeActiveSocket(1000, frame.reason);
      return;
    }

    onControl({ retryAfterMs: frame.retryAfterMs });
    this.logger.warn("Stream requested retryable close", {
      code: frame.code,
      reason: frame.reason,
      retryAfterMs: frame.retryAfterMs,
    });
    this.closeActiveSocket(1000, frame.reason);
  }

  private closeActiveSocket(code: number, reason: string): void {
    const socket = this.ws;
    if (socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)) {
      try {
        socket.close(code, reason.slice(0, 120));
      } catch {
        // ignore
      }
    }
  }

  private triggerFatal(error: WebotStreamFatalError): void {
    this.fatalError = error;
    this.clearTimers();
    this.setState("fatal");
    this.rejectAllPending(error);
    this.options.onFatalError?.(error);
  }

  private computeReconnectDelayMs(explicitMs?: number): number {
    if (explicitMs !== undefined && Number.isFinite(explicitMs) && explicitMs >= 0) {
      return explicitMs;
    }
    const exp = Math.min(
      this.reconnectMaxMs,
      this.reconnectBaseMs * Math.pow(2, Math.max(0, this.reconnectAttempt - 1)),
    );
    const jitter = Math.floor(Math.random() * Math.max(10, Math.round(exp * 0.25)));
    return Math.min(this.reconnectMaxMs, exp + jitter);
  }

  private scheduleReconnect(reason: string, explicitDelayMs?: number): void {
    if (this.stopped || this.fatalError || this.reconnectTimer) {
      return;
    }
    this.reconnectAttempt += 1;
    const delayMs = this.computeReconnectDelayMs(explicitDelayMs);
    this.setState("reconnecting");
    this.options.onReconnect?.({ attempt: this.reconnectAttempt, delayMs, reason });

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      if (this.stopped || this.fatalError) {
        return;
      }
      void this.connectOnce().catch((err) => {
        if (err instanceof WebotStreamFatalError) {
          return;
        }
        const retryAfterMs =
          typeof (err as { retryAfterMs?: unknown })?.retryAfterMs === "number"
            ? (err as { retryAfterMs: number }).retryAfterMs
            : undefined;
        this.logger.warn("Reconnect attempt failed", {
          attempt: this.reconnectAttempt,
          error: err instanceof Error ? err.message : String(err),
        });
        this.scheduleReconnect(
          err instanceof Error ? err.message : String(err),
          retryAfterMs,
        );
      });
    }, delayMs);
    this.reconnectTimer.unref?.();
  }

  private startHeartbeat(heartbeatSeconds: number): void {
    this.clearHeartbeat();
    const intervalMs = Math.max(1000, Math.round(heartbeatSeconds * 1000));
    this.heartbeatTimer = setInterval(() => {
      if (this.ws?.readyState === WebSocket.OPEN && this.connectionId) {
        this.sendJson(buildPingFrame(this.connectionId, Date.now()));
      }
    }, intervalMs);
    this.heartbeatTimer.unref?.();
  }

  private clearHeartbeat(): void {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private clearTimers(): void {
    this.clearHeartbeat();
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendJson(payload: unknown): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      throw new Error("WebOT stream socket is not open");
    }
    this.ws.send(JSON.stringify(payload));
  }

  private resolveAllHelloWaiters(frame: HelloFrame): void {
    const waiters = this.helloWaiters.splice(0);
    for (const waiter of waiters) {
      waiter.resolve(frame);
    }
  }

  private rejectAllHelloWaiters(error: Error): void {
    const waiters = this.helloWaiters.splice(0);
    for (const waiter of waiters) {
      waiter.reject(error);
    }
  }

  private rejectAllPending(error: Error): void {
    for (const pending of this.pendingRequests.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.pendingRequests.clear();
  }

  sendRequest(params: SendRpcParams): Promise<ResponseFrame> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`Cannot send RPC ${params.operationId}: stream not connected`));
    }

    const requestId = randomUUID();
    const frame = buildRequestFrame({
      requestId,
      operationId: params.operationId,
      path: {
        deviceId: this.options.deviceId,
        accountId: this.options.accountId,
        ...(params.path ?? {}),
      },
      query: params.query,
      headers: params.headers,
      body: params.body,
    });

    const timeoutMs = params.timeoutMs ?? this.rpcTimeoutMs;

    return new Promise<ResponseFrame>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pendingRequests.delete(requestId);
        reject(new Error(`RPC ${params.operationId} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      timer.unref?.();

      this.pendingRequests.set(requestId, {
        requestId,
        operationId: params.operationId,
        resolve,
        reject,
        timer,
      });

      try {
        this.sendJson(frame);
      } catch (err) {
        clearTimeout(timer);
        this.pendingRequests.delete(requestId);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }
}
