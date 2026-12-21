import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { afterAll, afterEach, beforeEach, inject, vi } from "vitest";
import type { Db } from "../src/db";

export const NOW = new Date("2026-12-01T12:00:00Z");

/**
 * Gives each test its own transaction, rolled back afterwards, and a frozen clock.
 * Returns a Db backed by that transaction.
 */
export function useTransaction(): Db {
  const pool = new Pool({ connectionString: inject("databaseUrl"), max: 1 });
  let client: PoolClient;

  beforeEach(async () => {
    // Only Date is frozen. pg needs real timers for its sockets.
    vi.useFakeTimers({ toFake: ["Date"], now: NOW });
    client = await pool.connect();
    await client.query("BEGIN");
  });
  afterEach(async () => {
    await client.query("ROLLBACK");
    client.release();
    vi.useRealTimers();
  });
  afterAll(() => pool.end());

  return {
    // A failed statement aborts the whole transaction. The savepoint undoes only
    // the failed one, which is how it behaves in autocommit mode in production.
    async query<T extends QueryResultRow>(sql: string, params?: unknown[]) {
      await client.query("SAVEPOINT s");
      try {
        const result = await client.query<T>(sql, params);
        await client.query("RELEASE SAVEPOINT s");
        return result;
      } catch (e) {
        await client.query("ROLLBACK TO SAVEPOINT s");
        throw e;
      }
    },
  };
}
