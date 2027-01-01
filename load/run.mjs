#!/usr/bin/env node
/**
 * EduNexus read-path load test. No dependencies: Node 24's fetch and performance timers.
 *
 *   node load/run.mjs --base http://localhost:4000 --concurrency 20 --duration 60
 *
 * Signs in the demo users (or --users a@x,b@y), then keeps `concurrency` virtual users busy for `duration`
 * seconds. Each virtual user signs in once and then calls the scenario's read endpoints in turn, as fast as
 * the server answers (closed loop, no think time). Prints p50/p95/p99/max latency, throughput and the error rate
 * per endpoint, and writes the same numbers as JSON (--out, default load/results/<time>.json).
 *
 * Start the API for a load test with a high RATE_LIMIT_PER_MINUTE: every virtual user comes from one address,
 * so the normal per-address limit would answer 429 (counted separately as "limited").
 * Never point it at production: it signs in real accounts and creates sessions.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { performance } from 'node:perf_hooks';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((pairs, a, i, all) => (a.startsWith('--') ? [...pairs, [a.slice(2), all[i + 1]?.startsWith('--') || all[i + 1] === undefined ? 'true' : all[i + 1]]] : pairs), []),
);
const BASE = (args.base ?? process.env.LOAD_BASE_URL ?? 'http://localhost:4000').replace(/\/$/, '');
const PASSWORD = args.password ?? process.env.LOAD_PASSWORD ?? process.env.SEED_DEMO_PASSWORD ?? 'Demo-Password-2026';
const CONCURRENCY = Number(args.concurrency ?? 10);
const DURATION_S = Number(args.duration ?? 30);
const WARMUP_S = Number(args.warmup ?? 5);
const USERS = (args.users ?? 'org.admin@crescent.demo,campus.admin@crescent.demo,principal@crescent.demo,accountant@crescent.demo,finance.manager@crescent.demo').split(',');

const today = new Date().toISOString().slice(0, 10);
/** Key read endpoints. A user without the permission gets 403 for that endpoint; it's reported, not hidden. */
const SCENARIO = [
  { name: 'dashboard overview', path: '/dashboard/overview' },
  { name: 'dashboard today', path: '/dashboard/today' },
  { name: 'student list', path: '/students?page=1&pageSize=20' },
  { name: 'student search', path: '/students?search=ali&pageSize=20' },
  { name: 'student list, page 50', path: '/students?page=50&pageSize=20' },
  { name: 'attendance overview', path: `/attendance/overview?date=${today}` },
  { name: 'fee voucher list', path: '/fee-vouchers?page=1&pageSize=20' },
  { name: 'analytics overview', path: '/analytics/overview' },
];

async function signIn(email) {
  const res = await fetch(`${BASE}/api/v1/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) });
  if (res.status !== 200) throw new Error(`Sign-in failed for ${email}: ${res.status} ${await res.text()}`);
  const body = await res.json();
  if (body.twoStepSetupRequired) throw new Error(`${email} must set up two-step sign-in first`);
  const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
  return { email, cookie };
}

const stats = new Map(SCENARIO.map((s) => [s.name, { times: [], errors: 0, limited: 0, forbidden: 0, statuses: {} }]));
let recording = false;

async function virtualUser(session, offset, stopAt) {
  let i = offset;
  while (performance.now() < stopAt) {
    const step = SCENARIO[i++ % SCENARIO.length];
    const started = performance.now();
    let status = 0;
    try {
      const res = await fetch(`${BASE}/api/v1${step.path}`, { headers: { cookie: session.cookie, accept: 'application/json', 'x-campus-id': 'all' } });
      await res.arrayBuffer();
      status = res.status;
    } catch {
      status = -1;
    }
    const ms = performance.now() - started;
    if (!recording) continue;
    const s = stats.get(step.name);
    s.statuses[status] = (s.statuses[status] ?? 0) + 1;
    if (status === 429) s.limited++;
    else if (status === 403) s.forbidden++;
    else if (status < 200 || status >= 400) s.errors++;
    else s.times.push(ms);
  }
}

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] : NaN);
const fmt = (n) => (Number.isNaN(n) ? '–' : n.toFixed(1));

async function main() {
  console.log(`Signing in ${USERS.length} users at ${BASE} …`);
  const sessions = await Promise.all(USERS.map(signIn));
  const start = performance.now();
  const warmEnd = start + WARMUP_S * 1000;
  const stopAt = warmEnd + DURATION_S * 1000;
  setTimeout(() => (recording = true), WARMUP_S * 1000);
  console.log(`${CONCURRENCY} virtual users, ${WARMUP_S}s warm-up, ${DURATION_S}s measured …`);
  await Promise.all(Array.from({ length: CONCURRENCY }, (_, v) => virtualUser(sessions[v % sessions.length], v, stopAt)));
  const seconds = (performance.now() - warmEnd) / 1000;

  const rows = [...stats.entries()].map(([name, s]) => {
    const sorted = s.times.sort((a, b) => a - b);
    const total = sorted.length + s.errors + s.limited + s.forbidden;
    return { endpoint: name, requests: total, ok: sorted.length, errors: s.errors, limited: s.limited, forbidden: s.forbidden, errorRate: total ? s.errors / total : 0, rps: total / seconds, p50: pct(sorted, 50), p95: pct(sorted, 95), p99: pct(sorted, 99), max: sorted.at(-1) ?? NaN, statuses: s.statuses };
  });
  const all = rows.flatMap((r) => stats.get(r.endpoint).times).sort((a, b) => a - b);
  const totals = rows.reduce((t, r) => ({ requests: t.requests + r.requests, errors: t.errors + r.errors }), { requests: 0, errors: 0 });

  console.log('\n| Endpoint | Requests | req/s | p50 ms | p95 ms | p99 ms | max ms | Errors | 429 | 403 |');
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
  for (const r of rows) console.log(`| ${r.endpoint} | ${r.requests} | ${r.rps.toFixed(1)} | ${fmt(r.p50)} | ${fmt(r.p95)} | ${fmt(r.p99)} | ${fmt(r.max)} | ${(r.errorRate * 100).toFixed(2)}% | ${r.limited} | ${r.forbidden} |`);
  console.log(`| **All** | ${totals.requests} | ${(totals.requests / seconds).toFixed(1)} | ${fmt(pct(all, 50))} | ${fmt(pct(all, 95))} | ${fmt(pct(all, 99))} | ${fmt(all.at(-1) ?? NaN)} | ${totals.requests ? ((totals.errors / totals.requests) * 100).toFixed(2) : '0.00'}% | | |`);

  const out = args.out ?? `load/results/${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  mkdirSync(out.replace(/[\\/][^\\/]*$/, ''), { recursive: true });
  writeFileSync(out, JSON.stringify({ base: BASE, concurrency: CONCURRENCY, durationSeconds: seconds, users: USERS.length, rows }, null, 2));
  console.log(`\nSaved ${out}`);
  // Sign the load-test sessions out again.
  await Promise.all(sessions.map((s) => fetch(`${BASE}/api/v1/auth/logout`, { method: 'POST', headers: { cookie: s.cookie, 'x-csrf-token': decodeURIComponent(/erp_csrf=([^;]+)/.exec(s.cookie)?.[1] ?? '') } }).catch(() => undefined)));
  if (totals.errors / Math.max(1, totals.requests) > Number(args['max-error-rate'] ?? 0.01)) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
