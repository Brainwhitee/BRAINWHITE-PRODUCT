import { describe, expect, it } from "vitest";
import { isEmailConfigured } from "@/lib/config";
import { isAiConfigured } from "@/lib/ai";

// Guards against real keys from .env (loaded by Prisma) reaching the test process.
describe("test environment", () => {
  it("blanks email, AI and GitHub secrets before tests run", () => {
    for (const name of ["RESEND_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "NVIDIA_API_KEY", "ANTHROPIC_API_KEY", "GITHUB_TOKEN", "GITHUB_CLIENT_SECRET"]) {
      expect(process.env[name], name).toBe("");
    }
    expect(isEmailConfigured()).toBe(false);
    expect(isAiConfigured()).toBe(false);
  });
});
