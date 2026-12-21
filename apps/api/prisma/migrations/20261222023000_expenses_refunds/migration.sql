-- CreateEnum
CREATE TYPE "PayoutStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'PAID', 'REVERSED');

-- AlterEnum
ALTER TYPE "JournalSource" ADD VALUE 'EXPENSE';
ALTER TYPE "JournalSource" ADD VALUE 'EXPENSE_PAYMENT';
ALTER TYPE "JournalSource" ADD VALUE 'EXPENSE_REVERSAL';
ALTER TYPE "JournalSource" ADD VALUE 'FEE_REFUND';
ALTER TYPE "JournalSource" ADD VALUE 'FEE_REFUND_PAYMENT';
ALTER TYPE "JournalSource" ADD VALUE 'FEE_REFUND_REVERSAL';

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "account_id" UUID NOT NULL,
    "payee" VARCHAR(120) NOT NULL,
    "description" VARCHAR(300) NOT NULL,
    "bill_reference" VARCHAR(80),
    "expense_date" DATE NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "paid_on" DATE,
    "payment_method" "PaymentMethod",
    "payment_reference" VARCHAR(80),
    "paid_by_id" UUID,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expenses_organization_id_campus_id_status_idx" ON "expenses"("organization_id", "campus_id", "status");

-- CreateIndex
CREATE INDEX "expenses_account_id_idx" ON "expenses"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_organization_id_number_key" ON "expenses"("organization_id", "number");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateTable
CREATE TABLE "fee_refunds" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "voucher_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "approved_on" DATE,
    "status" "PayoutStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "paid_on" DATE,
    "payment_method" "PaymentMethod",
    "payment_reference" VARCHAR(80),
    "paid_by_id" UUID,
    "reversed_at" TIMESTAMPTZ(3),
    "reversed_by_id" UUID,
    "reversal_reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "fee_refunds_organization_id_campus_id_status_idx" ON "fee_refunds"("organization_id", "campus_id", "status");

-- CreateIndex
CREATE INDEX "fee_refunds_voucher_id_idx" ON "fee_refunds"("voucher_id");

-- CreateIndex
CREATE INDEX "fee_refunds_student_id_idx" ON "fee_refunds"("student_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_refunds_organization_id_number_key" ON "fee_refunds"("organization_id", "number");

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_paid_by_id_fkey" FOREIGN KEY ("paid_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_reversed_by_id_fkey" FOREIGN KEY ("reversed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "fee_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (expenses and refunds) ─────────────────────

ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount" CHECK ("amount" > 0);
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_decision" CHECK (
  ("status" IN ('PENDING', 'CANCELLED')) = ("decided_by_id" IS NULL)
  AND ("decided_by_id" IS NULL) = ("decided_at" IS NULL)
  AND ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id"));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_payment" CHECK (
  ("paid_on" IS NULL) = ("paid_by_id" IS NULL) AND ("paid_on" IS NULL) = ("payment_method" IS NULL)
  AND ("status" <> 'PAID' OR "paid_on" IS NOT NULL)
  AND ("status" IN ('PAID', 'REVERSED') OR "paid_on" IS NULL));
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_reversal" CHECK (
  ("status" = 'REVERSED') = ("reversed_at" IS NOT NULL)
  AND ("status" = 'REVERSED') = ("reversed_by_id" IS NOT NULL)
  AND ("status" = 'REVERSED') = ("reversal_reason" IS NOT NULL));

ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_amount" CHECK ("amount" > 0);
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_decision" CHECK (
  ("status" IN ('PENDING', 'CANCELLED')) = ("decided_by_id" IS NULL)
  AND ("decided_by_id" IS NULL) = ("decided_at" IS NULL)
  AND ("decided_by_id" IS NULL OR "decided_by_id" <> "requested_by_id"));
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_payment" CHECK (
  ("paid_on" IS NULL) = ("paid_by_id" IS NULL) AND ("paid_on" IS NULL) = ("payment_method" IS NULL)
  AND ("status" <> 'PAID' OR "paid_on" IS NOT NULL)
  AND ("status" IN ('PAID', 'REVERSED') OR "paid_on" IS NULL));
ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_reversal" CHECK (
  ("status" = 'REVERSED') = ("reversed_at" IS NOT NULL)
  AND ("status" = 'REVERSED') = ("reversed_by_id" IS NOT NULL)
  AND ("status" = 'REVERSED') = ("reversal_reason" IS NOT NULL));

ALTER TABLE "fee_refunds" ADD CONSTRAINT "fee_refunds_approved_on"
  CHECK (("status" IN ('APPROVED', 'PAID', 'REVERSED')) = ("approved_on" IS NOT NULL));

-- Requests move one way only, are never deleted, and what was requested never changes.
CREATE OR REPLACE FUNCTION payout_guard() RETURNS trigger AS $$
DECLARE
  lifecycle text[] := ARRAY['status', 'decided_by_id', 'decided_at', 'decision_note', 'approved_on', 'paid_on', 'payment_method',
                            'payment_reference', 'paid_by_id', 'reversed_at', 'reversed_by_id', 'reversal_reason', 'updated_at'];
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION '% rows cannot be deleted; reject, cancel or reverse them instead', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF (to_jsonb(NEW) - lifecycle) IS DISTINCT FROM (to_jsonb(OLD) - lifecycle) THEN
    RAISE EXCEPTION '% details are fixed once submitted', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF NOT ((OLD."status" = 'PENDING' AND NEW."status" IN ('APPROVED', 'REJECTED', 'CANCELLED'))
       OR (OLD."status" = 'APPROVED' AND NEW."status" IN ('PAID', 'REVERSED'))
       OR (OLD."status" = 'PAID' AND NEW."status" = 'REVERSED')) THEN
    RAISE EXCEPTION '% cannot move from % to %', TG_TABLE_NAME, OLD."status", NEW."status" USING ERRCODE = 'P0001';
  END IF;
  IF OLD."decided_by_id" IS NOT NULL AND ((NEW."decided_by_id", NEW."decided_at", NEW."decision_note") IS DISTINCT FROM (OLD."decided_by_id", OLD."decided_at", OLD."decision_note")
       OR (to_jsonb(NEW) -> 'approved_on') IS DISTINCT FROM (to_jsonb(OLD) -> 'approved_on')) THEN
    RAISE EXCEPTION '% decisions cannot be changed', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  IF OLD."paid_on" IS NOT NULL AND (NEW."paid_on", NEW."payment_method", NEW."payment_reference", NEW."paid_by_id") IS DISTINCT FROM (OLD."paid_on", OLD."payment_method", OLD."payment_reference", OLD."paid_by_id") THEN
    RAISE EXCEPTION '% payments cannot be changed', TG_TABLE_NAME USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER expenses_guard BEFORE UPDATE OR DELETE ON "expenses" FOR EACH ROW EXECUTE FUNCTION payout_guard();
CREATE TRIGGER fee_refunds_guard BEFORE UPDATE OR DELETE ON "fee_refunds" FOR EACH ROW EXECUTE FUNCTION payout_guard();
