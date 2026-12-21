import { describe, expect, it } from "vitest";
import { databaseUrl } from "../../src/config";

describe("databaseUrl", () => {
  it("prefers DATABASE_URL", () => {
    expect(databaseUrl({ DATABASE_URL: "postgres://x", PGHOST: "db" })).toBe("postgres://x");
  });

  it("builds a URL from its parts and escapes the password", () => {
    const env = { PGHOST: "db", PGUSER: "app", PGPASSWORD: "p@ss/w#rd:?", PGDATABASE: "scheduler" };
    const url = new URL(databaseUrl(env));
    expect(decodeURIComponent(url.password)).toBe(env.PGPASSWORD);
    expect([url.hostname, url.username, url.pathname]).toEqual(["db", "app", "/scheduler"]);
  });

  it("falls back to the local Docker database", () => {
    expect(databaseUrl({})).toContain("localhost:5433");
  });
});
