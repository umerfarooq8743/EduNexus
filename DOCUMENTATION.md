# EduNexus — Documentation

**EduNexus** — one smart ERP for single and multi-campus schools.
Admissions, academics, fees, HR and finance in one secure place.
Role-based access and real-time insights help schools run better.

> Current build status, test results and open items are tracked in **[AUDIT_REPORT.md](AUDIT_REPORT.md)**.

## Contents

1. [Overview & technology stack](#1-overview--technology-stack)
2. [Getting started](#2-getting-started)
3. [Architecture](#3-architecture)
4. [Database (ERD)](#4-database-erd)
5. [API reference](#5-api-reference)
6. [RBAC permission matrix](#6-rbac-permission-matrix)
7. [Configuration, deployment & CI](#7-configuration-deployment--ci)

## 1. Overview & technology stack

| Layer | Technology |
|---|---|
| Web | Next.js 16 (App Router, Turbopack), React 19, Tailwind CSS 4, Radix UI, TanStack Query 5 / Table 9, React Hook Form, Zod 4, Motion, Recharts |
| API | NestJS 12 (ESM), Prisma 7 (driver adapter `pg`), PostgreSQL 18, argon2id, OpenAPI |
| Shared | `@school/shared` (permission catalog, roles, enums), `@school/validation` (Zod schemas used by API **and** UI), `@school/ui` (design system) |
| Tooling | pnpm 10 workspaces, Turborepo, TypeScript 6 (strict), ESLint 10, Prettier, Vitest 5, Supertest, Playwright |

### Repository layout

```
apps/
  api/        NestJS API — modules/, prisma/, test/ (integration)
  web/        Next.js app — app/, features/, components/, e2e/ (Playwright)
packages/
  shared/     permission catalog, system roles, enums + labels, constants
  validation/ Zod schemas shared by API and UI
  ui/         design system (tokens, components)
  config/     tsconfig bases, ESLint config
docs/         architecture, ERD, API, RBAC matrix, status
scripts/      local PostgreSQL, RBAC matrix generator
```

## 2. Getting started

### Quick start (Windows / macOS / Linux, no Docker needed)

(Windows / macOS / Linux, no Docker needed)

Requirements: Node.js 24+, pnpm 10 (`npm i -g pnpm@10`).

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local

# 1. Database — real PostgreSQL binaries via embedded-postgres (port 5433). Keep running.
pnpm db:start

# 2. In a second terminal: build, migrate and seed demo data
pnpm build
pnpm db:migrate
pnpm db:seed

# 3. API (port 4000) — docs at http://localhost:4000/api/docs
cd apps/api && node dist/main.js

# 4. Web (port 3000) — in a third terminal
cd apps/web && pnpm dev
```

With Docker available, `docker compose up -d postgres` provides the database instead (see `docker-compose.yml`;
update `DATABASE_URL` to port 5432).

### Optional services

**Timetable solver.** You only need it to generate timetables. It runs Google OR-Tools CP-SAT in Python 3:

```bash
python -m venv services/timetable-solver/.venv
# macOS / Linux
services/timetable-solver/.venv/bin/pip install -r services/timetable-solver/requirements.txt
# Windows
services\timetable-solver\.venv\Scripts\pip install -r services/timetable-solver/requirements.txt
```

The API finds this virtual environment by itself. To use another interpreter or script location, set `TIMETABLE_SOLVER_PYTHON` or `TIMETABLE_SOLVER_SCRIPT`. Without the solver, everything else still works. **Generate** returns 503 with the install command.

**AI summaries** on the analytics page are optional too. To turn them on, set `ANTHROPIC_API_KEY` in `apps/api/.env`. Without a key the feature is off and the page says so.

### Demo accounts

Password for every demo account: `Demo-Password-2026` (set by `SEED_DEMO_PASSWORD`).

| Account | Role | Scope |
|---|---|---|
| `superadmin@platform.demo` | Super Admin | Platform |
| `org.admin@crescent.demo` | Organization Admin | All campuses |
| `school.admin@crescent.demo` | School Administrator | All campuses |
| `campus.admin@crescent.demo` | Campus Administrator | Main campus |
| `north.admin@crescent.demo` | Campus Administrator | North campus |
| `principal@crescent.demo` | Principal | Main campus |
| `teacher@crescent.demo` | Teacher | Main campus |
| `accountant@crescent.demo` | Accountant | Main campus |
| `finance.manager@crescent.demo` | Finance Manager | All campuses |
| `hr.manager@crescent.demo` | HR Manager | All campuses |

…plus one account per remaining role (printed by `pnpm db:seed`).

**Phase B demo data** (deterministic, idempotent): 504 students with guardians across the three
campuses, previous-year enrollment history, 40 school days of attendance, one pending attendance
correction, 5 enquiries and 7 applications at different stages. `teacher@crescent.demo` teaches
Mathematics in Grade 5 – A, Grade 5 – B and Grade 6 – A (Main), so it only sees those sections.
`class.teacher@crescent.demo` is the class teacher of Grade 5 – A.
`student@crescent.demo` (Student role, `OWN_RECORDS` scope) is linked to the student record of
Areeba Raza in Grade 5 – A (Main), so it can take quizzes as that student.

**Phase D demo data:** four fee heads (tuition, computer lab, annual charges, admission) and one fee
structure per active class for the current academic year (tuition rises with the grade; lab fee from
Grade 3; due on the 10th; late fee 500). No vouchers are seeded: generate them from **Fee vouchers**
as `accountant@crescent.demo` (Main campus) or `finance.manager@crescent.demo` (all campuses).

**Phase E demo data:** leave types (casual 10, sick 8, annual 14 days, unpaid), pay components (house rent,
conveyance and medical allowances; provident fund and income tax deductions), one employee record linked to each
demo staff account plus eight teachers per demo campus, each with a salary (bank details are fictitious "Demo Bank"
numbers), three weeks of staff attendance at the Main campus and one pending casual-leave request for
`teacher@crescent.demo`. No payroll is seeded: prepare one from **Payroll** as `hr.manager@crescent.demo` and
finalize it as `finance.manager@crescent.demo`.

**Phase F demo data:**
- Campuses that teach Grades 9–10 get a third laboratory, because their lab subjects need more lab periods than two rooms can hold.
- One "Purchase request" approval workflow:
  - Who can submit: teachers, class teachers and principals.
  - Steps: Principal review, then Finance approval for amounts of 50,000 or more.

No timetable is seeded. Generate one from **Timetables** as `campus.admin@crescent.demo`.

### Running the tests

```bash
pnpm test                                   # unit tests (shared, validation, api, web)
pnpm --filter @school/api test:integration  # API + real PostgreSQL (uses school_erp_test, reset each run)
pnpm --filter @school/web test:e2e          # Playwright E2E (needs the running stack + seed)
cd services/timetable-solver && .venv/bin/python -m unittest -v   # CP-SAT model tests (Windows: .venv\Scripts\python)
pnpm typecheck && pnpm lint
```

### Mutation, load and accessibility testing (Phase H)
- **Mutation testing:** `pnpm mutation` runs Stryker (vitest runner) on `packages/shared` and `packages/validation`.
  - Reports go to `packages/*/reports/mutation/`.
  - Break thresholds: shared 65, validation 35. Validation ignores static mutants.
  - It runs weekly and on demand in `.github/workflows/mutation.yml`, not in default CI. It takes about 23 min for shared and 10 min for validation.
- **Load testing:**
  - `pnpm load:seed -- --db school_erp_load --students 5000` creates a separate database (its name must end in `_load`). Each step is capped at 50,000 rows.
  - `pnpm load:test -- --base http://localhost:4100 --concurrency 10 --duration 30` prints p50/p95/p99 and the error rate per endpoint, and writes JSON to `load/results/`.
  - Start the API for it with a high `RATE_LIMIT_PER_MINUTE`. Never point it at production.
- **Accessibility:** `apps/web/e2e/accessibility.spec.ts` runs axe (WCAG 2.1 A/AA) on 12 main pages for 6 roles, in light and dark theme. It fails on any serious or critical violation.
- **Measured read performance:** 5,480 students, 59,200 attendance rows and 10,000 vouchers, at concurrency 10 for 30 s on a shared development machine.
  - Overall: p50 525 ms, p95 3.5 s, p99 4.8 s, 0% errors.
  - The slowest endpoint is analytics overview (p50 3.4 s). Its SQL takes under 100 ms; the time goes into application-side aggregation.

## 3. Architecture

### Overview

EduNexus is a **modular monolith**: one NestJS API and one Next.js web app in a pnpm/Turborepo
monorepo, with business rules shared through typed packages. Domains are separated by module so
they can be extracted into services later, without paying microservice costs now.

```
Browser ──► Next.js (apps/web) ──/api/v1/* rewrite──► NestJS (apps/api) ──► PostgreSQL
                │  server components call the API                │
                │  with the user's cookies                       └─ append-only audit log
                └─ @school/ui · @school/validation · @school/shared ◄── shared with the API
```

- The browser only talks to the web origin; `/api/v1/*` is rewritten to the API so session
  cookies stay first-party (`SameSite=Lax`, `HttpOnly`).
- Server components fetch the session (`/auth/me`) server-side, so signed-out users never see the app shell.
- Every request carries the selected campus in `x-campus-id`; the API re-derives what that user may
  see for the specific permission the route needs.

### Request pipeline (API)

1. **Helmet, CORS, JSON body limit (1 MB), request id** (`bootstrap.ts`). The request id and client
   metadata live in `AsyncLocalStorage` (`RequestContext`) for audit logging.
2. **ThrottlerGuard** — global per-IP rate limit plus a stricter limit on credential endpoints.
3. **AccessGuard** (global, deny-by-default):
   - `@Public()` routes skip authentication.
   - Validates the opaque session token (SHA-256 lookup, expiry, idle timeout, user/org status).
   - Enforces CSRF (double-submit cookie + `x-csrf-token`) on every state-changing request.
   - Builds an `AccessContext` from active, non-expired role assignments.
   - `@RequirePermission(key, level)` resolves a **DataScope** `{ organizationId, campusIds, organizationWide }`
     for that permission, narrowed by the selected campus. No decorator → **403**.
4. **ZodValidationPipe** — the same Zod schemas the UI uses; issues are returned per field.
5. Services query **only within the DataScope**; records outside it return **404** (no existence disclosure).
6. **AllExceptionsFilter** — consistent error JSON; Prisma errors become friendly 409/404s; internals are logged, never returned.

### Multi-tenancy & campus isolation

| Rule | Where |
|---|---|
| Every tenant row has `organization_id`; campus rows also have `campus_id` | Prisma schema |
| Org-wide grant ⇒ all active campuses; campus grant ⇒ that campus only | `AccessContext` |
| Campus grants pointing outside the organization are discarded | `AccessContext` constructor |
| Platform permissions are never effective for tenant users | `AccessContext` |
| Writes to organization-level records require an **organization-wide** grant | `CrudEngine.assertWritable`, `level: 'organization'` |
| Lookups are AND-composed (`{ AND: [{ id }, scopeWhere] }`) so scope filters can't be overwritten | services |

The last rule exists because of a real bug that the smoke test caught (a spread `id: { in: … }`
overwrote the requested id). A regression test now covers it.

### RBAC

- **Permission catalog** (`packages/shared/src/permissions.ts`): 40 modules × up to 12 actions
  (`view, create, edit, delete, approve, reject, export, import, print, download, manage, configure`).
  Keys are a compile-time union type, so a typo in a permission is a type error.
- **System roles** (18) are *managed*: their permissions are synced from templates on every boot.
  Tenants clone them into **custom roles** to customise.
- **Assignments** bind a role to a user organization-wide or per campus, optionally with an expiry.
  Revocation keeps history (`revoked_at`, `revoked_by`).
- **Privilege escalation prevention** (`grant-policy.ts`): nobody can grant, define or revoke a
  permission they don't hold at that scope; campus managers can only manage users who live entirely within their campuses.
- See the generated [RBAC permission matrix](#6-rbac-permission-matrix).

### Record-level data scope (Phase B)

Campus grants decide *which campuses* a user reaches. Each role also has a `data_scope` that limits
*which records* inside those campuses:

| Role data scope | Sees | Example roles |
|---|---|---|
| `CAMPUS` | Every record at the campus | Principal, campus admin, registrar |
| `ASSIGNED_SECTIONS` | Students and attendance of sections they teach in the current academic year | Teacher, class teacher |
| `OWN_RECORDS` | Only their own linked student record | Student |

- The broadest scope wins per campus (`CAMPUS` > `ASSIGNED_SECTIONS` > `OWN_RECORDS`).
- `RecordScopeService` resolves teaching assignments and builds the `where` clauses (`studentWhere`, `sectionWhere`, `attendanceWhere`). Records outside the scope return **404**.
- **Writes** (register, transfer, promote, edit) need full `CAMPUS` scope at that campus. Teachers can mark attendance for their sections but can't edit student records.
- Medical data needs the separate sensitive permission `student_medical:view/edit`. Audit entries for medical changes never store the values.

### Assessment rules (Phase C)

**Exam lifecycle:** `DRAFT` → `SCHEDULED` → `PUBLISHED`.

- **Draft:** build the date sheet. Papers are class × subject and must be in that class's curriculum, with dates inside the exam. Scheduling needs at least one paper.
- **Scheduled:** marks entry opens, but only for papers whose date has passed (in the organization's time zone). An exam goes back to draft only while no marks exist.
- **Published:** the results snapshot is frozen. Withdrawing it (with a reason) returns the exam to scheduled. The withdrawn snapshot stays in history.

**Mark sheets:** one per paper × section, moving `DRAFT` → `SUBMITTED` → `APPROVED`.

- **Who enters marks:** teachers can enter marks only for the subjects and sections they teach. Users with full campus scope can enter any sheet.
- **Submitting:** needs a mark or "absent" for every student on the roster. A student is on the roster if enrolled in that section at any time during the exam.
- **Approving or returning:** needs `marks:approve` at the campus. Nobody can approve their own submission, and a second decision gets 409. Returning a sheet requires a note.
- **Reopening:** an approver can reopen an approved sheet, with a note, while the exam is still scheduled.

**Result calculation:** in `@school/shared` `computeStudentResult`, unit-tested.

- **Arithmetic:** exact, in hundredths, so there is no floating-point drift.
- **Percentage:** total obtained ÷ total maximum.
- **Grade:** the band of the exam's grading scale with the highest `minPercent` ≤ the percentage.
- **Pass:** every paper must be passed (absent fails the paper) **and** the percentage must be ≥ the scale's passing percentage.
- **Ranks:** competition ranking ("1, 2, 2, 4") per section and per class, computed only over complete results.
- **Placement:** a student who changed section during the exam is ranked in their latest section.

**Publishing:** needs `results:approve`, and is allowed only when every sheet is approved and no marks are missing.

- One transaction writes an `exam_publications` row plus one `exam_results` row per student, including the per-subject breakdown.
- A database trigger rejects any `UPDATE` on `exam_results`. Corrections go through *withdraw → reopen → re-approve → publish again*, and history is kept.

**Term and annual results** combine 2–10 exams of one campus and academic year by weight (`computeTermResult` in `@school/shared`, unit-tested).

- **Weights** must add up to exactly 100%. Exams and weights can be changed only while the result is a draft.
- **Overall:** the exam percentages weighted, for example 30% × mid-term + 70% × final. Subjects are combined the same way over the exams that included them.
- **Absence** in one paper counts as 0. It doesn't fail the subject by itself, unlike in a single exam.
- **Pass:** every subject must reach its own weighted pass mark **and** the overall must reach the scale's passing percentage.
- **Missing exam** (for example, the student joined later): the remaining weights are scaled up to 100%. The result is marked incomplete and gets no position.
- **Publishing** needs every exam to be published. It stores a fixed snapshot (`term_result_rows`), makes report cards available and notifies families. While it is live, its exams can't be withdrawn; withdraw the term result first.

**Marks from CSV:** on a mark sheet, download the template, fill it in and import it. Students are matched by admission number. If any row has a problem, nothing is filled in. The import only fills the screen; saving and approval work as usual.

**Report cards** are read only from the live published snapshot. A whole section can be printed or saved as one PDF, one card per page. They include attendance from the start of the academic year to the end of the exam, and the grading scale. The page is print-optimized (A4 CSS); "Save as PDF" in the browser's print dialog produces the file. Server-made PDFs are also available (see Report-card PDFs).

**Assignments:** per section and subject in the current academic year.

- **Who sets them:** teachers can set assignments only for subjects they teach. `GET /assignments/options` returns exactly those pairs.
- **Changes:** only the owner, or a user with full campus scope, can change or grade an assignment.
- **Submissions:** each is tracked as `PENDING / SUBMITTED / LATE / GRADED / MISSING`. Marks are allowed only on graded work, up to the maximum.
- **Deleting:** an assignment can't be deleted once anything has been handed in; close it instead.

**Student sign-in accounts:** a user with an `OWN_RECORDS` role and no staff role can be linked to exactly one
student record (`PUT /students/:id/account`, needs full campus scope and `users:edit` at the campus). Students
see only their own quizzes and attempts. There is no separate parent or mobile portal.

**Quizzes:** per section and subject, `DRAFT` → `PUBLISHED` → `CLOSED`.

- **Question bank:** reusable questions per campus, subject and (optionally) class, with a difficulty. Quizzes
  *copy* bank questions, so editing or archiving a bank item never changes a quiz. Removing an item archives it.
- **Question types:** single choice, multiple choice, true/false, short answer. Choice questions are marked
  all-or-nothing. Short answers match an accepted answer after ignoring case, extra spaces and a trailing full
  stop; with no accepted answers (or no match) the teacher can mark them by hand, up to the question's marks.
- **Setting quizzes:** teachers only for subjects they teach (`GET /quizzes/options`). Questions can be added,
  edited, reordered or removed only while the quiz is a draft; a database trigger rejects question changes
  after that. Publishing needs at least one question and a closing time in the future. A published quiz may
  only change its title, instructions, a later closing time, or *more* attempts.
- **Taking a quiz:** the student must currently be enrolled in the quiz's section. One open attempt at a time
  (partial unique index); attempts are limited by `maxAttempts` and the best attempt counts. The deadline is
  computed on the server: the earlier of the closing time and start + time limit, with 30 s grace for network
  delay. Answers autosave; a save after the deadline submits the attempt instead. Expired attempts are
  submitted automatically when next touched, and closing a quiz submits every open attempt.
- **Answer key:** never sent to a student while the quiz is open. After it ends, the key and explanations are
  shown only if the teacher enabled "show answers". Marks per question are shown with the key.
- **Results:** per student (best attempt, attempts used, answers still to be marked) and per question (correct
  rate, average marks). Grading uses the same exact hundredths arithmetic as exam results.

### Finance rules (Phase D)

Money is stored as `DECIMAL(12,2)` and all arithmetic is done in integer cents (`@school/shared` finance helpers),
so totals never drift. Posted money records are never edited or deleted: mistakes are corrected with reversals.

- **Fee heads and structures:** a fee head (tuition, lab, transport, …) has a default frequency. A fee structure
  is one per class per academic year and lists heads with an amount and a frequency: `MONTHLY` heads are billed on
  every voucher, `ANNUAL` heads on the first voucher of the academic year, `ONE_TIME` heads on the student's first
  voucher ever. The structure also sets the due day (1–28) and a flat late fee. A structure cannot be deleted
  once vouchers were issued from it; a head cannot be deleted once used.
- **Concessions:** percentage or fixed amount per voucher, for one head or for all fees, for one academic year.
  Requested with a reason, then approved or rejected by **someone other than the requester**
  (`fee_concessions:approve` / `fee_concessions:reject`). Approved concessions can be revoked with a reason;
  vouchers already issued keep their concession. Concessions apply per line in order (a percentage of the line,
  or a fixed amount up to what is left), and never take a line below zero.
- **Vouchers:** generated per campus for a month (optionally one class or section) with a dry-run preview. One
  live voucher per student per month (partial unique index). Students without a fee structure, already billed,
  or with nothing to bill are skipped and counted. Numbers are `FV-YYYY-00001`, reserved in one block per batch.
  A voucher with no payments can be cancelled with a reason (`fees:delete`); it is kept, marked cancelled,
  and the month can be billed again.
- **Payments:** received against a voucher (`fee_collection:create`); cash, bank transfer, cheque, card or online
  (all but cash need a reference). The payment date cannot be in the future or before the voucher was issued.
  Paying after the due date charges the structure's late fee once. Overpayment is refused. Concurrent payments
  are serialised with a conditional update (second one gets 409). Receipts are `RCT-YYYY-0001`.
- **Reversals:** only with `finance:approve` and a reason. A reversal is a new negative payment linked to the
  original (unique, so a receipt can be reversed only once, and a reversal cannot itself be reversed). The
  voucher's paid amount and status go back accordingly.
- **Accounting:** double-entry journals are posted automatically — voucher batch (Dr Fees receivable and
  Fee concessions, Cr Fee income), late fee (Dr Receivable, Cr Late fee income), payment (Dr Cash or Bank,
  Cr Receivable), and their reversals. System accounts are created on first use (1000 Cash, 1010 Bank,
  1100 Fees receivable, 4000 Fee income, 4090 Late fee income, 5100 Fee concessions, and more for payroll, expenses
  and refunds). If the organization already uses a code, the next free one is taken. Finance staff can add
  accounts and post balanced manual journals (`finance:create`); a manual journal is corrected by a reversing
  journal (`finance:approve`). The database refuses an unbalanced journal at commit (deferred constraint trigger).
- **Expenses:** a bill or purchase against an expense account (`expenses:create`), numbered `EXP-YYYY-0001`. Someone
  other than the requester approves or rejects it (`expenses:approve` / `expenses:reject`). Approval posts the cost on the
  bill date (Dr expense account, Cr 2000 Accounts payable); paying it (`finance:create`) posts Dr Accounts payable,
  Cr Cash or Bank. The requester can withdraw a pending request. An approved or paid expense is corrected by a
  reversal with a reason (`finance:approve`). Salary, concession and refund accounts can't be chosen.
- **Refunds:** requested from a voucher with money paid on it (`fee_refunds:create`), numbered `RFD-YYYY-0001`, with
  the same approval, payment and reversal steps. Requested, approved and paid refunds can never exceed what was paid
  on the voucher (the voucher row is locked while checking), and a payment can't be reversed while its money is being
  refunded. Approval posts Dr 5110 Fee refunds, Cr 2010 Fee refunds payable. The voucher stays paid, so the family
  doesn't owe the amount again. A wrong receipt is reversed, not refunded.
- **Statements:** profit and loss for any period, and a balance sheet as of any date, from posted journals. Income
  minus expenses that haven't been closed yet is its own line in the balance sheet.
- **Year end** (Accounting → Year end): closing through a date moves every campus's income and expenses to
  3900 Surplus of closed years, one journal per campus. It needs `finance:approve` for the whole organization and a past
  date. Nothing can then be posted on or before that date: vouchers, payments, payroll and manual journals are all
  refused (409), because they share one posting service and lock. The latest closing can be reopened with a reason, which
  reverses its journals. Profit and loss leaves closing journals out, so closed years still show their figures.
- **Printing vouchers:** Fee vouchers → Print vouchers opens a month's vouchers (campus, class or section, optionally only
  unpaid), one to a page, up to 500 at a time.
- **Reports:** overview (collected today and this month, outstanding, overdue, collection rate, 30-day chart, by
  method), defaulters (overdue balance per student, oldest due date), collections (by day, method and cashier,
  with reversals), student fee ledger (also a **Fees** tab on the student profile), trial balance and account
  ledgers with running balances. All figures come from live data.
- **Scope:** finance staff work within campuses where they have full campus scope; organization-wide users also
  see organization-level manual journals.

### HR & payroll rules (Phase E)

- **Employees:** one record per staff member, on one campus, with department, designation, employment type and
  joining date. Numbers are `{ORG}-E-YYYY-NNNN` by joining year. An employee can be linked to one sign-in account
  (only by users who can create or edit employees); that link powers self-service. Status changes (suspended,
  resigned, terminated, retired) need a reason, and leaving needs a last working day. An employee with any
  attendance, leave, salary or payslip history cannot be deleted. National ID, date of birth and address are
  kept out of audit entries.
- **Working calendar:** the organization's working weekdays (Monday–Friday by default) minus campus and
  organization holidays. Leave and payroll count working days only.
- **Staff attendance:** one record per employee per day (present, late, half day, absent, on leave) with optional
  check-in/out times. No future dates; past dates need `staff_attendance:edit`. Holidays and non-working days are
  refused. "On leave" needs approved leave that day. Suspended employees, and those not yet joined or already
  left, are refused. A month is locked once its payroll is finalized.
- **Leave:** requested for oneself (`leave:create`) or, by HR, for an employee. A request stays within one
  calendar year, counts working days, and cannot overlap another pending or approved request (checked in the
  service and enforced by a database exclusion constraint). Allowances are per year; pending requests count
  against the balance. Approval or rejection (`leave:approve` / `leave:reject`) is by **someone other than the
  employee or the requester**; rejection needs a note, and approval re-checks the balance. A pending request,
  or an approved one that hasn't started, can be cancelled by the employee, the requester or an approver.
  Unpaid and half-day leave in a locked (finalized) month cannot change.
- **Half days and carry-forward:** half-day leave covers one date and counts 0.5. Paid half-day leave covers a "half
  day" mark; unpaid costs half a day's pay. A leave type can carry unused days into the next year, up to its limit
  (`carryForwardDays`). Nothing is carried from a year before the employee joined or the type was created.
- **Overtime:** recorded per employee and day (`staff_attendance:create`), decided by someone who neither recorded nor
  worked it, and paid with that month's payroll: basic ÷ (working days × hours in a day) × rate × hours. Hours in a day
  (8) and the rate (1.5) are defaults an organization can change under **Payroll → Tax and rates**.
- **Income tax:** HR enters yearly slabs for a date range; ranges can't overlap. When a table covers the month end, tax
  = yearly tax on (basic + taxable allowances, less their share of unpaid days) × 12, divided by 12, plus the extra
  yearly tax caused by overtime. Mid-year joining and tax already paid this year are not considered.
  It replaces deductions marked as income tax; without a table those fixed amounts apply. **No rates ship with the
  system**: confirm them with an accountant.
- **Loans and advances:** requested by HR (`payroll:create`), approved and paid out by someone else (`payroll:approve`).
  Paying out posts Dr 1200 Staff loans and advances / Cr Cash or Bank. Payroll deducts the monthly amount after all
  other deductions, never below zero pay, from the first month chosen until it is repaid. Money can also be paid back
  directly. Only finalized payrolls count as repaid, so reversing one restores the balance.
- **Salaries:** append-only revisions with an effective date, basic salary, allowance/deduction components,
  payment method and bank details. A revision is never edited (database trigger); a new revision replaces it
  from its date. A revision used in a payroll cannot be deleted. Amounts and bank details are never written to
  the audit log, and account numbers are shown masked (`••••4567`) outside the salary history.
- **Payroll:** one live run per campus per month (partial unique index; a reversed run frees the month). HR
  prepares it (`payroll:create`): employees on roll who are not suspended, with the latest salary effective by
  month end. Gross = basic + allowances. Unpaid days = for each working day employed, the larger of unpaid leave
  and absence (absent 1, half day 0.5); joiners and leavers are paid only for the days employed. The unpaid share
  is deducted pro rata over the month's working days, then fixed deductions up to what is left, so net pay is
  never negative. A draft can be recalculated or deleted (`payroll:edit`).
- **Finalize, pay, reverse** need `payroll:approve` and **someone other than the preparer**. Finalizing re-runs
  the calculation and refuses if anything changed since it was prepared (409: recalculate first); it locks the
  payslips and posts Dr 5000 Salaries and wages / Cr 2100 Salaries payable (net) and Cr 2110 Payroll deductions
  payable (amounts withheld), with loan repayments credited to 1200 instead. Paying records the date, method and reference (required except for cash) and posts
  Dr 2100 / Cr Cash or Bank. A finalized, unpaid run can be reversed with a reason: a reversing journal is
  posted, the run is kept as reversed and the month can be prepared again. A paid run cannot be reversed.
- **Payslips:** frozen copies of the employee, salary and lines at calculation time. Payroll staff see payslips in
  their campuses; every employee sees **their own** payslips once a run is finalized (**My leave & pay**).
  Payslips are printable.
- **Scope:** HR and payroll staff work within campuses where they have full campus scope. Teachers
  (assigned-section scope) see only their own leave and payslips.

### Notification rules (Phase G)

- **Events:** student absent, fee voucher issued, payment received, exam scheduled, results published, leave decided,
  admission approved, payroll finalized, approval requested, plus announcements. They are raised only after the business
  change is saved, and a notification problem never undoes it.
- **Who hears:** guardians who receive communication (absence, fees, payments, exams, results), the guardian on an approved
  application, the employee (leave, payslips), holders of the role for the current approval step (never the requester),
  and students who have a sign-in (exams, results). Guardians have no inbox: they are reached by email, SMS or WhatsApp.
  There is no parent portal or app.
- **Settings** (`notifications:configure`, organization-wide): each event's channels can be switched on or off and the
  wording changed with the listed `{{placeholders}}`; unknown placeholders are refused. Changes are audited.
- **Preferences:** signed-in users can turn email, SMS or WhatsApp off per event. The inbox copy always arrives.
- **Announcements** (`notifications:create` at the campus, or organization-wide for the whole organization) go to chosen
  roles and, for one campus, to guardians of its active students. They are sent at once or at a set time and can be
  cancelled while scheduled.
- **Delivery:** messages are queued and sent by the API every `NOTIFICATIONS_DISPATCH_SECONDS`, one per address. Failures
  are retried after 1, 2 and 4 minutes, then marked failed. A channel that isn't set up is marked "Not sent" with the
  reason. Queued and sent messages can't be edited or deleted (database trigger). The delivery log (`notifications:view`)
  hides most of each address.
- **Providers:** email uses the mail settings; SMS and WhatsApp use Twilio when `SMS_PROVIDER` / `WHATSAPP_PROVIDER` is
  `twilio`. No real provider has been tested (see the audit report).

### Library rules (Phase G)

- **Catalogue:** a book belongs to one campus and has numbered copies. Numbers (`LB-YYYY-NNNNN`) are generated, or an
  existing label can be typed in; they are unique in the organization. A book that has been lent can't be deleted.
- **Import from CSV:** up to 2,000 titles at a time, with a number of copies or the numbers already on the books. All rows are
  checked first and nothing is saved if one is wrong. A title and author already in the campus catalogue are skipped.
- **Lending:** one copy to one active student of that campus or one active employee. A borrower can't exceed the limit or
  borrow while holding an overdue book. The database allows one open loan per copy.
- **Rules** (days, limits, renewals, daily fine) are organization-wide and changed with `library:edit`. Defaults: 14 days
  and 3 books for students, 30 days and 5 books for staff, 1 renewal, no fine.
- **Fines:** calendar days past the due date × the daily rate when the book comes back, plus a replacement charge if it is
  lost. A fine is paid (Dr Cash or Bank / Cr 4100 Library fines) or waived with a reason. Unpaid fines aren't in the
  books and don't block lending.

### Transport rules (Phase G)

- **Vehicles** belong to a campus and hold a number of seats. Insurance and fitness dates that have passed or end within
  30 days are flagged. **Routes** have a vehicle and ordered stops, each with times and a monthly fare. Stops and routes
  that students have used can't be deleted.
- **Seats:** one per student at a time (database exclusion constraint). A new seat ends the old one the day before. A
  route can't hold more students than its vehicle; seats starting later count too. The fare is agreed when the seat is
  given, so changing a stop's fare affects only new seats.
- **Billing:** once a monthly fee head is chosen, voucher generation adds the fare for every student with a seat on any day
  of the month, replacing any class-wide amount under the same head. If the seat changed during the month, the latest is
  billed in full. Concessions for that head, or for all fees, apply. The class still needs a fee structure.
- **Driver's list:** a CSV of a route's students by stop with the primary guardian's phone (`transport:export`, audited).

### Inventory rules (Phase G)

- **Stock** is counted per campus. It changes only through movements (received, issued, returned, corrected), which are
  append-only and never take a count below zero. Items at or under their reorder level are flagged.
- **Purchase orders** are requested by one person (`inventory:create`) and approved by another (`inventory:approve`; also a
  database CHECK). Deliveries can come in parts and never exceed what was ordered. An order whose rest won't come is closed.
- **Bills:** a received or closed order can be sent once as an expense request for the value that arrived
  (`inventory:edit` and `expenses:create`). Finance approves and pays it as usual. If it is rejected, withdrawn or reversed,
  it can be sent again. Stock is not valued in the books: purchases are expensed when the bill is approved.
- **Assets** are tagged one by one (`AST-YYYY-NNNN` or your own tag) with place, user, cost and warranty. A disposed
  asset's record is closed. Depreciation is not calculated.

### Document rules (Phase G)

- **Files:** PDF, JPG, PNG, WEBP, DOCX or XLSX up to 10 MB; the content must match the extension. Files are kept in the
  private folder `DOCUMENTS_DIR` under random names and checked against their SHA-256 when read. **Back this folder up together
  with the database.** With more than one API server, it must be a shared disk.
- **Who sees what:** campus documents are visible to everyone with `documents:view` there, teachers included. A student's
  documents need full campus access and `students:view` (`student_medical:view` for medical ones). An employee's need full
  campus access and `employees:edit`.
- **Downloads** need `documents:download`, are always attachments, and are audited. Deleting removes the file for good.
- Files are not scanned for viruses.

### Timetable rules (Phase F)

**Inputs.** A timetable is built from:
- each section's shift (its lesson periods and working days);
- the curriculum (subjects and their weekly lesson count);
- teaching assignments;
- the campus's lab rooms.

**Pre-solve check.** **Check** (`GET /timetables/check`) lists problems before anything is solved.

These errors block generation:
- the campus has no sections;
- a section has no shift, or its shift has no lesson periods;
- a section or subject needs more lessons than the week has;
- a teacher would teach more lessons than there are periods;
- lab lessons need more than the lab rooms can hold.

These warnings don't block generation:
- a subject has no teacher yet;
- a subject has more than one teacher;
- a section has no subjects.

**Solver.** Timetables are solved by Google OR-Tools CP-SAT (`services/timetable-solver/solver.py`). The API runs it as a child process and exchanges JSON over stdin/stdout. **No LLM is involved.**

Hard rules:
- every subject gets exactly its weekly lessons, inside its section's periods;
- a section has at most one lesson per period;
- a teacher never teaches two lessons at overlapping times, even across shifts;
- a subject has no more lessons per day than it needs;
- lab lessons never outnumber the lab rooms at any moment.

Soft goals:
- spread each subject across the week (weight 10);
- keep free periods at the end of the day (weight 1 per position).

Time limit: 5–120 seconds (default 20).

What the API returns when solving fails:

| Situation | Response |
|---|---|
| The rules can't all be met | 422, with the reason |
| No timetable found within the time limit | 422, "try a longer time limit" |
| The solver isn't installed | 503, with the install command |

**Lifecycle.**
- **Drafts.** Generating creates a numbered **draft** (`TT-YYYY-NNNN`) that holds every lesson and its room. Lab lessons get a free lab room.
- **Moving lessons.** Anyone with `timetable:edit` can move a draft lesson to another period. The move is refused if:
  - the section, teacher, lab room or room is already busy then;
  - the period isn't a lesson period of the section's shift;
  - the day isn't one of the shift's working days.
- **Publishing** needs `timetable:approve`. In the same transaction, it archives the campus's previously published timetable for that year. A campus has at most one published timetable per year (partial unique index).
- **Read-only once published.** Database triggers stop anyone changing or deleting published and archived timetables or their lessons.
- **Deleting.** Only drafts can be deleted (`timetable:delete`).
- **My timetable.** Teachers and students see their own lessons from the current year's published timetable.

### Performance analytics rules (Phase F)

**Data.** Everything is computed on request from live data:
- attendance over the last 60 days;
- the current year's published results;
- overdue fee vouchers, but only for viewers who hold `fees:view` at that campus.

Nothing is stored or made up.

**Risk score.** The score is the total points of the factors that apply, capped at 100. Fixed rules decide it (`packages/shared/src/analytics.ts`); no machine-learning model or LLM does. Every row lists its factors, so staff can see why a student is flagged.

| Factor | Rule | Points |
|---|---|---|
| Low attendance / Attendance slipping | below 75% / below 85% | 35 / 15 |
| Attendance dropping | the last 30 days are at least 10 points below the 30 days before | 15 |
| Failed the latest exam | the latest published result is a fail | 30 |
| Far below / Below the section | z-score ≤ −1.5 / ≤ −1 against the section's results in that exam | 20 / 10 |
| Results falling | the trend line across this year's results drops 5 points or more per exam | 15 |
| Fees overdue | the oldest unpaid voucher is at least 30 days overdue (shown only to fee viewers) | 10 |

Risk levels by score:

| Level | Score |
|---|---|
| **High risk** | 50 or more |
| **Needs attention** | 25–49 |
| **On track** | under 25 |

**Access.** Analytics needs `analytics:view` at the campus. The record scope also applies, so teachers see only their own sections.

**Overview.** The page shows:
- each section's students, average, pass rate, attendance and risk counts;
- subject difficulty (average score and pass rate, hardest first);
- the most common warning signs.

Every chart has a table next to it with the same figures.

**AI summary (optional).** It is off unless `ANTHROPIC_API_KEY` is set. When it is on:
- **What is sent.** The API sends Claude (`AI_SUMMARY_MODEL`, default `claude-opus-5-5`) **only totals and averages**:
  - the academic year;
  - student counts by risk level;
  - counts per warning sign;
  - section and subject averages, labelled by section or subject name.
- **What is never sent.** Student names, IDs, admission numbers or individual records.
- **Errors.** Refusals and provider errors return 502 or 503 with a plain message. The key is never logged.

### Dashboards & campus comparison (Phase F)

**Role-aware dashboard.** The dashboard puts together "today" widgets. Each widget appears only when the server confirms the permission, within the campus chosen in the switcher:

| Widget | Needs | Shows |
|---|---|---|
| Attendance today | `student_attendance:view` (campus-wide) | Rate so far, sections marked out of sections with students, absences |
| My day | Teacher with a published timetable or assigned sections | Today's lessons, and each assigned section's register (marked, or a "Mark now" link) |
| Collected today / Overdue fees | `fees:view` | Today's and this month's collections, overdue and outstanding balances |
| Applications waiting | `admissions:view` (campus-wide) | New and under-review applications, ready to admit, waitlisted |
| Staff present today | `staff_attendance:view` (campus-wide) | Present, absent and on leave out of active staff |
| Leave to decide | `leave:approve` | Pending leave requests |
| Payroll | `payroll:view` | Net pay of the latest finalized month, unpaid and draft runs |
| Students to watch | `analytics:view` | High-risk and needs-attention counts |
| Waiting for your approval | signed in | Requests in your approvals inbox |
| Upcoming exams | `exams:view` | Scheduled exams that haven't ended |
| Campus comparison | `analytics:view`, two or more campuses, "All campuses" selected | Key figures per campus |

Teachers (section-level access) never get campus-wide totals.

**Campus comparison** (`/analytics/campuses`) shows campuses side by side for one academic year and a date range. The date range defaults to the start of the year up to today. Every figure comes from live records:

| Figure | Definition |
|---|---|
| Active students | Students on roll now |
| Retention | Students enrolled this year who haven't withdrawn or transferred out |
| Applications / Admitted | Applications for the year and the share admitted |
| Student attendance | Daily attendance in the range (present, late and excused count fully; half days count half) |
| Average result / Pass rate | Published, not withdrawn, results of the year |
| Fees collected | Paid ÷ billed on the year's vouchers, excluding cancelled ones |
| Collections | Payments in the range; reversals subtract |
| Outstanding / Overdue | Unpaid balance on the year's vouchers, and the part past its due date |
| Employees / Staff attendance | Active staff; attendance in the range, with approved leave excluded |
| Payroll (net) | Finalized and paid runs whose month falls in the range |

**Who sees what.**
- Only campuses where the viewer has campus-wide `analytics:view` are compared. Section-limited teachers get an empty comparison.
- Each figure also needs its module's permission at that campus, held campus-wide. Missing figures show as "No access", never as zero.
- Accountants without `analytics:view` get 403.

### Workflow & approval rules (Phase F)

**Definitions** need `workflows:view`, `workflows:create` or `workflows:edit` held organization-wide. A definition has:
- a name and description;
- the roles allowed to submit;
- whether requests carry an amount;
- 1–10 steps. Each step names the role that approves it, and can apply only from a given amount.

Changing the steps creates a new **version**. Versions are immutable (database trigger), and a request in progress keeps the version it started on. Deactivating a definition stops new requests; definitions are never deleted.

**Submitting.**
- Anyone signed in can submit if they hold one of the submitting roles at the chosen campus.
- The amount is required when the workflow uses amounts.
- The steps that apply to that amount are fixed on the request when it is submitted.
- Requests are numbered `AR-YYYY-NNNN`.

**Deciding.**
- The approver must hold the current step's role at the request's campus, plus `approvals:approve` (or `approvals:reject`).
- **Requesters can never approve their own request.**
- Rejecting needs a reason.
- Each approval moves the request on one step; the last one approves the request.
- Simultaneous decisions on the same request: the second gets 409.
- The requester can cancel a request while it is waiting.

**Visibility.**
- A request is visible to its requester, to the approvers of its current step, and to holders of `approvals:view` (the **All requests** tab).
- The history is append-only, and decided requests are final (database triggers).
- Submitting, approving, rejecting, cancelling and every definition change are audited.

### Report designer rules (Phase F)

**Datasets.** Reports use a fixed list of datasets. Each one needs its module's view permission as well as `reports:view`:

| Dataset | Permission needed |
|---|---|
| Students | `students:view` |
| Student attendance (a date range is required) | `student_attendance:view` |
| Fee vouchers | `fees:view` |
| Employees (no salary data) | `employees:view` |
| Exam results | `results:view` |

Every run checks the permission and record scope again. A shared report never shows a colleague more than they may see.

**Building a report.** Users pick columns, filters (campus, section, status, dates and so on), a sort column and an order. A report returns at most 5,000 rows. The screen shows the first 200.

**CSV export.**
- Needs `reports:export`.
- Cells that start with `=`, `+`, `-`, `@`, a tab or a carriage return get a leading apostrophe, so spreadsheets don't run them as formulas.
- Files are UTF-8 with a BOM.
- Every export is audited (action "Exported").

**Excel export** uses the same rules. Numbers are stored as numbers, and text is stored as text, so it never runs as a formula.

**Scheduled reports.** Anyone with `reports:export` can have a saved report emailed to themselves daily, weekly or monthly.
- It is sent only to that person at about 06:00 in the organization's time zone, with the permissions they hold at that moment.
- Saved dates move along: yesterday, the last seven days, or last month.
- A failed email is retried twice, ten minutes apart. A lost permission isn't retried; the schedule shows the reason.
- It needs `MAIL_TRANSPORT=smtp`, and it is off when `NOTIFICATIONS_DISPATCH_SECONDS` is 0.

**Saved reports.**
- A saved report is private unless it is shared with colleagues.
- Only the owner can edit it.
- The owner, or someone with `reports:delete` organization-wide, can delete it.
- Saved reports whose dataset the viewer can't run are hidden from them.

### Period-wise attendance (Phase B)
- A section's attendance can also be recorded per timetable period ("By period" on the Attendance page). Daily attendance stays the source of every attendance figure (percentages, defaulters, dashboards, report cards). Period marks show who missed which lessons.
- Only active LESSON periods of the section's shift can be marked.
  - When a published timetable covers the date, teachers may mark only the periods they teach (or a teacherless lesson whose subject they are assigned). Staff with full campus access may mark any period.
  - Without a published timetable, any teacher of the section may mark its periods.
- The daily-attendance rules apply:
  - no future dates, and holidays are refused;
  - changing a saved past day needs `student_attendance:edit` or an approved correction;
  - one mark per student per period per day (database unique index).
- Period marks do not notify guardians.
- The period report lists each student's daily mark beside their period marks and flags students who were present for the day but missed a lesson.

### Co-scholastic grades (Phase C)
- Co-scholastic areas (e.g. Conduct, Sports) are configured per organization with `exams:configure` at organization level.
  - Each area has its own grade scale of 2–10 grades with descriptors (default A Outstanding … E Needs improvement).
  - Grade codes already given can't be removed. An area that has grades can only be deactivated.
- For each term result, the section's teachers (teaching assignment in the term's year) or staff with full campus access enter a grade per student per active area, then submit.
- `marks:approve` holders at the campus approve or return a sheet. Returning needs a note, and the submitter can't review their own sheet.
- Approved grades can be reopened while the term result is a draft.
- Publishing a term result is refused while any started co-scholastic sheet is not approved.
- Publication snapshots the approved grades into the result rows. After that, sheets and grades are locked, also by database triggers.
- Co-scholastic grades appear on term report cards and in term results as a separate section. They never count towards the percentage, grade or position.

### Report-card PDFs (Phase C)
- `report_cards:download` holders can download server-made PDFs of an exam or term report card, for one student or a whole section.
  - Made with PDFKit, A4, one page per student.
  - Data, scope and 404s are the same as the report-card API.
- Each download is audited as EXPORT (module report_cards).
- The browser print view remains available to everyone with `report_cards:view`.
- Limits:
  - The PDF uses the built-in WinAnsi fonts, so non-Latin text (e.g. Urdu script) prints as "?".
  - The organization logo is not drawn.
  - The print view has both.

### Fee reminders (Phase D)
- `POST /fee-vouchers/reminders` (`fees:edit`) reminds guardians of UNPAID / PARTIALLY_PAID vouchers with a balance above 0. It covers one of two kinds:
  - **past the due date** (`OVERDUE`: due up to yesterday);
  - **due soon** (`DUE_SOON`: due between today and today + `dueWithinDays`, 1–30).
- Only guardians with "receives communication" set and an address on an enabled channel are reached. The event is `FEE_REMINDER`; guardian channels are Email / SMS / WhatsApp, with Email on by default.
- A voucher reminded in the last 3 days is skipped (`fee_vouchers.last_reminder_at`).
- Vouchers are claimed with a conditional update, so two staff sending at the same moment can't double-send.
- `dryRun: true` only counts: vouchers, to send, students, guardians, without contact, recently reminded, balance and channels.
- A real send writes one `REMIND` audit entry (no addresses), and the messages go out after the commit.
- Reminders are sent by hand only; there is no schedule.

### Income account per fee head (Phase D)
- A fee head may name an active INCOME account (not late-fee or library-fine income). If it's left empty, the default Fee income account (4000) is used.
- Voucher generation stores the resolved account on every voucher line and credits income per account.
- Cancelling a voucher debits exactly the same accounts, read from the lines.
- Changing a head's account affects only future vouchers; posted journals are never edited.
- An account that fee heads credit can't be deactivated.
- The database refuses a non-income account or one from another organization.
- Voucher lines from before this change have no stored account, so cancelling them reverses the default Fee income account.

### Online fee payments (Phase D)
- The payment gateway layer doesn't depend on one provider.
  - `PAYMENT_PROVIDER=none` (the default) turns it off, and the UI says online payments aren't set up.
  - `stripe` uses Stripe Checkout through its REST API (no SDK).
- Staff with `fee_collection:create` create a payment link for a voucher's amount payable today (late fee included), valid for 23 hours.
  - An open link with the same amount and more than 10 minutes left is reused. Otherwise the old one is expired at the provider first.
  - At most one open link per voucher.
- A payment is recorded **only** from the provider's signed webhook (`POST /payment-gateway/webhooks/stripe`):
  - the route is public;
  - the signature is HMAC-SHA256 over the raw body, with a 5-minute tolerance;
  - it is idempotent by event id.
- The webhook payment follows the same rules as a counter payment (late fee, overpayment refusal, ledger, audit). Its method is Online, it carries the provider reference, and it is dated on the day it is processed.
- Amount or currency mismatches, and payments for vouchers already paid, are refused. The link is marked REFUSED with a reason and an audit REJECT entry, and the money must be refunded in the provider's dashboard.
- The return page `/payment-complete` only says thanks and records nothing.
- Payment links can't be deleted; webhook events are append-only.
- **The Stripe adapter has been tested only with a mocked Stripe API**, not a real Stripe account. Try it in test mode (`sk_test_…`) first. It supports one Stripe account per deployment.

### Leave encashment (Phase E)
- A leave type can allow encashment (`allowsEncashment`, off by default) only if it is paid and has a yearly allowance.
  - `maxEncashDays` optionally caps the days encashed per employee per year.
  - It can't exceed `daysPerYear`, and turning encashment off clears it.
- HR (`leave:create` with full campus scope) requests an encashment for an employee: whole or half days, plus a reason.
  - It always uses the current organization year's balance.
  - Pending and approved encashments count against the balance, together with leave taken.
  - Carry-forward also subtracts encashed days.
- Approval needs `leave:approve` at the employee's campus; rejection needs `leave:reject` and a reason.
  - The requester and the employee can never decide it (API, plus a database CHECK).
  - Approved days leave the balance at once.
- The next payroll run of the employee's campus (approval month or later) pays it as a separate earning line.
  - The amount is basic salary ÷ the month's working days × days.
  - It is taxable, taxed on top like overtime.
- Once a finalized or paid run has paid it, it is locked (database trigger). Reversing that run makes it due again.
- Only the current year's balance can be encashed, and a leaver only while their last payroll month is open.

### One-off bonuses (Phase E)
- `payroll:create` adds a bonus for an employee and a payroll month (`YYYY-MM`).
  - It needs a positive amount and a reason of 3–120 characters. The reason is shown on the payslip as "Bonus: <reason>".
  - `isTaxable` defaults to true.
  - The employee must be in a campus where you have full scope, not suspended, and employed in that month. The month can be at most a year ahead.
- Draft payroll runs include bonuses as earning lines. Finalizing refuses (409) a draft whose lines no longer match the current encashments or bonuses.
- Taxable bonuses are taxed on top of the monthly estimate:
  - annual tax on (12 × regular taxable pay + one-offs);
  - minus annual tax on regular pay.
- Once that month's payroll is finalized or paid, bonuses can't be added or removed (API 409 and a database trigger).
- Bonuses can't be edited in place. Adding and removing are audited without the amount.

### Biometric / card-reader attendance (Phase E)
- **Clock settings per campus** (`staff_attendance:configure`): start time (HH:mm) and grace minutes (0–240). They are required before devices or imports can be used.
- **Conversion rule:** each punch is stored raw (append-only) with the organization's local date and time. For each employee and working day:
  - The first punch is the check-in. It is PRESENT if it is at or before start time + grace, LATE otherwise. With 08:00 and 10 minutes of grace, 08:10:59 is present and 08:11 is late.
  - The last later punch is the check-out.
  - Half-day leave days become HALF_DAY. Full-day leave days are left alone.
  - Weekly days off, holidays, payroll-locked months and employees not on the roll keep the punch but get no attendance.
  - **Marks made by hand (`source = MANUAL`) are never overwritten.**
- **Devices** are registered per campus by `staff_attendance:configure`.
  - The token (`dvc_…`) is shown once, and only its SHA-256 digest is stored.
  - Revoking a device takes effect at once and can't be undone.
  - Tokens are never logged or audited.
- **Device push:** `POST /api/v1/staff-attendance/devices/punches` with `Authorization: Bearer <token>`.
  - Up to 500 punches per request, each `{ employeeNumber, timestamp }`.
  - Unknown employees, and punches more than 5 minutes in the future, are reported back as rejected.
  - Duplicates are skipped, so devices can safely resend.
  - The rate is limited per device (`DEVICE_RATE_LIMIT_PER_MINUTE`).
- **File import** (`staff_attendance:edit`): CSV of up to 5,000 rows.
  - The dry run is the default.
  - A real import with any bad row saves nothing.
  - Imports are recorded as ImportJobs and audited.
- **No real device has been tested.** Vendor protocols (e.g. ZKTeco ADMS) need a small bridge that calls the push endpoint, and the device user ID must equal the employee number.
- There is one start time per campus: no shift rosters and no overnight shifts.

### Module approvals through workflows (Phase F)
- A workflow can be attached to one module approval point with **Applies to**: purchase orders, expense requests, fee concessions, leave requests, fee refunds, attendance corrections or mark sheets.
  - At most one active workflow per module per organization (409, also a partial unique index).
  - Module workflows can't be submitted from the Approvals page. The module's own create permission decides who submits.
  - Amount-based steps are available for purchase orders (order total), expenses and fee refunds (amount).
- While a workflow applies, submitting the record opens a linked approval request in the same transaction, and the first step's approvers are notified.
  - If no step applies at the record's amount, the module approves as usual.
- While the request waits:
  - the module's own approve/reject endpoint returns 409 ("… Waiting for: <step> (<role>)");
  - its buttons are hidden;
  - the record shows what it is waiting for, with a link to the request.
- Step approvers need the step's role at the campus plus `approvals:approve` / `approvals:reject`.
  - The requester can never approve at any step.
  - For leave, the employee the leave is for can't decide it either.
- The last approval approves the record in the same transaction, with the module's own checks and side effects:
  - purchase orders become receivable;
  - the expense journal is posted;
  - the leave balance and payroll lock are re-checked.
- If a module rule refuses, nothing changes and the request stays at its step.
- A rejection rejects the record with the reason.
- More side effects of the last approval:
  - an approved refund becomes payable (journal Dr fee refunds, Cr refunds payable);
  - an approved attendance correction changes the attendance mark;
  - an approved mark sheet is locked as approved. A rejection returns it for changes with the reason, and submitting it again opens a new approval request.
- Cancelling on either side cancels both (purchase orders, expenses, leave, fee refunds). Fee concessions, attendance corrections and mark sheets can't be withdrawn, so their requests can't be cancelled (409).
- A record has at most one approval request in progress (partial unique index). Earlier decided requests are kept, and the record shows the latest.
- Deactivating a module workflow sends new records back to the module's own approval; requests in progress still finish. Records pending before a workflow was attached keep the module's approval.
- The record a request belongs to is fixed once submitted (guard trigger).
- Payroll is not a workflow module, by design. Finalization is a maker-checker sign-off of a draft that can still be recalculated or deleted, and it has no rejection outcome, so it keeps its own rule (someone other than the preparer finalizes). Requesting `appliesTo: PAYROLL_RUN` gives 400.
- Workflow approvers are chosen by the step's role; the module's own approve permission isn't re-checked for them.

### Timetable: teacher availability and double periods (Phase F)
- Each teacher can have rules at a campus:
  - **Unavailable** periods, never scheduled;
  - **Avoid if possible** and **Preferred** periods, as weighted preferences;
  - part-time limits: most lessons a day and most lessons a week.
- Marks are by time, so they also cover overlapping periods of other shifts.
- A class subject can have **double periods**: two lessons in a row on the same day, never across a break or assembly, on different days. At most half of its weekly periods can be doubles.
- The OR-Tools CP-SAT solver enforces unavailability, limits and doubles as hard rules, and adds penalties for avoided and non-preferred periods. No LLM is involved.
- If no timetable is possible, the generator names the teacher(s) whose availability, or the double periods, caused it. It finds them with assumption literals, a minimal core and a deletion filter.
- Manual moves are refused into a teacher's unavailable periods or past their daily limit. A manual move can split a double period.
- The setup screen is **Timetables → Timetable setup** (`/timetable/setup`, `timetable:configure`). Changes are audited.
- Availability is stored per campus, not per academic year.

### Analytics history and export (Phase F)
- A snapshot of aggregate figures per campus and per section is stored every day after 18:00 organization time, at most once per campus per day. No student names or IDs are stored.
  - Both levels: students, attendance, average score, pass rate and risk-level counts.
  - Campus rows also: fee billed, collected, collection rate and overdue.
- A missed day is not filled in later.
- **Take snapshot now** (`analytics:configure`) replaces today's figures and is audited.
- Snapshots can't be edited, and rows older than yesterday can't be deleted (database trigger).
- **Analytics → Analytics trends** (`/analytics/trends`) shows one line chart per measure, plus a table view.
- **Export** (`analytics:export`) covers Students to watch, Section comparison, Subject difficulty, Analytics trends and Campus comparison, as Excel or CSV.
  - Cells that look like formulas are prefixed with an apostrophe.
  - Exports use the same scope as the screen and are audited as EXPORT.
  - There is no row cap.

### Barcode labels, student loans, depreciation (Phase G)
- **Code 128 labels:** `@school/shared` has a built-in encoder that renders SVG.
  - Library copies and asset tags print on A4 sheets, three across, at most 500 per sheet.
  - Scanners act as a keyboard (the code, then Enter). The library issue/return fields and the asset tag box accept a scan (exact match).
- **Students' own library loans:** students see their open loans, their loan history (latest 100), unpaid fines and the borrowing rules. The page is read-only. The student role gains `library:view` with own-records scope.
- **Asset depreciation (straight-line):** an asset can have an optional useful life (1–1200 months) and a salvage value.
  - A useful life needs a cost and a purchase date, and salvage can't exceed cost.
  - Each month is charged (cost − salvage) ÷ life, in cents.
  - Book value never drops below salvage, and depreciation stops on the disposal date.
  - **Inventory → Depreciation** gives a per-period report with CSV export (`inventory:export`, audited).
  - **Posting to the books** (migration `20270101110000`) is a deliberate action. Each month becomes one journal per campus, dated the month's last day: **Dr 5200 Depreciation** / **Cr 1590 Accumulated depreciation** (a contra-asset). Both are system accounts created on first use. Finance staff post, preview and reverse months from **Accounting → Asset depreciation** with finance permissions only (`finance:view` / `finance:create` / `finance:approve`); they don't need `inventory:view`, which still guards the asset register.
    - The charge per asset uses the same calculation as the register. Assets with nothing to charge are left out.
    - A month can be posted only after it has ended (else 400), and never into closed books (409).
    - A campus has one live run per month (409 on a second post, also enforced by a partial unique index). Posting without a campus covers every campus in scope and skips those already posted.
    - Corrections are by reversal only: the opposite journal, dated on or after the original. After a reversal the month can be posted again.
    - Permissions: preview and post need `finance:create`, reverse needs `finance:approve`, and the runs list needs `finance:view`. All are campus-scoped. Post and reverse are audited.
    - Runs and their per-asset lines are append-only (database triggers).
    - The buttons sit on the Inventory page, so a user needs `inventory:view` as well as the finance permission. Changing an asset after a month is posted doesn't re-post it: reverse, then post again.

### Virus scanning and document storage (Phase G)
- **ClamAV** is off unless `CLAMAV_HOST` is set. Each upload is streamed to clamd (INSTREAM over TCP) after the type and size checks and before it is stored.
  - An infected file is refused (422), never stored, and the refusal is audited.
  - If the scanner can't be reached, times out or errors, the upload is refused (503, fail closed).
- **Storage:** `DOCUMENTS_STORAGE=local` (default) or `s3`, which works with any S3-compatible service (AWS S3, MinIO, Cloudflare R2) through a built-in SigV4 signer.
  - Objects are private (no public URLs). Downloads still go through the API's permission checks, and the SHA-256 checksum is verified on every read.
  - Each document records the backend it was saved to, so changing the setting keeps older files readable.
- Setup: a private bucket, plus an access key limited to `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on that bucket. For MinIO, set `S3_FORCE_PATH_STYLE=true`.
- **Neither has been tested against a real ClamAV or a real bucket.** Tests use a fake clamd and a fake S3 that checks signatures; the signer also passes the AWS SigV4 test vectors.

### Vehicle location tracking (Phase G)
- **Transport → Vehicles → tracking button:** add a device per vehicle (`transport:edit`). The token (`vt_…`) is shown once and stored hashed. Devices can be revoked.
- A device sends `POST /api/v1/transport/locations` with `Authorization: Bearer <token>`: one point, or `{ points: [...] }` with up to 100.
  - Each point: `{ latitude, longitude, recordedAt, speedKmh?, heading?, accuracyM? }`.
  - Responses: bad token → 401, over the per-device limit → 429, accepted → 202.
- Points are append-only and deleted after `VEHICLE_LOCATION_RETENTION_DAYS` by an hourly cleanup.
- Vehicle lists show the last position, its age, and an OpenStreetMap link.
- **Tested only with simulated pushes, not a real GPS device.** The per-device rate limit is kept in memory (per API instance).

### Mandatory two-step sign-in (Phase H)
- An organization admin (`organization:configure`) chooses roles in **Settings → Organization → Two-step sign-in rule**.
- Holders of a chosen role without two-step sign-in can reach only the enrolment endpoints after signing in: `GET /auth/me`, `GET /auth/mfa`, `POST /auth/mfa/setup`, `POST /auth/mfa/enable`, `POST /auth/logout`.
  - Every other route answers 403 with `code: "TWO_STEP_SETUP_REQUIRED"`, and the web app sends them to `/two-step-setup`.
  - The rule applies at once to existing sessions, and again after an admin resets someone's two-step sign-in.
- While a rule applies to them, users can't turn two-step sign-in off. Only active role assignments count.
- An admin can't require it for a role they hold until they have turned it on themselves (409).
- API: `GET/PUT /organization/two-step` with `{ "roleIds": [...] }`. Changes are audited as `TWO_STEP_POLICY_CHANGED`.
- Needs `MFA_ENCRYPTION_KEY`. Without it, the rule can't be switched on (503) and isn't enforced.

### Rate limiting (Phase H)
- `RATE_LIMIT_STORE=memory` (the default) keeps counters per process.
- `RATE_LIMIT_STORE=postgres` shares them across API instances through the UNLOGGED table `rate_limit_counters`:
  - one atomic upsert per request, with a fixed window;
  - expired rows are removed every 60 s;
  - keys are SHA-256 hashes, so no IP addresses are stored.
- If the database is unavailable, the Postgres store fails open (allows the request) and logs an error.
- Staff attendance devices and vehicle trackers share one per-device limiter (`common/device-push.ts`, a rolling one-minute window). It is in memory, per instance.

### Authentication

- Passwords: argon2id (19 MiB memory, t=2). Policy: ≥10 characters and 3 of 4 character classes.
- Sessions: 256-bit random token in an `HttpOnly` cookie; only its SHA-256 is stored. 12 h absolute
  lifetime, 2 h idle timeout, revocable per device or for all devices.
- Lockout: 5 failures ⇒ 15 min lock; generic errors; dummy-hash verification for unknown emails (timing-safe).
- Password reset and invitations use single-use hashed tokens (1 h / 7 days); a reset revokes every session.
- **Two-step sign-in (optional per user):** a 6-digit code from an authenticator app (TOTP, RFC 6238) after the password,
  with 10 one-time recovery codes. Secrets are encrypted with AES-256-GCM under `MFA_ENCRYPTION_KEY`; recovery codes are
  stored as digests. Each code works once, one step (30 s) of clock drift is allowed, and wrong codes count towards the
  lockout. Turning it on signs other devices out. Users who lose their phone and codes can be reset by someone who may
  manage them (`users:manage`), never by themselves. A role can't yet be forced to use it.

### Audit logging

`AuditService.record()` writes inside the same transaction as the change, capturing actor, IP,
request id, before/after snapshots and a field-level diff. Secrets (`password|token|secret|hash|…`)
are redacted at any depth. A PostgreSQL trigger blocks `UPDATE`, `DELETE` and `TRUNCATE` on `audit_logs`.

### Master data engine

`CrudEngine` + `createCrudController()` generate permission-guarded REST endpoints for 13 entities
from declarative definitions (`definitions.ts`) that hold each entity's business rules
(date ordering, terms inside their academic year, periods inside their shift without overlap, single
current year and default grading scale, room/shift ownership by campus, and so on). Referenced records
can't be deleted (FK `RESTRICT` ⇒ friendly 409); they're deactivated instead.

### Frontend

- Design tokens (OKLCH): Midnight Navy and Deep Indigo primary, Electric Violet and Premium Teal
  secondary, Soft Lavender surfaces; light, dark and system themes.
- App shell: collapsible animated sidebar, mobile drawer, campus switcher, Ctrl/⌘+K command palette
  (deterministic ranking), breadcrumbs, user menu, skip link.
- `DataTable`: server-side search, sort, pagination, column visibility (TanStack Table v9).
- Forms: React Hook Form + the shared Zod schemas; server validation issues map onto fields.
- Navigation only shows modules the user holds permissions for. This is cosmetic; the API enforces everything.

### Key decisions (ADR summary)

| # | Decision | Reason |
|---|---|---|
| 1 | TypeScript **6.0** (not 7.0) | typescript-eslint supports `<6.1`; TS 7's native compiler would break linting |
| 2 | Prisma **7.10** (not 8.0 RC) | `latest` npm tag pointed at a release candidate |
| 3 | Own Zod pipe instead of `nestjs-zod` | `nestjs-zod` doesn't support NestJS 12 yet; Zod 4 has native JSON Schema output for OpenAPI |
| 4 | Opaque DB sessions instead of JWT | Instant revocation, "log out all devices", session listing |
| 5 | embedded-postgres for local dev | Docker/PostgreSQL weren't installed; real PG 18 binaries, no admin rights needed |
| 6 | UTF-8 cluster (`--encoding=UTF8 --locale=C`) | Windows defaulted to WIN1252, which can't store Urdu/Arabic names |
| 7 | Managed system roles + clone-to-customise | Lets new modules' permissions reach existing tenants safely |
| 8 | Explicit scope in every query (no "magic" Prisma middleware) | Auditable; integration tests prove isolation |
| 9 | UUIDv7 primary keys | Non-enumerable, time-ordered and index-friendly |
| 10 | Published results are an immutable snapshot (DB trigger), not a view | Report cards must not change when marks, enrollments or grading scales change later; corrections are explicit and audited |
| 11 | Report-card PDFs with PDFKit, plus the print view | PDFKit is pure JavaScript (no native code, no browser download). Headless Chromium would add ~170 MB per server and a process per request for a fixed A4 layout. The browser print view stays for non-Latin text and the logo |
| 12 | Timetables solved by OR-Tools CP-SAT in a Python child process | Exact constraint solving that can prove when no timetable exists, and the requirements forbid an LLM solver. JSON over stdio keeps the API in TypeScript and the solver replaceable |
| 13 | Risk levels from fixed, explainable rules | Staff need to see why a student is flagged; there is no training data and no black box |
| 14 | AI summaries are opt-in, send only totals and averages, and use the official Anthropic SDK | No personal data leaves the system; without credentials the feature is simply off, never faked |
| 15 | Report designer over fixed datasets, not free-form SQL | Every column and filter goes through the permission and scope checks; no SQL-injection surface |

## 4. Database (ERD)

Source of truth: [`apps/api/prisma/schema.prisma`](apps/api/prisma/schema.prisma) and
[`migrations/`](apps/api/prisma/migrations). 72 tables (26 in Phase A, 13 in Phase B, 13 in Phase C, 10 in Phase D, 10 in Phase E); all primary keys are UUIDv7.

```mermaid
erDiagram
  ORGANIZATIONS ||--|| SCHOOL_SETTINGS : has
  ORGANIZATIONS ||--o{ CAMPUSES : has
  ORGANIZATIONS ||--o{ USERS : employs
  ORGANIZATIONS ||--o{ ROLES : defines
  ORGANIZATIONS ||--o{ AUDIT_LOGS : records

  USERS ||--o{ SESSIONS : "signs in"
  USERS ||--o{ USER_TOKENS : "reset / invite"
  USERS ||--o{ LOGIN_ATTEMPTS : history
  USERS ||--o{ USER_ROLES : holds
  ROLES ||--o{ USER_ROLES : "assigned via"
  CAMPUSES ||--o{ USER_ROLES : "scopes (nullable = org-wide)"
  ROLES ||--o{ ROLE_PERMISSIONS : grants
  PERMISSIONS ||--o{ ROLE_PERMISSIONS : "granted in"

  ORGANIZATIONS ||--o{ ACADEMIC_YEARS : plans
  ACADEMIC_YEARS ||--o{ ACADEMIC_SESSIONS : "divided into"
  CAMPUSES ||--o{ CLASSES : offers
  CLASSES ||--o{ SECTIONS : "split into"
  CAMPUSES ||--o{ SHIFTS : runs
  SHIFTS ||--o{ PERIOD_DEFINITIONS : contains
  CAMPUSES ||--o{ ROOMS : owns
  ROOMS |o--o{ SECTIONS : "home room"
  SHIFTS |o--o{ SECTIONS : schedules
  LOOKUPS |o--o{ ROOMS : categorises
  ORGANIZATIONS ||--o{ DEPARTMENTS : has
  DEPARTMENTS |o--o{ SUBJECTS : owns
  DEPARTMENTS |o--o{ DESIGNATIONS : owns
  ORGANIZATIONS ||--o{ SUBJECTS : catalogs
  ORGANIZATIONS ||--o{ GRADING_SCALES : uses
  GRADING_SCALES ||--o{ GRADE_BANDS : contains
  ORGANIZATIONS ||--o{ HOLIDAYS : observes
  CAMPUSES |o--o{ HOLIDAYS : "campus-specific"
  ORGANIZATIONS ||--o{ LOOKUPS : configures

  ORGANIZATIONS { uuid id PK; varchar slug UK; enum status; json address; char currency }
  CAMPUSES { uuid id PK; uuid organization_id FK; varchar code; enum status; uuid principal_user_id FK }
  USERS { uuid id PK; uuid organization_id FK "null = platform"; varchar email UK; varchar password_hash; enum status; int failed_login_count; timestamptz locked_until }
  SESSIONS { uuid id PK; uuid user_id FK; char token_hash UK; timestamptz expires_at; timestamptz revoked_at }
  ROLES { uuid id PK; uuid organization_id FK; varchar system_key; bool is_system; enum default_scope }
  USER_ROLES { uuid id PK; uuid user_id FK; uuid role_id FK; uuid campus_id FK; timestamptz expires_at; timestamptz revoked_at }
  PERMISSIONS { varchar key PK; varchar module; varchar action }
  AUDIT_LOGS { uuid id PK; uuid organization_id; uuid campus_id; uuid actor_user_id; varchar action; varchar entity_type; json before; json after; json changes }
  ACADEMIC_YEARS { uuid id PK; varchar code; date start_date; date end_date; bool is_current }
  CLASSES { uuid id PK; uuid campus_id FK; varchar code; int grade_level }
  SECTIONS { uuid id PK; uuid class_id FK; uuid campus_id FK; int capacity }
  GRADE_BANDS { uuid id PK; varchar grade; decimal min_percent; decimal max_percent; decimal grade_point }
```

### Integrity rules added in raw SQL (migration `init`)

| Rule | Purpose |
|---|---|
| Trigger `audit_logs_block_mutation` on UPDATE / DELETE / TRUNCATE | Audit log is append-only |
| Partial unique index `academic_years_one_current_per_org` | One current academic year per organization |
| Partial unique index `grading_scales_one_default_per_org` | One default grading scale |
| Partial unique index `roles_platform_name_unique` | Unique names for platform roles (NULL org) |
| Partial unique index `user_roles_active_unique` | No duplicate active assignment per role and scope |
| CHECK constraints | Date ranges, `HH:mm` format and order, positive capacities, 0–100 percentages, platform-or-tenant users |

Unique business keys: `(organization_id, code)` for years, subjects, departments and designations;
`(campus_id, code)` for classes, shifts and rooms; `(class_id, code)` for sections;
`(organization_id, type, code)` for lookups. Percentages use `DECIMAL(5,2)`.

### Phase B tables (migration `phase_b_students_academics`)

```mermaid
erDiagram
  CAMPUSES ||--o{ STUDENTS : enrolls
  STUDENTS ||--o{ STUDENT_GUARDIANS : "linked to"
  GUARDIANS ||--o{ STUDENT_GUARDIANS : "cares for"
  STUDENTS ||--o| STUDENT_MEDICAL : "sensitive"
  STUDENTS ||--o{ ENROLLMENTS : "history"
  SECTIONS ||--o{ ENROLLMENTS : contains
  ACADEMIC_YEARS ||--o{ ENROLLMENTS : "per year"
  CLASSES ||--o{ CLASS_SUBJECTS : curriculum
  SUBJECTS ||--o{ CLASS_SUBJECTS : "taught in"
  SECTIONS ||--o{ TEACHING_ASSIGNMENTS : staffed
  USERS ||--o{ TEACHING_ASSIGNMENTS : teaches
  CAMPUSES ||--o{ ADMISSION_ENQUIRIES : receives
  ADMISSION_ENQUIRIES |o--o{ ADMISSION_APPLICATIONS : "converted to"
  ADMISSION_APPLICATIONS |o--o| STUDENTS : "admitted as"
  STUDENTS ||--o{ STUDENT_ATTENDANCE : marked
  STUDENT_ATTENDANCE ||--o{ ATTENDANCE_CORRECTIONS : "corrected by"
  ORGANIZATIONS ||--o{ SEQUENCES : numbers
  ORGANIZATIONS ||--o{ IMPORT_JOBS : imports

  STUDENTS { uuid id PK; varchar admission_number UK; enum status; date date_of_birth; date admission_date; uuid user_id FK }
  ENROLLMENTS { uuid id PK; uuid student_id FK; uuid section_id FK; enum status; int roll_number; date start_date; date end_date; varchar end_reason }
  STUDENT_ATTENDANCE { uuid id PK; uuid student_id FK; uuid section_id FK; date date; enum status; uuid marked_by_id FK }
  ADMISSION_APPLICATIONS { uuid id PK; varchar application_number UK; enum status; json guardian; uuid student_id FK }
  SEQUENCES { uuid organization_id PK; varchar key PK; int value }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `enrollments_one_active_per_student` (partial unique) | At most one ACTIVE enrollment; history rows are closed, never overwritten |
| `student_attendance_daily_unique` / `_period_unique` | No duplicate attendance per student per date (or period) |
| `attendance_corrections_one_pending` | One pending correction per attendance record |
| `teaching_assignments_one_class_teacher` / `_unique` | One class teacher per section and year; no duplicate assignment |
| `student_guardians_one_primary` | One primary guardian per student |
| CHECK constraints | Enrollment date range, positive roll numbers, DOB before admission, 0–60 periods/week, non-negative sequences, consistent import counts |

Admission (`PREFIX-YEAR-0001`) and application (`APP-YEAR-0001`) numbers come from the `sequences`
table via `INSERT … ON CONFLICT … RETURNING`, which is atomic under concurrency.

### Phase C tables (migration `phase_c_assessment`)

```mermaid
erDiagram
  EXAMS ||--o{ EXAM_PAPERS : "date sheet"
  GRADING_SCALES ||--o{ EXAMS : grades
  ACADEMIC_YEARS ||--o{ EXAMS : "held in"
  EXAM_PAPERS ||--o{ MARK_SHEETS : "per section"
  EXAM_PAPERS ||--o{ MARKS : scores
  STUDENTS ||--o{ MARKS : earns
  EXAMS ||--o{ EXAM_PUBLICATIONS : "published as"
  EXAM_PUBLICATIONS ||--o{ EXAM_RESULTS : snapshot
  STUDENTS ||--o{ EXAM_RESULTS : receives
  SECTIONS ||--o{ ASSIGNMENTS : "set for"
  ASSIGNMENTS ||--o{ ASSIGNMENT_SUBMISSIONS : tracks
  STUDENTS ||--o{ ASSIGNMENT_SUBMISSIONS : "hands in"

  EXAMS { uuid id PK; uuid campus_id FK; enum type; enum status; date start_date; date end_date; uuid grading_scale_id FK }
  EXAM_PAPERS { uuid id PK; uuid exam_id FK; uuid class_id FK; uuid subject_id FK; date paper_date; decimal max_marks; decimal pass_marks }
  MARK_SHEETS { uuid id PK; uuid paper_id FK; uuid section_id FK; enum status; uuid submitted_by_id FK; uuid reviewed_by_id FK; text review_note }
  MARKS { uuid id PK; uuid paper_id FK; uuid student_id FK; decimal marks_obtained; bool is_absent }
  EXAM_PUBLICATIONS { uuid id PK; uuid exam_id FK; timestamptz published_at; timestamptz withdrawn_at; text withdraw_reason }
  EXAM_RESULTS { uuid id PK; uuid publication_id FK; uuid student_id FK; decimal percentage; varchar grade; bool is_pass; int section_rank; int class_rank; json subjects }
  ASSIGNMENTS { uuid id PK; uuid section_id FK; uuid subject_id FK; date due_date; decimal max_marks; enum status; uuid created_by_id FK }
  ASSIGNMENT_SUBMISSIONS { uuid id PK; uuid assignment_id FK; uuid student_id FK; enum status; date submitted_on; decimal marks }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `exam_publications_one_live_per_exam` (partial unique, `withdrawn_at IS NULL`) | At most one live publication per exam; withdrawn ones stay as history |
| Trigger `exam_results_immutable` | `UPDATE` on published results is rejected by the database |
| Unique keys | One paper per exam × class × subject; one sheet per paper × section; one mark per paper × student; one result per publication × student; one submission per assignment × student |
| CHECK constraints | Exam and assignment date ranges; `0 < pass ≤ max` marks; `HH:MM` start time; duration 1–600 min; a mark is *either* absent *or* a score; result percentage 0–100 and positive ranks; positive assignment maximum; non-negative submission marks |

**Term results** (migration `term_results`): `term_results`, `term_result_exams` (exam and weight), `term_result_publications` (one live per
result) and `term_result_rows` (immutable by trigger). A second trigger refuses changes to the exams of a published result.

### Phase C quiz tables (migration `phase_c_quizzes`)

```mermaid
erDiagram
  SUBJECTS ||--o{ QUESTION_BANK_ITEMS : "bank for"
  SECTIONS ||--o{ QUIZZES : "set for"
  QUIZZES ||--o{ QUIZ_QUESTIONS : contains
  QUESTION_BANK_ITEMS |o--o{ QUIZ_QUESTIONS : "copied from"
  QUIZZES ||--o{ QUIZ_ATTEMPTS : "attempted in"
  STUDENTS ||--o{ QUIZ_ATTEMPTS : takes
  QUIZ_ATTEMPTS ||--o{ QUIZ_ANSWERS : records

  QUESTION_BANK_ITEMS { uuid id PK; uuid campus_id FK; uuid subject_id FK; uuid class_id FK; enum type; enum difficulty; json options; text[] correct_option_ids; text[] accepted_answers; decimal marks; bool is_active }
  QUIZZES { uuid id PK; uuid section_id FK; uuid subject_id FK; enum status; timestamptz opens_at; timestamptz closes_at; int time_limit_minutes; int max_attempts; bool shuffle_questions; bool show_answers }
  QUIZ_QUESTIONS { uuid id PK; uuid quiz_id FK; int position; enum type; json options; decimal marks; uuid source_item_id FK }
  QUIZ_ATTEMPTS { uuid id PK; uuid quiz_id FK; uuid student_id FK; int attempt_number; enum status; uuid[] question_order; timestamptz deadline_at; decimal score; decimal max_score; int pending_review; bool auto_submitted }
  QUIZ_ANSWERS { uuid id PK; uuid attempt_id FK; uuid question_id FK; text[] selected_option_ids; text text_answer; bool is_correct; decimal marks_awarded; uuid graded_by_id FK }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `quiz_attempts_one_open` (partial unique, `status = 'IN_PROGRESS'`) | One open attempt per student per quiz, even under concurrent starts |
| Trigger `quiz_questions_frozen` | Inserting, changing or deleting questions of a non-draft quiz is rejected by the database |
| `quiz_attempts_state` CHECK | A submitted attempt always has a submission time and a score; an open one has neither |
| Unique keys | One attempt number per quiz × student; one answer per attempt × question |
| CHECK constraints | Closing after opening; time limit 1–600 min; 1–10 attempts; positive question marks; score within 0…maximum; non-negative awarded marks |

### Phase D finance tables (migration `phase_d_finance`)

```mermaid
erDiagram
  FEE_HEADS ||--o{ FEE_STRUCTURE_ITEMS : "priced in"
  FEE_STRUCTURES ||--o{ FEE_STRUCTURE_ITEMS : lists
  SCHOOL_CLASSES ||--o{ FEE_STRUCTURES : "billed by"
  STUDENTS ||--o{ STUDENT_CONCESSIONS : receives
  STUDENTS ||--o{ FEE_VOUCHERS : "billed on"
  FEE_VOUCHERS ||--o{ FEE_VOUCHER_LINES : itemises
  FEE_VOUCHERS ||--o{ FEE_PAYMENTS : "paid by"
  FEE_PAYMENTS |o--o| FEE_PAYMENTS : "reversed by"
  LEDGER_ACCOUNTS ||--o{ JOURNAL_LINES : "posted to"
  JOURNAL_ENTRIES ||--o{ JOURNAL_LINES : contains
  JOURNAL_ENTRIES |o--o| JOURNAL_ENTRIES : "reversed by"

  FEE_HEADS { uuid id PK; uuid organization_id FK; string code; string name; enum default_frequency; bool is_active }
  FEE_STRUCTURES { uuid id PK; uuid campus_id FK; uuid academic_year_id FK; uuid class_id FK; int due_day; decimal late_fee }
  FEE_STRUCTURE_ITEMS { uuid id PK; uuid structure_id FK; uuid fee_head_id FK; decimal amount; enum frequency }
  STUDENT_CONCESSIONS { uuid id PK; uuid student_id FK; uuid academic_year_id FK; uuid fee_head_id FK; enum type; decimal value; enum status; uuid requested_by_id FK; uuid decided_by_id FK }
  FEE_VOUCHERS { uuid id PK; string number; uuid student_id FK; string period; date issue_date; date due_date; decimal gross_amount; decimal concession_amount; decimal net_amount; decimal fine_amount; decimal paid_amount; enum status }
  FEE_VOUCHER_LINES { uuid id PK; uuid voucher_id FK; uuid fee_head_id FK; decimal amount; decimal concession; decimal net }
  FEE_PAYMENTS { uuid id PK; string receipt_number; uuid voucher_id FK; decimal amount; enum method; date paid_on; uuid reversal_of_id FK; uuid received_by_id FK }
  LEDGER_ACCOUNTS { uuid id PK; uuid organization_id FK; string code; enum type; string system_key; bool is_active }
  JOURNAL_ENTRIES { uuid id PK; string number; uuid campus_id FK; date entry_date; enum source; uuid source_id; uuid reversal_of_id FK }
  JOURNAL_LINES { uuid id PK; uuid entry_id FK; uuid account_id FK; decimal debit; decimal credit }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `fee_vouchers_one_live_per_period` (partial unique, `status <> 'CANCELLED'`) | One live voucher per student per month, even under concurrent generation |
| Trigger `finance_immutable` | `UPDATE`/`DELETE` on payments, journal entries, journal lines and voucher lines is rejected; `TRUNCATE` too on payments and journal lines |
| Trigger `fee_vouchers_no_delete` | Vouchers are cancelled, never deleted |
| Deferred constraint triggers `journal_lines_balanced`, `journal_entries_have_lines` | At commit, every journal has lines and total debits equal total credits |
| Voucher CHECKs | `net = gross − concession`; `0 ≤ paid ≤ net + fine`; due date not before issue date; only unpaid vouchers can be cancelled, and they carry who, when and why |
| Payment CHECK | An original payment is positive; a reversal is negative, links to the original and has a reason |
| Other CHECKs | Due day 1–28; non-negative late fee; positive item amounts; percentage concessions ≤ 100; decided concessions carry the decider; each journal line is either a debit or a credit |
| Unique keys | One structure per class × academic year; one reversal per payment and per journal; voucher, receipt and journal numbers unique per organization |

**Expenses and refunds** (migration `expenses_refunds`): tables `expenses` and `fee_refunds` with one shared status, `PayoutStatus`.
CHECKs require a positive amount, a decider other than the requester, and complete payment and reversal details for each status.
Trigger `payout_guard` allows only forward status changes, keeps the requested details, decision and payment fixed, and refuses deletion.

### Phase E HR & payroll tables (migrations `phase_e_hr_payroll`, `phase_e_payroll_journals`)

```mermaid
erDiagram
  USERS |o--o| EMPLOYEES : "signs in as"
  CAMPUSES ||--o{ EMPLOYEES : employs
  EMPLOYEES ||--o{ STAFF_ATTENDANCE : "marked in"
  EMPLOYEES ||--o{ LEAVE_REQUESTS : requests
  LEAVE_TYPES ||--o{ LEAVE_REQUESTS : "of type"
  EMPLOYEES ||--o{ EMPLOYEE_SALARIES : "paid by"
  EMPLOYEE_SALARIES ||--o{ EMPLOYEE_SALARY_ITEMS : lists
  PAY_COMPONENTS ||--o{ EMPLOYEE_SALARY_ITEMS : "priced in"
  PAYROLL_RUNS ||--o{ PAYSLIPS : contains
  EMPLOYEES ||--o{ PAYSLIPS : receives
  EMPLOYEE_SALARIES ||--o{ PAYSLIPS : "calculated from"
  PAYSLIPS ||--o{ PAYSLIP_LINES : itemises

  EMPLOYEES { uuid id PK; uuid campus_id FK; uuid user_id FK; string employee_number; enum employment_type; enum status; date join_date; date left_on }
  STAFF_ATTENDANCE { uuid id PK; uuid employee_id FK; date date; enum status; string check_in; string check_out; uuid marked_by_id FK }
  LEAVE_TYPES { uuid id PK; uuid organization_id FK; string code; int days_per_year; bool is_paid }
  LEAVE_REQUESTS { uuid id PK; uuid employee_id FK; uuid leave_type_id FK; date start_date; date end_date; decimal days; enum status; uuid requested_by_id FK; uuid decided_by_id FK }
  PAY_COMPONENTS { uuid id PK; uuid organization_id FK; string code; enum type; int sort_order }
  EMPLOYEE_SALARIES { uuid id PK; uuid employee_id FK; date effective_from; decimal basic_salary; enum payment_method; string account_number }
  EMPLOYEE_SALARY_ITEMS { uuid id PK; uuid salary_id FK; uuid component_id FK; decimal amount }
  PAYROLL_RUNS { uuid id PK; uuid campus_id FK; string number; string period; enum status; decimal gross_total; decimal net_total; uuid created_by_id FK; uuid finalized_by_id FK }
  PAYSLIPS { uuid id PK; uuid run_id FK; uuid employee_id FK; uuid salary_id FK; decimal payable_days; decimal unpaid_days; decimal gross_pay; decimal net_pay }
  PAYSLIP_LINES { uuid id PK; uuid payslip_id FK; string name; enum type; decimal amount }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| Exclusion constraint `leave_requests_no_overlap` (`btree_gist`, pending/approved only) | No overlapping live leave for an employee, even under concurrent requests |
| Trigger `salary_history_append_only` | Salary revisions and their items are never updated |
| `payroll_runs_one_live_per_period` (partial unique, `status <> 'REVERSED'`) | One live payroll per campus per month |
| Trigger `payroll_runs_guard` | Only drafts can be deleted; after the draft stage the only changes are finalized → paid or reversed, with figures untouched; paid and reversed runs are immutable |
| Triggers `payslips_frozen`, `payslip_lines_frozen` | Payslips and lines are written or removed only while the run is a draft, and never updated |
| CHECKs | Leaving needs a date on or after joining; birth date before joining; check-out after check-in; leave within one year with positive days, and a decider once decided; positive salary amounts; payroll totals add up and lifecycle fields match the status; payslip amounts non-negative |
| Unique keys | One user per employee; one attendance record per employee per day; one salary revision per employee per date; one payslip per employee per run; employee and payroll numbers unique per organization |

### HR and payroll extras (migration `hr_payroll_extras`)

New tables: `payroll_settings`, `income_tax_tables`, `overtime_entries`, `staff_loans`, `staff_loan_repayments`. New
columns: `leave_types.carry_forward_days`, `leave_requests.is_half_day`, `pay_components.is_taxable` / `is_income_tax`.

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `overtime_entries_one_live_per_day` (partial unique) | One pending or approved overtime entry per employee and day |
| Exclusion constraint `income_tax_tables_no_overlap` | Only one tax table applies on a date |
| Triggers `staff_loans_guard`, `staff_loan_repayments_guard` | Loan terms are fixed once requested; repayments of finalized payrolls can't be removed |

### Library tables (migration `library`)

`library_settings`, `library_books`, `library_copies`, `library_loans`. Partial unique index
`library_loans_one_open_per_copy`; CHECKs for exactly one borrower, date order, and fine status matching its amount and payment.

### Transport tables (migration `transport`)

`transport_settings`, `transport_vehicles`, `transport_routes`, `transport_stops`, `transport_allocations`. Exclusion constraint
`transport_allocations_no_overlap` allows one seat per student at a time.

### Inventory tables (migration `inventory`)

`suppliers`, `stock_items`, `stock_movements` (append-only trigger), `purchase_orders`, `purchase_order_lines`, `assets`. CHECKs keep
stock at or above zero, receipts within the order, and the approver different from the requester.

### Documents table (migration `documents`)

`documents` holds the description, checksum and storage key; the bytes are on disk. CHECKs: about a student or an employee,
not both; medical documents only for students.

### Closing and report schedule tables (migration `closing_and_report_schedules`)

`book_closings` (one open closing per organization and date; a reopened one keeps who, when and why) and `report_schedules`
(one per person and report; the day must fit the frequency).

### Phase F tables (migrations `phase_f_timetable`, `phase_f_workflows`, `phase_f_reports`)

```mermaid
erDiagram
  CAMPUSES ||--o{ TIMETABLES : has
  ACADEMIC_YEARS ||--o{ TIMETABLES : "for"
  TIMETABLES ||--o{ TIMETABLE_ENTRIES : contains
  SECTIONS ||--o{ TIMETABLE_ENTRIES : attends
  SUBJECTS ||--o{ TIMETABLE_ENTRIES : teaches
  PERIOD_DEFINITIONS ||--o{ TIMETABLE_ENTRIES : "held in period"
  ROOMS |o--o{ TIMETABLE_ENTRIES : "held in room"
  USERS |o--o{ TIMETABLE_ENTRIES : "taught by"
  WORKFLOW_DEFINITIONS ||--o{ WORKFLOW_VERSIONS : versions
  WORKFLOW_DEFINITIONS ||--o{ APPROVAL_REQUESTS : "of type"
  WORKFLOW_VERSIONS ||--o{ APPROVAL_REQUESTS : "follows"
  CAMPUSES ||--o{ APPROVAL_REQUESTS : "raised at"
  APPROVAL_REQUESTS ||--o{ APPROVAL_ACTIONS : history
  USERS ||--o{ REPORT_DEFINITIONS : owns

  TIMETABLES { uuid id PK; uuid campus_id FK; uuid academic_year_id FK; string number; enum status; string solver_status; int objective; int solve_ms; int lesson_count; json warnings; uuid published_by_id FK }
  TIMETABLE_ENTRIES { uuid id PK; uuid timetable_id FK; uuid section_id FK; uuid subject_id FK; uuid teacher_id FK; uuid room_id FK; uuid period_id FK; enum weekday }
  WORKFLOW_DEFINITIONS { uuid id PK; uuid organization_id FK; string name; uuid_array requester_role_ids; bool uses_amount; bool is_active; int current_version }
  WORKFLOW_VERSIONS { uuid id PK; uuid definition_id FK; int version; json steps }
  APPROVAL_REQUESTS { uuid id PK; uuid campus_id FK; string number; uuid version_id FK; string title; decimal amount; json steps; int current_step; enum status; uuid requested_by_id FK; timestamp decided_at }
  APPROVAL_ACTIONS { uuid id PK; uuid request_id FK; int step_index; enum action; uuid actor_id FK; string note }
  REPORT_DEFINITIONS { uuid id PK; uuid organization_id FK; uuid created_by_id FK; string name; string dataset; string_array columns; json filters; string sort_by; bool is_shared }
```

| Integrity rule (hand-written SQL) | Purpose |
|---|---|
| `timetables_one_published` (partial unique, `status = 'PUBLISHED'`) | At most one published timetable per campus and academic year |
| Trigger `timetables_guard` | Only drafts can be deleted. A published timetable can only be archived, and archived ones are read-only |
| Trigger `timetable_entries_frozen` | Lessons change only while their timetable is a draft |
| Trigger `workflow_versions_immutable` | Workflow versions are never updated or deleted |
| Trigger `approval_requests_guard` | Requests are never deleted. Decided requests are final, identity fields never change and steps never go backwards |
| Trigger `approval_actions_append_only` | Approval history is never edited or removed |
| `report_definitions_shape` CHECK | A saved report uses one of the five known datasets, has 1–30 columns, stores filters as an object and sorts `asc` or `desc` |
| Other CHECKs | Timetable lifecycle fields match the status. Workflow version ≥ 1 with 1–10 steps. Request amount ≥ 0, current step within the chain, decision time set exactly when decided, and an approved request has passed every step |
| Unique keys | One lesson per section, weekday and period in a timetable. Timetable and request numbers are unique per organization. Workflow names are unique per organization; report names are unique per owner |

### Completion tables (migrations `20261227100000` … `20261227160000`)
- **Fee reminders and income accounts**
  - `fee_vouchers.last_reminder_at`: when guardians were last reminded (3-day cooldown). Partial index `fee_vouchers_reminders_idx`.
  - `fee_heads.income_account_id` (nullable, meaning the default Fee income) and `fee_voucher_lines.income_account_id` (the account actually credited) reference `ledger_accounts`. Triggers require an INCOME account of the same organization.
- **Online payments**
  - `payment_links`: provider session id (unique per provider), amount > 0, ISO currency, and status OPEN/PAID/EXPIRED/CANCELLED/FAILED/REFUSED.
  - `payment_id` is set if and only if the link is PAID; FAILED and REFUSED need a `failure_reason`.
  - One OPEN link per voucher. Rows can't be deleted.
  - `payment_webhook_events`: provider + event id (unique) and an outcome of RECORDED/REFUSED/UPDATED/IGNORED. Append-only.
- **Leave encashment and bonuses**
  - `leave_types.allows_encashment` and `max_encash_days`, with a CHECK.
  - `leave_encashments`: CHECKs on days and decisions, plus a trigger that blocks deletes, invalid transitions, self-decisions and changes once paid.
  - `leave_encashment_payments`: one per encashment and payslip.
  - `payroll_bonuses`: no updates. Insert and delete are blocked once the period is finalized.
- **Staff attendance devices**
  - `staff_clock_settings`: one per campus.
  - `attendance_devices`: token digest, unique. A revoked device stays revoked.
  - `attendance_punches`: append-only, unique per employee and instant.
  - `staff_attendance` gains `source` (MANUAL/DEVICE) and `device_id`.
- **Co-scholastic grades**
  - `co_scholastic_areas`: per organization, unique name, a `grades` JSON scale of 2–10 entries.
  - `co_scholastic_sheets`: one per term result and section, lifecycle DRAFT/SUBMITTED/APPROVED.
  - `co_scholastic_grades`: unique (sheet, student, area).
  - Triggers lock sheets and grades once the term is published.
  - `term_result_rows.co_scholastic`: snapshot of the grades at publication.
- **Timetable availability**
  - `teacher_availability` (one per campus and teacher) and `teacher_availability_slots` (period, weekday, preference).
  - `class_subjects.double_periods` (0–10).
- **Analytics history**
  - `analytics_snapshots`: one campus row and one row per section, per campus per day, with source SCHEDULED or MANUAL. Aggregates only.
  - CHECKs: risk counts add up to students, rates are 0–100, fee figures only on campus rows.
  - A trigger blocks UPDATE, and DELETE of rows older than yesterday.
- **Operations**
  - `assets.useful_life_months`, `salvage_value` and `disposed_on`, with CHECKs.
  - `documents.storage_backend` (LOCAL/S3).
  - `vehicle_trackers`: token hash, unique.
  - `vehicle_locations`: append-only (UPDATE is blocked), with DELETE allowed for retention.
- **Workflow module approvals**
  - `workflow_definitions.applies_to`, with a partial unique index so only one workflow per module is active.
  - `approval_requests.module_key` and `record_id`: both set or neither, fixed by the guard trigger; at most one PENDING request per record (partial unique index `approval_requests_one_pending_per_record`, migration `20270101100000`).

## 5. API reference

Base path `/api/v1`. Live OpenAPI/Swagger UI: `http://localhost:4000/api/docs` (non-production).

**Conventions**
- Auth: `erp_session` cookie (from `POST /auth/login`). Mutations must send the `erp_csrf` cookie value in `x-csrf-token`.
- Campus context: `x-campus-id: <uuid> | all`. Responses are always limited to what the user may see.
- Lists: `?page=1&pageSize=20&search=&sortBy=&sortOrder=asc|desc&isActive=` → `{ items, total, page, pageSize, pageCount }`.
- Errors: `{ statusCode, error, message, issues?: [{ path, message }], requestId }`.
- Level: **C** = held at the selected campus (or any campus for "all"); **O** = must be held organization-wide; **P** = platform admin.

### Authentication — `/auth`
| Method | Path | Access | Notes |
|---|---|---|---|
| POST | `/auth/login` | public, rate-limited | Sets session + CSRF cookies; lockout after repeated failures |
| POST | `/auth/logout` | session | Revokes current session |
| GET / POST | `/auth/mfa`, `/auth/mfa/setup`, `/auth/mfa/enable`, `/auth/mfa/disable` | session | Two-step sign-in. `/auth/login` answers 401 with an issue on `code` when a code is needed |
| GET / PATCH | `/auth/me` | session | Session bootstrap (permissions, campuses) / update own profile |
| POST | `/auth/forgot-password` | public | Always 204 |
| POST | `/auth/reset-password` | public | Single-use token; revokes all sessions |
| POST | `/auth/accept-invitation` | public | Activates an invited account |
| POST | `/auth/change-password` | session | Signs out other devices |
| GET | `/auth/sessions` | session | Active devices |
| DELETE | `/auth/sessions/:id` | session | Sign out one device |
| POST | `/auth/sessions/revoke-others` | session | Sign out all other devices |
| GET | `/auth/login-history` | session | Last 50 attempts |

### Platform — `/platform/organizations`
| GET | `/` | `platform:view` P | |
|---|---|---|---|
| POST | `/` | `platform:create` P | Creates org, settings, managed roles, default lookups, invites first admin |
| PATCH | `/:id/status` | `platform:manage` P | Activate / suspend / archive |

### Organization — `/organization`
| Method | Path | Permission |
|---|---|---|
| GET | `/organization` | `organization:view` C |
| PATCH | `/organization` | `organization:edit` O |
| GET | `/organization/settings` | `master_data:view` C |
| PATCH | `/organization/settings` | `organization:configure` O |

### Campuses — `/campuses`
GET list / `:id` (`campuses:view` C) · POST (`campuses:create` O) · PATCH `:id` (`campuses:edit` C; status changes need org-wide) · DELETE `:id` (`campuses:delete` O, only if unused)

### Users — `/users`
| Method | Path | Permission |
|---|---|---|
| GET | `/users`, `/users/:id`, `/:id/role-history`, `/:id/login-history` | `users:view` C |
| POST | `/users` (invite), `/:id/resend-invitation` | `users:create` C + escalation check |
| PATCH | `/users/:id` | `users:edit` C |
| POST | `/:id/suspend`, `/:id/reactivate`, `/:id/revoke-sessions`, `/:id/reset-mfa` | `users:manage` C |
| PUT | `/:id/roles` | `users:manage` C + escalation check |
| DELETE | `/users/:id` (soft) | `users:delete` C |

### Roles — `/roles`
GET `/roles`, `/:id`, `/:id/assignments`, `/permission-catalog` (`roles:view` C) · POST `/roles`, `/:id/clone` (`roles:create` O) · PATCH `/:id` (`roles:edit` O; system roles immutable) · DELETE `/:id` (`roles:delete` O; only unassigned custom roles)

### Master data — `/master-data/{entity}`
Entities: `academic-years`, `academic-sessions`, `classes`, `sections`, `subjects`, `departments`, `designations`, `holidays`, `shifts`, `periods`, `rooms`, `grading-scales`, `lookups`.

| Method | Path | Permission |
|---|---|---|
| GET | `/{entity}`, `/{entity}/:id` | `master_data:view` C |
| POST | `/{entity}` | `master_data:create` (O for org-level entities, C for campus entities) |
| PATCH | `/{entity}/:id`, `/{entity}/:id/status` | `master_data:edit` (same rule) |
| DELETE | `/{entity}/:id` | `master_data:delete` (same rule; 409 if referenced; built-in lookups protected) |

### Audit & dashboard

`GET /dashboard/today` (signed in) returns the "today" widgets: attendance (campus totals, or the teacher's own sections), admissions, staff, leave, payroll and upcoming exams. A widget is `null` when you lack its permission.

GET `/audit-logs` (filters: `entityType, entityId, actorUserId, action, module, from, to`), `/audit-logs/:id`, `/audit-logs/timeline/:entityType/:entityId` — `audit_logs:view` C.
GET `/dashboard/overview` — session; each widget is computed only for permissions the user holds.
GET `/health` — public.

### Academics — `/academics`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/academics/options` | `academics:view` C | Years, classes and sections the viewer may use (teachers: assigned sections only) |
| GET | `/academics/subjects`, `/academics/teachers` | `academics:view` C | Pickers |
| GET / POST | `/academics/class-subjects` | `academics:view` / `academics:create` C | Class curriculum with periods per week |
| PATCH / DELETE | `/academics/class-subjects/:id` | `academics:edit` / `academics:delete` C | Delete blocked while teachers are assigned |
| GET / POST / DELETE | `/academics/teaching-assignments[/:id]` | `academics:view/create/delete` C | Subject must be in the class curriculum; teacher must hold a teaching role at the campus |

### Students & guardians — `/students`, `/guardians`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/students`, `/students/:id`, `/:id/timeline` | `students:view` C | Record-scoped (teachers: own sections) |
| POST | `/students` | `students:create` C | Capacity check, auto admission and roll numbers, sibling guardian matching |
| PATCH | `/students/:id` | `students:edit` C | Full campus scope required |
| POST | `/:id/status`, `/:id/transfer`, `/:id/withdraw` | `students:edit` C | Enrollment history is closed and reopened, never overwritten |
| GET / PUT | `/:id/medical` | `student_medical:view` / `student_medical:edit` C | Sensitive; values never audited |
| PUT / DELETE | `/:id/account` | `students:edit` C | Link or unlink a student sign-in account (full campus scope and `users:edit` at the campus; the user must have only `OWN_RECORDS` roles) |
| POST / PATCH / DELETE | `/:id/guardians[/:guardianId]` | `students:edit` C | Keeps at least one guardian and exactly one primary |
| POST | `/students/promotions` | `promotions:create` C | Promote (higher grade) or repeat into another academic year |
| POST / GET | `/students/import`, `/students/imports` | `students:import` C | Dry run or all-or-nothing commit, up to 2,000 rows; import history |
| GET / PATCH | `/guardians`, `/guardians/:id` | `guardians:view` / `guardians:edit` C | |

### Admissions — `/admissions`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / POST / PATCH / DELETE | `/admissions/enquiries[/:id]` | `admissions:view/create/edit/delete` C | Delete blocked once applications exist |
| GET | `/admissions/pipeline` | `admissions:view` C | Application counts by status |
| GET / POST / PATCH | `/admissions/applications[/:id]` | `admissions:view/create/edit` C | Editable only while submitted, under review or waitlisted |
| POST | `/applications/:id/decision` | review → `admissions:edit`; approve or waitlist → `admissions:approve`; reject → `admissions:reject` | Transition rules enforced; a second concurrent decision gets 409 |
| POST | `/applications/:id/admit` | `students:create` C | Approved applications only; creates the student, guardian and enrollment once |

### Student attendance — `/attendance`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/attendance/sections/:id?date=` | `student_attendance:view` C | Register for the date (history-aware roster, holidays, working days) |
| PUT | `/attendance/sections/:id` | `student_attendance:create` C | Today only for teachers; past changes need `student_attendance:edit` or a correction |
| GET | `/attendance/overview`, `/defaulters`, `/sections/:id/report`, `/students/:id` | `student_attendance:view` C | Real records only; default low-attendance threshold comes from settings |
| GET / POST | `/attendance/corrections` | `student_attendance:view` / `:create` C | One pending request per record |
| POST | `/attendance/corrections/:id/decision` | `student_attendance:approve` or `:reject` at the campus | No self-approval; a second decision gets 409 |

Dates are calendar dates (`YYYY-MM-DD`). "Today" uses the organization's time zone (e.g. `Asia/Karachi`), not the server's.

### Exams — `/exams`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/exams`, `/exams/:id` | `exams:view` C | Filters: `status`, `academicYearId`; detail includes the date sheet |
| POST / PATCH / DELETE | `/exams[/:id]` | `exams:create/edit/delete` C | Dates inside the academic year; no edits once published; delete only drafts |
| POST | `/exams/:id/status` | `exams:edit` C | `SCHEDULED` needs ≥ 1 paper; back to `DRAFT` only without marks |
| POST / PATCH / DELETE | `/exams/:id/papers[/:paperId]` | `exams:edit` C | Subject must be in the class curriculum; max/pass locked while sheets are submitted or approved; a paper with marks can't be removed |
| POST | `/exams/:id/papers/from-curriculum` | `exams:edit` C | One paper per curriculum subject for the chosen classes; existing ones skipped |

### Marks — `/marks`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/marks/sheets?examId=` | `marks:view` C | Paper × section sheets the viewer may work on, with progress and status |
| GET / PUT | `/marks/sheets/:paperId/:sectionId` | `marks:view` / `marks:create` C | Roster with marks; teachers only for subjects they teach; locked when the exam is a draft, the paper isn't held yet, or the sheet is submitted, approved or published |
| POST | `…/submit` | `marks:create` C | Every roster student needs a mark or absent |
| POST | `…/review` | `marks:approve` at the campus | `APPROVE` or `RETURN` (note required); not your own submission; second decision gets 409 |
| POST | `…/reopen` | `marks:approve` at the campus | Approved → draft with a note, while the exam is scheduled |

### Results & report cards — `/results`, `/report-cards`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/results/exams/:id/readiness` | `results:view` C | Sheet counts by status and publication history |
| GET | `/results/exams/:id` | `results:view` C | Published snapshot, or a live preview before publishing; teachers see only their sections |
| POST | `/results/exams/:id/publish` | `results:approve` at the campus | All sheets approved, no missing marks; writes the immutable snapshot |
| POST | `/results/exams/:id/withdraw` | `results:reject` at the campus | Reason required; snapshot kept in history |
| GET | `/results/students/:id` | `results:view` C | Published results for one student (record scope applies) |
| GET | `/report-cards/:examId/students/:studentId` | `report_cards:view` C | From the live publication only |
| GET | `/report-cards/:examId?sectionId=` | `report_cards:view` C | Every card of one section, in roll-number order |

### Term results — `/term-results`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / POST | `/term-results` | `results:view` / `exams:create` C | Exams with weights that add up to 100% |
| GET / PUT / DELETE | `/term-results/:id` | `results:view` / `exams:edit` / `exams:delete` C | Changes only while a draft; kept once it has been published |
| GET | `/term-results/:id/results` | `results:view` C | Snapshot, or a preview once every exam is published |
| POST | `/term-results/:id/publish` | `results:approve` C | Every exam must be published |
| POST | `/term-results/:id/withdraw` | `results:reject` C | Reason required; snapshot kept in history |
| GET | `/term-results/:id/report-cards` | `report_cards:view` C | `studentId` or `sectionId` |
| GET | `/term-results/students/:id` | `results:view` C | Published term results of one student |

### Assignments — `/assignments`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/assignments`, `/assignments/:id` | `assignments:view` C | Teachers see their sections; detail lists the roster with submission status |
| GET | `/assignments/options` | `assignments:create` C | Section × subject pairs the viewer may set work for (current year) |
| POST / PATCH / DELETE | `/assignments[/:id]` | `assignments:create/edit/delete` C | Teachers only for subjects they teach; owner or full campus to change; delete refused once work is handed in |
| PUT | `/assignments/:id/submissions` | `assignments:edit` C | Status, hand-in date, marks (graded only, ≤ maximum), feedback |

### Quizzes — `/question-bank`, `/quizzes`, `/quiz-attempts`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / POST | `/question-bank` | `quizzes:create` C | Teachers see and add questions for subjects they teach |
| PATCH / DELETE | `/question-bank/:id` | `quizzes:edit` / `quizzes:delete` C | Owner or full campus; delete archives the item |
| GET | `/quizzes`, `/quizzes/:id` | `quizzes:view` C | Teachers see their sections; detail includes questions with the key (staff only) |
| GET | `/quizzes/my` | `quizzes:view` C | The signed-in student's quizzes, availability, attempts and best score (empty for staff) |
| GET | `/quizzes/options` | `quizzes:create` C | Section × subject pairs the viewer may set quizzes for |
| POST / PATCH / DELETE | `/quizzes[/:id]` | `quizzes:create/edit/delete` C | Delete only while draft; published quizzes accept limited changes |
| POST / PATCH / DELETE | `/quizzes/:id/questions[/:questionId]`, `/questions/from-bank` | `quizzes:edit` C | Draft only |
| PUT | `/quizzes/:id/questions/order` | `quizzes:edit` C | Draft only; must list every question once |
| POST | `/quizzes/:id/publish`, `/quizzes/:id/close` | `quizzes:edit` C | Close submits every open attempt |
| GET | `/quizzes/:id/results` | `quizzes:view` C | Staff: per-student best attempt and per-question analysis |
| POST | `/quizzes/:id/attempts` | `quizzes:view` C | Student starts (or resumes) an attempt |
| GET | `/quiz-attempts/:id` | `quizzes:view` C | Student: own attempt, key only after the quiz ends; staff: full view |
| PUT / POST | `/quiz-attempts/:id/answers`, `/quiz-attempts/:id/submit` | `quizzes:view` C | Student only, before the server-side deadline |
| PUT | `/quiz-attempts/:id/grades` | `quizzes:edit` C | Short answers only, up to the question's marks; owner or full campus |

### Fees — `/fee-heads`, `/fee-structures`, `/fee-concessions`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/fee-heads` | `fees:view` | |
| POST / PATCH / DELETE | `/fee-heads[/:id]` | `fees:configure` | Delete refused (409) once a head is used |
| GET | `/fee-structures/options` | `fees:view` C | Campuses, years, classes, sections and heads for fee forms |
| GET | `/fee-structures`, `/fee-structures/:id` | `fees:view` C | Filter by campus, academic year, class |
| POST / PATCH / DELETE | `/fee-structures[/:id]` | `fees:configure` C | One per class × year; items replaced on update; delete refused once billed |
| GET | `/fee-concessions` | `fee_concessions:view` C | Rows say whether the viewer may approve, reject or revoke |
| POST | `/fee-concessions` | `fee_concessions:create` C | Starts as awaiting approval |
| POST | `/fee-concessions/:id/decision` | `fee_concessions:approve` / `:reject` C | Not by the requester; revoking needs a reason |

### Vouchers & payments — `/fee-vouchers`, `/fee-payments`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/fee-vouchers` | `fees:view` C | Filters: status, overdue, month, class, section, student; balance and payable-today per row |
| GET | `/fee-vouchers/print` | `fees:view` C | A month's vouchers with lines, for printing; at most 500 |
| POST | `/fee-vouchers/generate` | `fees:create` C | `dryRun` returns counts and totals without writing |
| GET | `/fee-vouchers/:id` | `fees:view` C | Printable voucher with lines, payments and allowed actions |
| POST | `/fee-vouchers/:id/cancel` | `fees:delete` C | Only with no payments; posts a reversing journal |
| POST | `/fee-vouchers/:id/payments` | `fee_collection:create` C | Charges the late fee once when overdue; no overpayment |
| GET | `/fee-payments`, `/fee-payments/:id` | `fee_collection:view` C | Receipts list (with total) and printable receipt |
| POST | `/fee-payments/:id/reverse` | `finance:approve` C | Negative reversal row with a reason; once per receipt |

### Fee reports — `/fees`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/fees/overview` | `fees:view` C | Collections, outstanding, overdue, collection rate, 30-day series |
| GET | `/fees/defaulters` | `fees:view` C | Overdue balance per student, paginated |
| GET | `/fees/collections` | `fee_collection:view` C | By day, method and cashier for a date range, with reversals |
| GET | `/fees/students/:studentId` | `fees:view` C | Student fee ledger: vouchers, payments, concessions, totals |

### Accounting — `/finance`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/finance/accounts` | `finance:view` | Chart of accounts with balances |
| POST / PATCH | `/finance/accounts[/:id]` | `finance:configure` | System accounts cannot be deactivated |
| GET | `/finance/accounts/:id/ledger` | `finance:view` C | Lines with running balance |
| GET | `/finance/journals`, `/finance/journals/:id` | `finance:view` C | Filter by campus, account and date range |
| POST | `/finance/journals` | `finance:create` C | Balanced manual journal |
| POST | `/finance/journals/:id/reverse` | `finance:approve` C | Manual journals only, once |
| GET | `/finance/trial-balance` | `finance:view` C | As of a date; debit and credit totals must match |
| GET | `/finance/income-statement` | `finance:view` C | Profit and loss for `from`–`to` |
| GET | `/finance/balance-sheet` | `finance:view` C | As of a date |
| GET | `/finance/closings` | `finance:view` C | Closings and the last closed date |
| GET | `/finance/closings/preview` | `finance:approve`, organization-wide | What closing through a date would move, by campus |
| POST | `/finance/closings` | `finance:approve`, organization-wide | Closes every campus through a past date |
| POST | `/finance/closings/:id/reopen` | `finance:approve`, organization-wide | The latest closing only; reason required |

### Expenses and refunds — `/expenses`, `/fee-refunds`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/expenses/options` | `expenses:create` | Expense accounts that can be chosen |
| GET / POST | `/expenses` | `expenses:view` / `expenses:create` C | List with allowed actions; request an expense |
| GET | `/fee-refunds` | `fee_refunds:view` C | List with allowed actions |
| POST | `/fee-vouchers/:id/refunds` | `fee_refunds:create` C | At most what was paid minus active refunds |
| POST | `/{expenses,fee-refunds}/:id/decision` | `…:approve` or `…:reject` C | Never by the requester; a rejection needs a reason |
| POST | `/{expenses,fee-refunds}/:id/withdraw` | `…:create` C | Requester only, while pending |
| POST | `/{expenses,fee-refunds}/:id/pay` | `finance:create` C | Once, after approval |
| POST | `/{expenses,fee-refunds}/:id/reverse` | `finance:approve` C | Approved or paid; needs a reason |

### Employees — `/employees`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/employees/options` | `employees:view` | Campuses, departments, designations; linkable accounts only for editors |
| GET | `/employees`, `/employees/:id` | `employees:view` C | Filter by campus, status, department, designation; detail carries what the caller may do |
| POST / PATCH | `/employees[/:id]` | `employees:create` / `employees:edit` C | |
| POST | `/employees/:id/status` | `employees:edit` C | Leaving needs a date and a reason |
| DELETE | `/employees/:id` | `employees:delete` C | Refused once there is any history |
| GET / POST | `/employees/:id/salaries` | `payroll:view` / `payroll:edit` C | Append-only revisions |
| DELETE | `/employees/:id/salaries/:salaryId` | `payroll:edit` C | Only revisions never used in a payroll |

### Staff attendance — `/staff-attendance`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/staff-attendance/register` | `staff_attendance:view` C | One campus and date, with approved leave and lock status |
| PUT | `/staff-attendance` | `staff_attendance:create` C | Past dates also need `staff_attendance:edit`; refused in a finalized month |
| GET | `/staff-attendance/report` | `staff_attendance:view` C | Monthly totals per employee |

### Overtime — `/overtime`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/overtime` | `staff_attendance:view` C | Filter by month, status, employee |
| POST | `/overtime` | `staff_attendance:create` C | Not in the future or in a finalized month |
| POST | `/overtime/:id/decision` | `staff_attendance:approve` / `:reject` C | Not by who recorded or worked it |
| POST | `/overtime/:id/cancel` | `staff_attendance:view` | Recorder while pending; an approver until payroll is finalized |

### Leave — `/leave-types`, `/leave-requests`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/leave-types` | `leave:view` | |
| POST / PATCH / DELETE | `/leave-types[/:id]` | `leave:configure` | |
| GET | `/leave-requests` | `leave:view` | Campus requests for HR plus your own (`mine=true` for only yours) |
| GET | `/leave-requests/balances` | `leave:view` | Your balances, or an employee's for HR |
| POST | `/leave-requests` | `leave:create` | For yourself, or for an employee with full campus scope |
| POST | `/leave-requests/:id/decision` | `leave:approve` / `leave:reject` C | Not by the employee or the requester |
| POST | `/leave-requests/:id/cancel` | `leave:view` | Employee, requester or approver; before it starts |

### Payroll — `/pay-components`, `/payroll-runs`, `/payslips`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/pay-components` | `payroll:view` | |
| POST / PATCH / DELETE | `/pay-components[/:id]` | `payroll:configure` | |
| GET | `/payroll-runs`, `/payroll-runs/:id` | `payroll:view` C | Detail includes payslips, employees missing a salary and allowed actions |
| POST | `/payroll-runs` | `payroll:create` C | Campus and month; not a future month |
| GET | `/payroll-runs/:id/payslips` | `payroll:view` C | Every payslip of a finalized or paid run, for printing |
| POST | `/payroll-runs/:id/recalculate` | `payroll:edit` C | Drafts only |
| DELETE | `/payroll-runs/:id` | `payroll:edit` C | Drafts only |
| POST | `/payroll-runs/:id/finalize` | `payroll:approve` C | Not by the preparer; posts the salary journal |
| POST | `/payroll-runs/:id/pay` | `payroll:approve` C | Date, method, reference; posts the payment journal |
| POST | `/payroll-runs/:id/reverse` | `payroll:approve` C | Finalized, unpaid runs; reason required |
| POST | `/payroll-runs/:id/export` | `payroll:export` C | CSV: `BANK` (transfers, full account numbers) or `REGISTER` (masked); finalized or paid runs; audited |
| GET / POST | `/staff-loans` | `payroll:view` / `payroll:create` C | |
| POST | `/staff-loans/:id/decision` | `payroll:approve` / `:reject` C | Not by the requester or borrower |
| POST | `/staff-loans/:id/cancel` | `payroll:create` C | The requester, while pending |
| POST | `/staff-loans/:id/pay-out`, `/staff-loans/:id/repayments` | `payroll:approve` C | Post to the books |
| GET / PUT | `/payroll-setup/settings` | `payroll:view` / `payroll:configure` | Overtime rate |
| GET / POST / PUT / DELETE | `/payroll-setup/tax-tables[/:id]` | `payroll:view` / `payroll:configure` | Overlap gives 409 |
| GET | `/payslips/mine` | signed in | Your payslips from finalized runs |
| GET | `/payslips/:id` | signed in | Payroll staff in scope, or the employee once finalized |

### Notifications
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/notifications` | signed in | Own inbox; `unread=true` |
| GET | `/notifications/unread-count` | signed in | |
| POST | `/notifications/:id/read`, `/notifications/read-all` | signed in | Own notifications only |
| GET / PUT | `/notifications/preferences` | signed in | Email, SMS and WhatsApp per event |
| GET | `/notification-settings` | `notifications:configure` (organization) | Channel status and events |
| PUT | `/notification-settings/:event/:channel` | `notifications:configure` (organization) | On/off and wording |
| GET | `/notification-deliveries` | `notifications:view` C | Addresses masked; totals by status |
| GET / POST | `/notification-broadcasts` | `notifications:view` / `:create` C | `scheduledFor` empty = send now |
| GET | `/notification-broadcasts/options` | `notifications:create` | Roles that can be addressed |
| POST | `/notification-broadcasts/:id/cancel` | `notifications:create` C | Scheduled ones only |

### Library — `/library`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / PUT | `/library/settings` | `library:view` / `library:edit` | Lending rules |
| GET / POST | `/library/books` | `library:view` / `library:create` C | |
| POST | `/library/books/import` | `library:create` C | `dryRun`, or all-or-nothing; up to 2,000 rows |
| GET / PUT / DELETE | `/library/books/:id` | `library:view` / `:edit` / `:delete` C | Delete only if never lent |
| POST / PATCH | `/library/books/:id/copies`, `/library/copies/:id` | `library:create` / `:edit` C | |
| GET / POST | `/library/loans` | `library:view` / `library:create` C | `view=OPEN`, `OVERDUE` or `RETURNED` |
| POST | `/library/loans/:id/renew`, `/return`, `/fine` | `library:edit` C | |

### Transport — `/transport`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / PUT | `/transport/settings` | `transport:view` / `:edit` | Fee head for fares |
| GET / POST / PUT / DELETE | `/transport/vehicles[/:id]` | `transport:view` / `:create` / `:edit` / `:delete` C | |
| GET / POST / PUT / DELETE | `/transport/routes[/:id]` | `transport:view` / `:create` / `:edit` / `:delete` C | PUT sends the full list of stops |
| POST | `/transport/routes/:id/export` | `transport:export` C | CSV |
| GET / POST | `/transport/allocations` | `transport:view` / `:create` C | |
| POST | `/transport/allocations/:id/end` | `transport:edit` C | |

### Inventory — `/inventory`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / POST / PUT | `/inventory/suppliers[/:id]` | `inventory:view` / `:create` / `:edit` | Shared by all campuses |
| GET / POST / PUT / DELETE | `/inventory/items[/:id]` | `inventory:view` / `:create` / `:edit` / `:delete` C | `low=true` for low stock |
| GET / POST | `/inventory/items/:id/movements` | `inventory:view` / `:edit` C | `ISSUE`, `RETURN` or `ADJUST` |
| GET / POST | `/inventory/orders[/:id]` | `inventory:view` / `:create` C | |
| POST | `/inventory/orders/:id/decision` | `inventory:approve` C | Not by the requester |
| POST | `/inventory/orders/:id/cancel` | `inventory:view` C | Requester while pending; approver before delivery |
| POST | `/inventory/orders/:id/receive`, `/close`, `/bill` | `inventory:edit` C | `/bill` also needs `expenses:create` |
| GET / POST / PUT | `/inventory/assets[/:id]` | `inventory:view` / `:create` / `:edit` C | |

### Documents — `/documents`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/documents` | `documents:view` C | Filter by student, employee, category, `about` |
| POST | `/documents` | `documents:create` C | multipart/form-data: `file`, `title`, `category`, and one of `campusId`, `studentId`, `employeeId` |
| POST | `/documents/:id/download` | `documents:download` C | |
| DELETE | `/documents/:id` | `documents:delete` C | |

### Timetables — `/timetables`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/timetables/check` | `timetable:create` C | Campus and academic year: problems found before solving (errors block, warnings don't) |
| POST | `/timetables` | `timetable:create` C | Generates a draft with the CP-SAT solver. 422 if no timetable exists or none is found in time; 503 if the solver isn't installed |
| GET | `/timetables`, `/timetables/:id` | `timetable:view` C | Detail includes every lesson, the warnings and the allowed actions |
| PATCH | `/timetables/:id/entries/:entryId` | `timetable:edit` C | Moves a draft lesson; 409 on any clash |
| POST | `/timetables/:id/publish` | `timetable:approve` C | Archives the previously published timetable |
| DELETE | `/timetables/:id` | `timetable:delete` C | Drafts only |
| GET | `/timetables/mine` | `timetable:view` | The signed-in teacher's or student's lessons from the published timetable |

### Analytics — `/analytics`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/analytics/at-risk` | `analytics:view` C | Paged list with score, level and reasons. Filters: section, level, search |
| GET | `/analytics/overview` | `analytics:view` C | Risk counts, sections, subjects, top reasons, `aiSummaryAvailable` |
| POST | `/analytics/summary` | `analytics:view` C | AI summary built from totals and averages only. 503 when no API key is set |
| GET | `/analytics/campuses?academicYearId=&from=&to=` | `analytics:view` C (campus-wide) + each module's permission | Campus comparison; `available` lists the figures you may see |

### Workflows & approvals — `/workflows`, `/approvals`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/workflows/options`, `/workflows`, `/workflows/:id` | `workflows:view` O | Detail includes the version history |
| POST | `/workflows` | `workflows:create` O | Name, submitting roles, amount switch, 1–10 steps |
| PATCH | `/workflows/:id` | `workflows:edit` O | New steps create a new version; `isActive` turns new requests on or off |
| GET | `/approvals/types` | signed in | Workflows you may submit, and the campuses where you can |
| GET | `/approvals?box=inbox\|mine\|all` | signed in | `all` needs `approvals:view` |
| POST | `/approvals` | signed in | Submit (requester roles checked at the campus) |
| GET | `/approvals/:id` | signed in | Requester, current approvers or `approvals:view` |
| POST | `/approvals/:id/approve`, `/approvals/:id/reject` | `approvals:approve` / `approvals:reject` + step role at the campus | Not by the requester; rejecting needs a note |
| POST | `/approvals/:id/cancel` | signed in | Requester only, while it is waiting |

### Reports — `/reports`
| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/reports/datasets` | `reports:view` | Only the datasets you may run |
| POST | `/reports/run` | `reports:view` + the dataset's permission | Up to 5,000 rows, within your scope |
| POST | `/reports/export` | `reports:export` + the dataset's permission | `format`: `CSV` or `XLSX`; audited |
| GET | `/reports/schedules` | `reports:export` | Your own email schedules |
| PUT / DELETE | `/reports/:id/schedule` | `reports:export` | Email this report to yourself, or stop |
| GET | `/reports`, `/reports/:id` | `reports:view` | Your own reports and those shared with you |
| POST / PATCH | `/reports[/:id]` | `reports:create` / `reports:edit` | Only the owner can edit |
| DELETE | `/reports/:id` | `reports:delete` | The owner, or someone with this permission organization-wide |

### Completion endpoints (Phases B–G)

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET | `/attendance/my-lessons?date=` | student_attendance:create | The signed-in teacher's timetabled lessons on a date, with mark counts |
| GET | `/attendance/sections/:sectionId/periods?date=` | student_attendance:view | The section's lesson periods for a date |
| GET / PUT | `/attendance/sections/:sectionId/periods/:periodId` | view / create (+ teaches the period) | Read or mark one period's register |
| GET | `/attendance/sections/:sectionId/period-report?date=` | student_attendance:view | Who missed which lessons |
| GET | `/co-scholastic/areas` | exams:view | Areas with grade scales |
| POST / PUT / DELETE | `/co-scholastic/areas[/:id]` | exams:configure (organization) | Manage areas; 409 when used grades would be lost |
| GET | `/co-scholastic/term-results/:id/sheets` | marks:view | Per-section progress |
| GET / PUT | `/co-scholastic/term-results/:id/sections/:sectionId` | marks:view / marks:create | Read or save a section's grades |
| POST | `…/sections/:sectionId/submit`, `…/review`, `…/reopen` | marks:create / marks:approve | Sheet lifecycle |
| POST | `/report-cards/:examId/pdf`, `/term-results/:id/report-cards/pdf` | report_cards:download | PDF; body `{ studentId }` or `{ sectionId }` |
| GET | `/fee-heads/income-accounts` | fees:configure | Income accounts a fee head may credit |
| POST | `/fee-vouchers/reminders` | fees:edit | Preview (`dryRun`) or send reminders `{campusId, kind, dueWithinDays?, dryRun}` |
| POST | `/fee-vouchers/:id/payment-link` | fee_collection:create | Create or reuse an online payment link; 503 when not set up |
| GET | `/payment-gateway/status` | fee_collection:view | Provider and whether it is configured |
| POST | `/payment-gateway/webhooks/:provider` | public, signature-verified | 404 if not configured, 400 on a bad signature, otherwise 200 (idempotent) |
| GET / POST | `/leave-encashments` | leave:view / leave:create | List or request encashments |
| POST | `/leave-encashments/:id/decision`, `/:id/cancel` | leave:approve / leave:reject; requester | Not the requester or the employee |
| GET / POST / DELETE | `/payroll-bonuses[/:id]` | payroll:view / payroll:create | One-off bonuses; locked once the month is finalized |
| GET / PUT | `/staff-attendance/clock-settings` | staff_attendance:view / configure | Start time and grace |
| GET / POST | `/staff-attendance/devices`, `/:id/revoke` | staff_attendance:view / configure | The token is shown once |
| GET | `/staff-attendance/punches` | staff_attendance:view | Raw punches |
| POST | `/staff-attendance/punches/import` | staff_attendance:edit | CSV rows; dry run by default |
| POST | `/staff-attendance/devices/punches` | device Bearer token | Public route; rate-limited per device |
| PATCH / POST | `/workflows[/:id]` | workflows:edit / create | Now accept `appliesTo` (`PURCHASE_ORDER`, `EXPENSE`, `FEE_CONCESSION`, `LEAVE_REQUEST`) |
| — | module decision endpoints | as before | 409 while an attached workflow decides the record; responses include `workflow` |
| GET / PUT | `/timetables/setup/availability[/:teacherId]` | timetable:configure | Teacher rules |
| GET / PATCH | `/timetables/setup/double-periods[/:id]` | timetable:configure | Double periods per class subject |
| GET | `/analytics/history` | analytics:view | Daily snapshot points |
| POST | `/analytics/snapshots` | analytics:configure | Take today's snapshot now |
| POST | `/analytics/export` | analytics:export | `{view, format: XLSX\|CSV, …}`; returns a file |
| GET | `/library/my-loans` | library:view (student, own records) | The student's loans, fines and rules |
| GET | `/library/labels`, `/inventory/assets/labels` | library:view / inventory:view | Rows for label sheets (max 500) |
| GET | `/inventory/assets/depreciation`, POST `…/export` | inventory:view / inventory:export | Depreciation report and CSV |
| GET / POST | `/transport/vehicles/:id/trackers`, POST `/transport/trackers/:id/revoke` | transport:view / transport:edit | Tracking devices |
| POST | `/transport/locations` | device Bearer token | Push 1–100 points; 202 |

| Method | Path | Permission | Notes |
|---|---|---|---|
| GET / PUT | `/organization/two-step` | organization:configure | Roles that must use two-step sign-in |
| POST | `/fee-refunds/:id/decision`, `/attendance/corrections/:id/decision`, `/marks/sheets/:paperId/:sectionId/review` | as before | 409 while an attached workflow decides the record; lists include `workflow` |
| GET | `/inventory/assets/depreciation/runs` | finance:view | Posted depreciation runs |
| POST | `/inventory/assets/depreciation/runs/preview`, `/inventory/assets/depreciation/runs` | finance:create | Preview, or post one month `{ month, campusId? }` |
| POST | `/inventory/assets/depreciation/runs/:id/reverse` | finance:approve | `{ entryDate, reason }` |

## 6. RBAC permission matrix

<!-- RBAC:START -->
_Generated from `packages/shared` by `scripts/generate-rbac-matrix.mjs`. Do not edit this section by hand._

Every permission is enforced by the API guard (deny-by-default). Each cell lists the actions a system role holds on a module:

**V** = View · **C** = Create · **E** = Edit · **D** = Delete · **A** = Approve · **R** = Reject · **X** = Export · **I** = Import · **P** = Print · **DL** = Download · **M** = Manage · **CF** = Configure

Default scope: **Org** = granted organization-wide by default, **Campus** = normally bound to one campus. Any role can be assigned at either scope.

| Module | Super Admin<br/><sub>Org</sub> | Organization Admin<br/><sub>Org</sub> | School Administrator<br/><sub>Org</sub> | Campus Administrator<br/><sub>Campus</sub> | Principal<br/><sub>Campus</sub> | Vice Principal<br/><sub>Campus</sub> | Accountant<br/><sub>Campus</sub> | Finance Manager<br/><sub>Org</sub> | HR Manager<br/><sub>Org</sub> | Teacher<br/><sub>Campus</sub> | Class Teacher<br/><sub>Campus</sub> | Examination Controller<br/><sub>Campus</sub> | Admission Officer<br/><sub>Campus</sub> | Receptionist<br/><sub>Campus</sub> | Librarian<br/><sub>Campus</sub> | Transport Manager<br/><sub>Campus</sub> | Inventory Manager<br/><sub>Campus</sub> | Student<br/><sub>Campus</sub> |
|---|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|:-:|
| Organizations (Platform) | **all** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Organization Profile | **all** | **all** | V E | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Campuses | **all** | **all** | **all** | V E | V | V | V | V | V | — | — | V | V | V | V | V | V | — |
| Master Data | **all** | **all** | **all** | **all** | V | V | V | V | V | — | — | V | V | — | — | — | — | — |
| Users | **all** | **all** | **all** | V C E M | V | — | — | — | V | — | — | — | — | — | — | — | — | — |
| Roles & Permissions | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Audit Logs | **all** | **all** | **all** | V | V | — | — | V | — | — | — | — | — | — | — | — | — | — |
| Admissions | **all** | **all** | **all** | **all** | V A R | V | — | — | — | — | — | — | V C E I X P | V C | — | — | — | — |
| Students | **all** | **all** | **all** | **all** | V X P | V | V | V | — | V | V P | V | V C E | V | V | V | — | — |
| Student Medical Records 🔒 | **all** | **all** | **all** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Guardians | **all** | **all** | **all** | **all** | V | V | V | V | — | V | V | — | V C E | V | — | — | — | — |
| Student Attendance | **all** | **all** | **all** | **all** | V A R X | V A R | — | — | — | V C | V C E X | — | — | — | — | — | — | V |
| Academic Structure | **all** | **all** | **all** | **all** | V | V | — | — | — | V | V | V | V | — | — | — | — | — |
| Promotions & Transfers | **all** | **all** | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | — | — |
| Timetable | **all** | **all** | **all** | **all** | V A P | V E P | — | — | — | V | V | V | — | — | — | — | — | V |
| Examinations | **all** | **all** | **all** | **all** | V | V | — | — | — | V | V | **all** | — | — | — | — | — | — |
| Marks Entry | **all** | **all** | **all** | **all** | V A | V | — | — | — | V C E | V C E | **all** | — | — | — | — | — | — |
| Results | **all** | **all** | **all** | **all** | **all** | V | — | — | — | V | V | V X P | — | — | — | — | — | V |
| Quizzes | **all** | **all** | **all** | **all** | V | V | — | — | — | **all** | **all** | V | — | — | — | — | — | V |
| Assignments & Homework | **all** | **all** | **all** | **all** | V | V | — | — | — | **all** | **all** | — | — | — | — | — | — | V |
| Report Cards | **all** | **all** | **all** | **all** | **all** | V | — | — | — | V | **all** | **all** | — | — | — | — | — | V DL |
| Fee Setup & Vouchers | **all** | **all** | **all** | V | V | — | V C E X P | **all** | — | — | — | — | V | — | — | — | — | — |
| Fee Collection | **all** | **all** | **all** | V | — | — | **all** | **all** | — | — | — | — | — | — | — | — | — | — |
| Discounts & Scholarships | **all** | **all** | **all** | — | V A R | — | V C | **all** | — | — | — | — | — | — | — | — | — | — |
| Fee Refunds | **all** | **all** | **all** | — | — | — | V C | **all** | — | — | — | — | — | — | — | — | — | — |
| Accounting | **all** | **all** | **all** | — | — | — | V C X | **all** | — | — | — | — | — | — | — | — | — | — |
| Expenses | **all** | **all** | **all** | — | — | — | V C E X | **all** | — | — | — | — | — | — | — | — | V C | — |
| Employees | **all** | **all** | **all** | V C E | V | V | — | V | **all** | — | — | — | — | — | V | V | — | — |
| Staff Attendance | **all** | **all** | **all** | **all** | V A R | V | — | — | **all** | — | — | — | — | — | — | — | — | — |
| Leave | **all** | **all** | **all** | V C A R | V A R | V A R | — | — | **all** | V C | V C | — | — | — | — | — | — | — |
| Payroll 🔒 | **all** | **all** | **all** | — | — | — | — | V A R X | V C E X DL CF | — | — | — | — | — | — | — | — | — |
| Performance Analytics | **all** | **all** | **all** | **all** | **all** | V | — | V | — | V | V | V | — | — | — | — | — | — |
| Workflow Builder | **all** | **all** | **all** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Approvals | **all** | **all** | **all** | **all** | **all** | **all** | **all** | **all** | **all** | — | — | — | — | — | — | — | — | — |
| Report Designer | **all** | **all** | **all** | **all** | V C X | V | V C X | **all** | V C X | — | — | V C X | — | — | — | — | — | — |
| Notifications | **all** | **all** | **all** | **all** | V C | V | — | — | V | V | V | — | — | V | — | — | — | — |
| Library | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | **all** | — | — | V |
| Transport | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | — | **all** | — | — |
| Inventory & Assets | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | — | — | **all** | — |
| Documents | **all** | **all** | **all** | **all** | V DL | V | V DL | V DL | **all** | V | V | — | V C DL | — | — | — | — | — |

🔒 = sensitive module (medical, salary). Platform permissions are only ever effective for platform administrators, even if a tenant role contains them.

### Module catalog

| Group | Module | Key | Actions | Description |
|---|---|---|---|---|
| Platform | Organizations (Platform) | `platform` | View, Create, Edit, Manage | Register and manage organizations across the platform. |
| Administration | Organization Profile | `organization` | View, Edit, Configure | Organization details, branding and organization-wide settings. |
| Administration | Campuses | `campuses` | View, Create, Edit, Delete, Export | Campuses and branches of the organization. |
| Administration | Master Data | `master_data` | View, Create, Edit, Delete, Import, Export | Academic years, classes, subjects, departments and other configurable lists. |
| Administration | Users | `users` | View, Create, Edit, Delete, Manage, Export | User accounts, invitations, suspension and sessions. |
| Administration | Roles & Permissions | `roles` | View, Create, Edit, Delete, Manage | Role definitions, permission matrices and role assignments. |
| Administration | Audit Logs | `audit_logs` | View, Export | Immutable history of changes across the system. |
| Students | Admissions | `admissions` | View, Create, Edit, Delete, Approve, Reject, Import, Export, Print | Enquiries, applications, reviews and admission confirmation. |
| Students | Students | `students` | View, Create, Edit, Delete, Import, Export, Print, Download | Student profiles, documents and history. |
| Students | Student Medical Records | `student_medical` | View, Edit | Restricted medical information of students. |
| Students | Guardians | `guardians` | View, Create, Edit, Delete, Export | Parent and guardian records and relationships. |
| Students | Student Attendance | `student_attendance` | View, Create, Edit, Approve, Reject, Export | Daily, period-wise attendance and correction requests. |
| Academics | Academic Structure | `academics` | View, Create, Edit, Delete, Configure | Class-subject mapping, teacher allocation, enrollment and calendar. |
| Academics | Promotions & Transfers | `promotions` | View, Create, Approve, Reject | Student promotion, transfer and withdrawal. |
| Academics | Timetable | `timetable` | View, Create, Edit, Delete, Approve, Configure, Print, Export | Timetable builder, generator and publishing. |
| Assessment | Examinations | `exams` | View, Create, Edit, Delete, Configure | Examination setup, schedules and grading configuration. |
| Assessment | Marks Entry | `marks` | View, Create, Edit, Approve | Entry and verification of examination marks. |
| Assessment | Results | `results` | View, Approve, Reject, Export, Print | Result approval, publishing and rechecking. |
| Assessment | Quizzes | `quizzes` | View, Create, Edit, Delete | Question banks, quizzes and attempts. |
| Assessment | Assignments & Homework | `assignments` | View, Create, Edit, Delete | Assignments, submissions and feedback. |
| Assessment | Report Cards | `report_cards` | View, Print, Download | Report card generation and distribution. |
| Finance | Fee Setup & Vouchers | `fees` | View, Create, Edit, Delete, Export, Print, Configure | Fee structures, installments and voucher generation. |
| Finance | Fee Collection | `fee_collection` | View, Create, Export, Print | Receiving payments, receipts and reversals. |
| Finance | Discounts & Scholarships | `fee_concessions` | View, Create, Approve, Reject | Discounts, concessions and scholarships. |
| Finance | Fee Refunds | `fee_refunds` | View, Create, Approve, Reject | Refund requests and processing. |
| Finance | Accounting | `finance` | View, Create, Edit, Approve, Export, Configure | Chart of accounts, journals, ledgers and financial statements. |
| Finance | Expenses | `expenses` | View, Create, Edit, Approve, Reject, Export | Expense claims, petty cash and approvals. |
| Human Resources | Employees | `employees` | View, Create, Edit, Delete, Import, Export | Employee and teacher profiles, documents and assignments. |
| Human Resources | Staff Attendance | `staff_attendance` | View, Create, Edit, Approve, Reject, Export, Configure | Employee check-in/out, overtime, corrections and attendance devices. |
| Human Resources | Leave | `leave` | View, Create, Approve, Reject, Configure | Leave applications, balances and approvals. |
| Human Resources | Payroll | `payroll` | View, Create, Edit, Approve, Reject, Export, Download, Configure | Salary structures, payroll runs and payslips. |
| Intelligence & Automation | Performance Analytics | `analytics` | View, Export, Configure | Student performance insights, risk indicators and comparisons. |
| Intelligence & Automation | Workflow Builder | `workflows` | View, Create, Edit, Delete, Configure | Approval workflow definitions and versions. |
| Intelligence & Automation | Approvals | `approvals` | View, Approve, Reject | Approval tasks assigned through workflows. |
| Intelligence & Automation | Report Designer | `reports` | View, Create, Edit, Delete, Export | Custom reports, schedules and exports. |
| Operations | Notifications | `notifications` | View, Create, Configure | Templates, broadcasts and delivery tracking. |
| Operations | Library | `library` | View, Create, Edit, Delete, Export | Catalog, circulation and fines. |
| Operations | Transport | `transport` | View, Create, Edit, Delete, Export | Vehicles, routes, stops and allocations. |
| Operations | Inventory & Assets | `inventory` | View, Create, Edit, Delete, Approve, Export | Assets, stock, suppliers and purchase orders. |
| Operations | Documents | `documents` | View, Create, Delete, Download | Secure document storage and downloads. |
<!-- RBAC:END -->

## 7. Configuration, deployment & CI

### Environment variables

API settings live in `apps/api/.env` (template: `apps/api/.env.example`); the web app uses `apps/web/.env.local` (`API_URL`).
The API validates its environment at startup and refuses to boot in production without `COOKIE_SECURE=true`.

| Variable | Default | Purpose |
|---|---|---|
| `DATABASE_URL` | — (required) | PostgreSQL connection string |
| `TEST_DATABASE_URL` | `…/school_erp_test` | Integration tests (must end in `_test`; reset on each run) |
| `PORT` / `WEB_ORIGIN` / `APP_URL` | `4000` / `http://localhost:3000` | API port, CORS origins, links in emails |
| `SESSION_TTL_HOURS` / `SESSION_IDLE_MINUTES` | `12` / `120` | Session lifetime and idle timeout |
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_LOCKOUT_MINUTES` | `5` / `15` | Account lockout |
| `RATE_LIMIT_PER_MINUTE` / `AUTH_RATE_LIMIT_PER_MINUTE` | `600` / `20` | Per-IP rate limits |
| `COOKIE_SECURE` | `false` | Must be `true` behind HTTPS |
| `MFA_ENCRYPTION_KEY` | — (off) | 32 random bytes in base64; needed for two-step sign-in. If it is lost, enrolled users need a recovery code or a reset |
| `DOCUMENTS_DIR` | `.data/documents` | Private folder for uploaded documents; keep and back it up |
| `MAIL_TRANSPORT` | `log` | `log` (development) or `smtp` (requires `SMTP_*`, `MAIL_FROM`) |
| `SMS_PROVIDER` / `WHATSAPP_PROVIDER` | `none` | `none` (off), `log` (development) or `twilio` |
| `TWILIO_ACCOUNT_SID` / `TWILIO_AUTH_TOKEN` | — | Twilio credentials for SMS and WhatsApp |
| `SMS_FROM` / `WHATSAPP_FROM` | — | Sender numbers (WhatsApp needs an approved Twilio sender) |
| `NOTIFICATIONS_DISPATCH_SECONDS` | `15` | How often queued messages and due announcements are sent; `0` turns the sender off |
| `SEED_DEMO_PASSWORD` | `Demo-Password-2026` | Password for seeded demo users (never in production) |
| `TIMETABLE_SOLVER_PYTHON` | `services/timetable-solver/.venv` if present, else `python3` / `python` | Python interpreter that has OR-Tools installed |
| `TIMETABLE_SOLVER_SCRIPT` | `services/timetable-solver/solver.py` | Location of the CP-SAT solver script |
| `ANTHROPIC_API_KEY` | — (off) | Turns on optional AI summaries of aggregate analytics |
| `AI_SUMMARY_MODEL` | `claude-opus-5-5` | Claude model used for AI summaries |
| `PAYMENT_PROVIDER` | `none` | `none` (online payments off) or `stripe` |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | — | Stripe secret key and webhook signing secret (endpoint `https://<API host>/api/v1/payment-gateway/webhooks/stripe`). Required with `stripe`; test mode first |
| `PAYMENT_SUCCESS_URL` / `PAYMENT_CANCEL_URL` | `APP_URL/payment-complete?status=…` | Where the payer lands afterwards |
| `DEVICE_RATE_LIMIT_PER_MINUTE` | `60` | Punch pushes per staff attendance device per minute (in memory, per instance) |
| `RATE_LIMIT_STORE` | `memory` | `memory` (per process) or `postgres` (shared across API instances; use it with more than one API server) |
| `DOCUMENTS_STORAGE` | `local` | `local` or `s3` |
| `S3_ENDPOINT` / `S3_REGION` / `S3_BUCKET` | — / `us-east-1` / — | S3-compatible store (empty endpoint = AWS); bucket required with `s3` |
| `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` | — | Required with `s3`; never logged |
| `S3_FORCE_PATH_STYLE` | `false` | `true` for MinIO and most self-hosted stores |
| `CLAMAV_HOST` / `CLAMAV_PORT` / `CLAMAV_TIMEOUT_MS` | — (off) / `3310` / `30000` | ClamAV daemon; setting the host turns scanning on (fail closed) |
| `VEHICLE_LOCATION_RETENTION_DAYS` / `VEHICLE_LOCATION_RATE_PER_MINUTE` | `30` / `60` | Vehicle positions kept, and pushes per tracker per minute |

### Database migrations & seeding

- `pnpm db:migrate` applies Prisma migrations (`prisma migrate deploy`).
- `pnpm db:seed` is additive and idempotent: it never deletes data and refuses to run when `NODE_ENV=production`.
- The permission catalog and managed system roles also sync automatically every time the API boots.

### Docker & CI

- `docker-compose.yml` provides PostgreSQL 18 (UTF-8) for development. `docker-compose.prod.yml` runs the whole system.
- `.github/workflows/ci.yml` runs install → build → typecheck → lint → unit tests → integration tests against a PostgreSQL service.
  It also sets up Python with OR-Tools, runs the solver's unit tests, and uses the same interpreter for the timetable integration tests.
- A second CI job builds the images, starts the whole system, creates the first administrator and signs in.

### Deployment with Docker

1. Copy `.env.production.example` to `.env.production` and fill it in.
2. `docker compose -f docker-compose.prod.yml --env-file .env.production up -d --build`
3. `docker compose -f docker-compose.prod.yml --env-file .env.production logs migrate` shows a link, valid for 24 hours, for
   choosing the first administrator's password.
4. Put a reverse proxy with HTTPS (Caddy, nginx) in front of `127.0.0.1:3000`. Sign-in doesn't work over plain HTTP.

Run step 2 again to update: migrations and new permissions are applied before the API starts. Without Docker, run
`pnpm db:migrate` and `pnpm --filter @school/api db:setup` on each release.

**Backups:** save the database (`pg_dump`) and the `documents` volume together, plus `MFA_ENCRYPTION_KEY`. Test a restore.

**One API server only**, unless the rate limiter gets shared storage: its counters are kept in memory. Queued notifications
are safe with several servers, because each message is claimed in the database before it is sent.

### Regenerating the RBAC matrix

```bash
pnpm --filter @school/shared build && node scripts/generate-rbac-matrix.mjs
```
