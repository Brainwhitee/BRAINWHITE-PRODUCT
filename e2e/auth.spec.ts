import { test, expect, PASSWORD, createOwner, uniqueEmail } from "./fixtures";

test.describe("auth critical flows", () => {
  test("signup lands on the dashboard, logout returns to login, login works again", async ({ page, db, uid, cleanup }) => {
    const email = uniqueEmail(uid, "signup");
    cleanup.trackEmail(email);

    await page.goto("/signup");
    await page.getByLabel("First Name", { exact: true }).fill("Ada");
    await page.getByLabel("Last Name", { exact: true }).fill("Lovelace");
    await page.getByLabel("Organisation Name", { exact: true }).fill(`E2E Signup ${uid}`);
    await page.getByLabel("Work Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("checkbox").check();
    await page.getByRole("button", { name: "Create account", exact: true }).click();

    await expect(page).toHaveURL(/\/dashboard(\?|$)/);
    await expect(page.getByRole("button", { name: "Log Out" })).toBeVisible();

    // Persistence: the org and its Owner exist in the database.
    const user = await db.user.findUnique({ where: { email }, include: { org: true } });
    expect(user?.role).toBe("OWNER");
    expect(user?.org.name).toBe(`E2E Signup ${uid}`);
    expect(await db.session.count({ where: { userId: user!.id } })).toBe(1);

    await page.getByRole("button", { name: "Log Out" }).click();
    await expect(page).toHaveURL(/\/login(\?|$)/);
    expect(await db.session.count({ where: { userId: user!.id } })).toBe(0);

    // The session is really gone: the dashboard redirects back to login.
    await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard/);

    await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill(email);
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard(\?|$)/);
    await expect(page.getByRole("button", { name: "Log Out" })).toBeVisible();
  });

  test("wrong password shows an error and does not sign in", async ({ page, db, uid, cleanup }) => {
    const { org, owner } = await createOwner(db, uid, { password: PASSWORD });
    cleanup.trackOrg(org.id);
    cleanup.trackEmail(owner.email);

    await page.goto("/login");
    await page.getByLabel("Email", { exact: true }).fill(owner.email);
    await page.getByLabel("Password", { exact: true }).fill("not-the-password");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();

    await expect(page.getByRole("alert").filter({ hasText: "Invalid email or password" })).toBeVisible();
    await expect(page).toHaveURL(/\/login(\?|$)/);
    expect(await db.session.count({ where: { userId: owner.id } })).toBe(0);
    // The failure is recorded for lockout.
    const attempt = await db.loginAttempt.findUnique({ where: { key: `login:${owner.email}` } });
    expect(attempt?.failures).toBe(1);
  });

  test("logged-out user hitting /dashboard is redirected to /login", async ({ page }) => {
    const response = await page.goto("/dashboard");
    await expect(page).toHaveURL(/\/login\?redirect=%2Fdashboard$/);
    expect(response?.ok()).toBe(true);
    await expect(page.getByRole("heading", { name: "Welcome back" })).toBeVisible();
  });
});
