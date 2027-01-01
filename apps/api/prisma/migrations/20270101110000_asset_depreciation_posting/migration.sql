-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "JournalSource" ADD VALUE 'ASSET_DEPRECIATION';
ALTER TYPE "JournalSource" ADD VALUE 'ASSET_DEPRECIATION_REVERSAL';

-- CreateTable
CREATE TABLE "asset_depreciation_runs" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "month" CHAR(7) NOT NULL,
    "total" DECIMAL(14,2) NOT NULL,
    "journal_id" UUID NOT NULL,
    "posted_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_journal_id" UUID,
    "reverse_reason" VARCHAR(300),

    CONSTRAINT "asset_depreciation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "asset_depreciation_lines" (
    "id" UUID NOT NULL,
    "run_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,

    CONSTRAINT "asset_depreciation_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "asset_depreciation_runs_journal_id_key" ON "asset_depreciation_runs"("journal_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_depreciation_runs_reversal_journal_id_key" ON "asset_depreciation_runs"("reversal_journal_id");

-- CreateIndex
CREATE INDEX "asset_depreciation_runs_organization_id_campus_id_month_idx" ON "asset_depreciation_runs"("organization_id", "campus_id", "month");

-- CreateIndex
CREATE INDEX "asset_depreciation_lines_asset_id_idx" ON "asset_depreciation_lines"("asset_id");

-- CreateIndex
CREATE UNIQUE INDEX "asset_depreciation_lines_run_id_asset_id_key" ON "asset_depreciation_lines"("run_id", "asset_id");

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_reversal_journal_id_fkey" FOREIGN KEY ("reversal_journal_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_posted_by_id_fkey" FOREIGN KEY ("posted_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_lines" ADD CONSTRAINT "asset_depreciation_lines_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "asset_depreciation_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "asset_depreciation_lines" ADD CONSTRAINT "asset_depreciation_lines_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ── Hand-written integrity rules ─────────────────────────────────────────────

ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_month" CHECK ("month" ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_total" CHECK ("total" > 0);
ALTER TABLE "asset_depreciation_runs" ADD CONSTRAINT "asset_depreciation_runs_reversed" CHECK (
  ("reversed_at" IS NULL) = ("reversed_by_id" IS NULL)
  AND ("reversed_at" IS NULL) = ("reversal_journal_id" IS NULL)
  AND ("reversed_at" IS NULL) = ("reverse_reason" IS NULL)
);
ALTER TABLE "asset_depreciation_lines" ADD CONSTRAINT "asset_depreciation_lines_amount" CHECK ("amount" > 0);

-- A campus month is charged once; it can be posted again only after that run was reversed.
CREATE UNIQUE INDEX "asset_depreciation_runs_one_live_per_month" ON "asset_depreciation_runs"("campus_id", "month") WHERE "reversed_at" IS NULL;

-- Runs are never deleted; the only change is marking a live run reversed, once.
CREATE FUNCTION "asset_depreciation_runs_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP <> 'UPDATE' OR OLD."reversed_at" IS NOT NULL OR NEW."reversed_at" IS NULL
     OR NEW."organization_id" <> OLD."organization_id" OR NEW."campus_id" <> OLD."campus_id" OR NEW."month" <> OLD."month"
     OR NEW."total" <> OLD."total" OR NEW."journal_id" <> OLD."journal_id" OR NEW."posted_by_id" <> OLD."posted_by_id"
     OR NEW."created_at" <> OLD."created_at" THEN
    RAISE EXCEPTION 'depreciation runs are append-only; reverse the run instead' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER "asset_depreciation_runs_guard" BEFORE UPDATE OR DELETE ON "asset_depreciation_runs" FOR EACH ROW EXECUTE FUNCTION "asset_depreciation_runs_guard"();
CREATE TRIGGER "asset_depreciation_runs_no_truncate" BEFORE TRUNCATE ON "asset_depreciation_runs" FOR EACH STATEMENT EXECUTE FUNCTION "asset_depreciation_runs_guard"();

CREATE FUNCTION "asset_depreciation_lines_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'depreciation lines are append-only; reverse the run instead' USING ERRCODE = 'check_violation';
END $$;
CREATE TRIGGER "asset_depreciation_lines_append_only" BEFORE UPDATE OR DELETE ON "asset_depreciation_lines" FOR EACH ROW EXECUTE FUNCTION "asset_depreciation_lines_append_only"();
CREATE TRIGGER "asset_depreciation_lines_no_truncate" BEFORE TRUNCATE ON "asset_depreciation_lines" FOR EACH STATEMENT EXECUTE FUNCTION "asset_depreciation_lines_append_only"();
