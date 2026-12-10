import { describe, it, expect } from "vitest";
import { roleLabel } from "./role-label";

describe("roleLabel", () => {
  it("maps stored role enums to display names", () => {
    expect(["OWNER", "MANAGER", "MENTOR", "CANDIDATE"].map(roleLabel)).toEqual(["Owner", "Manager", "Mentor", "Learner"]);
  });

  it("passes unknown values through unchanged", () => {
    expect(roleLabel("AUDITOR")).toBe("AUDITOR");
  });
});
