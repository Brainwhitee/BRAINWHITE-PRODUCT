import { describe, it, expect } from "vitest";
import { runInTransaction } from "../../tests/setup";
import { toShellUser } from "./shell-user";

const SECRET_KEY = /hash|token|secret|enc/i;

function allKeys(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object" || value instanceof Date) return [];
  return Object.entries(value).flatMap(([k, v]) => [`${prefix}${k}`, ...allKeys(v, `${prefix}${k}.`)]);
}

describe("toShellUser", () => {
  it("drops secret columns from a real session user row (user + org, as returned by getUser)", async () => {
    await runInTransaction(async (tx) => {
      const suffix = Math.random().toString(36).slice(2, 10);
      const org = await tx.organisation.create({
        data: {
          name: "Acme",
          slug: `acme-${suffix}`,
          githubTokenEnc: "org-token-ciphertext",
          githubWebhookSecretEnc: "webhook-secret-ciphertext",
          githubInstallationId: "12345",
        },
      });
      const created = await tx.user.create({
        data: {
          orgId: org.id,
          name: "Cara Candidate",
          email: `cara-${suffix}@example.test`,
          passwordHash: "$argon2id$v=19$fakehash",
          role: "CANDIDATE",
          githubUsername: "cara",
          githubTokenEnc: "user-token-ciphertext",
          emailVerifiedAt: new Date(),
        },
      });
      const row = await tx.user.findUniqueOrThrow({ where: { id: created.id }, include: { org: true } });
      // sanity: the raw row really does carry the secrets we must not forward
      expect(allKeys(row).filter((k) => SECRET_KEY.test(k)).length).toBeGreaterThan(0);

      const shellUser = toShellUser(row);

      expect(allKeys(shellUser).filter((k) => SECRET_KEY.test(k))).toEqual([]);
      const serialised = JSON.stringify(shellUser);
      for (const secret of ["org-token-ciphertext", "webhook-secret-ciphertext", "user-token-ciphertext", "fakehash", "12345", org.id, created.id]) {
        expect(serialised).not.toContain(secret);
      }
      expect(shellUser).toEqual({
        name: "Cara Candidate",
        role: "CANDIDATE",
        email: `cara-${suffix}@example.test`,
        emailVerified: true,
        githubUsername: "cara",
        org: { name: "Acme" },
      });
    });
  });

  it("maps a missing emailVerifiedAt to emailVerified=false and keeps a null githubUsername", () => {
    const shellUser = toShellUser({
      name: "Ned New",
      role: "MENTOR",
      email: "ned@example.test",
      emailVerifiedAt: null,
      githubUsername: null,
      org: { name: "Acme" },
    });
    expect(shellUser.emailVerified).toBe(false);
    expect(shellUser.githubUsername).toBeNull();
  });
});
