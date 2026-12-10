import { after, NextRequest, NextResponse } from "next/server";
import { createHmac, timingSafeEqual } from "crypto";
import { db } from "@/lib/db";
import { decrypt } from "@/lib/crypto";
import { processGithubEvent } from "@/lib/domain/github";
import { syncAuto } from "@/lib/analyser/incremental";
import { changeFromPush } from "@/lib/analyser/sync-plan";
import { z } from "zod";

type Payload = Parameters<typeof processGithubEvent>[2];

// GitHub sends a GUID; the bound keeps an arbitrary header value out of the primary key column.
const DeliveryId = z.string().trim().min(1).max(100).regex(/^[A-Za-z0-9-]+$/);

// Signed but malformed bodies (or non-object JSON such as `null`) are rejected instead of crashing the handler.
function parsePayload(raw: string): Payload | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed !== null && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Payload) : null;
  } catch {
    return null;
  }
}

function signatureMatches(raw: string, sig: string, secret: string): boolean {
  const expected = "sha256=" + createHmac("sha256", secret).update(raw).digest("hex");
  return sig.length === expected.length && timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
}

// Orgs whose own webhook secret (Organisation.githubWebhookSecretEnc) signed this delivery, among the orgs
// that registered `location`. Bounded by the number of orgs registering the same repo name.
async function orgsVerifiedBySecret(raw: string, sig: string, orgIds: string[]): Promise<Set<string>> {
  if (!sig || orgIds.length === 0) return new Set();
  const orgs = await db.organisation.findMany({
    where: { id: { in: orgIds }, githubWebhookSecretEnc: { not: null } },
    select: { id: true, githubWebhookSecretEnc: true },
  });
  const verified = new Set<string>();
  for (const o of orgs) {
    try {
      if (signatureMatches(raw, sig, decrypt(o.githubWebhookSecretEnc!))) verified.add(o.id);
    } catch (e) {
      console.error("[webhook] could not decrypt org webhook secret", o.id, e instanceof Error ? e.message : "unknown");
    }
  }
  return verified;
}

// GitHub App / repo webhook receiver. Signature is mandatory in production.
// Tenant binding: a repo name proves nothing (any org can register any owner/repo), so a delivery only
// reaches an org that GitHub itself vouches for:
//  - App delivery (signed with GITHUB_WEBHOOK_SECRET, has installation.id): orgs bound to that installation.
//  - Per-org webhook (signed with that org's githubWebhookSecretEnc): only the org(s) whose secret verified.
// Anything else (e.g. a repo webhook signed with the shared app secret but no installation) reaches no org.
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const secret = process.env.GITHUB_WEBHOOK_SECRET;
  if (!secret && process.env.NODE_ENV === "production") {
    return NextResponse.json({ error: "webhook secret not configured" }, { status: 503 });
  }
  const sig = req.headers.get("x-hub-signature-256") ?? "";
  // Without a configured secret (dev/test only) deliveries are treated as app-signed; installation binding still applies.
  const appSigned = secret ? signatureMatches(raw, sig, secret) : true;

  const payload = parsePayload(raw);
  if (!payload) {
    return NextResponse.json({ error: appSigned ? "invalid JSON payload" : "bad signature" }, { status: appSigned ? 400 : 401 });
  }
  const event = req.headers.get("x-github-event") ?? "";
  const full = payload.repository?.full_name;
  if (!full) {
    if (!appSigned) return NextResponse.json({ error: "bad signature" }, { status: 401 });
    return NextResponse.json({ ok: true, note: "no repository" });
  }

  const candidates = await db.repository.findMany({ where: { source: "github", location: full } });
  const installationId = payload.installation?.id;
  let boundOrgIds: Set<string>;
  if (appSigned) {
    boundOrgIds = installationId == null ? new Set() : new Set(
      (await db.organisation.findMany({
        where: { githubInstallationId: String(installationId), id: { in: candidates.map((r) => r.orgId) } },
        select: { id: true },
      })).map((o) => o.id),
    );
  } else {
    boundOrgIds = await orgsVerifiedBySecret(raw, sig, [...new Set(candidates.map((r) => r.orgId))]);
    if (boundOrgIds.size === 0) return NextResponse.json({ error: "bad signature" }, { status: 401 });
  }
  // Repository has no visibility column on this base. When the OSS chain adds one, exclude SYSTEM / PUBLIC_SHARED repos here.
  const repos = candidates.filter((r) => boundOrgIds.has(r.orgId));
  if (repos.length === 0) return NextResponse.json({ ok: true, results: [], note: "no org bound to this delivery" });

  // GitHub redelivers (timeouts, manual "Redeliver"). Claim the delivery id atomically once the delivery is
  // authenticated and bound to an org, and before any side effect, so a repeat is acknowledged with 200 and never
  // re-runs task status changes, notifications or push syncs. Unverified senders never reach this point.
  const deliveryHeader = req.headers.get("x-github-delivery");
  const delivery = deliveryHeader === null ? null : DeliveryId.safeParse(deliveryHeader);
  if (delivery && !delivery.success) return NextResponse.json({ error: "invalid delivery id" }, { status: 400 });
  const deliveryId = delivery?.data ?? null;
  if (deliveryId) {
    const claimed = await db.$executeRaw`INSERT INTO "WebhookDelivery" ("id", "event") VALUES (${deliveryId}, ${event}) ON CONFLICT ("id") DO NOTHING`;
    if (claimed === 0) return NextResponse.json({ ok: true, duplicate: true });
  } else {
    console.warn(`[webhook] ${event || "unknown"} event without x-github-delivery header; processing without dedupe`);
  }

  const results: string[] = [];
  try {
    for (const r of repos) results.push(await processGithubEvent(r.orgId, event, payload));
  } catch (e) {
    // Release the claim so GitHub's redelivery of this event is processed instead of being dropped as a duplicate.
    if (deliveryId) {
      await db.$executeRaw`DELETE FROM "WebhookDelivery" WHERE "id" = ${deliveryId}`
        .catch((err: unknown) => console.error("[webhook] could not release delivery claim", deliveryId, err instanceof Error ? err.message : "unknown error"));
    }
    console.error("[webhook] processing failed", event, deliveryId ?? "", e instanceof Error ? e.message : "unknown error");
    return NextResponse.json({ error: "processing failed" }, { status: 500 });
  }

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
