// Framework-free auth core: password signup/login with lockout, password reset,
// email verification, and OAuth account resolution. Accepts a Prisma client so
// tests can run every path inside a rolled-back transaction.
import bcrypt from "bcryptjs";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db, type DbClient } from "@/lib/db";
import { appUrl, isEmailConfigured } from "@/lib/config";
import { clearLoginFailures, lockLoginIfExhausted, reserveLoginAttempt } from "@/lib/rate-limit";
import { newToken, sha256 } from "@/lib/crypto";
import { sendEmail } from "@/lib/mailer";

export type Ok<T> = { ok: true; data: T };
export type Err = { ok: false; error: string; code?: string };
export type Result<T> = Ok<T> | Err;

export const signupSchema = z.object({
  orgName: z.string().trim().min(2, "Organisation name is too short").max(80),
  name: z.string().trim().min(2, "Please enter your name").max(80),
  email: z.string().trim().email("Enter a valid email address"),
  password: z.string().min(8, "Password must be at least 8 characters").max(200),
});
export type SignupInput = z.infer<typeof signupSchema>;

export const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters")
  .max(200);

const GITHUB_NOREPLY_DOMAIN = "@users.noreply.github.com";
const PASSWORD_RESET_TTL_MS = 60 * 60 * 1000; // 1 hour
const EMAIL_VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const LOGIN_LOCKOUT_THRESHOLD = 5;
export const LOGIN_LOCKOUT_MS = 15 * 60 * 1000;

const slugify = (s: string) =>
  s
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 50);

const emailLink = (path: string, token: string) =>
  `${appUrl()}${path}${path.includes("?") ? "&" : "?"}token=${encodeURIComponent(token)}`;

// ---------- Password signup ----------

export async function signupWithPassword(
  client: DbClient,
  input: SignupInput
): Promise<Result<{ userId: string; orgId: string; verificationSent: boolean }>> {
  const parsed = signupSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { orgName, name, password } = parsed.data;
  const email = parsed.data.email.toLowerCase();

  // GitHub no-reply addresses are synthesized for OAuth users with a private email; they cannot
  // receive mail, so they must not be claimable through password signup.
  if (email.endsWith(GITHUB_NOREPLY_DOMAIN))
    return { ok: false, error: "Use a real email address you can receive mail at." };

  if (await client.user.findUnique({ where: { email } }))
    return { ok: false, error: "An account with this email already exists. Sign in instead." };

  const base = slugify(orgName);
  if (!base) return { ok: false, error: "Enter a valid organisation name" };
  let slug = base;
  for (let i = 2; await client.organisation.findUnique({ where: { slug } }); i++) {
    slug = `${base}-${i}`;
  }

  const org = await client.organisation.create({ data: { name: orgName, slug } });
  const user = await client.user.create({
    data: {
      orgId: org.id,
      name,
      email,
      role: "OWNER",
      passwordHash: await bcrypt.hash(password, 12),
    },
  });
  const verificationSent = await issueEmailVerification(client, user.id, email);
  return { ok: true, data: { userId: user.id, orgId: org.id, verificationSent } };
}

// ---------- Password login (with lockout) ----------

export async function loginWithPassword(
  client: DbClient,
  input: { email: string; password: string }
): Promise<Result<{ userId: string; orgId: string; role: string; emailVerified: boolean }>> {
  const email = input.email.toLowerCase().trim();
  if (!email || !input.password) return { ok: false, error: "Enter your email and password" };

  // Reserve the attempt before checking the password so a burst of parallel guesses cannot all
  // slip past the lock check; each request gets its own attempt number from one atomic upsert.
  const key = `login:${email}`;
  const slot = await reserveLoginAttempt(client, key, LOGIN_LOCKOUT_THRESHOLD, LOGIN_LOCKOUT_MS);
  if (!slot.ok) {
    const mins = Math.max(1, Math.ceil((slot.lockedUntil.getTime() - Date.now()) / 60000));
    return {
      ok: false,
      error: `Too many failed attempts. Try again in ${mins} minute${mins === 1 ? "" : "s"}.`,
    };
  }

  const user = await client.user.findUnique({ where: { email } });
  const ok =
    user?.passwordHash &&
    user.status === "ACTIVE" &&
    (await bcrypt.compare(input.password, user.passwordHash));

  if (!user || !ok) {
    // identical message for unknown email / wrong password / deactivated (no account enumeration)
    await lockLoginIfExhausted(client, key, LOGIN_LOCKOUT_THRESHOLD, LOGIN_LOCKOUT_MS);
    return { ok: false, error: "Invalid email or password" };
  }

  await clearLoginFailures(client, key);
  return {
    ok: true,
    data: {
      userId: user.id,
      orgId: user.orgId,
      role: user.role,
      emailVerified: user.emailVerifiedAt !== null,
    },
  };
}

