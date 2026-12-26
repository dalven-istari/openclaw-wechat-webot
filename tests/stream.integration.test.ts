import { createHash } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer, type WebSocket } from "ws";
import { EventDedupeCache } from "../src/dedupe.js";
import { processInboundEventFrame } from "../src/inbound.js";
import {
  ClientAckFrameSchema,
  ClientPingPongFrameSchema,
  ClientRequestFrameSchema,
  WebotStreamFatalError,
  type EventFrame,
} from "../src/protocol.js";
import { WebotRpcClient } from "../src/rpc-client.js";
import { WebotStreamClient } from "../src/stream-client.js";
import type { ResolvedWechatWebotAccount } from "../src/config.js";

type MockServerContext = {
  baseUrl: string;
  openCalls: Array<{
    url: string;
    auth: string | undefined;
    body: Record<string, unknown>;
    ticket: string;
  }>;
  wsHeaders: Array<{ protocol: string | undefined; ticket: string | undefined }>;
  clientFrames: Array<Record<string, unknown>>;
  sockets: WebSocket[];
  setNextOpenResponse: (status: number, body: Record<string, unknown>) => void;
  setRequestHandler: (
    handler: (frame: Record<string, unknown>, ws: WebSocket) => Record<string, unknown> | null,
  ) => void;
  close: () => Promise<void>;
};

