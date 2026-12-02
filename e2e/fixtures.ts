// Shared e2e fixtures: a Prisma client bound to the local test database, unique identities per test,
// and cleanup of every row a test creates (organisations cascade to users, sessions, invitations,
// audit logs, notifications and email logs).
import { randomBytes, randomInt } from "crypto";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { test as base, expect } from "@playwright/test";
import { newToken, sha256 } from "@/lib/crypto";
import { testDatabaseUrl } from "./env";

export const PASSWORD = "e2e-Password-123";

type Tracker = {
  // Emails whose organisation (and login-attempt rows) are removed after the test.
  trackEmail: (email: string) => void;
  trackOrg: (orgId: string) => void;
};

type Fixtures = {
  uid: string;
  clientIp: string;
  cleanup: Tracker;
};
type WorkerFixtures = { db: PrismaClient };

export const uniqueEmail = (uid: string, label: string) => `e2e-${label}-${uid}@e2e.brainwhite.test`;

export const test = base.extend<Fixtures, WorkerFixtures>({
  db: [
    async ({}, provide) => {
      const client = new PrismaClient({ datasources: { db: { url: testDatabaseUrl() } } });
      await provide(client);
      await client.$disconnect();
    },
    { scope: "worker" },
  ],
  uid: async ({}, provide) => {
    await provide(`${Date.now().toString(36)}${randomBytes(4).toString("hex")}`);
  },
  // Each test gets its own client IP so the per-IP signup/login rate limits (keyed on
  // x-forwarded-for) never bleed between tests or runs.
  clientIp: async ({}, provide) => {
    await provide(`10.${randomInt(256)}.${randomInt(256)}.${randomInt(1, 255)}`);
  },
  extraHTTPHeaders: async ({ clientIp }, provide) => {
    await provide({ "x-forwarded-for": clientIp });
  },
  cleanup: async ({ db, clientIp }, provide) => {
    const emails = new Set<string>();
    const orgs = new Set<string>();
    await provide({ trackEmail: (e) => emails.add(e.toLowerCase()), trackOrg: (id) => orgs.add(id) });

    const users = await db.user.findMany({ where: { email: { in: [...emails] } }, select: { orgId: true } });
    for (const u of users) orgs.add(u.orgId);
    if (orgs.size) await db.organisation.deleteMany({ where: { id: { in: [...orgs] } } });
    await db.loginAttempt.deleteMany({
      where: {
        OR: [
          { key: { endsWith: `:ip:${clientIp}` } },
          ...[...emails].map((e) => ({ key: `login:${e}` })),
        ],
      },
    });
  },
});

export { expect };

// Owner + organisation created directly in the test database (no UI), for flows that need an
// existing account.
export async function createOwner(db: PrismaClient, uid: string, opts: { password?: string } = {}) {
  const org = await db.organisation.create({ data: { name: `E2E Org ${uid}`, slug: `e2e-org-${uid}` } });
  const owner = await db.user.create({
    data: {
      orgId: org.id,
      name: "E2E Owner",
      email: uniqueEmail(uid, "owner"),
      role: "OWNER",
      passwordHash: opts.password ? await bcrypt.hash(opts.password, 12) : null,
      emailVerifiedAt: new Date(),
    },
  });
  return { org, owner };
}

// Pending invitation stored the way issueInvite in src/app/actions.ts stores it: a random raw token
// (newToken) goes in the link, only its sha256 hash is persisted.
export async function createInvitation(
  db: PrismaClient,
  input: { orgId: string; invitedBy: string; email: string; role: "MANAGER" | "MENTOR" | "CANDIDATE" },
) {
  const token = newToken();
  const invitation = await db.invitation.create({
    data: {
      orgId: input.orgId,
      email: input.email,
      role: input.role,
      invitedBy: input.invitedBy,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
    },
  });
  return { token, invitation };
}
