/**
 * Vitest globalSetup: runs once before ANY test file (docs/backend/README.md section 5).
 * If this run can reach a database (TEST_DATABASE_URL is set), the guard must pass first,
 * so a test file that forgets to call the guard is still protected.
 * Without TEST_DATABASE_URL the database tests skip themselves, and unit tests run as before.
 */
import { assertSafeTestDatabase } from "./guard.js";

export function guardTestRun(env: NodeJS.ProcessEnv): void {
  if (env.TEST_DATABASE_URL) assertSafeTestDatabase(env);
}

// Vitest calls this with its own context object, so read process.env here.
export default function setup(): void {
  guardTestRun(process.env);
}
