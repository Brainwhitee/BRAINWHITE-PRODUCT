import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { enqueueJob } from "@/lib/domain/jobs";
import { registerJobHandler } from "@/lib/jobs/runner";
import { middleware } from "@/middleware";
import { GET, POST } from "./route";

const TYPE = `route.${Date.now()}.${Math.random().toString(36).slice(2, 8)}`;

// Claims are cross-org, so the route is pinned to this file's job type: it must not touch other tests' jobs.
vi.mock("@/lib/jobs/runner", async (orig) => {
  const actual = await orig<typeof import("@/lib/jobs/runner")>();
  return { ...actual, runDueJobs: (o: Parameters<typeof actual.runDueJobs>[0]) => actual.runDueJobs({ ...o, types: [TYPE] }) };
});

const SECRET = "a".repeat(40);
const req = (method: "GET" | "POST", headers: Record<string, string> = {}) =>
  new Request("http://localhost/api/jobs/run", { method, headers });
const bearer = (s: string) => ({ authorization: `Bearer ${s}` });

let saved: string | undefined;
beforeEach(() => {
  saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
});
afterEach(() => {
  if (saved === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = saved;
  vi.restoreAllMocks();
});

describe("/api/jobs/run", () => {
  for (const [name, handler] of [["GET", GET], ["POST", POST]] as const) {
    it(`${name}: missing or wrong bearer -> 401, no job runs`, async () => {
      const org = await testDb.organisation.create({ data: { name: "R", slug: `route-${name}-${Date.now()}` } });
      try {
        const { job } = await enqueueJob(testDb, { orgId: org.id, type: TYPE, idempotencyKey: `auth-${name}` });
        expect((await handler(req(name))).status).toBe(401);
        expect((await handler(req(name, bearer("b".repeat(40))))).status).toBe(401);
        expect((await handler(req(name, { cookie: "pd_session=anything" }))).status).toBe(401);
        expect((await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("QUEUED");
      } finally {
        await testDb.organisation.delete({ where: { id: org.id } });
      }
    });
  }

  it("503 when CRON_SECRET is unset or too short", async () => {
    delete process.env.CRON_SECRET;
    expect((await GET(req("GET", bearer("")))).status).toBe(503);
    process.env.CRON_SECRET = "short";
    expect(await (await POST(req("POST", bearer("short")))).json()).toEqual({ ok: false });
    expect((await POST(req("POST", bearer("short")))).status).toBe(503);
  });

  it("with an empty registry returns ok with zero processed and leaves due jobs QUEUED", async () => {
    const org = await testDb.organisation.create({ data: { name: "R", slug: `route-empty-${Date.now()}` } });
    try {
      const { job } = await enqueueJob(testDb, { orgId: org.id, type: TYPE, idempotencyKey: "empty" });
      const res = await POST(req("POST", bearer(SECRET)));
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ ok: true, claimed: 0, succeeded: 0, failed: 0, leaseLost: 0, stopped: "idle" });
      expect(await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "QUEUED", attempts: 0 });
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } });
    }
  });

  it("with the correct secret runs a due job and reports the summary", async () => {
    const org = await testDb.organisation.create({ data: { name: "R", slug: `route-ok-${Date.now()}` } });
    try {
      const { job } = await enqueueJob(testDb, { orgId: org.id, type: TYPE, idempotencyKey: "ok" });
      registerJobHandler(TYPE, async () => {});
      const res = await POST(req("POST", bearer(SECRET)));
      expect(res.status).toBe(200);
      expect(await res.json()).toMatchObject({ ok: true, claimed: 1, succeeded: 1, stopped: "idle" });
      expect((await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("SUCCEEDED");
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } });
    }
  });
});

describe("middleware path handling", () => {
  const run = (path: string) => middleware(new NextRequest(`http://localhost${path}`));

  it("lets the exact runner path through without a session", () => {
    expect(run("/api/jobs/run").headers.get("location")).toBeNull();
    expect(run("/api/jobs/run/").headers.get("location")).toBeNull();
  });

  it("keeps sibling and nested paths protected", () => {
    for (const p of ["/api/jobs/run-evil", "/api/jobs/runx", "/api/jobs/run/x", "/api/jobs", "/api/jobs/other"]) {
      expect(run(p).headers.get("location")).toContain("/login");
    }
  });
});
