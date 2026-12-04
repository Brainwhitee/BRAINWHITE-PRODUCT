import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import {
  signupWithPassword,
  loginWithPassword,
  requestPasswordReset,
  resetPasswordWithToken,
  issueEmailVerification,
  verifyEmailWithToken,
  resolveOAuthUser,
  LOGIN_LOCKOUT_THRESHOLD,
  type SignupInput,
} from "@/lib/domain/auth";

describe("Auth domain", () => {
  describe("signupWithPassword", () => {
    it("creates org, user, and issues verification when email configured", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const input: SignupInput = {
          orgName: "Test Org",
          name: "Test User",
          email: `test-${Date.now()}@example.com`,
          password: "password123",
        };
        const result = await signupWithPassword(tx, input);
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.userId).toBeDefined();
          expect(result.data.orgId).toBeDefined();
          // verificationSent depends on RESEND_API_KEY
        }
      });
    });

    it("rejects duplicate email", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `dup-${Date.now()}@example.com`;
        const input: SignupInput = { orgName: "Org1", name: "User1", email, password: "password123" };
        await signupWithPassword(tx, input);
        const result = await signupWithPassword(tx, { ...input, orgName: "Org2" });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain("already exists");
      });
    });

    it("validates password length", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await signupWithPassword(tx, {
          orgName: "Test",
          name: "User",
          email: `short-${Date.now()}@example.com`,
          password: "short",
        });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain("8 characters");
      });
    });

    it("validates email format", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await signupWithPassword(tx, {
          orgName: "Test",
          name: "User",
          email: "not-an-email",
          password: "password123",
        });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toContain("valid email");
      });
    });
  });

  describe("loginWithPassword", () => {
    it("logs in valid user and clears failures", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `login-${Date.now()}@example.com`;
        const password = "password123";
        await signupWithPassword(tx, { orgName: "Login Org", name: "Login User", email, password });
        const result = await loginWithPassword(tx, { email, password });
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.userId).toBeDefined();
          expect(result.data.orgId).toBeDefined();
          expect(result.data.role).toBe("OWNER");
        }
      });
    });

    it("rejects wrong password and records failure", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `wrong-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Wrong Org", name: "Wrong User", email, password: "correct123" });
        const result = await loginWithPassword(tx, { email, password: "wrong123" });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.error).toBe("Invalid email or password");
      });
    });

    it("locks out after 5 failed attempts", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `lock-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Lock Org", name: "Lock User", email, password: "correct123" });
        // 5 failed attempts
        for (let i = 0; i < 5; i++) {
          const r = await loginWithPassword(tx, { email, password: "wrong" });
          expect(r.ok).toBe(false);
        }
        // 6th attempt should be locked
        const locked = await loginWithPassword(tx, { email, password: "wrong" });
        expect(locked.ok).toBe(false);
        if (!locked.ok) expect(locked.error).toContain("Too many failed attempts");
      });
    });

    it("allows login after lockout expires (simulated by clearing)", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `expire-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Expire Org", name: "Expire User", email, password: "correct123" });
        // 5 failed
        for (let i = 0; i < 5; i++) await loginWithPassword(tx, { email, password: "wrong" });
        // Clear failures (simulating lockout expiry)
        await tx.loginAttempt.deleteMany({ where: { key: `login:${email}` } });
        // Now correct password should work
        const result = await loginWithPassword(tx, { email, password: "correct123" });
        expect(result.ok).toBe(true);
      });
    });

    it("lets the correct password in once the lock expires even if the threshold request never set the lock", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `orphan-${Date.now()}@example.com`;
        const key = `login:${email}`;
        await signupWithPassword(tx, { orgName: "Orphan Org", name: "Orphan User", email, password: "correct123" });
        // State left behind when the request holding the last slot failed before locking.
        await tx.loginAttempt.create({ data: { key, failures: LOGIN_LOCKOUT_THRESHOLD + 1, windowStartedAt: new Date() } });

        const refused = await loginWithPassword(tx, { email, password: "correct123" });
        expect(refused.ok).toBe(false);
        if (!refused.ok) expect(refused.error).toContain("Too many failed attempts");
        const row = await tx.loginAttempt.findUnique({ where: { key } });
        expect(row?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());

        await tx.loginAttempt.update({ where: { key }, data: { lockedUntil: new Date(Date.now() - 1000) } });
        const result = await loginWithPassword(tx, { email, password: "correct123" });
        expect(result.ok).toBe(true);
        expect(await tx.loginAttempt.findUnique({ where: { key } })).toBeNull();
      });
    });

    it("lets at most the threshold of 10 parallel wrong-password logins check the password, then locks", async () => {
      // Runs on the pooled client (not one transaction) so the requests really race.
      const email = `burst-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
      const signup = await signupWithPassword(testDb, { orgName: "Burst Org", name: "Burst User", email, password: "correct123" });
      if (!signup.ok) throw new Error(signup.error);
      try {
        const results = await Promise.all(
          Array.from({ length: 10 }, () => loginWithPassword(testDb, { email, password: "wrong-guess" }))
        );
        const errors = results.map((r) => (r.ok ? "ok" : r.error));
        const guessed = errors.filter((e) => e === "Invalid email or password").length;
        const refused = errors.filter((e) => e.startsWith("Too many failed attempts")).length;
        expect(guessed).toBeLessThanOrEqual(LOGIN_LOCKOUT_THRESHOLD);
        expect(guessed + refused).toBe(10);
        const row = await testDb.loginAttempt.findUnique({ where: { key: `login:${email}` } });
        expect(row?.lockedUntil?.getTime()).toBeGreaterThan(Date.now());
        // the correct password is refused while locked
        const after = await loginWithPassword(testDb, { email, password: "correct123" });
        expect(after.ok).toBe(false);
      } finally {
        await testDb.loginAttempt.deleteMany({ where: { key: `login:${email}` } });
        await testDb.organisation.delete({ where: { id: signup.data.orgId } });
      }
    });
  });

  describe("password reset flow", () => {
    it("requests reset (always returns ok to prevent enumeration)", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `reset-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Reset Org", name: "Reset User", email, password: "password123" });
        const result = await requestPasswordReset(tx, email);
        expect(result.ok).toBe(true);
        // sent depends on RESEND_API_KEY
      });
    });

    it("requests reset for non-existent email (no enumeration)", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await requestPasswordReset(tx, `nonexistent-${Date.now()}@example.com`);
        expect(result.ok).toBe(true);
      });
    });

    it("resets password with valid token", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `reset-flow-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Reset Flow", name: "User", email, password: "oldpassword123" });
        // Manually create a reset token
        const token = newToken();
        await tx.authToken.create({
          data: {
            userId: (await tx.user.findUnique({ where: { email } }))!.id,
            email,
            tokenHash: sha256(token),
            type: "PASSWORD_RESET",
            expiresAt: new Date(Date.now() + 60 * 60 * 1000),
          },
        });
        const result = await resetPasswordWithToken(tx, { token, password: "newpassword123" });
        expect(result.ok).toBe(true);
        if (result.ok) {
          // Verify new password works
          const login = await loginWithPassword(tx, { email, password: "newpassword123" });
          expect(login.ok).toBe(true);
        }
      });
    });

    it("rejects expired reset token", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `expired-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Expired Org", name: "User", email, password: "password123" });
        const token = newToken();
        await tx.authToken.create({
          data: {
            userId: (await tx.user.findUnique({ where: { email } }))!.id,
            email,
            tokenHash: sha256(token),
            type: "PASSWORD_RESET",
            expiresAt: new Date(Date.now() - 1000), // expired
          },
        });
        const result = await resetPasswordWithToken(tx, { token, password: "newpassword123" });
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("reset_token_invalid");
      });
    });
  });

  describe("email verification", () => {
    it("issues and verifies email token", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `verify-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Verify Org", name: "User", email, password: "password123" });
        expect(signup.ok).toBe(true);
        if (!signup.ok) return;

        // Issue verification token
        await issueEmailVerification(tx, signup.data.userId, email);
        // sent depends on RESEND_API_KEY

        // Find the token and verify
        const tokenRecord = await tx.authToken.findFirst({
          where: { userId: signup.data.userId, type: "EMAIL_VERIFICATION" },
        });
        if (!tokenRecord) return; // no email configured

        const token2 = newToken();
        await tx.authToken.create({
          data: {
            userId: signup.data.userId,
            email,
            tokenHash: sha256(token2),
            type: "EMAIL_VERIFICATION",
            expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
          },
        });
        const result = await verifyEmailWithToken(tx, token2);
        expect(result.ok).toBe(true);
        if (result.ok) {
          const user = await tx.user.findUnique({ where: { id: result.data.userId } });
          expect(user?.emailVerifiedAt).not.toBeNull();
        }
      });
    });

    it("rejects invalid/expired verification token", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await verifyEmailWithToken(tx, newToken());
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("verify_token_invalid");
      });
    });
  });

  describe("OAuth resolution", () => {
    it("links existing user by email (verified)", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `oauth-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "OAuth Org", name: "Existing", email, password: "password123" });
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-123",
          email,
          emailVerified: true,
          name: "Existing User",
          username: null,
          accessToken: "token",
        }, "login");
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.linked).toBe(true);
          const oauth = await tx.oAuthAccount.findFirst({ where: { provider: "GOOGLE", providerUserId: "google-123" } });
          expect(oauth).toBeDefined();
        }
      });
    });

    it("creates new user on signup mode with verified email", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `new-oauth-${Date.now()}@example.com`;
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-new-456",
          email,
          emailVerified: true,
          name: "New User",
          username: null,
          accessToken: "token",
        }, "signup");
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.linked).toBe(false);
          const user = await tx.user.findUnique({ where: { id: result.data.userId } });
          expect(user?.email).toBe(email);
          expect(user?.role).toBe("OWNER");
        }
      });
    });

    it("signup mode links an existing account by verified email instead of creating a duplicate", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `dup-oauth-${Date.now()}@example.com`;
        await signupWithPassword(tx, { orgName: "Dup Org", name: "User", email, password: "password123" });
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-dup-789",
          email,
          emailVerified: true,
          name: "New User",
          username: null,
          accessToken: "token",
        }, "signup");
        expect(result.ok).toBe(true);
        const existing = await tx.user.findUniqueOrThrow({ where: { email } });
        if (result.ok) {
          expect(result.data.linked).toBe(true);
          expect(result.data.userId).toBe(existing.id);
        }
        expect(await tx.user.count({ where: { email } })).toBe(1);
      });
    });

    it("login mode provisions a new workspace when no account exists", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-none-999",
          email: `none-${Date.now()}@example.com`,
          emailVerified: true,
          name: "Nobody",
          username: null,
          accessToken: "token",
        }, "login");
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.linked).toBe(false);
          const user = await tx.user.findUniqueOrThrow({ where: { id: result.data.userId } });
          expect(user.role).toBe("OWNER");
          expect(user.emailVerifiedAt).not.toBeNull();
        }
      });
    });

    it("persists the link and signs the same user in on the next login", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `persist-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Persist Org", name: "Owner", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const profile = { provider: "GOOGLE" as const, providerUserId: "google-persist-1", email, emailVerified: true, name: "Owner", username: null, accessToken: "t" };
        const first = await resolveOAuthUser(tx, profile, "login");
        const second = await resolveOAuthUser(tx, profile, "login");
        expect(first.ok && second.ok).toBe(true);
        if (first.ok && second.ok) expect(second.data.userId).toBe(first.data.userId);
        const rows = await tx.oAuthAccount.findMany({ where: { provider: "GOOGLE", providerUserId: "google-persist-1" } });
        expect(rows).toHaveLength(1);
        expect(rows[0].userId).toBe(signup.data.userId);
        const user = await tx.user.findUniqueOrThrow({ where: { id: signup.data.userId } });
        expect(user.emailVerifiedAt).not.toBeNull();
      });
    });

    it("refuses to link an existing account when the provider email is unverified", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `victim-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Victim Org", name: "Victim", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-unverified-1",
          email,
          emailVerified: false,
          name: "Someone Else",
          username: null,
          accessToken: "t",
        }, "login");
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("oauth_email_unverified");
        expect(await tx.oAuthAccount.count({ where: { providerUserId: "google-unverified-1" } })).toBe(0);
        const user = await tx.user.findUniqueOrThrow({ where: { id: signup.data.userId } });
        expect(user.passwordHash).not.toBeNull();
      });
    });

    it("does not create an account for an unverified email", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `unverified-new-${Date.now()}@example.com`;
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE",
          providerUserId: "google-unverified-2",
          email,
          emailVerified: false,
          name: "New",
          username: null,
          accessToken: "t",
        }, "signup");
        expect(result.ok).toBe(false);
        if (!result.ok) expect(result.code).toBe("oauth_email_unverified");
        expect(await tx.user.count({ where: { email } })).toBe(0);
      });
    });

    it("does not mark a linked user verified from an unverified provider email", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `linked-unv-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Linked Org", name: "Linked", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        await tx.oAuthAccount.create({ data: { provider: "GOOGLE", providerUserId: "google-linked-unv", userId: signup.data.userId, email } });
        await tx.user.update({ where: { id: signup.data.userId }, data: { emailVerifiedAt: null } });
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE", providerUserId: "google-linked-unv", email, emailVerified: false, name: "Linked", username: null, accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        const user = await tx.user.findUniqueOrThrow({ where: { id: signup.data.userId } });
        expect(user.emailVerifiedAt).toBeNull();
      });
    });

    it("drops the password and sessions of a never-verified account when the verified owner links", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `preclaim-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Pre Org", name: "Squatter", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        await tx.user.update({ where: { id: signup.data.userId }, data: { emailVerifiedAt: null } });
        await tx.session.create({ data: { userId: signup.data.userId, tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 3_600_000) } });
        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE", providerUserId: "google-preclaim", email, emailVerified: true, name: "Owner", username: null, accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        const user = await tx.user.findUniqueOrThrow({ where: { id: signup.data.userId } });
        expect(user.passwordHash).toBeNull();
        expect(user.emailVerifiedAt).not.toBeNull();
        expect(await tx.session.count({ where: { userId: signup.data.userId } })).toBe(0);
      });
    });

    it("never matches a GitHub login by username (cross-account)", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `ghowner-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "GH Org", name: "Owner", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        await tx.user.update({ where: { id: signup.data.userId }, data: { githubUsername: "reused-name", githubUserId: "gh-id-owner" } });
        const result = await resolveOAuthUser(tx, {
          provider: "GITHUB", providerUserId: "gh-id-other", email: null, emailVerified: false, name: "Other", username: "Reused-Name", accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(result.data.userId).not.toBe(signup.data.userId);
          expect(result.data.linked).toBe(false);
        }
        expect(await tx.oAuthAccount.count({ where: { userId: signup.data.userId } })).toBe(0);
      });
    });

    it("links a GitHub login by stable provider user id", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `ghid-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "GH Id Org", name: "Owner", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        await tx.user.update({ where: { id: signup.data.userId }, data: { githubUsername: "old-name", githubUserId: "gh-id-stable" } });
        const result = await resolveOAuthUser(tx, {
          provider: "GITHUB", providerUserId: "gh-id-stable", email: null, emailVerified: false, name: "Owner", username: "renamed", accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data.userId).toBe(signup.data.userId);
        expect(await tx.oAuthAccount.count({ where: { provider: "GITHUB", providerUserId: "gh-id-stable", userId: signup.data.userId } })).toBe(1);
      });
    });

    it("does not link through the synthesized GitHub no-reply address", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const noreply = "squat@users.noreply.github.com";
        const org = await tx.organisation.create({ data: { name: "Squat Org", slug: `squat-${Date.now()}` } });
        await tx.user.create({ data: { orgId: org.id, name: "Squatter", email: noreply, role: "OWNER" } });
        const result = await resolveOAuthUser(tx, {
          provider: "GITHUB", providerUserId: "gh-id-squat", email: null, emailVerified: false, name: "Real", username: "squat", accessToken: "t",
        }, "login");
        expect(result.ok).toBe(false);
        expect(await tx.oAuthAccount.count({ where: { providerUserId: "gh-id-squat" } })).toBe(0);
      });
    });
    it("takeover of an unverified account removes pre-linked identities, tokens, sessions and password", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `takeover-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Victim Org", name: "Victim", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const uid = signup.data.userId;
        await tx.user.update({ where: { id: uid }, data: { githubUserId: "gh-attacker", githubUsername: "attacker", githubTokenEnc: "enc-token" } });
        await tx.oAuthAccount.create({ data: { provider: "GITHUB", providerUserId: "gh-attacker", userId: uid, email } });
        await tx.oAuthAccount.create({ data: { provider: "GOOGLE", providerUserId: "google-attacker", userId: uid, email } });
        await tx.session.create({ data: { userId: uid, tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 60000) } });
        await tx.authToken.create({ data: { userId: uid, email, tokenHash: sha256(newToken()), type: "PASSWORD_RESET", expiresAt: new Date(Date.now() + 60000) } });

        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE", providerUserId: "google-victim", email, emailVerified: true, name: "Victim", username: null, accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        if (result.ok) expect(result.data.userId).toBe(uid);

        const user = await tx.user.findUniqueOrThrow({ where: { id: uid } });
        expect(user.passwordHash).toBeNull();
        expect(user.emailVerifiedAt).not.toBeNull();
        expect(user.githubUserId).toBeNull();
        expect(user.githubUsername).toBeNull();
        expect(user.githubTokenEnc).toBeNull();
        expect(await tx.session.count({ where: { userId: uid } })).toBe(0);
        expect(await tx.authToken.count({ where: { userId: uid } })).toBe(0);
        const accounts = await tx.oAuthAccount.findMany({ where: { userId: uid } });
        expect(accounts.map((a) => `${a.provider}:${a.providerUserId}`)).toEqual(["GOOGLE:google-victim"]);

        // The attacker's GitHub identity no longer resolves to the victim's account.
        const attacker = await resolveOAuthUser(tx, {
          provider: "GITHUB", providerUserId: "gh-attacker", email: null, emailVerified: false, name: "Attacker", username: "attacker", accessToken: "t",
        }, "login");
        expect(attacker.ok).toBe(true);
        if (attacker.ok) expect(attacker.data.userId).not.toBe(uid);
      });
    });

    it("takeover of an unverified account revokes pending invitations issued by the squatter", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `takeover-inv-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Squat Org", name: "Squatter", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const user = await tx.user.findUniqueOrThrow({ where: { id: signup.data.userId } });
        const make = (to: string, status: string) =>
          tx.invitation.create({
            data: { orgId: user.orgId, email: to, role: "MANAGER", tokenHash: sha256(newToken()), status, expiresAt: new Date(Date.now() + 86400000), invitedBy: user.id },
          });
        const pending = await make(`second-${Date.now()}@example.com`, "PENDING");
        const accepted = await make(`done-${Date.now()}@example.com`, "ACCEPTED");

        const other = await signupWithPassword(tx, { orgName: "Other Org", name: "Other", email: `other-${Date.now()}@example.com`, password: "password123" });
        if (!other.ok) throw new Error("signup failed");
        const otherUser = await tx.user.findUniqueOrThrow({ where: { id: other.data.userId } });
        const unrelated = await tx.invitation.create({
          data: { orgId: otherUser.orgId, email: `x-${Date.now()}@example.com`, role: "MENTOR", tokenHash: sha256(newToken()), expiresAt: new Date(Date.now() + 86400000), invitedBy: otherUser.id },
        });

        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE", providerUserId: "google-real-owner", email, emailVerified: true, name: "Owner", username: null, accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);

        // acceptInvite only proceeds for status PENDING, so REVOKED means it can no longer be accepted.
        expect((await tx.invitation.findUniqueOrThrow({ where: { id: pending.id } })).status).toBe("REVOKED");
        expect((await tx.invitation.findUniqueOrThrow({ where: { id: accepted.id } })).status).toBe("ACCEPTED");
        expect((await tx.invitation.findUniqueOrThrow({ where: { id: unrelated.id } })).status).toBe("PENDING");
      });
    });
    it("takeover via GitHub keeps the current GitHub identity and drops the stored token of another", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `takeover-gh-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Victim GH Org", name: "Victim", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const uid = signup.data.userId;
        await tx.user.update({ where: { id: uid }, data: { githubUserId: "gh-attacker-2", githubUsername: "attacker2", githubTokenEnc: "enc-token" } });
        await tx.oAuthAccount.create({ data: { provider: "GITHUB", providerUserId: "gh-attacker-2", userId: uid, email } });

        const result = await resolveOAuthUser(tx, {
          provider: "GITHUB", providerUserId: "gh-victim", email, emailVerified: true, name: "Victim", username: "victim", accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        const user = await tx.user.findUniqueOrThrow({ where: { id: uid } });
        expect(user.githubUserId).toBe("gh-victim");
        expect(user.githubUsername).toBe("victim");
        expect(user.githubTokenEnc).toBeNull();
        expect(await tx.oAuthAccount.count({ where: { userId: uid, providerUserId: "gh-attacker-2" } })).toBe(0);
        expect(await tx.oAuthAccount.count({ where: { userId: uid, providerUserId: "gh-victim" } })).toBe(1);
      });
    });

    it("keeps links and tokens of an already verified account when another provider links by email", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `verified-keep-${Date.now()}@example.com`;
        const signup = await signupWithPassword(tx, { orgName: "Verified Org", name: "Owner", email, password: "password123" });
        if (!signup.ok) throw new Error("signup failed");
        const uid = signup.data.userId;
        await tx.user.update({ where: { id: uid }, data: { emailVerifiedAt: new Date(), githubUserId: "gh-own", githubUsername: "own", githubTokenEnc: "enc" } });
        await tx.oAuthAccount.create({ data: { provider: "GITHUB", providerUserId: "gh-own", userId: uid, email } });

        const result = await resolveOAuthUser(tx, {
          provider: "GOOGLE", providerUserId: "google-own", email, emailVerified: true, name: "Owner", username: null, accessToken: "t",
        }, "login");
        expect(result.ok).toBe(true);
        const user = await tx.user.findUniqueOrThrow({ where: { id: uid } });
        expect(user.passwordHash).not.toBeNull();
        expect(user.githubUserId).toBe("gh-own");
        expect(user.githubTokenEnc).toBe("enc");
        expect(await tx.oAuthAccount.count({ where: { userId: uid } })).toBe(2);
      });
    });

    it("does not create duplicate links or a second workspace when the identity already exists", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const email = `race-${Date.now()}@example.com`;
        const profile = { provider: "GOOGLE" as const, providerUserId: "google-race-1", email, emailVerified: true, name: "Racer", username: null, accessToken: "t" };
        const first = await resolveOAuthUser(tx, profile, "login");
        const second = await resolveOAuthUser(tx, profile, "login");
        expect(first.ok && second.ok).toBe(true);
        if (first.ok && second.ok) expect(second.data.userId).toBe(first.data.userId);
        expect(await tx.oAuthAccount.count({ where: { provider: "GOOGLE", providerUserId: "google-race-1" } })).toBe(1);
      });
    });

    it("recovers from a lost race when the identity is created between lookup and insert", async () => {
      const email = `lost-race-${Date.now()}@example.com`;
      const profile = { provider: "GOOGLE" as const, providerUserId: `google-lost-${Date.now()}`, email, emailVerified: true, name: "Racer", username: null, accessToken: "t" };
      let injected = false;
      // Wrap the client so the first insert finds the identity already created by a "concurrent" request.
      const racing = new Proxy(testDb, {
        get(target, prop, receiver) {
          if (prop === "$transaction") {
            return (fn: (tx: TestTransactionClient) => Promise<unknown>) =>
              target.$transaction(async (tx) => {
                if (!injected) {
                  injected = true;
                  const winner = await tx.organisation.create({ data: { name: "Winner", slug: `winner-${Date.now()}` } });
                  const winnerUser = await tx.user.create({ data: { orgId: winner.id, name: "Winner", email: `winner-${Date.now()}@example.com`, role: "OWNER", emailVerifiedAt: new Date() } });
                  await tx.oAuthAccount.create({ data: { provider: profile.provider, providerUserId: profile.providerUserId, userId: winnerUser.id, email } });
                }
                return fn(tx);
              });
          }
          return Reflect.get(target, prop, receiver);
        },
      }) as unknown as typeof testDb;
      try {
        const result = await resolveOAuthUser(racing, profile, "login");
        expect(result.ok).toBe(true);
        const rows = await testDb.oAuthAccount.findMany({ where: { providerUserId: profile.providerUserId } });
        expect(rows).toHaveLength(1);
        if (result.ok) expect(result.data.userId).toBe(rows[0].userId);
      } finally {
        const rows = await testDb.oAuthAccount.findMany({ where: { providerUserId: profile.providerUserId } });
        for (const r of rows) {
          const u = await testDb.user.findUnique({ where: { id: r.userId } });
          await testDb.user.deleteMany({ where: { id: r.userId } });
          if (u) await testDb.organisation.deleteMany({ where: { id: u.orgId } });
        }
        const stray = await testDb.user.findUnique({ where: { email: email.toLowerCase() } });
        if (stray) {
          await testDb.user.deleteMany({ where: { id: stray.id } });
          await testDb.organisation.deleteMany({ where: { id: stray.orgId } });
        }
      }
    });

    it("rejects password signup with a GitHub no-reply address", async () => {
      await runInTransaction(async (tx: TestTransactionClient) => {
        const result = await signupWithPassword(tx, { orgName: "Noreply Org", name: "Squatter", email: "Someone@Users.Noreply.GitHub.com", password: "password123" });
        expect(result.ok).toBe(false);
        expect(await tx.user.count({ where: { email: "someone@users.noreply.github.com" } })).toBe(0);
      });
    });
  });

  describe("removed endpoints", () => {
    it("no longer ships the self-service verify-now route", () => {
      expect(existsSync(join(process.cwd(), "src/app/api/auth/verify-now/route.ts"))).toBe(false);
    });  });
});