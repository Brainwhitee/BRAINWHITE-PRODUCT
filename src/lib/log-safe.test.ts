import { describe, it, expect } from "vitest";
import { oauthErrorCode, safeErrorTag } from "./log-safe";

describe("safeErrorTag", () => {
  it("returns only the error name, never the message", () => {
    expect(safeErrorTag(new TypeError("token=gho_secret"))).toBe("TypeError");
  });

  it("includes a string or numeric code", () => {
    const err = Object.assign(new Error("boom gho_secret"), { code: "ECONNRESET" });
    expect(safeErrorTag(err)).toBe("Error (ECONNRESET)");
  });

  it("handles non-Error values without echoing them", () => {
    expect(safeErrorTag({ access_token: "gho_secret" })).toBe("UnknownError");
  });
});

describe("oauthErrorCode", () => {
  it("extracts a plain error code", () => {
    expect(oauthErrorCode({ error: "bad_verification_code", error_description: "x", access_token: "s" })).toBe(
      "bad_verification_code",
    );
  });

  it("falls back to unknown for missing or suspicious values", () => {
    expect(oauthErrorCode({})).toBe("unknown");
    expect(oauthErrorCode(null)).toBe("unknown");
    expect(oauthErrorCode({ error: "has spaces and gho_secret!" })).toBe("unknown");
  });
});
