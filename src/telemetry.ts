import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPMetricExporter } from "@opentelemetry/exporter-metrics-otlp-http";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { PeriodicExportingMetricReader } from "@opentelemetry/sdk-metrics";
import { NodeSDK } from "@opentelemetry/sdk-node";

// server.ts must import this file first. The instrumentation patches http, pg and
// pino as they load, so anything loaded earlier is not traced.
//
// Endpoint, service name and log export come from the standard OTEL_* variables.
const enabled = Boolean(process.env.OTEL_EXPORTER_OTLP_ENDPOINT);

const sdk = new NodeSDK({
  traceExporter: new OTLPTraceExporter(),
  metricReaders: [
    new PeriodicExportingMetricReader({
      exporter: new OTLPMetricExporter(),
      exportIntervalMillis: Number(process.env.OTEL_METRIC_EXPORT_INTERVAL ?? 60_000),
    }),
  ],
  instrumentations: [
    getNodeAutoInstrumentations({
      // One span per file read or DNS lookup hides the spans that matter.
      "@opentelemetry/instrumentation-fs": { enabled: false },
      "@opentelemetry/instrumentation-dns": { enabled: false },
      "@opentelemetry/instrumentation-net": { enabled: false },
      // logger.ts adds trace_id itself, so it is there without this package too.
      "@opentelemetry/instrumentation-pino": { disableLogCorrelation: true },
    }),
  ],
});

if (enabled) sdk.start();

/** Sends whatever is still buffered. Call this before the process exits. */
export async function shutdownTelemetry(): Promise<void> {
  if (enabled) await sdk.shutdown();
}
