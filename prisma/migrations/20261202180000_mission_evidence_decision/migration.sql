-- CreateTable
CREATE TABLE "MissionEvidence" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "missionId" TEXT NOT NULL,
    "lineageId" TEXT NOT NULL,
    "learnerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "prUrl" TEXT NOT NULL,
    "explanation" TEXT NOT NULL,
    "submittedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissionEvidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MissionDecision" (
    "id" TEXT NOT NULL,
    "orgId" TEXT NOT NULL,
    "evidenceId" TEXT NOT NULL,
    "reviewerId" TEXT NOT NULL,
    "outcome" TEXT NOT NULL,
    "reason" TEXT NOT NULL DEFAULT '',
    "criteria" TEXT NOT NULL DEFAULT '[]',
    "decidedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "MissionDecision_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "MissionEvidence_orgId_submittedAt_idx" ON "MissionEvidence"("orgId", "submittedAt");

-- CreateIndex
CREATE INDEX "MissionEvidence_missionId_idx" ON "MissionEvidence"("missionId");

-- CreateIndex
CREATE UNIQUE INDEX "MissionEvidence_assignmentId_lineageId_version_key" ON "MissionEvidence"("assignmentId", "lineageId", "version");

-- CreateIndex
CREATE UNIQUE INDEX "MissionDecision_evidenceId_key" ON "MissionDecision"("evidenceId");

-- CreateIndex
CREATE INDEX "MissionDecision_orgId_idx" ON "MissionDecision"("orgId");

-- AddForeignKey
ALTER TABLE "MissionEvidence" ADD CONSTRAINT "MissionEvidence_orgId_fkey" FOREIGN KEY ("orgId") REFERENCES "Organisation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissionEvidence" ADD CONSTRAINT "MissionEvidence_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "Assignment"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissionEvidence" ADD CONSTRAINT "MissionEvidence_missionId_fkey" FOREIGN KEY ("missionId") REFERENCES "Mission"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MissionDecision" ADD CONSTRAINT "MissionDecision_evidenceId_fkey" FOREIGN KEY ("evidenceId") REFERENCES "MissionEvidence"("id") ON DELETE CASCADE ON UPDATE CASCADE;
