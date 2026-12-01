import { describe, expect, it } from "vitest";
import { clientIpFromRequest } from "./public-form";

function req(headers: Record<string, string>) {
  return new Request("http://localhost/x", { headers });
}

describe("clientIpFromRequest", () => {
  it("prefers x-real-ip, then x-vercel-forwarded-for, then leftmost x-forwarded-for", () => {
    expect(clientIpFromRequest(req({ "x-real-ip": "198.51.100.1", "x-forwarded-for": "6.6.6.6" }))).toBe("198.51.100.1");
    expect(clientIpFromRequest(req({ "x-vercel-forwarded-for": "198.51.100.2", "x-forwarded-for": "6.6.6.6" }))).toBe("198.51.100.2");
    expect(clientIpFromRequest(req({ "x-forwarded-for": "198.51.100.3, 10.0.0.1" }))).toBe("198.51.100.3");
  });

  it("accepts IPv6", () => {
    expect(clientIpFromRequest(req({ "x-real-ip": "2001:db8::1" }))).toBe("2001:db8::1");
  });

  it("puts missing or invalid values in a single bucket", () => {
    expect(clientIpFromRequest(req({}))).toBe("unknown");
    expect(clientIpFromRequest(req({ "x-forwarded-for": "not-an-ip-" + "a".repeat(40) }))).toBe("unknown");
    expect(clientIpFromRequest(req({ "x-real-ip": "<script>" }))).toBe("unknown");
  });
});
