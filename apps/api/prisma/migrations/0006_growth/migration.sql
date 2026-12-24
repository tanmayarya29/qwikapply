-- CreateTable
CREATE TABLE "insight_docs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "insight_docs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "insight_docs_userId_idx" ON "insight_docs"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "insight_docs_applicationId_kind_key" ON "insight_docs"("applicationId", "kind");

-- AddForeignKey
ALTER TABLE "insight_docs" ADD CONSTRAINT "insight_docs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "insight_docs" ADD CONSTRAINT "insight_docs_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

