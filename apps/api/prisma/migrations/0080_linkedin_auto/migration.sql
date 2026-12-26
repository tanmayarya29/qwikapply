-- When the user allowed the extension to work through LinkedIn by itself and press Submit. Off for everyone until they do.
ALTER TABLE "autopilot_settings" ADD COLUMN "linkedinAutoAt" TIMESTAMP(3);
