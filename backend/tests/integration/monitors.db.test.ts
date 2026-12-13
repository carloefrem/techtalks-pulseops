import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "../../src/db/prisma.js";
import { checkDatabase } from "../../src/db/checkDatabase.js";
import { DuplicateMonitorError } from "../../src/modules/monitors/monitor.repository.js";
import { PrismaMonitorRepository } from "../../src/modules/monitors/prismaMonitorRepository.js";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

// PrismaMonitorRepository against the real PostgreSQL test database (PULSE-89).
// Runs only with TEST_DATABASE_URL set (npm run test:db), behind the same guard as database.test.ts.
const enabled = Boolean(process.env.TEST_DATABASE_URL);

describe.runIf(enabled)("PrismaMonitorRepository on PostgreSQL (PULSE-89)", () => {
  let prisma: ReturnType<typeof createPrisma>;
  let repo: PrismaMonitorRepository;
  const prefix = `mondb-${Date.now()}`;
  let alice: bigint;
  let bob: bigint;

  const monitor = (name: string, path: string) => ({
    name,
    url: `https://api.example.com/${path}`,
    urlNormalized: `https://api.example.com/${path}`,
  });

  beforeAll(async () => {
    const url = assertSafeTestDatabase(process.env);
    prisma = createPrisma(url);
    const check = await checkDatabase(prisma);
    if (!check.ok) throw new Error(`Database check failed: ${check.error}`);
    assertConnectedToTestDatabase(url, check.database);
    repo = new PrismaMonitorRepository(prisma);
    alice = (await prisma.user.create({ data: { email: `${prefix}-alice@example.com`, passwordHash: "x" } })).id;
    bob = (await prisma.user.create({ data: { email: `${prefix}-bob@example.com`, passwordHash: "x" } })).id;
  });

  afterAll(async () => {
    if (prisma) {
      // Cascades to monitors, checks, incidents and notes.
      await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
      await prisma.$disconnect();
    }
  });

  it("creates a monitor with the database defaults", async () => {
    const m = await repo.create(alice, monitor("Payments", "health"));
    expect(typeof m.id).toBe("bigint");
    expect(m).toMatchObject({
      userId: alice,
      httpMethod: "GET",
      intervalSeconds: 300,
      timeoutMs: 10000,
      expectedStatus: null,
      isActive: true,
      currentStatus: "unknown",
      lastCheckedAt: null,
      latestCheck: null,
      openIncidentId: null,
    });
  });

  it("maps UNIQUE (user_id, url_normalized) to a duplicate url error", async () => {
    await expect(repo.create(alice, monitor("Other name", "health"))).rejects.toMatchObject(new DuplicateMonitorError("url"));
  });

  it("maps UNIQUE (user_id, name) to a duplicate name error", async () => {
    await expect(repo.create(alice, monitor("Payments", "other"))).rejects.toMatchObject(new DuplicateMonitorError("name"));
  });

  it("allows another user to use the same URL and name", async () => {
    await expect(repo.create(bob, monitor("Payments", "health"))).resolves.toMatchObject({ userId: bob });
  });

  it("lists only the owner's monitors, ordered by name", async () => {
    await repo.create(alice, monitor("Accounts", "accounts"));
    expect((await repo.listForUser(alice)).map((m) => m.name)).toEqual(["Accounts", "Payments"]);
    expect((await repo.listForUser(bob)).map((m) => m.name)).toEqual(["Payments"]);
  });

  it("never reads, updates or deletes another user's monitor", async () => {
    const bobs = (await repo.listForUser(bob))[0]!;
    expect(await repo.findForUser(alice, bobs.id)).toBeNull();
    expect(await repo.update(alice, bobs.id, { name: "Stolen" })).toBeNull();
    expect(await repo.delete(alice, bobs.id)).toBe(false);
    expect((await repo.findForUser(bob, bobs.id))?.name).toBe("Payments");
  });

  it("updates fields, and a duplicate on update is reported", async () => {
    const accounts = (await repo.listForUser(alice)).find((m) => m.name === "Accounts")!;
    const updated = await repo.update(alice, accounts.id, { isActive: false, intervalSeconds: 120 });
    expect(updated).toMatchObject({ isActive: false, intervalSeconds: 120 });
    expect(updated!.updatedAt.getTime()).toBeGreaterThanOrEqual(accounts.updatedAt.getTime());
    await expect(
      repo.update(alice, accounts.id, { url: "https://api.example.com/health", urlNormalized: "https://api.example.com/health" }),
    ).rejects.toMatchObject(new DuplicateMonitorError("url"));
  });

  it("returns the latest check and the open incident with the monitor", async () => {
    const m = await repo.create(alice, monitor("Checked", "checked"));
    const old = await prisma.checkResult.create({
      data: { monitorId: m.id, trigger: "scheduled", checkedAt: new Date(Date.now() - 60_000), outcome: "up", httpStatus: 200, durationMs: 120, responseTimeMs: 110 },
    });
    const latest = await prisma.checkResult.create({
      data: { monitorId: m.id, trigger: "scheduled", checkedAt: new Date(), outcome: "timeout", durationMs: 10000, errorMessage: "Timed out" },
    });
    const incident = await prisma.incident.create({
      data: { monitorId: m.id, severity: "critical", startedAt: latest.checkedAt, firstCheckId: latest.id, cause: "Timed out" },
    });

    const found = await repo.findForUser(alice, m.id);
    expect(found?.latestCheck).toMatchObject({ id: latest.id, isUp: false, httpStatus: null, responseTimeMs: null, durationMs: 10000 });
    expect(found?.latestCheck?.id).not.toBe(old.id);
    expect(found?.openIncidentId).toBe(incident.id);
  });

  it("deletes a monitor and cascades to its checks and incidents", async () => {
    const m = (await repo.listForUser(alice)).find((x) => x.name === "Checked")!;
    expect(await repo.delete(alice, m.id)).toBe(true);
    expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(0);
    expect(await prisma.incident.count({ where: { monitorId: m.id } })).toBe(0);
  });
});
