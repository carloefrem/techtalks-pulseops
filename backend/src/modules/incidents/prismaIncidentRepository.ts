import type { PrismaClient } from "../../generated/prisma/client.js";
import type { IncidentSeverity } from "../../incidents/severity.js";
import type {
  IncidentListFilter,
  IncidentRecord,
  IncidentRepository,
  IncidentStatus,
  IncidentWithNotes,
  MonitorHealth,
  NoteRecord,
  ResolveResult,
} from "./incident.repository.js";

/** Columns read for every incident, joined with its monitor for name and health. */
const incidentSelect = {
  id: true,
  monitorId: true,
  status: true,
  severity: true,
  startedAt: true,
  recoveredAt: true,
  resolvedAt: true,
  cause: true,
  createdAt: true,
  monitor: { select: { name: true, currentStatus: true } },
} as const;

type IncidentRow = {
  id: bigint;
  monitorId: bigint;
  status: string;
  severity: string;
  startedAt: Date;
  recoveredAt: Date | null;
  resolvedAt: Date | null;
  cause: string | null;
  createdAt: Date;
  monitor: { name: string; currentStatus: string };
};

// The CHECK constraints guarantee these string columns only hold the listed values.
function toRecord(row: IncidentRow): IncidentRecord {
  return {
    id: row.id,
    monitorId: row.monitorId,
    monitorName: row.monitor.name,
    monitorCurrentStatus: row.monitor.currentStatus as MonitorHealth,
    status: row.status as IncidentStatus,
    severity: row.severity as IncidentSeverity,
    startedAt: row.startedAt,
    recoveredAt: row.recoveredAt,
    resolvedAt: row.resolvedAt,
    cause: row.cause,
    createdAt: row.createdAt,
  };
}

export class PrismaIncidentRepository implements IncidentRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async list(userId: bigint, filter: IncidentListFilter): Promise<IncidentRecord[]> {
    const rows = await this.prisma.incident.findMany({
      where: {
        monitor: { userId },
        ...(filter.monitorId !== undefined ? { monitorId: filter.monitorId } : {}),
        ...(filter.status ? { status: filter.status } : {}),
        ...(filter.before ? { startedAt: { lt: filter.before } } : {}),
      },
      orderBy: [{ startedAt: "desc" }, { id: "desc" }],
      take: filter.limit,
      select: incidentSelect,
    });
    return rows.map(toRecord);
  }

  async ownsMonitor(userId: bigint, monitorId: bigint): Promise<boolean> {
    const monitor = await this.prisma.monitor.findFirst({ where: { id: monitorId, userId }, select: { id: true } });
    return monitor !== null;
  }

  async findById(userId: bigint, id: bigint): Promise<IncidentWithNotes | null> {
    const row = await this.prisma.incident.findFirst({
      where: { id, monitor: { userId } },
      select: {
        ...incidentSelect,
        notes: { orderBy: [{ createdAt: "asc" }, { id: "asc" }], select: { id: true, body: true, createdAt: true } },
      },
    });
    return row ? { ...toRecord(row), notes: row.notes } : null;
  }

  async addNote(userId: bigint, incidentId: bigint, body: string): Promise<NoteRecord | null> {
    // One statement: the ownership check and the insert can't be split by a concurrent delete.
    const rows = await this.prisma.$queryRaw<{ id: bigint; body: string; created_at: Date }[]>`
      INSERT INTO incident_notes (incident_id, body)
      SELECT i.id, ${body}
      FROM incidents i JOIN monitors m ON m.id = i.monitor_id
      WHERE i.id = ${incidentId} AND m.user_id = ${userId}
      RETURNING id, body, created_at`;
    const row = rows[0];
    return row ? { id: row.id, body: row.body, createdAt: row.created_at } : null;
  }

  async resolve(userId: bigint, id: bigint): Promise<ResolveResult> {
    // One conditional UPDATE, so a check that lands mid-request or a double click can't break BR-04.
    // GREATEST keeps resolved_at >= recovered_at (incidents_resolve_needs_recovery) even if the
    // worker's clock is slightly ahead of the database's.
    const updated = await this.prisma.$executeRaw`
      UPDATE incidents i
      SET status = 'resolved', resolved_at = GREATEST(now(), i.recovered_at), updated_at = now()
      FROM monitors m
      WHERE i.id = ${id} AND m.id = i.monitor_id AND m.user_id = ${userId}
        AND i.status = 'open' AND m.current_status = 'up' AND i.recovered_at IS NOT NULL`;

    if (updated === 1) {
      const incident = await this.findById(userId, id);
      // Only possible if the monitor was deleted right after resolving.
      return incident ? { kind: "resolved", incident } : { kind: "not_found" };
    }

    // Nothing changed: find out why, for the right error code.
    const current = await this.prisma.incident.findFirst({ where: { id, monitor: { userId } }, select: { status: true } });
    if (!current) return { kind: "not_found" };
    if (current.status === "resolved") return { kind: "already_resolved" };
    // Open, but the monitor isn't up or no successful check has been recorded since the failure.
    return { kind: "still_down" };
  }
}