// ---------- Password reset ----------

// Always returns ok:true â€” never reveals whether an address has an account.
export async function requestPasswordReset(
  client: DbClient,
  email: string
): Promise<Result<{ sent: boolean }>> {
  const normalized = email.toLowerCase().trim();
  const user = await client.user.findUnique({ where: { email: normalized } });
  if (!user || user.status !== "ACTIVE" || !user.passwordHash || !isEmailConfigured())
    return { ok: true, data: { sent: false } };

  const token = newToken();
  await client.authToken.create({
    data: {
      userId: user.id,
      email: normalized,
      tokenHash: sha256(token),
      type: "PASSWORD_RESET",
      expiresAt: new Date(Date.now() + PASSWORD_RESET_TTL_MS),
    },
  });
  const { sent } = await sendEmail(
    user.orgId,
    normalized,
    "Reset your Brainwhite password",
    resetEmailHtml(emailLink("/reset-password", token)),
    { html: true, client }
  );
  return { ok: true, data: { sent } };
}

export async function resetPasswordWithToken(
  client: DbClient,
  input: { token: string; password: string }
): Promise<Result<{ userId: string }>> {
  const pw = passwordSchema.safeParse(input.password);
  if (!pw.success) return { ok: false, error: pw.error.issues[0].message };

  const authToken = await client.authToken.findUnique({ where: { tokenHash: sha256(input.token) } });
  if (!authToken || authToken.type !== "PASSWORD_RESET" || authToken.usedAt || authToken.expiresAt < new Date())
    return { ok: false, code: "reset_token_invalid", error: "This reset link is invalid or expired. Request a new one." };

  const user = await client.user.findUnique({ where: { id: authToken.userId } });
  if (!user || user.status !== "ACTIVE")
    return { ok: false, code: "reset_token_invalid", error: "This reset link is invalid or expired. Request a new one." };

  await client.user.update({
    where: { id: user.id },
    data: { passwordHash: await bcrypt.hash(pw.data, 12) },
  });
  // single-use: burn this token and any other outstanding reset tokens for the user
  await client.authToken.updateMany({
    where: { userId: user.id, type: "PASSWORD_RESET", usedAt: null },
    data: { usedAt: new Date() },
  });
  await clearLoginFailures(client, `login:${user.email}`);
  // security: every existing session is invalidated after a password change
  await client.session.deleteMany({ where: { userId: user.id } });
  return { ok: true, data: { userId: user.id } };
}

// ---------- Email verification ----------

export async function issueEmailVerification(
  client: DbClient,
  userId: string,
  email?: string
): Promise<boolean> {
  const user = await client.user.findUnique({ where: { id: userId } });
  if (!user) return false;
  if (user.emailVerifiedAt) return false;
  if (!isEmailConfigured()) return false;

  const token = newToken();
  await client.authToken.create({
    data: {
      userId,
      email: email ?? user.email,
      tokenHash: sha256(token),
      type: "EMAIL_VERIFICATION",
      expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_TTL_MS),
    },
  });
  const { sent } = await sendEmail(
    user.orgId,
    user.email,
    "Verify your Brainwhite email",
    verificationEmailHtml(emailLink("/verify-email", token)),
    { html: true, client }
  );
  return sent;
}

export async function verifyEmailWithToken(
  client: DbClient,
  token: string
): Promise<Result<{ userId: string }>> {
  const authToken = await client.authToken.findUnique({ where: { tokenHash: sha256(token) } });
  if (!authToken || authToken.type !== "EMAIL_VERIFICATION" || authToken.usedAt || authToken.expiresAt < new Date())
    return { ok: false, code: "verify_token_invalid", error: "This verification link is invalid or expired." };

  const user = await client.user.findUnique({ where: { id: authToken.userId } });
  if (!user) return { ok: false, code: "verify_token_invalid", error: "This verification link is invalid or expired." };

  await client.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
  await client.authToken.update({ where: { id: authToken.id }, data: { usedAt: new Date() } });
  return { ok: true, data: { userId: user.id } };
}

// ---------- OAuth (Google / GitHub) ----------

export type OAuthProfile = {
  provider: "GOOGLE" | "GITHUB";
  providerUserId: string;
  email: string | null;
  emailVerified: boolean;
  name: string;
  username: string | null;
  accessToken: string;
};

