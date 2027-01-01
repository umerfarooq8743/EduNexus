-- CreateEnum
CREATE TYPE "AnalyticsSnapshotSource" AS ENUM ('SCHEDULED', 'MANUAL');

-- CreateTable
CREATE TABLE "analytics_snapshots" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "section_id" UUID,
    "academic_year_id" UUID NOT NULL,
    "snapshot_date" DATE NOT NULL,
    "source" "AnalyticsSnapshotSource" NOT NULL,
    "taken_by_id" UUID,
    "students" INTEGER NOT NULL,
    "attendance_rate" DECIMAL(5,1),
    "average_score" DECIMAL(5,1),
    "pass_rate" DECIMAL(5,1),
    "high_risk" INTEGER NOT NULL,
    "needs_attention" INTEGER NOT NULL,
    "on_track" INTEGER NOT NULL,
    "fees_billed" DECIMAL(14,2),
    "fees_paid" DECIMAL(14,2),
    "fee_collection_rate" DECIMAL(5,1),
    "fees_overdue" DECIMAL(14,2),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analytics_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "analytics_snapshots_campus_id_snapshot_date_idx" ON "analytics_snapshots"("campus_id", "snapshot_date");

-- CreateIndex
CREATE INDEX "analytics_snapshots_section_id_snapshot_date_idx" ON "analytics_snapshots"("section_id", "snapshot_date");

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analytics_snapshots" ADD CONSTRAINT "analytics_snapshots_taken_by_id_fkey" FOREIGN KEY ("taken_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (analytics history) ─────────────────────────

-- One snapshot a day for a campus total and for each section.
CREATE UNIQUE INDEX "analytics_snapshots_one_campus_per_day" ON "analytics_snapshots"("campus_id", "snapshot_date") WHERE "section_id" IS NULL;
CREATE UNIQUE INDEX "analytics_snapshots_one_section_per_day" ON "analytics_snapshots"("section_id", "snapshot_date") WHERE "section_id" IS NOT NULL;

ALTER TABLE "analytics_snapshots"
  ADD CONSTRAINT "analytics_snapshots_counts" CHECK (
    "students" >= 0 AND "high_risk" >= 0 AND "needs_attention" >= 0 AND "on_track" >= 0
    AND "high_risk" + "needs_attention" + "on_track" = "students"
  ),
  ADD CONSTRAINT "analytics_snapshots_rates" CHECK (
    ("attendance_rate" IS NULL OR "attendance_rate" BETWEEN 0 AND 100)
    AND ("average_score" IS NULL OR "average_score" BETWEEN 0 AND 100)
    AND ("pass_rate" IS NULL OR "pass_rate" BETWEEN 0 AND 100)
    AND ("fee_collection_rate" IS NULL OR "fee_collection_rate" BETWEEN 0 AND 100)
  ),
  -- Fee figures are kept for campus totals only, and all together or not at all.
  ADD CONSTRAINT "analytics_snapshots_fees" CHECK (
    ("fees_billed" IS NULL AND "fees_paid" IS NULL AND "fee_collection_rate" IS NULL AND "fees_overdue" IS NULL)
    OR ("section_id" IS NULL AND "fees_billed" IS NOT NULL AND "fees_paid" IS NOT NULL AND "fees_overdue" IS NOT NULL)
  ),
  ADD CONSTRAINT "analytics_snapshots_source" CHECK (("source" = 'MANUAL') = ("taken_by_id" IS NOT NULL));

-- History is read-only. Taking a snapshot again replaces the same day's figures (delete and insert), which is
-- allowed only for recent days so that older history can't be rewritten.
CREATE OR REPLACE FUNCTION analytics_snapshots_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Analytics snapshots are read-only' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD."snapshot_date" < (now() AT TIME ZONE 'UTC')::date - 1 THEN
    RAISE EXCEPTION 'Analytics history older than yesterday cannot be deleted' USING ERRCODE = 'check_violation';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "analytics_snapshots_guard" BEFORE UPDATE OR DELETE ON "analytics_snapshots"
  FOR EACH ROW EXECUTE FUNCTION analytics_snapshots_guard();
