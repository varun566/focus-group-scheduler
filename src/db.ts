import { DatabaseError, Pool, type QueryResult, type QueryResultRow } from "pg";
import { config } from "./config";

/** The only database capability the app needs. Tests pass in a transaction. */
export interface Db {
  query<T extends QueryResultRow>(sql: string, params?: unknown[]): Promise<QueryResult<T>>;
}

export function createPool(connectionString = config.databaseUrl): Pool {
  return new Pool({
    connectionString,
    ssl: config.databaseSsl,
    max: config.poolMax,
    // Fail fast when the database is gone, instead of hanging every request.
    connectionTimeoutMillis: 5_000,
  });
}

/** SQLSTATE classes 08 (connection) and 57 (server shutting down) end the connection. */
function connectionIsUsable(e: unknown): boolean {
  return e instanceof DatabaseError && !/^(08|57)/.test(e.code ?? "08");
}

/**
 * pool.query() throws the connection away after any error, even a constraint
 * violation. Rejected bookings are routine here, so that would open a new
 * connection for every 409. This keeps connections that are still healthy.
 */
export function createDb(pool: Pool): Db {
  return {
    async query<T extends QueryResultRow>(sql: string, params?: unknown[]) {
      const client = await pool.connect();
      try {
        const result = await client.query<T>(sql, params);
        client.release();
        return result;
      } catch (e) {
        client.release(!connectionIsUsable(e));
        throw e;
      }
    },
  };
}
