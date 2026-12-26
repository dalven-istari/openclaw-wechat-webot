# WeChat (WebOT) Channel Plugin Guide

English | [简体中文](./guide.zh.md) · [Back to README](../README.md)

This guide covers installing, configuring, and operating `openclaw-wechat-webot` with the public [WeChat WebOT](https://wechatwe.bot) platform. For platform API references, visit [https://docs.wechatwe.bot](https://docs.wechatwe.bot).

## Requirements

- Node.js `>=22.13.0`
- A valid WeChat WebOT `deviceId`, `accountId`, and `apiKey` (available via [https://wechatwe.bot](https://wechatwe.bot))
- Network access to either:
  - Cloud API: `https://api.wechatwe.bot`
  - Local API: `http://127.0.0.1:28781`

## Installation

```bash
npm install openclaw-wechat-webot
```

The package uses pure ESM TypeScript with zero `postinstall` or lifecycle scripts.

## Configuration Modes

### Cloud Mode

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

### Local Mode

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

### Multi-Account Configuration

Use `accounts` to manage multiple WeChat accounts under one OpenClaw instance. Top-level fields act as inherited defaults:

```json
{
  "channels": {
    "wechat-webot": {
      "mode": "cloud",
      "defaultAccount": "work",
      "accounts": {
        "work": {
          "label": "Work Account",
          "deviceId": "dev_work",
          "accountId": "acct_work",
          "apiKey": "work-api-key",
          "dmPolicy": "allowlist",
          "allowFrom": ["wxid_teammate"]
        },
        "lab": {
          "label": "Local Lab",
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

Every stream connection identifies itself with a `consumerId` matching `^[A-Za-z0-9_-]{16,64}$`. If omitted, the plugin derives a stable ID from the account key, `deviceId`, and `accountId`. Assign a distinct `consumerId` per running process consuming the same account.

## DM & Group (`@chatroom`) Rules

| Setting | Values | Default | Behavior |
| --- | --- | --- | --- |
| `dmPolicy` | `open`, `allowlist`, `disabled` | `allowlist` | Controls which direct senders are accepted. |
| `allowFrom` | `string[]` | `[]` | Allowed sender IDs for DM (`"*"` allows all). |
| `groupPolicy` | `open`, `allowlist`, `disabled` | `allowlist` | Controls which `@chatroom` groups are accepted. |
| `groupAllowFrom` | `string[]` | `[]` | Allowed `@chatroom` group IDs (`"*"` allows all). |
| `requireMention` | `boolean` | `true` | In `@chatroom` groups, require an `@mention` of the bot before dispatch. |

Inbound events are deduplicated by `eventId` and `serverId`, self-echo messages are ignored, and quote/reply metadata (`quotedMessage`, `referMsg`, `quote`) is preserved on `quoteContext`.

## Media & RPC Operations

- **Text**: `sendTextOnceOnDevice` -> poll `readTextOperationOnDevice`
- **Image**: `uploadImageAssetOnDevice` -> `sendImageOnDevice` -> poll `readImageOperationOnDevice`
- **Voice**: `uploadVoiceAssetOnDevice` -> `sendVoiceOnDevice` -> poll `readVoiceOperationOnDevice`
- **Video** (chunked): `beginVideoAssetOnDevice` -> `appendVideoAssetChunkOnDevice` (`VIDEO` and `THUMBNAIL`) -> `completeVideoAssetOnDevice` -> `sendVideoOnDevice` -> poll `readVideoOperationOnDevice`
- **File** (chunked): `beginFileAssetOnDevice` -> `appendFileAssetChunkOnDevice` -> `completeFileAssetOnDevice` -> `sendFileOnDevice` -> poll `readFileOperationOnDevice`
- **Inbound Media Download**: `downloadChatImageFileOnDevice`, `downloadChatVoiceFileOnDevice`, `downloadChatVideoFileOnDevice`, `downloadChatFileFileOnDevice` (`bodyBase64`)
- **Directory & Profile**: `readWechatSelfProfileOnDevice`, `querySavedConversationsOnDevice`, `querySavedContactsOnDevice`, `querySavedChatRoomsOnDevice`, `querySavedChatRoomMembersOnDevice`

## Protocol Flow (`webot.stream.v1`)

1. Exchange credentials for a one-time ticket via `POST {baseUrl}/stream/v1/devices/{deviceId}/accounts/{encodeURIComponent(accountId)}/connections/open` with `Authorization: Bearer {apiKey}`.
2. Upgrade to WebSocket at the returned `endpoint` using subprotocol `webot.stream.v1` and header `X-Webot-Stream-Ticket: {ticket}`.
3. Wait for `hello`, maintain heartbeats via `ping`/`pong`, process `event` frames durably before sending `ack`, and exchange RPC `request`/`response` frames.
4. On retryable drops or `close`/`error` frames with `retryable: true`, back off (`retryAfterMs` or exponential jitter) and repeat Step 1 for a fresh ticket.

## Troubleshooting

### `401 Unauthorized`
- Cause: Missing, expired, or invalid `apiKey`.
- Behavior: The plugin treats `401` as fatal (`retryable: false`) and stops reconnecting.
- Fix: Verify `apiKey` in your configuration and confirm it belongs to the target environment (`https://api.wechatwe.bot` or `http://127.0.0.1:28781`).

### `403 Forbidden`
- Cause: The `apiKey` does not have access to the specified `deviceId` or `accountId`.
- Behavior: Fatal stop; no automatic reconnect loop.
- Fix: Double-check `deviceId`, `accountId`, and key permissions at [https://wechatwe.bot](https://wechatwe.bot).

### `409 Conflict` (`StreamConsumerOccupied`)
- Cause: Another active stream connection is already holding the same `consumerId` for this account.
- Behavior: Fatal stop; no automatic reconnect loop.
- Fix: Stop the duplicate instance or configure a unique `consumerId` (16-64 chars matching `^[A-Za-z0-9_-]{16,64}$`).

### `UNKNOWN` / `MAY_HAVE_SENT` Outbound State
- Cause: The outbound send request timed out, returned `202 QUEUED`, or reported `MAY_HAVE_SENT` / `UNKNOWN`.
- Behavior: The plugin **never** generates a new `operationId` or blindly resends the message. Instead, it polls the corresponding `read*OperationOnDevice` RPC with the exact same `operationId` until a terminal state (`SENT`/`SUCCEEDED` or `FAILED`) or `pollTimeoutMs` is reached.
- Fix: If polling hits `pollTimeoutMs`, inspect the operation status before manually retrying so duplicate messages are avoided.
