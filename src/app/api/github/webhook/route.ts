import { NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { processGithubEvent } from "@/lib/domain/github";
import { PUSH_SYNC_JOB, requestPushSync } from "@/lib/domain/repo-sync";
import { changeFromPush } from "@/lib/analyser/sync-plan";

// GitHub App / repo webhook receiver. Signature is mandatory in production.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (secret) {
    const sig = req.headers.get("x-hub-signature-256") ?? "";
    const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
    const ok = sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
    if (!ok) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  } else if (process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "webhook secret not configured" }, { status: 503 });
  }

  const event = req.headers.get("x-github-event") ?? "";
  const payload = JSON.parse(raw);
  const full = payload.repository?.full_name;
  if (!full) return NextResponse.json({ ok: true, note: "no repository" });
  const repos = await db.repository.findMany({ where: { source: "github", location: full } });
  const results: string[] = [];
  for (const r of repos) results.push(await processGithubEvent(r.orgId, event, payload));

  // A push to the branch a repository tracks keeps its knowledge graph fresh: incremental when safe, full sync otherwise.
  // The push only enqueues a durable job per tracking repo (idempotent per repo and commit, scoped to the repo's org).
  // The sync itself runs in /api/jobs/run, never in this request.
  // OPT-IN: off unless AUTO_SYNC_ON_PUSH=true, so deploying this code never starts syncing (DB writes + GitHub API calls) by surprise.
  if (event === "push" && process.env.AUTO_SYNC_ON_PUSH === "true") {
    const branch = String(payload.ref ?? "").replace("refs/heads/", "");
    const change = changeFromPush(payload);
    const dedupeKey = req.headers.get("x-github-delivery") ?? "";
    let queued = false;
    for (const r of repos.filter((x) => x.branch === branch)) {
      try {
        const res = await requestPushSync(db, { orgId: r.orgId, repoId: r.id, change, dedupeKey });
        results.push(res?.created ? "sync: queued" : "sync: already queued");
        queued ||= !!res?.created;
      } catch (e) {
        console.error("[webhook] could not queue sync", e instanceof Error ? e.name : "unknown error");
        // A non-2xx makes GitHub redeliver; the idempotency key keeps the retry from duplicating jobs.
        return NextResponse.json({ ok: false, error: "could not queue sync" }, { status: 503 });
      }
    }
    // DEVELOPMENT ONLY: no scheduler locally, so run the due job in this server process. Production relies on /api/jobs/run.
    if (queued && process.env.NODE_ENV === "development") {
      const { registerJobHandlers } = await import("@/lib/jobs/handlers/repo-sync");
      registerJobHandlers();
      const { runDueJobs } = await import("@/lib/jobs/runner");
      runDueJobs({ budgetMs: 270_000, maxJobs: 1, types: [PUSH_SYNC_JOB] }).catch((e: unknown) => {
        console.error("[dev-jobs] run failed", e instanceof Error ? e.name : "unknown error");
      });
    }
  }
  return NextResponse.json({ ok: true, results });
}
