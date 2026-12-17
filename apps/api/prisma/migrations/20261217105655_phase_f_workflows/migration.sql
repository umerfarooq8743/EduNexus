-- CreateEnum
CREATE TYPE "ApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "ApprovalActionType" AS ENUM ('SUBMITTED', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateTable
CREATE TABLE "workflow_definitions" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "description" VARCHAR(500),
    "requester_role_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "uses_amount" BOOLEAN NOT NULL DEFAULT false,
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "workflow_definitions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "workflow_versions" (
    "id" UUID NOT NULL,
    "definition_id" UUID NOT NULL,
    "version" INTEGER NOT NULL,
    "steps" JSONB NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "workflow_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" UUID NOT NULL,
    "organization_id" UUID NOT NULL,
    "campus_id" UUID NOT NULL,
    "number" VARCHAR(30) NOT NULL,
    "definition_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "details" VARCHAR(4000),
    "amount" DECIMAL(14,2),
    "steps" JSONB NOT NULL,
    "current_step" INTEGER NOT NULL DEFAULT 0,
    "status" "ApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "requested_by_id" UUID NOT NULL,
    "submitted_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_actions" (
    "id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "step_index" INTEGER,
    "step_name" VARCHAR(120),
    "action" "ApprovalActionType" NOT NULL,
    "actor_id" UUID NOT NULL,
    "note" VARCHAR(1000),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_actions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "workflow_definitions_organization_id_name_key" ON "workflow_definitions"("organization_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "workflow_versions_definition_id_version_key" ON "workflow_versions"("definition_id", "version");

-- CreateIndex
CREATE INDEX "approval_requests_campus_id_status_idx" ON "approval_requests"("campus_id", "status");

-- CreateIndex
CREATE INDEX "approval_requests_requested_by_id_idx" ON "approval_requests"("requested_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "approval_requests_organization_id_number_key" ON "approval_requests"("organization_id", "number");

-- CreateIndex
CREATE INDEX "approval_actions_request_id_idx" ON "approval_actions"("request_id");

-- AddForeignKey
ALTER TABLE "workflow_definitions" ADD CONSTRAINT "workflow_definitions_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_definitions" ADD CONSTRAINT "workflow_definitions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "workflow_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_campus_id_fkey" FOREIGN KEY ("campus_id") REFERENCES "campuses"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_definition_id_fkey" FOREIGN KEY ("definition_id") REFERENCES "workflow_definitions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "workflow_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_id_fkey" FOREIGN KEY ("requested_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_request_id_fkey" FOREIGN KEY ("request_id") REFERENCES "approval_requests"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_actions" ADD CONSTRAINT "approval_actions_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ─── Integrity rules (Phase F workflows) ─────────────────────────────────────
ALTER TABLE "workflow_definitions" ADD CONSTRAINT "workflow_definitions_version" CHECK ("current_version" >= 1);
ALTER TABLE "workflow_versions" ADD CONSTRAINT "workflow_versions_steps"
  CHECK ("version" >= 1 AND jsonb_typeof("steps") = 'array' AND jsonb_array_length("steps") BETWEEN 1 AND 10);
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_amount" CHECK ("amount" IS NULL OR "amount" >= 0);
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_steps"
  CHECK (jsonb_typeof("steps") = 'array' AND jsonb_array_length("steps") >= 1
         AND "current_step" >= 0 AND "current_step" <= jsonb_array_length("steps"));
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_decided"
  CHECK (("status" = 'PENDING') = ("decided_at" IS NULL)
         AND ("status" <> 'APPROVED' OR "current_step" = jsonb_array_length("steps")));

-- Versions are snapshots: never edited or removed.
CREATE OR REPLACE FUNCTION workflow_versions_immutable() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Workflow versions cannot be changed or deleted; publish a new version instead.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER workflow_versions_immutable BEFORE UPDATE OR DELETE ON "workflow_versions"
  FOR EACH ROW EXECUTE FUNCTION workflow_versions_immutable();

-- Requests: only PENDING requests move; decided requests are final; never deleted.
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
     OR NEW."steps" <> OLD."steps" OR NEW."amount" IS DISTINCT FROM OLD."amount" THEN
    RAISE EXCEPTION 'The request, its chain and its amount are fixed once submitted.';
  END IF;
  IF NEW."current_step" < OLD."current_step" THEN
    RAISE EXCEPTION 'An approval request cannot move back a step.';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_requests_guard BEFORE UPDATE OR DELETE ON "approval_requests"
  FOR EACH ROW EXECUTE FUNCTION approval_requests_guard();

-- History is append-only.
CREATE OR REPLACE FUNCTION approval_actions_append_only() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Approval history cannot be changed or deleted.';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER approval_actions_append_only BEFORE UPDATE OR DELETE ON "approval_actions"
  FOR EACH ROW EXECUTE FUNCTION approval_actions_append_only();
