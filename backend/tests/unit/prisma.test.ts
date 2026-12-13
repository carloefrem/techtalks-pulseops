import { parse } from "pg-connection-string";
import { describe, expect, it } from "vitest";
import { withUtcSession } from "../../src/db/prisma.js";

// What node-postgres will really send as startup options (PULSE-127).
const startupOptions = (url: string) => parse(url).options;

describe("withUtcSession (PULSE-127)", () => {
  it("adds -c TimeZone=UTC to a plain URL", () => {
    expect(startupOptions(withUtcSession("postgresql://u:p@localhost:5432/pulseops_dev"))).toBe("-c TimeZone=UTC");
  });

  it("keeps existing options and puts UTC last, so it wins over a TimeZone set earlier", () => {
    const url = withUtcSession("postgresql://u:p@localhost:5432/db?options=-c%20TimeZone%3DAsia%2FBeirut");
    expect(startupOptions(url)).toBe("-c TimeZone=Asia/Beirut -c TimeZone=UTC");
  });

  it("keeps the user, password, host, port, database and other parameters", () => {
    const parsed = parse(withUtcSession("postgresql://me:p%40ss%2Fw@db.example.com:6543/pulse?sslmode=require"));
    expect(parsed).toMatchObject({
      user: "me",
      password: "p@ss/w",
      host: "db.example.com",
      port: "6543",
      database: "pulse",
      sslmode: "require",
    });
  });
});
