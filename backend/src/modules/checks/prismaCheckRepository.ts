import type { PrismaClient } from "../../generated/prisma/client.js";
import type { OnCheckSaved, SavedCheckRow } from "../../monitoring/completeCheck.js";
import type { HttpCheckDeps } from "../../monitoring/httpCheck.js";
import { checkMonitor, type CheckRunnerDeps } from "../../worker/scheduler.js";
import type { CheckHistoryRepository, CheckPageQuery, CheckRecord, RunManualCheck } from "./check.repository.js";

export class PrismaCheckRepository implements CheckHistoryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listForMonitor(monitorId: bigint, { limit, before }: CheckPageQuery): Promise<CheckRecord[]> {
    // Served by the index check_results_monitor_time_idx (monitor_id, checked_at DESC).
    const rows = await this.prisma.checkResult.findMany({
      where: { monitorId, ...(before ? { checkedAt: { lt: before } } : {}) },
      orderBy: [{ checkedAt: "desc" }, { id: "desc" }],
      take: limit,
    });
    return rows.map((r) => ({
      id: r.id,
      monitorId: r.monitorId,
      checkedAt: r.checkedAt,
      // is_up is a generated column (outcome = 'up'); fall back to the outcome if it is null.
      isUp: r.isUp ?? r.outcome === "up",
      httpStatus: r.httpStatus,
      responseTimeMs: r.responseTimeMs,
      durationMs: r.durationMs,
      errorMessage: r.errorMessage,
    }));
  }
}

function toCheckRecord(row: SavedCheckRow): CheckRecord {
  return {
    id: row.id,
    monitorId: row.monitorId,
    checkedAt: row.checkedAt,
    isUp: row.isUp,
    httpStatus: row.httpStatus,
    responseTimeMs: row.responseTimeMs,
    durationMs: row.durationMs,
    errorMessage: row.errorMessage,
  };
}

export interface ManualCheckOptions {
  prisma: PrismaClient;
  /** PULSE-94 passes `applyCheckToIncidents`, so a failed manual check opens an incident too. */
  onCheckSaved?: OnCheckSaved;
  http?: HttpCheckDeps;
  /** Replaceable in tests. */
  check?: CheckRunnerDeps["check"];
}

/**
 * The manual check (POST /api/monitors/:id/checks). Uses the worker's own `checkMonitor()`, so
 * the URL safety rules, timeout, status rule and the one-transaction save are exactly the same.
 * It works on a paused monitor too, and does not change `next_check_at`.
 */
export function createManualCheckRunner(options: ManualCheckOptions): RunManualCheck {
  return async (monitor) => {
    const done = await checkMonitor(
      options,
      {
        id: monitor.id,
        url: monitor.url,
        httpMethod: monitor.httpMethod,
        timeoutMs: monitor.timeoutMs,
        expectedStatus: monitor.expectedStatus,
        claimedUntil: null, // a manual check takes no lease (PULSE-120)
      },
      "manual",
    );
    return done ? toCheckRecord(done.check) : null;
  };
}
