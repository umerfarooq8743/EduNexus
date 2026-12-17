-- CreateEnum
CREATE TYPE "EmploymentType" AS ENUM ('PERMANENT', 'CONTRACT', 'PART_TIME', 'VISITING');

-- CreateEnum
CREATE TYPE "EmployeeStatus" AS ENUM ('ACTIVE', 'SUSPENDED', 'RESIGNED', 'TERMINATED', 'RETIRED');

-- CreateEnum
CREATE TYPE "StaffAttendanceStatus" AS ENUM ('PRESENT', 'LATE', 'HALF_DAY', 'ABSENT', 'ON_LEAVE');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayComponentType" AS ENUM ('EARNING', 'DEDUCTION');

-- CreateEnum
CREATE TYPE "PayrollStatus" AS ENUM ('DRAFT', 'FINALIZED', 'PAID', 'REVERSED');

-- CreateTable
CREATE TABLE "employees" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_number" VARCHAR(30) NOT NULL,
    "user_id" UUID,
    "first_name" VARCHAR(80) NOT NULL,
    "last_name" VARCHAR(80) NOT NULL,
    "gender" "Gender" NOT NULL,
    "date_of_birth" DATE,
    "national_id" VARCHAR(40),
    "email" VARCHAR(254),
    "phone" VARCHAR(30),
    "address" VARCHAR(300),
    "qualification" VARCHAR(200),
    "department_id" UUID,
    "designation_id" UUID,
    "employment_type" "EmploymentType" NOT NULL DEFAULT 'PERMANENT',
    "status" "EmployeeStatus" NOT NULL DEFAULT 'ACTIVE',
    "join_date" DATE NOT NULL,
    "left_on" DATE,
    "left_reason" VARCHAR(500),
    "emergency_contact_name" VARCHAR(120),
    "emergency_contact_phone" VARCHAR(30),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "employees_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_attendance" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "status" "StaffAttendanceStatus" NOT NULL,
    "check_in" VARCHAR(5),
    "check_out" VARCHAR(5),
    "note" VARCHAR(200),
    "marked_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_attendance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_types" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "description" VARCHAR(300),
    "days_per_year" INTEGER NOT NULL,
    "is_paid" BOOLEAN NOT NULL DEFAULT true,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "days" INTEGER NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pay_components" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "type" "PayComponentType" NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "pay_components_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salaries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "basic_salary" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
    "bank_name" VARCHAR(80),
    "account_title" VARCHAR(120),
    "account_number" VARCHAR(40),
    "note" VARCHAR(300),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "employee_salaries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "employee_salary_items" (
    "id" UUID NOT NULL,
    "salary_id" UUID NOT NULL,
    "component_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "employee_salary_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "period" CHAR(7) NOT NULL,
    "status" "PayrollStatus" NOT NULL DEFAULT 'DRAFT',
    "working_days" INTEGER NOT NULL,
    "employee_count" INTEGER NOT NULL DEFAULT 0,
    "gross_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "unpaid_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "deduction_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "net_total" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" VARCHAR(300),
    "created_by_id" UUID NOT NULL,
    "calculated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finalized_by_id" UUID,
    "finalized_at" TIMESTAMPTZ(3),
    "paid_by_id" UUID,
    "paid_at" TIMESTAMPTZ(3),
    "paid_on" DATE,
    "payment_method" "PaymentMethod",
    "payment_reference" VARCHAR(80),
    "reversed_by_id" UUID,
    "reversed_at" TIMESTAMPTZ(3),
    "reverse_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslips" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "salary_id" UUID NOT NULL,
    "employee_name" VARCHAR(170) NOT NULL,
    "designation" VARCHAR(100),
    "department" VARCHAR(100),
    "working_days" INTEGER NOT NULL,
    "payable_days" INTEGER NOT NULL,
    "unpaid_days" DECIMAL(5,1) NOT NULL,
    "basic_salary" DECIMAL(12,2) NOT NULL,
    "gross_pay" DECIMAL(12,2) NOT NULL,
    "unpaid_deduction" DECIMAL(12,2) NOT NULL,
    "total_deductions" DECIMAL(12,2) NOT NULL,
    "net_pay" DECIMAL(12,2) NOT NULL,
    "payment_method" "PaymentMethod" NOT NULL,
    "bank_name" VARCHAR(80),
    "account_number" VARCHAR(40),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payslips_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payslip_lines" (
    "id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "type" "PayComponentType" NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "payslip_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "employees_user_id_key" ON "employees"("user_id");

-- CreateIndex
CREATE INDEX "employees_campus_id_status_idx" ON "employees"("campus_id", "status");

-- CreateIndex
CREATE INDEX "employees_organization_id_last_name_first_name_idx" ON "employees"("organization_id", "last_name", "first_name");

-- CreateIndex
CREATE UNIQUE INDEX "employees_organization_id_employee_number_key" ON "employees"("organization_id", "employee_number");

