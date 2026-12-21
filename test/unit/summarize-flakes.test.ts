import { describe, expect, it } from "vitest";

interface Summary {
  runs: number;
  tests: number;
  flaky: { name: string; counts: Record<string, number> }[];
  alwaysFailing: string[];
}
type Run = [name: string, status: string][];
// eslint-disable-next-line @typescript-eslint/no-require-imports
const { readTests, summarize } = require("../../scripts/summarize-flakes.js") as {
  readTests: (report: unknown) => Run;
  summarize: (runs: Run[]) => Summary;
};

describe("summarize", () => {
  it("reports nothing when every run agrees", () => {
    const run: Run = [["a", "passed"]];
    expect(summarize([run, run])).toEqual({ runs: 2, tests: 1, flaky: [], alwaysFailing: [] });
  });

  it("finds a test whose result varies", () => {
    const { flaky } = summarize([[["a", "passed"]], [["a", "failed"]], [["a", "passed"]]]);
    expect(flaky).toEqual([{ name: "a", counts: { passed: 2, failed: 1 } }]);
  });

  it("counts a test missing from a crashed run as flaky", () => {
    expect(summarize([[["a", "passed"]], []]).flaky).toHaveLength(1);
  });

  it("separates tests that always fail from flaky ones", () => {
    const { flaky, alwaysFailing } = summarize([[["a", "failed"]], [["a", "failed"]]]);
    expect(flaky).toEqual([]);
    expect(alwaysFailing).toEqual(["a"]);
  });
});

describe("readTests", () => {
  it("reads Vitest reports", () => {
    const report = {
      testResults: [
        { name: "/x/a.test.ts", assertionResults: [{ fullName: "adds", status: "passed" }] },
      ],
    };
    expect(readTests(report)).toEqual([["a.test.ts > adds", "passed"]]);
  });

  it("reads nested Playwright reports", () => {
    const spec = { file: "b.spec.ts", title: "books", ok: false };
    const report = { suites: [{ specs: [], suites: [{ specs: [spec] }] }] };
    expect(readTests(report)).toEqual([["b.spec.ts > books", "failed"]]);
  });
});
