-- CreateEnum
CREATE TYPE "StaffAttendanceSource" AS ENUM ('MANUAL', 'DEVICE');

-- CreateEnum
CREATE TYPE "PunchSource" AS ENUM ('DEVICE', 'IMPORT');

-- AlterTable
ALTER TABLE "staff_attendance" ADD COLUMN     "device_id" UUID,
ADD COLUMN     "source" "StaffAttendanceSource" NOT NULL DEFAULT 'MANUAL',
ALTER COLUMN "marked_by_id" DROP NOT NULL;

-- AlterTable
ALTER TABLE "leave_types" ADD COLUMN     "allows_encashment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "max_encash_days" INTEGER;

-- CreateTable
CREATE TABLE "leave_encashments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "leave_type_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "days" DECIMAL(4,1) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "from_period" CHAR(7),
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "cancelled_by_id" UUID,
    "cancelled_at" TIMESTAMPTZ(3),
    "cancel_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "leave_encashments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_encashment_payments" (
    "id" UUID NOT NULL,
    "encashment_id" UUID NOT NULL,
    "payslip_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "leave_encashment_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payroll_bonuses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "period" CHAR(7) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "reason" VARCHAR(120) NOT NULL,
    "is_taxable" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payroll_bonuses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_clock_settings" (
    "campus_id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "start_time" VARCHAR(5) NOT NULL,
    "grace_minutes" INTEGER NOT NULL DEFAULT 10,
    "updated_by_id" UUID NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "staff_clock_settings_pkey" PRIMARY KEY ("campus_id")
);

-- CreateTable
CREATE TABLE "attendance_devices" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "location" VARCHAR(120),
    "token_hash" CHAR(64) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),
    "revoked_by_id" UUID,

    CONSTRAINT "attendance_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_punches" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "employee_id" UUID NOT NULL,
    "punched_at" TIMESTAMPTZ(0) NOT NULL,
    "local_date" DATE NOT NULL,
    "local_time" VARCHAR(8) NOT NULL,
    "source" "PunchSource" NOT NULL,
    "device_id" UUID,
    "imported_by_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "attendance_punches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leave_encashments_employee_id_leave_type_id_year_idx" ON "leave_encashments"("employee_id", "leave_type_id", "year");

-- CreateIndex
CREATE INDEX "leave_encashments_campus_id_status_idx" ON "leave_encashments"("campus_id", "status");

-- CreateIndex
CREATE INDEX "leave_encashment_payments_payslip_id_idx" ON "leave_encashment_payments"("payslip_id");

-- CreateIndex
CREATE UNIQUE INDEX "leave_encashment_payments_encashment_id_payslip_id_key" ON "leave_encashment_payments"("encashment_id", "payslip_id");

-- CreateIndex
CREATE INDEX "payroll_bonuses_employee_id_period_idx" ON "payroll_bonuses"("employee_id", "period");

-- CreateIndex
CREATE INDEX "payroll_bonuses_campus_id_period_idx" ON "payroll_bonuses"("campus_id", "period");

-- CreateIndex
CREATE INDEX "staff_clock_settings_organization_id_idx" ON "staff_clock_settings"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_devices_token_hash_key" ON "attendance_devices"("token_hash");

-- CreateIndex
CREATE INDEX "attendance_devices_campus_id_idx" ON "attendance_devices"("campus_id");

-- CreateIndex
CREATE INDEX "attendance_punches_campus_id_local_date_idx" ON "attendance_punches"("campus_id", "local_date");

-- CreateIndex
CREATE INDEX "attendance_punches_device_id_idx" ON "attendance_punches"("device_id");

-- CreateIndex
CREATE UNIQUE INDEX "attendance_punches_employee_id_punched_at_key" ON "attendance_punches"("employee_id", "punched_at");

-- AddForeignKey
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "attendance_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_leave_type_id_fkey" FOREIGN KEY ("leave_type_id") REFERENCES "leave_types"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashment_payments" ADD CONSTRAINT "leave_encashment_payments_encashment_id_fkey" FOREIGN KEY ("encashment_id") REFERENCES "leave_encashments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_encashment_payments" ADD CONSTRAINT "leave_encashment_payments_payslip_id_fkey" FOREIGN KEY ("payslip_id") REFERENCES "payslips"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_clock_settings" ADD CONSTRAINT "staff_clock_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_clock_settings" ADD CONSTRAINT "staff_clock_settings_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_clock_settings" ADD CONSTRAINT "staff_clock_settings_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_revoked_by_id_fkey" FOREIGN KEY ("revoked_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_employee_id_fkey" FOREIGN KEY ("employee_id") REFERENCES "employees"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "attendance_devices"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_imported_by_id_fkey" FOREIGN KEY ("imported_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (leave encashment, bonuses, attendance devices) ─────────────────────

-- Encashment is a setting of paid leave types with a yearly allowance; its limit stays within the allowance.
ALTER TABLE "leave_types" ADD CONSTRAINT "leave_types_encashment" CHECK (
  (NOT "allows_encashment" OR ("is_paid" AND "days_per_year" > 0))
  AND ("max_encash_days" IS NULL OR ("max_encash_days" >= 1 AND "max_encash_days" <= "days_per_year")));

-- Encashments: whole or half days of one year, decided by someone other than the requester, and once approved
-- they name the first payroll month that may pay them.
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_days" CHECK (
  "days" > 0 AND "days" * 2 = trunc("days" * 2) AND "year" BETWEEN 2000 AND 2100);
