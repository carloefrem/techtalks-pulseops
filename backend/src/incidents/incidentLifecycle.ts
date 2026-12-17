import type { PrismaClient } from "../generated/prisma/client.js";
import { severityForOutcome, type CheckOutcome } from "./severity.js";

/**
 * What a check does to incidents (PULSE-94, R5, BR-03, BR-04, docs/api/README.md §5.5 and §8 C1/C6).
 *
 * The check worker and the manual check endpoint (PULSE-92) call `applyCheckToIncidents`
 * right after saving a check_results row, with the SAME transaction client, so the check
 * and its incident change commit together:
 *
 *   await prisma.$transaction(async (tx) => {
 *     const check = await tx.checkResult.create({ ... });
 *     await applyCheckToIncidents(tx, check);
 *   });
 *
 * Rules:
 * - Failed check, no open incident → open one. Severity comes from `severityForOutcome()`
 *   (PULSE-112) and never changes afterwards. The partial unique index
 *   incidents_one_open_per_monitor_uq guarantees at most one open incident per monitor even
 *   if two checks race; the loser simply continues the existing incident.
 * - Failed check, open incident → no new incident (C6). If the incident had recovered, the
 *   recovery evidence is cleared, so it can't be resolved while the endpoint is failing again.
 * - Successful check, open incident → record recovery evidence (`recovered_at`). The incident
 *   stays OPEN: only the owner resolves it, through POST /incidents/{id}/resolve (BR-04, C1).
 */

/** Anything that can run raw SQL: the PrismaClient itself or the `tx` of an interactive transaction. */
export type SqlClient = Pick<PrismaClient, "$queryRaw">;

/** The fields of a saved check_results row that matter here (a Prisma CheckResult fits). */
export interface SavedCheck {
  id: bigint;
  monitorId: bigint;
  checkedAt: Date;
  outcome: string;
  httpStatus: number | null;
  errorMessage: string | null;
}

export type IncidentChange =
  | { action: "opened"; incidentId: bigint }
  | { action: "continued"; incidentId: bigint }
  | { action: "recovered"; incidentId: bigint }
  | { action: "none" };

const CAUSE_MAX = 500; // incidents.cause is VARCHAR(500)

const OUTCOME_LABEL: Record<Exclude<CheckOutcome, "up">, string> = {
  http_error: "Unexpected HTTP status",
  timeout: "Timed out",
  connection_error: "Connection failed",
  dns_error: "DNS lookup failed",
  blocked: "Blocked by the URL safety rules",
};

function isFailedOutcome(outcome: string): outcome is Exclude<CheckOutcome, "up"> {
  return outcome in OUTCOME_LABEL;
}

/** The incident's `cause`, copied from the first failing check: its error message, or a readable fallback. */
export function causeFromCheck(check: Pick<SavedCheck, "outcome" | "httpStatus" | "errorMessage">): string {
  const message = check.errorMessage?.trim();
  if (message) return message.slice(0, CAUSE_MAX);
  if (check.outcome === "http_error" && check.httpStatus !== null) return `Unexpected HTTP status ${check.httpStatus}`;
  return isFailedOutcome(check.outcome) ? OUTCOME_LABEL[check.outcome] : check.outcome;
}

export async function applyCheckToIncidents(db: SqlClient, check: SavedCheck): Promise<IncidentChange> {
  if (check.outcome === "up") return recordRecovery(db, check);
  if (!isFailedOutcome(check.outcome)) throw new Error(`Unknown check outcome: ${check.outcome}`);

  // ON CONFLICT on the partial unique index: if an incident is already open, insert nothing.
  const opened = await db.$queryRaw<{ id: bigint }[]>`
    INSERT INTO incidents (monitor_id, severity, started_at, first_check_id, cause)
    VALUES (${check.monitorId}, ${severityForOutcome(check.outcome)}, ${check.checkedAt}, ${check.id}, ${causeFromCheck(check)})
    ON CONFLICT (monitor_id) WHERE status = 'open' DO NOTHING
    RETURNING id`;
  if (opened[0]) return { action: "opened", incidentId: opened[0].id };

  // Already open (C6). Clear recovery evidence that is older than this failure.
  const continued = await db.$queryRaw<{ id: bigint }[]>`
    UPDATE incidents
    SET recovered_at = CASE WHEN recovered_at <= ${check.checkedAt} THEN NULL ELSE recovered_at END,
        updated_at = now()
    WHERE monitor_id = ${check.monitorId} AND status = 'open'
    RETURNING id`;
  return continued[0] ? { action: "continued", incidentId: continued[0].id } : { action: "none" };
}

/** A successful check: newest recovery evidence wins; checks older than the incident are ignored. */
async function recordRecovery(db: SqlClient, check: SavedCheck): Promise<IncidentChange> {
  const recovered = await db.$queryRaw<{ id: bigint }[]>`
    UPDATE incidents
    SET recovered_at = ${check.checkedAt}, updated_at = now()
    WHERE monitor_id = ${check.monitorId} AND status = 'open'
      AND started_at <= ${check.checkedAt}
      AND (recovered_at IS NULL OR recovered_at < ${check.checkedAt})
    RETURNING id`;
  return recovered[0] ? { action: "recovered", incidentId: recovered[0].id } : { action: "none" };
}
