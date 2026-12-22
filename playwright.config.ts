import { defineConfig } from "@playwright/test";
import { urlFor } from "./test/test-database";

// The flake loop runs several copies at once, each with its own port and database.
const port = Number(process.env.API_TEST_PORT ?? 3110);
const database = `scheduler_api_${port}`; // teardown.ts drops it

export default defineConfig({
  // The page tests need a browser: npx playwright install chromium
  projects: [
    { name: "api", testDir: "test/api" },
    { name: "ui", testDir: "test/ui", testIgnore: "reset.spec.ts" },
    // Clears every booking, so it has to wait until the other page tests are done.
    { name: "ui-reset", testDir: "test/ui", testMatch: "reset.spec.ts", dependencies: ["ui"] },
  ],
  globalTeardown: "./test/api/teardown.ts",
  fullyParallel: true,
  // A retry would hide exactly the flakiness this project measures.
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  reporter: "list",
  use: { baseURL: `http://localhost:${port}`, actionTimeout: 5_000 },
  webServer: {
    command:
      `node --import tsx test/api/create-database.ts ${database} && ` +
      `DATABASE_URL=${urlFor(database)} exec node --import tsx src/server.ts`,
    url: `http://localhost:${port}/readyz`,
    env: { PORT: String(port), TZ: "UTC", LOG_LEVEL: "warn", ALLOW_RESET: "true" },
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5_000 },
  },
});
