import type { PrismaClient } from "../generated/prisma/client.js";

/**
 * Check-history retention (PULSE-120, docs/database/README.md §3.5).
 * Deletes check_results older than `days`, a small batch at a time, so no single statement locks
 * the table or holds a long transaction while the worker keeps saving new checks.
 * An incident whose first check is deleted keeps its row: first_check_id becomes NULL
 * (incidents_first_check_same_monitor_fk ... ON DELETE SET NULL).
 */
export interface RetentionOptions {
  days: number;
  /** Rows per DELETE. */
  batchSize?: number;
  /** Pause between batches, so other writers get a turn. */
  pauseMs?: number;
  /** Safety stop for one run; the next run continues. */
  maxBatches?: number;
  /** Stops between batches (worker shutdown). */
  signal?: AbortSignal;
}

export async function deleteOldChecks(
  prisma: Pick<PrismaClient, "$executeRaw">,
  { days, batchSize = 1000, pauseMs = 50, maxBatches = 1000, signal }: RetentionOptions,
): Promise<number> {
  if (!Number.isInteger(days) || days < 1) throw new Error("retention days must be a whole number of at least 1");
  let total = 0;
  for (let batch = 0; batch < maxBatches && !signal?.aborted; batch++) {
    // Uses check_results_checked_at_idx to find the oldest rows.
    const deleted = await prisma.$executeRaw`
      DELETE FROM check_results
      WHERE id IN (
        SELECT id FROM check_results
        WHERE checked_at < now() - make_interval(days => ${days})
        ORDER BY checked_at
        LIMIT ${batchSize}
      )`;
    total += deleted;
    if (deleted < batchSize) break;
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  return total;
}
