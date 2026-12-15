import type { LatestCheckRecord, MonitorRecord } from "../monitors/monitor.repository.js";

/**
 * What the checks module needs (R3, PULSE-92). The real implementations use Prisma
 * (prismaCheckRepository.ts); HTTP tests pass in-memory fakes.
 */
export type CheckRecord = LatestCheckRecord;

export interface CheckPageQuery {
  /** Page size, 1–500. */
  limit: number;
  /** Only checks with `checkedAt` strictly older than this. */
  before?: Date;
}

export interface CheckHistoryRepository {
  /**
   * Checks of ONE monitor, newest first (`checkedAt` desc, then `id` desc), at most `limit` rows.
   * The caller has already made sure the monitor belongs to the signed-in user.
   */
  listForMonitor(monitorId: bigint, query: CheckPageQuery): Promise<CheckRecord[]>;
}

/**
 * Runs a manual check of the monitor now and saves it, with the same rules as the scheduled
 * worker. Null when the monitor was deleted while the check ran.
 */
export type RunManualCheck = (monitor: MonitorRecord) => Promise<CheckRecord | null>;
