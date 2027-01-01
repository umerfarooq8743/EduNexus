-- AlterEnum: the remaining module approval points a workflow can be attached to.
ALTER TYPE "WorkflowModule" ADD VALUE 'FEE_REFUND';
ALTER TYPE "WorkflowModule" ADD VALUE 'ATTENDANCE_CORRECTION';
ALTER TYPE "WorkflowModule" ADD VALUE 'MARK_SHEET';

-- A mark sheet returned for changes is submitted again, so one record can have several approval requests over time.
DROP INDEX "approval_requests_module_key_record_id_key";

-- CreateIndex
CREATE INDEX "approval_requests_module_key_record_id_idx" ON "approval_requests"("module_key", "record_id");

-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- A module record has at most one approval request in progress at a time.
CREATE UNIQUE INDEX "approval_requests_one_pending_per_record" ON "approval_requests" ("module_key", "record_id")
  WHERE "module_key" IS NOT NULL AND "status" = 'PENDING';
