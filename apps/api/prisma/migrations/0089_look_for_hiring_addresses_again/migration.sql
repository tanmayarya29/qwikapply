-- The search for a hiring address now follows a site's own links and knows the site by the job's city too, so sites without one are read again.
UPDATE "companies" SET "hiringEmailCheckedAt" = NULL WHERE "hiringEmail" IS NULL AND "hiringEmailCheckedAt" IS NOT NULL;