-- CreateIndex
CREATE INDEX "staff_attendance_campus_id_date_idx" ON "staff_attendance"("campus_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "staff_attendance_employee_id_date_key" ON "staff_attendance"("employee_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "leave_types_organization_id_code_key" ON "leave_types"("organization_id", "code");

-- CreateIndex
CREATE INDEX "leave_requests_employee_id_start_date_idx" ON "leave_requests"("employee_id", "start_date");

-- CreateIndex
CREATE INDEX "leave_requests_campus_id_status_idx" ON "leave_requests"("campus_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "pay_components_organization_id_code_key" ON "pay_components"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salaries_employee_id_effective_from_key" ON "employee_salaries"("employee_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "employee_salary_items_salary_id_component_id_key" ON "employee_salary_items"("salary_id", "component_id");

-- CreateIndex
CREATE INDEX "payroll_runs_campus_id_period_idx" ON "payroll_runs"("campus_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "payroll_runs_organization_id_number_key" ON "payroll_runs"("organization_id", "number");

-- CreateIndex
CREATE INDEX "payslips_employee_id_idx" ON "payslips"("employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslips_run_id_employee_id_key" ON "payslips"("run_id", "employee_id");

-- CreateIndex
CREATE UNIQUE INDEX "payslip_lines_payslip_id_position_key" ON "payslip_lines"("payslip_id", "position");

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_department_id_fkey" FOREIGN KEY ("department_id") REFERENCES "departments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employees" ADD CONSTRAINT "employees_designation_id_fkey" FOREIGN KEY ("designation_id") REFERENCES "designations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_marked_by_id_fkey" FOREIGN KEY ("marked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_items" ADD CONSTRAINT "employee_salary_items_salary_id_fkey" FOREIGN KEY ("salary_id") REFERENCES "employee_salaries"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "employee_salary_items" ADD CONSTRAINT "employee_salary_items_component_id_fkey" FOREIGN KEY ("component_id") REFERENCES "pay_components"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_finalized_by_id_fkey" FOREIGN KEY ("finalized_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "payroll_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_salary_id_fkey" FOREIGN KEY ("salary_id") REFERENCES "employee_salaries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ─────────────────────────────────────────────────────────────────────────────
-- Hand-written integrity rules (Phase E — HR & payroll)
-- ─────────────────────────────────────────────────────────────────────────────

-- Employees: leaving statuses carry a leaving date and reason; dates make sense.
ALTER TABLE "employees" ADD CONSTRAINT "employees_left" CHECK (
  ("status" IN ('RESIGNED', 'TERMINATED', 'RETIRED')) = ("left_on" IS NOT NULL)
  AND ("left_on" IS NULL OR ("left_on" >= "join_date" AND "left_reason" IS NOT NULL)));
ALTER TABLE "employees" ADD CONSTRAINT "employees_birth" CHECK ("date_of_birth" IS NULL OR "date_of_birth" < "join_date");

-- Staff attendance: valid HH:mm times, check-out after check-in.
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_times" CHECK (
  ("check_in" IS NULL OR "check_in" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  AND ("check_out" IS NULL OR "check_out" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$')
  AND ("check_in" IS NULL OR "check_out" IS NULL OR "check_out" >= "check_in"));

-- Leave: sane allowances; a request stays inside one calendar year; decisions and cancellations are recorded.
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_days" CHECK ("days_per_year" BETWEEN 0 AND 365);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_dates" CHECK (
  "end_date" >= "start_date" AND date_part('year', "start_date") = date_part('year', "end_date") AND "days" > 0);
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_decision" CHECK (
  ("status" NOT IN ('APPROVED', 'REJECTED') OR ("decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL))
  AND ("status" <> 'REJECTED' OR "decision_note" IS NOT NULL)
  AND ("status" <> 'CANCELLED' OR ("cancelled_by_id" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL)));
-- No two live (pending or approved) requests of one employee may overlap, even under concurrent requests.
CREATE EXTENSION IF NOT EXISTS btree_gist;
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_no_overlap"
  EXCLUDE USING gist ("employee_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&)
  WHERE ("status" IN ('PENDING', 'APPROVED'));

-- Pay components and salaries.
ALTER TABLE "employee_salaries" ADD CONSTRAINT "employee_salaries_amount" CHECK ("basic_salary" > 0);
ALTER TABLE "employee_salary_items" ADD CONSTRAINT "employee_salary_items_amount" CHECK ("amount" > 0);

-- Salary history is append-only: a revision is a new row. (Unused revisions may be deleted; payslips
-- reference the revision they were calculated from, and that foreign key blocks deleting used ones.)
CREATE OR REPLACE FUNCTION salary_history_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Salary records cannot be changed; add a new revision instead (table %)', TG_TABLE_NAME
    USING ERRCODE = 'check_violation';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER employee_salaries_append_only BEFORE UPDATE ON "employee_salaries" FOR EACH ROW EXECUTE FUNCTION salary_history_append_only();
CREATE TRIGGER employee_salary_items_append_only BEFORE UPDATE ON "employee_salary_items" FOR EACH ROW EXECUTE FUNCTION salary_history_append_only();

-- Payroll runs: one live run per campus and month; totals add up; lifecycle fields match the status.
CREATE UNIQUE INDEX "payroll_runs_one_live_per_period" ON "payroll_runs" ("campus_id", "period") WHERE "status" <> 'REVERSED';
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_period" CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_totals" CHECK (
  "working_days" >= 0 AND "employee_count" >= 0
  AND "gross_total" >= 0 AND "unpaid_total" >= 0 AND "deduction_total" >= 0 AND "net_total" >= 0
  AND "unpaid_total" <= "deduction_total" AND "net_total" = "gross_total" - "deduction_total");
ALTER TABLE "payroll_runs" ADD CONSTRAINT "payroll_runs_lifecycle" CHECK (
  ("status" IN ('FINALIZED', 'PAID', 'REVERSED')) = ("finalized_by_id" IS NOT NULL AND "finalized_at" IS NOT NULL)
  AND ("status" = 'PAID') = ("paid_by_id" IS NOT NULL AND "paid_at" IS NOT NULL AND "paid_on" IS NOT NULL AND "payment_method" IS NOT NULL)
  AND ("status" = 'REVERSED') = ("reversed_by_id" IS NOT NULL AND "reversed_at" IS NOT NULL AND "reverse_reason" IS NOT NULL));

-- Payslips: amounts add up and never go negative.
ALTER TABLE "payslips" ADD CONSTRAINT "payslips_amounts" CHECK (
  "working_days" >= 0 AND "payable_days" BETWEEN 0 AND "working_days"
  AND "unpaid_days" >= 0 AND "unpaid_days" <= "payable_days"
  AND "basic_salary" > 0 AND "gross_pay" >= "basic_salary"
  AND "unpaid_deduction" >= 0 AND "unpaid_deduction" <= "total_deductions"
  AND "net_pay" >= 0 AND "net_pay" = "gross_pay" - "total_deductions");
ALTER TABLE "payslip_lines" ADD CONSTRAINT "payslip_lines_amount" CHECK ("amount" >= 0);

-- A finalized payroll is frozen: only DRAFT runs can be deleted; after finalization the figures can't change,
-- the only moves are FINALIZED → PAID and FINALIZED → REVERSED, and paid or reversed runs can't change at all.
CREATE OR REPLACE FUNCTION payroll_runs_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only draft payroll runs can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'DRAFT' THEN
    RETURN NEW;
  END IF;
  IF OLD."status" IN ('PAID', 'REVERSED')
     OR NEW."status" NOT IN ('PAID', 'REVERSED')
     OR NEW."campus_id" <> OLD."campus_id" OR NEW."period" <> OLD."period" OR NEW."number" <> OLD."number"
     OR NEW."working_days" <> OLD."working_days" OR NEW."employee_count" <> OLD."employee_count"
     OR NEW."gross_total" <> OLD."gross_total" OR NEW."unpaid_total" <> OLD."unpaid_total"
     OR NEW."deduction_total" <> OLD."deduction_total" OR NEW."net_total" <> OLD."net_total"
     OR NEW."finalized_by_id" <> OLD."finalized_by_id" OR NEW."finalized_at" <> OLD."finalized_at" THEN
    RAISE EXCEPTION 'A finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_runs_guard BEFORE UPDATE OR DELETE ON "payroll_runs" FOR EACH ROW EXECUTE FUNCTION payroll_runs_guard();

-- Payslips and their lines can be added or removed only while their run is a draft, and never edited.
-- (When a draft run is deleted its payslips go with it: the run row is already gone, which is allowed.)
CREATE OR REPLACE FUNCTION payroll_run_is_draft(run uuid) RETURNS boolean AS $$
  SELECT COALESCE((SELECT "status" = 'DRAFT' FROM "payroll_runs" WHERE "id" = run), true);
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION payslips_frozen() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Payslips cannot be edited; recalculate the draft run instead' USING ERRCODE = 'check_violation';
  ELSIF TG_OP = 'INSERT' THEN
    IF NOT payroll_run_is_draft(NEW."run_id") THEN
      RAISE EXCEPTION 'Payslips of a finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
  END IF;
  IF NOT payroll_run_is_draft(OLD."run_id") THEN
    RAISE EXCEPTION 'Payslips of a finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION payslip_lines_frozen() RETURNS trigger AS $$
DECLARE
  run uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Payslips cannot be edited; recalculate the draft run instead' USING ERRCODE = 'check_violation';
  ELSIF TG_OP = 'INSERT' THEN
    SELECT "run_id" INTO run FROM "payslips" WHERE "id" = NEW."payslip_id";
  ELSE
    SELECT "run_id" INTO run FROM "payslips" WHERE "id" = OLD."payslip_id";
  END IF;
  IF run IS NOT NULL AND NOT payroll_run_is_draft(run) THEN
    RAISE EXCEPTION 'Payslips of a finalized payroll run cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payslips_frozen BEFORE INSERT OR UPDATE OR DELETE ON "payslips" FOR EACH ROW EXECUTE FUNCTION payslips_frozen();
CREATE TRIGGER payslip_lines_frozen BEFORE INSERT OR UPDATE OR DELETE ON "payslip_lines" FOR EACH ROW EXECUTE FUNCTION payslip_lines_frozen();
