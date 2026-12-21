const DATE_AND_TIME = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
} as const;

function parts(instant: Date, timeZone: string): Record<string, string> {
  const format = new Intl.DateTimeFormat("en-US", {
    ...DATE_AND_TIME,
    timeZone,
    timeZoneName: "longOffset",
  });
  return Object.fromEntries(format.formatToParts(instant).map((p) => [p.type, p.value]));
}

/** Formats an instant in a facility's time zone, e.g. 2026-12-01T09:00:00-05:00. */
export function toFacilityTime(instant: Date, timeZone: string): string {
  const p = parts(instant, timeZone);
  // longOffset gives "GMT-05:00", or only "GMT" when the offset is zero.
  const offset = p.timeZoneName?.replace("GMT", "") || "+00:00";
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}${offset}`;
}

/** The calendar date at the facility, e.g. 2026-12-01. */
export function facilityDate(instant: Date, timeZone: string): string {
  return toFacilityTime(instant, timeZone).slice(0, 10);
}
