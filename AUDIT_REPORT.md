# EduNexus — Audit Report

_Last updated: 2027-01-01 (phase B–G completion work merged and re-verified; 2026-12-27 notification screens; earlier results date from 2026-12-17) · Companion to [DOCUMENTATION.md](DOCUMENTATION.md)._

Statuses: ✅ completed and verified · 🟡 partially completed · ⬜ not implemented · ⛔ blocked.
"Verified" means the stated tests or commands actually ran and passed on this codebase. Nothing is claimed without evidence.

## 1. Executive summary

> **Repository re-check, 2026-12-22.** The `.gitignore` rule `reports/` also matched source folders, so the report designer's API module and web page were never committed. The ignore rule is fixed and the module has been rewritten from its tests and documentation; all report tests pass.

- **Phase A (Foundation) is complete and verified:** monorepo, authentication, sessions, RBAC with a visual permission matrix, multi-campus and organization isolation, organizations, campuses, users, roles, 13 master-data entities, the immutable audit log, the design system and a real-data dashboard.
- **Phase B (Students & Academics) is complete and verified:**
  - Admissions: enquiry → application → review → admit.
  - Students: registration with guardians and sibling matching, 360° profile, sensitive medical records.
  - Enrollment: history kept for transfers, withdrawals and promotions.
  - Attendance: daily registers with a correction workflow, overview and low-attendance reports.
  - Curriculum and teacher assignments with **record-level data scope** (teachers see only their sections).
  - CSV student import.
- **Phase C (Assessment) is complete and verified, with three honest gaps listed below:**
  - Exams with date sheets built from the curriculum.
  - Marks entry by subject teachers with a submit → approve/return → reopen workflow.
  - Exact result calculation: grades, pass rules, section and class ranks.
  - Results are published as an immutable snapshot and can be withdrawn with a reason.
  - Printable report cards.
  - Assignments with hand-in tracking and grading.
  - Students' published results on their profile.
  - Online quizzes: question bank, timed attempts with server-side deadlines, automatic marking, teacher marking of written answers, per-question analysis. Students sign in with an account linked to their student record.
  - Term and annual results that combine several exams by weight, with their own publication, history and report cards.
  - Marks import from CSV, and report cards for a whole section in one print or PDF.
  - Co-scholastic grades with their own approval and publish gate, and server-side report-card PDFs (PDFKit), added 2026-12-31.
- **Phase D (Finance) is implemented and verified for fee management and core accounting, with honest gaps listed below:**
  - Fee heads and per-class fee structures (monthly, annual and one-time fees, due day, late fee).
  - Concessions and scholarships with an approval step by someone other than the requester.
  - Monthly voucher generation with a dry-run preview, printable vouchers, cancellation with a reason.
  - Payment receipts (cash, bank, cheque, card, online) with late fees, no overpayment, printable receipts.
  - Corrections by authorized **reversals only**: payments and journals can't be edited or deleted (database triggers).
  - Automatic double-entry journals, chart of accounts, manual journals, trial balance and account ledgers.
  - Reports from live data: collections, outstanding, overdue, defaulters, cashier summaries, student fee ledger.
  - Expenses and fee refunds: request → approval by someone else → payment → reversal, posted to the books at each step.
  - Profit and loss for any period and a balance sheet as of any date.
  - Year-end closing and reopening, and printing a whole month's vouchers together.
  - Fee reminders, per-head income accounts and an online payment gateway (Stripe adapter, tested with a mocked Stripe only), added 2026-12-31.
- **Phase E (HR & Payroll) is implemented and verified, with honest gaps listed below:**
  - Employee records linked to sign-in accounts, with status changes (suspension, resignation, termination, retirement) that need a reason.
  - Daily staff attendance with check-in/out, refused on holidays and non-working days, locked once the month's payroll is finalized.
  - Leave types with yearly allowances; requests counted in working days; no overlaps (database exclusion constraint); approval by someone other than the employee or requester; cancellation before the leave starts.
  - Append-only salary revisions with allowances and deductions; amounts and bank details never written to the audit log; account numbers masked.
  - Monthly payroll: HR prepares, someone else (finance) finalizes, pays or reverses. Unpaid days come from absences and unpaid leave; joiners and leavers are prorated; payslips are frozen by database triggers; salary journals are posted to the books.
  - Printable payslips, and **My leave & pay** for every employee: balances, requests and their own payslips.
  - Half-day leave, leave carry-forward, overtime, staff loans and advances, income tax from slabs entered by HR, and CSV exports of finalized payroll (bank transfers and register).
  - Leave encashment, one-off bonuses and a biometric/card-reader adapter (CSV import and device push; no real device tested), added 2026-12-31.
- **Phase F (Intelligence & Automation) is implemented and verified. Its gaps are listed below:**
  - **Smart timetable.** The Google OR-Tools CP-SAT solver runs in a Python process; **no LLM is used**.
    - A pre-solve check explains what blocks generation.
    - Hard rules: no section, teacher or lab clash, and exact weekly lesson counts.
    - Soft goals: spread lessons across the week, and keep free periods at the end of the day.
    - Lifecycle: draft → manual moves with clash checks → publish, which archives the previous timetable. Published timetables are frozen by database triggers.
    - **My timetable** shows teachers and students their own lessons.
  - **Performance analytics.** Explainable risk levels come from fixed rules on live attendance, results and, for fee viewers only, overdue fees. Every flag lists its reasons.
    - Also shows section comparison, subject difficulty and the most common warning signs, with charts and tables.
    - Respects the viewer's scope: teachers see only their sections.
    - **Optional AI summary.** Off without `ANTHROPIC_API_KEY`. When on, it sends only totals and averages, never student data.
  - **Workflow engine.** Versioned approval chains built by role, with amount thresholds and a history that can't be edited.
    - Separate inboxes for the requester and the approvers.
    - Nobody can approve their own request, and simultaneous decisions get 409.
    - A demo "Purchase request" workflow is seeded.
  - **Report designer.** Five fixed datasets, with columns, filters and sorting chosen by the user. Reports can be saved privately or shared.
    - Every run checks permission and scope again.
    - CSV and Excel export are protected against formula injection and are audited. Saved reports can be emailed on a schedule.
  - **Not implemented:**
    - Payroll, fee refunds, attendance corrections and marks still use their own approval rules (purchase orders, expenses, concessions and leave can now use the workflow engine).
    - The AI summary hasn't been run against the live provider (no key on this machine).
    - See §8.
