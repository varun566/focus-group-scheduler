import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/unit/**/*.test.ts", "test/integration/**/*.test.ts"],
    env: { TZ: "UTC", LOG_LEVEL: "silent" },
    globalSetup: "test/global-setup.ts",
    // Tests in different files share one database. Running files one at a time
    // means an open transaction can never block another test.
    fileParallelism: false,
    coverage: {
      provider: "v8",
      include: ["src/**/*.ts"],
      // Entry points that only wire things together; the Playwright suite runs them.
      exclude: ["src/server.ts", "src/telemetry.ts", "src/setup-db.ts"],
      reporter: ["text", "json-summary"],
      thresholds: { lines: 80, functions: 80, branches: 80, statements: 80 },
    },
  },
});
