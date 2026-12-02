import { after, NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { processGithubEvent } from "@/lib/domain/github";
import { syncAuto } from "@/lib/analyser/incremental";
import { changeFromPush } from "@/lib/analyser/sync-plan";
import { SYSTEM_ORG_SLUG } from "@/lib/domain/oss";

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
  // Shared OSS copies (SYSTEM org / PUBLIC_SHARED) are never driven by webhooks: anyone can send a push for a public
  // repo, and syncing one would run on the server's GitHub token. They are indexed only through the OSS job queue.
  const system = await db.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true } });
  const repos = await db.repository.findMany({
    where: { source: "github", location: full, visibility: { not: "PUBLIC_SHARED" }, ...(system ? { orgId: { not: system.id } } : {}) },
  });
  const results: string[] = [];
  for (const r of repos) results.push(await processGithubEvent(r.orgId, event, payload));

  // A push to the branch a repository tracks keeps its knowledge graph fresh: incremental when safe, full sync otherwise.
  // Runs in the background so GitHub gets its response quickly; progress shows up as a SyncRun on the repo page.
  // OPT-IN: off unless AUTO_SYNC_ON_PUSH=true, so deploying this code never starts syncing (DB writes + GitHub API calls) by surprise.
  if (event === "push" && process.env.AUTO_SYNC_ON_PUSH === "true") {
    const branch = String(payload.ref ?? "").replace("refs/heads/", "");
    const change = changeFromPush(payload);
    for (const r of repos.filter((x) => x.branch === branch)) {
      // after() keeps a serverless function alive until the sync finishes (a bare promise can be cut off once the response is sent).
      // Outside a request (tests) it throws, and we fall back to a plain background promise.
      const run = () => syncAuto(r.id, change).catch((e) => console.error("[webhook] sync failed", r.location, e));
      try { after(run); } catch { void run(); }
      results.push("sync: scheduled");
    }
  }
  return NextResponse.json({ ok: true, results });
}
