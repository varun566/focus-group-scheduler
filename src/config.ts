export const config = {
  databaseUrl:
    process.env.DATABASE_URL ?? "postgres://scheduler:scheduler@localhost:5433/scheduler",
  // RDS requires TLS. The image trusts the RDS CA through NODE_EXTRA_CA_CERTS.
  databaseSsl: process.env.DATABASE_SSL === "true",
  poolMax: Number(process.env.DB_POOL_MAX ?? 20),
  port: Number(process.env.PORT ?? 3000),
  logLevel: process.env.LOG_LEVEL ?? "info",
};
