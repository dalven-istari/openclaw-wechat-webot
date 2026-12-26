# 微信（WebOT）渠道插件使用指南

[English](./guide.md) | 简体中文 · [返回 README](../README.zh.md)

本指南介绍如何基于公开的 [WeChat WebOT](https://wechatwe.bot) 平台安装、配置和运维 `openclaw-wechat-webot`。平台接入与公开 API 参考请访问 [https://docs.wechatwe.bot](https://docs.wechatwe.bot)。

## 环境要求

- Node.js `>=22.13.0`
- 有效的 WeChat WebOT `deviceId`、`accountId` 与 `apiKey`（可在 [https://wechatwe.bot](https://wechatwe.bot) 开通与管理）
- 能够访问以下任一接口地址：
  - 云端 API：`https://api.wechatwe.bot`
  - 本地 API：`http://127.0.0.1:28781`

## 安装

```bash
npm install openclaw-wechat-webot
```

本包采用纯 ESM TypeScript 实现，不包含任何 `postinstall` 或其他生命周期脚本。

## 配置模式

### 云端模式

```json
{
  "channels": {
    "wechat-webot": {
      "enabled": true,
      "mode": "cloud",
      "baseUrl": "https://api.wechatwe.bot",
      "deviceId": "dev_example",
      "accountId": "acct_example",
      "apiKey": "your-api-key",
      "dmPolicy": "allowlist",
      "allowFrom": ["wxid_alice"],
      "groupPolicy": "allowlist",
      "groupAllowFrom": ["12345678@chatroom"],
      "requireMention": true
    }
  }
}
```

### 本地模式

```json
{
  "channels": {
    "wechat-webot": {
      "enabled": true,
      "mode": "local",
      "baseUrl": "http://127.0.0.1:28781",
      "deviceId": "dev_local",
      "accountId": "acct_local",
      "apiKey": "your-local-api-key"
    }
  }
}
```

### 多账号配置

通过 `accounts` 字段可以在单个 OpenClaw 实例中管理多个微信账号。顶层字段将作为各账号的默认继承配置：

```json
{
  "channels": {
    "wechat-webot": {
      "mode": "cloud",
      "defaultAccount": "work",
      "accounts": {
        "work": {
          "label": "工作账号",
          "deviceId": "dev_work",
          "accountId": "acct_work",
          "apiKey": "work-api-key",
          "dmPolicy": "allowlist",
          "allowFrom": ["wxid_teammate"]
        },
        "lab": {
          "label": "本地实验环境",
          "mode": "local",
          "baseUrl": "http://127.0.0.1:28781",
          "deviceId": "dev_lab",
          "accountId": "acct_lab",
          "apiKey": "lab-api-key",
          "dmPolicy": "open",
          "allowFrom": ["*"]
        }
      }
    }
  }
}
```

### `consumerId`

每条流式连接都需要通过 `consumerId` 标识自身，格式须符合 `^[A-Za-z0-9_-]{16,64}$`。若未显式指定，插件会基于账号键名、`deviceId` 与 `accountId` 派生一个稳定的 ID。若多个运行进程需要同时消费同一账号，请为每个进程配置不同的 `consumerId`。

## 私聊与群聊（`@chatroom`）规则

| 配置项 | 可选值 | 默认值 | 行为说明 |
| --- | --- | --- | --- |
| `dmPolicy` | `open`, `allowlist`, `disabled` | `allowlist` | 控制允许哪些私聊发送者。 |
| `allowFrom` | `string[]` | `[]` | 允许私聊的发送者 ID 列表（`"*"` 表示允许全部）。 |
| `groupPolicy` | `open`, `allowlist`, `disabled` | `allowlist` | 控制允许哪些 `@chatroom` 群聊。 |
| `groupAllowFrom` | `string[]` | `[]` | 允许的 `@chatroom` 群聊 ID 列表（`"*"` 表示允许全部）。 |
| `requireMention` | `boolean` | `true` | 在 `@chatroom` 群聊中，是否要求 `@提及` 机器人才触发分发。 |

入站事件会按 `eventId` 与 `serverId` 进行去重，自动忽略自身回声消息，并将引用/回复元数据（`quotedMessage`、`referMsg`、`quote`）保留在 `quoteContext` 中。

## 媒体与 RPC 操作

- **文本**：`sendTextOnceOnDevice` -> 轮询 `readTextOperationOnDevice`
- **图片**：`uploadImageAssetOnDevice` -> `sendImageOnDevice` -> 轮询 `readImageOperationOnDevice`
- **语音**：`uploadVoiceAssetOnDevice` -> `sendVoiceOnDevice` -> 轮询 `readVoiceOperationOnDevice`
- **视频**（分片）：`beginVideoAssetOnDevice` -> `appendVideoAssetChunkOnDevice`（`VIDEO` 与 `THUMBNAIL`）-> `completeVideoAssetOnDevice` -> `sendVideoOnDevice` -> 轮询 `readVideoOperationOnDevice`
- **文件**（分片）：`beginFileAssetOnDevice` -> `appendFileAssetChunkOnDevice` -> `completeFileAssetOnDevice` -> `sendFileOnDevice` -> 轮询 `readFileOperationOnDevice`
- **入站媒体下载**：`downloadChatImageFileOnDevice`、`downloadChatVoiceFileOnDevice`、`downloadChatVideoFileOnDevice`、`downloadChatFileFileOnDevice`（`bodyBase64`）
- **通讯录与账号资料**：`readWechatSelfProfileOnDevice`、`querySavedConversationsOnDevice`、`querySavedContactsOnDevice`、`querySavedChatRoomsOnDevice`、`querySavedChatRoomMembersOnDevice`

## 协议流程（`webot.stream.v1`）

1. 携带 `Authorization: Bearer {apiKey}` 调用 `POST {baseUrl}/stream/v1/devices/{deviceId}/accounts/{encodeURIComponent(accountId)}/connections/open`，换取一次性 ticket。
2. 使用子协议 `webot.stream.v1` 与请求头 `X-Webot-Stream-Ticket: {ticket}` 升级连接至返回的 WebSocket `endpoint`。
3. 等待 `hello` 帧，通过 `ping`/`pong` 维持心跳，在完成 `event` 帧的持久化处理后再发送 `ack`，并通过 `request`/`response` 帧收发 RPC。
4. 遇到可重试断连或带有 `retryable: true` 的 `close`/`error` 帧时，按 `retryAfterMs` 或指数抖动退避，并重新执行第 1 步获取新的 ticket。

## 故障排查

### `401 Unauthorized`
- 原因：缺少 `apiKey`，或 `apiKey` 已过期、无效。
- 行为：插件将 `401` 视为致命错误（`retryable: false`），停止自动重连。
- 处理：核对配置中的 `apiKey`，确认其归属于当前目标环境（`https://api.wechatwe.bot` 或 `http://127.0.0.1:28781`）。

### `403 Forbidden`
- 原因：当前 `apiKey` 无权访问指定的 `deviceId` 或 `accountId`。
- 行为：致命停止，不进入自动重连循环。
- 处理：前往 [https://wechatwe.bot](https://wechatwe.bot) 核对 `deviceId`、`accountId` 及密钥权限。

### `409 Conflict`（`StreamConsumerOccupied`）
- 原因：已有另一条活跃的流式连接正以相同的 `consumerId` 占用该账号。
- 行为：致命停止，不进入自动重连循环。
- 处理：停止重复实例，或配置唯一的 `consumerId`（16–64 个字符，匹配 `^[A-Za-z0-9_-]{16,64}$`）。

### `UNKNOWN` / `MAY_HAVE_SENT` 出站状态
- 原因：出站发送请求超时、返回 `202 QUEUED`，或报告 `MAY_HAVE_SENT` / `UNKNOWN`。
- 行为：插件**绝不会**生成新的 `operationId` 或盲目重发消息；而是始终使用完全相同的 `operationId` 轮询对应的 `read*OperationOnDevice` RPC，直到进入终态（`SENT`/`SUCCEEDED` 或 `FAILED`）或达到 `pollTimeoutMs`。
- 处理：若轮询触发 `pollTimeoutMs`，请先核查该操作状态后再决定是否手动重试，以避免消息重复发送。