// Resolve an OAuth profile to a user: link by provider id, then by provider-verified email,
// then by the stable GitHub user id, otherwise create an org + owner account.
// An existing account is never linked by an email the provider has not verified, and never by
// GitHub username (usernames are mutable and can be reassigned).
class OAuthLinkConflict extends Error {}

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" && e !== null && (e as { code?: unknown }).code === "P2002";

// Run fn atomically: in a new transaction on the singleton client, or inside the caller's
// transaction when one is already open.
function atomically<T>(client: DbClient, fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return "$transaction" in client ? client.$transaction((tx) => fn(tx)) : fn(client);
}

// Insert an OAuthAccount without aborting an open transaction when another request has just
// created the same provider identity (ON CONFLICT DO NOTHING). A lost race is reported so the
// caller can re-run the lookup instead of failing.
async function claimOAuthAccount(
  client: DbClient,
  data: { provider: string; providerUserId: string; userId: string; email: string }
): Promise<void> {
  const { count } = await client.oAuthAccount.createMany({ data: [data], skipDuplicates: true });
  if (count === 0) throw new OAuthLinkConflict();
}

export async function resolveOAuthUser(
  client: DbClient,
  profile: OAuthProfile,
  mode: "login" | "signup"
): Promise<Result<{ userId: string; linked: boolean }>> {
  try {
    return await resolveOAuthUserOnce(client, profile, mode);
  } catch (e) {
    // A concurrent request created the same identity. Re-run the lookup once; it now finds the
    // row. A raw unique violation inside a caller-owned transaction has already aborted it, so
    // only retry that case on the top-level client.
    const retryable = e instanceof OAuthLinkConflict || (isUniqueViolation(e) && "$transaction" in client);
    if (!retryable) throw e;
    return resolveOAuthUserOnce(client, { ...profile }, mode);
  }
}

