import { formatSequenceNumber } from '@school/shared';
import type { Tx } from '../database/prisma.service.js';

/**
 * Atomically increment a per-organization counter and return the next value.
 * A single INSERT … ON CONFLICT statement is race-free under concurrent requests.
 */
export async function nextSequenceValue(tx: Tx, organizationId: string, key: string): Promise<number> {
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequences" ("organization_id", "key", "value")
    VALUES (${organizationId}::uuid, ${key}, 1)
    ON CONFLICT ("organization_id", "key") DO UPDATE SET "value" = "sequences"."value" + 1
    RETURNING "value"`;
  return Number(rows[0]!.value);
}

/** Next formatted number, e.g. ADM-2026-0042. The counter is per prefix and year. */
export async function nextSequenceNumber(
  tx: Tx,
  organizationId: string,
  prefix: string,
  year: number,
): Promise<string> {
  const value = await nextSequenceValue(tx, organizationId, `${prefix.toUpperCase()}:${year}`);
  return formatSequenceNumber(prefix, year, value);
}

/**
 * Reserve `count` consecutive numbers in one statement (bulk generation), e.g. FV-2026-0101 … FV-2026-0268.
 * Returns them in order. Race-free for the same reason as `nextSequenceValue`.
 */
export async function nextSequenceBlock(
  tx: Tx,
  organizationId: string,
  prefix: string,
  year: number,
  count: number,
  width = 5,
): Promise<string[]> {
  if (count < 1) return [];
  const key = `${prefix.toUpperCase()}:${year}`;
  const rows = await tx.$queryRaw<{ value: number }[]>`
    INSERT INTO "sequences" ("organization_id", "key", "value")
    VALUES (${organizationId}::uuid, ${key}, ${count})
    ON CONFLICT ("organization_id", "key") DO UPDATE SET "value" = "sequences"."value" + ${count}
    RETURNING "value"`;
  const last = Number(rows[0]!.value);
  return Array.from({ length: count }, (_, i) => formatSequenceNumber(prefix, year, last - count + 1 + i, width));
}
