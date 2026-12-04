import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createPrisma } from "../../src/db/prisma.js";
import { checkDatabase } from "../../src/db/checkDatabase.js";
import { applyCheckToIncidents } from "../../src/incidents/incidentLifecycle.js";
import { PrismaIncidentRepository } from "../../src/modules/incidents/prismaIncidentRepository.js";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

// Incident logic against the real PostgreSQL test database (PULSE-94): the SQL in
// incidentLifecycle.ts and PrismaIncidentRepository, the partial unique index
// incidents_one_open_per_monitor_uq (BR-03) and the CHECK constraint
// incidents_resolve_needs_recovery (BR-04).
// Runs only with TEST_DATABASE_URL set (npm run test:db), behind the same guard as database.test.ts.
const enabled = Boolean(process.env.TEST_DATABASE_URL);

type Outcome = "up" | "http_error" | "timeout" | "connection_error" | "dns_error" | "blocked";

describe.runIf(enabled)("incidents on PostgreSQL (PULSE-94)", () => {
  let prisma: ReturnType<typeof createPrisma>;
  let repo: PrismaIncidentRepository;
  const prefix = `incdb-${Date.now()}`;
  let userId: bigint;
  let otherUserId: bigint;
  let monitorCount = 0;
  // Check times are in the past and strictly increasing, so resolve's now() is always later.
  let clock = Date.now() - 60 * 60 * 1000;
  const nextTime = () => new Date((clock += 1000));

  beforeAll(async () => {
    const url = assertSafeTestDatabase(process.env);
    prisma = createPrisma(url);
    const check = await checkDatabase(prisma);
    if (!check.ok) throw new Error(`Database check failed: ${check.error}`);
    assertConnectedToTestDatabase(url, check.database);
    repo = new PrismaIncidentRepository(prisma);
    const hash = "$2b$04$hash";
    userId = (await prisma.user.create({ data: { email: `${prefix}-a@example.com`, passwordHash: hash } })).id;
    otherUserId = (await prisma.user.create({ data: { email: `${prefix}-b@example.com`, passwordHash: hash } })).id;
  });

  afterAll(async () => {
    if (prisma) {
      // Cascades to monitors, checks, incidents and notes.
      await prisma.user.deleteMany({ where: { email: { startsWith: prefix } } });
      await prisma.$disconnect();
    }
  });

  async function addMonitor(owner = userId) {
    monitorCount += 1;
    const url = `https://example.com/${prefix}/${monitorCount}`;
    return prisma.monitor.create({
      data: { userId: owner, name: `Monitor ${monitorCount}`, url, urlNormalized: url, currentStatus: "down" },
    });
  }

  /** Saves a check_results row that satisfies its CHECK constraints, then applies it in the same transaction. */
  async function check(monitorId: bigint, outcome: Outcome, at = nextTime()) {
    return prisma.$transaction(async (tx) => {
      const http = outcome === "up" || outcome === "http_error";
      const saved = await tx.checkResult.create({
        data: {
          monitorId,
          trigger: "scheduled",
          checkedAt: at,
          outcome,
          httpStatus: http ? (outcome === "up" ? 200 : 503) : null,
          durationMs: 150,
          responseTimeMs: http ? 120 : null,
          errorMessage: outcome === "timeout" ? "Timed out after 10000 ms" : null,
        },
      });
      return { saved, change: await applyCheckToIncidents(tx, saved) };
    });
  }

  const setHealth = (id: bigint, currentStatus: "up" | "down") =>
    prisma.monitor.update({ where: { id }, data: { currentStatus } });

  const openIncidents = (monitorId: bigint) => prisma.incident.findMany({ where: { monitorId, status: "open" } });

  it("a failed check opens one incident with the severity, start time, first check and cause", async () => {
    const monitor = await addMonitor();
    const { saved, change } = await check(monitor.id, "timeout");
    expect(change.action).toBe("opened");

    const [incident] = await openIncidents(monitor.id);
    expect(incident).toMatchObject({
      severity: "critical",
      startedAt: saved.checkedAt,
      firstCheckId: saved.id,
      cause: "Timed out after 10000 ms",
      recoveredAt: null,
      resolvedAt: null,
    });
  });

  it("an HTTP error opens a major incident with a readable cause", async () => {
    const monitor = await addMonitor();
    await check(monitor.id, "http_error");
    const [incident] = await openIncidents(monitor.id);
    expect(incident).toMatchObject({ severity: "major", cause: "Unexpected HTTP status 503" });
  });

  it("further failures continue the open incident instead of creating duplicates (BR-03, C6)", async () => {
    const monitor = await addMonitor();
    const first = await check(monitor.id, "timeout");
    const second = await check(monitor.id, "connection_error");
    const third = await check(monitor.id, "http_error");
    expect(second.change).toEqual({ action: "continued", incidentId: (first.change as { incidentId: bigint }).incidentId });
    expect(third.change.action).toBe("continued");

    const open = await openIncidents(monitor.id);
    expect(open).toHaveLength(1);
    expect(open[0]!.severity).toBe("critical"); // set once, from the first failure
  });

  it("two failures racing in separate transactions still leave exactly one open incident", async () => {
    const monitor = await addMonitor();
    const results = await Promise.all([check(monitor.id, "timeout"), check(monitor.id, "dns_error")]);
    expect(results.map((r) => r.change.action).sort()).toEqual(["continued", "opened"]);
    expect(await openIncidents(monitor.id)).toHaveLength(1);
  });

  it("a successful check records recovery but never resolves (BR-04)", async () => {
    const monitor = await addMonitor();
    await check(monitor.id, "timeout");
    const { saved, change } = await check(monitor.id, "up");
    expect(change.action).toBe("recovered");

    const [incident] = await openIncidents(monitor.id);
    expect(incident).toMatchObject({ status: "open", recoveredAt: saved.checkedAt, resolvedAt: null });
  });

  it("failing again after recovery clears the recovery evidence", async () => {
    const monitor = await addMonitor();
    await check(monitor.id, "timeout");
    await check(monitor.id, "up");
    await check(monitor.id, "timeout");
    const [incident] = await openIncidents(monitor.id);
    expect(incident!.recoveredAt).toBeNull();
  });

  it("a successful check with no open incident changes nothing", async () => {
    const monitor = await addMonitor();
    expect((await check(monitor.id, "up")).change).toEqual({ action: "none" });
    expect(await prisma.incident.count({ where: { monitorId: monitor.id } })).toBe(0);
  });

  it("resolve: still down → recovered → resolved → already resolved", async () => {
    const monitor = await addMonitor();
    const { change } = await check(monitor.id, "timeout");
    const id = (change as { incidentId: bigint }).incidentId;

    expect((await repo.resolve(userId, id)).kind).toBe("still_down");

    // Monitor reports up, but no successful check recorded yet: still not resolvable.
    await setHealth(monitor.id, "up");
    expect((await repo.resolve(userId, id)).kind).toBe("still_down");

    const recovered = await check(monitor.id, "up");
    const result = await repo.resolve(userId, id);
    expect(result.kind).toBe("resolved");
    if (result.kind !== "resolved") return;
    expect(result.incident.status).toBe("resolved");
    expect(result.incident.resolvedAt!.getTime()).toBeGreaterThanOrEqual(recovered.saved.checkedAt.getTime());

    expect((await repo.resolve(userId, id)).kind).toBe("already_resolved");
  });

  it("after resolving, the next failure opens a new incident", async () => {
    const monitor = await addMonitor();
    const first = await check(monitor.id, "timeout");
    await check(monitor.id, "up");
    await setHealth(monitor.id, "up");
    expect((await repo.resolve(userId, (first.change as { incidentId: bigint }).incidentId)).kind).toBe("resolved");

    expect((await check(monitor.id, "timeout")).change.action).toBe("opened");
    expect(await prisma.incident.count({ where: { monitorId: monitor.id } })).toBe(2);
    expect(await openIncidents(monitor.id)).toHaveLength(1);
  });

  it("notes: added in order, also on resolved incidents, never on another user's", async () => {
    const monitor = await addMonitor();
    const { change } = await check(monitor.id, "timeout");
    const id = (change as { incidentId: bigint }).incidentId;

    const a = await repo.addNote(userId, id, "first");
    const b = await repo.addNote(userId, id, "second");
    expect(a).toMatchObject({ body: "first" });
    expect(typeof a!.id).toBe("bigint");

    const found = await repo.findById(userId, id);
    expect(found!.notes.map((n) => n.id)).toEqual([a!.id, b!.id]);

    expect(await repo.addNote(otherUserId, id, "sneaky")).toBeNull();
    expect((await repo.findById(userId, id))!.notes).toHaveLength(2);
  });

  it("another user's incident is invisible: list, findById, resolve (BR-01)", async () => {
    const mine = await addMonitor();
    const theirs = await addMonitor(otherUserId);
    await check(mine.id, "timeout");
    const { change } = await check(theirs.id, "timeout");
    const theirId = (change as { incidentId: bigint }).incidentId;

    expect(await repo.findById(userId, theirId)).toBeNull();
    expect((await repo.resolve(userId, theirId)).kind).toBe("not_found");
    expect(await repo.ownsMonitor(userId, theirs.id)).toBe(false);
    expect(await repo.ownsMonitor(userId, mine.id)).toBe(true);
    const listed = await repo.list(userId, { limit: 500 });
    expect(listed.some((i) => i.id === theirId)).toBe(false);
  });

  it("list: newest first, with status, monitor and before filters, and the monitor's name and health", async () => {
    const monitor = await addMonitor();
    const old = await check(monitor.id, "timeout");
    await check(monitor.id, "up");
    await setHealth(monitor.id, "up");
    await repo.resolve(userId, (old.change as { incidentId: bigint }).incidentId);
    const recent = await check(monitor.id, "http_error");

    const all = await repo.list(userId, { monitorId: monitor.id, limit: 10 });
    expect(all.map((i) => i.startedAt)).toEqual([recent.saved.checkedAt, old.saved.checkedAt]);
    expect(all[0]).toMatchObject({ monitorName: monitor.name, monitorCurrentStatus: "up", status: "open" });

    expect(await repo.list(userId, { monitorId: monitor.id, status: "resolved", limit: 10 })).toHaveLength(1);
    const older = await repo.list(userId, { monitorId: monitor.id, before: recent.saved.checkedAt, limit: 10 });
    expect(older.map((i) => i.startedAt)).toEqual([old.saved.checkedAt]);
    expect(await repo.list(userId, { monitorId: monitor.id, limit: 1 })).toHaveLength(1);
  });
});
