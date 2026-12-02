import { testDb } from "./setup";

const DAY = 86400_000;

// An org with a manager (path creator), a mentor and a candidate on one assignment. Optional overdue tasks.
// Push the returned org id into `cleanup` so the caller can delete it (everything cascades from the org).
export async function seedReportOrg(tag: string, cleanup: string[], opts: { startDaysAgo?: number; overdueTasks?: number } = {}) {
  const s = `${tag}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const org = await testDb.organisation.create({ data: { name: `Reports ${tag}`, slug: `rep-${s}` } });
  cleanup.push(org.id);
  const mk = (role: string) => testDb.user.create({ data: { orgId: org.id, name: role, email: `${role.toLowerCase()}-${s}@example.test`, role } });
  const [manager, mentor, cand] = [await mk("MANAGER"), await mk("MENTOR"), await mk("CANDIDATE")];
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Path", createdBy: manager.id } });
  const assignment = await testDb.assignment.create({
    data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, mentorId: mentor.id, startDate: new Date(Date.now() - (opts.startDaysAgo ?? 0) * DAY) },
  });
  const n = opts.overdueTasks ?? 0;
  if (n > 0) {
    await testDb.task.createMany({ data: Array.from({ length: n }, (_, i) => ({ orgId: org.id, pathId: path.id, title: `T${i}` })) });
    const tasks = await testDb.task.findMany({ where: { pathId: path.id } });
    await testDb.taskAssignment.createMany({ data: tasks.map((t) => ({ assignmentId: assignment.id, taskId: t.id, dueAt: new Date(Date.now() - DAY) })) });
  }
  return { org, manager, mentor, cand, path, assignment };
}
