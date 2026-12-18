import { z } from "zod";

/**
 * Environment variables, validated once at startup.
 * A missing or invalid value stops the server with a clear message
 * instead of failing later (docs/backend/README.md section 4).
 */
const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3001),
  FRONTEND_ORIGIN: z.url({ protocol: /^https?$/ }),
  DATABASE_URL: z.string().regex(/^postgres(ql)?:\/\//, "must start with postgresql://"),
  // Signs the session JWT (PULSE-87). Long and random; different per environment; never committed.
  // The .env.example placeholder is rejected everywhere: it's public, so sessions signed with it
  // could be forged by anyone who has read the repository.
  JWT_SECRET: z
    .string()
    .min(32, "must be at least 32 characters (generate one, see backend/README.md)")
    .refine((value) => !value.trim().toLowerCase().startsWith("replace-with"), {
      message: "still has the .env.example placeholder; generate a real secret (see backend/README.md)",
    }),
  // Reverse proxies in front of the API (0 locally; usually 1 on a hosting platform). Rate limits use the client IP.
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).default(0),
  // "Still alive" ping to an outside service (PULSE-117). Unset or empty = heartbeat off (the default locally).
  HEARTBEAT_URL: z
    .union([z.literal(""), z.url({ protocol: /^https$/ })])
    .optional()
    .transform((value) => value || undefined),
  HEARTBEAT_INTERVAL_SECONDS: z.coerce.number().int().min(60).max(3600).default(300),
  // Run the scheduled check worker inside the API process (free hosting: Render background workers
  // need a paid plan). Off by default: locally and with a separate worker, `npm run worker` does it.
  // Uses the same WORKER_* and CHECK_RETENTION_DAYS settings as the worker (src/worker/config.ts).
  // Only "true" or "false", so a typo such as "ture" stops the API instead of silently disabling checks.
  RUN_SCHEDULER_IN_API: z
    .enum(["true", "false", ""])
    .default("false")
    .transform((value) => value === "true"),
});

export type Env = z.infer<typeof EnvSchema>;

export function loadEnv(source: Record<string, string | undefined> = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new Error(`Invalid environment configuration (check backend/.env):\n${problems}`);
  }
  return result.data;
}
