import pino from "pino";
import { buildApp } from "./app";
import { config } from "./config";
import { createDb, createPool } from "./db";

async function main() {
  const logger = pino({ level: config.logLevel });
  const pool = createPool();
  // Without a listener, losing an idle connection would crash the process.
  pool.on("error", (err) => logger.error({ err }, "idle database connection lost"));

  const app = buildApp(createDb(pool), logger);
  await app.listen({ port: config.port, host: "0.0.0.0" });

  // ECS sends SIGTERM first. Finish the requests in flight, then exit.
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    process.once(signal, () => void app.close().then(() => pool.end()));
  }
}

void main();
