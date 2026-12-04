import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// AGENTS.md §1/§6: no demo credentials, fake people or canned responses in shipped code.
// Regression guard for the demo logins (sign-up.tsx), the default demo identity
// (profile-dropdown.tsx) and stock-photo avatars on /dashboard, /learn and /paths.
const SRC = path.resolve(__dirname, "../src");

const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: "demo password", re: /Password123|demo12345/i },
  { name: "demo email", re: /@(kite|startup)\.com|@demo\./i },
  { name: "canned chat response", re: /realistic response/i },
  { name: "stock face photo", re: /images\.unsplash\.com\/[^"'`\s]*crop=faces/ },
];

// PR A (chore/remove-dead-demo-components) deletes these two dead files from the same
// master base. Exclude only their known violations so this PR's test can run independently;
// every other pattern is still checked in both files and across the rest of src/.
const PR_A_BASELINE_VIOLATIONS: Record<string, string[]> = {
  "components/ui/chatbot-interface.tsx": ["canned chat response"],
  "components/ui/course-design-demo.tsx": ["stock face photo"],
};

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });
}

describe("shipped source contains no demo data", () => {
  it.each(FORBIDDEN)("has no $name", ({ name, re }) => {
    const hits = sourceFiles(SRC).flatMap((file) => {
      const relative = path.relative(SRC, file).split(path.sep).join("/");
      if (PR_A_BASELINE_VIOLATIONS[relative]?.includes(name)) return [];
      return readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => (re.test(line) ? `${relative}:${i + 1}` : null))
        .filter((hit): hit is string => hit !== null);
    });
    expect(hits).toEqual([]);
  });
});