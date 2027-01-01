import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PostgresThrottlerStorage } from '../src/common/postgres-throttler-storage.js';
import { createOrganization, createTestApp, createUser, type TestApp } from './helpers.js';

// Must be set before the first app reads its environment (loadEnv caches it per test file).
process.env['RATE_LIMIT_STORE'] = 'postgres';
process.env['AUTH_RATE_LIMIT_PER_MINUTE'] = '6';

/** Two API servers on one database, as behind a load balancer. */
let a: TestApp;
let b: TestApp;

const login = (t: TestApp, ip: string, email: string, password = 'Wrong-Password-1') =>
  request(t.app.getHttpServer()).post('/api/v1/auth/login').set('x-forwarded-for', ip).send({ email, password });

let ipCounter = 10;
/** A fresh client address per test, so tests don't share windows. `trust proxy` makes this req.ip. */
const nextIp = () => `203.0.113.${ipCounter++}`;

beforeAll(async () => {
  a = await createTestApp();
  b = await createTestApp();
});

afterAll(async () => {
  await a?.close();
  await b?.close();
});

describe('Shared rate limiting (RATE_LIMIT_STORE=postgres)', () => {
  it('counts sign-in attempts across both servers and blocks on either one', async () => {
    const ip = nextIp();
    const statuses: number[] = [];
    const remaining: string[] = [];
    for (let i = 0; i < 6; i++) {
      const res = await login(i % 2 ? b : a, ip, 'nobody@test.local');
      statuses.push(res.status);
      remaining.push(String(res.headers['x-ratelimit-remaining']));
    }
    expect(statuses).toEqual([401, 401, 401, 401, 401, 401]);
    // One counter: each server sees the hits of the other.
    expect(remaining).toEqual(['5', '4', '3', '2', '1', '0']);

    const blockedA = await login(a, ip, 'nobody@test.local');
    expect(blockedA.status).toBe(429);
    expect(Number(blockedA.headers['retry-after'])).toBeGreaterThan(0);
    expect((await login(b, ip, 'nobody@test.local')).status).toBe(429);

    // Another client is not affected.
    expect((await login(b, nextIp(), 'nobody@test.local')).status).toBe(401);
  });

  it('keeps the per-account lockout when wrong passwords arrive at different servers', async () => {
    const org = await createOrganization(a.prisma);
    const user = await createUser(a.prisma, org, [{ role: 'teacher', campusId: org.campuses.a }]);
    // Each attempt from its own address, so only the account lockout (5 failures) can stop it.
    for (let i = 0; i < 5; i++) expect((await login(i % 2 ? b : a, nextIp(), user.email)).status).toBe(401);
    const locked = await login(b, nextIp(), user.email, 'Test-Password-2026');
    expect(locked.status).toBe(429);
    expect(locked.body.message).toMatch(/Too many failed attempts/);
  });

  it('increments atomically under concurrent requests to both servers', async () => {
    const sa = a.app.get(PostgresThrottlerStorage);
    const sb = b.app.get(PostgresThrottlerStorage);
    const key = `concurrency-${Date.now()}`;
    const results = await Promise.all(
      Array.from({ length: 40 }, (_, i) => (i % 2 ? sb : sa).increment(key, 60_000, 1_000, 60_000, 'default')),
    );
    expect(results.map((r) => r.totalHits).sort((x, y) => x - y)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
    const [row] = await a.prisma.rateLimitCounter.findMany({ where: { key } });
    expect(row?.hits).toBe(40);
  });

  it('blocks after the limit, ignores hits while blocked and starts a new window afterwards', async () => {
    const storage = a.app.get(PostgresThrottlerStorage);
    const key = `window-${Date.now()}`;
    const hit = () => storage.increment(key, 1_000, 2, 1_000, 'default');
    expect(await hit()).toMatchObject({ totalHits: 1, isBlocked: false, timeToBlockExpire: 0 });
    expect(await hit()).toMatchObject({ totalHits: 2, isBlocked: false });
    const third = await hit();
    expect(third).toMatchObject({ totalHits: 3, isBlocked: true });
    expect(third.timeToBlockExpire).toBe(1);
    expect(await hit()).toMatchObject({ totalHits: 3, isBlocked: true }); // not counted while blocked
    await new Promise((r) => setTimeout(r, 1_100));
    expect(await hit()).toMatchObject({ totalHits: 1, isBlocked: false });
  });

  it('cleans up finished windows only, and stores no client address', async () => {
    const storage = a.app.get(PostgresThrottlerStorage);
    const old = `old-${Date.now()}`;
    const live = `live-${Date.now()}`;
    // Database time, like the store itself (the server's clock and time zone decide).
    await a.prisma.$executeRaw`
      INSERT INTO "rate_limit_counters" ("key", "hits", "expires_at", "blocked_until") VALUES
        (${old}, 3, now() - interval '5 seconds', NULL),
        (${`blocked-${old}`}, 9, now() - interval '5 seconds', now() + interval '1 minute')`;
    await storage.increment(live, 60_000, 10, 60_000, 'default');
    expect(await storage.cleanup()).toBeGreaterThanOrEqual(1);
    const keys = (await a.prisma.rateLimitCounter.findMany({ select: { key: true } })).map((r) => r.key);
    expect(keys).not.toContain(old);
    expect(keys).toContain(`blocked-${old}`);
    expect(keys).toContain(live);
    // Keys written by the throttler are SHA-256 digests, never the IP address itself.
    expect(keys.filter((k) => k.includes('203.0.113'))).toEqual([]);
    expect(keys.some((k) => /^[0-9a-f]{64}$/.test(k))).toBe(true);
  });
});
