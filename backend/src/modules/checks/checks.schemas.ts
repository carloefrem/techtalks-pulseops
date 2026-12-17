import { z } from "zod";

/** Query of GET /api/monitors/:id/checks (docs/api/README.md §5.4, openapi.yaml Limit/Before). */
export const CheckHistoryQuery = z.object({
  limit: z.coerce
    .number({ message: "must be a number" })
    .int("must be a whole number")
    .min(1, "must be at least 1")
    .max(500, "must be at most 500")
    .default(50),
  before: z
    .string()
    .refine((value) => !Number.isNaN(Date.parse(value)), "must be a date-time, e.g. 2026-11-20T09:00:00.000Z")
    .transform((value) => new Date(value))
    .optional(),
});
