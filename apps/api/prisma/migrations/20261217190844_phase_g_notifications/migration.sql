-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('IN_APP', 'EMAIL', 'SMS', 'WHATSAPP');

-- CreateEnum
CREATE TYPE "DeliveryStatus" AS ENUM ('QUEUED', 'SENDING', 'SENT', 'FAILED', 'SKIPPED');

-- CreateEnum
CREATE TYPE "BroadcastStatus" AS ENUM ('SCHEDULED', 'SENDING', 'SENT', 'CANCELLED');

-- CreateTable
CREATE TABLE "notification_settings" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "event" VARCHAR(40) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "is_enabled" BOOLEAN NOT NULL,
    "subject" VARCHAR(200),
    "body" TEXT,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID,
    "user_id" UUID NOT NULL,
    "event" VARCHAR(40) NOT NULL,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "link" VARCHAR(300),
    "read_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID,
    "broadcast_id" UUID,
    "event" VARCHAR(40) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "user_id" UUID,
    "recipient_name" VARCHAR(160),
    "recipient" VARCHAR(254) NOT NULL,
    "subject" VARCHAR(200),
    "body" TEXT NOT NULL,
    "status" "DeliveryStatus" NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" VARCHAR(500),
    "provider" VARCHAR(40),
    "provider_message_id" VARCHAR(120),
    "next_attempt_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "user_id" UUID NOT NULL,
    "event" VARCHAR(40) NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "is_enabled" BOOLEAN NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("user_id","event","channel")
);

-- CreateTable
CREATE TABLE "notification_broadcasts" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID,
    "title" VARCHAR(200) NOT NULL,
    "body" TEXT NOT NULL,
    "role_ids" UUID[],
    "to_guardians" BOOLEAN NOT NULL DEFAULT false,
    "channels" "NotificationChannel"[],
    "scheduled_for" TIMESTAMPTZ(3) NOT NULL,
    "status" "BroadcastStatus" NOT NULL DEFAULT 'SCHEDULED',
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID NOT NULL,
    "sent_at" TIMESTAMPTZ(3),
    "cancelled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_broadcasts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "notification_settings_organization_id_event_channel_key" ON "notification_settings"("organization_id", "event", "channel");

-- CreateIndex
CREATE INDEX "notifications_user_id_read_at_created_at_idx" ON "notifications"("user_id", "read_at", "created_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_status_next_attempt_at_idx" ON "notification_deliveries"("status", "next_attempt_at");

-- CreateIndex
CREATE INDEX "notification_deliveries_organization_id_created_at_idx" ON "notification_deliveries"("organization_id", "created_at");

-- CreateIndex
CREATE INDEX "notification_broadcasts_status_scheduled_for_idx" ON "notification_broadcasts"("status", "scheduled_for");

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_broadcast_id_fkey" FOREIGN KEY ("broadcast_id") REFERENCES "notification_broadcasts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_broadcasts" ADD CONSTRAINT "notification_broadcasts_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_broadcasts" ADD CONSTRAINT "notification_broadcasts_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_broadcasts" ADD CONSTRAINT "notification_broadcasts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ── Integrity rules (hand-written) ─────────────────────────────────
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_shape" CHECK (
  "attempts" >= 0
  AND ("status" <> 'SENT' OR "sent_at" IS NOT NULL)
  AND ("channel" <> 'IN_APP')
);
ALTER TABLE "notification_broadcasts" ADD CONSTRAINT "notification_broadcasts_shape" CHECK (
  cardinality("channels") >= 1
  AND (cardinality("role_ids") >= 1 OR "to_guardians")
  AND "recipient_count" >= 0
  AND ("status" <> 'SENT' OR "sent_at" IS NOT NULL)
  AND ("status" <> 'CANCELLED' OR "cancelled_at" IS NOT NULL)
);

-- In-app notifications: only read_at may change.
CREATE OR REPLACE FUNCTION notifications_guard() RETURNS trigger AS $$
BEGIN
  IF NEW.user_id <> OLD.user_id OR NEW.title <> OLD.title OR NEW.body <> OLD.body OR NEW.event <> OLD.event
     OR NEW.link IS DISTINCT FROM OLD.link OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'Notifications cannot be edited' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "notifications_guard" BEFORE UPDATE ON "notifications" FOR EACH ROW EXECUTE FUNCTION notifications_guard();

-- Delivery log: never deleted; the message and address are fixed; sent and failed are final.
CREATE OR REPLACE FUNCTION notification_deliveries_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Delivery records are kept' USING ERRCODE = 'check_violation';
  END IF;
  IF NEW.recipient <> OLD.recipient OR NEW.body <> OLD.body OR NEW.subject IS DISTINCT FROM OLD.subject
     OR NEW.channel <> OLD.channel OR NEW.event <> OLD.event OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'A delivery''s message and recipient cannot change' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('SENT', 'FAILED', 'SKIPPED') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'A finished delivery cannot change status' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "notification_deliveries_guard" BEFORE UPDATE OR DELETE ON "notification_deliveries"
  FOR EACH ROW EXECUTE FUNCTION notification_deliveries_guard();

-- Broadcasts: never deleted; sent and cancelled broadcasts are final.
CREATE OR REPLACE FUNCTION notification_broadcasts_guard() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Broadcasts are kept; cancel instead' USING ERRCODE = 'check_violation';
  END IF;
  IF OLD.status IN ('SENT', 'CANCELLED') AND NEW.status <> OLD.status THEN
    RAISE EXCEPTION 'A sent or cancelled broadcast is final' USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER "notification_broadcasts_guard" BEFORE UPDATE OR DELETE ON "notification_broadcasts"
  FOR EACH ROW EXECUTE FUNCTION notification_broadcasts_guard();