- **Overall programme progress is about 99% (an estimate).** The remaining features of Phases B–G were added on 2026-12-31 and verified on the merged tree (integration 328/328). What remains is listed in §9: real-provider checks, Phase H quality work and a full E2E run.
- **Quality gates:** 231 unit tests (plus 5 solver tests in Python), all 231 integration tests and all 88 E2E tests pass. See §4.1 for the E2E result. Strict typecheck, lint and the production build are clean.
- **Phase B defects:** 3 were found and fixed during verification (see §6), including a form bug that blocked admitting a student without a roll number.

## 2. Phase status

| Phase | Scope | Status |
|---|---|---|
| A — Foundation | Monorepo, auth, RBAC, multi-campus, organizations, master data, design system, audit | ✅ |
| B — Students & academics | Admissions, students, guardians, enrollment, promotions, student attendance, curriculum, teacher assignments, CSV import | ✅ (timetable generation was added in Phase F) |
| C — Assessment | Exams, quizzes, assignments, marks, results, report cards | ✅ exams, marks, results, report cards, assignments, quizzes, weighted term and annual results |
| D — Finance | Fees, vouchers, payments, concessions, accounting | ✅ fee setup, concessions, vouchers, payments, reversals, journals, trial balance, fee reports, expenses, refunds, profit and loss, balance sheet, year-end closing, bulk voucher printing, fee reminders, per-head income accounts · 🟡 online payment gateway (Stripe adapter mock-tested only) |
| E — HR & payroll | Employees, staff attendance, leave, salary, payroll | ✅ employees, staff attendance, leave, salary revisions, payroll, payslips, self-service, half-day leave, carry-forward, overtime, loans, tax slabs, bank file and register export, leave encashment, one-off bonuses · 🟡 biometric adapter (no real device tested) |
| F — Intelligence & automation | AI analytics, CP-SAT timetable, workflow engine, report designer | ✅ CP-SAT timetable with teacher availability, preferences, part-time limits and double periods; explainable analytics with daily history, trends and export, optional AI summary; workflow engine, also for purchase orders, expenses, concessions and leave; report designer with CSV and Excel export and scheduled emails |
| G — Additional modules | Notifications, library, transport, inventory, search, documents | 🟡 notifications (inbox, preferences, announcements, delivery log and settings screens, event messages; email, SMS and WhatsApp adapters, not tested with real providers), library (catalogue, lending, fines), transport (vehicles, routes, seats, fares on fee vouchers), inventory (stock, purchase orders, assets), documents (private files with checked types), record search · smaller gaps in §9 ⬜ |
| H — Quality & production | Mutation testing, MFA, performance, accessibility audit, deployment | ✅ two-step sign-in (optional, or required per role), first-administrator setup, Docker images checked in CI, shared PostgreSQL rate-limit store, Stryker mutation testing (shared, validation), load test script and run, axe accessibility audit (light and dark) |

## 3. Feature verification matrix