async function startMockWebotServer(): Promise<MockServerContext> {
  let ticketCounter = 0;
  let overrideOpen: { status: number; body: Record<string, unknown> } | null = null;
  let requestHandler: (frame: Record<string, unknown>, ws: WebSocket) => Record<string, unknown> | null =
    () => null;

  const openCalls: MockServerContext["openCalls"] = [];
  const wsHeaders: MockServerContext["wsHeaders"] = [];
  const clientFrames: MockServerContext["clientFrames"] = [];
  const sockets: WebSocket[] = [];
  const validTickets = new Set<string>();

  const readJson = (req: IncomingMessage): Promise<Record<string, unknown>> =>
    new Promise((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on("data", (chunk: Buffer) => chunks.push(chunk));
      req.on("end", () => {
        try {
          const text = Buffer.concat(chunks).toString("utf8");
          resolve(text ? (JSON.parse(text) as Record<string, unknown>) : {});
        } catch (err) {
          reject(err);
        }
      });
      req.on("error", reject);
    });

  let baseUrl = "";

  const server: Server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    if (req.method === "POST" && req.url?.endsWith("/connections/open")) {
      const body = await readJson(req);
      if (overrideOpen) {
        const { status, body: respBody } = overrideOpen;
        overrideOpen = null;
        openCalls.push({
          url: req.url,
          auth: req.headers.authorization,
          body,
          ticket: "",
        });
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(respBody));
        return;
      }

      ticketCounter += 1;
      const ticket = `ticket-${ticketCounter}`;
      validTickets.add(ticket);
      openCalls.push({
        url: req.url,
        auth: req.headers.authorization,
        body,
        ticket,
      });

      const wsUrl = baseUrl.replace(/^http/, "ws") + "/stream/v1/connect";
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          endpoint: wsUrl,
          ticket,
          ticketId: `tid-${ticketCounter}`,
          expiresIn: 60,
          heartbeatSeconds: 20,
          protocol: "webot.stream.v1",
        }),
      );
      return;
    }

    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({
    server,
    path: "/stream/v1/connect",
    handleProtocols: (protocols) => {
      if (protocols.has("webot.stream.v1")) {
        return "webot.stream.v1";
      }
      return false;
    },
  });

  wss.on("connection", (ws, req) => {
    const ticket = req.headers["x-webot-stream-ticket"];
    const ticketStr = Array.isArray(ticket) ? ticket[0] : ticket;
    wsHeaders.push({
      protocol: req.headers["sec-websocket-protocol"],
      ticket: ticketStr,
    });
    if (!ticketStr || !validTickets.has(ticketStr)) {
      ws.close(1008, "invalid ticket");
      return;
    }
    validTickets.delete(ticketStr); // One-time ticket!
    sockets.push(ws);

    const connId = `conn-${sockets.length}`;
    ws.send(
      JSON.stringify({
        version: 1,
        type: "hello",
        connectionId: connId,
        deviceId: "dev_123",
        accountId: "acct/with/slash",
        consumerId: "openclaw-consumer-0001",
        cursor: 0,
        headCursor: 0,
        heartbeatSeconds: 20,
        maxInFlightEvents: 8,
        maxFrameBytes: 16 * 1024 * 1024,
      }),
    );

    ws.on("message", (raw) => {
      const frame = JSON.parse(raw.toString("utf8")) as Record<string, unknown>;
      clientFrames.push(frame);

      if (frame.type === "ack") {
        // Strict schema check on wire frame
        ClientAckFrameSchema.parse(frame);
        ws.send(
          JSON.stringify({
            version: 1,
            type: "acked",
            connectionId: frame.connectionId,
            deliveryId: frame.deliveryId,
            cursor: frame.cursor,
          }),
        );
        return;
      }

      if (frame.type === "ping" || frame.type === "pong") {
        ClientPingPongFrameSchema.parse(frame);
        if (frame.type === "ping") {
          ws.send(
            JSON.stringify({
              version: 1,
              type: "pong",
              connectionId: frame.connectionId,
              timestamp: frame.timestamp,
            }),
          );
        }
        return;
      }

      if (frame.type === "request") {
        ClientRequestFrameSchema.parse(frame);
        expect(frame).not.toHaveProperty("bodyBase64");
        const reply = requestHandler(frame, ws);
        if (reply) {
          ws.send(JSON.stringify(reply));
        }
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;

  return {
    baseUrl,
    openCalls,
    wsHeaders,
    clientFrames,
    sockets,
    setNextOpenResponse: (status, body) => {
      overrideOpen = { status, body };
    },
    setRequestHandler: (handler) => {
      requestHandler = handler;
    },
    close: async () => {
      for (const s of sockets) {
        s.terminate();
      }
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function waitFor(condition: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      if (condition()) {
        resolve();
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        reject(new Error(`Timed out waiting after ${timeoutMs}ms`));
        return;
      }
      setTimeout(check, 20);
    };
    check();
  });
}

describe("webot.stream.v1 integration", () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  it("connects via two-step ticket exchange, handles ping/pong, inbound DM + @chatroom mention gating, ack -> acked", async () => {
    const mock = await startMockWebotServer();
    cleanups.push(() => mock.close());

    const dedupe = new EventDedupeCache();
    const dispatched: Array<{ chatId: string; chatType: string; text: string; quoteText?: string }> = [];
    const ackedCursors: Array<string | number> = [];

    const account: ResolvedWechatWebotAccount = {
      accountKey: "default",
      enabled: true,
      configured: true,
      mode: "local",
      baseUrl: mock.baseUrl,
      deviceId: "dev_123",
      accountId: "acct/with/slash",
      apiKey: "secret-key-123",
      consumerId: "openclaw-consumer-0001",
      dmPolicy: "allowlist",
      allowFrom: ["wxid_alice"],
      groupPolicy: "allowlist",
      groupAllowFrom: ["10001@chatroom"],
      requireMention: true,
      pollIntervalMs: 100,
      pollTimeoutMs: 5000,
      rpcTimeoutMs: 5000,
    };

    const client = new WebotStreamClient({
      baseUrl: mock.baseUrl,
      deviceId: account.deviceId,
      accountId: account.accountId,
      apiKey: account.apiKey,
      consumerId: account.consumerId,
      onAcked: (frame) => ackedCursors.push(frame.cursor),
      onEventFrame: async (frame: EventFrame) => {
        await processInboundEventFrame({
          frame,
          account,
          dedupe,
          self: { wxid: "wxid_bot", displayName: "OpenClawBot" },
          dispatch: async (msg) => {
            dispatched.push({
              chatId: msg.chatId,
              chatType: msg.chatType,
              text: msg.text,
              quoteText: msg.quoteContext?.text,
            });
          },
        });
      },
    });
    cleanups.push(() => client.stop());

    const hello = await client.start();
    expect(hello.connectionId).toBe("conn-1");
    expect(mock.openCalls).toHaveLength(1);
    expect(mock.openCalls[0]!.url).toBe(
      "/stream/v1/devices/dev_123/accounts/acct%2Fwith%2Fslash/connections/open",
    );
    expect(mock.openCalls[0]!.auth).toBe("Bearer secret-key-123");
    expect(mock.openCalls[0]!.body).toEqual({
      consumerId: "openclaw-consumer-0001",
      subscriptions: ["MESSAGE"],
      clientMeta: { name: "openclaw-wechat-webot", version: "0.1.0" },
    });
    expect(mock.wsHeaders[0]).toEqual({
      protocol: "webot.stream.v1",
      ticket: "ticket-1",
    });

    // Server ping -> client pong
    mock.sockets[0]!.send(
      JSON.stringify({ version: 1, type: "ping", connectionId: "conn-1", timestamp: 12345 }),
    );
    await waitFor(() => mock.clientFrames.some((f) => f.type === "pong" && f.timestamp === 12345));

    // Inbound event batch: DM accepted, duplicate dropped, group without mention dropped, group with mention + quote accepted
    mock.sockets[0]!.send(
      JSON.stringify({
        version: 1,
        type: "event",
        connectionId: "conn-1",
        deliveryId: "deliv-1",
        cursor: 42,
        streamKind: "SYNC_EVENTS",
        events: [
          {
            eventId: "ev-1",
            serverId: "srv-1",
            chatId: "wxid_alice",
            senderId: "wxid_alice",
            text: "hello bot",
            quote: { messageId: "q-1", senderId: "wxid_bot", text: "previous msg" },
          },
          {
            eventId: "ev-1",
            serverId: "srv-1",
            chatId: "wxid_alice",
            senderId: "wxid_alice",
            text: "duplicate",
          },
          {
            eventId: "ev-2",
            serverId: "srv-2",
            chatId: "10001@chatroom",
            senderId: "wxid_bob",
            text: "no mention here",
          },
          {
            eventId: "ev-3",
            serverId: "srv-3",
            chatId: "10001@chatroom",
            senderId: "wxid_bob",
            text: "@OpenClawBot summarize this",
            mentions: ["wxid_bot"],
          },
        ],
      }),
    );

    await waitFor(() => ackedCursors.includes(42));
    expect(dispatched).toEqual([
      { chatId: "wxid_alice", chatType: "direct", text: "hello bot", quoteText: "previous msg" },
      { chatId: "10001@chatroom", chatType: "group", text: "summarize this", quoteText: undefined },
    ]);
  });

  it("polls UNKNOWN / QUEUED / MAY_HAVE_SENT with the exact same operationId and sends media", async () => {
    const mock = await startMockWebotServer();
    cleanups.push(() => mock.close());

    const seenOpIds: string[] = [];
    let pollCount = 0;
    let videoBeginBody: Record<string, unknown> | undefined;
    const videoChunks: Array<Record<string, unknown>> = [];

    mock.setRequestHandler((frame) => {
      const op = String(frame.operationId);
      const body = (frame.body ?? {}) as Record<string, unknown>;
      const path = (frame.path ?? {}) as Record<string, string>;

      if (op === "sendTextOnceOnDevice") {
        seenOpIds.push(String(body.operationId));
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 202,
          headers: { contentType: "application/json" },
          body: { operationId: body.operationId, state: "QUEUED" },
        };
      }

      if (op === "readTextOperationOnDevice") {
        pollCount += 1;
        seenOpIds.push(String(path.operationId));
        const state = pollCount === 1 ? "UNKNOWN" : pollCount === 2 ? "MAY_HAVE_SENT" : "SENT";
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: { contentType: "application/json" },
          body: { operationId: path.operationId, state, serverId: "srv-text-1" },
        };
      }

      if (op === "uploadImageAssetOnDevice") {
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: {},
          body: { mediaId: body.mediaId },
        };
      }

      if (op === "sendImageOnDevice") {
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: {},
          body: { operationId: body.operationId, state: "SENT", serverId: "srv-img-1" },
        };
      }

      if (op === "beginVideoAssetOnDevice") {
        videoBeginBody = body;
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: { etag: "rev-0" },
          body: { revision: 1 },
        };
      }

      if (op === "appendVideoAssetChunkOnDevice") {
        videoChunks.push(body);
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: {},
          body: { revision: Number(body.revision) + 1 },
        };
      }

      if (op === "completeVideoAssetOnDevice") {
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: {},
          body: { completed: true },
        };
      }

      if (op === "sendVideoOnDevice") {
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: {},
          body: { operationId: body.operationId, state: "SENT", serverId: "srv-vid-1" },
        };
      }

      if (op === "downloadChatImageFileOnDevice") {
        return {
          version: 1,
          type: "response",
          requestId: frame.requestId,
          operationId: op,
          status: 200,
          headers: { contentType: "image/png" },
          bodyBase64: Buffer.from("png-bytes").toString("base64"),
        };
      }

      return null;
    });

    const client = new WebotStreamClient({
      baseUrl: mock.baseUrl,
      deviceId: "dev_123",
      accountId: "acct/with/slash",
      apiKey: "secret-key-123",
      consumerId: "openclaw-consumer-0002",
    });
    cleanups.push(() => client.stop());

    await client.start();
    const rpc = new WebotRpcClient(client, { pollIntervalMs: 25, pollTimeoutMs: 5000 });

    const textRes = await rpc.sendText({
      peer: "wxid_alice",
      text: "hello",
      operationId: "op-stable-001",
    });
    expect(textRes.state).toBe("SENT");
    expect(textRes.operationId).toBe("op-stable-001");
    expect(seenOpIds).toEqual([
      "op-stable-001",
      "op-stable-001",
      "op-stable-001",
      "op-stable-001",
    ]);

    const imgRes = await rpc.sendImage({
      peer: "wxid_alice",
      data: Buffer.from("fake-image"),
    });
    expect(imgRes.state).toBe("SENT");

    const videoBuf = Buffer.from("0123456789abcdef");
    const thumbBuf = Buffer.from("thumb");
    const vidRes = await rpc.sendVideo({
      peer: "wxid_alice",
      video: videoBuf,
      thumbnail: thumbBuf,
      durationMs: 3200,
      chunkSizeBytes: 8,
    });
    expect(vidRes.state).toBe("SENT");
    expect(videoBeginBody?.expectedVideoSha256).toBe(
      createHash("sha256").update(videoBuf).digest("hex"),
    );
    expect(videoChunks).toHaveLength(3); // 2 VIDEO chunks + 1 THUMBNAIL chunk

    const downloaded = await rpc.downloadChatMedia("image", "srv-img-1");
    expect(downloaded.data.toString("utf8")).toBe("png-bytes");
    expect(downloaded.contentType).toBe("image/png");
  });

  it("reconnects with a fresh ticket on retryable close frame", async () => {
    const mock = await startMockWebotServer();
    cleanups.push(() => mock.close());

    const reconnects: number[] = [];
    const client = new WebotStreamClient({
      baseUrl: mock.baseUrl,
      deviceId: "dev_123",
      accountId: "acct/with/slash",
      apiKey: "secret-key-123",
      consumerId: "openclaw-consumer-0003",
      reconnectBaseMs: 30,
      reconnectMaxMs: 100,
      onReconnect: ({ attempt }) => reconnects.push(attempt),
    });
    cleanups.push(() => client.stop());

    await client.start();
    expect(mock.openCalls).toHaveLength(1);

    mock.sockets[0]!.send(
      JSON.stringify({
        version: 1,
        type: "close",
        code: "SERVER_RESTART",
        reason: "rolling restart",
        retryable: true,
        retryAfterMs: 30,
      }),
    );

    await waitFor(() => mock.openCalls.length >= 2 && client.activeConnectionId === "conn-2");
    expect(mock.openCalls[0]!.ticket).not.toBe(mock.openCalls[1]!.ticket);
    expect(reconnects.length).toBeGreaterThanOrEqual(1);
  });

  it("stops reconnecting on 409 StreamConsumerOccupied and on retryable: false close frame", async () => {
    const mock = await startMockWebotServer();
    cleanups.push(() => mock.close());

    mock.setNextOpenResponse(409, {
      code: "StreamConsumerOccupied",
      message: "Consumer already connected",
      retryable: false,
    });

    let fatalSeen: WebotStreamFatalError | undefined;
    const client409 = new WebotStreamClient({
      baseUrl: mock.baseUrl,
      deviceId: "dev_123",
      accountId: "acct/with/slash",
      apiKey: "secret-key-123",
      consumerId: "openclaw-consumer-0004",
      reconnectBaseMs: 20,
      onFatalError: (err) => {
        fatalSeen = err;
      },
    });
    cleanups.push(() => client409.stop());

    await expect(client409.start()).rejects.toBeInstanceOf(WebotStreamFatalError);
    expect(client409.connectionState).toBe("fatal");
    expect(fatalSeen?.status).toBe(409);
    expect(fatalSeen?.code).toBe("StreamConsumerOccupied");
    expect(mock.openCalls).toHaveLength(1);

    // Also test retryable: false close frame mid-session
    let wsFatal: WebotStreamFatalError | undefined;
    let reconnected = false;
    const clientClose = new WebotStreamClient({
      baseUrl: mock.baseUrl,
      deviceId: "dev_123",
      accountId: "acct/with/slash",
      apiKey: "secret-key-123",
      consumerId: "openclaw-consumer-0005",
      reconnectBaseMs: 20,
      onFatalError: (err) => {
        wsFatal = err;
      },
      onReconnect: () => {
        reconnected = true;
      },
    });
    cleanups.push(() => clientClose.stop());

    await clientClose.start();
    const callsBefore = mock.openCalls.length;
    mock.sockets[0]!.send(
      JSON.stringify({
        version: 1,
        type: "close",
        code: 4003,
        reason: "revoked api key",
        retryable: false,
      }),
    );

    await waitFor(() => wsFatal !== undefined);
    await new Promise((r) => setTimeout(r, 120));
    expect(clientClose.connectionState).toBe("fatal");
    expect(reconnected).toBe(false);
    expect(mock.openCalls.length).toBe(callsBefore);
  });
});
