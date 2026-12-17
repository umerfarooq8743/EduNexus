-- CreateTable
CREATE TABLE "report_definitions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "dataset" VARCHAR(40) NOT NULL,
    "columns" TEXT[],
    "filters" JSONB NOT NULL DEFAULT '{}',
    "sort_by" VARCHAR(40),
    "sort_order" VARCHAR(4) NOT NULL DEFAULT 'asc',
    "is_shared" BOOLEAN NOT NULL DEFAULT false,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "report_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "report_definitions_organization_id_dataset_idx" ON "report_definitions"("organization_id", "dataset");

-- CreateIndex
CREATE UNIQUE INDEX "report_definitions_organization_id_created_by_id_name_key" ON "report_definitions"("organization_id", "created_by_id", "name");

-- AddForeignKey
ALTER TABLE "report_definitions" ADD CONSTRAINT "report_definitions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "report_definitions" ADD CONSTRAINT "report_definitions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Integrity rules (Phase F reports) ───────────────────────────────────────
ALTER TABLE "report_definitions" ADD CONSTRAINT "report_definitions_shape"
  CHECK ("dataset" IN ('students', 'attendance', 'fee_vouchers', 'employees', 'exam_results')
         AND cardinality("columns") BETWEEN 1 AND 30
         AND "sort_order" IN ('asc', 'desc')
         AND jsonb_typeof("filters") = 'object');
