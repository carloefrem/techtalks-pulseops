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

let env;
try {
  env = loadEnv();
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

// Stop cleanly on Ctrl+C or when the process manager asks.
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    heartbeat?.stop();
    server.close(() => {
      void prisma.$disconnect().finally(() => process.exit(0));
    });
  });
}
