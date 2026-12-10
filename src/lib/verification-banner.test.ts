import { describe, it, expect } from "vitest";
import { verificationBannerCopy, EMAIL_NOT_CONFIGURED_MESSAGE } from "@/lib/verification-banner";

describe("verificationBannerCopy", () => {
  it("says a link was sent and offers resend when email is configured", () => {
    const c = verificationBannerCopy({ email: "dev@example.com", emailConfigured: true });
    expect(c.body).toContain("We sent a verification link to dev@example.com");
    expect(c.canResend).toBe(true);
  });

  it("never claims a link was sent when email is not configured, and hides resend", () => {
    const c = verificationBannerCopy({ email: "dev@example.com", emailConfigured: false });
    expect(c.body).not.toMatch(/we sent/i);
    expect(c.body).toContain(EMAIL_NOT_CONFIGURED_MESSAGE);
    expect(c.canResend).toBe(false);
  });

  it("does not name an email provider in any state", () => {
    for (const emailConfigured of [true, false]) {
      const c = verificationBannerCopy({ email: "dev@example.com", emailConfigured });
      expect(`${c.title} ${c.body}`).not.toMatch(/resend|sendgrid|smtp|mailgun|postmark/i);
    }
  });

  it("falls back to a neutral phrase when the address is missing", () => {
    expect(verificationBannerCopy({ emailConfigured: true }).body).toContain("your email address");
  });
});
