import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { getUser, getSessionToken } from "@/lib/auth";
import { can } from "@/lib/rbac";
import { db } from "@/lib/db";
import { audit } from "@/lib/audit";
import { GITHUB_FETCH_TIMEOUT_MS, getAppJwt, verifyInstallationOwnership } from "@/lib/domain/github-app";
import { INSTALL_STATE_COOKIE, INSTALL_STATE_PATH, verifyInstallState } from "@/lib/domain/github-app-state";

const querySchema = z.object({
  installation_id: z.string().regex(/^\d{1,20}$/),
  code: z.string().min(1).max(200),
});

function toProjects(req: NextRequest, key: string, value: string) {
  const url = new URL("/projects", req.url);
  url.searchParams.set(key, value);
  const res = NextResponse.redirect(url);
  // The install state is single-use: cleared on every outcome once the caller is authenticated.
  res.cookies.set(INSTALL_STATE_COOKIE, "", { httpOnly: true, path: INSTALL_STATE_PATH, maxAge: 0 });
  res.headers.set("Cache-Control", "no-store");
  return res;
}

// GitHub App setup URL callback (triggered after an owner installs the GitHub App).
// The app must have "Request user authorization (OAuth) during installation" enabled so GitHub
// sends a one-time `code`; we only bind the installation if that GitHub user can access it.
export async function GET(req: NextRequest) {
  const user = await getUser();
  const sessionToken = await getSessionToken();
  if (!user || !sessionToken || !can(user.role, "codebase:manage")) {
    const loginUrl = new URL("/login", req.url);
    loginUrl.searchParams.set("error", "unauthorized");
    return NextResponse.redirect(loginUrl);
  }

  const { searchParams } = new URL(req.url);

  // CSRF / login-CSRF defence: the flow must have been started by this session via /api/github/app/install.
  const stateOk = verifyInstallState(
    { sessionToken, userId: user.id, orgId: user.orgId },
    req.cookies.get(INSTALL_STATE_COOKIE)?.value,
    searchParams.get("state"),
  );
  if (!stateOk) {
    await audit(user.orgId, user.id, "org.github_app_install_rejected", "invalid_state");
    return toProjects(req, "error", "invalid_install_state");
  }

  const parsed = querySchema.safeParse({
    installation_id: searchParams.get("installation_id") ?? undefined,
    code: searchParams.get("code") ?? undefined,
  });
  if (!parsed.success) return toProjects(req, "error", "missing_installation_id");
  const installationId = parsed.data.installation_id;

  try {
    const ownership = await verifyInstallationOwnership(parsed.data.code, installationId);
    if (ownership === "unavailable") return toProjects(req, "error", "app_installation_unverifiable");
    if (ownership === "denied") {
      await audit(user.orgId, user.id, "org.github_app_install_rejected", installationId);
      return toProjects(req, "error", "installation_not_authorized");
    }

    const claimedElsewhere = await db.organisation.findFirst({
      where: { githubInstallationId: installationId, id: { not: user.orgId } },
      select: { id: true },
    });
    if (claimedElsewhere) return toProjects(req, "error", "installation_not_authorized");

    // Optionally fetch the GitHub account name using the App JWT
    let githubOrgName: string | null = null;
    const jwt = await getAppJwt();
    if (jwt) {
      try {
        const ghRes = await fetch(`https://api.github.com/app/installations/${installationId}`, {
          headers: {
            Authorization: `Bearer ${jwt}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "brainwhite",
          },
          signal: AbortSignal.timeout(GITHUB_FETCH_TIMEOUT_MS),
        });
        if (ghRes.ok) {
          const ghData = await ghRes.json();
          githubOrgName = ghData.account?.login ?? null;
        }
      } catch (e) {
        console.warn("[github-app] Could not fetch installation account details:", e instanceof Error ? e.name : "unknown");
      }
    }

    try {
      await db.organisation.update({
        where: { id: user.orgId },
        data: { githubInstallationId: installationId, ...(githubOrgName ? { githubOrgName } : {}) },
      });
    } catch (err: unknown) {
      // A concurrent bind of the same installation (unique index, if one exists) loses the race.
      if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
        return toProjects(req, "error", "installation_not_authorized");
      }
      throw err;
    }
    // No unique index yet (founder-gated follow-up): re-check after writing and back out if another
    // org bound the same installation concurrently, so at most the earlier writer keeps it.
    const duplicate = await db.organisation.findFirst({
      where: { githubInstallationId: installationId, id: { not: user.orgId } },
      select: { id: true },
    });
    if (duplicate) {
      await db.organisation.updateMany({
        where: { id: user.orgId, githubInstallationId: installationId },
        data: { githubInstallationId: null },
      });
      return toProjects(req, "error", "installation_not_authorized");
    }
    await audit(user.orgId, user.id, "org.github_app_installed", installationId);

    return toProjects(req, "installed", "true");
  } catch (err: unknown) {
    console.error("[github-app] Setup callback error:", err instanceof Error ? err.name : "unknown");
    return toProjects(req, "error", "app_installation_failed");
  }
}
