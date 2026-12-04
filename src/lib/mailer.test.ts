import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { runInTransaction, type TestTransactionClient } from "tests/setup";
import { newToken } from "@/lib/crypto";
import { issueEmailVerification, requestPasswordReset, signupWithPassword } from "@/lib/domain/auth";

// Third-party boundary only: the Resend SDK. EmailLog writes go to the real test database.
const sendMock = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

import { redactTokens, sendEmail } from "./mailer";

type Spies = { log: MockInstance; info: MockInstance; warn: MockInstance; error: MockInstance };
let spies: Spies;

const consoleOutput = () =>
  [spies.log, spies.info, spies.warn, spies.error]
    .flatMap((s) => s.mock.calls)
    .map((args) => args.map((a: unknown) => (typeof a === "string" ? a : JSON.stringify(a) ?? String(a))).join(" "))
    .join("\n");

async function makeOrg(tx: TestTransactionClient) {
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  return tx.organisation.create({ data: { name: "Mail Org", slug: `mail-org-${stamp}` } });
}

async function signup(tx: TestTransactionClient, prefix: string) {
  const email = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}@example.com`;
  const res = await signupWithPassword(tx, { orgName: "Mail Org", name: "Mail User", email, password: "password123" });
  if (!res.ok) throw new Error(res.error);
  return { email, ...res.data };
}

// Pull the raw token out of what the provider actually received (the real recipient must still get it).
function tokenFromSentHtml(callIndex = -1): string {
  const calls = sendMock.mock.calls;
  const html = String(calls.at(callIndex)?.[0]?.html ?? "");
  const m = html.match(/token=([A-Za-z0-9_-]{20,})/);
  if (!m) throw new Error("no token in sent email");
  return m[1];
}

beforeEach(() => {
  sendMock.mockReset();
  sendMock.mockResolvedValue({ data: { id: "m1" }, error: null });
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  vi.stubEnv("APP_URL", "http://localhost:3000");
  spies = {
    log: vi.spyOn(console, "log").mockImplementation(() => {}),
    info: vi.spyOn(console, "info").mockImplementation(() => {}),
    warn: vi.spyOn(console, "warn").mockImplementation(() => {}),
    error: vi.spyOn(console, "error").mockImplementation(() => {}),
  };
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("redactTokens", () => {
  it("redacts invite path tokens and token query params, keeps the rest", () => {
    const t = newToken();
    const out = redactTokens(
      `Accept: http://x/invite/${t}\n<a href="http://x/reset-password?token=${t}">x</a> http://x/v?a=1&amp;token=${t}&b=2`
    );
    expect(out).not.toContain(t);
    expect(out).toContain("http://x/invite/[redacted]");
    expect(out).toContain("/reset-password?token=[redacted]");
    expect(out).toContain("&amp;token=[redacted]&b=2");
  });
});

