-- AlterTable
ALTER TABLE "fee_vouchers" ADD COLUMN     "last_reminder_at" TIMESTAMPTZ(3);

-- ── Hand-written ─────────────────────────────────────────────────────────────

-- Reminder runs look for live vouchers of a campus by due date.
CREATE INDEX "fee_vouchers_reminders_idx" ON "fee_vouchers" ("organization_id", "campus_id", "due_date") WHERE "status" IN ('UNPAID', 'PARTIALLY_PAID');
