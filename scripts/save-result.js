// Writes results/<name>.json from one or more JSON objects given as arguments.
const { writeFileSync } = require("node:fs");
const os = require("node:os");

const [name, ...parts] = process.argv.slice(2);
const environment = `local Docker stack on ${os.cpus()[0].model}, not AWS`;
const result = Object.assign(
  { measuredAt: new Date().toISOString(), environment },
  ...parts.map((p) => JSON.parse(p)),
);
writeFileSync(`results/${name}.json`, JSON.stringify(result, null, 2) + "\n");
console.log(JSON.stringify(result, null, 2));
