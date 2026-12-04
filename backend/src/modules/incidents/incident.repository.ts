import type { IncidentSeverity } from "../../incidents/severity.js";

/**
 * What the incidents module needs from storage. The real implementation uses Prisma
 * (prismaIncidentRepository.ts); tests can pass an in-memory one, so the HTTP behaviour
 * is tested without a database and the SQL is tested separately (incidents.db.test.ts).
 *
 * Every method takes the signed-in user's ID and only sees incidents of that user's
 * monitors (BR-01): another user's incident behaves exactly like a missing one.
 */
export type IncidentStatus = "open" | "resolved";
export type MonitorHealth = "unknown" | "up" | "down";

export interface IncidentRecord {
  id: bigint;
  monitorId: bigint;
  monitorName: string;
  monitorCurrentStatus: MonitorHealth;
  status: IncidentStatus;
  severity: IncidentSeverity;
  startedAt: Date;
  /** Recovery evidence from a successful check (internal: decides whether resolve is allowed). */
  recoveredAt: Date | null;
  resolvedAt: Date | null;
  cause: string | null;
  createdAt: Date;
}

export interface NoteRecord {
  id: bigint;
  body: string;
  createdAt: Date;
}

export interface IncidentWithNotes extends IncidentRecord {
  /** Oldest first. */
  notes: NoteRecord[];
}

export interface IncidentListFilter {
  status?: IncidentStatus;
  monitorId?: bigint;
  /** Only incidents that started strictly before this time (the `before` cursor). */
  before?: Date;
  /** Maximum rows to return. */
  limit: number;
}

export type ResolveResult =
  | { kind: "resolved"; incident: IncidentWithNotes }
  | { kind: "not_found" }
  | { kind: "already_resolved" }
  | { kind: "still_down" };

export interface IncidentRepository {
  /** Newest `startedAt` first (ties broken by newest id). */
  list(userId: bigint, filter: IncidentListFilter): Promise<IncidentRecord[]>;
  /** True when the user owns a monitor with this ID (used by the `monitorId` filter). */
  ownsMonitor(userId: bigint, monitorId: bigint): Promise<boolean>;
  findById(userId: bigint, id: bigint): Promise<IncidentWithNotes | null>;
  /** `body` is already trimmed and 1–2000 characters. Null when the incident isn't the user's. */
  addNote(userId: bigint, incidentId: bigint, body: string): Promise<NoteRecord | null>;
  /**
   * Resolves the incident atomically, only if it is open, its monitor is `up` and there is
   * recovery evidence (`recoveredAt`), as BR-04 and the `incidents_resolve_needs_recovery`
   * CHECK constraint require. Otherwise reports why not.
   */
  resolve(userId: bigint, id: bigint): Promise<ResolveResult>;
}
