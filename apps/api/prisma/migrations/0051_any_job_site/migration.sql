-- Whose own choice it was to use the login vault on sites without their terms being checked. Set from the terminal only.
ALTER TABLE "site_account_settings" ADD COLUMN "anySiteAt" TIMESTAMP(3);
