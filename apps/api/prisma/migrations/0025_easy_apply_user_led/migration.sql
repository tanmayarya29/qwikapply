-- Easy Apply is now led by the user: they open the job, the extension fills the form, they press Submit.
-- Background scanning of LinkedIn and background submitting are gone, with their settings and records.
DROP TABLE "extension_scans";
ALTER TABLE "extension_devices" DROP COLUMN "autoApplyConsentedAt";

ALTER TABLE "autopilot_settings"
  DROP COLUMN "scanMaxPerDay",
  DROP COLUMN "scanMinGapMinutes",
  DROP COLUMN "scanMaxPages",
  DROP COLUMN "scanSearches",
  DROP COLUMN "scanCursor",
  DROP COLUMN "scanParallel",
  DROP COLUMN "extensionTabs",
  ALTER COLUMN "linkedinApplyEnabled" SET DEFAULT false,
  ALTER COLUMN "linkedinDailyCap" SET DEFAULT 10,
  ADD COLUMN "linkedinOnlyMatching" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "linkedinConsentAt" TIMESTAMP(3),
  ADD COLUMN "linkedinHoldUntil" TIMESTAMP(3);

-- Nobody has seen the new warning yet, so everyone starts switched off.
UPDATE "autopilot_settings" SET "linkedinApplyEnabled" = false, "linkedinDailyCap" = LEAST("linkedinDailyCap", 25);

ALTER TABLE "applications" ADD COLUMN "easyApplyStartedAt" TIMESTAMP(3);
CREATE INDEX "applications_userId_easyApplyStartedAt_idx" ON "applications"("userId", "easyApplyStartedAt");

-- Switches an admin can flip for everyone at once. No row means on.
CREATE TABLE "feature_switches" (
  "key" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  "updatedBy" TEXT,
  CONSTRAINT "feature_switches_pkey" PRIMARY KEY ("key")
);
