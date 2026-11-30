import { BadRequestException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { fromDateOnly, minutesOf, rangesOverlap, toDateOnly } from './dates.js';
import { describeTarget } from './http-exception.filter.js';
import { orderByFor, pageArgs, paginated, searchWhere } from './pagination.js';

describe('dates', () => {
  it('round-trips calendar dates in UTC', () => {
    expect(fromDateOnly(toDateOnly('2026-04-01'))).toBe('2026-04-01');
    expect(toDateOnly('2026-12-31').toISOString()).toBe('2026-12-31T00:00:00.000Z');
  });

  it('converts HH:mm to minutes', () => {
    expect(minutesOf('00:00')).toBe(0);
    expect(minutesOf('07:45')).toBe(465);
    expect(minutesOf('23:59')).toBe(1439);
  });

  it('treats ranges as half-open', () => {
    expect(rangesOverlap(480, 520, 520, 560)).toBe(false); // back-to-back
    expect(rangesOverlap(480, 521, 520, 560)).toBe(true);
    expect(rangesOverlap(500, 510, 480, 560)).toBe(true); // contained
    expect(rangesOverlap(400, 480, 480, 560)).toBe(false);
    expect(rangesOverlap(560, 600, 480, 560)).toBe(false);
  });
});

describe('pagination', () => {
  it('computes skip/take', () => {
    expect(pageArgs({ page: 1, pageSize: 20, sortOrder: 'asc' })).toEqual({ skip: 0, take: 20 });
    expect(pageArgs({ page: 3, pageSize: 25, sortOrder: 'asc' })).toEqual({ skip: 50, take: 25 });
  });

  it('computes page count with a minimum of one', () => {
    const q = { page: 1, pageSize: 10, sortOrder: 'asc' as const };
    expect(paginated([], 0, q).pageCount).toBe(1);
    expect(paginated([], 10, q).pageCount).toBe(1);
    expect(paginated([], 11, q).pageCount).toBe(2);
  });

  it('only allows whitelisted sort fields', () => {
    const q = { page: 1, pageSize: 10, sortOrder: 'desc' as const, sortBy: 'name' };
    expect(orderByFor(q, ['name'], [{ code: 'asc' }])).toEqual([{ name: 'desc' }, { id: 'asc' }]);
    expect(orderByFor({ ...q, sortBy: undefined }, ['name'], [{ code: 'asc' }])).toEqual([
      { code: 'asc' },
    ]);
    expect(() => orderByFor({ ...q, sortBy: 'passwordHash' }, ['name'], [])).toThrow(
      BadRequestException,
    );
  });

  it('builds case-insensitive search', () => {
    expect(searchWhere(undefined, ['name'])).toEqual({});
    expect(searchWhere('ab', [])).toEqual({});
    expect(searchWhere('ab', ['name', 'code'])).toEqual({
      OR: [
        { name: { contains: 'ab', mode: 'insensitive' } },
        { code: { contains: 'ab', mode: 'insensitive' } },
      ],
    });
  });
});

describe('describeTarget (unique violation messages)', () => {
  it('reads driver-adapter constraint index names', () => {
    const meta = {
      driverAdapterError: {
        cause: { constraint: { index: 'departments_organization_id_code_key' } },
      },
    };
    expect(describeTarget(meta)).toBe('code');
  });
  it('reads explicit targets and hides tenant columns', () => {
    expect(describeTarget({ target: ['organization_id', 'email'] })).toBe('email address');
  });
  it('falls back gracefully', () => {
    expect(describeTarget(undefined)).toBe('details');
    expect(
      describeTarget({
        driverAdapterError: { cause: { constraint: { index: 'x_organization_id_key' } } },
      }),
    ).toBe('details');
  });
});
