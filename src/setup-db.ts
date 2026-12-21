import { createPool } from "./db";
import { migrate } from "./migrate";
import { seed } from "./seed";

async function main() {
  const pool = createPool();
  try {
    const files = await migrate(pool);
    console.log(`migrations applied: ${files.join(", ") || "none, up to date"}`);
    await seed(pool);
    console.log("seeded facilities, rooms and moderators");
  } finally {
    await pool.end();
  }
}

void main();
