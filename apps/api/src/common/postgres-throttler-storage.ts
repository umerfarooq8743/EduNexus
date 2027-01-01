import { Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import { PrismaService } from '../database/prisma.service.js';

type ThrottlerRecord = Awaited<ReturnType<ThrottlerStorage['increment']>>;

/** How often rows of finished windows are deleted. */
export const RATE_LIMIT_CLEANUP_MS = 60_000;

/**
 * Rate-limit counters in PostgreSQL, so several API servers share one count per client and route.
 *
 * One `INSERT … ON CONFLICT DO UPDATE` per request counts the hit and decides the block atomically, also
 * under concurrent requests to different servers. All times come from the database clock, so servers whose
 * clocks differ still agree. The window is fixed: it starts with the first hit and lasts `ttl`. Going over
 * `limit` blocks the key for `blockDuration`; hits while blocked are not counted; the next hit after the
 * block starts a new window. This matches the limits and the 429 response of the in-memory store.
 */
@Injectable()
export class PostgresThrottlerStorage implements ThrottlerStorage, OnModuleDestroy {
  private readonly logger = new Logger('RateLimit');
  private cleanupTimer: NodeJS.Timeout | undefined;
  private lastErrorLog = 0;

  constructor(private readonly prisma: PrismaService) {}

  async increment(key: string, ttl: number, limit: number, blockDuration: number, _throttlerName: string): Promise<ThrottlerRecord> {
    this.startCleanup();
    try {
      const rows = await this.prisma.$queryRaw<{ hits: number; expires_in: number; blocked_for: number | null }[]>`
        INSERT INTO "rate_limit_counters" AS c ("key", "hits", "expires_at", "blocked_until")
        VALUES (${key}, 1, now() + ${ttl}::int * interval '1 millisecond',
                CASE WHEN 1 > ${limit}::int THEN now() + ${blockDuration}::int * interval '1 millisecond' END)
        ON CONFLICT ("key") DO UPDATE SET
          "hits" = CASE
            WHEN c."blocked_until" > now() THEN c."hits"
            WHEN c."expires_at" <= now() OR c."blocked_until" IS NOT NULL THEN 1
            ELSE c."hits" + 1 END,
          "expires_at" = CASE
            WHEN c."blocked_until" > now() THEN c."expires_at"
            WHEN c."expires_at" <= now() OR c."blocked_until" IS NOT NULL THEN now() + ${ttl}::int * interval '1 millisecond'
            ELSE c."expires_at" END,
          "blocked_until" = CASE
            WHEN c."blocked_until" > now() THEN c."blocked_until"
            WHEN c."expires_at" <= now() OR c."blocked_until" IS NOT NULL THEN
              CASE WHEN 1 > ${limit}::int THEN now() + ${blockDuration}::int * interval '1 millisecond' END
            WHEN c."hits" + 1 > ${limit}::int THEN now() + ${blockDuration}::int * interval '1 millisecond'
            ELSE NULL END
        RETURNING "hits",
          -- Columns keep milliseconds; compare with now() at the same precision so 1 s reads as 1, not 2.
          ceil(extract(epoch FROM ("expires_at" - now()::timestamptz(3))))::int AS expires_in,
          ceil(extract(epoch FROM ("blocked_until" - now()::timestamptz(3))))::int AS blocked_for`;
      const row = rows[0]!;
      const blockedFor = row.blocked_for !== null && row.blocked_for > 0 ? row.blocked_for : 0;
      return {
        totalHits: row.hits,
        timeToExpire: Math.max(0, row.expires_in),
        isBlocked: blockedFor > 0,
        timeToBlockExpire: blockedFor,
      };
    } catch (error) {
      // Fail open: a counter problem must not take the API down. Sign-in lockout is stored on the account
      // and keeps working. Logged at most once a minute, without the key.
      if (Date.now() - this.lastErrorLog > RATE_LIMIT_CLEANUP_MS) {
        this.lastErrorLog = Date.now();
        this.logger.error(`Rate-limit counter update failed; request allowed: ${(error as Error).message}`);
      }
      return { totalHits: 0, timeToExpire: Math.ceil(ttl / 1000), isBlocked: false, timeToBlockExpire: 0 };
    }
  }

  /** Deletes counters whose window and block are both over. Returns how many were removed. */
  async cleanup(): Promise<number> {
    return this.prisma.$executeRaw`
      DELETE FROM "rate_limit_counters"
      WHERE "expires_at" < now() AND ("blocked_until" IS NULL OR "blocked_until" < now())`;
  }

  private startCleanup(): void {
    if (this.cleanupTimer) return;
    this.cleanupTimer = setInterval(() => {
      this.cleanup().catch((error: unknown) => this.logger.warn(`Rate-limit cleanup failed: ${(error as Error).message}`));
    }, RATE_LIMIT_CLEANUP_MS);
    this.cleanupTimer.unref();
  }

  onModuleDestroy(): void {
    if (this.cleanupTimer) clearInterval(this.cleanupTimer);
    this.cleanupTimer = undefined;
  }
}
