import { expect, test, type Page } from "@playwright/test";

// Each test uses its own day, so no test can see another one's bookings.
async function open(page: Page, date: string, facility = "Harbor Point Research") {
  await page.clock.setFixedTime("2026-12-01T12:00:00Z");
  await page.goto("/");
  await expect(page.locator("#day-title")).toContainText("Harbor Point Research");
  await page.getByRole("radio", { name: facility }).check();
  await page.getByLabel("Day", { exact: true }).fill(date);
  const day = new Date(date).toLocaleDateString("en-US", { dateStyle: "full", timeZone: "UTC" });
  await expect(page.locator("#day-title")).toHaveText(`${facility}, ${day}`);
}
const slot = (page: Page, room: number, time: string) =>
  page.getByRole("button", { name: `Book Room ${room} at ${time}`, exact: true });
const bookings = (page: Page) => page.locator(".booking");
const latest = (page: Page) => page.locator("#activity li").first();

test("opens on tomorrow at the facility", async ({ page }) => {
  await page.clock.setFixedTime("2026-12-01T12:00:00Z");
  await page.goto("/");
  await expect(page.locator("#day-title")).toContainText("Wednesday, December 2, 2026");
});

test("book, try the slot again, cancel, then book again", async ({ page }) => {
  await open(page, "2026-12-03");
  await slot(page, 2, "10:00 AM").click();
  await expect(latest(page)).toHaveText("201Booked Room 2, 10:00 AM.");
  await expect(bookings(page)).toHaveText("1Moderator 110:00 AM to 11:00 AM");

  await bookings(page).click();
  await page.getByRole("button", { name: "Try to book it again" }).click();
  await expect(latest(page)).toHaveText("409Room 2, 10:00 AM: this slot is already taken.");
  await expect(bookings(page)).toHaveCount(1);

  await bookings(page).click();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(latest(page)).toContainText("200Canceled Room 2, 10:00 AM.");
  await expect(bookings(page)).toHaveCount(0);

  await slot(page, 2, "10:00 AM").click();
  await expect(bookings(page)).toHaveCount(1);
});

test("says so when the moderator is the one who is busy", async ({ page }) => {
  await open(page, "2026-12-04");
  await slot(page, 1, "9:00 AM").click();
  await expect(bookings(page)).toHaveCount(1);
  await slot(page, 3, "9:00 AM").click();
  await expect(latest(page)).toContainText("409Moderator 1 is already booked at 9:00 AM");
  // The refused slot and the booking in its way are both marked.
  await expect(page.locator(".slot.refused")).toHaveCount(1);
  // Red even while the mouse is still on it, where a free slot would be yellow.
  await expect(page.locator(".slot.refused")).toHaveCSS("background-color", "rgb(253, 227, 223)");
  await expect(page.locator(".booking.clash")).toHaveCount(1);
  await expect(bookings(page)).toHaveCount(1);
});

test("500 requests make one booking", async ({ page }) => {
  await open(page, "2026-12-05");
  await page.getByRole("button", { name: "Send 500 requests for one slot" }).click();
  await expect(page.locator("#explanation")).toContainText("the green one got the room");
  await expect(page.locator(".tally")).toHaveText("1booked499refused");
  await expect(page.locator(".dots .booked")).toHaveCount(1);
  await expect(page.locator(".dots .refused")).toHaveCount(499);
  await expect(bookings(page)).toHaveCount(1);
});

test("the same request sent 5 times makes one booking", async ({ page }) => {
  await open(page, "2026-12-06");
  await page.getByRole("button", { name: "Send the same request 5 times" }).click();
  await expect(page.locator(".tally")).toHaveText("5requests1booking made");
  await expect(page.locator("#explanation")).toContainText("5 of 5 answers were booking");
  await expect(bookings(page)).toHaveCount(1);
});

for (const [facility, date, start] of [
  ["Harbor Point Research", "2027-03-14", "2027-03-14T12:00:00.000Z"], // clocks went forward
  ["Harbor Point Research", "2027-11-07", "2027-11-07T13:00:00.000Z"], // clocks went back
  ["Diamond Head Panels", "2026-12-07", "2026-12-07T18:00:00.000Z"],
  ["Thameside Viewing", "2026-12-07", "2026-12-07T08:00:00.000Z"],
] as const) {
  test(`8 AM at ${facility} on ${date} is the right instant`, async ({ page }) => {
    await open(page, date, facility);
    // A different moderator for each test on the same day.
    await page.getByLabel("Book with").selectOption(facility.startsWith("D") ? "2" : "3");
    const response = page.waitForResponse((r) => r.url().endsWith("/bookings"));
    await slot(page, 1, "8:00 AM").click();
    expect(await (await response).json()).toMatchObject({ start });
    await expect(bookings(page)).toContainText("8:00 AM to 9:00 AM");
  });
}

test("shows bookings outside opening hours and does not offer past slots", async ({ page }) => {
  await page.request.post("/bookings", {
    data: {
      roomId: 1,
      moderatorId: 4,
      start: "2026-12-01T10:30:00Z", // 5:30 AM in New York
      end: "2026-12-01T11:15:00Z",
    },
  });
  await open(page, "2026-12-01");
  await expect(bookings(page)).toHaveText("4Moderator 45:30 AM to 6:15 AM");
  await page.clock.setFixedTime("2026-12-01T15:30:00Z"); // 10:30 AM in New York
  await page.getByLabel("Day", { exact: true }).fill("2026-12-02");
  await page.getByLabel("Day", { exact: true }).fill("2026-12-01");
  await expect(slot(page, 1, "10:00 AM")).toBeDisabled();
  await expect(slot(page, 1, "11:00 AM")).toBeEnabled();
});

test("says so when the app cannot be reached", async ({ page }) => {
  await open(page, "2026-12-08");
  await page.route("**/bookings", (route) => route.abort());
  await slot(page, 1, "9:00 AM").click();
  await expect(latest(page)).toContainText("Failed to fetch");
  await expect(page.locator("#verdict")).toHaveText("Something went wrong");
  await expect(page.locator("#facilities")).toBeEnabled();
});

test("ticks off each thing to try", async ({ page }) => {
  await open(page, "2026-12-09");
  await slot(page, 1, "8:00 AM").click();
  await expect(page.locator("#verdict")).toHaveText("✓ Booked");
  await slot(page, 2, "8:00 AM").click();
  await expect(page.locator("#verdict")).toHaveText("✕ Refused");
  await bookings(page).click();
  await page.getByRole("button", { name: "Try to book it again" }).click();
  await expect(page.locator("#steps .done")).toHaveCount(3);
  await bookings(page).click();
  await page.getByRole("button", { name: "Cancel booking" }).click();
  await expect(page.locator("#verdict")).toHaveText("✓ Canceled");
  await page.getByRole("button", { name: "Send the same request 5 times" }).click();
  await expect(page.locator("#steps .done")).toHaveCount(5);
  await page.getByRole("button", { name: "Send 500 requests for one slot" }).click();
  await expect(page.locator("#steps .done")).toHaveCount(6);
});

test("shows each city's clock and moves between days", async ({ page }) => {
  await open(page, "2026-12-31");
  await expect(page.locator(".facility", { hasText: "New York" })).toContainText("7:00 AM");
  await expect(page.locator(".facility", { hasText: "London" })).toContainText("12:00 PM");
  await page.getByRole("button", { name: "Next day" }).click();
  await expect(page.locator("#day-title")).toContainText("Friday, January 1, 2027");
  await page.getByRole("button", { name: "Previous day" }).click();
  await expect(page.locator("#day-title")).toContainText("Thursday, December 31, 2026");
});
