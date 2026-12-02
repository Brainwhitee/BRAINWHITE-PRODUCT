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
const handlers = { GET, POST };
const call = (method: "GET" | "POST", headers: Record<string, string> = {}) =>
  handlers[method](new Request("http://localhost/api/jobs/run", { method, headers }));
const bearer = (s: string) => ({ authorization: `Bearer ${s}` });

let saved: string | undefined;
let orgId: string;
beforeEach(async () => {
  saved = process.env.CRON_SECRET;
  process.env.CRON_SECRET = SECRET;
  orgId = (await testDb.organisation.create({ data: { name: "R", slug: `route-${Date.now()}-${Math.random().toString(36).slice(2, 8)}` } })).id;
});
afterEach(async () => {
  if (saved === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = saved;
  await testDb.organisation.delete({ where: { id: orgId } }); // jobs cascade
  vi.restoreAllMocks();
});

// runAt in the past: the DB-clock default for nextAttemptAt can be a few ms ahead of the host clock (Docker), making a fresh job not yet due.
const enqueue = async () => (await enqueueJob(testDb, { orgId, type: TYPE, idempotencyKey: "k", runAt: new Date(Date.now() - 60_000) })).job;

describe("/api/jobs/run auth", () => {
  const cases: [string, Record<string, string>, number, string | undefined][] = [
    ["no header", {}, 401, SECRET],
    ["wrong secret", bearer("b".repeat(40)), 401, SECRET],
    ["session cookie only", { cookie: "pd_session=anything" }, 401, SECRET],
    ["secret unset", bearer(""), 503, undefined],
    ["secret too short", bearer("short"), 503, "short"],
  ];
  it.each(cases.flatMap(([n, h, s, env]) => (["GET", "POST"] as const).map((m) => [m, n, s, h, env] as const)))(
    "%s with %s: rejected with %i and no job runs",
    async (method, _name, status, headers, env) => {
      if (env === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = env;
      const job = await enqueue();
      const res = await call(method, headers);
      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ ok: false });
      expect((await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("QUEUED");
    },
  );

  it("with an empty registry returns ok with zero processed, then with a handler runs the due job", async () => {
    const job = await enqueue();
    const status = async () => (await testDb.job.findUniqueOrThrow({ where: { id: job.id } })).status;
    const empty = await call("POST", bearer(SECRET));
    expect([empty.status, await empty.json(), await status()]).toEqual([200, { ok: true, claimed: 0, succeeded: 0, continued: 0, failed: 0, leaseLost: 0, stopped: "idle" }, "QUEUED"]);
    registerJobHandler(TYPE, async () => {});
    const res = await call("GET", bearer(SECRET));
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, claimed: 1, succeeded: 1, stopped: "idle" });
    expect(await status()).toBe("SUCCEEDED");
  });
});

describe("middleware path handling", () => {
  const loc = (path: string) => middleware(new NextRequest(`http://localhost${path}`)).headers.get("location");

  it("lets the exact runner path through without a session", () => {
    expect([loc("/api/jobs/run"), loc("/api/jobs/run/")]).toEqual([null, null]);
  });

  it.each(["/api/jobs/run-evil", "/api/jobs/runx", "/api/jobs/run/x", "/api/jobs", "/api/jobs/other"])("keeps %s protected", (p) => {
    expect(loc(p)).toContain("/login");
  });
});
