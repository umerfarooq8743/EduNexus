import { Injectable } from '@nestjs/common';
import type { AuditAction } from '@school/shared';
import { Prisma } from '../../generated/prisma/client.js';
import { PrismaService, type Tx } from '../../database/prisma.service.js';
import { RequestContext } from '../../common/request-context.js';

export interface AuditEntry {
  action: AuditAction;
  module: string;
  entityType: string;
  entityId?: string | null;
  summary?: string;
  before?: unknown;
  after?: unknown;
  organizationId?: string | null;
  campusId?: string | null;
  /** Override the actor (e.g. failed logins where no session exists yet). */
  actorUserId?: string | null;
  actorName?: string | null;
}

/** Keys never written to the audit trail, at any depth. */
const SENSITIVE_KEY = /pass(word)?|secret|token|hash|mfa|otp|cookie|authorization/i;
const REDACTED = '[redacted]';

export function redact(value: unknown, depth = 0): unknown {
  if (value === null || value === undefined) return value;
  if (depth > 6) return '[truncated]';
  if (value instanceof Date) return value.toISOString();
  if (Prisma.Decimal.isDecimal(value)) return value.toString();
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE_KEY.test(k) ? REDACTED : redact(v, depth + 1);
    }
    return out;
  }
  if (typeof value === 'bigint') return value.toString();
  return value;
}

/** Shallow diff of top-level fields: `{ field: { from, to } }` for changed fields only. */
export function diff(
  before: unknown,
  after: unknown,
): Record<string, { from: unknown; to: unknown }> | null {
  if (!before || !after || typeof before !== 'object' || typeof after !== 'object') return null;
  const b = before as Record<string, unknown>;
  const a = after as Record<string, unknown>;
  const changes: Record<string, { from: unknown; to: unknown }> = {};
  for (const key of new Set([...Object.keys(b), ...Object.keys(a)])) {
    if (key === 'updatedAt' || key === 'createdAt') continue;
    if (JSON.stringify(b[key]) !== JSON.stringify(a[key])) {
      changes[key] = { from: b[key], to: a[key] };
    }
  }
  return Object.keys(changes).length ? changes : null;
}

const toJson = (v: unknown): Prisma.InputJsonValue | typeof Prisma.DbNull =>
  v === undefined || v === null ? Prisma.DbNull : v;

@Injectable()
export class AuditService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * Append an audit record. Pass the transaction client so the audit row commits
   * atomically with the change it describes.
   */
  async record(entry: AuditEntry, tx: Tx = this.prisma): Promise<void> {
    const ctx = RequestContext.get();
    const before = redact(entry.before);
    const after = redact(entry.after);
    await tx.auditLog.create({
      data: {
        organizationId:
          entry.organizationId !== undefined ? entry.organizationId : (ctx?.organizationId ?? null),
        campusId: entry.campusId ?? null,
        actorUserId:
          entry.actorUserId !== undefined ? entry.actorUserId : (ctx?.actorUserId ?? null),
        actorName: entry.actorName !== undefined ? entry.actorName : (ctx?.actorName ?? null),
        action: entry.action,
        module: entry.module,
        entityType: entry.entityType,
        entityId: entry.entityId ?? null,
        summary: entry.summary?.slice(0, 500) ?? null,
        before: toJson(before),
        after: toJson(after),
        changes: toJson(diff(before, after)),
        ipAddress: ctx?.ipAddress ?? null,
        userAgent: ctx?.userAgent?.slice(0, 500) ?? null,
        requestId: ctx?.requestId ?? null,
      },
    });
  }
}
