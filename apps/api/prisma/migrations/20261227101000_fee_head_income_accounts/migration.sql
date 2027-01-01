-- AlterTable
ALTER TABLE "fee_heads" ADD COLUMN     "income_account_id" UUID;

-- AlterTable
ALTER TABLE "fee_voucher_lines" ADD COLUMN     "income_account_id" UUID;

-- AddForeignKey
ALTER TABLE "fee_heads" ADD CONSTRAINT "fee_heads_income_account_id_fkey" FOREIGN KEY ("income_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fee_voucher_lines" ADD CONSTRAINT "fee_voucher_lines_income_account_id_fkey" FOREIGN KEY ("income_account_id") REFERENCES "ledger_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- A fee head's own income account is an income account of the same organization.
CREATE OR REPLACE FUNCTION fee_head_income_account_check() RETURNS trigger AS $$
BEGIN
  IF NEW."income_account_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ledger_accounts" a
     WHERE a."id" = NEW."income_account_id" AND a."organization_id" = NEW."organization_id" AND a."type" = 'INCOME'
  ) THEN
    RAISE EXCEPTION 'the income account of a fee head must be an income account of its organization' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fee_heads_income_account BEFORE INSERT OR UPDATE OF "income_account_id", "organization_id" ON "fee_heads"
  FOR EACH ROW EXECUTE FUNCTION fee_head_income_account_check();

-- The account a voucher line was credited to is an income account of the voucher's organization.
-- Existing lines keep NULL, which means the organization's fee income account (as they were posted).
CREATE OR REPLACE FUNCTION fee_voucher_line_income_account_check() RETURNS trigger AS $$
BEGIN
  IF NEW."income_account_id" IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM "ledger_accounts" a JOIN "fee_vouchers" v ON v."organization_id" = a."organization_id"
     WHERE a."id" = NEW."income_account_id" AND v."id" = NEW."voucher_id" AND a."type" = 'INCOME'
  ) THEN
    RAISE EXCEPTION 'a voucher line can only be credited to an income account of its organization' USING ERRCODE = 'P0001';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER fee_voucher_lines_income_account BEFORE INSERT ON "fee_voucher_lines"
  FOR EACH ROW EXECUTE FUNCTION fee_voucher_line_income_account_check();
