import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createPrisma } from "../../src/db/prisma.js";
import { checkDatabase } from "../../src/db/checkDatabase.js";
import type { HttpCheckResult } from "../../src/monitoring/httpCheck.js";
import { deleteOldChecks } from "../../src/worker/retention.js";
import { startWorkerRuntime } from "../../src/worker/runtime.js";
import { CheckScheduler, checkMonitor, claimDueMonitors } from "../../src/worker/scheduler.js";
import { assertConnectedToTestDatabase, assertSafeTestDatabase } from "../setup/guard.js";

// Worker reliability on the real PostgreSQL test database (PULSE-120):
// claim leases, recovery after a crash, graceful shutdown and history retention.
const enabled = Boolean(process.env.TEST_DATABASE_URL);
const quiet = { info: () => {}, error: () => {} };
const up = (checkedAt = new Date()): HttpCheckResult => ({
  checkedAt,
  outcome: "up",
  httpStatus: 200,
  durationMs: 20,
  responseTimeMs: 15,
  errorMessage: null,
});

describe.runIf(enabled)("worker reliability on PostgreSQL (PULSE-120)", () => {
  let prisma: ReturnType<typeof createPrisma>;
  let userId: bigint;
  const email = `workerdb-${Date.now()}@example.com`;
  let n = 0;

  const newMonitor = async () => {
    n += 1;
    return prisma.monitor.create({
      data: {
        userId,
        name: `w${n}`,
        url: `https://w${n}.example.com/`,
        urlNormalized: `https://w${n}.example.com/`,
        intervalSeconds: 120,
        nextCheckAt: new Date(Date.now() - 1000),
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

  describe("claim lease", () => {
    it("saving a scheduled check releases the lease and schedules the next check one interval later", async () => {
      const m = await newMonitor();
      const [claim] = await claimDueMonitors(prisma, 1);
      const at = new Date();
      await checkMonitor({ prisma, check: async () => up(at) }, claim!, "scheduled");

      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.claimedUntil).toBeNull();
      expect(after.nextCheckAt.getTime()).toBe(at.getTime() + 120_000);
      expect(await claimDueMonitors(prisma, 10)).toHaveLength(0); // not due again yet
    });

    it("a crashed worker's claim is picked up again once the lease runs out", async () => {
      const m = await newMonitor();
      expect(await claimDueMonitors(prisma, 10)).toHaveLength(1);
      // The worker "crashes": nothing saves the check, so the monitor stays claimed...
      expect(await claimDueMonitors(prisma, 10)).toHaveLength(0);
      // ...until its lease runs out.
      await prisma.$executeRaw`UPDATE monitors SET claimed_until = now() - interval '1 second' WHERE id = ${m.id}`;
      const again = await claimDueMonitors(prisma, 10);
      expect(again.map((c) => c.id)).toEqual([m.id]);
    });

    it("a slow worker whose lease ran out does not release the NEW worker's claim", async () => {
      const m = await newMonitor();
      const [oldClaim] = await claimDueMonitors(prisma, 1);
      await prisma.$executeRaw`UPDATE monitors SET claimed_until = now() - interval '1 second' WHERE id = ${m.id}`;
      const [newClaim] = await claimDueMonitors(prisma, 1);

      await checkMonitor({ prisma, check: async () => up() }, oldClaim!, "scheduled"); // the slow one finishes
      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.claimedUntil?.getTime()).toBe(newClaim!.claimedUntil!.getTime()); // still claimed by the new worker
      expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(1); // its result is still kept
    });

    it("a manual check doesn't touch the lease or the schedule", async () => {
      const m = await newMonitor();
      const [claim] = await claimDueMonitors(prisma, 1);
      await checkMonitor({ prisma, check: async () => up() }, { ...claim!, claimedUntil: null }, "manual");
      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.claimedUntil?.getTime()).toBe(claim!.claimedUntil!.getTime());
      expect(after.nextCheckAt.getTime()).toBe(m.nextCheckAt.getTime());
    });

    it("race: two schedulers on the same database never check one monitor twice", async () => {
      for (let i = 0; i < 10; i++) await newMonitor();
      const seen: string[] = [];
      const make = () =>
        new CheckScheduler({
          prisma,
          concurrency: 3,
          tickMs: 10,
          log: quiet,
          check: async (monitor) => {
            seen.push(monitor.url);
            await new Promise((r) => setTimeout(r, 20));
            return up();
          },
        });
      const a = make();
      const b = make();
      a.start();
      b.start();
      const deadline = Date.now() + 5000;
      while (seen.length < 10 && Date.now() < deadline) await new Promise((r) => setTimeout(r, 20));
      await new Promise((r) => setTimeout(r, 100)); // give a double check the chance to show up
      await Promise.all([a.stop(), b.stop()]);
      expect(seen).toHaveLength(10);
      expect(new Set(seen).size).toBe(10);
    });
  });

  describe("graceful shutdown", () => {
    it("stop() waits for in-flight checks, which are saved and release their claims", async () => {
      const m = await newMonitor();
      const scheduler = new CheckScheduler({
        prisma,
        concurrency: 2,
        tickMs: 1000,
        log: quiet,
        check: async () => {
          await new Promise((r) => setTimeout(r, 150));
          return up();
        },
      });
      expect(await scheduler.tick()).toBe(1);
      expect(await scheduler.stop(5000)).toBe(0);
      expect(await prisma.checkResult.count({ where: { monitorId: m.id } })).toBe(1);
      expect((await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } })).claimedUntil).toBeNull();
    });

    it("stop() gives up after the hard timeout and reports what is still running", async () => {
      await newMonitor();
      let release: () => void = () => {};
      const scheduler = new CheckScheduler({
        prisma,
        concurrency: 2,
        tickMs: 1000,
        log: quiet,
        check: () => new Promise((r) => (release = () => r(up()))),
      });
      await scheduler.tick();
      const started = Date.now();
      expect(await scheduler.stop(100)).toBe(1);
      expect(Date.now() - started).toBeLessThan(1000);
      release();
      await scheduler.idle();
    });

    it("claims nothing new after stop()", async () => {
      const scheduler = new CheckScheduler({ prisma, concurrency: 2, tickMs: 10, log: quiet, check: async () => up() });
      scheduler.start();
      await scheduler.stop(1000);
      await newMonitor();
      await new Promise((r) => setTimeout(r, 100));
      expect(await prisma.checkResult.count({ where: { monitor: { userId } } })).toBe(0);
      expect(scheduler.status().running).toBe(0);
    });
  });

  // The same runtime the API starts when RUN_SCHEDULER_IN_API=true (free hosting, no separate worker).
  describe("in-process runtime (RUN_SCHEDULER_IN_API)", () => {
    it("checks due monitors on its own and stops cleanly", async () => {
      const m = await newMonitor();
      const runtime = startWorkerRuntime({
        prisma,
        env: { WORKER_CONCURRENCY: 2, WORKER_TICK_MS: 500, CHECK_RETENTION_DAYS: 0 },
        check: async () => up(),
        log: quiet,
      });
      try {
        const deadline = Date.now() + 5000;
        while ((await prisma.checkResult.count({ where: { monitorId: m.id } })) === 0 && Date.now() < deadline) {
          await new Promise((resolve) => setTimeout(resolve, 50));
        }
      } finally {
        expect(await runtime.stop(5000)).toBe(0);
      }
      const checks = await prisma.checkResult.findMany({ where: { monitorId: m.id } });
      expect(checks).toHaveLength(1);
      expect(checks[0]!.trigger).toBe("scheduled");
      const after = await prisma.monitor.findUniqueOrThrow({ where: { id: m.id } });
      expect(after.claimedUntil).toBeNull();
      expect(after.nextCheckAt.getTime()).toBeGreaterThan(Date.now());
    });
  });

  describe("retention", () => {
    it("deletes only checks older than the window, in batches", async () => {
      const m = await newMonitor();
      const day = 24 * 3600 * 1000;
      const ages = [40, 35, 31, 29, 1, 0]; // days old
      for (const age of ages) {
        await prisma.checkResult.create({
          data: { monitorId: m.id, trigger: "scheduled", checkedAt: new Date(Date.now() - age * day), outcome: "up", httpStatus: 200, durationMs: 10, responseTimeMs: 5 },
        });
      }
      // Other users' old rows are older than 30 days too; count only ours.
      const deleted = await deleteOldChecks(prisma, { days: 30, batchSize: 2, pauseMs: 0 });
      expect(deleted).toBeGreaterThanOrEqual(3);
      const left = await prisma.checkResult.findMany({ where: { monitorId: m.id }, orderBy: { checkedAt: "asc" } });
      expect(left).toHaveLength(3);
      expect(left.every((c) => c.checkedAt.getTime() > Date.now() - 30 * day)).toBe(true);
    });

    it("keeps the incident when its first check is deleted (first_check_id becomes null)", async () => {
      const m = await newMonitor();
      const old = await prisma.checkResult.create({
        data: { monitorId: m.id, trigger: "scheduled", checkedAt: new Date(Date.now() - 60 * 24 * 3600 * 1000), outcome: "timeout", durationMs: 10000, errorMessage: "Timed out" },
      });
      const incident = await prisma.incident.create({
        data: { monitorId: m.id, severity: "major", startedAt: old.checkedAt, firstCheckId: old.id, cause: "Timed out" },
      });
      await deleteOldChecks(prisma, { days: 30, pauseMs: 0 });
      const after = await prisma.incident.findUniqueOrThrow({ where: { id: incident.id } });
      expect(after.firstCheckId).toBeNull();
    });

    it("refuses a window of less than one day", async () => {
      await expect(deleteOldChecks(prisma, { days: 0 })).rejects.toThrow(/at least 1/);
    });
  });
});
