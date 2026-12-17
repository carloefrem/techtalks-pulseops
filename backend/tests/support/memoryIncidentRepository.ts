import type {
  IncidentListFilter,
  IncidentRecord,
  IncidentRepository,
  IncidentStatus,
  IncidentWithNotes,
  MonitorHealth,
  NoteRecord,
  ResolveResult,
} from "../../src/modules/incidents/incident.repository.js";
import type { IncidentSeverity } from "../../src/incidents/severity.js";

interface StoredMonitor {
  id: bigint;
  userId: bigint;
  name: string;
  currentStatus: MonitorHealth;
}

interface StoredIncident {
  id: bigint;
  monitorId: bigint;
  status: IncidentStatus;
  severity: IncidentSeverity;
  startedAt: Date;
  recoveredAt: Date | null;
  resolvedAt: Date | null;
  cause: string | null;
  createdAt: Date;
}

/**
 * In-memory IncidentRepository for HTTP tests. It follows the same rules as
 * PrismaIncidentRepository (ownership, ordering, resolve conditions); the SQL
 * itself is tested in incidents.db.test.ts.
 */
export class MemoryIncidentRepository implements IncidentRepository {
  private monitors = new Map<bigint, StoredMonitor>();
  private incidents = new Map<bigint, StoredIncident>();
  private notes = new Map<bigint, (NoteRecord & { incidentId: bigint })[]>();
  private nextId = 1n;
  private clock = Date.parse("2026-12-01T00:00:00.000Z");

  /** Empties the store between tests (the app keeps the same instance). */
  reset(): void {
    this.monitors.clear();
    this.incidents.clear();
    this.notes.clear();
  }

  /** Strictly increasing timestamps, so ordering in tests never depends on timing. */
  private tick(): Date {
    this.clock += 1000;
    return new Date(this.clock);
  }

  addMonitor(userId: bigint, name: string, currentStatus: MonitorHealth = "down"): bigint {
    const id = this.nextId++;
    this.monitors.set(id, { id, userId, name, currentStatus });
    return id;
  }

  setMonitorStatus(monitorId: bigint, currentStatus: MonitorHealth): void {
    const monitor = this.monitors.get(monitorId);
    if (!monitor) throw new Error(`No monitor ${monitorId}`);
    monitor.currentStatus = currentStatus;
  }

  addIncident(
    monitorId: bigint,
    fields: Partial<Pick<StoredIncident, "status" | "severity" | "startedAt" | "recoveredAt" | "resolvedAt" | "cause">> = {},
  ): bigint {
    const id = this.nextId++;
    const startedAt = fields.startedAt ?? this.tick();
    this.incidents.set(id, {
      id,
      monitorId,
      status: fields.status ?? "open",
      severity: fields.severity ?? "critical",
      startedAt,
      recoveredAt: fields.recoveredAt ?? null,
      resolvedAt: fields.resolvedAt ?? null,
      cause: fields.cause ?? "Timed out after 10000 ms",
      createdAt: startedAt,
    });
    return id;
  }

  /** Recovery evidence, as the check pipeline records it after a successful check. */
  markRecovered(incidentId: bigint): void {
    const incident = this.incidents.get(incidentId);
    if (!incident) throw new Error(`No incident ${incidentId}`);
    incident.recoveredAt = this.tick();
  }

  private owned(userId: bigint, incidentId: bigint): StoredIncident | null {
    const incident = this.incidents.get(incidentId);
    if (!incident) return null;
    return this.monitors.get(incident.monitorId)?.userId === userId ? incident : null;
  }

  private toRecord(incident: StoredIncident): IncidentRecord {
    const monitor = this.monitors.get(incident.monitorId)!;
    return { ...incident, monitorName: monitor.name, monitorCurrentStatus: monitor.currentStatus };
  }

  private withNotes(incident: StoredIncident): IncidentWithNotes {
    const notes = (this.notes.get(incident.id) ?? []).map(({ id, body, createdAt }) => ({ id, body, createdAt }));
    return { ...this.toRecord(incident), notes };
  }

  async list(userId: bigint, filter: IncidentListFilter): Promise<IncidentRecord[]> {
    return [...this.incidents.values()]
      .filter((i) => this.monitors.get(i.monitorId)?.userId === userId)
      .filter((i) => filter.monitorId === undefined || i.monitorId === filter.monitorId)
      .filter((i) => !filter.status || i.status === filter.status)
      .filter((i) => !filter.before || i.startedAt < filter.before)
      .sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime() || Number(b.id - a.id))
      .slice(0, filter.limit)
      .map((i) => this.toRecord(i));
  }

  async ownsMonitor(userId: bigint, monitorId: bigint): Promise<boolean> {
    return this.monitors.get(monitorId)?.userId === userId;
  }

  async findById(userId: bigint, id: bigint): Promise<IncidentWithNotes | null> {
    const incident = this.owned(userId, id);
    return incident ? this.withNotes(incident) : null;
  }

  async addNote(userId: bigint, incidentId: bigint, body: string): Promise<NoteRecord | null> {
    if (!this.owned(userId, incidentId)) return null;
    const note = { id: this.nextId++, incidentId, body, createdAt: this.tick() };
    this.notes.set(incidentId, [...(this.notes.get(incidentId) ?? []), note]);
    return { id: note.id, body: note.body, createdAt: note.createdAt };
  }

  async resolve(userId: bigint, id: bigint): Promise<ResolveResult> {
    const incident = this.owned(userId, id);
    if (!incident) return { kind: "not_found" };
    if (incident.status === "resolved") return { kind: "already_resolved" };
    const monitor = this.monitors.get(incident.monitorId)!;
    if (monitor.currentStatus !== "up" || incident.recoveredAt === null) return { kind: "still_down" };
    incident.status = "resolved";
    incident.resolvedAt = this.tick();
    return { kind: "resolved", incident: this.withNotes(incident) };
  }
}
