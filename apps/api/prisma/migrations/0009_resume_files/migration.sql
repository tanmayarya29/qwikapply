-- AlterTable: rendered (ATS-friendly PDF) copy of a resume's structured content
ALTER TABLE "resumes" ADD COLUMN     "renderedFileKey" TEXT,
ADD COLUMN     "renderedAt" TIMESTAMP(3);

-- AlterTable: structured details on a timeline entry (e.g. the failure screenshot key)
ALTER TABLE "application_timeline" ADD COLUMN     "metadata" JSONB;
