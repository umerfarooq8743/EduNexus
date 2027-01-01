-- Rate-limit counters shared by several API servers (RATE_LIMIT_STORE=postgres).
-- UNLOGGED: no WAL writes for a counter that changes on every request. After a crash the table is
-- emptied, which only resets the current one-minute windows. Prisma does not model UNLOGGED, so the
-- schema stays in sync.
-- CreateTable
CREATE UNLOGGED TABLE "rate_limit_counters" (
    "key" VARCHAR(128) NOT NULL,
    "hits" INTEGER NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "blocked_until" TIMESTAMPTZ(3),

    CONSTRAINT "rate_limit_counters_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "rate_limit_counters_expires_at_idx" ON "rate_limit_counters"("expires_at");
