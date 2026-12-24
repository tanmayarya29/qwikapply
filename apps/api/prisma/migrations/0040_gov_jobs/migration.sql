-- Government jobs in India: facts from official notices, with a link to the notice. A row with an owner was added by that user.
CREATE TABLE "gov_jobs" (
  "id" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "sourceRef" TEXT NOT NULL,
  "ownerId" TEXT,
  "kind" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "organisation" TEXT,
  "recruiter" TEXT NOT NULL,
  "noticeNo" TEXT,
  "vacancies" INTEGER,
  "payLevel" TEXT,
  "ageLimits" JSONB,
  "qualifications" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "feeRupees" INTEGER,
  "feeExempt" TEXT,
  "departmental" BOOLEAN NOT NULL DEFAULT false,
  "opensAt" TIMESTAMP(3),
  "closesAt" TIMESTAMP(3),
  "examDate" TIMESTAMP(3),
  "noticeUrl" TEXT NOT NULL,
  "applyUrl" TEXT NOT NULL,
  "checkedAt" TIMESTAMP(3) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gov_jobs_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gov_jobs_sourceRef_key" ON "gov_jobs"("sourceRef");
CREATE INDEX "gov_jobs_closesAt_idx" ON "gov_jobs"("closesAt");
CREATE INDEX "gov_jobs_ownerId_idx" ON "gov_jobs"("ownerId");
ALTER TABLE "gov_jobs" ADD CONSTRAINT "gov_jobs_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "gov_job_saves" (
  "userId" TEXT NOT NULL,
  "govJobId" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'saved',
  "remindedDays" INTEGER,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "gov_job_saves_pkey" PRIMARY KEY ("userId", "govJobId")
);
CREATE INDEX "gov_job_saves_govJobId_idx" ON "gov_job_saves"("govJobId");
ALTER TABLE "gov_job_saves" ADD CONSTRAINT "gov_job_saves_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "gov_job_saves" ADD CONSTRAINT "gov_job_saves_govJobId_fkey" FOREIGN KEY ("govJobId") REFERENCES "gov_jobs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- The file itself is in object storage, encrypted with its own key. That key is here, encrypted with the app's key.
CREATE TABLE "gov_documents" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "name" TEXT NOT NULL,
  "preset" TEXT,
  "mimeType" TEXT NOT NULL,
  "size" INTEGER NOT NULL,
  "width" INTEGER,
  "height" INTEGER,
  "objectKey" TEXT NOT NULL,
  "wrappedKey" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "gov_documents_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "gov_documents_objectKey_key" ON "gov_documents"("objectKey");
CREATE INDEX "gov_documents_userId_kind_idx" ON "gov_documents"("userId", "kind");
ALTER TABLE "gov_documents" ADD CONSTRAINT "gov_documents_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Form details such as parents' names and class 10 roll number, as one encrypted value.
-- "personal" (birth date, category, disability) is written only after the user opts in, and wiped when they opt out.
CREATE TABLE "gov_details" (
  "userId" TEXT NOT NULL,
  "data" TEXT,
  "personal" TEXT,
  "personalConsentAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "gov_details_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "gov_details" ADD CONSTRAINT "gov_details_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
