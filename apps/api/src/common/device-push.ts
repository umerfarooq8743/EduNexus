// Shared plumbing for endpoints that devices (attendance clocks, vehicle trackers) push to with their own token.

/** The token from an `Authorization: Bearer <token>` header, or undefined when the header is missing or malformed. */
export function bearerToken(authorization: string | undefined): string | undefined {
  return /^Bearer\s+(\S+)\s*$/i.exec(authorization ?? '')?.[1];
}

const MINUTE_MS = 60_000;

/**
 * Requests per key (a device id) in a one-minute window that starts with the key's first request. Kept in memory per
 * API process, like the other rate limits. Keys idle for a minute are pruned once more than `maxKeys` are tracked.
 */
export class PerMinuteLimiter {
  private readonly windows = new Map<string, { start: number; count: number }>();

  constructor(private readonly maxKeys = 10_000) {}

  /** Counts one request for `key`; false when that takes it over `limit` requests in the current window. */
  hit(key: string, limit: number, now = Date.now()): boolean {
    const w = this.windows.get(key);
    if (!w || now - w.start >= MINUTE_MS) {
      this.windows.set(key, { start: now, count: 1 });
      if (this.windows.size > this.maxKeys) for (const [k, v] of this.windows) if (now - v.start >= MINUTE_MS) this.windows.delete(k);
      return true;
    }
    w.count += 1;
    return w.count <= limit;
  }

  /** Drops a key's window, e.g. when its device is revoked. */
  forget(key: string): void {
    this.windows.delete(key);
  }

  get size(): number {
    return this.windows.size;
  }
}
