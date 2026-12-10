import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";
import { btnCls, inputCls } from "./form-styles";

describe("form-styles", () => {
  it("exports plain class strings usable from server components", () => {
    expect(typeof inputCls).toBe("string");
    expect(typeof btnCls).toBe("string");
    expect(inputCls).toContain("rounded-md");
    expect(btnCls).toContain("rounded-md");
  });

  it("is not a client module (client exports become references, not strings, on the server)", () => {
    const src = readFileSync(path.join(__dirname, "form-styles.ts"), "utf8");
    expect(src).not.toMatch(/^\s*["']use client["']/m);
  });

  it("is no longer exported from the client ActionForm module", () => {
    const src = readFileSync(path.join(__dirname, "ActionForm.tsx"), "utf8");
    expect(src).not.toMatch(/export const (inputCls|btnCls)/);
  });
});
