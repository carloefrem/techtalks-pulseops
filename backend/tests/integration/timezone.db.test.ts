import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { checkDatabase } from "../../src/db/checkDatabase.js";
import { createPrisma } from "../../src/db/prisma.js";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

// PULSE-127: timestamps must not shift when PostgreSQL's TimeZone is not UTC.
// Runs only with TEST_DATABASE_URL set (npm run test:db), behind the same guard as database.test.ts.
const enabled = Boolean(process.env.TEST_DATABASE_URL);

/**
 * The test URL asks for an Asia/Beirut session (UTC+2, no daylight saving time since 2022), like a laptop's
 * local PostgreSQL 18.7 set to Beirut. createPrisma must still give every connection a UTC session.
 * Without the fix, `DEFAULT now()` values come back 2 hours late and app-written dates are stored 2 hours early.
 */
function withBeirutSession(url: string): string {
  const parsed = new URL(url);
  parsed.searchParams.set("options", "-c TimeZone=Asia/Beirut");
  return parsed.toString();
}

/** Database clock and Node clock run on the same machine in CI and locally; allow a little slack. */
const SLACK_MS = 60_000;

describe.runIf(enabled)("UTC sessions on a non-UTC server (PULSE-127)", () => {
  let prisma: ReturnType<typeof createPrisma>;
  const email = `tz-${Date.now()}@example.com`;

  beforeAll(async () => {
    const url = assertSafeTestDatabase(process.env);
    prisma = createPrisma(withBeirutSession(url));
    const check = await checkDatabase(prisma);
    if (!check.ok) throw new Error(`Database check failed: ${check.error}`);
    assertConnectedToTestDatabase(url, check.database);
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email } }); // cascades to the monitor
      await prisma.$disconnect();
    }
  });

  it("runs the session in UTC even when the connection asks for another time zone", async () => {
    const [row] = await prisma.$queryRaw<{ TimeZone: string }[]>`SHOW TimeZone`;
    expect(row.TimeZone).toBe("UTC");
  });

  it("reads a DEFAULT now() timestamp back as the right instant", async () => {
    // Insert with raw SQL so PostgreSQL's own DEFAULT now() fills created_at. With prisma.user.create,
    // Prisma sends createdAt itself and the write and read shifts cancel out, so the test would pass without the fix.
    const before = Date.now();
    const [inserted] = await prisma.$queryRaw<{ id: bigint }[]>`
      INSERT INTO users (email, password_hash) VALUES (${email}, '$2b$04$hash') RETURNING id`;
    const after = Date.now();
    const user = await prisma.user.findUniqueOrThrow({ where: { id: inserted.id } });
    expect(user.createdAt.getTime()).toBeGreaterThanOrEqual(before - SLACK_MS);
    expect(user.createdAt.getTime()).toBeLessThanOrEqual(after + SLACK_MS);
  });

  it("stores an app-written Date as the same instant and reads it back unchanged", async () => {
    const user = await prisma.user.findFirstOrThrow({ where: { email } });
    const lastCheckedAt = new Date("2026-12-13T10:00:00.000Z");
    const monitor = await prisma.monitor.create({
      data: {
        userId: user.id,
        name: "Timezone check",
        url: "https://example.com/health",
        urlNormalized: "https://example.com/health",
        lastCheckedAt,
      },
    });

    // Round trip through Prisma.
    expect(monitor.lastCheckedAt?.toISOString()).toBe(lastCheckedAt.toISOString());
    // The instant PostgreSQL really stored, read as a number so no timestamp parsing is involved.
    const [stored] = await prisma.$queryRaw<{ epoch_ms: number }[]>`
      SELECT (extract(epoch FROM last_checked_at) * 1000)::float8 AS epoch_ms FROM monitors WHERE id = ${monitor.id}`;
    expect(stored.epoch_ms).toBe(lastCheckedAt.getTime());
  });

  it("puts now() in raw SQL and app-written dates on the same clock", async () => {
    // e.g. GREATEST(now(), recovered_at) in incident resolve (PR #27) and next_check_at <= now() in the worker.
    const user = await prisma.user.findFirstOrThrow({ where: { email } });
    const updated = await prisma.monitor.updateManyAndReturn({
      where: { userId: user.id },
      data: { nextCheckAt: new Date() },
    });
    expect(updated).toHaveLength(1);
    const [row] = await prisma.$queryRaw<{ diff_ms: number }[]>`
      SELECT (extract(epoch FROM now() - next_check_at) * 1000)::float8 AS diff_ms FROM monitors WHERE id = ${updated[0].id}`;
    expect(Math.abs(row.diff_ms)).toBeLessThan(SLACK_MS);
  });
});
