-- Jobs from Instahyre, Naukri and Foundit alert emails: several jobs may share one link (the email itself).
ALTER TABLE "job_leads" ADD COLUMN "jobKey" TEXT, ADD COLUMN "skills" TEXT[] DEFAULT ARRAY[]::TEXT[];
UPDATE "job_leads" SET "jobKey" = "url";
ALTER TABLE "job_leads" ALTER COLUMN "jobKey" SET NOT NULL;
DROP INDEX "job_leads_userId_url_key";
CREATE UNIQUE INDEX "job_leads_userId_jobKey_key" ON "job_leads"("userId", "jobKey");
