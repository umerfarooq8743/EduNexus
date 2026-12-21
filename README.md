# EduNexus

A modern, secure ERP for single and multi-campus schools: admissions, academics, assessment, fees, accounting, HR and payroll, with role-based access and explainable analytics.

## Stack

- **API:** NestJS, Prisma, PostgreSQL 18
- **Web:** Next.js, React, Tailwind CSS
- **Timetable solver:** Python with Google OR-Tools (CP-SAT)
- **Monorepo:** pnpm workspaces and Turborepo

## Quick start

You need Node.js 24+ and pnpm 10.

```bash
pnpm install
cp apps/api/.env.example apps/api/.env
cp apps/web/.env.example apps/web/.env.local

# Terminal 1: local PostgreSQL on port 5433 (keep it running)
pnpm db:start

# Terminal 2: build, migrate, seed, then start the API on port 4000
pnpm build
pnpm db:migrate
pnpm db:seed
cd apps/api && node dist/main.js

# Terminal 3: web app on http://localhost:3000
cd apps/web && pnpm dev
```

Demo accounts, the timetable solver setup and all environment variables are in [DOCUMENTATION.md](DOCUMENTATION.md).

## Tests

```bash
pnpm test                                    # unit tests
pnpm --filter @school/api test:integration   # API with a real PostgreSQL database
pnpm test:e2e                                # Playwright (needs the running stack and seed data)
pnpm typecheck && pnpm lint
```

## Project status

Not production-ready yet. See [AUDIT_REPORT.md](AUDIT_REPORT.md) for what is finished, what is verified and what remains.
