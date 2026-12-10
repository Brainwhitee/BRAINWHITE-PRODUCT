import { defineConfig, devices } from "@playwright/test";
import { E2E_BASE_URL, E2E_PORT, webServerEnv } from "./e2e/env";

// Critical-flow e2e suite (AGENTS.md section 5). Runs the production build (`next build` + `next start`)
// against the local test database only. E2E_SKIP_BUILD=1 reuses whatever is in .next: use it only right
// after a full e2e run, since a normal `npm run build` inlines NEXT_PUBLIC_* values from .env.
const build = process.env.E2E_SKIP_BUILD === "1" ? "" : "npm run build && ";

export default defineConfig({
  testDir: "./e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: false,
  workers: 1,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  // Generous: the first requests to a cold production server and bcrypt (cost 12) are slow on small machines.
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: E2E_BASE_URL,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: `${build}npm run start -- --port ${E2E_PORT}`,
    url: `${E2E_BASE_URL}/login`,
    // Never attach to an already running server: it could be a dev server pointed at another database.
    reuseExistingServer: false,
    timeout: 15 * 60_000,
    stdout: "pipe",
    stderr: "pipe",
    env: webServerEnv(),
  },
});
