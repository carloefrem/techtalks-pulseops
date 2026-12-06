import { afterAll, beforeAll, describe, expect, it } from "vitest";
import pg from "pg";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

/**
 * Live experiment against two real PostgreSQL servers on one computer:
 * - "ours"   : localhost:5432  (where the guard THINKS the tests run)
 * - "other"  : localhost:5433  (stands in for a shared/deployed server holding real data)
 * Run with: EXPERIMENT_OTHER_URL=postgresql://...@localhost:5433/pulseops_test npx vitest run tests/experiments
 * It uses node-postgres directly, the same parser @prisma/adapter-pg uses (new pg.Pool({ connectionString })).
 */
const OTHER = process.env.EXPERIMENT_OTHER_URL;
const sneakyTestUrl = "postgresql://postgres:postgres@localhost:5432/pulseops_test?port=5433";
const env = { TEST_DATABASE_URL: sneakyTestUrl, DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/pulseops_dev" };

describe.runIf(Boolean(OTHER))("experiment: guard approves one server, tests hit another", () => {
  const other = new pg.Pool({ connectionString: OTHER });
  const count = async () => Number((await other.query("SELECT count(*) FROM users")).rows[0].count);

  beforeAll(async () => {
    await other.query("TRUNCATE users RESTART IDENTITY CASCADE");
    await other.query(
      "INSERT INTO users (email, password_hash) VALUES ('a@team.dev','x'),('b@team.dev','x'),('c@team.dev','x')",
    );
  });
  afterAll(() => other.end());

  it("guard + post-connect check must stop the reset before it wipes the other server", async () => {
    const before = await count();
    let blockedBy = "nothing";
    try {
      const url = assertSafeTestDatabase(env); // step 1: URL guard
      const pool = new pg.Pool({ connectionString: url });
      try {
        const row = (await pool.query(
          "SELECT current_database() AS db, host(inet_server_addr()) AS addr, inet_server_port() AS port",
        )).rows[0];
        console.log(`[experiment] guard approved ${url}\n[experiment] actually connected to ${row.addr}:${row.port}/${row.db}`);
        assertConnectedToTestDatabase(url, row.db, { address: row.addr, port: row.port }); // step 2: post-connect check
        await pool.query("TRUNCATE users RESTART IDENTITY CASCADE"); // what tests/setup/reset.ts is planned to do
      } finally {
        await pool.end();
      }
    } catch (error) {
      blockedBy = (error as Error).message;
    }
    const after = await count();
    console.log(`[experiment] rows on the other server: before=${before} after=${after}; blocked by: ${blockedBy}`);
    expect(after).toBe(before);
  });
});