ALTER TABLE "leave_encashments" ADD CONSTRAINT "leave_encashments_decision" CHECK (
  ("status" IN ('APPROVED', 'REJECTED')) <= ("decided_by_id" IS NOT NULL AND "decided_at" IS NOT NULL)
  AND ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id")
  AND ("status" <> 'APPROVED' OR "from_period" IS NOT NULL)
  AND ("from_period" IS NULL OR "from_period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$')
  AND (("status" = 'CANCELLED') = ("cancelled_by_id" IS NOT NULL AND "cancelled_at" IS NOT NULL AND "cancel_reason" IS NOT NULL)));

-- An encashment counts as paid once a payslip of a finalized (or paid) payroll carries it.
CREATE OR REPLACE FUNCTION leave_encashment_paid(encashment uuid) RETURNS boolean AS $$
  SELECT EXISTS (
    SELECT 1 FROM "leave_encashment_payments" p
    JOIN "payslips" s ON s."id" = p."payslip_id"
    JOIN "payroll_runs" r ON r."id" = s."run_id"
    WHERE p."encashment_id" = encashment AND r."status" IN ('FINALIZED', 'PAID'));
$$ LANGUAGE sql STABLE;

CREATE OR REPLACE FUNCTION leave_encashments_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Leave encashments cannot be deleted; reject or cancel them instead' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."organization_id", NEW."campus_id", NEW."employee_id", NEW."leave_type_id", NEW."year", NEW."days", NEW."requested_by_id")
     IS DISTINCT FROM (OLD."organization_id", OLD."campus_id", OLD."employee_id", OLD."leave_type_id", OLD."year", OLD."days", OLD."requested_by_id") THEN
    RAISE EXCEPTION 'The details of a leave encashment are fixed once requested' USING ERRCODE = 'P0001';
  END IF;
  IF NEW."status" <> OLD."status" AND NOT ((OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED')) OR (OLD."status" = 'APPROVED' AND NEW."status" = 'CANCELLED')) THEN
    RAISE EXCEPTION 'A leave encashment cannot move from % to %', OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."status" = 'APPROVED' AND leave_encashment_paid(OLD."id") THEN
    RAISE EXCEPTION 'This leave encashment was paid in a finalized payroll and cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  -- The employee never decides their own encashment.
  IF NEW."decided_by_id" IS NOT NULL AND NEW."decided_by_id" IS DISTINCT FROM OLD."decided_by_id"
     AND NEW."decided_by_id" = (SELECT "user_id" FROM "employees" WHERE "id" = NEW."employee_id") THEN
    RAISE EXCEPTION 'An employee cannot decide their own leave encashment' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER leave_encashments_guard BEFORE UPDATE OR DELETE ON "leave_encashments" FOR EACH ROW EXECUTE FUNCTION leave_encashments_guard();

-- Encashment payments are written with their draft payslip and go only with it; only approved encashments are paid.
ALTER TABLE "leave_encashment_payments" ADD CONSTRAINT "leave_encashment_payments_amount" CHECK ("amount" > 0);
CREATE OR REPLACE FUNCTION leave_encashment_payments_guard() RETURNS trigger AS $$
DECLARE
  run uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Leave encashment payments cannot be edited' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' AND (SELECT "status" FROM "leave_encashments" WHERE "id" = NEW."encashment_id") <> 'APPROVED' THEN
    RAISE EXCEPTION 'Only approved leave encashments can be paid' USING ERRCODE = 'P0001';
  END IF;
  SELECT "run_id" INTO run FROM "payslips" WHERE "id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."payslip_id" ELSE OLD."payslip_id" END;
  IF run IS NOT NULL AND NOT payroll_run_is_draft(run) THEN
    RAISE EXCEPTION 'Leave encashments of a finalized payroll run cannot be changed' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER leave_encashment_payments_guard BEFORE INSERT OR UPDATE OR DELETE ON "leave_encashment_payments" FOR EACH ROW EXECUTE FUNCTION leave_encashment_payments_guard();

-- Bonuses: positive amounts for a valid month. They are never edited (remove and add again), and a month whose
-- payroll is finalized or paid is closed to them, for the campus run and for any payslip the employee has in it.
ALTER TABLE "payroll_bonuses" ADD CONSTRAINT "payroll_bonuses_values" CHECK (
  "amount" > 0 AND "period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' AND length(trim("reason")) >= 3);
CREATE OR REPLACE FUNCTION payroll_bonuses_guard() RETURNS trigger AS $$
DECLARE
  b "payroll_bonuses"%ROWTYPE;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Bonuses cannot be edited; remove the bonus and add it again' USING ERRCODE = 'P0001';
  END IF;
  IF TG_OP = 'INSERT' THEN
    b := NEW;
  ELSE
    b := OLD;
  END IF;
  IF EXISTS (SELECT 1 FROM "payroll_runs" r WHERE r."campus_id" = b."campus_id" AND r."period" = b."period" AND r."status" IN ('FINALIZED', 'PAID'))
     OR EXISTS (SELECT 1 FROM "payslips" s JOIN "payroll_runs" r ON r."id" = s."run_id"
                WHERE s."employee_id" = b."employee_id" AND r."period" = b."period" AND r."status" IN ('FINALIZED', 'PAID')) THEN
    RAISE EXCEPTION 'Payroll for % is finalized, so its bonuses cannot change', b."period" USING ERRCODE = 'P0001';
  END IF;
  RETURN b;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payroll_bonuses_guard BEFORE INSERT OR UPDATE OR DELETE ON "payroll_bonuses" FOR EACH ROW EXECUTE FUNCTION payroll_bonuses_guard();

-- Staff attendance records say who or what marked them: a person by hand, or punches (from a device or a file).
ALTER TABLE "staff_attendance" ADD CONSTRAINT "staff_attendance_marker" CHECK (
  CASE "source" WHEN 'MANUAL' THEN "marked_by_id" IS NOT NULL AND "device_id" IS NULL
                ELSE "marked_by_id" IS NOT NULL OR "device_id" IS NOT NULL END);

ALTER TABLE "staff_clock_settings" ADD CONSTRAINT "staff_clock_settings_values" CHECK (
  "start_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' AND "grace_minutes" BETWEEN 0 AND 240);

-- Devices: only the token digest is stored. A device is never deleted (its punches name it) and stays revoked.
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_token" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');
ALTER TABLE "attendance_devices" ADD CONSTRAINT "attendance_devices_revoked" CHECK (("revoked_at" IS NULL) = ("revoked_by_id" IS NULL));
CREATE OR REPLACE FUNCTION attendance_devices_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Attendance devices cannot be deleted; revoke them instead' USING ERRCODE = 'P0001';
  END IF;
  IF (NEW."organization_id", NEW."campus_id", NEW."token_hash", NEW."created_by_id", NEW."created_at")
     IS DISTINCT FROM (OLD."organization_id", OLD."campus_id", OLD."token_hash", OLD."created_by_id", OLD."created_at") THEN
    RAISE EXCEPTION 'A device keeps its campus and token; register a new device instead' USING ERRCODE = 'P0001';
  END IF;
  IF OLD."revoked_at" IS NOT NULL AND (NEW."revoked_at", NEW."revoked_by_id") IS DISTINCT FROM (OLD."revoked_at", OLD."revoked_by_id") THEN
    RAISE EXCEPTION 'A revoked device stays revoked' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_devices_guard BEFORE UPDATE OR DELETE ON "attendance_devices" FOR EACH ROW EXECUTE FUNCTION attendance_devices_guard();

-- Punches are raw evidence: append-only, from a device or an imported file, with a valid local time.
ALTER TABLE "attendance_punches" ADD CONSTRAINT "attendance_punches_source" CHECK (
  ("source" = 'DEVICE') = ("device_id" IS NOT NULL) AND ("source" = 'IMPORT') = ("imported_by_id" IS NOT NULL)
  AND "local_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9]$');
CREATE OR REPLACE FUNCTION attendance_punches_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Attendance punches are append-only' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER attendance_punches_append_only BEFORE UPDATE OR DELETE ON "attendance_punches" FOR EACH ROW EXECUTE FUNCTION attendance_punches_append_only();
CREATE TRIGGER attendance_punches_no_truncate BEFORE TRUNCATE ON "attendance_punches" FOR EACH STATEMENT EXECUTE FUNCTION attendance_punches_append_only();
