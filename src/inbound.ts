import type { ResolvedWechatWebotAccount } from "./config.js";
import type { EventDedupeCache } from "./dedupe.js";
import type { EventFrame } from "./protocol.js";
import {
  evaluateInboundEvent,
  type NormalizedInboundMessage,
  type SelfIdentity,
} from "./routing.js";

export type InboundDispatchResult = {
  accepted: NormalizedInboundMessage[];
  deduped: number;
  dropped: Array<{ reason: string; eventId?: string }>;
};

export async function processInboundEventFrame(params: {
  frame: EventFrame;
  account: ResolvedWechatWebotAccount;
  dedupe: EventDedupeCache;
  self: SelfIdentity;
  dispatch: (message: NormalizedInboundMessage) => Promise<void>;
}): Promise<InboundDispatchResult> {
  const accepted: NormalizedInboundMessage[] = [];
  const dropped: Array<{ reason: string; eventId?: string }> = [];
  let deduped = 0;

  for (const record of params.frame.events) {
    const isDuplicate = params.dedupe.checkAndMark({
      eventId: record.eventId,
      serverId: record.serverId,
    });
    if (isDuplicate) {
      deduped += 1;
      continue;
    }

    const decision = evaluateInboundEvent(
      record,
      {
        dmPolicy: params.account.dmPolicy,
        allowFrom: params.account.allowFrom,
        groupPolicy: params.account.groupPolicy,
        groupAllowFrom: params.account.groupAllowFrom,
        requireMention: params.account.requireMention,
      },
      params.self,
    );

    if (!decision.accepted) {
      dropped.push({
        reason: decision.reason,
        ...(record.eventId ? { eventId: record.eventId } : {}),
      });
      continue;
    }

    await params.dispatch(decision.message);
    accepted.push(decision.message);
  }

  return { accepted, deduped, dropped };
}
