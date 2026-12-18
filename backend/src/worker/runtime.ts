import type { PrismaClient } from "../generated/prisma/client.js";
import { applyCheckToIncidents } from "../incidents/incidentLifecycle.js";
import type { WorkerEnv } from "./config.js";
import { deleteOldChecks } from "./retention.js";
import { CheckScheduler, type SchedulerOptions } from "./scheduler.js";

/**
 * Everything the check worker runs: the scheduler, the heartbeat log line and hourly retention
 * (PULSE-92, PULSE-120). Shared by the standalone worker (src/worker/main.ts) and by the API when
 * RUN_SCHEDULER_IN_API=true (src/server.ts), so both behave the same, including graceful shutdown.
 */
export const HEARTBEAT_MS = 60_000;
export const RETENTION_EVERY_MS = 60 * 60_000;

export interface WorkerRuntimeOptions {
  prisma: PrismaClient;
  env: Pick<WorkerEnv, "WORKER_CONCURRENCY" | "WORKER_TICK_MS" | "CHECK_RETENTION_DAYS">;
  log?: Pick<Console, "info" | "error">;
  /** Replaceable in tests. */
  scheduler?: Pick<CheckScheduler, "start" | "stop" | "status" | "running">;
  /** Replaceable in tests. */
  deleteOldChecks?: typeof deleteOldChecks;
  /** Replaceable in tests (the real check is `runHttpCheck`). */
  check?: SchedulerOptions["check"];
}

export interface WorkerRuntime {
  /** How many checks are running right now. */
  readonly running: number;
  /**
   * Stops claiming new work, stops the heartbeat and retention timers, and waits up to `timeoutMs`
   * for running checks and a running retention batch. Returns how many checks were left unfinished;
   * their leases run out and another run checks those monitors. Does not close the database pool:
   * the caller owns `prisma`. Safe to call more than once.
   */
  stop(timeoutMs: number): Promise<number>;
}

export function startWorkerRuntime(options: WorkerRuntimeOptions): WorkerRuntime {
  const { prisma, env } = options;
  const log = options.log ?? console;
  const scheduler =
    options.scheduler ??
    new CheckScheduler({
      prisma,
      concurrency: env.WORKER_CONCURRENCY,
      tickMs: env.WORKER_TICK_MS,
      // Opens, continues or recovers incidents in the same transaction as the check (PULSE-94).
      onCheckSaved: applyCheckToIncidents,
      check: options.check,
      log,
    });
  scheduler.start();
  log.info(
    `[worker] started: concurrency ${env.WORKER_CONCURRENCY}, tick ${env.WORKER_TICK_MS} ms, ` +
      `retention ${env.CHECK_RETENTION_DAYS ? `${env.CHECK_RETENTION_DAYS} days` : "off"}`,
  );

  // Heartbeat: a stalled worker shows up in the host's logs as a missing line or an old "last loop".
  const heartbeat = setInterval(() => {
    const s = scheduler.status();
    log.info(
      `[worker] heartbeat: last loop ${s.lastLoopAt?.toISOString() ?? "never"}, running ${s.running}, ` +
        `checks saved ${s.checksDone}, failed to save ${s.checksFailedToSave}`,
    );
  }, HEARTBEAT_MS);

  // Retention runs at startup and then hourly, one run at a time.
  const removeOld = options.deleteOldChecks ?? deleteOldChecks;
  let retentionRunning: Promise<void> | null = null;
  const stopRetention = new AbortController();
  const runRetention = () => {
    if (!env.CHECK_RETENTION_DAYS || retentionRunning || stopRetention.signal.aborted) return;
    retentionRunning = removeOld(prisma, { days: env.CHECK_RETENTION_DAYS, signal: stopRetention.signal })
      .then((deleted) => {
        if (deleted > 0) log.info(`[worker] retention: deleted ${deleted} check(s) older than ${env.CHECK_RETENTION_DAYS} days`);
      })
      .catch((err: unknown) => log.error(`[worker] retention failed: ${(err as Error).message}`))
      .finally(() => {
        retentionRunning = null;
      });
  };
  runRetention();
  const retention = setInterval(runRetention, RETENTION_EVERY_MS);

  let stopping: Promise<number> | null = null;
  return {
    get running() {
      return scheduler.running;
    },
    stop(timeoutMs) {
      stopping ??= (async () => {
        clearInterval(heartbeat);
        clearInterval(retention);
        stopRetention.abort();
        log.info(`[worker] stopping: no new claims, waiting up to ${timeoutMs} ms for ${scheduler.running} check(s)`);
        const unfinished = await scheduler.stop(timeoutMs);
        if (unfinished > 0) log.info(`[worker] ${unfinished} check(s) unfinished; their claims expire and another run checks them`);
        // Retention stops between batches once aborted, so this is at most one small DELETE.
        await retentionRunning;
        log.info("[worker] stopped");
        return unfinished;
      })();
      return stopping;
    },
  };
}
