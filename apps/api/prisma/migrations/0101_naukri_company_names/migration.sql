-- Jobs read from Naukri kept the rating, the number of reviews and a badge as part of the company's name.
UPDATE "companies" c
SET "name" = regexp_replace(regexp_replace(c."name", '^(.+?)[0-5]\.[0-9][0-9.]*K? Reviews.*$', '\1'), '^(.+?)Featured staffing consultancy$', '\1')
WHERE (c."name" ~ '[0-5]\.[0-9][0-9.]*K? Reviews' OR c."name" ~ '.Featured staffing consultancy$')
  AND EXISTS (SELECT 1 FROM "job_listings" j WHERE j."companyId" = c."id" AND j."platform" = 'naukri');
