# openclaw-wechat-webot

English | [简体中文](./README.zh.md)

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

For full configuration, multi-account setup, media workflows, and troubleshooting (`401` / `403` / `409` / `UNKNOWN`), see [docs/guide.md](./docs/guide.md).
