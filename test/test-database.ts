import { Pool } from "pg";
import { config } from "../src/config";
import { migrate } from "../src/migrate";
import { seed } from "../src/seed";

export function urlFor(name: string): string {
  const url = new URL(config.databaseUrl);
  url.pathname = `/${name}`;
  return url.toString();
}

async function runAsAdmin(sql: string): Promise<void> {
  const admin = new Pool({ connectionString: config.databaseUrl, max: 1 });
  try {
    await admin.query(sql);
  } finally {
    await admin.end();
  }
}

export async function createEmptyDatabase(name: string): Promise<string> {
  await dropTestDatabase(name);
  await runAsAdmin(`CREATE DATABASE ${name}`);
  return urlFor(name);
}

/** Creates a fresh, migrated and seeded database and returns its URL. */
export async function createTestDatabase(name: string): Promise<string> {
  await createEmptyDatabase(name);
  const pool = new Pool({ connectionString: urlFor(name) });
  try {
    await migrate(pool);
    await seed(pool);
  } finally {
    await pool.end();
  }
  return urlFor(name);
}

export async function dropTestDatabase(name: string): Promise<void> {
  await runAsAdmin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
}
