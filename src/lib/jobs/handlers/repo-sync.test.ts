import { describe, expect, it } from "vitest";
import { SYNC_RUN_ERROR_TEXT, syncRunErrorText } from "./repo-sync";

describe("syncRunErrorText", () => {
  it("maps known source failures to fixed user-safe text", () => {
    expect(syncRunErrorText(new Error("GitHub download failed (404). Check owner/name, branch and access permissions."))).toBe(SYNC_RUN_ERROR_TEXT.download);
    expect(syncRunErrorText(new Error("GitHub API rate limit exceeded; resets at 12:00"))).toBe(SYNC_RUN_ERROR_TEXT.rateLimit);
    expect(syncRunErrorText(new Error("GitHub source must look like owner/name"))).toBe(SYNC_RUN_ERROR_TEXT.location);
    expect(syncRunErrorText(new Error("Local folder sources are disabled (set ALLOW_LOCAL_REPOS=true for dev)"))).toBe(SYNC_RUN_ERROR_TEXT.localDisabled);
    expect(syncRunErrorText(new TypeError("fetch failed"))).toBe(SYNC_RUN_ERROR_TEXT.download);
  });

  it("never returns the exception message for anything else", () => {
    const secret = 'Invalid `prisma.file.create()` invocation: token ghp_abc123 at /var/task/src/lib/x.ts';
    expect(syncRunErrorText(new Error(secret))).toBe(SYNC_RUN_ERROR_TEXT.unknown);
    expect(syncRunErrorText("raw string thrown")).toBe(SYNC_RUN_ERROR_TEXT.unknown);
    expect(syncRunErrorText(undefined)).toBe(SYNC_RUN_ERROR_TEXT.unknown);
  });
});
