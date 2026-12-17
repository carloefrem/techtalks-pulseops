import "dotenv/config";
import { createPrisma } from "../db/prisma.js";
import { applyCheckToIncidents } from "../incidents/incidentLifecycle.js";
import { loadWorkerEnv } from "./config.js";
import { CheckScheduler } from "./scheduler.js";

/**
 * Entry point of the check worker process (R3, PULSE-92): `npm run worker` locally,
 * `npm run start:worker` after a build. It runs separately from the API (src/server.ts).
 * Graceful shutdown with a hard timeout, stuck-claim recovery and retention come in PULSE-120.
 */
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
console.info(`[worker] started: concurrency ${env.WORKER_CONCURRENCY}, tick ${env.WORKER_TICK_MS} ms`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    console.info(`[worker] ${signal}: no new claims, waiting for ${scheduler.running} running check(s)`);
    void scheduler
      .stop()
      .finally(() => prisma.$disconnect())
      .finally(() => process.exit(0));
  });
}
