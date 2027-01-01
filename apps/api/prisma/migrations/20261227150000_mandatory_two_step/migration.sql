-- Organizations can require two-step sign-in for chosen roles.
-- AlterTable
ALTER TABLE "roles" ADD COLUMN     "require_two_step" BOOLEAN NOT NULL DEFAULT false;
