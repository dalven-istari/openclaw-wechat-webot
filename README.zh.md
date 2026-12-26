# openclaw-wechat-webot

[English](./README.md) | 简体中文

独立的第三方 OpenClaw 微信渠道插件，通过 [WeChat WebOT](https://wechatwe.bot) 公开流式接口（`webot.stream.v1`）将 OpenClaw 接入微信。

- 官方网站：https://wechatwe.bot
- 公开文档：https://docs.wechatwe.bot
- 开源协议：MIT（`Copyright (c) 2026 Dalven Istari`）

## 核心特性

- 两步式 `webot.stream.v1` 传输协议：先通过 HTTP 换取一次性 ticket（`POST .../connections/open`），再携带 `Sec-WebSocket-Protocol: webot.stream.v1` 与 `X-Webot-Stream-Ticket` 升级建立 WebSocket。
- 严格的客户端帧结构校验（禁止多余字段，未使用时省略 `bodyBase64`）。
- 持久化交接的 `ack` 确认顺序：仅在入站消息处理完成后才发送 `ack`。
- 支持云端模式（`https://api.wechatwe.bot`）与本地模式（`http://127.0.0.1:28781`）多账号配置。
- 支持私聊与 `@chatroom` 群聊策略、`@提及` 门禁、引用上下文提取以及按 `eventId`/`serverId` 去重。
- 完整的出站文本、图片、语音、分片视频、分片文件发送能力，以及入站媒体下载（`bodyBase64`）。
- 幂等发送状态轮询：返回 `UNKNOWN` / `QUEUED` / `MAY_HAVE_SENT` 时始终使用**同一个 `operationId`** 轮询。
- `retryable: true` 时自动换取新 ticket 并退避重连；`retryable: false` 或 `401` / `403` / `409` 时立即终止并上报致命错误。
- 支持密钥契约（`secret-contract-api.ts`）与轻量初始化入口（`setup-entry.ts`）。

## 快速开始

```bash
npm install
npm run typecheck
npm test
npm run build
```

在 OpenClaw 中配置 `channels.wechat-webot`：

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

完整配置说明、多账号设置、媒体工作流以及故障排查（`401` / `403` / `409` / `UNKNOWN`），请参阅 [docs/guide.zh.md](./docs/guide.zh.md)。
