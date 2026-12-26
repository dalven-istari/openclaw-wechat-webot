# openclaw-wechat-webot

Standalone third-party OpenClaw channel plugin connecting OpenClaw to WeChat via the public [WeChat WebOT](https://wechatwe.bot) Stream API (`webot.stream.v1`).

- Official Website: https://wechatwe.bot
- Public Documentation: https://docs.wechatwe.bot
- License: MIT (`Copyright (c) 2026 Dalven Istari`)

## Features

- Two-step `webot.stream.v1` transport: HTTP ticket exchange (`POST .../connections/open`) followed by WebSocket upgrade with `Sec-WebSocket-Protocol: webot.stream.v1` and `X-Webot-Stream-Ticket`.
- Strict client frame schemas (no extraneous fields; `bodyBase64` omitted when unused).
- Durable-handoff `ack` ordering: `ack` is only sent after inbound handling completes successfully.
- Multi-account Cloud (`https://api.wechatwe.bot`) and Local (`http://127.0.0.1:28781`) configuration.
- DM & `@chatroom` group policies, `@mention` gating, quote context extraction, and `eventId`/`serverId` deduplication.
- Full outbound text, image, voice, chunked video, and chunked file sending plus inbound media download (`bodyBase64`).
- Idempotent `UNKNOWN` / `QUEUED` / `MAY_HAVE_SENT` send polling using the **same `operationId`**.
- Reconnect with fresh ticket on `retryable: true`; immediate fatal stop on `retryable: false` / `401` / `403` / `409`.
- Secret contract support (`secret-contract-api.ts`) and lightweight setup entrypoint (`setup-entry.ts`).

## Quick Start

```bash
npm install
npm run typecheck
npm test
npm run build
```

Configure `channels.wechat-webot` in OpenClaw:

```json
{
  "channels": {
    "wechat-webot": {
      "mode": "cloud",
      "baseUrl": "https://api.wechatwe.bot",
      "deviceId": "your-device-id",
      "accountId": "your-wechat-account-id",
      "apiKey": "your-api-key",
      "dmPolicy": "allowlist",
      "allowFrom": ["wxid_friend"],
      "groupPolicy": "allowlist",
      "groupAllowFrom": ["123456@chatroom"],
      "requireMention": true
    }
  }
}
```

For full configuration, multi-account setup, media workflows, and troubleshooting (`401` / `403` / `409` / `UNKNOWN`), see [docs/guide.md](docs/guide.md).

---

# openclaw-wechat-webot（中文说明）

独立的第三方 OpenClaw 微信渠道插件，通过 [WeChat WebOT](https://wechatwe.bot) 公开流式接口（`webot.stream.v1`）接入微信。

- 官方网站：https://wechatwe.bot
- 公开文档：https://docs.wechatwe.bot
- 开源协议：MIT（`Copyright (c) 2026 Dalven Istari`）

## 核心特性

- 标准两步式 `webot.stream.v1` 协议：先通过 HTTP `POST .../connections/open` 换取一次性 ticket，再以子协议 `webot.stream.v1` 与请求头 `X-Webot-Stream-Ticket` 建立 WebSocket。
- 严格的客户端帧结构校验（禁止多余字段，未使用时省略 `bodyBase64`）。
- 仅在入站消息完成持久化/分发处理后发送 `ack`。
- 支持云端模式（`https://api.wechatwe.bot`）与本地模式（`http://127.0.0.1:28781`）多账号配置。
- 支持私聊与 `@chatroom` 群聊白名单策略、群聊 `@提及` 门禁、引用上下文提取以及按 `eventId`/`serverId` 去重。
- 支持文本、图片、语音、分片视频、分片文件发送与入站媒体下载（`bodyBase64`）。
- 发送返回 `QUEUED` / `MAY_HAVE_SENT` / `UNKNOWN` 或超时时，始终使用**同一个 `operationId`** 轮询状态，绝不生成新 ID 重发。
- `retryable: true` 自动退避重连并重新换取新 ticket；`retryable: false` 或 `401` / `403` / `409` 立即停止重连并上报致命错误。

## 本地验证

```bash
npm install
npm run typecheck
npm test
npm run build
```

完整使用指南与故障排查请参阅 [docs/guide.md](docs/guide.md)。
