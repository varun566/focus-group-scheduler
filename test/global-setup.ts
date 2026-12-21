import type { TestProject } from "vitest/node" with { "resolution-mode": "import" };
import { createTestDatabase, dropTestDatabase } from "./test-database";

declare module "vitest" {
  export interface ProvidedContext {
    databaseUrl: string;
  }
}

// The process id keeps parallel runs of the suite in separate databases.
export default async function setup(project: TestProject) {
  const name = `scheduler_test_${process.pid}`;
  project.provide("databaseUrl", await createTestDatabase(name));
  return () => dropTestDatabase(name);
}
