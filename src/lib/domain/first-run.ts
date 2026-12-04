import { db, type DbClient } from "../db";
import { can } from "../rbac";

// Owner/Manager first-run checklist, computed from stored rows only. Returns null for roles that cannot
// act on it, and null once every step is done, so the dashboard hides it.

export type FirstRunStep = { key: string; label: string; hint: string; href: string; done: boolean };

export async function firstRunChecklist(user: { orgId: string; role: string }, client: DbClient = db): Promise<FirstRunStep[] | null> {
  if (!can(user.role, "paths:manage")) return null;
  const orgId = user.orgId;
  const [org, repo, path, mentor, mentorInvite, learner, learnerInvite] = await Promise.all([
    client.organisation.findUnique({ where: { id: orgId }, select: { githubInstallationId: true, githubTokenEnc: true } }),
    client.repository.findFirst({ where: { orgId, syncStatus: "HEALTHY" }, select: { id: true } }),
    client.learningPath.findFirst({ where: { orgId, status: "PUBLISHED" }, select: { id: true } }),
    client.user.findFirst({ where: { orgId, role: "MENTOR", status: "ACTIVE" }, select: { id: true } }),
    client.invitation.findFirst({ where: { orgId, role: "MENTOR", status: "PENDING", expiresAt: { gt: new Date() } }, select: { id: true } }),
    client.user.findFirst({ where: { orgId, role: "CANDIDATE", status: "ACTIVE" }, select: { id: true } }),
    client.invitation.findFirst({ where: { orgId, role: "CANDIDATE", status: "PENDING", expiresAt: { gt: new Date() } }, select: { id: true } }),
  ]);

  const steps: FirstRunStep[] = [
    {
      key: "github",
      label: "Connect GitHub",
      hint: "Install the GitHub App, or save an access token, so repositories can be read.",
      href: "/projects",
      done: Boolean(org?.githubInstallationId || org?.githubTokenEnc),
    },
    {
      key: "repo",
      label: "Import a repository",
      hint: "Add the service's repository and wait for the import to finish.",
      href: "/projects",
      done: Boolean(repo),
    },
    {
      key: "path",
      label: "Publish a learning path",
      hint: "Create or suggest a path from the imported code, then publish it.",
      href: "/paths",
      done: Boolean(path),
    },
    {
      key: "mentor",
      label: "Invite a mentor",
      hint: "Invite the engineer who will answer questions and review the first pull request.",
      href: "/team",
      done: Boolean(mentor || mentorInvite),
    },
    {
      key: "learner",
      label: "Invite a learner",
      hint: "Invite the new engineer, or assign the published path to them by email.",
      href: "/team",
      done: Boolean(learner || learnerInvite),
    },
  ];
  return steps.every((s) => s.done) ? null : steps;
}
