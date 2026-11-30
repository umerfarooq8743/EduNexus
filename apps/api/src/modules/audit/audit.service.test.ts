import { describe, expect, it } from 'vitest';
import { Prisma } from '../../generated/prisma/client.js';
import { diff, redact } from './audit.service.js';

describe('redact', () => {
  it('removes secrets at any depth and keeps other fields', () => {
    const out = redact({
      email: 'a@b.co',
      passwordHash: 'x',
      nested: { token: 'secret', apiSecret: 's', keep: 1, deeper: [{ password: 'p', ok: true }] },
    });
    expect(out).toEqual({
      email: 'a@b.co',
      passwordHash: '[redacted]',
      nested: {
        token: '[redacted]',
        apiSecret: '[redacted]',
        keep: 1,
        deeper: [{ password: '[redacted]', ok: true }],
      },
    });
  });

  it('serialises dates, decimals and bigints', () => {
    const out = redact({
      at: new Date('2026-01-02T03:04:05.000Z'),
      amount: new Prisma.Decimal('12.50'),
      big: 10n,
    }) as Record<string, unknown>;
    expect(out).toEqual({ at: '2026-01-02T03:04:05.000Z', amount: '12.5', big: '10' });
  });

  it('passes through primitives and nullish values', () => {
    expect(redact(null)).toBeNull();
    expect(redact(undefined)).toBeUndefined();
    expect(redact('text')).toBe('text');
    expect(redact(5)).toBe(5);
  });

  it('truncates pathological nesting', () => {
    let v: Record<string, unknown> = { leaf: 1 };
    for (let i = 0; i < 10; i++) v = { child: v };
    expect(JSON.stringify(redact(v))).toContain('[truncated]');
  });
});

describe('diff', () => {
  it('returns only changed top-level fields', () => {
    expect(diff({ name: 'A', code: 'X', n: 1 }, { name: 'B', code: 'X', n: 1 })).toEqual({
      name: { from: 'A', to: 'B' },
    });
  });

  it('detects added and removed keys and nested changes', () => {
    expect(diff({ a: 1, obj: { x: 1 } }, { b: 2, obj: { x: 2 } })).toEqual({
      a: { from: 1, to: undefined },
      b: { from: undefined, to: 2 },
      obj: { from: { x: 1 }, to: { x: 2 } },
    });
  });

  it('ignores timestamps and returns null when nothing changed', () => {
    expect(diff({ a: 1, updatedAt: 'x' }, { a: 1, updatedAt: 'y' })).toBeNull();
  });

  it('returns null when either side is missing', () => {
    expect(diff(null, { a: 1 })).toBeNull();
    expect(diff({ a: 1 }, undefined)).toBeNull();
  });
});
