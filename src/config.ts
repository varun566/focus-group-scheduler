type Env = Record<string, string | undefined>;

/** ECS passes the parts separately, because only the password is a secret. */
export function databaseUrl(env: Env): string {
  if (env.DATABASE_URL) return env.DATABASE_URL;
  if (env.PGHOST) {
    // Generated passwords can contain characters that have a meaning in a URL.
    const login = `${encodeURIComponent(env.PGUSER ?? "")}:${encodeURIComponent(env.PGPASSWORD ?? "")}`;
    return `postgres://${login}@${env.PGHOST}:${env.PGPORT ?? 5432}/${env.PGDATABASE}`;
  }
  return "postgres://scheduler:scheduler@localhost:5433/scheduler"; // docker-compose.yml
}

export const config = {
  databaseUrl: databaseUrl(process.env),
  // RDS requires TLS. The image trusts the RDS CA through NODE_EXTRA_CA_CERTS.
  databaseSsl: process.env.DATABASE_SSL === "true",
  poolMax: Number(process.env.DB_POOL_MAX ?? 20),
  port: Number(process.env.PORT ?? 3000),
  // Lets anyone delete every booking, so only the local Docker stack turns it on.
  allowReset: process.env.ALLOW_RESET === "true",
  logLevel: process.env.LOG_LEVEL ?? "info",
};
