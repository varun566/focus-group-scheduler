import { describe, expect, it } from "vitest";
import { facilityDate, toFacilityTime } from "../../src/time";

describe("toFacilityTime", () => {
  it.each([
    ["America/New_York", "2026-12-01T07:00:00-05:00"],
    ["America/Phoenix", "2026-12-01T05:00:00-07:00"],
    ["Pacific/Honolulu", "2026-12-01T02:00:00-10:00"],
    ["Europe/London", "2026-12-01T12:00:00+00:00"],
  ])("shows the same instant in %s", (tz, expected) => {
    expect(toFacilityTime(new Date("2026-12-01T12:00:00Z"), tz)).toBe(expected);
  });

  it("jumps from 01:59 to 03:00 when daylight saving time starts", () => {
    const tz = "America/New_York";
    expect(toFacilityTime(new Date("2026-03-08T06:59:00Z"), tz)).toBe("2026-03-08T01:59:00-05:00");
    expect(toFacilityTime(new Date("2026-03-08T07:00:00Z"), tz)).toBe("2026-03-08T03:00:00-04:00");
  });

  it("tells the two 01:30s apart by offset when daylight saving time ends", () => {
    const tz = "America/New_York";
    expect(toFacilityTime(new Date("2026-11-01T05:30:00Z"), tz)).toBe("2026-11-01T01:30:00-04:00");
    expect(toFacilityTime(new Date("2026-11-01T06:30:00Z"), tz)).toBe("2026-11-01T01:30:00-05:00");
  });

  it("writes midnight as 00, not 24", () => {
    expect(toFacilityTime(new Date("2026-12-01T05:00:00Z"), "America/New_York")).toBe(
      "2026-12-01T00:00:00-05:00",
    );
  });
});

describe("facilityDate", () => {
  it("can be the day before the UTC date", () => {
    expect(facilityDate(new Date("2026-12-01T03:00:00Z"), "Pacific/Honolulu")).toBe("2026-11-30");
  });
});
