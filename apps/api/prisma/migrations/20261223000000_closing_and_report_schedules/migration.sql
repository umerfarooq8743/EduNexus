-- CreateEnum
CREATE TYPE "ReportFrequency" AS ENUM ('DAILY', 'WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "ReportFormat" AS ENUM ('CSV', 'XLSX');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JournalSource" ADD VALUE 'YEAR_CLOSE';
ALTER TYPE "JournalSource" ADD VALUE 'YEAR_REOPEN';

-- CreateTable
CREATE TABLE "book_closings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "through_date" DATE NOT NULL,
    "net_surplus" DECIMAL(14,2) NOT NULL,
    "closed_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopened_at" TIMESTAMPTZ(3),
    "reopened_by_id" UUID,
    "reopen_reason" VARCHAR(300),

    CONSTRAINT "book_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "report_schedules" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "report_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "frequency" "ReportFrequency" NOT NULL,
    "on_day" INTEGER,
    "format" "ReportFormat" NOT NULL DEFAULT 'XLSX',
    "next_run_at" TIMESTAMPTZ(3) NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_sent_at" TIMESTAMPTZ(3),
    "last_error" VARCHAR(300),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_schedules_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "book_closings_organization_id_through_date_idx" ON "book_closings"("organization_id", "through_date");

-- CreateIndex
CREATE INDEX "report_schedules_next_run_at_idx" ON "report_schedules"("next_run_at");

-- CreateIndex
CREATE UNIQUE INDEX "report_schedules_report_id_user_id_key" ON "report_schedules"("report_id", "user_id");

-- AddForeignKey
ALTER TABLE "book_closings" ADD CONSTRAINT "book_closings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_closings" ADD CONSTRAINT "book_closings_closed_by_id_fkey" FOREIGN KEY ("closed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "book_closings" ADD CONSTRAINT "book_closings_reopened_by_id_fkey" FOREIGN KEY ("reopened_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_report_id_fkey" FOREIGN KEY ("report_id") REFERENCES "report_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- The same date can be closed again only after it was reopened.
CREATE UNIQUE INDEX "book_closings_one_live_per_date" ON "book_closings"("organization_id", "through_date") WHERE "reopened_at" IS NULL;
ALTER TABLE "book_closings" ADD CONSTRAINT "book_closings_reopened" CHECK (("reopened_at" IS NULL) = ("reopened_by_id" IS NULL) AND ("reopened_at" IS NULL) = ("reopen_reason" IS NULL));
ALTER TABLE "report_schedules" ADD CONSTRAINT "report_schedules_day" CHECK (
  CASE "frequency" WHEN 'DAILY' THEN "on_day" IS NULL WHEN 'WEEKLY' THEN "on_day" BETWEEN 1 AND 7 ELSE "on_day" BETWEEN 1 AND 28 END
);
