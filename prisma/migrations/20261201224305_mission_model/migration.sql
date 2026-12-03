-- CreateTable
CREATE TABLE "Mission" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "lineageId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "repoId" TEXT NOT NULL,
    "pathId" TEXT,
    "ownerId" TEXT NOT NULL,
    "mentorId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "taskTitle" TEXT NOT NULL,
    "taskDescription" TEXT NOT NULL DEFAULT '',
    "taskAcceptance" TEXT NOT NULL DEFAULT '[]',
    "sourceSha" TEXT,
    "publishedAt" TIMESTAMP(3),
    "publishedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "Mission_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MissionCriterion" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "missionId" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT true,
    "order" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "MissionCriterion_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Mission_orgId_status_idx" ON "Mission"("orgId", "status");

-- CreateIndex
CREATE INDEX "Mission_orgId_repoId_idx" ON "Mission"("orgId", "repoId");

-- CreateIndex
CREATE INDEX "Mission_repoId_idx" ON "Mission"("repoId");

-- CreateIndex
CREATE INDEX "Mission_pathId_idx" ON "Mission"("pathId");

-- CreateIndex
CREATE UNIQUE INDEX "Mission_lineageId_version_key" ON "Mission"("lineageId", "version");

-- CreateIndex
CREATE INDEX "MissionCriterion_missionId_idx" ON "MissionCriterion"("missionId");

-- CreateIndex
CREATE INDEX "MissionCriterion_orgId_idx" ON "MissionCriterion"("orgId");

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_repoId_fkey" FOREIGN KEY ("repoId") REFERENCES "Repository"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Mission" ADD CONSTRAINT "Mission_pathId_fkey" FOREIGN KEY ("pathId") REFERENCES "LearningPath"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissionCriterion" ADD CONSTRAINT "MissionCriterion_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "Mission"("id") ON DELETE CASCADE ON UPDATE CASCADE;
