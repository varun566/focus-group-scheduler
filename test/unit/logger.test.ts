import { trace } from "@opentelemetry/api";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createLogger } from "../../src/logger";

function logLine(): Record<string, unknown> {
  const lines: string[] = [];
  const logger = createLogger({ write: (line) => lines.push(line) });
  logger.level = "info";
  logger.info("hello");
  return JSON.parse(lines[0]!) as Record<string, unknown>;
}

describe("createLogger", () => {
  afterEach(() => vi.restoreAllMocks());

  it("adds the ids of the active span", () => {
    const context = { traceId: "a".repeat(32), spanId: "b".repeat(16), traceFlags: 1 };
    vi.spyOn(trace, "getActiveSpan").mockReturnValue(trace.wrapSpanContext(context));
    expect(logLine()).toMatchObject({
      msg: "hello",
      trace_id: context.traceId,
      span_id: context.spanId,
    });
  });

  it("logs normally outside a request", () => {
    const line = logLine();
    expect(line.msg).toBe("hello");
    expect(line).not.toHaveProperty("trace_id");
  });
});
