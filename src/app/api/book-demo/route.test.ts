import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";

const sendMock = vi.hoisted(() => vi.fn());
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: sendMock };
  },
}));

import { POST } from "./route";

const valid = { name: "Ada Lovelace", email: "ada@example.com", company: "Analytical Engines" };
let ip = "";

function call(body: unknown, raw = false) {
  return POST(
    new Request("http://localhost/api/book-demo", {
      method: "POST",
      headers: { "content-type": "application/json", "x-forwarded-for": ip },
      body: raw ? (body as string) : JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  ip = `2001:db8:${Math.floor(Math.random() * 65535).toString(16)}:${Math.floor(Math.random() * 65535).toString(16)}:${Date.now().toString(16).slice(-4)}::${Math.floor(Math.random() * 65535).toString(16)}`;
  sendMock.mockReset();
  sendMock.mockResolvedValue({ data: { id: "m1" }, error: null });
  vi.stubEnv("RESEND_API_KEY", "re_test_key");
  vi.stubEnv("DEMO_REQUEST_TO", "inbox@example.com");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await testDb.loginAttempt.deleteMany({ where: { key: { contains: ip } } });
});

describe("POST /api/book-demo", () => {
  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("sends the email to the configured recipient and does not echo it", async () => {
    const res = await call({ ...valid, teamSize: "10-50", message: "Hello" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(sendMock).toHaveBeenCalledTimes(1);
    const arg = sendMock.mock.calls[0][0];
    expect(arg.to).toBe("inbox@example.com");
    expect(arg.replyTo).toBe("ada@example.com");
    // the per-IP counter is persisted in the database
    const row = await testDb.loginAttempt.findUnique({ where: { key: `book-demo:ip:${ip}` } });
    expect(row?.failures).toBe(1);
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("HTML-escapes every user-supplied field in the email", async () => {
    const payload = '<script>alert(1)</script>';
    const res = await call({
      name: payload,
      email: valid.email,
      company: '"><img src=x onerror=alert(2)>',
      teamSize: "<b>50</b>",
      message: "<iframe src=//evil.test></iframe>",
    });
    expect(res.status).toBe(200);
    const html: string = sendMock.mock.calls[0][0].html;
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<iframe");
    expect(html).not.toContain("<b>50");
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).toContain("&lt;iframe");
  });

  it.each([
    ["missing fields", { name: "A" }],
    ["invalid email", { ...valid, email: "not-an-email" }],
    ["name too long", { ...valid, name: "x".repeat(101) }],
    ["message too long", { ...valid, message: "x".repeat(2001) }],
    ["newline in name", { ...valid, name: "Ada\r\nBcc: evil@example.com" }],
  ])("rejects %s with 400 and sends nothing", async (_label, body) => {
    const res = await call(body);
    expect(res.status).toBe(400);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON with 400", async () => {
    const res = await call("{not json", true);
    expect(res.status).toBe(400);
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 503 not configured when the API key is missing", async () => {
    vi.stubEnv("RESEND_API_KEY", "");
    const res = await call(valid);
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not configured/i);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 503 not configured when the recipient is missing", async () => {
    vi.stubEnv("DEMO_REQUEST_TO", "");
    const res = await call(valid);
    expect(res.status).toBe(503);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("returns 502 instead of success when the provider fails", async () => {
    sendMock.mockResolvedValue({ data: null, error: { message: "provider down" } });
    const res = await call(valid);
    expect(res.status).toBe(502);
    expect(JSON.stringify(await res.json())).not.toContain("provider down");
  });

  it("rejects a declared Content-Length over 16KB with 413", async () => {
    const res = await POST(
      new Request("http://localhost/api/book-demo", {
        method: "POST",
        headers: { "content-type": "application/json", "x-forwarded-for": ip, "content-length": "20000" },
        body: JSON.stringify(valid),
      })
    );
    expect(res.status).toBe(413);
    expect(sendMock).not.toHaveBeenCalled();
  });

  it("rate-limits per IP after 5 requests", async () => {
    for (let i = 0; i < 5; i++) expect((await call(valid)).status).toBe(200);
    const res = await call(valid);
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(sendMock).toHaveBeenCalledTimes(5);
  });
});
