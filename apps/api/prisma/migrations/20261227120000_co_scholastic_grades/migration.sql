-- AlterTable
ALTER TABLE "term_result_rows" ADD COLUMN     "co_scholastic" JSONB NOT NULL DEFAULT '[]';

-- CreateTable
CREATE TABLE "co_scholastic_areas" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "description" VARCHAR(300),
    "grades" JSONB NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "co_scholastic_areas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "co_scholastic_sheets" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "term_result_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "status" "MarkSheetStatus" NOT NULL DEFAULT 'DRAFT',
    "submitted_by_id" UUID,
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_by_id" UUID,
    "reviewed_at" TIMESTAMPTZ(3),
    "review_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "co_scholastic_sheets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "co_scholastic_grades" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "sheet_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "area_id" UUID NOT NULL,
    "grade" VARCHAR(10) NOT NULL,
    "remarks" VARCHAR(200),
    "entered_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "co_scholastic_grades_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "co_scholastic_areas_organization_id_name_key" ON "co_scholastic_areas"("organization_id", "name");

-- CreateIndex
CREATE INDEX "co_scholastic_sheets_organization_id_campus_id_status_idx" ON "co_scholastic_sheets"("organization_id", "campus_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "co_scholastic_sheets_term_result_id_section_id_key" ON "co_scholastic_sheets"("term_result_id", "section_id");

-- CreateIndex
CREATE INDEX "co_scholastic_grades_student_id_idx" ON "co_scholastic_grades"("student_id");

-- CreateIndex
CREATE INDEX "co_scholastic_grades_area_id_idx" ON "co_scholastic_grades"("area_id");

-- CreateIndex
CREATE UNIQUE INDEX "co_scholastic_grades_sheet_id_student_id_area_id_key" ON "co_scholastic_grades"("sheet_id", "student_id", "area_id");

-- AddForeignKey
ALTER TABLE "co_scholastic_areas" ADD CONSTRAINT "co_scholastic_areas_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_term_result_id_fkey" FOREIGN KEY ("term_result_id") REFERENCES "term_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_submitted_by_id_fkey" FOREIGN KEY ("submitted_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_sheet_id_fkey" FOREIGN KEY ("sheet_id") REFERENCES "co_scholastic_sheets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_area_id_fkey" FOREIGN KEY ("area_id") REFERENCES "co_scholastic_areas"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_entered_by_id_fkey" FOREIGN KEY ("entered_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (co-scholastic grades) ─────────────────────

ALTER TABLE "co_scholastic_areas" ADD CONSTRAINT "co_scholastic_areas_grades" CHECK (
  jsonb_typeof("grades") = 'array' AND jsonb_array_length("grades") BETWEEN 2 AND 10);
ALTER TABLE "co_scholastic_areas" ADD CONSTRAINT "co_scholastic_areas_sort_order" CHECK ("sort_order" BETWEEN 0 AND 999);
ALTER TABLE "co_scholastic_sheets" ADD CONSTRAINT "co_scholastic_sheets_submitted" CHECK ("status" = 'DRAFT' OR "submitted_at" IS NOT NULL);
ALTER TABLE "co_scholastic_grades" ADD CONSTRAINT "co_scholastic_grades_grade" CHECK (length(btrim("grade")) > 0);
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_co_scholastic" CHECK (jsonb_typeof("co_scholastic") = 'array');

-- Sheets of a published term result are frozen: no new sheets and no status changes. The term result row is
-- share-locked, so publishing (which updates that row) and a sheet change can't slip past each other.
CREATE OR REPLACE FUNCTION co_scholastic_sheets_guard() RETURNS trigger AS $$
DECLARE
  term_status "TermResultStatus";
BEGIN
  SELECT "status" INTO term_status FROM "term_results"
   WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."term_result_id" ELSE NEW."term_result_id" END
   FOR SHARE;
  IF term_status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'co-scholastic sheets of a published term result cannot change; withdraw it first' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER co_scholastic_sheets_guard BEFORE INSERT OR UPDATE OR DELETE ON "co_scholastic_sheets"
  FOR EACH ROW EXECUTE FUNCTION co_scholastic_sheets_guard();

-- Grades change only on a draft sheet of a term result that isn't published.
CREATE OR REPLACE FUNCTION co_scholastic_sheet_writable(sheet uuid) RETURNS void AS $$
DECLARE
  sheet_status "MarkSheetStatus";
  term_status "TermResultStatus";
BEGIN
  SELECT s."status", t."status" INTO sheet_status, term_status
    FROM "co_scholastic_sheets" s JOIN "term_results" t ON t."id" = s."term_result_id"
   WHERE s."id" = sheet
   FOR SHARE OF t;
  IF term_status = 'PUBLISHED' THEN
    RAISE EXCEPTION 'co-scholastic grades of a published term result cannot change; withdraw it first' USING ERRCODE = 'P0001';
  END IF;
  IF sheet_status IS DISTINCT FROM 'DRAFT' THEN
    RAISE EXCEPTION 'co-scholastic grades can only change while their sheet is a draft' USING ERRCODE = 'P0001';
  END IF;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION co_scholastic_grades_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP <> 'INSERT' THEN
    PERFORM co_scholastic_sheet_writable(OLD."sheet_id");
  END IF;
  IF TG_OP <> 'DELETE' THEN
    PERFORM co_scholastic_sheet_writable(NEW."sheet_id");
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER co_scholastic_grades_guard BEFORE INSERT OR UPDATE OR DELETE ON "co_scholastic_grades"
  FOR EACH ROW EXECUTE FUNCTION co_scholastic_grades_guard();
