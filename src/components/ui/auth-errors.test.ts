import { describe, expect, it } from "vitest";
import { GENERIC_AUTH_ERROR, initialAuthError, mapError } from "./auth-errors";

describe("initialAuthError", () => {
  it("maps a known ?error= code to its message instead of showing the raw code", () => {
    expect(initialAuthError("reset_token_invalid")).toBe("This reset link is invalid or expired. Request a new one.");
    expect(initialAuthError("github_state_invalid")).toBe(mapError("github_state_invalid"));
  });

  it("shows one generic message for unknown codes instead of echoing the attacker's text", () => {
    expect(initialAuthError("your_account_is_suspended_call_555_0100")).toBe(GENERIC_AUTH_ERROR);
    expect(mapError("Visit evil.example to restore access")).toBe(GENERIC_AUTH_ERROR);
    // Inherited Object keys must not be treated as known codes.
    expect(mapError("constructor")).toBe(GENERIC_AUTH_ERROR);
    expect(mapError("__proto__")).toBe(GENERIC_AUTH_ERROR);
  });

  it("uses the first value when the param repeats and returns null when absent", () => {
    expect(initialAuthError(["verify_token_invalid", "x"])).toBe("This verification link is invalid or expired.");
    expect(initialAuthError(undefined)).toBeNull();
    expect(initialAuthError("")).toBeNull();
  });
});
