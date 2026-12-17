import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrisma } from "../../src/db/prisma.js";
import { checkDatabase } from "../../src/db/checkDatabase.js";
import { completeCheck, type SavedCheckRow } from "../../src/monitoring/completeCheck.js";
import type { HttpCheckResult } from "../../src/monitoring/httpCheck.js";
import { CheckScheduler, checkMonitor, claimDueMonitors } from "../../src/worker/scheduler.js";
import { createManualCheckRunner, PrismaCheckRepository } from "../../src/modules/checks/prismaCheckRepository.js";
import { applyCheckToIncidents } from "../../src/incidents/incidentLifecycle.js";
import { PrismaMonitorRepository } from "../../src/modules/monitors/prismaMonitorRepository.js";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

// Claiming and completing checks against the real PostgreSQL test database (PULSE-92).
// Runs only with TEST_DATABASE_URL set, behind the test-database guard.
const enabled = Boolean(process.env.TEST_DATABASE_URL);

const up = (checkedAt = new Date()): HttpCheckResult => ({
  checkedAt,
  outcome: "up",
  httpStatus: 200,
  durationMs: 40,
  responseTimeMs: 35,
  errorMessage: null,
});
const timedOut = (checkedAt = new Date()): HttpCheckResult => ({
  checkedAt,
  outcome: "timeout",
  httpStatus: null,
  durationMs: 10003,
  responseTimeMs: null,
  errorMessage: "Timed out after 10000 ms",
});

