import type { PrismaClient } from "../../generated/prisma/client.js";
import {
  DuplicateMonitorError,
  type HttpMethod,
  type MonitorChanges,
  type MonitorRecord,
  type MonitorRepository,
  type MonitorStatus,
  type NewMonitor,
} from "./monitor.repository.js";

/** Columns plus the newest check and the open incident, so the dashboard needs one request. */
const INCLUDE = {
  checkResults: { orderBy: { checkedAt: "desc" }, take: 1 },
  incidents: { where: { status: "open" }, select: { id: true }, take: 1 },
} as const;

type Row = Awaited<ReturnType<PrismaClient["monitor"]["findFirstOrThrow"]>> & {
  checkResults: {
    id: bigint;
    monitorId: bigint;
    checkedAt: Date;
    outcome: string;
    isUp: boolean | null;
    httpStatus: number | null;
    responseTimeMs: number | null;
    durationMs: number;
    errorMessage: string | null;
  }[];
  incidents: { id: bigint }[];
};

function toRecord(row: Row): MonitorRecord {
  const check = row.checkResults[0];
  return {
    id: row.id,
    userId: row.userId,
    name: row.name,
    url: row.url,
    httpMethod: row.httpMethod as HttpMethod,
    intervalSeconds: row.intervalSeconds,
    timeoutMs: row.timeoutMs,
    expectedStatus: row.expectedStatus,
    isActive: row.isActive,
    currentStatus: row.currentStatus as MonitorStatus,
    lastCheckedAt: row.lastCheckedAt,
    nextCheckAt: row.nextCheckAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    latestCheck: check
      ? {
          id: check.id,
          monitorId: check.monitorId,
          checkedAt: check.checkedAt,
          // is_up is a generated column (outcome = 'up'); fall back to the outcome if it is null.
          isUp: check.isUp ?? check.outcome === "up",
          httpStatus: check.httpStatus,
          responseTimeMs: check.responseTimeMs,
          durationMs: check.durationMs,
          errorMessage: check.errorMessage,
        }
      : null,
    openIncidentId: row.incidents[0]?.id ?? null,
  };
}

/**
 * True when PostgreSQL rejected the write because of a unique constraint. Depending on how
 * Prisma maps the driver error we see P2002 or the raw PostgreSQL code 23505.
 */
function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: unknown; message?: unknown; meta?: unknown };
  if (e?.code === "P2002" || e?.code === "23505") return true;
  return `${String(e?.message ?? "")} ${JSON.stringify(e?.meta ?? {})}`.includes("23505");
}

/** Which constraint was hit, from the error text when Prisma includes it. */
function violatedField(error: unknown): "url" | "name" | null {
  const e = error as { message?: unknown; meta?: unknown };
  const text = `${String(e?.message ?? "")} ${JSON.stringify(e?.meta ?? {})}`;
  if (text.includes("monitors_user_url_uq") || text.includes("url_normalized") || text.includes("urlNormalized")) return "url";
  if (text.includes("monitors_user_name_uq")) return "name";
  return null;
}

export class PrismaMonitorRepository implements MonitorRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async listForUser(userId: bigint): Promise<MonitorRecord[]> {
    const rows = await this.prisma.monitor.findMany({ where: { userId }, include: INCLUDE, orderBy: [{ name: "asc" }, { id: "asc" }] });
    return rows.map((row) => toRecord(row as Row));
  }

  async findForUser(userId: bigint, id: bigint): Promise<MonitorRecord | null> {
    const row = await this.prisma.monitor.findFirst({ where: { id, userId }, include: INCLUDE });
    return row ? toRecord(row as Row) : null;
  }

  async findByNormalizedUrl(userId: bigint, urlNormalized: string): Promise<MonitorRecord | null> {
    const row = await this.prisma.monitor.findFirst({ where: { userId, urlNormalized }, include: INCLUDE });
    return row ? toRecord(row as Row) : null;
  }

  async create(userId: bigint, monitor: NewMonitor): Promise<MonitorRecord> {
    try {
      const row = await this.prisma.monitor.create({ data: { userId, ...monitor }, include: INCLUDE });
      return toRecord(row as Row);
    } catch (error) {
      throw await this.mapDuplicate(error, userId, monitor.urlNormalized);
    }
  }

  async update(userId: bigint, id: bigint, changes: MonitorChanges): Promise<MonitorRecord | null> {
    const existing = await this.prisma.monitor.findFirst({ where: { id, userId }, select: { id: true } });
    if (!existing) return null;
    try {
      const row = await this.prisma.monitor.update({
        where: { id },
        data: { ...changes, updatedAt: new Date() },
        include: INCLUDE,
      });
      return toRecord(row as Row);
    } catch (error) {
      throw await this.mapDuplicate(error, userId, changes.urlNormalized, id);
    }
  }

  async delete(userId: bigint, id: bigint): Promise<boolean> {
    // deleteMany with the owner in the filter: another user's monitor is never touched.
    const { count } = await this.prisma.monitor.deleteMany({ where: { id, userId } });
    return count > 0;
  }

  /** Turns a unique violation into DuplicateMonitorError; anything else is rethrown unchanged. */
  private async mapDuplicate(error: unknown, userId: bigint, urlNormalized?: string, selfId?: bigint): Promise<unknown> {
    if (!isUniqueViolation(error)) return error;
    const field = violatedField(error);
    if (field) return new DuplicateMonitorError(field);
    // The error didn't name the constraint: ask the database which one it was.
    if (urlNormalized) {
      const clash = await this.prisma.monitor.findFirst({
        where: { userId, urlNormalized, ...(selfId ? { NOT: { id: selfId } } : {}) },
        select: { id: true },
      });
      if (clash) return new DuplicateMonitorError("url");
    }
    return new DuplicateMonitorError("name");
  }
}
