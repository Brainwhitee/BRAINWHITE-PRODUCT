import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined),
    set: () => undefined,
  }),
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

import { assignPath } from "./actions";
import { acceptInvite } from "../actions";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const savedEnv = { APP_URL: process.env.APP_URL, VERCEL_URL: process.env.VERCEL_URL, RESEND_API_KEY: process.env.RESEND_API_KEY };

async function makeOrg() {
  const org = await testDb.organisation.create({ data: { name: "Acme", slug: `assign-${stamp()}` } });
  created.push(org.id);
  return org;
}
async function makeUser(orgId: string, role: string, login = true) {
  const user = await testDb.user.create({ data: { orgId, name: role, email: `${role.toLowerCase()}-${stamp()}@example.com`, role } });
  if (login) {
    sessionToken = newToken();
    await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  }
  return user;
}
async function makePath(orgId: string, createdBy: string) {
  return testDb.learningPath.create({ data: { orgId, createdBy, title: "Payments service", status: "PUBLISHED" } });
}
function form(fields: Record<string, string>) {
  const fd = new FormData();
  for (const [k, v] of Object.entries(fields)) fd.set(k, v);
  return fd;
}
// next/navigation redirect() throws an error whose digest carries the target path
async function redirectTarget(p: Promise<unknown>) {
  const err = await p.then(() => null, (e: unknown) => e);
  const digest = (err as { digest?: string } | null)?.digest ?? "";
  expect(digest.startsWith("NEXT_REDIRECT")).toBe(true);
  return digest.split(";")[2];
}

beforeEach(() => {
  sessionToken = undefined;
  delete process.env.RESEND_API_KEY;
  process.env.APP_URL = "https://app.example.com";
});
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const [k, v] of Object.entries(savedEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("assignPath", () => {
  it("assigns an existing member and returns a success message", async () => {
    const org = await makeOrg();
    const candidate = await makeUser(org.id, "CANDIDATE", false);
    const manager = await makeUser(org.id, "MANAGER");
    const path = await makePath(org.id, manager.id);

    const res = await assignPath(undefined, form({ pathId: path.id, email: candidate.email }));

    expect(res).toEqual({ success: true, message: `Assigned "Payments service" to ${candidate.email}.` });
    const a = await testDb.assignment.findFirst({ where: { userId: candidate.id, pathId: path.id } });
    expect(a?.orgId).toBe(org.id);
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("returns an invite link for a new email that acceptInvite accepts", async () => {
    // Pin the scenario to a deployment with GitHub sign-in configured; CI has no credentials.
    vi.stubEnv("GITHUB_CLIENT_ID", "test-client-id");
    vi.stubEnv("GITHUB_CLIENT_SECRET", "test-client-secret");
    const org = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const path = await makePath(org.id, manager.id);
    const email = `new-${stamp()}@example.com`;

    const res = await assignPath(undefined, form({ pathId: path.id, email }));

    expect(res?.success).toBe(true);
    expect(res?.emailSent).toBe(false);
    const link = res?.inviteLink ?? "";
    expect(link.startsWith("https://app.example.com/invite/")).toBe(true);
    const token = link.split("/invite/")[1];
    const inv = await testDb.invitation.findUnique({ where: { tokenHash: sha256(token) } });
    expect(inv).toMatchObject({ orgId: org.id, email, role: "CANDIDATE", pathId: path.id, status: "PENDING" });

    sessionToken = undefined;
    expect(await redirectTarget(acceptInvite(token, undefined, form({ name: "New Joiner", password: "correct-horse-1" })))).toBe("/connect-github");
    const joined = await testDb.user.findUnique({ where: { email } });
    expect(joined?.orgId).toBe(org.id);
    expect(await testDb.assignment.count({ where: { userId: joined!.id, pathId: path.id } })).toBe(1);
    expect((await testDb.invitation.findUnique({ where: { id: inv!.id } }))?.status).toBe("ACCEPTED");
  });

  it("still builds an absolute link when APP_URL is unset", async () => {
    delete process.env.APP_URL;
    delete process.env.VERCEL_URL;
    const org = await makeOrg();
    const manager = await makeUser(org.id, "OWNER");
    const path = await makePath(org.id, manager.id);

    const res = await assignPath(undefined, form({ pathId: path.id, email: `unset-${stamp()}@example.com` }));

    expect(res?.inviteLink).toMatch(/^http:\/\/localhost:3000\/invite\/[A-Za-z0-9_-]+$/);
    expect(res?.inviteLink).not.toContain("undefined");
    const log = await testDb.emailLog.findFirst({ where: { orgId: org.id } });
    // The emailed body carries the same absolute link; EmailLog stores it with the token redacted.
    expect(log?.body).toContain("http://localhost:3000/invite/[redacted]");
    expect(log?.body).not.toContain(res!.inviteLink!);
    expect(log?.body).not.toContain("undefined");
  });

  it("rejects an invalid email without writing anything", async () => {
    const org = await makeOrg();
    const manager = await makeUser(org.id, "MANAGER");
    const path = await makePath(org.id, manager.id);

    expect(await assignPath(undefined, form({ pathId: path.id, email: "not-an-email" }))).toEqual({ error: "Enter a valid email" });
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("redirects unauthenticated callers to login", async () => {
    const org = await makeOrg();
    const owner = await makeUser(org.id, "OWNER", false);
    const path = await makePath(org.id, owner.id);

    expect(await redirectTarget(assignPath(undefined, form({ pathId: path.id, email: `x-${stamp()}@example.com` })))).toBe("/login");
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it.each([["MENTOR", "/dashboard"], ["CANDIDATE", "/learn"]])("forbids the %s role", async (role, home) => {
    const org = await makeOrg();
    const owner = await makeUser(org.id, "OWNER", false);
    const path = await makePath(org.id, owner.id);
    await makeUser(org.id, role);

    expect(await redirectTarget(assignPath(undefined, form({ pathId: path.id, email: `x-${stamp()}@example.com` })))).toBe(home);
    expect(await testDb.invitation.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("denies assigning another organisation's path", async () => {
    const other = await makeOrg();
    const otherOwner = await makeUser(other.id, "OWNER", false);
    const foreignPath = await makePath(other.id, otherOwner.id);
    const org = await makeOrg();
    await makeUser(org.id, "MANAGER");

    await expect(assignPath(undefined, form({ pathId: foreignPath.id, email: `x-${stamp()}@example.com` }))).rejects.toThrow("Path not found");
    expect(await testDb.invitation.count({ where: { orgId: { in: [org.id, other.id] } } })).toBe(0);
  });
});
