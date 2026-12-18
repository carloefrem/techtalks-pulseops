import "dotenv/config";
import { createApp } from "./app.js";
import { loadEnv } from "./config/env.js";
import { checkDatabase } from "./db/checkDatabase.js";
import { createPrisma } from "./db/prisma.js";
import { applyCheckToIncidents } from "./incidents/incidentLifecycle.js";
import { startHeartbeat } from "./monitoring/heartbeat.js";
import { PrismaUserRepository } from "./modules/auth/prismaUserRepository.js";
import { createManualCheckRunner, PrismaCheckRepository } from "./modules/checks/prismaCheckRepository.js";
import { PrismaIncidentRepository } from "./modules/incidents/prismaIncidentRepository.js";
import { PrismaMonitorRepository } from "./modules/monitors/prismaMonitorRepository.js";
import { loadWorkerEnv, type WorkerEnv } from "./worker/config.js";
import { startWorkerRuntime } from "./worker/runtime.js";

let env;
let workerEnv: WorkerEnv | undefined;
try {
  env = loadEnv();
  // Scheduled checks inside the API (free hosting). Validated here so bad settings stop the deploy.
  if (env.RUN_SCHEDULER_IN_API) workerEnv = loadWorkerEnv();
} catch (error) {
  console.error((error as Error).message);
  process.exit(1);
}

const prisma = createPrisma(env.DATABASE_URL);

const app = createApp({
  frontendOrigin: env.FRONTEND_ORIGIN,
  trustProxy: env.TRUST_PROXY,
  auth: {
    users: new PrismaUserRepository(prisma),
    session: { jwtSecret: env.JWT_SECRET, secureCookies: env.NODE_ENV === "production" },
  },
  monitors: { monitors: new PrismaMonitorRepository(prisma) },
  checks: {
    history: new PrismaCheckRepository(prisma),
    // A failed manual check opens an incident the same way a scheduled one does (PULSE-94).
    runCheck: createManualCheckRunner({ prisma, onCheckSaved: applyCheckToIncidents }),
  },
  incidents: { incidents: new PrismaIncidentRepository(prisma) },
});

const server = app.listen(env.PORT, () => {
  console.log(`PulseOps API listening on http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

// "Still alive" ping (PULSE-117): an outside service alerts us if these stop. Off unless HEARTBEAT_URL is set.
const heartbeat = env.HEARTBEAT_URL
  ? startHeartbeat({
      url: env.HEARTBEAT_URL,
      intervalMs: env.HEARTBEAT_INTERVAL_SECONDS * 1000,
      probe: () => checkDatabase(prisma),
    })
  : undefined;
console.log(heartbeat ? `Heartbeat on, every ${env.HEARTBEAT_INTERVAL_SECONDS} s` : "Heartbeat off (HEARTBEAT_URL not set)");

// Scheduled checks in this process instead of a separate worker (RUN_SCHEDULER_IN_API). Same code as
// `npm run worker`. On a free Render web service it only runs while the service is awake.
const worker = workerEnv ? startWorkerRuntime({ prisma, env: workerEnv }) : undefined;
if (!worker) console.log("Scheduled checks off in the API (RUN_SCHEDULER_IN_API not true); run the worker for them");

// Stop cleanly on Ctrl+C or when the process manager asks. The scheduler stops claiming at once and
// gets up to WORKER_SHUTDOWN_TIMEOUT_MS for running checks (Render kills the process 30 s after
// SIGTERM), while the HTTP server finishes its open requests. The pool closes after both.
let shuttingDown = false;
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    if (shuttingDown) return;
    shuttingDown = true;
    heartbeat?.stop();
    const serverClosed = new Promise<void>((resolve) => server.close(() => resolve()));
    void Promise.all([workerEnv && worker?.stop(workerEnv.WORKER_SHUTDOWN_TIMEOUT_MS), serverClosed])
      .finally(() => prisma.$disconnect().catch(() => {}))
      .finally(() => process.exit(0));
  });
}
