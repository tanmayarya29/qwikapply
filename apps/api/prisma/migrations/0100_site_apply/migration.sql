-- Applying on Instahyre, Naukri and Foundit in the user's own browser
CREATE TABLE "site_applying" (
    "userId" TEXT NOT NULL,
    "site" TEXT NOT NULL,
    "onAt" TIMESTAMP(3),
    "holdUntil" TIMESTAMP(3),
    "signedIn" BOOLEAN,
    "checkedAt" TIMESTAMP(3),

    CONSTRAINT "site_applying_pkey" PRIMARY KEY ("userId","site")
);
ALTER TABLE "site_applying" ADD CONSTRAINT "site_applying_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "applications" ADD COLUMN "siteApplyStartedAt" TIMESTAMP(3);
CREATE INDEX "applications_userId_siteApplyStartedAt_idx" ON "applications"("userId", "siteApplyStartedAt");
