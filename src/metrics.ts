import { metrics } from "@opentelemetry/api";

const meter = metrics.getMeter("focus-group-scheduler");

/** Drives the booking failure alarm. Does nothing until telemetry.ts starts the SDK. */
export const bookingFailures = meter.createCounter("booking_failures", {
  description: "Bookings that were not created, by reason",
});
