-- These searches were read before LinkedIn had drawn the Connect and Message buttons, so nobody seemed to fit. Each company gets a new one.
UPDATE "linkedin_reach" SET "state" = 'none_early' WHERE "state" = 'none';
