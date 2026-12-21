import { dropTestDatabase } from "../test-database";

export default async function teardown() {
  await dropTestDatabase(`scheduler_api_${process.env.API_TEST_PORT ?? 3110}`);
}
