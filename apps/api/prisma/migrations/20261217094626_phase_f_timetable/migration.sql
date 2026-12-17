-- CreateEnum
CREATE TYPE "TimetableStatus" AS ENUM ('DRAFT', 'PUBLISHED', 'ARCHIVED');

-- CreateTable
CREATE TABLE "timetables" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "TimetableStatus" NOT NULL DEFAULT 'DRAFT',
    "solver_status" VARCHAR(20) NOT NULL,
    "objective" INTEGER,
    "solve_ms" INTEGER NOT NULL,
    "lesson_count" INTEGER NOT NULL,
    "warnings" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID NOT NULL,
    "published_by_id" UUID,
    "published_at" TIMESTAMPTZ(3),
    "archived_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "timetables_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "timetable_entries" (
    "id" UUID NOT NULL,
    "timetable_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "subject_id" UUID NOT NULL,
    "teacher_id" UUID,
    "room_id" UUID,
    "period_id" UUID NOT NULL,
    "weekday" "Weekday" NOT NULL,

    CONSTRAINT "timetable_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timetables_campus_id_academic_year_id_status_idx" ON "timetables"("campus_id", "academic_year_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "timetables_organization_id_number_key" ON "timetables"("organization_id", "number");

-- CreateIndex
CREATE INDEX "timetable_entries_timetable_id_teacher_id_idx" ON "timetable_entries"("timetable_id", "teacher_id");

-- CreateIndex
CREATE INDEX "timetable_entries_teacher_id_idx" ON "timetable_entries"("teacher_id");

-- CreateIndex
CREATE UNIQUE INDEX "timetable_entries_timetable_id_section_id_weekday_period_id_key" ON "timetable_entries"("timetable_id", "section_id", "weekday", "period_id");

-- AddForeignKey
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetables" ADD CONSTRAINT "timetables_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_timetable_id_fkey" FOREIGN KEY ("timetable_id") REFERENCES "timetables"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_subject_id_fkey" FOREIGN KEY ("subject_id") REFERENCES "subjects"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_teacher_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_room_id_fkey" FOREIGN KEY ("room_id") REFERENCES "rooms"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timetable_entries" ADD CONSTRAINT "timetable_entries_period_id_fkey" FOREIGN KEY ("period_id") REFERENCES "period_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Hand-written integrity rules (Phase F timetable) ──────────────────────────

ALTER TABLE "timetables"
  ADD CONSTRAINT "timetables_counts" CHECK ("lesson_count" >= 0 AND "solve_ms" >= 0),
  ADD CONSTRAINT "timetables_lifecycle" CHECK (
    ("status" = 'DRAFT' AND "published_at" IS NULL AND "archived_at" IS NULL)
    OR ("status" = 'PUBLISHED' AND "published_at" IS NOT NULL AND "published_by_id" IS NOT NULL AND "archived_at" IS NULL)
    OR ("status" = 'ARCHIVED' AND "published_at" IS NOT NULL AND "archived_at" IS NOT NULL)
  );

-- One published timetable per campus and academic year.
CREATE UNIQUE INDEX "timetables_one_published" ON "timetables" ("campus_id", "academic_year_id") WHERE "status" = 'PUBLISHED';

-- Drafts can be deleted; after that the only changes are DRAFT -> PUBLISHED -> ARCHIVED.
CREATE OR REPLACE FUNCTION timetables_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD."status" <> 'DRAFT' THEN
      RAISE EXCEPTION 'Only draft timetables can be deleted' USING ERRCODE = 'check_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF OLD."status" = 'ARCHIVED' THEN
    RAISE EXCEPTION 'Archived timetables are read-only' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" = 'PUBLISHED' AND NEW."status" NOT IN ('PUBLISHED', 'ARCHIVED') THEN
    RAISE EXCEPTION 'A published timetable can only be archived' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."status" <> 'DRAFT' AND (NEW."campus_id" <> OLD."campus_id" OR NEW."academic_year_id" <> OLD."academic_year_id" OR NEW."lesson_count" <> OLD."lesson_count") THEN
    RAISE EXCEPTION 'A published timetable cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "timetables_guard" BEFORE UPDATE OR DELETE ON "timetables"
  FOR EACH ROW EXECUTE FUNCTION timetables_guard();

-- Lessons change only while their timetable is a draft (a cascade from deleting a draft is allowed).
CREATE OR REPLACE FUNCTION timetable_entries_frozen() RETURNS trigger AS $$
DECLARE
  s "TimetableStatus";
BEGIN
  SELECT "status" INTO s FROM "timetables" WHERE "id" = COALESCE(NEW."timetable_id", OLD."timetable_id");
  IF s IS NOT NULL AND s <> 'DRAFT' THEN
    RAISE EXCEPTION 'Lessons of a published timetable cannot be changed' USING ERRCODE = 'check_violation';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "timetable_entries_frozen" BEFORE INSERT OR UPDATE OR DELETE ON "timetable_entries"
  FOR EACH ROW EXECUTE FUNCTION timetable_entries_frozen();