describe("sendEmail never persists or logs raw tokens", () => {
  it("password reset: recipient gets the token, EmailLog does not", async () => {
    await runInTransaction(async (tx) => {
      const u = await signup(tx, "reset-log");
      const res = await requestPasswordReset(tx, u.email);
      expect(res.ok && res.data.sent).toBe(true);
      const token = tokenFromSentHtml();

      const rows = await tx.emailLog.findMany({ where: { orgId: u.orgId, subject: "Reset your Brainwhite password" } });
      expect(rows).toHaveLength(1);
      expect(rows[0].body).not.toContain(token);
      expect(rows[0].body).toContain("token=[redacted]");
      expect(rows[0].status).toBe("SENT");
      expect(consoleOutput()).not.toContain(token);
    });
  });

  it("email verification: recipient gets the token, EmailLog does not", async () => {
    await runInTransaction(async (tx) => {
      const u = await signup(tx, "verify-log");
      const token = tokenFromSentHtml();
      sendMock.mockClear();
      expect(await issueEmailVerification(tx, u.userId, u.email)).toBe(true);
      const token2 = tokenFromSentHtml();

      const rows = await tx.emailLog.findMany({ where: { orgId: u.orgId, subject: "Verify your Brainwhite email" } });
      expect(rows).toHaveLength(2);
      for (const r of rows) {
        expect(r.body).not.toContain(token);
        expect(r.body).not.toContain(token2);
        expect(r.body).toContain("token=[redacted]");
      }
    });
  });

  it("invite (members and path-assign link shapes): EmailLog does not contain the token", async () => {
    await runInTransaction(async (tx) => {
      const org = await makeOrg(tx);
      const token = newToken();
      const body = `Ada invited you to Mail Org as mentor.\n\nAccept: http://localhost:3000/invite/${token}\n\nThis link expires in 7 days.`;
      const r = await sendEmail(org.id, "new@example.com", "You are invited to join Mail Org", body, { client: tx });
      expect(r).toEqual({ sent: true });
      expect(String(sendMock.mock.calls[0][0].html)).toContain(`/invite/${token}`);

      const row = await tx.emailLog.findFirstOrThrow({ where: { orgId: org.id } });
      expect(row.body).not.toContain(token);
      expect(row.body).toContain("/invite/[redacted]");
      expect(row.to).toBe("new@example.com");
    });
  });
});

describe("sendEmail delivery result", () => {
  it("provider not configured: sent:false, nothing about the body is logged", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    await runInTransaction(async (tx) => {
      const org = await makeOrg(tx);
      const token = newToken();
      const body = `Secret body line. Accept: http://localhost:3000/invite/${token}`;
      const r = await sendEmail(org.id, "nobody@example.com", "Invite", body, { client: tx });
      expect(r).toEqual({ sent: false });
      expect(sendMock).not.toHaveBeenCalled();
      expect(spies.log).not.toHaveBeenCalled();
      const out = consoleOutput();
      expect(out).not.toContain(token);
      expect(out).not.toContain("Secret body line");
      expect(out).not.toContain("nobody@example.com");

      const row = await tx.emailLog.findFirstOrThrow({ where: { orgId: org.id } });
      expect(row.status).toBe("NOT_CONFIGURED");
      expect(row.body).not.toContain(token);
    });
  });

  it("provider returns an error: sent:false, safe summary logged, row marked FAILED", async () => {
    sendMock.mockResolvedValue({
      data: null,
      error: { name: "validation_error", message: "You can only send testing emails to owner@example.com" },
    });
    await runInTransaction(async (tx) => {
      const org = await makeOrg(tx);
      const token = newToken();
      const r = await sendEmail(org.id, "owner@example.com", "Invite", `http://x/invite/${token}`, { client: tx });
      expect(r).toEqual({ sent: false });
      const out = consoleOutput();
      expect(out).toContain("validation_error");
      expect(out).not.toContain("owner@example.com");
      expect(out).not.toContain(token);
      const row = await tx.emailLog.findFirstOrThrow({ where: { orgId: org.id } });
      expect(row.status).toBe("FAILED");
    });
  });

  it("provider throws: sent:false, error object is not dumped", async () => {
    const err = Object.assign(new Error("connect failed for owner@example.com"), { config: { headers: { Authorization: "Bearer re_test_key" } } });
    sendMock.mockRejectedValue(err);
    await runInTransaction(async (tx) => {
      const org = await makeOrg(tx);
      const r = await sendEmail(org.id, "owner@example.com", "Invite", "hello", { client: tx });
      expect(r).toEqual({ sent: false });
      const out = consoleOutput();
      expect(out).not.toContain("owner@example.com");
      expect(out).not.toContain("re_test_key");
      expect(spies.error).toHaveBeenCalledTimes(1);
      const row = await tx.emailLog.findFirstOrThrow({ where: { orgId: org.id } });
      expect(row.status).toBe("FAILED");
    });
  });
});
