import { describe, expect, it } from "vitest";
import {
  listWechatWebotAccountIds,
  resolveDefaultAccountId,
  resolveWechatWebotAccount,
} from "../src/config.js";
import { EventDedupeCache } from "../src/dedupe.js";
import { buildAckFrame, buildRequestFrame } from "../src/protocol.js";
import { evaluateInboundEvent } from "../src/routing.js";

describe("config resolution", () => {
  it("resolves multi-account cloud and local defaults", () => {
    const cfg = {
      channels: {
        "wechat-webot": {
          mode: "cloud",
          defaultAccount: "work",
          accounts: {
            work: {
              deviceId: "dev_1",
              accountId: "acct_1",
              apiKey: "key_1",
            },
            lab: {
              mode: "local",
              deviceId: "dev_2",
              accountId: "acct_2",
              apiKey: "key_2",
            },
          },
        },
      },
    };

    expect(listWechatWebotAccountIds(cfg)).toEqual(["work", "lab"]);
    expect(resolveDefaultAccountId(cfg)).toBe("work");

    const work = resolveWechatWebotAccount(cfg, "work");
    expect(work.baseUrl).toBe("https://api.wechatwe.bot");
    expect(work.configured).toBe(true);
    expect(work.consumerId).toMatch(/^[A-Za-z0-9_-]{16,64}$/);

    const lab = resolveWechatWebotAccount(cfg, "lab");
    expect(lab.baseUrl).toBe("http://127.0.0.1:28781");
  });
});

describe("dedupe and routing", () => {
  it("deduplicates by eventId and serverId", () => {
    const cache = new EventDedupeCache({ maxEntries: 4, ttlMs: 1000 });
    expect(cache.checkAndMark({ eventId: "e1", serverId: "s1" })).toBe(false);
    expect(cache.checkAndMark({ eventId: "e1" })).toBe(true);
    expect(cache.checkAndMark({ serverId: "s1" })).toBe(true);
    expect(cache.checkAndMark({ eventId: "e2", serverId: "s2" })).toBe(false);
  });

  it("enforces self echo suppression, DM policy, and group @mention gating", () => {
    const baseGating = {
      dmPolicy: "allowlist" as const,
      allowFrom: ["wxid_ok"],
      groupPolicy: "allowlist" as const,
      groupAllowFrom: ["room@chatroom"],
      requireMention: true,
    };

    expect(
      evaluateInboundEvent({ chatId: "wxid_ok", senderId: "wxid_bot", text: "hi" }, baseGating, {
        wxid: "wxid_bot",
      }),
    ).toEqual({ accepted: false, reason: "self" });

    expect(
      evaluateInboundEvent({ chatId: "wxid_nope", senderId: "wxid_nope", text: "hi" }, baseGating),
    ).toEqual({ accepted: false, reason: "dm-not-allowlisted" });

    expect(
      evaluateInboundEvent(
        { chatId: "room@chatroom", senderId: "wxid_member", text: "hello room" },
        baseGating,
        { wxid: "wxid_bot", displayName: "Bot" },
      ),
    ).toEqual({ accepted: false, reason: "mention-required" });

    const accepted = evaluateInboundEvent(
      {
        chatId: "room@chatroom",
        senderId: "wxid_member",
        text: "@Bot help me",
        referMsg: { messageId: 99, senderName: "Alice", text: "original" },
      },
      baseGating,
      { wxid: "wxid_bot", displayName: "Bot" },
    );
    expect(accepted.accepted).toBe(true);
    if (accepted.accepted) {
      expect(accepted.message.text).toBe("help me");
      expect(accepted.message.quoteContext).toEqual({
        messageId: "99",
        senderName: "Alice",
        text: "original",
      });
    }
  });
});

describe("strict wire frames", () => {
  it("omits extra fields and bodyBase64", () => {
    const ack = buildAckFrame("c1", "d1", 10);
    expect(Object.keys(ack).sort()).toEqual([
      "connectionId",
      "cursor",
      "deliveryId",
      "type",
      "version",
    ]);

    const req = buildRequestFrame({
      requestId: "r1",
      operationId: "readWechatSelfProfileOnDevice",
      path: { deviceId: "d1", accountId: "a1" },
    });
    expect(req).not.toHaveProperty("bodyBase64");
    expect(req).not.toHaveProperty("body");
    expect(Object.keys(req).sort()).toEqual([
      "headers",
      "operationId",
      "path",
      "query",
      "requestId",
      "type",
      "version",
    ]);
  });
});
