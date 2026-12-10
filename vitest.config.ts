import { defineConfig } from "vitest/config";
import { loadEnv } from "vite";
import path from "path";

// Tests only ever use TEST_DATABASE_URL. DATABASE_URL is overridden for the test process so domain code
// (src/lib/db.ts) can never reach the development or production database by accident.
const fileEnv = loadEnv("test", process.cwd(), "");
const testDatabaseUrl = process.env.TEST_DATABASE_URL ?? fileEnv.TEST_DATABASE_URL ?? "";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts", "scripts/**/*.test.ts"],
    globals: true,
    setupFiles: ["./tests/setup.ts"],
    testTimeout: 30000,
    hookTimeout: 30000,
    pool: "threads",
    env: {
      TEST_DATABASE_URL: testDatabaseUrl,
      DATABASE_URL: testDatabaseUrl,
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "./src"),
    },
  },
  // tsconfig sets jsx: "preserve" for Next; tests that server-render client components need JSX compiled.
  oxc: { jsx: { runtime: "automatic" } },
});
