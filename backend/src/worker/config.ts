import { z } from "zod";

/** Worker settings (PULSE-92), validated at startup like the API's (src/config/env.ts). */
const WorkerEnvSchema = z.object({
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgresql://"),
  // Most checks running at once. Each one holds a socket and, briefly, a DB connection.
  WORKER_CONCURRENCY: z.coerce.number().int().min(1).max(100).default(10),
  // How often the worker looks for due monitors when it is idle.
  WORKER_TICK_MS: z.coerce.number().int().min(500).max(60_000).default(5_000),
});

export type WorkerEnv = z.infer<typeof WorkerEnvSchema>;

export function loadWorkerEnv(source: Record<string, string | undefined> = process.env): WorkerEnv {
  const result = WorkerEnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  - ${i.path.join(".") || "(root)"}: ${i.message}`).join("\n");
    throw new Error(`Invalid worker configuration (check backend/.env):\n${problems}`);
  }
  return result.data;
}
