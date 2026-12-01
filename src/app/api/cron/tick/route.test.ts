import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "./route";
import { middleware } from "@/middleware";
import { NextRequest } from "next/server";
import { testDb } from "../../../../../tests/setup";

const SECRET = "a".repeat(40);
const URL_ = "http://localhost/api/cron/tick";
const req = (method: "GET" | "POST", headers: Record<string, string> = {}) => new Request(URL_, { method, headers });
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

describe("/api/cron/tick auth", () => {
  for (const [name, handler] of [["GET", GET], ["POST", POST]] as const) {
    it(`${name}: no Authorization header -> 401`, async () => {
      const res = await handler(req(name));
      expect(res.status).toBe(401);
      expect(await res.json()).toEqual({ ok: false });
    });

    it(`${name}: wrong secret -> 401`, async () => {
      expect((await handler(req(name, bearer("b".repeat(40))))).status).toBe(401);
      expect((await handler(req(name, bearer(SECRET + "x")))).status).toBe(401);
      expect((await handler(req(name, { authorization: SECRET }))).status).toBe(401);
    });

    it(`${name}: session cookie alone is not enough`, async () => {
      const res = await handler(req(name, { cookie: "pd_session=anything" }));
      expect(res.status).toBe(401);
    });

    it(`${name}: correct secret runs the jobs and returns ok`, async () => {
      const res = await handler(req(name, bearer(SECRET)));
      expect(res.status).toBe(200);
      const body = await res.json();
      expect(body.ok).toBe(true);
      expect(Number.isNaN(Date.parse(body.ranAt))).toBe(false);
    });
  }

  it("fails closed when CRON_SECRET is unset, even for an empty bearer", async () => {
    delete process.env.CRON_SECRET;
    expect((await GET(req("GET", bearer("")))).status).toBe(503);
    expect((await GET(req("GET", bearer("undefined")))).status).toBe(503);
    expect(await (await POST(req("POST"))).json()).toEqual({ ok: false });
  });

  it("fails closed when CRON_SECRET is shorter than 32 chars", async () => {
    process.env.CRON_SECRET = "short-secret";
    expect((await GET(req("GET", bearer("short-secret")))).status).toBe(503);
  });

  it("never leaks the error message when the jobs fail", async () => {
    const leak = "password=hunter2 postgres://user:pw@host/db";
    const db = (await import("@/lib/db")).db;
    vi.spyOn(db.taskAssignment, "findMany").mockRejectedValue(new Error(leak));
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await GET(req("GET", bearer(SECRET)));
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain("hunter2");
    expect(text).not.toContain("postgres://");
    expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
    expect(JSON.parse(text)).toEqual({ ok: false });
  });
});

describe("middleware path handling", () => {
  const run = (path: string, cookie?: string) =>
    middleware(new NextRequest(`http://localhost${path}`, { headers: cookie ? { cookie } : {} }));

  it("lets the exact tick path through without a session", () => {
    expect(run("/api/cron/tick").headers.get("location")).toBeNull();
    expect(run("/api/cron/tick/").headers.get("location")).toBeNull();
  });

  it("keeps sibling and nested paths protected (segment boundary)", () => {
    for (const p of ["/api/cron/tick-evil", "/api/cron/tickx", "/api/cron/tick/x", "/api/cron", "/api/cron/other"]) {
      expect(run(p).headers.get("location")).toContain("/login");
    }
  });
});

describe("runJobs under duplicate ticks", () => {
  it("sends a due-soon reminder once when two ticks overlap", async () => {
    const { runJobs } = await import("@/lib/domain/reports");
    const tag = `cron-${Date.now()}`;
    const org = await testDb.organisation.create({ data: { name: tag, slug: tag } });
    try {
      const cand = await testDb.user.create({
        data: { orgId: org.id, name: "Cand", email: `${tag}@example.test`, role: "CANDIDATE" },
      });
      const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "P", createdBy: cand.id } });
      const task = await testDb.task.create({ data: { orgId: org.id, pathId: path.id, title: "T" } });
      const a = await testDb.assignment.create({
        data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, startDate: new Date() },
      });
      const ta = await testDb.taskAssignment.create({
        data: { assignmentId: a.id, taskId: task.id, dueAt: new Date(Date.now() + 6 * 3600 * 1000) },
      });
      await Promise.all([runJobs(), runJobs()]);
      expect(await testDb.emailLog.count({ where: { orgId: org.id, to: cand.email } })).toBe(1);
      expect((await testDb.taskAssignment.findUniqueOrThrow({ where: { id: ta.id } })).reminderSent).toBe(true);
      await runJobs();
      expect(await testDb.emailLog.count({ where: { orgId: org.id, to: cand.email } })).toBe(1);
    } finally {
      await testDb.organisation.delete({ where: { id: org.id } });
    }
  });
});

