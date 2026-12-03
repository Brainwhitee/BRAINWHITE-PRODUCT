-- CreateEnum
CREATE TYPE "ContributionStatus" AS ENUM ('EXPLORING', 'SANDBOX_OPENED', 'PR_OPENED', 'MERGED', 'CLOSED');

-- CreateTable
-- New table only: no existing rows are touched.
CREATE TABLE "Contribution" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "repoId" TEXT NOT NULL,
    "issueNumber" INTEGER NOT NULL,
    "issueTitle" TEXT NOT NULL,
    "status" "ContributionStatus" NOT NULL DEFAULT 'EXPLORING',
    "prUrl" TEXT,
    "prNumber" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Contribution_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Contribution_status_updatedAt_idx" ON "Contribution"("status", "updatedAt");

-- CreateIndex
CREATE INDEX "Contribution_repoId_idx" ON "Contribution"("repoId");

-- CreateIndex
CREATE UNIQUE INDEX "Contribution_userId_repoId_issueNumber_key" ON "Contribution"("userId", "repoId", "issueNumber");

-- AddForeignKey
ALTER TABLE "Contribution" ADD CONSTRAINT "Contribution_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Contribution" ADD CONSTRAINT "Contribution_repoId_fkey" FOREIGN KEY ("repoId") REFERENCES "Repository"("id") ON DELETE CASCADE ON UPDATE CASCADE;
