-- CreateEnum
CREATE TYPE "WorkflowModule" AS ENUM ('PURCHASE_ORDER', 'EXPENSE', 'FEE_CONCESSION', 'LEAVE_REQUEST');

-- AlterTable
ALTER TABLE "workflow_definitions" ADD COLUMN     "applies_to" "WorkflowModule";

-- AlterTable
ALTER TABLE "approval_requests" ADD COLUMN     "module_key" "WorkflowModule",
ADD COLUMN     "record_id" UUID;

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_module_key_record_id_key" ON "approval_requests"("module_key", "record_id");

-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- At most one active workflow per module approval point in an organization.
CREATE UNIQUE INDEX "workflow_definitions_one_active_per_module" ON "workflow_definitions" ("organization_id", "applies_to")
  WHERE "applies_to" IS NOT NULL AND "is_active";

-- A request either belongs to a module record or to nothing: both fields or neither.
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_record"
  CHECK (("module_key" IS NULL) = ("record_id" IS NULL));

-- Requests: the record a request approves is fixed once submitted, like its chain and amount.
CREATE OR REPLACE FUNCTION approval_requests_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Approval requests cannot be deleted; cancel or reject them instead.';
  END IF;
  IF OLD."status" <> 'PENDING' THEN
    RAISE EXCEPTION 'A decided approval request cannot be changed.';
  END IF;
  IF NEW."organization_id" <> OLD."organization_id" OR NEW."campus_id" <> OLD."campus_id"
     OR NEW."definition_id" <> OLD."definition_id" OR NEW."version_id" <> OLD."version_id"
     OR NEW."requested_by_id" <> OLD."requested_by_id" OR NEW."number" <> OLD."number"
     OR NEW."steps" <> OLD."steps" OR NEW."amount" IS DISTINCT FROM OLD."amount"
     OR NEW."module_key" IS DISTINCT FROM OLD."module_key" OR NEW."record_id" IS DISTINCT FROM OLD."record_id" THEN
    RAISE EXCEPTION 'The request, its chain and its amount are fixed once submitted.';
  END IF;
  IF NEW."current_step" < OLD."current_step" THEN
    RAISE EXCEPTION 'An approval request cannot move back a step.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
