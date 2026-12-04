import { describe, it, expect } from "vitest";
import { initials } from "@/lib/initials";

describe("initials", () => {
  it("uses the first letters of the first two words", () => {
    expect(initials("Ada Lovelace")).toBe("AL");
    expect(initials("  grace   brewster hopper ")).toBe("GB");
  });

  it("uses the first two letters of a single word", () => {
    expect(initials("linus")).toBe("LI");
  });

  it("falls back to a placeholder for a blank name", () => {
    expect(initials("   ")).toBe("?");
  });
});
