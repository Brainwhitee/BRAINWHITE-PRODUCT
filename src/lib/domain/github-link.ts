import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";

export type GithubLinkResult = { ok: true } | { ok: false; reason: "identity_taken" | "account_already_linked" };

type GithubIdentity = { id: string; login: string; email: string; tokenEnc: string };

/**
 * Binds a GitHub identity that was verified through OAuth to a user.
 * A githubUserId or login that belongs to another user is never rebound, and a user who
 * already has a different GitHub identity cannot silently switch to another one.
 * Legacy "manual:" placeholders are allowed to upgrade to a verified identity.
 */
export async function linkVerifiedGithub(userId: string, gh: GithubIdentity): Promise<GithubLinkResult> {
  try {
    return await db.$transaction(async (tx) => {
      const me = await tx.user.findUnique({
        where: { id: userId },
        select: { githubUserId: true },
      });
      if (!me) return { ok: false, reason: "account_already_linked" } as const;
      if (me.githubUserId && !me.githubUserId.startsWith("manual:") && me.githubUserId !== gh.id) {
        return { ok: false, reason: "account_already_linked" } as const;
      }

      const takenByUser = await tx.user.findFirst({
        where: {
          id: { not: userId },
          OR: [{ githubUserId: gh.id }, { githubUsername: { equals: gh.login, mode: "insensitive" } }],
        },
        select: { id: true },
      });
      if (takenByUser) return { ok: false, reason: "identity_taken" } as const;

      const takenByOauth = await tx.oAuthAccount.findUnique({
        where: { provider_providerUserId: { provider: "GITHUB", providerUserId: gh.id } },
        select: { userId: true },
      });
      if (takenByOauth && takenByOauth.userId !== userId) return { ok: false, reason: "identity_taken" } as const;

      if (!takenByOauth) {
        await tx.oAuthAccount.create({
          data: { provider: "GITHUB", providerUserId: gh.id, userId, email: gh.email },
        });
      }
      await tx.user.update({
        where: { id: userId },
        data: { githubUserId: gh.id, githubUsername: gh.login, githubTokenEnc: gh.tokenEnc },
      });
      return { ok: true } as const;
    });
  } catch (e) {
    // A concurrent request created the same OAuthAccount first (unique provider + providerUserId).
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      const owner = await db.oAuthAccount.findUnique({
        where: { provider_providerUserId: { provider: "GITHUB", providerUserId: gh.id } },
        select: { userId: true },
      });
      if (owner?.userId === userId) {
        // The concurrent request was this same user: make sure the user row reflects the link.
        await db.user.update({
          where: { id: userId },
          data: { githubUserId: gh.id, githubUsername: gh.login, githubTokenEnc: gh.tokenEnc },
        });
        return { ok: true };
      }
      return { ok: false, reason: "identity_taken" };
    }
    throw e;
  }
}
