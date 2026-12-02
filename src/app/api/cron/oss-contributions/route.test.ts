import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";
import { GET } from "./route";

const SECRET = "cron-secret-0123456789abcdef";
const tag = () => randomBytes(5).toString("hex");
const orgs: string[] = [];
const projects: string[] = [];

// GitHub HTTP is the only mocked boundary.
let pulls: Record<string, unknown> = {};
const fetchMock = vi.fn(async (input: string | URL | Request) => {
  const path = new URL(String(input)).pathname;
  return path in pulls ? new Response(JSON.stringify(pulls[path]), { status: 200 }) : new Response("{}", { status: 404 });
});

async function openContribution() {
  const org = await testDb.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  orgs.push(org.id);
  const user = await testDb.user.create({
    data: { orgId: org.id, name: "ada", email: `cron-${tag()}@example.com`, role: "OWNER", githubUsername: "ada", githubTokenEnc: encrypt("gho_cron") },
  });
  const system = await getOrCreateSystemOrg(testDb);
  const project = await testDb.project.create({ data: { orgId: system.id, name: "P" } });
  projects.push(project.id);
  const location = `acme/cron-${tag()}`;
  const repo = await testDb.repository.create({ data: { orgId: system.id, projectId: project.id, name: location, source: "github", location, visibility: "PUBLIC_SHARED" } });
  // Last touched a minute ago: the route only polls rows with updatedAt strictly before the run started, so a row
  // written in the same millisecond as the request would (correctly) wait for the next run and make this flaky.
  const c = await testDb.contribution.create({
    data: {
      userId: user.id, repoId: repo.id, issueNumber: 3, issueTitle: "Fix", status: "PR_OPENED", prNumber: 9,
      prUrl: `https://github.com/${location}/pull/9`, updatedAt: new Date(Date.now() - 60_000),
    },
  });
  return { c, location };
}

const call = (auth?: string) =>
  GET(new NextRequest("http://localhost/api/cron/oss-contributions", { headers: auth ? { authorization: auth } : {} }));

beforeEach(() => {
  pulls = {};
  fetchMock.mockClear();
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.stubEnv("ENCRYPTION_KEY", "d6".repeat(32));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await testDb.project.deleteMany({ where: { id: { in: projects.splice(0) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});

describe("GET /api/cron/oss-contributions", () => {
  it("is 503 when CRON_SECRET is unset or too short, without touching contributions", async () => {
    const { c } = await openContribution();
    vi.stubEnv("CRON_SECRET", "");
    expect((await call(`Bearer ${SECRET}`)).status).toBe(503);
    vi.stubEnv("CRON_SECRET", "short");
    expect((await call("Bearer short")).status).toBe(503);
    expect((await testDb.contribution.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("PR_OPENED");
  });

  it("is 401 without the secret or with a wrong one", async () => {
    expect((await call()).status).toBe(401);
    expect((await call(SECRET)).status).toBe(401);
    expect((await call(`Bearer ${SECRET}x`)).status).toBe(401);
    expect((await call("Bearer ")).status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is 404 when OSS mode is off", async () => {
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect((await call(`Bearer ${SECRET}`)).status).toBe(404);
  });

  it("refreshes PR statuses from GitHub with the secret and persists them", async () => {
    const merged = await openContribution();
    const closed = await openContribution();
    const open = await openContribution();
    pulls[`/repos/${merged.location}/pulls/9`] = { state: "closed", merged_at: "2026-12-02T00:00:00Z", user: { login: "ada" } };
    pulls[`/repos/${closed.location}/pulls/9`] = { state: "closed", merged_at: null, user: { login: "ada" } };
    pulls[`/repos/${open.location}/pulls/9`] = { state: "open", merged_at: null, user: { login: "ada" } };
    const res = await call(`Bearer ${SECRET}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { checked: number; changed: number; batches: number };
    expect(body.checked).toBeGreaterThanOrEqual(3);
    expect(body.changed).toBeGreaterThanOrEqual(2);
    const status = async (id: string) => (await testDb.contribution.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(merged.c.id)).toBe("MERGED");
    expect(await status(closed.c.id)).toBe("CLOSED");
    expect(await status(open.c.id)).toBe("PR_OPENED");
  });
});
