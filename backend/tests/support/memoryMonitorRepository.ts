import {
  DuplicateMonitorError,
  type MonitorChanges,
  type MonitorRecord,
  type MonitorRepository,
  type NewMonitor,
} from "../../src/modules/monitors/monitor.repository.js";

/**
 * In-memory MonitorRepository for HTTP tests. Mirrors the database rules that matter for R2:
 * UNIQUE (user_id, url_normalized), UNIQUE (user_id, name), the column defaults, ordering by
 * name, and owner scoping. The real SQL is covered by tests/integration/monitors.db.test.ts.
 */
export class MemoryMonitorRepository implements MonitorRepository {
  private readonly rows = new Map<bigint, MonitorRecord & { urlNormalized: string }>();
  private nextId = 1n;

  private clash(userId: bigint, field: "url" | "name", value: string, selfId?: bigint): boolean {
    for (const m of this.rows.values()) {
      if (m.userId !== userId || m.id === selfId) continue;
      if (field === "url" ? m.urlNormalized === value : m.name === value) return true;
    }
    return false;
  }

  private copy(m: MonitorRecord & { urlNormalized: string }): MonitorRecord {
    const { urlNormalized: _unused, ...rest } = m;
    return { ...rest };
  }

  async listForUser(userId: bigint): Promise<MonitorRecord[]> {
    return [...this.rows.values()]
      .filter((m) => m.userId === userId)
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : Number(a.id - b.id)))
      .map((m) => this.copy(m));
  }

  async findForUser(userId: bigint, id: bigint): Promise<MonitorRecord | null> {
    const m = this.rows.get(id);
    return m && m.userId === userId ? this.copy(m) : null;
  }

  async findByNormalizedUrl(userId: bigint, urlNormalized: string): Promise<MonitorRecord | null> {
    const m = [...this.rows.values()].find((r) => r.userId === userId && r.urlNormalized === urlNormalized);
    return m ? this.copy(m) : null;
  }

  async create(userId: bigint, monitor: NewMonitor): Promise<MonitorRecord> {
    if (this.clash(userId, "url", monitor.urlNormalized)) throw new DuplicateMonitorError("url");
    if (this.clash(userId, "name", monitor.name)) throw new DuplicateMonitorError("name");
    const now = new Date();
    const row = {
      id: this.nextId++,
      userId,
      name: monitor.name,
      url: monitor.url,
      urlNormalized: monitor.urlNormalized,
      httpMethod: monitor.httpMethod ?? "GET",
      intervalSeconds: monitor.intervalSeconds ?? 300,
      timeoutMs: monitor.timeoutMs ?? 10000,
      expectedStatus: monitor.expectedStatus ?? null,
      isActive: true,
      currentStatus: "unknown" as const,
      lastCheckedAt: null,
      nextCheckAt: now,
      createdAt: now,
      updatedAt: now,
      latestCheck: null,
      openIncidentId: null,
    };
    this.rows.set(row.id, row);
    return this.copy(row);
  }

  async update(userId: bigint, id: bigint, changes: MonitorChanges): Promise<MonitorRecord | null> {
    const m = this.rows.get(id);
    if (!m || m.userId !== userId) return null;
    if (changes.urlNormalized !== undefined && this.clash(userId, "url", changes.urlNormalized, id)) {
      throw new DuplicateMonitorError("url");
    }
    if (changes.name !== undefined && this.clash(userId, "name", changes.name, id)) {
      throw new DuplicateMonitorError("name");
    }
    const updated = { ...m, ...changes, updatedAt: new Date() };
    this.rows.set(id, updated);
    return this.copy(updated);
  }

  async delete(userId: bigint, id: bigint): Promise<boolean> {
    const m = this.rows.get(id);
    if (!m || m.userId !== userId) return false;
    this.rows.delete(id);
    return true;
  }
}