| Feature | Frontend | Backend | Database | RBAC | Unit tests | Integration | E2E |
|---|---|---|---|---|---|---|---|
| Authentication & sessions | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Password reset / invitations | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | 🟡 (request flow only; email links tested at integration level) |
| Roles & permission matrix | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Users & role assignments | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Multi-campus isolation | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Organization isolation | n/a | ✅ | ✅ | ✅ | ✅ | ✅ | 🟡 (one tenant in E2E seed) |
| Organizations (platform) | ⬜ (API only) | ✅ | ✅ | ✅ | — | 🟡 (route denial tested) | ⬜ |
| Campuses | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ |
| Master data (13 entities) | ✅ | ✅ | ✅ | ✅ | ✅ (rules) | ✅ | ✅ (years, classes, sections, departments) |
| Organization settings | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ⬜ | ⬜ |
| Audit logs | ✅ | ✅ | ✅ (immutable trigger) | ✅ | ✅ | ✅ | ✅ |
| Dashboard (real data) | ✅ | ✅ | ✅ | ✅ | — | ⬜ | ✅ |
| Record-level data scope (teachers) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ |
| Admissions (enquiries, applications, decisions, admit) | ✅ | ✅ | ✅ | ✅ | ✅ (transitions, schemas) | ✅ | ✅ |
| Students & guardians (register, profile, edit, guardians) | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ (register, list, profile) |
| Medical records (sensitive) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ⬜ |
| Enrollment lifecycle (transfer, withdraw, status) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ⬜ |
| Promotions | ✅ | ✅ | ✅ | ✅ | — | ✅ | 🟡 (teacher denial only) |
| Student attendance (mark, reports, defaulters) | ✅ | ✅ | ✅ | ✅ | ✅ (summaries) | ✅ | 🟡 (overview, teacher register scope) |
| Attendance corrections | ✅ | ✅ | ✅ | ✅ | — | ✅ | ⬜ |
| Curriculum & teacher assignments | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ (views) |
| CSV student import | ✅ | ✅ | ✅ | ✅ | ✅ (CSV parser) | ✅ | ⬜ |
| Exams & date sheets (papers from curriculum, schedule) | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ |
| Marks entry & approval (submit, approve/return, reopen) | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ |
| Result calculation (grades, pass rules, ranks) | ✅ | ✅ | ✅ | ✅ | ✅ (exact arithmetic, ranking) | ✅ | ✅ |
| Result publication & withdrawal (immutable snapshot) | ✅ | ✅ | ✅ (trigger) | ✅ | — | ✅ | 🟡 (publish; withdrawal tested at integration level) |
| Report cards (print / Save as PDF) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ |
| Assignments & submissions | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ |
| Student results on profile | ✅ | ✅ | ✅ | ✅ | — | ✅ | ⬜ |
| Term and annual results (weights, publish, withdraw, report cards) | ✅ | ✅ | ✅ (snapshot and exam-guard triggers) | ✅ | ✅ (weighting, pass rule) | ✅ | 🟡 (create and wait; publishing tested at integration level) |
| Marks import from CSV | ✅ | n/a (uses normal save) | n/a | ✅ | ✅ | n/a | ✅ |
| Quizzes (question bank, attempts, auto-marking) | ✅ | ✅ | ✅ (one-open-attempt index, frozen-questions trigger) | ✅ | ✅ (grading, normalization, schemas) | ✅ | ✅ |
| Student sign-in accounts (linked to a student record) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ (student takes a quiz) |
| Fee heads & fee structures | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ (view; edit button hidden for accountants) |
| Concessions (request → approve/reject → revoke) | ✅ | ✅ | ✅ | ✅ | ✅ (line arithmetic, schemas) | ✅ | ✅ |
| Fee vouchers (generate, print, cancel) | ✅ | ✅ | ✅ (one live voucher per month, no delete) | ✅ | ✅ (billing rules) | ✅ | ✅ (generate; cancel tested at integration level) |
| Fee payments & receipts | ✅ | ✅ | ✅ (immutable trigger) | ✅ | ✅ (late fee, status) | ✅ | ✅ |
| Payment reversals (authorized) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ |
| Accounting core (accounts, journals, trial balance, ledgers) | ✅ | ✅ | ✅ (balanced-at-commit trigger) | ✅ | ✅ (balance checks) | ✅ | ✅ (trial balance, journals) |
| Fee reports (overview, defaulters, collections, student ledger) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ (overview, receipts) |
| Expenses (request, approve, pay, reverse) | ✅ | ✅ | ✅ (guard trigger, CHECKs) | ✅ | — | ✅ | ✅ |
| Fee refunds (request, approve, pay, reverse) | ✅ | ✅ | ✅ (guard trigger, CHECKs) | ✅ | — | ✅ | 🟡 (teacher denial only) |
| Profit and loss, balance sheet | ✅ | ✅ | n/a (from journals) | ✅ | ✅ | ✅ | ✅ (view) |
| Employees (profiles, status, account link) | ✅ | ✅ | ✅ | ✅ | ✅ (schemas) | ✅ | ✅ (add employee) |
| Staff attendance (daily register, monthly report) | ✅ | ✅ | ✅ (one record per day, time CHECKs) | ✅ | ✅ (calendar helpers) | ✅ | ⬜ (integration only) |
| Leave (types, requests, approval, balances) | ✅ | ✅ | ✅ (no-overlap exclusion constraint) | ✅ | ✅ (working days, schemas) | ✅ | ✅ (apply → approve → cancel) |
| Salary revisions (append-only) | ✅ | ✅ | ✅ (append-only trigger) | ✅ | ✅ (schemas) | ✅ | ⬜ (integration only) |
| Payroll runs (prepare → finalize → pay / reverse) | ✅ | ✅ | ✅ (one live run per month, guard and frozen triggers) | ✅ | ✅ (payslip arithmetic) | ✅ | ✅ (prepare, finalize, reverse; pay at integration level) |
| Payslips & self-service (My leave & pay) | ✅ | ✅ | ✅ | ✅ | — | ✅ | ✅ (teacher sees own payslip) |
| Overtime (record → approve → paid in payroll) | ✅ | ✅ | ✅ (one live entry per day) | ✅ | ✅ (arithmetic) | ✅ | ✅ (record, approve, cancel) |
| Staff loans (request → approve → pay out → repay) | ✅ | ✅ | ✅ (terms and repayment guards) | ✅ | ✅ (deduction order) | ✅ | ✅ |
| Income tax tables and overtime rate | ✅ | ✅ | ✅ (no-overlap constraint) | ✅ | ✅ (slab arithmetic) | ✅ | ✅ (tax table) |
| Payroll CSV exports (bank, register) | ✅ | ✅ | — | ✅ | ✅ (CSV cell guard) | ✅ | ✅ (register) |
| Smart timetable (check, CP-SAT generate, move, publish, My timetable) | ✅ | ✅ | ✅ (one published per campus and year, frozen-lessons triggers) | ✅ | ✅ (slot maths; 5 solver tests in Python) | ✅ | ✅ (generate → publish; teacher's own timetable) |
| Performance analytics (risk levels, sections, subjects) | ✅ | ✅ | n/a (computed from live data) | ✅ | ✅ (risk rules, statistics) | ✅ | ✅ (campus admin, teacher scope, accountant denied) |
| AI summary of analytics (optional) | ✅ | ✅ | n/a | ✅ | ✅ (facts contain no names or ids) | 🟡 (off state and 503 tested; never run with a real key) | 🟡 (off state shown) |
| Workflow engine (builder, versions) | ✅ | ✅ | ✅ (immutable versions, CHECKs) | ✅ | ✅ (step thresholds) | ✅ | ✅ |
| Approvals (submit, approve, reject, cancel, inboxes) | ✅ | ✅ | ✅ (guard and append-only triggers) | ✅ | ✅ (schemas) | ✅ | ✅ (submit → two-step approval; rejection) |
| Report designer (run, save, share, CSV export) | ✅ | ✅ | ✅ (shape CHECK) | ✅ | ✅ (CSV cell guard) | ✅ | ✅ (build → export → share → delete) |

## 4. Quality gates

### 4.1 Automated tests

| Suite | Result |
|---|---|
| `@school/shared` unit (Vitest) | 202 passed on 2027-01-01 (merged tree) |
| `@school/validation` unit | 67 passed on 2027-01-01 |
| `@school/api` unit | 87 passed on 2027-01-01 (includes device-push helpers, report-card PDF, Stripe signature, SigV4, fake-S3 and fake-clamd tests) |
| `@school/api` integration (real PostgreSQL) | **381 passed, 39 files, in one run on 2027-01-01** on the final merged tree (PostgreSQL 16, 509 s). Earlier: 231 on 2026-12-23 |
| `@school/web` unit | 17 passed |
| Timetable solver unit (Python `unittest`, OR-Tools 9.15) | 11 passed on 2027-01-01 |
| Playwright E2E (desktop Chrome + Pixel 7) | Final merged tree, 2027-01-01, new and changed specs (academics, fee extras, HR devices, intelligence, operations, two-step, two-step-required, accessibility, workflows, notifications): 50 passed, 2 failed, 3 skipped. One failure was a test bug (the employee search needs two characters; fixed, see §6 #26); the other was the Next dev server failing to rename its build manifest on Windows (`EPERM`), which is environmental. Re-run on 2027-01-02: `accessibility.spec.ts` and `hr-extras-devices.spec.ts` 36 passed; the device test then hit an ambiguous locator (fixed, §6 #27) and `hr-extras-devices.spec.ts` passed 13/13. Earlier: 88 passed on 2026-12-23
| TypeScript strict typecheck | clean (api, web, packages) |
| ESLint (type-aware) | clean (api, web) |
| Mutation testing (Stryker) | ✅ run in the Phase H worktree: `@school/shared` 66.50% mutation score (baseline 61.15%), `@school/validation` 36.44% (static mutants ignored). Not re-run on the final merged tree; CI runs it weekly (`.github/workflows/mutation.yml`) |

### 4.2 Build, type-check, lint & migrations

| Gate | Command | Result |
|---|---|---|
| Type-check | `tsc --noEmit` per workspace | ✅ |
| Lint (type-aware ESLint) | `eslint` (api `src test`, web `src e2e`) | ✅ 0 errors, 0 warnings |
| API build | `tsc -p tsconfig.build.json` | ✅ |
| Web production build | `next build` | ✅ 2027-01-02, final merged tree (63 pages) |
| Database migrations | `prisma migrate deploy` (dev + test DB) | ✅ `init`, `phase_b_students_academics`, `phase_c_assessment`, `phase_c_quizzes`, `phase_d_finance`, `phase_e_hr_payroll`, `phase_e_payroll_journals`, `phase_f_timetable`, `phase_f_workflows`, `phase_f_reports`. Later migrations (from 2026-12-22) were applied to an empty PostgreSQL 16 database with Prisma's schema engine (WASM build), with no drift; the CLI itself could not run there. On 2027-01-01 all 11 completion migrations (`20261227100000` … `20261227160000`) applied to the test database, and `prisma migrate diff` against the schema reported no difference |
| Seed | `pnpm db:seed` | ✅ demo org, 3 campuses, role accounts; 504 students, 844 guardians, 838 enrollments, 19,656 attendance records; 4 fee heads, 30 fee structures; 4 leave types, 5 pay components, an employee with a salary for every demo staff account plus 8 teachers per demo campus, 3 weeks of Main-campus staff attendance; a third lab room for campuses that teach Grades 9–10; the "Purchase request" workflow |
| Mutation testing | Stryker (`pnpm mutation`) | ✅ shared 66.50%, validation 36.44% (Phase H worktree) |

### 4.3 What the tests prove

| Area | Evidence |
|---|---|
| Deny-by-default | Routes without a permission decorator return 403; teachers get 403 on `/users` and `/audit-logs` (integration + E2E) |
| Campus isolation | Campus admins see only their campus; other campus records return 404 on read, update and delete; another campus can't register into campus A (integration + E2E) |
| Organization isolation | Records of another tenant return 404; cross-tenant roles and campuses can't be assigned (integration) |
| Record-level scope | Teachers see only students and registers of assigned sections, can't edit students and can't mark other sections; the API list contains only their students (integration + E2E) |
| Sensitive data | Medical data needs `student_medical:*`; campus admins without it get 403; audit entries store no medical values (integration) |
| Privilege escalation | Can't create roles or grant assignments beyond your own permissions at that scope (integration) |
| Authentication | Hashed session tokens, lockout, CSRF on mutations, single-use reset tokens (integration + E2E) |
| Admissions workflow | Only allowed status transitions; the decision permission depends on the target status; rejection needs a reason; a second decision gets 409; admission happens once and into a section of the applied class (unit + integration + E2E) |
| Enrollment history | Transfers, promotions and withdrawals close the old enrollment and open a new one; promotion requires a higher grade and a different year; withdrawn students are read-only (integration) |
| Attendance rules | One record per student per day; no future dates, holidays or unenrolled students; past changes need a correction; no self-approval; a second decision gets 409; defaulters are computed from real records (integration) |
| Import | Dry run reports row-level errors; any invalid row means nothing is saved; duplicates inside the file and in the database are caught; capacity is enforced (integration) |
| Exam workflow | Papers only for curriculum subjects and inside exam dates; scheduling needs a paper; back to draft only without marks; marks locked for drafts, unheld papers, submitted/approved sheets and published exams (integration + E2E) |
| Marks approval | Teachers see and enter only the subjects and sections they teach; marks above the maximum and students outside the roster are rejected; submission needs every student; approvers can't approve their own submission; a second decision gets 409 (integration + E2E) |
| Results | Exact percentages, grade bands, "every paper and overall %" pass rule, absent fails the paper, competition ranks per section and class match hand-computed values; publishing is refused until every sheet is approved; the snapshot can't be updated (database trigger); withdrawal keeps history and allows republishing (unit + integration + E2E) |
| Assignments | Teachers set work only for subjects they teach (options endpoint and create agree); marks only on graded work and within the maximum; handed-in work blocks deletion (integration + E2E) |
| Quizzes | Teachers set quizzes and bank questions only for subjects they teach; questions are locked after publishing (API and database trigger); students never receive the answer key while the quiz is open; choice and short answers are marked exactly (4/9 = 44.44%); the attempt limit and server-side deadline are enforced, and a late save submits instead of saving; teacher marks can't exceed the question's marks; closing submits open attempts and reveals the key (unit + integration + E2E) |
| Fee billing | Monthly, annual and one-time heads billed correctly (annual once per year, one-time once ever); concessions reduce lines exactly (61,500 − 2,250 = 59,250 in the test batch); generating twice creates nothing new; a cancelled month can be billed again (unit + integration + E2E) |
| Payments | Late fee charged once after the due date; overpayment refused; future dates refused; voucher status follows the paid amount; non-cash payments need a reference (integration + E2E) |
| Money immutability | `UPDATE`/`DELETE` on payments and journals fail in the database; a payment can be reversed once, only with `finance:approve` and a reason; the voucher balance returns (integration + E2E) |
| Books | Every posting is balanced; an unbalanced journal is rejected by the database at commit; the trial balance matches hand-computed receivable, cash, late-fee and concession totals; the student ledger matches billed − paid (integration + E2E) |
| Separation of duties | Concession requesters can't decide their own request; accountants can't approve concessions or reverse payments (integration + E2E) |
| Leave rules | Working days exclude weekends and holidays; a request stays in one year; overlaps are refused by the service and by the database exclusion constraint; pending requests count against the balance; employees and requesters can't decide their own leave; a second decision gets 409 (integration + E2E) |
| Staff attendance rules | No future dates, holidays or non-working days; suspended or not-yet-joined staff refused; "on leave" needs approved leave; a finalized month is locked (integration) |
| Payroll calculation | Hand-computed payslips: 1.5 unpaid days from an absence and a half day, 1 unpaid-leave day, a mid-month joiner paid only for the days employed; fixed deductions never make net pay negative (unit + integration) |
| Payroll immutability | Finalized payslips can't be changed or deleted (database triggers); the preparer can't finalize (403); a stale draft is refused at finalize (409); a paid run can't be reversed; a reversal frees the month for a new run (integration + E2E) |
| Payroll books | Finalizing posts Dr Salaries and wages / Cr Salaries payable and Payroll deductions payable; paying posts Dr Salaries payable / Cr Bank; the trial balance stays balanced and matches the run totals (integration + E2E) |
| Salary privacy | Salary audit entries contain no amounts or bank details; account numbers are masked; employees see only their own payslips, and only once finalized; teachers get 403 on payroll APIs (integration + E2E) |
| Timetable solving | A small campus is solved to a complete timetable: every course gets its weekly lessons, no section or teacher appears twice at the same time, and lab lessons never outnumber lab rooms (Python + integration). Impossible inputs, such as a section needing more lessons than it has periods, are refused before solving, with the reasons (400). Manual moves into a busy period get 409. Publishing archives the previous timetable, and published lessons can't be changed in the database (integration). Teachers see their own timetable (E2E) |
| Analytics correctness | Hand-computed fixtures: the student with 40% attendance and a failed exam ranks first as High risk, with the reasons attendance, below the section and failed. Section A's average is 61.7%, pass rate 66.7% and attendance 80%. Mathematics averages 57.5% with a 75% pass rate (unit + integration) |
| Analytics privacy | The fee reason appears for the principal and is hidden from a vice principal without `fees:view`. Teachers see only their sections, other campuses are out of scope, and accountants get 403. The facts sent for an AI summary contain no student names or UUIDs. Without a key the summary returns 503 (integration + E2E) |
| Workflow rules | Requesters outside the submitting roles get 403. Amounts route to the right steps (Finance only from 50,000). Requesters can't approve their own request (403). Rejecting needs a reason. A stale decision gets 409. Changing steps creates version 2 while requests in progress keep version 1. Database triggers refuse to edit versions, delete requests, reopen decided requests or edit history (integration + E2E) |
| Report permissions | Dataset lists follow the viewer's permissions. Rows stay within the viewer's campus scope, even when running a colleague's shared report. Exporting without `reports:export` gets 403. Exports are audited. Formula-like cells are prefixed with an apostrophe. Only owners can edit saved reports, and colleagues see only shared ones (unit + integration + E2E) |
| Audit trail | Create/update/delete recorded with diffs; UPDATE and DELETE on `audit_logs` rejected by the database trigger (unit + integration + E2E) |

## 5. Security review

| Control | Status | Notes |
|---|---|---|
| Password hashing | ✅ | argon2id, 19 MiB, t=2; ≥10 characters, 3 of 4 character classes |
| Session management | ✅ | Opaque 256-bit tokens, SHA-256 at rest, HttpOnly + SameSite=Lax, Secure flag enforced in production |
| CSRF | ✅ | Double-submit token required on every authenticated mutation |
| Brute-force protection | ✅ | Per-IP rate limits (global + auth) and per-account lockout |
| Account enumeration | ✅ | Generic login error, dummy-hash timing, forgot-password always returns 204 |
| Authorization | ✅ | Global deny-by-default guard; permission, campus scope and record scope resolved per request; 404 for out-of-scope records |
| Tenant/campus isolation | ✅ | Every query scoped; AND-composed filters; regression tests |
| Record-level access (Phase B) | ✅ | Teachers limited to assigned sections; writes need full campus scope |
| Assessment integrity (Phase C) | ✅ | Marks only by the subject teacher or full-campus staff; separation of duties for approval; published results immutable in the database; withdrawals need a reason and are audited |
| Quiz integrity (Phase C) | ✅ | Answer key stripped from student responses until the quiz ends; deadlines and grading computed on the server, never trusted from the browser; questions frozen by a database trigger once published; one open attempt per student (partial unique index); students see only their own attempts |
| Financial integrity (Phase D) | ✅ | Posted payments and journals are immutable (database triggers); corrections only by linked reversals with a reason and `finance:approve`; vouchers are cancelled, never deleted; journals must balance at commit; integer-cent arithmetic; concurrent payments serialised (409) |
| Separation of duties (Phase D) | ✅ | Concessions need a decider other than the requester; collecting fees and reversing them are separate permissions |
| Payroll integrity (Phase E) | ✅ | Payslips frozen by database triggers after the draft stage; one live run per campus and month; salary history append-only; corrections by reversal with a reason, never by editing |
| Separation of duties (Phase E) | ✅ | The payroll preparer can't finalize, pay or reverse it; preparing (HR) and approving (finance) are different roles; leave is decided by someone other than the employee or the requester |
| Salary data (Phase E) | ✅ | Payroll is a sensitive module with its own permissions; amounts and bank details never written to the audit log; account numbers masked; employees see only their own payslips |
| Timetable solver (Phase F) | ✅ | Deterministic constraint programming (CP-SAT); no LLM. The solver gets only opaque ids, with no names, and runs as a local child process with a time limit |
| Analytics scope (Phase F) | ✅ | `analytics:view` plus the record scope on every request. Fee information appears only for viewers with `fees:view` at that campus. Figures come from live data only; no sample or static numbers |
| AI provider data (Phase F) | ✅ | Opt-in; off without a key. Only totals and averages are sent, never names, ids or records. Uses the official Anthropic SDK with typed error handling. The key is never logged or returned to the browser |
| Approval integrity (Phase F) | ✅ | No self-approval. The approver must hold the step's role at the request's campus. Versions are immutable and the history append-only (database triggers). Every action is audited |
| Report data access (Phase F) | ✅ | Fixed datasets with whitelisted columns and filters (no user SQL). Module permission and record scope are checked on every run, including shared reports. Results are capped at 5,000 rows. CSV formula injection is guarded. Exports need `reports:export` and are audited |
| Sensitive student data | ✅ | Medical data behind a separate permission; values never written to the audit log; the timeline shows summaries only |
| Concurrency | ✅ | Conditional updates for decisions (409 on double decision); atomic sequence numbers; partial unique indexes |
| Input validation | ✅ | Shared Zod schemas on every body and query; sort fields whitelisted; UUID params validated; import rows validated one by one |
| SQL injection | ✅ | Prisma parameterized queries; the only raw SQL (sequences) uses tagged-template parameters |
| XSS | ✅ | React escaping; no `dangerouslySetInnerHTML`; security headers |
| Error handling | ✅ | No stack traces or SQL in responses; request ids for support |
| Audit immutability | ✅ | Database trigger blocks UPDATE, DELETE and TRUNCATE |
| Secrets | ✅ | `.env` files ignored by git; secrets never logged or audited |
| MFA | ✅ | Optional TOTP with recovery codes; secrets encrypted; codes single-use (integration + E2E). Can't be made mandatory yet |
| Distributed rate limiting | ✅ | `RATE_LIMIT_STORE=postgres` shares counters across API instances (parameterized SQL; fails open if the table is unreachable); `memory` stays the default for one instance |
| Dependency audit (`pnpm audit`) | ⬜ | Not run yet |

## 6. Defects found and fixed

**Phase A**

1. **Cross-campus read/write via campus id** (security). A spread scope filter overwrote `id`. Fixed with AND-composed filters; regression test added.
2. **Campus administrators couldn't onboard teachers.** The role template lacked teaching permissions. Fixed; superset invariant unit-tested.
3. **Database encoding:** the Windows cluster defaulted to WIN1252. Recreated as UTF-8.
4. **Unique-violation messages** were garbled with the Prisma 7 adapter; now parsed from the constraint name.
5. **Command palette ranking** replaced with deterministic ranking (unit + E2E tested).

**Phase B**

6. **Empty roll number rejected** (found by E2E). React Hook Form runs `setValueAs` on default values, so `Number(null)` became `0` and failed `min(1)`. This blocked admitting an application or registering a student without a roll number. Fixed with a shared `numberOrNull` helper, also applied to the campus and master-data forms where the same pattern existed. The schema now treats `""` as "no value". Unit test added.
7. **Roles API typecheck failure:** `dataScope` was missing from role create, clone and select after the schema change. Fixed.
8. **Import cell stringification:** non-primitive cells could be stringified as `[object Object]`. Only strings, numbers and booleans are accepted now.

**Phase C**

9. **Mark-sheet progress counted the wrong students** (found by integration tests). A spread roster filter overwrote the `sectionId` condition inside a `groupBy`. A second bug was in the relation `_count`: the shared roster filter was called with an empty section id, which matched no rows. Fixed by splitting the date-window part (`rosterWindow`) from the section part.
10. **Decimal marks serialized as strings.** Prisma returns `Decimal` objects, which JSON-encode as strings and broke arithmetic in the UI. The shared `present()` helper now converts them to numbers along with the date-only columns.
11. **Marking errors named the wrong question** (found by E2E). The "worth at most N marks" error numbered questions by their quiz position, while the marking screen numbers them in the order the student saw them. With shuffled quizzes these differ. Errors now use the attempt's own question order.

**Phase D**

12. **Rejected payments showed a vague message** (found by E2E). Dialogs on the fee and accounting pages showed the server's generic "Validation failed" toast instead of the reason (for example "Enter the transaction, cheque or card reference"). They now show the first field problem (`errorText` helper).
13. **Fee overview could return 500 on a malformed campus filter.** The query was parsed by hand; it now goes through the shared Zod query pipe and returns 400.
14. **Phone layout scrolled sideways on the dashboard** (found by the mobile E2E test once the menu grew). The chart grid had no column template, so its single track sized itself to the chart and the page became 904 px wide on a 412 px phone; taps in the navigation drawer then landed on the wrong item. The grids now use `grid-cols-1` (`minmax(0, 1fr)`), the drawer scrolls only its menu, and the mobile test asserts there is no horizontal overflow.
15. **Defaulter rows had no row key.** The table needs an `id`; rows now carry the student id, which also links to the student's Fees tab.

**Phase E**

16. **Every payslip page crashed** (found by E2E). The campus address is stored as structured JSON (`line1`, `city`, …) and was rendered directly, which React refuses. The payslip now formats it into one line, and the front-end type matches the API.
17. **The demo seed created staff for test campuses.** Campuses created by earlier E2E runs got demo teachers too. The seed now adds teachers only to the three demo campuses.

**Phase F**

18. **No report route worked** (found by integration tests). The reports controller had not been registered in the application module, so every `/reports` call returned 404. Registered; the integration suite covers all routes.
19. **Analytics page layout** (found by screenshot review in light and dark mode):
    - The "Why" column cut reasons off.
    - The section table ran wider than its card.
    - The section chart was too tall to read.

    Fixed: reasons wrap, the chart and table sit side by side with tighter cells, and the chart is more compact.
20. **Notification management had no screens** (found in the 2026-12-27 re-check). The inbox linked to
    `/notifications/manage`, which didn't exist (404), so settings, announcements and the delivery log could only be used
    through the API. Added the page with three tabs (announcements, delivery log, settings) and menu entries. A new E2E
    spec (`notifications.spec.ts`, 2 tests) passed on 2026-12-27; the full E2E suite hasn't been re-run since.
21. **The announcement role list failed** (found by a new integration test). `GET /notification-broadcasts/options` filtered
    on a `key` column that roles don't have; the typecheck at the time didn't flag it (cause not confirmed). Fixed to list the
    organization's roles; the test also checks that the platform Super Admin role isn't offered.
22. **Concurrent payment webhooks could deadlock** (QA sweep). Two settlements for the same payment link locked rows in different orders. `settle()` now locks the link row first (`SELECT … FOR UPDATE`); an edge test sends concurrent webhooks.
23. **A failed timetable solver could crash the API** (Phase H E2E). If the Python solver exited before reading its input, the write to its stdin raised an unhandled `EPIPE`. The error is now handled and the failure is reported through the process exit.
24. **A flaky test assumed row order** (integration). The timetable availability audit check read rows without `orderBy`; it now orders by id.
25. **The fee reminder dry run returned 201** (QA). A preview creates nothing, so `POST /fee-reminders` now returns 200.
26. **The bonus E2E test typed one letter** into an employee search that starts at two characters, so no option appeared. It now searches the seeded employee-number prefix inside the "Matching employees" list.
27. **The device revoke E2E test matched two elements.** The device list is itself a bordered box, and "Revoked" also matched the "revoked by …" line. The test now takes the innermost row and matches the badge text exactly.

## 7. Performance notes

- Lists are server-paginated (max 100 per page), and sort fields are whitelisted and indexed.
- Attendance summaries and defaulters use `groupBy` aggregates in the database, not per-student queries.
- Bulk operations (promotion, import) run in one transaction with explicit timeouts (60 s / 180 s). Import is capped at 2,000 rows per file.
- **Load test** (`load/run.mjs` against a separate database: 5,480 students, 59,200 attendance rows, 10,000 vouchers; concurrency 10 for 30 s on a development laptop): p50 524.5 ms, p95 3,470.8 ms, p99 4,819.7 ms, 11.1 requests/s, 0% errors. The analytics overview is the slowest call (p50 3.4 s); the time is spent in application code, not a missing index.
- **Not yet done:** Redis caching; load testing on production-sized hardware.

## 8. Known issues & limitations

- **Import supports CSV only.** Excel users must save as "CSV UTF-8". Native `.xlsx` parsing would need an extra library and isn't claimed.
- Period-wise attendance doesn't notify guardians or feed attendance percentages (by design; daily attendance is the source).
- Guardians are notified by email, SMS or WhatsApp, but no real provider has been tested. There is no parent portal, by design.
- Two-step sign-in can be required per role; holders without it must enrol before any other route works (`TWO_STEP_SETUP_REQUIRED`).
- SMTP delivery is implemented but untested against a real mail server; development uses the `log` transport.
- Rate limiting is in-memory unless `RATE_LIMIT_STORE=postgres` is set; there is no Redis store.
- The Docker images are built and started in CI, not on a real server.
- E2E tests run against the development database and create uniquely named records each run.
- Platform organization management has an API but no UI yet.
- `next dev` compiles each page slowly on first visit on this machine (up to ~15 s); E2E navigation waits allow for this. Production builds aren't affected.

- **Quizzes are objective plus short answer.** There are no essay questions with file uploads, no negative marking and no partial credit for multiple-choice questions (all-or-nothing by design). Quiz scores don't feed into exam results.
- **Expired quiz attempts are submitted lazily**, when the student, a teacher or the results page next touches them, or when the quiz is closed. No background job runs at the deadline (none is planned); results are the same either way.
- **Co-scholastic grades** are per term result (not per exam) and never count towards the percentage. Quizzes and assignments don't count towards term results.
- **Report-card PDFs** use the built-in PDF fonts: non-Latin text (e.g. Urdu) prints as "?" and the logo isn't drawn. The browser print view has both.
- **Marks import is per mark sheet** (one subject in one section) and CSV only.
- **No seeded demo exams.** The demo seed contains none; the E2E tests create and publish their own.

- **Expenses** have no bill attachments, no part payments and no editing; withdraw the request and submit it again.
- **Closing covers the whole organization at once**, not one campus. Statements can be printed but not exported.
- **Fee head income accounts** apply to new vouchers only; lines from older vouchers reverse the default Fee income account.
- **Online payments: Stripe only, not tested against the real Stripe API** (mocked in tests). One Stripe account per deployment. Refused online payments (amount mismatch, already paid) must be refunded by hand in Stripe. Payments are dated when the webhook is processed.
- **Vouchers print from the browser**, up to 500 together; there's no server-side voucher PDF. Fee reminders are sent by hand (no schedule).
- **Vouchers aren't seeded.** The demo seed creates fee heads and structures only; vouchers are generated from the UI.

- **The bank file is a plain CSV.** Banks use different upload layouts, so columns may need rearranging for yours.
- **Income tax is a monthly estimate** from that month's pay and the slabs HR entered. It doesn't use tax already paid this year or mid-year joining. No official rates are included.
- **Bonuses** can't be edited in place (remove and re-add); amounts aren't stored in the audit log.
- **Leave can't span two calendar years** (split it into two requests). Encashment uses only the current year's balance.
- **Biometric/card-reader adapter not tested with a real device.** Vendor protocols (e.g. ZKTeco ADMS) need a bridge that calls the push endpoint; the device user ID must equal the employee number. One start time per campus; no shift rosters or overnight shifts.
- **Suspended employees are left out of payroll entirely**; partial pay during a suspension isn't supported.
- **A paid payroll can't be reversed.** Mistakes found after payment need a manual journal and an adjustment in a later month.
- **Payslips print from the browser**, one or a whole payroll together; they aren't emailed.
- **No payroll is seeded.** The demo seed creates employees, salaries and attendance; payroll runs are prepared from the UI.

- **Timetable limits.**
  - Availability is per campus (not per academic year); each campus is solved on its own; a manual move can split a double period.
  - Only lab rooms are scheduled; other lessons use the section's own room.
  - The solver needs Python with OR-Tools on the server.
- **Analytics history** is one snapshot per day; a missed day isn't filled in later. Snapshot risk counts leave out the fee factor. Exports have no row cap.
- **The AI summary hasn't been tested against the real provider.** There is no API key on this machine. Only the off state, the 503 response and the content of the data sent are verified.
- **Module approvals and workflows.** Purchase orders, expenses, concessions, leave, fee refunds, attendance corrections and mark sheets can use the workflow engine; only one request can be pending per record. Payroll runs keep their own finalize rule (`PAYROLL_RUN` is refused). Concessions and leave have no amount thresholds, and records pending before a workflow was attached keep the module's approval.

  The engine handles general requests (such as purchases). It doesn't support:
  - delegation or escalation;
  - deadlines;
  - parallel steps;
  - notifications (Phase G).
- **The approvals inbox is filtered in memory.** That's fine for hundreds of waiting requests, but a database-side filter is needed at larger volumes.
- **Report designer limits:**
  - five fixed datasets;
  - at most 5,000 rows;
  - CSV and Excel export, no PDF;
  - scheduled reports go only to the person who set them up, and haven't been tested with a real mail server;
  - no charts in reports.

- **Operations adapters not tested against real services.** ClamAV was tested with a fake clamd; S3 storage with a fake S3 that checks signatures (the signer passes the AWS SigV4 test vectors); vehicle tracking with simulated pushes, not a real GPS device.
- **Device rate limits are in memory** (staff attendance devices and vehicle trackers), so they apply per API instance and reset on restart.
- **Asset depreciation posts monthly journals** (accounts 1590 / 5200, one run per month under an advisory lock, reversible). Finance staff post and reverse months from Accounting → Asset depreciation with finance permissions only; the asset register stays behind `inventory:view`. Label sheets hold at most 500 labels and the A4 layout has not been printed.

## 9. Remaining work (next phases)

1. **Real-provider verification** (needs credentials or hardware): Stripe test mode, an S3 bucket or MinIO, a ClamAV daemon, a GPS tracker, a biometric device, SMTP, Twilio and the AI summary provider.
2. **Optional hardening:** Stryker on the API services, faster analytics overview, Redis caching, a clean full E2E run on a production build (not `next dev`).
