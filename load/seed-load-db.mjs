#!/usr/bin/env node
/**
 * Builds a large dataset for load tests in its own database, never the development one.
 *
 *   node load/seed-load-db.mjs --db school_erp_load --students 5000 --days 8 --months 2
 *   node load/seed-load-db.mjs --db school_erp_load --students 20000 --days 400 --months 12 --max-rows 10000000   # dedicated machine
 *
 * 1. Creates the database (its name must end in "_load") on the server of --server (default: the local
 *    PostgreSQL on port 5433), applies the migrations and runs the demo seed into it (build apps/api first).
 * 2. Adds --students students spread over the demo sections, enrolled in the current academic year,
 *    --days school days (Mon–Fri) of daily attendance back from today (400 ≈ two school years) and
 *    --months monthly fee vouchers per student, all with set-based SQL (generate_series).
 * Running it again adds nothing twice: the extra students are numbered LOAD-000001…, and existing ones are kept.
 * Uses `pg` from apps/api, so no new dependency.
 */
import { execFileSync, execSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const apiDir = join(root, 'apps', 'api');
const pg = createRequire(join(apiDir, 'package.json'))('pg');

const args = Object.fromEntries(process.argv.slice(2).reduce((p, a, i, all) => (a.startsWith('--') ? [...p, [a.slice(2), all[i + 1]]] : p), []));
const DB = args.db ?? 'school_erp_load';
const SERVER = args.server ?? 'postgresql://postgres:postgres@localhost:5433';
const STUDENTS = Number(args.students ?? 20_000);
const DAYS = Number(args.days ?? 400);
const MONTHS = Number(args.months ?? 12);
// A shared development machine stalls on multi-million-row inserts; ask for big datasets explicitly.
const MAX_ROWS = Number(args['max-rows'] ?? 50_000);
for (const [what, rows] of [['students', STUDENTS], ['attendance rows', STUDENTS * DAYS], ['vouchers', STUDENTS * MONTHS]]) {
  if (rows > MAX_ROWS) throw new Error(`${rows} ${what} is more than --max-rows ${MAX_ROWS}. Pass a larger --max-rows on a dedicated machine.`);
}
if (!/^[a-z0-9_]+_load$/.test(DB)) throw new Error(`Refusing to use "${DB}": the load-test database name must end in "_load".`);
const url = `${SERVER}/${DB}`;

async function step(label, fn) {
  const t = Date.now();
  process.stdout.write(`${label} … `);
  const r = await fn();
  console.log(`done in ${((Date.now() - t) / 1000).toFixed(1)} s${r === undefined ? '' : ` (${r})`}`);
}

const admin = new pg.Client({ connectionString: `${SERVER}/postgres` });
await admin.connect();
await step(`Database ${DB}`, async () => {
  const exists = (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [DB])).rowCount;
  if (!exists) await admin.query(`CREATE DATABASE "${DB}" ENCODING 'UTF8' TEMPLATE template0`);
  return exists ? 'exists' : 'created';
});
await admin.end();

const env = { ...process.env, DATABASE_URL: url, NODE_ENV: 'development' };
await step('Migrations', () => void execSync('npx prisma migrate deploy', { cwd: apiDir, env, stdio: 'pipe' }));
await step('Demo seed', () => void execFileSync(process.execPath, ['dist/database/seed/run.js', 'demo'], { cwd: apiDir, env, stdio: 'pipe' }));

const db = new pg.Client({ connectionString: url });
await db.connect();
const one = async (sql, params) => (await db.query(sql, params)).rows[0];
const org = await one(`SELECT id FROM organizations WHERE slug = 'crescent'`);
if (!org) throw new Error('The demo organization is missing; did the demo seed run?');
const year = await one(`SELECT id, start_date FROM academic_years WHERE organization_id = $1 AND is_current`, [org.id]);
const marker = await one(`SELECT id FROM users WHERE email = 'campus.admin@crescent.demo'`);

