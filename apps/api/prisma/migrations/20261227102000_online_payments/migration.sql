
-- CreateEnum
CREATE TYPE "PaymentLinkStatus" AS ENUM ('OPEN', 'PAID', 'EXPIRED', 'CANCELLED', 'FAILED', 'REFUSED');

-- CreateTable
CREATE TABLE "payment_links" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "voucher_id" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "provider_session_id" VARCHAR(255) NOT NULL,
    "url" VARCHAR(2048) NOT NULL,
    "amount" DECIMAL(12,2) NOT NULL,
    "currency" CHAR(3) NOT NULL,
    "status" "PaymentLinkStatus" NOT NULL DEFAULT 'OPEN',
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "provider_reference" VARCHAR(255),
    "payment_id" UUID,
    "failure_reason" VARCHAR(500),
    "settled_at" TIMESTAMPTZ(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "payment_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payment_webhook_events" (
    "id" UUID NOT NULL,
    "provider" VARCHAR(20) NOT NULL,
    "event_id" VARCHAR(255) NOT NULL,
    "event_type" VARCHAR(100) NOT NULL,
    "payment_link_id" UUID,
    "outcome" VARCHAR(20) NOT NULL,
    "detail" VARCHAR(500),
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "payment_webhook_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payment_links_payment_id_key" ON "payment_links"("payment_id");

-- CreateIndex
CREATE INDEX "payment_links_voucher_id_idx" ON "payment_links"("voucher_id");

-- CreateIndex
CREATE INDEX "payment_links_organization_id_campus_id_created_at_idx" ON "payment_links"("organization_id", "campus_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payment_links_provider_provider_session_id_key" ON "payment_links"("provider", "provider_session_id");

-- CreateIndex
CREATE INDEX "payment_webhook_events_payment_link_id_idx" ON "payment_webhook_events"("payment_link_id");

-- CreateIndex
CREATE UNIQUE INDEX "payment_webhook_events_provider_event_id_key" ON "payment_webhook_events"("provider", "event_id");

-- AddForeignKey
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_voucher_id_fkey" FOREIGN KEY ("voucher_id") REFERENCES "fee_vouchers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "fee_payments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_payment_link_id_fkey" FOREIGN KEY ("payment_link_id") REFERENCES "payment_links"("id") ON DELETE RESTRICT ON UPDATE CASCADE;



-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- At most one open payment link per voucher; a newer link replaces (cancels) the older one first.
CREATE UNIQUE INDEX "payment_links_one_open_per_voucher" ON "payment_links" ("voucher_id") WHERE "status" = 'OPEN';
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_amount" CHECK ("amount" > 0);
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_currency" CHECK ("currency" ~ '^[A-Z]{3}$');
-- A link is paid exactly when it points at the fee payment it produced.
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_paid" CHECK (("status" = 'PAID') = ("payment_id" IS NOT NULL));
ALTER TABLE "payment_links" ADD CONSTRAINT "payment_links_refused" CHECK ("status" NOT IN ('REFUSED', 'FAILED') OR "failure_reason" IS NOT NULL);
ALTER TABLE "payment_webhook_events" ADD CONSTRAINT "payment_webhook_events_outcome" CHECK ("outcome" IN ('RECORDED', 'REFUSED', 'UPDATED', 'IGNORED'));

-- Payment links are kept as a record (never deleted); the webhook log is append-only.
CREATE OR REPLACE FUNCTION payment_records_keep() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% rows are kept as a payment record and cannot be %', TG_TABLE_NAME, lower(TG_OP) USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER payment_links_no_delete BEFORE DELETE ON "payment_links" FOR EACH ROW EXECUTE FUNCTION payment_records_keep();
CREATE TRIGGER payment_webhook_events_append_only BEFORE UPDATE OR DELETE ON "payment_webhook_events" FOR EACH ROW EXECUTE FUNCTION payment_records_keep();
