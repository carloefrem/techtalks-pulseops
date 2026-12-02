/**
 * What the monitors module needs from storage. The real implementation uses Prisma
 * (prismaMonitorRepository.ts); HTTP tests use an in-memory one (tests/support).
 *
 * Every method takes the signed-in user's ID and only ever reads or changes that user's
 * monitors (BR-01). A monitor that belongs to someone else behaves exactly like one that
 * doesn't exist.
 */
export type HttpMethod = "GET" | "HEAD";
export type MonitorStatus = "unknown" | "up" | "down";

export interface LatestCheckRecord {
  id: bigint;
  monitorId: bigint;
  checkedAt: Date;
  isUp: boolean;
  httpStatus: number | null;
  responseTimeMs: number | null;
  durationMs: number;
  errorMessage: string | null;
}

export interface MonitorRecord {
  id: bigint;
  userId: bigint;
  name: string;
  url: string;
  httpMethod: HttpMethod;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: number | null;
  isActive: boolean;
  currentStatus: MonitorStatus;
  lastCheckedAt: Date | null;
  nextCheckAt: Date;
  createdAt: Date;
  updatedAt: Date;
  latestCheck: LatestCheckRecord | null;
  openIncidentId: bigint | null;
}

/** Fields a create or update may set. `url` and `urlNormalized` always change together. */
export interface MonitorFields {
  name: string;
  url: string;
  urlNormalized: string;
  httpMethod: HttpMethod;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: number | null;
  isActive: boolean;
}

export type NewMonitor = Pick<MonitorFields, "name" | "url" | "urlNormalized"> &
  Partial<Omit<MonitorFields, "name" | "url" | "urlNormalized" | "isActive">>;

export type MonitorChanges = Partial<MonitorFields>;

export interface MonitorRepository {
  /** The user's monitors, ordered by name. */
  listForUser(userId: bigint): Promise<MonitorRecord[]>;
  findForUser(userId: bigint, id: bigint): Promise<MonitorRecord | null>;
  /** The user's monitor with this normalized URL, if any (for the 409 message). */
  findByNormalizedUrl(userId: bigint, urlNormalized: string): Promise<MonitorRecord | null>;
  /** @throws DuplicateMonitorError when the name or normalized URL is already used by this user. */
  create(userId: bigint, monitor: NewMonitor): Promise<MonitorRecord>;
  /** Null when the monitor doesn't exist for this user. @throws DuplicateMonitorError */
  update(userId: bigint, id: bigint, changes: MonitorChanges): Promise<MonitorRecord | null>;
  /** False when the monitor doesn't exist for this user. Checks, incidents and notes cascade. */
  delete(userId: bigint, id: bigint): Promise<boolean>;
}

/** The database's UNIQUE (user_id, url_normalized) or UNIQUE (user_id, name) rejected the write. */
export class DuplicateMonitorError extends Error {
  readonly field: "url" | "name";

  constructor(field: "url" | "name") {
    super(`Duplicate monitor ${field}`);
    this.name = "DuplicateMonitorError";
    this.field = field;
  }
}
