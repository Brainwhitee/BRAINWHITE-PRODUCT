import fs from "fs/promises";
import os from "os";
import path from "path";
import { createHmac } from "crypto";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { PUSH_SYNC_JOB } from "@/lib/domain/repo-sync";
import { registerJobHandlers } from "@/lib/jobs/handlers/repo-sync";
import { runDueJobs } from "@/lib/jobs/runner";

// Only the GitHub download boundary is mocked; the real pipeline, database and job runner run.
const loadSource = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analyser/source", () => ({ loadSource }));
// LLM boundary: no provider call may leave the test process, so the pipeline takes its heuristic path.
const callAi = vi.hoisted(() => vi.fn(async () => ({ text: null })));
vi.mock("@/lib/ai", async (orig) => ({ ...(await orig<typeof import("@/lib/ai")>()), isAiConfigured: () => false, callAi }));

import { POST } from "./route";

const SECRET = "test-webhook-secret";
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const orgs: string[] = [];
let fixture: string;

async function makeRepo(location: string, branch = "main") {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `wh-${s}` } });
  orgs.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "github", location, branch } });
  return { org, repo };
}

function pushPayload(location: string, over: Record<string, unknown> = {}) {
  return {
    ref: "refs/heads/main",
    before: "1".repeat(40),
    after: "a".repeat(40),
    repository: { full_name: location },
    commits: [{ added: [], modified: ["src/a.ts"], removed: [] }],
    ...over,
  };
}
function request(body: unknown, opts: { sign?: boolean; signature?: string; delivery?: string } = {}) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "x-github-event": "push", "x-github-delivery": opts.delivery ?? stamp() };
  if (opts.signature !== undefined) headers["x-hub-signature-256"] = opts.signature;
  else if (opts.sign !== false) headers["x-hub-signature-256"] = "sha256=" + createHmac("sha256", SECRET).update(raw).digest("hex");
  return new Request("http://localhost/api/github/webhook", { method: "POST", body: raw, headers }) as unknown as import("next/server").NextRequest;
}
const jobsOf = (orgId: string) => testDb.job.findMany({ where: { orgId, type: PUSH_SYNC_JOB } });

beforeAll(async () => {
  registerJobHandlers();
  fixture = await fs.mkdtemp(path.join(os.tmpdir(), "bw-whpush-"));
  await fs.writeFile(path.join(fixture, "index.ts"), "export const a = 1;\n");
});
afterAll(() => fs.rm(fixture, { recursive: true, force: true }));
beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", SECRET);
  vi.stubEnv("AUTO_SYNC_ON_PUSH", "true");
  loadSource.mockReset();
  loadSource.mockImplementation(async () => ({
    root: fixture,
    files: [{ path: "index.ts", size: 20, abs: path.join(fixture, "index.ts") }],
    sha: "abc123",
    cleanup: async () => {},
  }));
});
afterEach(async () => {
  vi.unstubAllEnvs();
  if (orgs.length) await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
});

