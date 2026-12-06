import { describe, expect, it } from "vitest";
import { parse as parseConnectionString } from "pg-connection-string";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";
import { guardTestRun } from "../setup/globalSetup.js";

/**
 * Incident Detectives experiment (GitLab 2017: "the command ran on the wrong database").
 * The guard reads the URL one way; node-postgres (used by @prisma/adapter-pg) reads it another way.
 * These tests describe what the guard SHOULD do. They fail on the current guard and pass after the fix.
 */
const DEV = "postgresql://me:pw@localhost:5432/pulseops_dev";

describe("test-database guard: URLs that hide the real target", () => {
  it("node-postgres really does let ?host= and ?port= override the URL (why this matters)", () => {
    const cfg = parseConnectionString("postgresql://me:pw@localhost:5432/pulseops_test?host=db.prod.example.com&port=6543");
    expect(cfg.host).toBe("db.prod.example.com");
    expect(cfg.port).toBe("6543");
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

  it("sees that localhost and 127.0.0.1 are the same database", () => {
    expect(() =>
      assertSafeTestDatabase({
        TEST_DATABASE_URL: "postgresql://me:pw@127.0.0.1:5432/pulseops_test",
        DATABASE_URL: "postgresql://me:pw@localhost:5432/pulseops_test",
      }),
    ).toThrow(/same database/);
  });
});

describe("second safety net: ask the server where we really are", () => {
  const URL_5432 = "postgresql://me:pw@localhost:5432/pulseops_test";
  it("passes for the local server on the expected port", () => {
    expect(() => assertConnectedToTestDatabase(URL_5432, "pulseops_test", { address: "127.0.0.1", port: 5432 })).not.toThrow();
  });
  it("fails when the server answers from another port", () => {
    expect(() => assertConnectedToTestDatabase(URL_5432, "pulseops_test", { address: "127.0.0.1", port: 5433 })).toThrow(/port 5433/);
  });
  it("fails when the server is not on this computer", () => {
    expect(() => assertConnectedToTestDatabase(URL_5432, "pulseops_test", { address: "10.0.4.17", port: 5432 })).toThrow(/not this computer/);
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
