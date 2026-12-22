-- CreateEnum
CREATE TYPE "TransportDirection" AS ENUM ('BOTH', 'PICKUP', 'DROP');

-- CreateTable
CREATE TABLE "transport_settings" (
    "organization_id" UUID NOT NULL,
    "fee_head_id" UUID,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transport_settings_pkey" PRIMARY KEY ("organization_id")
);

-- CreateTable
CREATE TABLE "transport_vehicles" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "registration_number" VARCHAR(20) NOT NULL,
    "description" VARCHAR(120),
    "capacity" INTEGER NOT NULL,
    "driver_name" VARCHAR(120) NOT NULL,
    "driver_phone" VARCHAR(30) NOT NULL,
    "driver_license" VARCHAR(40),
    "insurance_expiry" DATE,
    "fitness_expiry" DATE,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transport_vehicles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_routes" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "vehicle_id" UUID,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transport_routes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_stops" (
    "id" UUID NOT NULL,
    "route_id" UUID NOT NULL,
    "name" VARCHAR(100) NOT NULL,
    "position" INTEGER NOT NULL,
    "pickup_time" VARCHAR(5),
    "drop_time" VARCHAR(5),
    "fare" DECIMAL(12,2) NOT NULL,

    CONSTRAINT "transport_stops_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transport_allocations" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "student_id" UUID NOT NULL,
    "stop_id" UUID NOT NULL,
    "direction" "TransportDirection" NOT NULL DEFAULT 'BOTH',
    "fare" DECIMAL(12,2) NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "transport_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "transport_vehicles_campus_id_idx" ON "transport_vehicles"("campus_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_vehicles_organization_id_registration_number_key" ON "transport_vehicles"("organization_id", "registration_number");

-- CreateIndex
CREATE INDEX "transport_routes_vehicle_id_idx" ON "transport_routes"("vehicle_id");

-- CreateIndex
CREATE UNIQUE INDEX "transport_routes_campus_id_name_key" ON "transport_routes"("campus_id", "name");

-- CreateIndex
CREATE INDEX "transport_stops_route_id_position_idx" ON "transport_stops"("route_id", "position");

-- CreateIndex
CREATE INDEX "transport_allocations_student_id_start_date_idx" ON "transport_allocations"("student_id", "start_date");

-- CreateIndex
CREATE INDEX "transport_allocations_stop_id_end_date_idx" ON "transport_allocations"("stop_id", "end_date");

-- AddForeignKey
ALTER TABLE "transport_settings" ADD CONSTRAINT "transport_settings_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_settings" ADD CONSTRAINT "transport_settings_fee_head_id_fkey" FOREIGN KEY ("fee_head_id") REFERENCES "fee_heads"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_vehicles" ADD CONSTRAINT "transport_vehicles_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_vehicles" ADD CONSTRAINT "transport_vehicles_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_routes" ADD CONSTRAINT "transport_routes_vehicle_id_fkey" FOREIGN KEY ("vehicle_id") REFERENCES "transport_vehicles"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_stops" ADD CONSTRAINT "transport_stops_route_id_fkey" FOREIGN KEY ("route_id") REFERENCES "transport_routes"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_allocations" ADD CONSTRAINT "transport_allocations_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_allocations" ADD CONSTRAINT "transport_allocations_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_allocations" ADD CONSTRAINT "transport_allocations_student_id_fkey" FOREIGN KEY ("student_id") REFERENCES "students"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_allocations" ADD CONSTRAINT "transport_allocations_stop_id_fkey" FOREIGN KEY ("stop_id") REFERENCES "transport_stops"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transport_allocations" ADD CONSTRAINT "transport_allocations_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- ── Hand-written integrity rules ─────────────────────────────────────────────

ALTER TABLE "transport_vehicles" ADD CONSTRAINT "transport_vehicles_capacity" CHECK ("capacity" > 0);
ALTER TABLE "transport_stops" ADD CONSTRAINT "transport_stops_fare" CHECK ("fare" >= 0);
ALTER TABLE "transport_allocations"
  ADD CONSTRAINT "transport_allocations_values" CHECK ("fare" >= 0 AND ("end_date" IS NULL OR "end_date" >= "start_date")),
  -- A student holds one seat at a time (btree_gist is enabled by the leave module).
  ADD CONSTRAINT "transport_allocations_no_overlap" EXCLUDE USING gist ("student_id" WITH =, daterange("start_date", "end_date", '[]') WITH &&);
