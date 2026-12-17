import { describe, expect, it } from "vitest";
import pg from "pg";
import { assertSafeTestDatabase } from "../setup/guard.js";
import { guardTestRun } from "../setup/globalSetup.js";

/**
 * Incident Detectives experiment (GitLab 2017: "the command ran on the wrong database").
 * The guard reads the URL one way; node-postgres (used by @prisma/adapter-pg) reads it another way.
 * These tests describe what the guard SHOULD do. They fail on the current guard and pass after the fix.
 */
const DEV = "postgresql://me:pw@localhost:5432/pulseops_dev";

describe("test-database guard: URLs that hide the real target", () => {
  it("node-postgres really does let ?host= and ?port= override the URL (why this matters)", () => {
    // Builds the client only (no connection), the same way @prisma/adapter-pg does.
    const client = new pg.Client({
      connectionString: "postgresql://me:pw@localhost:5432/pulseops_test?host=db.prod.example.com&port=6543",
    });
    expect(client.host).toBe("db.prod.example.com");
    expect(client.port).toBe(6543);
  });

  it("rejects ?host= that sends the connection to a remote server", () => {
    expect(() =>
      assertSafeTestDatabase({
        TEST_DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_test?host=db.prod.example.com",
        DATABASE_URL: DEV,
      }),
    ).toThrow();
  });

  it("rejects ?port= that sends the connection to a different server", () => {
    expect(() =>
      assertSafeTestDatabase({
        TEST_DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_test?port=5433",
        DATABASE_URL: DEV,
      }),
    ).toThrow();
  });

  it("rejects the libpq-only overrides too (psql in CI reads the same URL)", () => {
    for (const param of ["hostaddr=10.0.0.5", "dbname=pulseops_dev", "service=prod"]) {
      expect(() =>
        assertSafeTestDatabase({ TEST_DATABASE_URL: `postgresql://me:pw@localhost:5432/pulseops_test?${param}`, DATABASE_URL: DEV }),
      ).toThrow(/must not use/);
    }
  });

  it("still accepts harmless parameters such as ?sslmode=disable", () => {
    const url = "postgresql://me:pw@localhost:5432/pulseops_test?sslmode=disable";
    expect(assertSafeTestDatabase({ TEST_DATABASE_URL: url, DATABASE_URL: DEV })).toBe(url);
  });

  it("sees that localhost and 127.0.0.1 are the same database", () => {
    expect(() =>
      assertSafeTestDatabase({
        TEST_DATABASE_URL: "postgresql://me:pw@127.0.0.1:5432/pulseops_test",
        DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_test",
      }),
    ).toThrow(/same database/);
  });
});

describe("test-database guard: a URL with no port, or PG* variables in the shell (PULSE-128)", () => {
  it("node-postgres really does fall back to PGPORT when the URL has no port (why this matters)", () => {
    const before = process.env.PGPORT;
    process.env.PGPORT = "5433";
    try {
      const client = new pg.Client({ connectionString: "postgresql://me:pw@localhost/pulseops_test" });
      expect(client.port).toBe(5433);
    } finally {
      if (before === undefined) delete process.env.PGPORT;
      else process.env.PGPORT = before;
    }
  });

  it("rejects a TEST_DATABASE_URL with no explicit port", () => {
    expect(() =>
      assertSafeTestDatabase({ TEST_DATABASE_URL: "postgresql://me:pw@localhost/pulseops_test", DATABASE_URL: DEV }),
    ).toThrow(/must include a port/);
  });

  it("refuses to run while a PG* connection variable is set, and names it", () => {
    for (const name of ["PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSERVICE"]) {
      expect(() =>
        assertSafeTestDatabase({
          TEST_DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_test",
          DATABASE_URL: DEV,
          [name]: "x",
        }),
      ).toThrow(new RegExp(`Unset ${name}`));
    }
  });

  it("still accepts an explicit port when no PG* variable is set", () => {
    const url = "postgresql://me:pw@localhost:5433/pulseops_test";
    expect(assertSafeTestDatabase({ TEST_DATABASE_URL: url, DATABASE_URL: DEV, PGPASSWORD: "harmless" })).toBe(url);
  });
});

describe("globalSetup runs the guard before every test run", () => {
  it("does nothing when no test database is configured (unit tests only)", () => {
    expect(() => guardTestRun({})).not.toThrow();
  });
  it("stops the whole run when TEST_DATABASE_URL is unsafe", () => {
    expect(() => guardTestRun({ TEST_DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_dev" })).toThrow(/_test/);
  });
});
