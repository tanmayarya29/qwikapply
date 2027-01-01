-- These searches used the company's name without quotes, so LinkedIn often looked for something else. Each company gets a new one.
UPDATE "linkedin_reach" SET "state" = 'none_unquoted' WHERE "state" = 'none';
