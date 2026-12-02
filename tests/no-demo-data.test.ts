import { readdirSync, readFileSync, statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

// AGENTS.md §1/§6: no demo credentials, fake people or canned responses in shipped code.
// Regression guard for the demo logins (sign-up.tsx), the canned chatbot reply (chatbot-interface.tsx)
// and the stock-photo "mentor" avatars on /dashboard, /learn and /paths.
const SRC = path.resolve(__dirname, "../src");

const FORBIDDEN: { name: string; re: RegExp }[] = [
  { name: "demo password", re: /Password123|demo12345/i },
  { name: "demo email", re: /@(kite|startup)\.com|@demo\./i },
  { name: "canned chat response", re: /realistic response/i },
  { name: "stock face photo", re: /images\.unsplash\.com\/[^"'`\s]*crop=faces/ },
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry) ? [full] : [];
  });
}

describe("shipped source contains no demo data", () => {
  it.each(FORBIDDEN)("has no $name", ({ re }) => {
    const hits = sourceFiles(SRC).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .map((line, i) => (re.test(line) ? `${path.relative(SRC, file)}:${i + 1}` : null))
        .filter((hit): hit is string => hit !== null),
    );
    expect(hits).toEqual([]);
  });
});
