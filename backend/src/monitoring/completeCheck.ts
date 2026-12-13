import type { PrismaClient } from "../generated/prisma/client.js";
import type { HttpCheckResult } from "./httpCheck.js";

/**
 * Saves a check result and applies it to the monitor, in ONE transaction
 * (docs/database/README.md §4 "Completing a check"). Manual and scheduled checks both use it.
 *
 * 1. Lock the monitor row, so completions for one monitor run one after another.
 * 2. Insert the check_results row. Every result is kept in history, including late ones.
 * 3. Apply it to the monitor only if it is newer than `last_checked_at`. A stale (late) result
 *    changes nothing else.
 * 4. Scheduled checks only: release the claim (`claimed_until`) and set the next `next_check_at`,
 *    but only if this worker still holds that lease (PULSE-120). This happens even for a stale result.
 * 5. Only when applied: call `onCheckSaved` with the SAME transaction, so the incident change
 *    (PULSE-94 `applyCheckToIncidents`) commits together with the check.
 */
export type Transaction = Parameters<Parameters<PrismaClient["$transaction"]>[0]>[0];

export type CheckTrigger = "scheduled" | "manual";

export interface SavedCheckRow {
  id: bigint;
  monitorId: bigint;
  trigger: CheckTrigger;
  checkedAt: Date;
  outcome: string;
  isUp: boolean;
  httpStatus: number | null;
  durationMs: number;
  responseTimeMs: number | null;
  errorMessage: string | null;
}

/** Called inside the transaction after an APPLIED check is saved (PULSE-94 opens incidents here). */
export type OnCheckSaved = (tx: Transaction, check: SavedCheckRow) => Promise<unknown>;

export interface CompletedCheck {
  check: SavedCheckRow;
  /** false: a newer result was already applied, so this one only went into history. */
  applied: boolean;
}

export interface CompleteCheckOptions {
  monitorId: bigint;
  trigger: CheckTrigger;
  result: HttpCheckResult;
  onCheckSaved?: OnCheckSaved;
  /**
   * The `claimed_until` this scheduled check was claimed with. When set, the lease is released and the
   * next check is scheduled `interval_seconds` after this one started. A lease that ran out and was taken
   * by another worker is left alone. Null for manual checks: they don't change the schedule.
   */
  lease?: Date | null;
}

export async function completeCheck(prisma: PrismaClient, options: CompleteCheckOptions): Promise<CompletedCheck | null> {
  const { monitorId, trigger, result, onCheckSaved, lease } = options;
  return prisma.$transaction(async (tx) => {
    const locked = await tx.$queryRaw<{ id: bigint }[]>`
      SELECT id FROM monitors WHERE id = ${monitorId} FOR UPDATE`;
    if (locked.length === 0) return null; // deleted while the check ran: nothing to save

    const created = await tx.checkResult.create({
      data: {
        monitorId,
        trigger,
        checkedAt: result.checkedAt,
        outcome: result.outcome,
        httpStatus: result.httpStatus,
        durationMs: result.durationMs,
        responseTimeMs: result.responseTimeMs,
        errorMessage: result.errorMessage,
      },
    });
    const check: SavedCheckRow = {
      id: created.id,
      monitorId: created.monitorId,
      trigger,
      checkedAt: created.checkedAt,
      outcome: created.outcome,
      isUp: created.outcome === "up",
      httpStatus: created.httpStatus,
      durationMs: created.durationMs,
      responseTimeMs: created.responseTimeMs,
      errorMessage: created.errorMessage,
    };

    if (lease) {
      await tx.$executeRaw`
        UPDATE monitors
        SET claimed_until = NULL,
            next_check_at = GREATEST(${check.checkedAt}::timestamptz + make_interval(secs => interval_seconds), now())
        WHERE id = ${monitorId} AND claimed_until = ${lease}`;
    }

    const status = check.isUp ? "up" : "down";
    const applied = await tx.$executeRaw`
      UPDATE monitors
      SET current_status = ${status}, last_checked_at = ${check.checkedAt}, updated_at = now()
      WHERE id = ${monitorId} AND (last_checked_at IS NULL OR last_checked_at < ${check.checkedAt})`;
    if (applied === 0) return { check, applied: false };

    if (onCheckSaved) await onCheckSaved(tx, check);
    return { check, applied: true };
  });
}
