import type { WebotRpcClient } from "./rpc-client.js";

export type DownloadedMedia = {
  kind: "image" | "voice" | "video" | "file";
  serverId: string;
  data: Buffer;
  contentType?: string;
};

export async function downloadInboundMedia(
  rpc: WebotRpcClient,
  kind: "image" | "voice" | "video" | "file",
  serverId: string | number,
): Promise<DownloadedMedia> {
  const result = await rpc.downloadChatMedia(kind, serverId);
  return {
    kind,
    serverId: String(serverId),
    data: result.data,
    ...(result.contentType ? { contentType: result.contentType } : {}),
  };
}
