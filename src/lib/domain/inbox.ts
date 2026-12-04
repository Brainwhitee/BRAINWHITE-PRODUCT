import { db, type DbClient } from "../db";
import { can } from "../rbac";

// Staff inbox: the signed-in user's own Notification rows plus the open blockers they can act on.
// Notifications belong to one user (and so one org); every query filters by that user and org.

export const INBOX_PAGE_SIZE = 20;
const MAX_BLOCKERS = 50;

type InboxUser = { id: string; orgId: string; role: string };

export async function listNotifications(user: InboxUser, page: number, client: DbClient = db) {
  const rows = await client.notification.findMany({
    where: { userId: user.id, user: { orgId: user.orgId } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    skip: (page - 1) * INBOX_PAGE_SIZE,
    take: INBOX_PAGE_SIZE + 1,
    select: { id: true, title: true, body: true, readAt: true, createdAt: true },
  });
  const unread = await client.notification.count({ where: { userId: user.id, user: { orgId: user.orgId }, readAt: null } });
  return { items: rows.slice(0, INBOX_PAGE_SIZE), hasNext: rows.length > INBOX_PAGE_SIZE, unread };
}

// Mentors see blockers on assignments they mentor; owners and managers see every blocker in the org.
export async function listOpenBlockers(user: InboxUser, client: DbClient = db) {
  const scope = can(user.role, "paths:manage") ? {} : { mentorId: user.id };
  const rows = await client.taskAssignment.findMany({
    where: { status: "BLOCKED", assignment: { orgId: user.orgId, ...scope } },
    orderBy: { blockedSince: "asc" },
    take: MAX_BLOCKERS,
    select: {
      id: true,
      blockedReason: true,
      blockedSince: true,
      task: { select: { title: true } },
      assignment: { select: { id: true, userId: true } },
    },
  });
  const learners = await client.user.findMany({
    where: { orgId: user.orgId, id: { in: [...new Set(rows.map((r) => r.assignment.userId))] } },
    select: { id: true, name: true },
  });
  const names = new Map(learners.map((l) => [l.id, l.name]));
  return rows.map((r) => ({
    taskAssignmentId: r.id,
    taskTitle: r.task.title,
    reason: r.blockedReason,
    since: r.blockedSince,
    assignmentId: r.assignment.id,
    learnerName: names.get(r.assignment.userId) ?? "Unknown learner",
  }));
}

// Returns false when the notification does not exist or is not the caller's (no information about which).
export async function markNotificationRead(user: InboxUser, id: string, client: DbClient = db) {
  const r = await client.notification.updateMany({
    where: { id, userId: user.id, user: { orgId: user.orgId }, readAt: null },
    data: { readAt: new Date() },
  });
  return r.count === 1;
}

export async function markAllNotificationsRead(user: InboxUser, client: DbClient = db) {
  const r = await client.notification.updateMany({
    where: { userId: user.id, user: { orgId: user.orgId }, readAt: null },
    data: { readAt: new Date() },
  });
  return r.count;
}
