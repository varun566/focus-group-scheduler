import { trace } from "@opentelemetry/api";
import pino, { type DestinationStream } from "pino";
import { config } from "./config";

/** Adds the current trace to every line, so a log line leads straight to its trace. */
function traceFields() {
  const span = trace.getActiveSpan()?.spanContext();
  return span ? { trace_id: span.traceId, span_id: span.spanId } : {};
}

export function createLogger(destination?: DestinationStream) {
  return pino({ level: config.logLevel, mixin: traceFields }, destination);
}
