-- AlterTable
ALTER TABLE "autopilot_settings"
  ADD COLUMN "scanParallel" INTEGER NOT NULL DEFAULT 3;
