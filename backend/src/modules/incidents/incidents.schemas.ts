import { z } from "zod";

/**
 * Input rules from docs/api/README.md §5.5 and §6.5, and openapi.yaml (listIncidents,
 * addIncidentNote). Query values arrive as strings, so numbers are parsed here.
 */

/** `?status=open|resolved&monitorId=42&limit=50&before=<ISO 8601>` (all optional). */
export const ListIncidentsQuery = z
  .object({
    status: z.enum(["open", "resolved"], { message: "must be open or resolved" }).optional(),
    // Only the type here: a malformed or unknown monitorId is a 404 (§6.5), decided in the service.
    monitorId: z.string().optional(),
    limit: z
      .string()
      .regex(/^[0-9]+$/, "must be a whole number")
      .transform(Number)
      .pipe(z.number().min(1, "must be at least 1").max(500, "must be at most 500"))
      .optional(),
    before: z.iso
      .datetime({ offset: true, message: "must be an ISO 8601 timestamp" })
      .transform((value) => new Date(value))
      .optional(),
  })
  .strict();

/** The note text is trimmed first, then must be 1–2000 characters (matches incident_notes_body_len). */
export const AddNoteBody = z
  .object({
    body: z.string().trim().min(1, "must not be empty").max(2000, "must be at most 2000 characters"),
  })
  .strict();

export type ListIncidentsInput = z.infer<typeof ListIncidentsQuery>;
export type AddNoteInput = z.infer<typeof AddNoteBody>;

export const DEFAULT_PAGE_SIZE = 50;
