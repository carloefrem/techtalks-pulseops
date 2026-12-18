import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { loadEnv } from "../../src/config/env.js";

const valid = {
  FRONTEND_ORIGIN: "http://localhost:5173",
  DATABASE_URL: "postgresql://user:pass@localhost:5432/pulseops_dev",
  JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
};

describe("loadEnv", () => {
  it("applies defaults for NODE_ENV and PORT", () => {
    const env = loadEnv(valid);
    expect(env.NODE_ENV).toBe("development");
    expect(env.PORT).toBe(3001);
  });

  it("reads PORT as a number", () => {
    expect(loadEnv({ ...valid, PORT: "4000" }).PORT).toBe(4000);
  });

  it("fails clearly when FRONTEND_ORIGIN is missing", () => {
    expect(() => loadEnv({ DATABASE_URL: valid.DATABASE_URL })).toThrow(/FRONTEND_ORIGIN/);
  });

  it("rejects a DATABASE_URL that is not PostgreSQL", () => {
    expect(() => loadEnv({ ...valid, DATABASE_URL: "mysql://x" })).toThrow(/DATABASE_URL/);
  });

  it("fails clearly when JWT_SECRET is missing or too short", () => {
    const { JWT_SECRET: _omit, ...withoutSecret } = valid;
    expect(() => loadEnv(withoutSecret)).toThrow(/JWT_SECRET/);
    expect(() => loadEnv({ ...valid, JWT_SECRET: "short" })).toThrow(/JWT_SECRET/);
  });

  it("rejects the .env.example placeholder JWT_SECRET in every environment", () => {
    const placeholder = readFileSync(new URL("../../.env.example", import.meta.url), "utf8").match(
      /^JWT_SECRET="?([^"\n]+)"?$/m,
    )?.[1];
    expect(placeholder).toBeDefined();
    for (const NODE_ENV of ["development", "test", "production"]) {
      expect(() => loadEnv({ ...valid, NODE_ENV, JWT_SECRET: placeholder })).toThrow(/placeholder/);
    }
    // Case and surrounding spaces don't get around it.
    expect(() => loadEnv({ ...valid, JWT_SECRET: "  REPLACE-WITH-something-long-enough-to-pass-32" })).toThrow(/placeholder/);
  });

  it("defaults TRUST_PROXY to 0 and reads it as a number", () => {
    expect(loadEnv(valid).TRUST_PROXY).toBe(0);
    expect(loadEnv({ ...valid, TRUST_PROXY: "1" }).TRUST_PROXY).toBe(1);
    expect(() => loadEnv({ ...valid, TRUST_PROXY: "-1" })).toThrow(/TRUST_PROXY/);
  });

  it("keeps the in-process scheduler off unless RUN_SCHEDULER_IN_API is exactly true", () => {
    expect(loadEnv(valid).RUN_SCHEDULER_IN_API).toBe(false);
    expect(loadEnv({ ...valid, RUN_SCHEDULER_IN_API: "" }).RUN_SCHEDULER_IN_API).toBe(false);
    expect(loadEnv({ ...valid, RUN_SCHEDULER_IN_API: "false" }).RUN_SCHEDULER_IN_API).toBe(false);
    expect(loadEnv({ ...valid, RUN_SCHEDULER_IN_API: "true" }).RUN_SCHEDULER_IN_API).toBe(true);
    // A typo stops the API instead of silently leaving scheduled checks off.
    expect(() => loadEnv({ ...valid, RUN_SCHEDULER_IN_API: "ture" })).toThrow(/RUN_SCHEDULER_IN_API/);
  });

  it("rejects an invalid PORT", () => {
    expect(() => loadEnv({ ...valid, PORT: "abc" })).toThrow(/PORT/);
  });
});