describe.runIf(enabled)("check worker on PostgreSQL (PULSE-92)", () => {
  let prisma: ReturnType<typeof createPrisma>;
  let userId: bigint;
  const email = `checksdb-${Date.now()}@example.com`;
  let n = 0;

  const newMonitor = async (fields: { nextCheckAt?: Date; isActive?: boolean } = {}) => {
    n += 1;
    return prisma.monitor.create({
      data: {
        userId,
        name: `m${n}`,
        url: `https://m${n}.example.com/`,
        urlNormalized: `https://m${n}.example.com/`,
        intervalSeconds: 60,
        nextCheckAt: fields.nextCheckAt ?? new Date(Date.now() - 1000),
        isActive: fields.isActive ?? true,
      },
    });
  };

  beforeAll(async () => {
    const url = assertSafeTestDatabase(process.env);
    prisma = createPrisma(url);
    const check = await checkDatabase(prisma);
    if (!check.ok) throw new Error(`Database check failed: ${check.error}`);
    assertConnectedToTestDatabase(url, check.database);
    userId = (await prisma.user.create({ data: { email, passwordHash: "$2b$04$hash" } })).id;
  });

  // Only this file's user's monitors may be due, so other test files' rows don't get claimed.
  beforeEach(async () => {
    await prisma.monitor.deleteMany({ where: { userId } });
    await prisma.$executeRaw`UPDATE monitors SET next_check_at = now() + interval '1 day' WHERE user_id <> ${userId}`;
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.user.deleteMany({ where: { email } });
      await prisma.$disconnect();
    }
  });

  describe("claimDueMonitors", () => {
    it("claims only active monitors that are due, with a lease of timeout + margin", async () => {
      const due = await newMonitor();
      await newMonitor({ nextCheckAt: new Date(Date.now() + 60_000) });
      await newMonitor({ isActive: false });

      const claimed = await claimDueMonitors(prisma, 10);
      expect(claimed.map((m) => m.id)).toEqual([due.id]);
      expect(claimed[0]).toMatchObject({ url: due.url, httpMethod: "GET", timeoutMs: 10000, expectedStatus: null });

      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: due.id } });
      // 10 s timeout + 60 s margin
      expect(after.claimedUntil?.getTime()).toBe(claimed[0]!.claimedUntil!.getTime());
      expect(after.claimedUntil!.getTime() - Date.now()).toBeGreaterThan(65_000);
      expect(after.claimedUntil!.getTime() - Date.now()).toBeLessThan(75_000);
    });

    it("never hands the same monitor out twice", async () => {
      await newMonitor();
      expect(await claimDueMonitors(prisma, 10)).toHaveLength(1);
      expect(await claimDueMonitors(prisma, 10)).toHaveLength(0);
    });

    it("race: concurrent claims split the due monitors with no overlap", async () => {
      const ids = new Set<bigint>();
      for (let i = 0; i < 12; i++) ids.add((await newMonitor()).id);

      const batches = await Promise.all(Array.from({ length: 6 }, () => claimDueMonitors(prisma, 4)));
      const claimed = batches.flat().map((m) => m.id);
      expect(new Set(claimed).size).toBe(claimed.length); // no monitor claimed twice
      expect(new Set(claimed)).toEqual(ids); // and none left behind
    });

    it("respects the limit", async () => {
      for (let i = 0; i < 3; i++) await newMonitor();
      expect(await claimDueMonitors(prisma, 2)).toHaveLength(2);
      expect(await claimDueMonitors(prisma, 0)).toHaveLength(0);
    });
  });

  describe("completeCheck", () => {
    it("saves the row and updates current_status and last_checked_at", async () => {
      const m = await newMonitor();
      const at = new Date();
      const done = await completeCheck(prisma, { monitorId: m.id, trigger: "scheduled", result: up(at) });
      expect(done?.applied).toBe(true);
      expect(done?.check).toMatchObject({ monitorId: m.id, trigger: "scheduled", outcome: "up", isUp: true, httpStatus: 200 });

      const row = await prisma.checkResult.findUniqueOrThrow({ where: { id: done!.check.id } });
      expect(row.isUp).toBe(true); // generated column agrees
      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.currentStatus).toBe("up");
      expect(after.lastCheckedAt?.getTime()).toBe(at.getTime());
    });

    it("a failure with no response stores null status and latency, and marks the monitor down", async () => {
      const m = await newMonitor();
      const done = await completeCheck(prisma, { monitorId: m.id, trigger: "manual", result: timedOut() });
      const row = await prisma.checkResult.findUniqueOrThrow({ where: { id: done!.check.id } });
      expect(row).toMatchObject({ outcome: "timeout", httpStatus: null, responseTimeMs: null, durationMs: 10003, trigger: "manual" });
      expect((await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).currentStatus).toBe("down");
    });

    it("a late (stale) result goes into history but does not overwrite newer status or call the hook", async () => {
      const m = await newMonitor();
      const calls: SavedCheckRow[] = [];
      const hook = async (_tx: unknown, c: SavedCheckRow) => calls.push(c);
      const newer = new Date();
      await completeCheck(prisma, { monitorId: m.id, trigger: "scheduled", result: up(newer), onCheckSaved: hook });
      const late = await completeCheck(prisma, {
        monitorId: m.id,
        trigger: "scheduled",
        result: timedOut(new Date(newer.getTime() - 5000)),
        onCheckSaved: hook,
      });

      expect(late?.applied).toBe(false);
      expect(calls).toHaveLength(1);
      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.currentStatus).toBe("up");
      expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(2);
    });

    it("onCheckSaved runs in the same transaction: if it throws, the check is not saved either", async () => {
      const m = await newMonitor();
      await expect(
        completeCheck(prisma, {
          monitorId: m.id,
          trigger: "scheduled",
          result: timedOut(),
          onCheckSaved: async (tx, check) => {
            // The hook sees the new row through the transaction client.
            expect(await tx.checkResult.count({ where: { id: check.id } })).toBe(1);
            throw new Error("incident insert failed");
          },
        }),
      ).rejects.toThrow("incident insert failed");
      expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(0);
      expect((await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).currentStatus).toBe("unknown");
    });

    it("a failed manual check opens one incident, and a later success records recovery (PULSE-94)", async () => {
      const m = await newMonitor();
      const monitors = new PrismaMonitorRepository(prisma);
      const fail = createManualCheckRunner({ prisma, onCheckSaved: applyCheckToIncidents, check: async () => timedOut() });
      await fail((await monitors.findForUser(userId, m.id))!);
      await fail((await monitors.findForUser(userId, m.id))!);
      const open = await prisma.incident.findMany({ where: { monitorId: m.id } });
      expect(open).toHaveLength(1);
      expect(open[0]).toMatchObject({ status: "open", recoveredAt: null });
      expect((await monitors.findForUser(userId, m.id))?.openIncidentId).toBe(open[0]!.id);

      const ok = createManualCheckRunner({ prisma, onCheckSaved: applyCheckToIncidents, check: async () => up() });
      await ok((await monitors.findForUser(userId, m.id))!);
      const after = await prisma.incident.findUniqueOrThrow({ where: { id: open[0]!.id } });
      expect(after.status).toBe("open");
      expect(after.recoveredAt).not.toBeNull();
    });

    it("returns null when the monitor was deleted while the check ran", async () => {
      const m = await newMonitor();
      await prisma.monitor.delete({ where: { id: m.id } });
      expect(await completeCheck(prisma, { monitorId: m.id, trigger: "scheduled", result: up() })).toBeNull();
    });
  });

  describe("CheckScheduler", () => {
    it("checks every due monitor once, never running more than `concurrency` at a time", async () => {
      for (let i = 0; i < 7; i++) await newMonitor();
      let running = 0;
      let peak = 0;
      const checked: string[] = [];
      const scheduler = new CheckScheduler({
        prisma,
        concurrency: 3,
        tickMs: 20,
        log: { info: () => {}, error: () => {} },
        check: async (monitor) => {
          running += 1;
          peak = Math.max(peak, running);
          await new Promise((r) => setTimeout(r, 30));
          running -= 1;
          checked.push(monitor.url);
          return up();
        },
      });

      scheduler.start();
      const deadline = Date.now() + 5000;
      while (checked.length < 7 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      await scheduler.stop();

      expect(checked).toHaveLength(7);
      expect(new Set(checked).size).toBe(7);
      expect(peak).toBeLessThanOrEqual(3);
      expect(await prisma.checkResult.count({ where: { monitor: { userId }, trigger: "scheduled" } })).toBe(7);
    });

    it("stop() during a claim still checks what that claim took (no monitor left claimed and unchecked)", async () => {
      const m = await newMonitor();
      let checked = 0;
      const scheduler = new CheckScheduler({
        prisma,
        concurrency: 2,
        tickMs: 1000,
        log: { info: () => {}, error: () => {} },
        check: async () => {
          await new Promise((r) => setTimeout(r, 100));
          checked += 1;
          return up();
        },
      });
      const ticking = scheduler.tick(); // claim query in flight
      await scheduler.stop(); // SIGTERM arrives mid-claim
      // stop() must not return until the claimed monitor has been checked and saved.
      expect(checked).toBe(1);
      expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(1);
      expect(await ticking).toBe(1);
    });

    it("stop() waits for the checks already running", async () => {
      await newMonitor();
      let finished = false;
      const scheduler = new CheckScheduler({
        prisma,
        concurrency: 2,
        tickMs: 1000,
        log: { info: () => {}, error: () => {} },
        check: async () => {
          await new Promise((r) => setTimeout(r, 100));
          finished = true;
          return up();
        },
      });
      expect(await scheduler.tick()).toBe(1);
      await scheduler.stop();
      expect(finished).toBe(true);
      expect(scheduler.running).toBe(0);
    });
  });

  it("checkMonitor (shared by the manual endpoint) saves a manual check", async () => {
    const m = await newMonitor();
    const done = await checkMonitor(
      { prisma, check: async () => up() },
      { id: m.id, url: m.url, httpMethod: "GET", timeoutMs: 1000, expectedStatus: null, claimedUntil: null },
      "manual",
    );
    expect(done?.check.trigger).toBe("manual");
  });

  describe("check history and manual check (routes' storage)", () => {
    it("lists one monitor's checks newest first, with limit and a strict before", async () => {
      const m = await newMonitor();
      const other = await newMonitor();
      const t0 = Date.parse("2026-12-01T09:00:00.000Z");
      for (let i = 0; i < 4; i++) {
        await completeCheck(prisma, { monitorId: m.id, trigger: "scheduled", result: i === 1 ? timedOut(new Date(t0 + i * 60_000)) : up(new Date(t0 + i * 60_000)) });
      }
      await completeCheck(prisma, { monitorId: other.id, trigger: "scheduled", result: up(new Date(t0 + 30_000)) });

      const repo = new PrismaCheckRepository(prisma);
      const page = await repo.listForMonitor(m.id, { limit: 2 });
      expect(page.map((c) => c.checkedAt.toISOString())).toEqual(["2026-12-01T09:03:00.000Z", "2026-12-01T09:02:00.000Z"]);

      const older = await repo.listForMonitor(m.id, { limit: 10, before: page[1]!.checkedAt });
      expect(older.map((c) => c.checkedAt.toISOString())).toEqual(["2026-12-01T09:01:00.000Z", "2026-12-01T09:00:00.000Z"]);
      expect(older[0]).toMatchObject({ monitorId: m.id, isUp: false, httpStatus: null, responseTimeMs: null, durationMs: 10003 });
      expect(older[1]).toMatchObject({ isUp: true, httpStatus: 200, responseTimeMs: 35, durationMs: 40, errorMessage: null });
    });

    it("runs a manual check on a paused monitor, saves it and updates the monitor, without moving next_check_at", async () => {
      const next = new Date(Date.now() + 3_600_000);
      const m = await newMonitor({ isActive: false, nextCheckAt: next });
      const runCheck = createManualCheckRunner({ prisma, check: async () => timedOut() });
      const monitors = new PrismaMonitorRepository(prisma);

      const record = await monitors.findForUser(userId, m.id);
      const check = await runCheck(record!);
      expect(check).toMatchObject({ monitorId: m.id, isUp: false, httpStatus: null, durationMs: 10003 });

      const saved = await prisma.checkResult.findUniqueOrThrow({ where: { id: check!.id } });
      expect(saved.trigger).toBe("manual");
      const after = await monitors.findForUser(userId, m.id);
      expect(after?.currentStatus).toBe("down");
      expect(after?.latestCheck?.id).toBe(check!.id);
      expect(after?.nextCheckAt.getTime()).toBe(next.getTime());
    });

    it("returns null when the monitor was deleted while the check ran", async () => {
      const m = await newMonitor();
      const record = await new PrismaMonitorRepository(prisma).findForUser(userId, m.id);
      const runCheck = createManualCheckRunner({
        prisma,
        check: async () => {
          await prisma.monitor.delete({ where: { id: m.id } });
          return up();
        },
      });
      expect(await runCheck(record!)).toBeNull();
    });
  });
});
