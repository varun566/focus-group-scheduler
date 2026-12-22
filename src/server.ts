import { shutdownTelemetry } from "./telemetry"; // must stay first, see telemetry.ts
import { buildApp } from "./app";
import { config } from "./config";
import { createDb, createPool } from "./db";
import { createLogger } from "./logger";

async function main() {
  const logger = createLogger();
  const pool = createPool();
  // Without a listener, losing an idle connection would crash the process.
  pool.on("error", (err) => logger.error({ err }, "idle database connection lost"));

  const app = buildApp(createDb(pool), logger, config.allowReset);
  await app.listen({ port: config.port, host: "0.0.0.0" });

  // ECS sends SIGTERM first. Finish the requests in flight, then exit.
  async function stop() {
    await app.close();
    await pool.end();
    await shutdownTelemetry();
  }
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => void stop());
}

void main();
