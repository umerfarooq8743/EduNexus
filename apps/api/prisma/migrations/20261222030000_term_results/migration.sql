-- CreateEnum
CREATE TYPE "TermResultStatus" AS ENUM ('DRAFT', 'PUBLISHED');

-- CreateTable
CREATE TABLE "term_results" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "academic_session_id" UUID,
    "grading_scale_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "status" "TermResultStatus" NOT NULL DEFAULT 'DRAFT',
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "term_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "term_result_exams" (
    "term_result_id" UUID NOT NULL,
    "exam_id" UUID NOT NULL,
    "weight" DECIMAL(5,2) NOT NULL,

    CONSTRAINT "term_result_exams_pkey" PRIMARY KEY ("term_result_id","exam_id")
);

-- CreateTable
CREATE TABLE "term_result_publications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "term_result_id" UUID NOT NULL,
    "published_by_id" UUID NOT NULL,
    "published_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "withdrawn_by_id" UUID,
    "withdrawn_at" TIMESTAMPTZ(3),
    "withdraw_reason" VARCHAR(500),

    CONSTRAINT "term_result_publications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "term_result_rows" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "publication_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "percentage" DECIMAL(5,2) NOT NULL,
    "grade" VARCHAR(10),
    "grade_point" DECIMAL(4,2),
    "is_pass" BOOLEAN NOT NULL,
    "is_complete" BOOLEAN NOT NULL,
    "section_rank" INTEGER,
    "class_rank" INTEGER,
    "exams" JSONB NOT NULL,
    "subjects" JSONB NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "term_result_rows_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "term_results_organization_id_campus_id_status_idx" ON "term_results"("organization_id", "campus_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "term_results_campus_id_academic_year_id_name_key" ON "term_results"("campus_id", "academic_year_id", "name");

-- CreateIndex
CREATE INDEX "term_result_exams_exam_id_idx" ON "term_result_exams"("exam_id");

-- CreateIndex
CREATE INDEX "term_result_publications_term_result_id_idx" ON "term_result_publications"("term_result_id");

-- CreateIndex
CREATE INDEX "term_result_rows_student_id_idx" ON "term_result_rows"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "term_result_rows_publication_id_student_id_key" ON "term_result_rows"("publication_id", "student_id");

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_academic_session_id_fkey" FOREIGN KEY ("academic_session_id") REFERENCES "academic_sessions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_grading_scale_id_fkey" FOREIGN KEY ("grading_scale_id") REFERENCES "grading_scales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_results" ADD CONSTRAINT "term_results_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_exams" ADD CONSTRAINT "term_result_exams_term_result_id_fkey" FOREIGN KEY ("term_result_id") REFERENCES "term_results"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_exams" ADD CONSTRAINT "term_result_exams_exam_id_fkey" FOREIGN KEY ("exam_id") REFERENCES "exams"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_term_result_id_fkey" FOREIGN KEY ("term_result_id") REFERENCES "term_results"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_published_by_id_fkey" FOREIGN KEY ("published_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_withdrawn_by_id_fkey" FOREIGN KEY ("withdrawn_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_publication_id_fkey" FOREIGN KEY ("publication_id") REFERENCES "term_result_publications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (term results) ─────────────────────────────

ALTER TABLE "term_result_exams" ADD CONSTRAINT "term_result_exams_weight" CHECK ("weight" > 0 AND "weight" <= 100);
ALTER TABLE "term_result_publications" ADD CONSTRAINT "term_result_publications_withdrawn" CHECK (
  ("withdrawn_at" IS NULL) = ("withdrawn_by_id" IS NULL) AND ("withdrawn_at" IS NULL) = ("withdraw_reason" IS NULL));
ALTER TABLE "term_result_rows" ADD CONSTRAINT "term_result_rows_values" CHECK (
  "percentage" BETWEEN 0 AND 100
  AND ("section_rank" IS NULL OR "section_rank" > 0) AND ("class_rank" IS NULL OR "class_rank" > 0)
  AND ("is_complete" OR ("section_rank" IS NULL AND "class_rank" IS NULL)));

-- At most one live (not withdrawn) publication per term result.
CREATE UNIQUE INDEX "term_result_publications_one_live" ON "term_result_publications" ("term_result_id") WHERE "withdrawn_at" IS NULL;

-- Published rows are a fixed snapshot.
CREATE OR REPLACE FUNCTION term_result_rows_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'term_result_rows are immutable; withdraw the publication and publish again' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER term_result_rows_immutable BEFORE UPDATE OR DELETE ON "term_result_rows"
  FOR EACH ROW EXECUTE FUNCTION term_result_rows_immutable();

-- The exams and weights behind a published result can't change.
CREATE OR REPLACE FUNCTION term_result_exams_guard() RETURNS trigger AS $$
BEGIN
  IF EXISTS (SELECT 1 FROM "term_results" WHERE "status" = 'PUBLISHED'
             AND "id" = CASE WHEN TG_OP = 'INSERT' THEN NEW."term_result_id" ELSE OLD."term_result_id" END) THEN
    RAISE EXCEPTION 'the exams of a published term result cannot change; withdraw it first' USING ERRCODE = 'P0001';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER term_result_exams_guard BEFORE INSERT OR UPDATE OR DELETE ON "term_result_exams"
  FOR EACH ROW EXECUTE FUNCTION term_result_exams_guard();
