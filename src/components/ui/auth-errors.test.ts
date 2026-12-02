import { describe, expect, it } from "vitest";
import { initialAuthError, mapError } from "./auth-errors";

describe("initialAuthError", () => {
  it("maps a known ?error= code to its message instead of showing the raw code", () => {
    expect(initialAuthError("reset_token_invalid")).toBe("This reset link is invalid or expired. Request a new one.");
    expect(initialAuthError("github_state_invalid")).toBe(mapError("github_state_invalid"));
  });

  it("formats an unknown code the same way as the client-side ?error= handler", () => {
    expect(initialAuthError("some_new_code")).toBe("Some New Code");
  });

  it("uses the first value when the param repeats and returns null when absent", () => {
    expect(initialAuthError(["verify_token_invalid", "x"])).toBe("This verification link is invalid or expired.");
    expect(initialAuthError(undefined)).toBeNull();
    expect(initialAuthError("")).toBeNull();
  });
});
