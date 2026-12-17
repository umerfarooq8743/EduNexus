-- CreateEnum
CREATE TYPE "FeeFrequency" AS ENUM ('MONTHLY', 'ANNUAL', 'ONE_TIME');

-- CreateEnum
CREATE TYPE "FeeVoucherStatus" AS ENUM ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'CHEQUE', 'CARD', 'ONLINE');

-- CreateEnum
CREATE TYPE "ConcessionType" AS ENUM ('PERCENTAGE', 'FIXED');

-- CreateEnum
CREATE TYPE "ConcessionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'REVOKED');

-- CreateEnum
CREATE TYPE "LedgerAccountType" AS ENUM ('ASSET', 'LIABILITY', 'EQUITY', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "JournalSource" AS ENUM ('FEE_VOUCHER', 'FEE_VOUCHER_CANCEL', 'LATE_FEE', 'FEE_PAYMENT', 'FEE_PAYMENT_REVERSAL', 'MANUAL', 'MANUAL_REVERSAL');

-- CreateTable
CREATE TABLE "fee_heads" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "code" VARCHAR(20) NOT NULL,
    "description" VARCHAR(300),
    "default_frequency" "FeeFrequency" NOT NULL DEFAULT 'MONTHLY',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_heads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structures" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "due_day" INTEGER NOT NULL DEFAULT 10,
    "late_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_structures_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_structure_items" (
    "id" UUID NOT NULL,
    "structure_id" UUID NOT NULL,
    "fee_head_id" UUID NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "frequency" "FeeFrequency" NOT NULL,

    CONSTRAINT "fee_structure_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "student_concessions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "fee_head_id" UUID,
    "type" "ConcessionType" NOT NULL,
    "value" DECIMAL(12,2) NOT NULL,
    "reason" VARCHAR(500) NOT NULL,
    "status" "ConcessionStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMPTZ(3),
    "decision_note" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "student_concessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_vouchers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "academic_year_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "section_id" UUID NOT NULL,
    "class_id" UUID NOT NULL,
    "structure_id" UUID,
    "number" VARCHAR(30) NOT NULL,
    "period" CHAR(7) NOT NULL,
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "gross_amount" DECIMAL(12,2) NOT NULL,
    "concession_amount" DECIMAL(12,2) NOT NULL,
    "net_amount" DECIMAL(12,2) NOT NULL,
    "late_fee" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "fine_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "paid_amount" DECIMAL(12,2) NOT NULL DEFAULT 0,
    "status" "FeeVoucherStatus" NOT NULL DEFAULT 'UNPAID',
    "cancelled_at" TIMESTAMPTZ(3),
    "cancelled_by_id" UUID,
    "cancel_reason" VARCHAR(500),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "fee_vouchers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_voucher_lines" (
    "id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "fee_head_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "description" VARCHAR(120) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "concession" DECIMAL(12,2) NOT NULL,
    "net" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "fee_voucher_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "fee_payments" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "receipt_number" VARCHAR(30) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "method" "PaymentMethod" NOT NULL,
    "reference" VARCHAR(80),
    "paid_on" DATE NOT NULL,
    "note" VARCHAR(300),
    "received_by_id" UUID NOT NULL,
    "reversal_of_id" UUID,
    "reason" VARCHAR(500),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "fee_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_accounts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "code" VARCHAR(6) NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "type" "LedgerAccountType" NOT NULL,
    "description" VARCHAR(300),
    "system_key" VARCHAR(30),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "ledger_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_entries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID,
    "number" VARCHAR(30) NOT NULL,
    "entry_date" DATE NOT NULL,
    "source" "JournalSource" NOT NULL,
    "source_id" UUID,
    "memo" VARCHAR(300) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "reversal_of_id" UUID,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "journal_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "journal_lines" (
    "id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "debit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "credit" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "note" VARCHAR(200),

    CONSTRAINT "journal_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "fee_heads_organization_id_code_key" ON "fee_heads"("organization_id", "code");

-- CreateIndex
CREATE INDEX "fee_structures_organization_id_campus_id_idx" ON "fee_structures"("organization_id", "campus_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structures_academic_year_id_class_id_key" ON "fee_structures"("academic_year_id", "class_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_structure_items_structure_id_fee_head_id_key" ON "fee_structure_items"("structure_id", "fee_head_id");

-- CreateIndex
CREATE INDEX "student_concessions_organization_id_campus_id_status_idx" ON "student_concessions"("organization_id", "campus_id", "status");

-- CreateIndex
CREATE INDEX "student_concessions_student_id_academic_year_id_idx" ON "student_concessions"("student_id", "academic_year_id");

-- CreateIndex
CREATE INDEX "fee_vouchers_organization_id_campus_id_period_idx" ON "fee_vouchers"("organization_id", "campus_id", "period");

-- CreateIndex
CREATE INDEX "fee_vouchers_student_id_idx" ON "fee_vouchers"("student_id");

-- CreateIndex
CREATE INDEX "fee_vouchers_status_due_date_idx" ON "fee_vouchers"("status", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "fee_vouchers_organization_id_number_key" ON "fee_vouchers"("organization_id", "number");

-- CreateIndex
CREATE INDEX "fee_voucher_lines_fee_head_id_idx" ON "fee_voucher_lines"("fee_head_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_voucher_lines_voucher_id_position_key" ON "fee_voucher_lines"("voucher_id", "position");

-- CreateIndex
CREATE UNIQUE INDEX "fee_payments_reversal_of_id_key" ON "fee_payments"("reversal_of_id");

-- CreateIndex
CREATE INDEX "fee_payments_organization_id_campus_id_paid_on_idx" ON "fee_payments"("organization_id", "campus_id", "paid_on");

-- CreateIndex
CREATE INDEX "fee_payments_voucher_id_idx" ON "fee_payments"("voucher_id");

-- CreateIndex
CREATE UNIQUE INDEX "fee_payments_organization_id_receipt_number_key" ON "fee_payments"("organization_id", "receipt_number");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_organization_id_code_key" ON "ledger_accounts"("organization_id", "code");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_accounts_organization_id_system_key_key" ON "ledger_accounts"("organization_id", "system_key");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_reversal_of_id_key" ON "journal_entries"("reversal_of_id");

-- CreateIndex
CREATE INDEX "journal_entries_organization_id_entry_date_idx" ON "journal_entries"("organization_id", "entry_date");

-- CreateIndex
CREATE INDEX "journal_entries_source_source_id_idx" ON "journal_entries"("source", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_entries_organization_id_number_key" ON "journal_entries"("organization_id", "number");

-- CreateIndex
CREATE INDEX "journal_lines_account_id_idx" ON "journal_lines"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "journal_lines_entry_id_position_key" ON "journal_lines"("entry_id", "position");

-- AddForeignKey
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structure_items" ADD CONSTRAINT "fee_structure_items_structure_id_fkey" FOREIGN KEY ("structure_id") REFERENCES "fee_structures"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_structure_items" ADD CONSTRAINT "fee_structure_items_fee_head_id_fkey" FOREIGN KEY ("fee_head_id") REFERENCES "fee_heads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_fee_head_id_fkey" FOREIGN KEY ("fee_head_id") REFERENCES "fee_heads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_academic_year_id_fkey" FOREIGN KEY ("academic_year_id") REFERENCES "academic_years"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_section_id_fkey" FOREIGN KEY ("section_id") REFERENCES "sections"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_class_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_structure_id_fkey" FOREIGN KEY ("structure_id") REFERENCES "fee_structures"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_cancelled_by_id_fkey" FOREIGN KEY ("cancelled_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_voucher_lines" ADD CONSTRAINT "fee_voucher_lines_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "fee_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_voucher_lines" ADD CONSTRAINT "fee_voucher_lines_fee_head_id_fkey" FOREIGN KEY ("fee_head_id") REFERENCES "fee_heads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "fee_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_received_by_id_fkey" FOREIGN KEY ("received_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "fee_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_accounts" ADD CONSTRAINT "ledger_accounts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_entries" ADD CONSTRAINT "journal_entries_reversal_of_id_fkey" FOREIGN KEY ("reversal_of_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_entry_id_fkey" FOREIGN KEY ("entry_id") REFERENCES "journal_entries"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Hand-written integrity rules (Phase D) ──────────────────────────────────

-- Fee setup
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_due_day" CHECK ("due_day" BETWEEN 1 AND 28);
ALTER TABLE "fee_structures" ADD CONSTRAINT "fee_structures_late_fee" CHECK ("late_fee" >= 0);
ALTER TABLE "fee_structure_items" ADD CONSTRAINT "fee_structure_items_amount" CHECK ("amount" > 0);

-- Concessions
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_value"
  CHECK ("value" > 0 AND ("type" <> 'PERCENTAGE' OR "value" <= 100));
ALTER TABLE "student_concessions" ADD CONSTRAINT "student_concessions_decision"
  CHECK (("status" = 'PENDING') = ("decided_at" IS NULL AND "decided_by_id" IS NULL));

-- Vouchers: one live voucher per student per month; amounts consistent; cancelled only when nothing is paid.
CREATE UNIQUE INDEX "fee_vouchers_one_live_per_period" ON "fee_vouchers" ("student_id", "period") WHERE "status" <> 'CANCELLED';
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_period" CHECK ("period" ~ '^\d{4}-(0[1-9]|1[0-2])$');
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_dates" CHECK ("due_date" >= "issue_date");
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_amounts" CHECK (
  "gross_amount" >= 0 AND "concession_amount" >= 0 AND "net_amount" >= 0 AND "late_fee" >= 0 AND "fine_amount" >= 0
  AND "net_amount" = "gross_amount" - "concession_amount"
  AND "paid_amount" >= 0 AND "paid_amount" <= "net_amount" + "fine_amount");
ALTER TABLE "fee_vouchers" ADD CONSTRAINT "fee_vouchers_cancelled" CHECK (
  ("status" = 'CANCELLED') = ("cancelled_at" IS NOT NULL)
  AND ("status" <> 'CANCELLED' OR ("paid_amount" = 0 AND "cancel_reason" IS NOT NULL AND "cancelled_by_id" IS NOT NULL)));
ALTER TABLE "fee_voucher_lines" ADD CONSTRAINT "fee_voucher_lines_amounts"
  CHECK ("amount" >= 0 AND "concession" >= 0 AND "concession" <= "amount" AND "net" = "amount" - "concession");

-- Payments: a payment is positive; a reversal is negative, points at the original and has a reason.
ALTER TABLE "fee_payments" ADD CONSTRAINT "fee_payments_kind" CHECK (
  ("reversal_of_id" IS NULL AND "amount" > 0)
  OR ("reversal_of_id" IS NOT NULL AND "amount" < 0 AND "reason" IS NOT NULL));

-- Journals: each line strictly one-sided and positive.
ALTER TABLE "journal_lines" ADD CONSTRAINT "journal_lines_one_side"
  CHECK ("debit" >= 0 AND "credit" >= 0 AND (("debit" > 0) <> ("credit" > 0)));

-- Posted money records are immutable: corrections are reversals, never edits or deletions.
CREATE OR REPLACE FUNCTION finance_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are immutable; post a reversal instead', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fee_payments_immutable BEFORE UPDATE OR DELETE ON "fee_payments" FOR EACH ROW EXECUTE FUNCTION finance_immutable();
CREATE TRIGGER journal_entries_immutable BEFORE UPDATE OR DELETE ON "journal_entries" FOR EACH ROW EXECUTE FUNCTION finance_immutable();
CREATE TRIGGER journal_lines_immutable BEFORE UPDATE OR DELETE ON "journal_lines" FOR EACH ROW EXECUTE FUNCTION finance_immutable();
CREATE TRIGGER fee_voucher_lines_immutable BEFORE UPDATE OR DELETE ON "fee_voucher_lines" FOR EACH ROW EXECUTE FUNCTION finance_immutable();
CREATE TRIGGER fee_payments_no_truncate BEFORE TRUNCATE ON "fee_payments" EXECUTE FUNCTION finance_immutable();
CREATE TRIGGER journal_lines_no_truncate BEFORE TRUNCATE ON "journal_lines" EXECUTE FUNCTION finance_immutable();

-- Vouchers are cancelled, never deleted.
CREATE OR REPLACE FUNCTION fee_vouchers_no_delete() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'fee vouchers cannot be deleted; cancel them instead' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fee_vouchers_no_delete BEFORE DELETE ON "fee_vouchers" FOR EACH ROW EXECUTE FUNCTION fee_vouchers_no_delete();

-- Every journal entry balances (checked at commit, after all its lines are inserted).
CREATE OR REPLACE FUNCTION journal_entry_balanced() RETURNS trigger AS $$
DECLARE
  dr numeric;
  cr numeric;
  n integer;
BEGIN
  SELECT COALESCE(SUM("debit"), 0), COALESCE(SUM("credit"), 0), COUNT(*) INTO dr, cr, n
    FROM "journal_lines" WHERE "entry_id" = NEW."entry_id";
  IF n < 2 OR dr <> cr THEN
    RAISE EXCEPTION 'journal entry % is not balanced (debits %, credits %, lines %)', NEW."entry_id", dr, cr, n USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER journal_lines_balanced AFTER INSERT ON "journal_lines"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_balanced();

-- A journal entry with no lines at all is also rejected at commit.
CREATE OR REPLACE FUNCTION journal_entry_has_lines() RETURNS trigger AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "journal_lines" WHERE "entry_id" = NEW."id") THEN
    RAISE EXCEPTION 'journal entry % has no lines', NEW."id" USING ERRCODE = 'P0001';
  END IF;
  RETURN NULL;
END;
$$ LANGUAGE plpgsql;
CREATE CONSTRAINT TRIGGER journal_entries_have_lines AFTER INSERT ON "journal_entries"
  DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION journal_entry_has_lines();
