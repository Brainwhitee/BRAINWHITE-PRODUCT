-- Additive only: btree indexes on foreign keys and filter columns used by real queries.
-- IF NOT EXISTS keeps this idempotent if the founder pre-created any of them with
-- CREATE INDEX CONCURRENTLY on production before running migrate deploy.

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Session_userId_idx" ON "Session"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Notification_userId_idx" ON "Notification"("userId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "File_moduleId_idx" ON "File"("moduleId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Symbol_fileId_idx" ON "Symbol"("fileId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "SyncRun_repoId_startedAt_idx" ON "SyncRun"("repoId", "startedAt");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PathSection_pathId_idx" ON "PathSection"("pathId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PathItem_sectionId_idx" ON "PathItem"("sectionId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Handout_pathId_idx" ON "Handout"("pathId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Handout_itemId_idx" ON "Handout"("itemId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Assignment_pathId_idx" ON "Assignment"("pathId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "Task_pathId_idx" ON "Task"("pathId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskAssignment_assignmentId_idx" ON "TaskAssignment"("assignmentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskAssignment_taskId_idx" ON "TaskAssignment"("taskId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "TaskAssignment_status_idx" ON "TaskAssignment"("status");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "PullRequest_taskAssignmentId_idx" ON "PullRequest"("taskAssignmentId");

-- CreateIndex
CREATE INDEX IF NOT EXISTS "MentorFeedback_assignmentId_idx" ON "MentorFeedback"("assignmentId");
