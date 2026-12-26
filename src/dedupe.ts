import { DEFAULT_DEDUPE_MAX_ENTRIES, DEFAULT_DEDUPE_TTL_MS } from "./constants.js";

export type DedupeOptions = {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => number;
};

/**
 * Bounded TTL deduplication store keyed by eventId and/or serverId.
 */
export class EventDedupeCache {
  private readonly entries = new Map<string, number>();
  private readonly maxEntries: number;
  private readonly ttlMs: number;
  private readonly now: () => number;

  constructor(options: DedupeOptions = {}) {
    this.maxEntries = options.maxEntries ?? DEFAULT_DEDUPE_MAX_ENTRIES;
    this.ttlMs = options.ttlMs ?? DEFAULT_DEDUPE_TTL_MS;
    this.now = options.now ?? (() => Date.now());
  }

  private prune(currentTime: number): void {
    for (const [key, expiresAt] of this.entries) {
      if (expiresAt <= currentTime) {
        this.entries.delete(key);
      }
    }
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      this.entries.delete(oldest);
    }
  }

  /**
   * Returns true if any provided key has already been seen and not expired.
   * Marks all provided keys as seen when returning false.
   */
  checkAndMark(keys: { eventId?: string | null; serverId?: string | number | null }): boolean {
    const normalized: string[] = [];
    if (keys.eventId && keys.eventId.trim().length > 0) {
      normalized.push(`event:${keys.eventId.trim()}`);
    }
    if (keys.serverId !== undefined && keys.serverId !== null && `${keys.serverId}`.trim().length > 0) {
      normalized.push(`server:${`${keys.serverId}`.trim()}`);
    }
    if (normalized.length === 0) {
      return false;
    }

    const currentTime = this.now();
    this.prune(currentTime);

    for (const key of normalized) {
      const expiresAt = this.entries.get(key);
      if (expiresAt !== undefined && expiresAt > currentTime) {
        return true;
      }
    }

    const expiresAt = currentTime + this.ttlMs;
    for (const key of normalized) {
      this.entries.set(key, expiresAt);
    }
    this.prune(currentTime);
    return false;
  }

  clear(): void {
    this.entries.clear();
  }

  get size(): number {
    return this.entries.size;
  }
}
