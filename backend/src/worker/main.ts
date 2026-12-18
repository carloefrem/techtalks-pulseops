import "dotenv/config";
import { createPrisma } from "../db/prisma.js";
import { loadWorkerEnv } from "./config.js";
import { startWorkerRuntime } from "./runtime.js";

/**
 * Entry point of the check worker process (R3, PULSE-92; reliability PULSE-120):
 * `npm run worker` locally, `npm run start:worker` after a build. Runs separately from the API.
 * The same runtime can also run inside the API process instead (RUN_SCHEDULER_IN_API, src/server.ts).
 */
let env;
try {
  env = loadWorkerEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);
const worker = startWorkerRuntime({ prisma, env });

let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.info(`[worker] ${signal} received`);
    void (async () => {
      await worker.stop(env.WORKER_SHUTDOWN_TIMEOUT_MS);
      await prisma.$disconnect().catch(() => {});
      process.exit(0);
    })();
  });
}
