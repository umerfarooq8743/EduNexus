-- CreateEnum
CREATE TYPE "TeacherPeriodPreference" AS ENUM ('UNAVAILABLE', 'AVOID', 'PREFERRED');

-- AlterTable
ALTER TABLE "class_subjects" ADD COLUMN     "double_periods" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "teacher_availability" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "teacher_id" UUID NOT NULL,
    "max_periods_per_day" INTEGER,
    "max_periods_per_week" INTEGER,
    "note" VARCHAR(300),
    "updated_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "teacher_availability_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "teacher_availability_slots" (
    "id" UUID NOT NULL,
    "availability_id" UUID NOT NULL,
    "period_id" UUID NOT NULL,
    "weekday" "Weekday" NOT NULL,
    "preference" "TeacherPeriodPreference" NOT NULL,

    CONSTRAINT "teacher_availability_slots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "teacher_availability_organization_id_idx" ON "teacher_availability"("organization_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_availability_campus_id_teacher_id_key" ON "teacher_availability"("campus_id", "teacher_id");

-- CreateIndex
CREATE UNIQUE INDEX "teacher_availability_slots_availability_id_period_id_weekda_key" ON "teacher_availability_slots"("availability_id", "period_id", "weekday");

-- AddForeignKey
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_updated_by_id_fkey" FOREIGN KEY ("updated_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_availability_slots" ADD CONSTRAINT "teacher_availability_slots_availability_id_fkey" FOREIGN KEY ("availability_id") REFERENCES "teacher_availability"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "teacher_availability_slots" ADD CONSTRAINT "teacher_availability_slots_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "period_definitions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- ── Hand-written integrity rules (teacher availability, double periods) ──────

-- Part-time limits are positive, and a day can't allow more than the week.
ALTER TABLE "teacher_availability" ADD CONSTRAINT "teacher_availability_limits" CHECK (
  ("max_periods_per_day" IS NULL OR "max_periods_per_day" BETWEEN 1 AND 20)
  AND ("max_periods_per_week" IS NULL OR "max_periods_per_week" BETWEEN 1 AND 80)
  AND ("max_periods_per_day" IS NULL OR "max_periods_per_week" IS NULL OR "max_periods_per_day" <= "max_periods_per_week")
);

-- Double periods are counted out of the weekly periods; the pre-solve check reports a curriculum that no longer has room for them.
ALTER TABLE "class_subjects" ADD CONSTRAINT "class_subjects_double_periods" CHECK ("double_periods" BETWEEN 0 AND 10);
