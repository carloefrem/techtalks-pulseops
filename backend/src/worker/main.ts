import "dotenv/config";
import { createPrisma } from "../db/prisma.js";
import { applyCheckToIncidents } from "../incidents/incidentLifecycle.js";
import { loadWorkerEnv } from "./config.js";
import { deleteOldChecks } from "./retention.js";
import { CheckScheduler } from "./scheduler.js";

/**
 * Entry point of the check worker process (R3, PULSE-92; reliability PULSE-120):
 * `npm run worker` locally, `npm run start:worker` after a build. Runs separately from the API.
 */
const HEARTBEAT_MS = 60_000;
const RETENTION_EVERY_MS = 60 * 60_000;

let env;
try {
  env = loadWorkerEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);
const scheduler = new CheckScheduler({
  prisma,
  concurrency: env.WORKER_CONCURRENCY,
  tickMs: env.WORKER_TICK_MS,
  // Opens, continues or recovers incidents in the same transaction as the check (PULSE-94).
  onCheckSaved: applyCheckToIncidents,
});
scheduler.start();
console.info(
  `[worker] started: concurrency ${env.WORKER_CONCURRENCY}, tick ${env.WORKER_TICK_MS} ms, ` +
    `retention ${env.CHECK_RETENTION_DAYS ? `${env.CHECK_RETENTION_DAYS} days` : "off"}`,
);

// Heartbeat: a stalled worker shows up in the host's logs as a missing line or an old "last loop".
const heartbeat = setInterval(() => {
  const s = scheduler.status();
  console.info(
    `[worker] heartbeat: last loop ${s.lastLoopAt?.toISOString() ?? "never"}, running ${s.running}, ` +
      `checks saved ${s.checksDone}, failed to save ${s.checksFailedToSave}`,
  );
}, HEARTBEAT_MS);

// Retention runs at startup and then hourly, one run at a time.
let retentionRunning: Promise<void> | null = null;
const stopRetention = new AbortController();
const runRetention = () => {
  if (!env.CHECK_RETENTION_DAYS || retentionRunning) return;
  retentionRunning = deleteOldChecks(prisma, { days: env.CHECK_RETENTION_DAYS, signal: stopRetention.signal })
    .then((deleted) => {
      if (deleted > 0) console.info(`[worker] retention: deleted ${deleted} check(s) older than ${env.CHECK_RETENTION_DAYS} days`);
    })
    .catch((err: unknown) => console.error(`[worker] retention failed: ${(err as Error).message}`))
    .finally(() => {
      retentionRunning = null;
    });
};
runRetention();
const retention = setInterval(runRetention, RETENTION_EVERY_MS);

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    clearInterval(heartbeat);
    clearInterval(retention);
    stopRetention.abort();
    console.info(`[worker] ${signal}: no new claims, waiting up to ${env.WORKER_SHUTDOWN_TIMEOUT_MS} ms for ${scheduler.running} check(s)`);
    void (async () => {
      const unfinished = await scheduler.stop(env.WORKER_SHUTDOWN_TIMEOUT_MS);
      if (unfinished > 0) console.info(`[worker] ${unfinished} check(s) unfinished; their claims expire and another run checks them`);
      await retentionRunning;
      await prisma.$disconnect().catch(() => {});
      console.info("[worker] stopped");
      process.exit(0);
    })();
  });
}
