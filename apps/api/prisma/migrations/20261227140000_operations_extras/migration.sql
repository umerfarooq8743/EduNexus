-- CreateEnum
CREATE TYPE "DocumentStorageBackend" AS ENUM ('LOCAL', 'S3');

-- AlterTable
ALTER TABLE "assets" ADD COLUMN     "disposed_on" DATE,
ADD COLUMN     "salvage_value" DECIMAL(12,2),
ADD COLUMN     "useful_life_months" INTEGER;

-- AlterTable
ALTER TABLE "documents" ADD COLUMN     "storage_backend" "DocumentStorageBackend" NOT NULL DEFAULT 'LOCAL';

-- CreateTable
CREATE TABLE "vehicle_trackers" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "name" VARCHAR(80) NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMPTZ(3),
    "revoked_at" TIMESTAMPTZ(3),

    CONSTRAINT "vehicle_trackers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vehicle_locations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "vehicle_id" UUID NOT NULL,
    "tracker_id" UUID NOT NULL,
    "latitude" DECIMAL(9,6) NOT NULL,
    "longitude" DECIMAL(9,6) NOT NULL,
    "speed_kmh" DECIMAL(5,1),
    "heading" DECIMAL(4,1),
    "accuracy_m" DECIMAL(8,1),
    "recorded_at" TIMESTAMPTZ(3) NOT NULL,
    "received_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "vehicle_locations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "vehicle_trackers_token_hash_key" ON "vehicle_trackers"("token_hash");

-- CreateIndex
CREATE INDEX "vehicle_trackers_vehicle_id_idx" ON "vehicle_trackers"("vehicle_id");

-- CreateIndex
CREATE INDEX "vehicle_locations_vehicle_id_recorded_at_idx" ON "vehicle_locations"("vehicle_id", "recorded_at" DESC);

-- CreateIndex
CREATE INDEX "vehicle_locations_recorded_at_idx" ON "vehicle_locations"("recorded_at");

-- AddForeignKey
ALTER TABLE "vehicle_trackers" ADD CONSTRAINT "vehicle_trackers_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_trackers" ADD CONSTRAINT "vehicle_trackers_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_trackers" ADD CONSTRAINT "vehicle_trackers_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "transport_vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_trackers" ADD CONSTRAINT "vehicle_trackers_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_locations" ADD CONSTRAINT "vehicle_locations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_locations" ADD CONSTRAINT "vehicle_locations_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "transport_vehicles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vehicle_locations" ADD CONSTRAINT "vehicle_locations_tracker_id_fkey" FOREIGN KEY ("tracker_id") REFERENCES "vehicle_trackers"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- ── Hand-written integrity rules ─────────────────────────────────────────────

-- Assets already disposed of get the day they were last changed as their disposal date.
UPDATE "assets" SET "disposed_on" = GREATEST(("updated_at" AT TIME ZONE 'UTC')::date, COALESCE("purchased_on", '1900-01-01'::date)) WHERE "status" = 'DISPOSED';

ALTER TABLE "assets" ADD CONSTRAINT "assets_depreciation" CHECK (
  ("useful_life_months" IS NULL OR ("useful_life_months" BETWEEN 1 AND 1200 AND "cost" IS NOT NULL AND "purchased_on" IS NOT NULL))
  AND ("salvage_value" IS NULL OR ("salvage_value" >= 0 AND "cost" IS NOT NULL AND "salvage_value" <= "cost"))
);
ALTER TABLE "assets" ADD CONSTRAINT "assets_disposal" CHECK (
  ("status" = 'DISPOSED') = ("disposed_on" IS NOT NULL)
  AND ("disposed_on" IS NULL OR "purchased_on" IS NULL OR "disposed_on" >= "purchased_on")
);

ALTER TABLE "vehicle_trackers" ADD CONSTRAINT "vehicle_trackers_revoked" CHECK ("revoked_at" IS NULL OR "revoked_at" >= "created_at");

ALTER TABLE "vehicle_locations" ADD CONSTRAINT "vehicle_locations_values" CHECK (
  "latitude" BETWEEN -90 AND 90
  AND "longitude" BETWEEN -180 AND 180
  AND ("speed_kmh" IS NULL OR "speed_kmh" >= 0)
  AND ("heading" IS NULL OR "heading" BETWEEN 0 AND 360)
  AND ("accuracy_m" IS NULL OR "accuracy_m" >= 0)
);

-- Positions are a log: they are never changed, only removed when older than the retention period.
CREATE FUNCTION "vehicle_locations_no_update"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'vehicle locations are append-only';
END $$;
CREATE TRIGGER "vehicle_locations_no_update" BEFORE UPDATE ON "vehicle_locations" FOR EACH ROW EXECUTE FUNCTION "vehicle_locations_no_update"();