await step(`${STUDENTS} students with enrollments`, async () => {
  await db.query('BEGIN');
  await db.query(
    `WITH sections AS (
       SELECT s.id, s.campus_id, s.class_id, row_number() OVER (ORDER BY s.campus_id, s.class_id, s.id) - 1 AS n, count(*) OVER () AS total
       FROM sections s WHERE s.organization_id = $1 AND s.is_active
     ), wanted AS (
       SELECT g AS i, 'LOAD-' || lpad(g::text, 6, '0') AS admission_number FROM generate_series(1, $3::int) g
     ), picked AS (
       SELECT w.*, sec.id AS section_id, sec.campus_id, sec.class_id
       FROM wanted w JOIN sections sec ON sec.n = (w.i % sec.total)
       WHERE NOT EXISTS (SELECT 1 FROM students st WHERE st.organization_id = $1 AND st.admission_number = w.admission_number)
     ), inserted AS (
       INSERT INTO students (id, organization_id, campus_id, admission_number, first_name, last_name, gender, date_of_birth, status, admission_date, updated_at)
       SELECT uuidv7(), $1, campus_id, admission_number,
              (ARRAY['Ali','Ayesha','Hamza','Fatima','Usman','Zainab','Bilal','Maryam','Ahmed','Hira'])[1 + i % 10],
              (ARRAY['Khan','Raza','Ahmed','Malik','Hussain','Siddiqui','Qureshi','Sheikh','Butt','Iqbal'])[1 + (i / 10) % 10] || ' ' || i,
              (CASE WHEN i % 2 = 0 THEN 'MALE' ELSE 'FEMALE' END)::"Gender", DATE '2012-01-01' + (i % 2000), 'ACTIVE', $4::date, now()
       FROM picked
       RETURNING id, campus_id, admission_number
     )
     INSERT INTO enrollments (id, organization_id, campus_id, student_id, academic_year_id, class_id, section_id, status, start_date, updated_at)
     SELECT uuidv7(), $1, ins.campus_id, ins.id, $2, p.class_id, p.section_id, 'ACTIVE', $4::date, now()
     FROM inserted ins JOIN picked p ON p.admission_number = ins.admission_number`,
    [org.id, year.id, STUDENTS, year.start_date],
  );
  await db.query('COMMIT');
  return (await one(`SELECT count(*)::int AS n FROM students WHERE organization_id = $1`, [org.id])).n + ' students in total';
});

await step(`${DAYS} school days of attendance for the load students`, async () => {
  const r = await db.query(
    `INSERT INTO student_attendance (id, organization_id, campus_id, section_id, student_id, enrollment_id, date, status, marked_by_id, updated_at)
     SELECT uuidv7(), e.organization_id, e.campus_id, e.section_id, e.student_id, e.id, d.day,
            (CASE WHEN (hashtext(e.id::text || d.day::text) & 1023) < 900 THEN 'PRESENT'
                  WHEN (hashtext(e.id::text || d.day::text) & 1023) < 960 THEN 'ABSENT'
                  WHEN (hashtext(e.id::text || d.day::text) & 1023) < 1000 THEN 'LATE' ELSE 'LEAVE' END)::"AttendanceStatus",
            $2, now()
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.admission_number LIKE 'LOAD-%'
     CROSS JOIN (
       SELECT day::date FROM generate_series(current_date - ($3::int * 7 / 5 + 7), current_date - 1, interval '1 day') day
       WHERE extract(isodow FROM day) < 6 ORDER BY day DESC LIMIT $3
     ) d
     WHERE e.organization_id = $1 AND e.status = 'ACTIVE'
     ON CONFLICT DO NOTHING`,
    [org.id, marker.id, DAYS],
  );
  return `${r.rowCount} rows added`;
});

await step(`${MONTHS} monthly fee vouchers per load student`, async () => {
  const creator = await one(`SELECT id FROM users WHERE email = 'accountant@crescent.demo'`);
  const r = await db.query(
    `INSERT INTO fee_vouchers (id, organization_id, campus_id, academic_year_id, student_id, section_id, class_id, number, period, issue_date, due_date,
                               gross_amount, concession_amount, net_amount, late_fee, paid_amount, status, created_by_id, updated_at)
     SELECT uuidv7(), e.organization_id, e.campus_id, e.academic_year_id, e.student_id, e.section_id, e.class_id,
            'LV-' || to_char(m.month, 'YYYYMM') || '-' || substr(s.admission_number, 6), to_char(m.month, 'YYYY-MM'),
            m.month::date, (m.month + interval '9 days')::date, 5000, 0, 5000, 500,
            CASE WHEN (hashtext(e.id::text || m.month::text) & 3) = 0 THEN 0 ELSE 5000 END,
            (CASE WHEN (hashtext(e.id::text || m.month::text) & 3) = 0 THEN 'UNPAID' ELSE 'PAID' END)::"FeeVoucherStatus",
            $2, now()
     FROM enrollments e
     JOIN students s ON s.id = e.student_id AND s.admission_number LIKE 'LOAD-%'
     CROSS JOIN generate_series(date_trunc('month', current_date) - ($3::int - 1) * interval '1 month', date_trunc('month', current_date), interval '1 month') m(month)
     WHERE e.organization_id = $1 AND e.status = 'ACTIVE'
     ON CONFLICT DO NOTHING`,
    [org.id, creator.id, MONTHS],
  );
  return `${r.rowCount} rows added`;
});

await step('ANALYZE', async () => void (await db.query('ANALYZE')));
const counts = await one(`SELECT (SELECT count(*) FROM students)::int AS students, (SELECT count(*) FROM enrollments)::int AS enrollments,
  (SELECT count(*) FROM student_attendance)::int AS attendance, (SELECT count(*) FROM fee_vouchers)::int AS vouchers`);
console.log('Totals:', counts);
await db.end();
console.log(`\nStart an API on it for the load test, e.g. (PowerShell):\n  $env:DATABASE_URL="${url}"; $env:RATE_LIMIT_PER_MINUTE="1000000"; $env:PORT="4100"; node apps/api/dist/main.js`);
