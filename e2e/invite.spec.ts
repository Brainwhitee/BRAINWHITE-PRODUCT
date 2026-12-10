import { test, expect, PASSWORD, createInvitation, createOwner, uniqueEmail } from "./fixtures";

test.describe("invite acceptance", () => {
  test("invited manager sets a password and lands in the app", async ({ page, db, uid, cleanup }) => {
    const { org, owner } = await createOwner(db, uid);
    cleanup.trackOrg(org.id);
    const email = uniqueEmail(uid, "invitee");
    cleanup.trackEmail(email);
    const { token, invitation } = await createInvitation(db, {
      orgId: org.id,
      invitedBy: owner.id,
      email,
      role: "MANAGER",
    });

    await page.goto(`/invite/${token}`);
    await expect(page.getByRole("heading", { name: `Join ${org.name}` })).toBeVisible();
    await expect(page.locator("input[readonly]")).toHaveValue(email);
    await page.getByPlaceholder("Your name").fill("Grace Hopper");
    await page.getByPlaceholder("Password (min 8 chars)").fill(PASSWORD);
    await page.getByRole("button", { name: "Create account" }).click();

    await expect(page).toHaveURL(/\/dashboard(\?|$)/);
    await expect(page.getByRole("button", { name: "Log Out" })).toBeVisible();

    const user = await db.user.findUnique({ where: { email } });
    expect(user).toMatchObject({ orgId: org.id, role: "MANAGER", name: "Grace Hopper" });
    expect(user?.emailVerifiedAt).not.toBeNull();
    const accepted = await db.invitation.findUnique({ where: { id: invitation.id } });
    expect(accepted?.status).toBe("ACCEPTED");

    // The token is single-use.
    await page.goto(`/invite/${token}`);
    await expect(page.getByRole("heading", { name: "Invite unavailable" })).toBeVisible();
  });
});
