-- When autopilot read a job's form, found questions only the user may answer, and left the job in the list of matches.
ALTER TABLE "applications" ADD COLUMN "needsYouCheckedAt" TIMESTAMP(3);
