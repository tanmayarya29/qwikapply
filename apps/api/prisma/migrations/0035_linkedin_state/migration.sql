-- Whether the user connected LinkedIn in this browser, and whether they are signed in there. No LinkedIn data.
ALTER TABLE "extension_devices" ADD COLUMN "linkedinState" TEXT;
ALTER TABLE "extension_devices" ADD COLUMN "linkedinCheckedAt" TIMESTAMP(3);
