import { expect, test } from "@playwright/test";

// One at a time: a reset in one test would delete the bookings of the other.
test.describe.configure({ mode: "serial" });

test("clears every booking and starts the page again", async ({ page }) => {
  await page.goto("/");
  const title = await page.locator("#day-title").filter({ hasText: "Harbor Point" }).textContent();
  await page.getByRole("radio", { name: "Thameside Viewing" }).check();
  await expect(page.locator("#day-title")).toContainText("Thameside Viewing");
  await page.getByRole("button", { name: "Next day" }).click();
  await page.getByRole("button", { name: "Book Room 1 at 9:00 AM", exact: true }).click();
  await expect(page.locator(".booking")).toHaveCount(1);

  await page.getByRole("button", { name: "Reset demo" }).click();
  await page.getByRole("button", { name: "Delete all bookings" }).click();
  await expect(page.locator("#explanation")).toContainText("Every booking is cleared");
  await expect(page.locator("#day-title")).toHaveText(title!);
  await expect(page.locator("#steps .done")).toHaveCount(0);
  await expect(page.locator("#activity li")).toHaveCount(0);

  // The booking on the other day, at the other facility, is gone too.
  await page.getByRole("radio", { name: "Thameside Viewing" }).check();
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.locator("#day-title")).toContainText("Thameside Viewing");
  await expect(page.locator(".booking")).toHaveCount(0);
});

test("keeps the bookings when the reset is not confirmed", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Book Room 4 at 9:00 AM", exact: true }).click();
  await expect(page.locator(".booking")).toHaveCount(1);
  await page.getByRole("button", { name: "Reset demo" }).click();
  await page.getByRole("button", { name: "Keep them" }).click();
  await page.reload();
  await expect(page.locator(".booking")).toHaveCount(1);
});
