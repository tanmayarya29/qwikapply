-- LinkedIn draws a long list of skills only in a tab that is in front, so a read in the background can miss some.
ALTER TABLE "site_profiles" ADD COLUMN "partial" BOOLEAN NOT NULL DEFAULT false;
