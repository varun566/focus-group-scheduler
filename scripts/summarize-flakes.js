// Compares every test across repeated runs. Exits with 1 if any result varies.
// Usage: node scripts/summarize-flakes.js results/raw/ [expected runs per suite]
const { readdirSync, readFileSync, writeFileSync } = require("node:fs");
const { basename, join } = require("node:path");

/** Turns a Vitest or Playwright JSON report into [test name, status] pairs. */
function readTests(report) {
  if (report.testResults) {
    return report.testResults.flatMap((file) =>
      file.assertionResults.map((t) => [`${basename(file.name)} > ${t.fullName}`, t.status]),
    );
  }
  const walk = (suite) => [
    ...(suite.specs ?? []).map((s) => [`${s.file} > ${s.title}`, s.ok ? "passed" : "failed"]),
    ...(suite.suites ?? []).flatMap(walk),
  ];
  return (report.suites ?? []).flatMap(walk);
}

/** runs: one array of [name, status] pairs for each run of the same suite. */
function summarize(runs) {
  const names = new Set(runs.flat().map(([name]) => name));
  const flaky = [];
  const alwaysFailing = [];
  for (const name of names) {
    // A test that is absent from a run, for example after a crash, also varies.
    const statuses = runs.map((run) => run.find(([n]) => n === name)?.[1] ?? "missing");
    const counts = {};
    for (const s of statuses) counts[s] = (counts[s] ?? 0) + 1;
    if (Object.keys(counts).length > 1) flaky.push({ name, counts });
    else if (statuses[0] === "failed") alwaysFailing.push(name);
  }
  return { runs: runs.length, tests: names.size, flaky, alwaysFailing };
}

function readRun(path) {
  try {
    return readTests(JSON.parse(readFileSync(path, "utf8")));
  } catch {
    return []; // the run crashed before it wrote a report
  }
}

function main() {
  const [dir, expected = "50"] = process.argv.slice(2);
  const files = readdirSync(dir);
  const load = (prefix) =>
    files
      .filter((f) => f.startsWith(prefix) && f.endsWith(".json"))
      .map((f) => readRun(join(dir, f)));
  const suites = { vitest: summarize(load("run-")), playwright: summarize(load("pw-run-")) };

  let ok = true;
  for (const [suite, s] of Object.entries(suites)) {
    s.flakyRatePercent = s.tests ? (100 * s.flaky.length) / s.tests : null;
    console.log(`${suite}: ${s.runs} runs, ${s.tests} tests, ${s.flaky.length} flaky`);
    for (const f of s.flaky) console.log(`  FLAKY ${f.name} ${JSON.stringify(f.counts)}`);
    for (const name of s.alwaysFailing) console.log(`  ALWAYS FAILS ${name}`);
    // Too few runs or no tests must not look like a perfect score.
    if (s.runs < Number(expected) || s.tests === 0) {
      console.log(`  INCOMPLETE expected ${expected} runs with tests`);
      ok = false;
    }
    if (s.flaky.length || s.alwaysFailing.length) ok = false;
  }
  const summary = { measuredAt: new Date().toISOString(), ok, suites };
  writeFileSync(join(dir, "..", "flakes.json"), JSON.stringify(summary, null, 2) + "\n");
  process.exitCode = ok ? 0 : 1;
}

module.exports = { readTests, summarize };
if (require.main === module) main();
