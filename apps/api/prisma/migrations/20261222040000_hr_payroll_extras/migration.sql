-- CreateEnum
CREATE TYPE "StaffLoanStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID_OUT');

-- AlterEnum
ALTER TYPE "JournalSource" ADD VALUE 'STAFF_LOAN';
ALTER TYPE "JournalSource" ADD VALUE 'STAFF_LOAN_REPAYMENT';

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN "carry_forward_days" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "leave_requests" ADD COLUMN "is_half_day" BOOLEAN NOT NULL DEFAULT false,
ALTER COLUMN "days" SET DATA TYPE DECIMAL(4,1);

-- AlterTable
ALTER TABLE "pay_components" ADD COLUMN "is_income_tax" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "is_taxable" BOOLEAN NOT NULL DEFAULT true;

-- CreateTable
CREATE TABLE "payroll_settings" (
    "organization_id" UUID NOT NULL,
    "hours_per_day" DECIMAL(4,2) NOT NULL DEFAULT 8,
    "overtime_multiplier" DECIMAL(4,2) NOT NULL DEFAULT 1.5,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payroll_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "income_tax_tables" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "slabs" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "income_tax_tables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "overtime_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "hours" DECIMAL(4,2) NOT NULL,
    "reason" VARCHAR(300) NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "overtime_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_loans" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "installment" DECIMAL(12,2) NOT NULL,
    "first_period" CHAR(7) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "StaffLoanStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "paid_on" DATE,
    "payment_method" "PaymentMethod",
    "payment_reference" VARCHAR(80),
    "paid_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_loan_repayments" (
    "id" UUID NOT NULL,
    "loan_id" UUID NOT NULL,
    "payslip_id" UUID,
    "amount" DECIMAL(12,2) NOT NULL,
    "paid_on" DATE,
    "method" "PaymentMethod",
    "reference" VARCHAR(80),
    "recorded_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_loan_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "income_tax_tables_organization_id_idx" ON "income_tax_tables"("organization_id");

-- CreateIndex
CREATE INDEX "overtime_entries_employee_id_date_idx" ON "overtime_entries"("employee_id", "date");

-- CreateIndex
CREATE INDEX "overtime_entries_campus_id_status_idx" ON "overtime_entries"("campus_id", "status");

-- CreateIndex
CREATE INDEX "staff_loans_employee_id_idx" ON "staff_loans"("employee_id");

-- CreateIndex
CREATE INDEX "staff_loans_campus_id_status_idx" ON "staff_loans"("campus_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "staff_loans_organization_id_number_key" ON "staff_loans"("organization_id", "number");

-- CreateIndex
CREATE INDEX "staff_loan_repayments_payslip_id_idx" ON "staff_loan_repayments"("payslip_id");

-- CreateIndex
CREATE UNIQUE INDEX "staff_loan_repayments_loan_id_payslip_id_key" ON "staff_loan_repayments"("loan_id", "payslip_id");

-- AddForeignKey
ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "income_tax_tables" ADD CONSTRAINT "income_tax_tables_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loan_repayments" ADD CONSTRAINT "staff_loan_repayments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "staff_loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loan_repayments" ADD CONSTRAINT "staff_loan_repayments_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_loan_repayments" ADD CONSTRAINT "staff_loan_repayments_recorded_by_id_fkey" FOREIGN KEY ("recorded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (HR extras) ────────────────────────────────

-- Existing fixed "Income tax" deductions keep working and give way to a tax table once one is added.
UPDATE "pay_components" SET "is_income_tax" = true WHERE "type" = 'DEDUCTION' AND (upper("code") IN ('TAX', 'ITAX', 'INCOMETAX') OR lower("name") = 'income tax');
ALTER TABLE "pay_components" ADD CONSTRAINT "pay_components_tax" CHECK (NOT "is_income_tax" OR "type" = 'DEDUCTION');

ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_carry_forward" CHECK ("carry_forward_days" BETWEEN 0 AND 365 AND "carry_forward_days" <= "days_per_year");
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_half_day" CHECK (
  CASE WHEN "is_half_day" THEN "start_date" = "end_date" AND "days" = 0.5 ELSE "days" = trunc("days") END);

ALTER TABLE "payroll_settings" ADD CONSTRAINT "payroll_settings_values" CHECK ("hours_per_day" BETWEEN 1 AND 24 AND "overtime_multiplier" BETWEEN 1 AND 5);

-- One tax table per day at most.
ALTER TABLE "income_tax_tables" ADD CONSTRAINT "income_tax_tables_dates" CHECK ("end_date" > "start_date" AND jsonb_typeof("slabs") = 'array');
ALTER TABLE "income_tax_tables" ADD CONSTRAINT "income_tax_tables_no_overlap"
  EXCLUDE USING gist ("organization_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&);

-- Overtime: one live entry per employee and day, decided by someone else.
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_hours" CHECK ("hours" > 0 AND "hours" <= 16);
ALTER TABLE "overtime_entries" ADD CONSTRAINT "overtime_entries_decision" CHECK (
  ("status" NOT IN ('APPROVED', 'REJECTED') OR ("decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL))
  AND ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id"));
CREATE UNIQUE INDEX "overtime_entries_one_live_per_day" ON "overtime_entries" ("employee_id", "date") WHERE "status" IN ('PENDING', 'APPROVED');

-- Loans: sane amounts, decided by someone else, paid out once.
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_amounts" CHECK ("amount" > 0 AND "installment" > 0 AND "installment" <= "amount" AND "first_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_decision" CHECK (
  ("status" IN ('PENDING', 'CANCELLED')) = ("decided_by_id" IS NULL)
  AND ("decided_by_id" IS NULL) = ("decided_at" IS NULL)
  AND ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id"));
ALTER TABLE "staff_loans" ADD CONSTRAINT "staff_loans_paid" CHECK (
  ("status" = 'PAID_OUT') = ("paid_on" IS NOT NULL) AND ("status" = 'PAID_OUT') = ("paid_by_id" IS NOT NULL) AND ("status" = 'PAID_OUT') = ("payment_method" IS NOT NULL));

CREATE OR REPLACE FUNCTION staff_loans_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Staff loans cannot be deleted; reject or cancel them instead' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."employee_id", NEW."campus_id", NEW."number", NEW."amount", NEW."first_period", NEW."requested_by_id")
     IS DISTINCT FROM (OLD."employee_id", OLD."campus_id", OLD."number", OLD."amount", OLD."first_period", OLD."requested_by_id") THEN
    RAISE EXCEPTION 'The details of a staff loan are fixed once requested' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT ((OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED')) OR (OLD."status" = 'APPROVED' AND NEW."status" = 'PAID_OUT')) THEN
    RAISE EXCEPTION 'A staff loan cannot move from % to %', OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER staff_loans_guard BEFORE UPDATE OR DELETE ON "staff_loans" FOR EACH ROW EXECUTE FUNCTION staff_loans_guard();

-- A repayment is either a payslip deduction or a direct payment. It is never edited; deductions go only with
-- their draft payslip, direct payments never.
ALTER TABLE "staff_loan_repayments" ADD CONSTRAINT "staff_loan_repayments_kind" CHECK (
  "amount" > 0
  AND ("payslip_id" IS NULL) = ("paid_on" IS NOT NULL) AND ("payslip_id" IS NULL) = ("method" IS NOT NULL) AND ("payslip_id" IS NULL) = ("recorded_by_id" IS NOT NULL));
CREATE OR REPLACE FUNCTION staff_loan_repayments_guard() RETURNS trigger AS $$
DECLARE
  slip uuid := CASE WHEN TG_OP = 'INSERT' THEN NEW."payslip_id" ELSE OLD."payslip_id" END;
  run uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Loan repayments cannot be edited' USING ERRCODE = 'P0001';
  END IF;
  IF slip IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RAISE EXCEPTION 'Loan repayments cannot be deleted' USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  SELECT "run_id" INTO run FROM "payslips" WHERE "id" = slip;
  IF run IS NOT NULL AND NOT payroll_run_is_draft(run) THEN
    RAISE EXCEPTION 'Loan repayments of a finalized payroll run cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER staff_loan_repayments_guard BEFORE INSERT OR UPDATE OR DELETE ON "staff_loan_repayments" FOR EACH ROW EXECUTE FUNCTION staff_loan_repayments_guard();
