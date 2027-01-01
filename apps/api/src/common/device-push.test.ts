import { describe, expect, it } from 'vitest';
import { PerMinuteLimiter, bearerToken } from './device-push.js';

describe('bearerToken', () => {
  it('reads the token from a Bearer header, case-insensitively', () => {
    expect(bearerToken('Bearer abc')).toBe('abc');
    expect(bearerToken('bearer abc')).toBe('abc');
    expect(bearerToken('Bearer   vt_x-y_z  ')).toBe('vt_x-y_z');
  });

  it('rejects missing, empty and malformed headers', () => {
    expect(bearerToken(undefined)).toBeUndefined();
    expect(bearerToken('')).toBeUndefined();
    expect(bearerToken('Bearer')).toBeUndefined();
    expect(bearerToken('Bearer ')).toBeUndefined();
    expect(bearerToken('Basic abc')).toBeUndefined();
    expect(bearerToken('Bearer a b')).toBeUndefined();
    expect(bearerToken('xBearer abc')).toBeUndefined();
  });
});

describe('PerMinuteLimiter', () => {
  it('allows exactly `limit` requests in a window and refuses the next', () => {
    const l = new PerMinuteLimiter();
    const results = Array.from({ length: 4 }, () => l.hit('d', 3, 1_000));
    expect(results).toEqual([true, true, true, false]);
  });

  it('opens a new window 60 seconds after the first request, not before', () => {
    const l = new PerMinuteLimiter();
    expect(l.hit('d', 1, 0)).toBe(true);
    expect(l.hit('d', 1, 59_999)).toBe(false);
    expect(l.hit('d', 1, 60_000)).toBe(true);
    expect(l.hit('d', 1, 60_001)).toBe(false);
  });

  it('counts keys separately', () => {
    const l = new PerMinuteLimiter();
    expect(l.hit('a', 1, 0)).toBe(true);
    expect(l.hit('b', 1, 0)).toBe(true);
    expect(l.hit('a', 1, 1)).toBe(false);
  });

  it('forgets a key on request', () => {
    const l = new PerMinuteLimiter();
    l.hit('a', 1, 0);
    l.forget('a');
    expect(l.hit('a', 1, 1)).toBe(true);
  });

  it('prunes idle keys once over maxKeys, keeping active ones', () => {
    const l = new PerMinuteLimiter(2);
    l.hit('old1', 5, 0);
    l.hit('old2', 5, 0);
    l.hit('fresh', 5, 30_000);
    expect(l.size).toBe(3); // nothing idle yet
    l.hit('new', 5, 61_000); // over the limit: old1/old2 are idle, fresh is not
    expect(l.size).toBe(2);
    expect(l.hit('fresh', 1, 61_001)).toBe(false); // fresh kept its count
  });
});
