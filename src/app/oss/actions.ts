"use server";

import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { rateLimitDb } from "@/lib/rate-limit";
import {
  ContributionError, codespacesUrl, githubDevUrl, linkContributionPr, markSandboxOpened, parseRepoLocation, startContribution,
} from "@/lib/domain/contributions";
import type { FormState } from "../actions";

const id = z.string().trim().min(1).max(64);
const HOUR = 60 * 60 * 1000;

// Every write here also calls GitHub with the contributor's token, so cap it per user.
async function withinLimit(userId: string): Promise<boolean> {
  return (await rateLimitDb(`oss:contrib:${userId}`, 60, HOUR)).ok;
}

function failure(e: unknown): FormState {
  if (e instanceof ContributionError) return { error: e.message };
  console.error("[oss] contribution action failed:", e instanceof Error ? e.name : "unknown");
  return { error: "Something went wrong. Try again." };
}

export async function startContributionAction(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requireUser();
  const p = z.object({ repoId: id, issueNumber: z.coerce.number().int().positive() }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Invalid issue" };
  if (!(await withinLimit(me.id))) return { error: "Too many requests. Try again later." };
  try {
    const c = await startContribution(db, me, p.data.repoId, p.data.issueNumber);
    await audit(me.orgId, me.id, "oss.contribution.started", c.id);
  } catch (e) {
    return failure(e);
  }
  revalidatePath(`/oss/${p.data.repoId}`);
  return undefined;
}

export async function linkPullRequestAction(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requireUser();
  const p = z.object({ repoId: id, contributionId: id, prUrl: z.string().max(300) }).safeParse(Object.fromEntries(fd));
  if (!p.success) return { error: "Enter a pull request URL" };
  if (!(await withinLimit(me.id))) return { error: "Too many requests. Try again later." };
  try {
    const c = await linkContributionPr(db, me, p.data.contributionId, p.data.prUrl);
    await audit(me.orgId, me.id, "oss.contribution.pr_linked", c.id);
  } catch (e) {
    return failure(e);
  }
  revalidatePath(`/oss/${p.data.repoId}`);
  return { message: "Pull request linked" };
}

// Records the sandbox handoff, then sends the browser to Codespaces or github.dev for the contribution's repo.
export async function openSandboxAction(fd: FormData): Promise<void> {
  const me = await requireUser();
  const p = z.object({ contributionId: id, target: z.enum(["codespaces", "githubdev"]) }).safeParse(Object.fromEntries(fd));
  if (!p.success) notFound();
  let location: { owner: string; name: string } | null = null;
  try {
    const c = await markSandboxOpened(db, me, p.data.contributionId);
    const repo = await db.repository.findUniqueOrThrow({ where: { id: c.repoId }, select: { location: true } });
    location = parseRepoLocation(repo.location);
  } catch (e) {
    if (!(e instanceof ContributionError)) throw e;
  }
  if (!location) notFound();
  redirect(p.data.target === "codespaces" ? codespacesUrl(location.owner, location.name) : githubDevUrl(location.owner, location.name));
}
