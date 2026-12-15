import { z } from "zod";
import { MAX_URL_LENGTH } from "../../monitoring/urlPolicy.js";

/**
 * Field rules from docs/api/README.md §6.2 and openapi.yaml (CreateMonitorRequest /
 * UpdateMonitorRequest). The ranges match the CHECK constraints in docs/database/schema.sql,
 * so bad input is rejected here, before the database sees it.
 */
const name = z.string().trim().min(1, "must not be empty").max(100, "must be at most 100 characters");

// Only the shape here. Scheme, credentials, blocked hosts and DNS are checked by the URL safety
// module (PULSE-90) in the service, so they return 400 UNSAFE_URL rather than VALIDATION_ERROR.
const url = z.string().trim().min(1, "is required").max(MAX_URL_LENGTH, `must be at most ${MAX_URL_LENGTH} characters`);

const httpMethod = z.enum(["GET", "HEAD"], { message: "must be GET or HEAD" });
const intervalSeconds = z.number().int("must be a whole number").min(60, "must be at least 60").max(86400, "must be at most 86400");
const timeoutMs = z.number().int("must be a whole number").min(1000, "must be at least 1000").max(30000, "must be at most 30000");
const expectedStatus = z.number().int("must be a whole number").min(100, "must be at least 100").max(599, "must be at most 599").nullable();

export const CreateMonitorBody = z
  .object({
    name,
    url,
    httpMethod: httpMethod.optional(),
    intervalSeconds: intervalSeconds.optional(),
    timeoutMs: timeoutMs.optional(),
    expectedStatus: expectedStatus.optional(),
  })
  .strict();

export const UpdateMonitorBody = z
  .object({
    name: name.optional(),
    url: url.optional(),
    httpMethod: httpMethod.optional(),
    intervalSeconds: intervalSeconds.optional(),
    timeoutMs: timeoutMs.optional(),
    expectedStatus: expectedStatus.optional(),
    isActive: z.boolean({ message: "must be true or false" }).optional(),
  })
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: "must change at least one field" });

export type CreateMonitorInput = z.infer<typeof CreateMonitorBody>;
export type UpdateMonitorInput = z.infer<typeof UpdateMonitorBody>;