describe("GitHub webhook push", () => {
  it("queues one durable job for the tracked branch and does not run the sync in the request", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    const res = await POST(request(pushPayload(repo.location)));
    expect(res.status).toBe(200);
    expect((await res.json()).results).toContain("sync: queued");
    const jobs = await jobsOf(org.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0]).toMatchObject({ status: "QUEUED", maxAttempts: 3, idempotencyKey: `${PUSH_SYNC_JOB}:${repo.id}:${"a".repeat(40)}` });
    const payload = JSON.parse(jobs[0].payload);
    expect(payload.repositoryId).toBe(repo.id);
    expect(payload.change).toMatchObject({ modified: ["src/a.ts"], after: "a".repeat(40) });
    expect(loadSource).not.toHaveBeenCalled();
    expect(await testDb.syncRun.count({ where: { repoId: repo.id } })).toBe(0);
  });

  it("is idempotent: a redelivery or a second delivery of the same commit keeps one job", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    await POST(request(pushPayload(repo.location), { delivery: "d1" }));
    const again = await POST(request(pushPayload(repo.location), { delivery: "d2" }));
    expect((await again.json()).results).toContain("sync: already queued");
    expect(await jobsOf(org.id)).toHaveLength(1);
    await POST(request(pushPayload(repo.location, { after: "b".repeat(40) })));
    expect(await jobsOf(org.id)).toHaveLength(2);
  });

  it("falls back to the delivery id when the push has no usable commit sha", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    await POST(request(pushPayload(repo.location, { after: null }), { delivery: "dd-1" }));
    await POST(request(pushPayload(repo.location, { after: null }), { delivery: "dd-1" }));
    const jobs = await jobsOf(org.id);
    expect(jobs).toHaveLength(1);
    expect(jobs[0].idempotencyKey).toBe(`${PUSH_SYNC_JOB}:${repo.id}:d-dd-1`);
  });

  it("scopes each job to the org that owns the repository, one per org", async () => {
    const location = `o/shared-${stamp()}`;
    const a = await makeRepo(location);
    const b = await makeRepo(location);
    await POST(request(pushPayload(location)));
    const ja = await jobsOf(a.org.id);
    const jb = await jobsOf(b.org.id);
    expect(ja).toHaveLength(1);
    expect(jb).toHaveLength(1);
    expect(JSON.parse(ja[0].payload).repositoryId).toBe(a.repo.id);
    expect(JSON.parse(jb[0].payload).repositoryId).toBe(b.repo.id);
  });

  it("ignores pushes to other branches and repositories that are not connected", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    await POST(request(pushPayload(repo.location, { ref: "refs/heads/feature" })));
    await POST(request(pushPayload(`o/unknown-${stamp()}`)));
    expect(await jobsOf(org.id)).toHaveLength(0);
  });

  it("queues nothing unless AUTO_SYNC_ON_PUSH is true", async () => {
    vi.stubEnv("AUTO_SYNC_ON_PUSH", "false");
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    const res = await POST(request(pushPayload(repo.location)));
    expect(res.status).toBe(200);
    expect(await jobsOf(org.id)).toHaveLength(0);
  });

  it.each([
    ["a wrong signature", { signature: "sha256=" + "0".repeat(64) }],
    ["a missing signature", { sign: false }],
  ])("rejects %s with 401 and queues nothing", async (_n, opts) => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    const res = await POST(request(pushPayload(repo.location), opts));
    expect(res.status).toBe(401);
    expect(await jobsOf(org.id)).toHaveLength(0);
  });

  it("replaces an oversized change list by an unknown change so the payload stays within the job limit", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    const many = Array.from({ length: 1500 }, (_v, i) => `src/generated/${"x".repeat(60)}-${i}.ts`);
    const res = await POST(request(pushPayload(repo.location, { commits: [{ added: [], modified: many, removed: [] }] })));
    expect(res.status).toBe(200);
    const [job] = await jobsOf(org.id);
    expect(JSON.parse(job.payload).change).toMatchObject({ unknown: true, modified: [] });
  });
});

describe("repo.push-sync handler", () => {
  const runJobs = async () => {
    await testDb.job.updateMany({ where: { type: PUSH_SYNC_JOB, status: "QUEUED" }, data: { nextAttemptAt: new Date(Date.now() - 60_000) } });
    return runDueJobs({ budgetMs: 120_000, maxJobs: 5, types: [PUSH_SYNC_JOB] });
  };

  it("runs the queued push sync in the runner and persists a successful SyncRun", async () => {
    const { org, repo } = await makeRepo(`o/wh-${stamp()}`);
    await POST(request(pushPayload(repo.location)));
    expect(await testDb.syncRun.count({ where: { repoId: repo.id } })).toBe(0);
    const summary = await runJobs();
    expect(summary.claimed).toBeGreaterThanOrEqual(1);
    const [job] = await jobsOf(org.id);
    expect(job.status).toBe("SUCCEEDED");
    const runs = await testDb.syncRun.findMany({ where: { repoId: repo.id } });
    expect(runs).toHaveLength(1);
    expect(runs[0].status).toBe("SUCCESS");
    expect((await testDb.repository.findUniqueOrThrow({ where: { id: repo.id } })).syncStatus).toBe("HEALTHY");
  });

  it("fails terminally when the payload repository belongs to another org", async () => {
    const a = await makeRepo(`o/wh-${stamp()}`);
    const b = await makeRepo(`o/wh-${stamp()}`);
    await testDb.job.create({
      data: { orgId: a.org.id, type: PUSH_SYNC_JOB, idempotencyKey: `x-${stamp()}`, maxAttempts: 3, payload: JSON.stringify({ repositoryId: b.repo.id, change: { added: [], modified: [], removed: [], unknown: true } }) },
    });
    await runJobs();
    const [job] = await jobsOf(a.org.id);
    expect(job.status).toBe("FAILED");
    expect(await testDb.syncRun.count({ where: { repoId: b.repo.id } })).toBe(0);
  });

  it("fails terminally on an invalid payload", async () => {
    const { org } = await makeRepo(`o/wh-${stamp()}`);
    await testDb.job.create({ data: { orgId: org.id, type: PUSH_SYNC_JOB, idempotencyKey: `x-${stamp()}`, maxAttempts: 3, payload: JSON.stringify({ repositoryId: 5 }) } });
    await runJobs();
    const [job] = await jobsOf(org.id);
    expect(job.status).toBe("FAILED");
  });
});
