import { describe, expect, it } from "vitest";
import { MERMAID_CONFIG } from "./mermaid-config";

describe("MermaidDiagram configuration", () => {
  it("renders untrusted diagram code with securityLevel strict", () => {
    expect(MERMAID_CONFIG.securityLevel).toBe("strict");
    expect(MERMAID_CONFIG.startOnLoad).toBe(false);
  });
});
