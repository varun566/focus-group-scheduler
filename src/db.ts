import { Pool, type QueryResult, type QueryResultRow } from "pg";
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
