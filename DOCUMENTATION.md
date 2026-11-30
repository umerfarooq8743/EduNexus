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

### Running the tests

```bash
pnpm test                                   # unit tests (shared, validation, api, web)
pnpm --filter @school/api test:integration  # API + real PostgreSQL (uses school_erp_test, reset each run)
pnpm --filter @school/web test:e2e          # Playwright E2E (needs the running stack + seed)
pnpm typecheck && pnpm lint
```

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

### Authentication

- Passwords: argon2id (19 MiB memory, t=2). Policy: ≥10 characters and 3 of 4 character classes.
- Sessions: 256-bit random token in an `HttpOnly` cookie; only its SHA-256 is stored. 12 h absolute
  lifetime, 2 h idle timeout, revocable per device or for all devices.
- Lockout: 5 failures ⇒ 15 min lock; generic errors; dummy-hash verification for unknown emails (timing-safe).
- Password reset and invitations use single-use hashed tokens (1 h / 7 days); a reset revokes every session.
- **Not implemented yet:** MFA (TOTP). It's planned for Phase H and isn't claimed.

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

## 4. Database (ERD)

Source of truth: [`apps/api/prisma/schema.prisma`](apps/api/prisma/schema.prisma) and
[`migrations/`](apps/api/prisma/migrations). 24 tables; all primary keys are UUIDv7.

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
| POST | `/:id/suspend`, `/:id/reactivate`, `/:id/revoke-sessions` | `users:manage` C |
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
GET `/audit-logs` (filters: `entityType, entityId, actorUserId, action, module, from, to`), `/audit-logs/:id`, `/audit-logs/timeline/:entityType/:entityId` — `audit_logs:view` C.
GET `/dashboard/overview` — session; each widget is computed only for permissions the user holds.
GET `/health` — public.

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
| Performance Analytics | **all** | **all** | **all** | V X | V X | V | — | V | — | V | V | V | — | — | — | — | — | — |
| Workflow Builder | **all** | **all** | **all** | — | — | — | — | — | — | — | — | — | — | — | — | — | — | — |
| Approvals | **all** | **all** | **all** | **all** | **all** | **all** | **all** | **all** | **all** | — | — | — | — | — | — | — | — | — |
| Report Designer | **all** | **all** | **all** | **all** | V C X | V | V C X | **all** | V C X | — | — | V C X | — | — | — | — | — | — |
| Notifications | **all** | **all** | **all** | **all** | V C | V | — | — | V | V | V | — | — | V | — | — | — | — |
| Library | **all** | **all** | **all** | V | — | — | — | — | — | — | — | — | — | — | **all** | — | — | — |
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
| Human Resources | Staff Attendance | `staff_attendance` | View, Create, Edit, Approve, Reject, Export | Employee check-in/out, overtime and corrections. |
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
| `MAIL_TRANSPORT` | `log` | `log` (development) or `smtp` (requires `SMTP_*`, `MAIL_FROM`) |
| `SEED_DEMO_PASSWORD` | `Demo-Password-2026` | Password for seeded demo users (never in production) |

### Database migrations & seeding

- `pnpm db:migrate` applies Prisma migrations (`prisma migrate deploy`).
- `pnpm db:seed` is additive and idempotent: it never deletes data and refuses to run when `NODE_ENV=production`.
- The permission catalog and managed system roles also sync automatically every time the API boots.

### Docker & CI

- `docker-compose.yml` provides PostgreSQL 18 (UTF-8). Application containers arrive with Phase H.
- `.github/workflows/ci.yml` runs install → build → typecheck → lint → unit tests → integration tests against a PostgreSQL service.
- Both files are provided but have **not** been executed yet (see the audit report).

### Regenerating the RBAC matrix

```bash
pnpm --filter @school/shared build && node scripts/generate-rbac-matrix.mjs
```