async function resolveOAuthUserOnce(
  client: DbClient,
  profile: OAuthProfile,
  mode: "login" | "signup"
): Promise<Result<{ userId: string; linked: boolean }>> {
  // 1. Link by existing OAuthAccount (same provider & providerUserId)
  const linked = await client.oAuthAccount.findUnique({
    where: { provider_providerUserId: { provider: profile.provider, providerUserId: profile.providerUserId } },
    include: { user: true },
  });
  if (linked) {
    if (linked.user.status !== "ACTIVE")
      return { ok: false, error: "This account has been deactivated" };
    if (profile.email && profile.emailVerified) {
      await client.oAuthAccount.update({
        where: { id: linked.id },
        data: { email: profile.email.toLowerCase() },
      });
      if (!linked.user.emailVerifiedAt && linked.user.email === profile.email.toLowerCase()) {
        await client.user.update({
          where: { id: linked.userId },
          data: { emailVerifiedAt: new Date() },
        });
      }
    }
    return { ok: true, data: { userId: linked.userId, linked: true } };
  }

  // 2. Link by email, only when the provider verified it
  if (profile.email && !profile.emailVerified) {
    return {
      ok: false,
      code: "oauth_email_unverified",
      error: "Your email address is not verified with the sign-in provider. Verify it there, then try again.",
    };
  }
  if (profile.email) {
    const normalizedEmail = profile.email.toLowerCase();
    const byEmail = await client.user.findUnique({ where: { email: normalizedEmail } });
    if (byEmail) {
      if (byEmail.status !== "ACTIVE")
        return { ok: false, error: "This account has been deactivated" };

      await atomically(client, async (tx) => {
        await claimOAuthAccount(tx, {
          provider: profile.provider,
          providerUserId: profile.providerUserId,
          userId: byEmail.id,
          email: normalizedEmail,
        });

        const isCurrentGithub = profile.provider === "GITHUB" && byEmail.githubUserId === profile.providerUserId;
        const updateData: Prisma.UserUpdateInput = {};
        if (!byEmail.emailVerifiedAt) {
          // Taking over an account whose email was never verified: whoever created it may not
          // own the mailbox. Drop every credential and link that was set up before verification,
          // keeping only the identity that just proved ownership of the email.
          updateData.emailVerifiedAt = new Date();
          updateData.passwordHash = null;
          await tx.session.deleteMany({ where: { userId: byEmail.id } });
          await tx.authToken.deleteMany({ where: { userId: byEmail.id } });
          // Invitations the squatter issued could otherwise be accepted later to join the real
          // owner's organisation. Members who already joined are left in place: they are real people
          // and removing them is a decision for the owner, who can review them on the team page.
          await tx.invitation.updateMany({
            where: { status: "PENDING", OR: [{ orgId: byEmail.orgId }, { invitedBy: byEmail.id }] },
            data: { status: "REVOKED" },
          });
          await tx.oAuthAccount.deleteMany({
            where: {
              userId: byEmail.id,
              NOT: { provider: profile.provider, providerUserId: profile.providerUserId },
            },
          });
          if (profile.provider === "GITHUB") {
            updateData.githubUserId = profile.providerUserId;
            updateData.githubUsername = profile.username;
            if (!isCurrentGithub) updateData.githubTokenEnc = null;
          } else {
            updateData.githubUserId = null;
            updateData.githubUsername = null;
            updateData.githubTokenEnc = null;
          }
        } else if (profile.provider === "GITHUB" && !byEmail.githubUserId) {
          updateData.githubUsername = profile.username;
          updateData.githubUserId = profile.providerUserId;
        }
        if (Object.keys(updateData).length > 0) {
          await tx.user.update({ where: { id: byEmail.id }, data: updateData });
        }
      });
      return { ok: true, data: { userId: byEmail.id, linked: true } };
    }
  }

  // 2.5 Link by the stable GitHub user id of a user who connected GitHub from their profile
  if (profile.provider === "GITHUB") {
    const byGithub = await client.user.findFirst({ where: { githubUserId: profile.providerUserId } });
    if (byGithub) {
      if (byGithub.status !== "ACTIVE")
        return { ok: false, error: "This account has been deactivated" };

      await claimOAuthAccount(client, {
        provider: "GITHUB",
        providerUserId: profile.providerUserId,
        userId: byGithub.id,
        email: (profile.email || byGithub.email).toLowerCase(),
      });
      return { ok: true, data: { userId: byGithub.id, linked: true } };
    }
  }

  // Fallback for GitHub users whose email is private: assign a valid GitHub no-reply email
  if (!profile.email && profile.provider === "GITHUB" && profile.username) {
    const noreply = `${profile.username.toLowerCase()}${GITHUB_NOREPLY_DOMAIN}`;
    // Never link to an existing account through this synthesized address.
    if (await client.user.findUnique({ where: { email: noreply } }))
      return {
        ok: false,
        code: "oauth_email_unverified",
        error: "Your GitHub account did not share a verified email address. Add one at github.com/settings/emails, then retry.",
      };
    profile.email = noreply;
  }
  // 3. User does not exist yet: Auto-provision Workspace + OWNER account (frictionless 1-click OAuth)
  if (!profile.email)
    return {
      ok: false,
      code: "oauth_no_email",
      error:
        profile.provider === "GOOGLE"
          ? "Your Google account did not share an email address. Use email sign-up instead."
          : "Your GitHub account did not share a verified email address. Add one at github.com/settings/emails, then retry.",
    };

  const email = profile.email.toLowerCase();
  const displayName = (profile.name || email.split("@")[0] || "Workspace").trim();
  const base = slugify(displayName) || "workspace";
  let slug = base;
  for (let i = 2; await client.organisation.findUnique({ where: { slug } }); i++) {
    slug = `${base}-${i}`;
  }
  // Org, owner and link are created together so a lost race leaves no orphan workspace.
  const createdId = await atomically(client, async (tx) => {
    const org = await tx.organisation.create({
      data: { name: `${displayName}'s Workspace`, slug },
    });
    const user = await tx.user.create({
      data: {
        orgId: org.id,
        name: displayName,
        email,
        role: "OWNER",
        emailVerifiedAt: new Date(),
        githubUsername: profile.provider === "GITHUB" ? profile.username : undefined,
        githubUserId: profile.provider === "GITHUB" ? profile.providerUserId : undefined,
      },
    });
    await claimOAuthAccount(tx, {
      provider: profile.provider,
      providerUserId: profile.providerUserId,
      userId: user.id,
      email,
    });
    return user.id;
  });

  return { ok: true, data: { userId: createdId, linked: false } };
}

// ---------- Transactional helpers (used by route handlers / server actions) ----------
export const signupTx = (input: SignupInput) => db.$transaction((tx) => signupWithPassword(tx, input));
export const loginTx = (input: { email: string; password: string }) => loginWithPassword(db, input);
export const requestResetTx = (email: string) => requestPasswordReset(db, email);
export const resetTx = (input: { token: string; password: string }) => resetPasswordWithToken(db, input);
export const verifyEmailTx = (token: string) => verifyEmailWithToken(db, token);

// ---------- Email templates (plain-text-safe minimal HTML) ----------

function resetEmailHtml(link: string) {
  return `<p>Reset your Brainwhite password:</p><p><a href="${link}">Choose a new password</a></p><p>This link expires in 1 hour. If you did not request a reset, ignore this email.</p>`;
}

function verificationEmailHtml(link: string) {
  return `<p>Verify your Brainwhite email address:</p><p><a href="${link}">Verify email</a></p><p>This link expires in 24 hours.</p>`;
}
