import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { loadReviewQueue } from "./load";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function signIn(role: string) {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `rvq-${s}` } });
  created.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return { org, user };
}

// next/navigation's redirect() throws an error whose digest carries the target path.
async function redirectTarget(): Promise<string | null> {
  try {
    await loadReviewQueue();
    return null;
  } catch (e) {
    const digest = (e as { digest?: unknown }).digest;
    if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw e;
  }
}

beforeEach(() => {
  sessionToken = undefined;
});
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("/review access", () => {
  it("redirects unauthenticated visitors to login", async () => {
    expect(await redirectTarget()).toBe("/login");
  });

  it("forbids candidates (sent to their learning home)", async () => {
    await signIn("CANDIDATE");
    expect(await redirectTarget()).toBe("/learn");
  });

  it.each(["MENTOR", "MANAGER", "OWNER"])("allows %s", async (role) => {
    await signIn(role);
    expect(await redirectTarget()).toBeNull();
  });

  it("loads the signed-in mentor's own learners", async () => {
    const { org, user } = await signIn("MENTOR");
    const learner = await testDb.user.create({ data: { orgId: org.id, name: "Learner", email: `l-${stamp()}@example.com`, role: "CANDIDATE" } });
    const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: user.id, title: "Onboarding" } });
    const a = await testDb.assignment.create({
      data: { orgId: org.id, userId: learner.id, pathId: path.id, pathVersion: 1, startDate: new Date(), mentorId: user.id },
    });
    const { me, learners, reviews } = await loadReviewQueue();
    expect(me.id).toBe(user.id);
    expect(learners.rows.map((r) => r.assignmentId)).toEqual([a.id]);
    expect(reviews.rows).toEqual([]);
  });
});
