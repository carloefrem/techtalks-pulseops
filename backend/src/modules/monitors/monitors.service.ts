import { ApiError } from "../../lib/apiError.js";
import { idToString } from "../../lib/ids.js";
import { assertSafeMonitorUrl, systemResolver, type Resolver } from "../../monitoring/urlPolicy.js";
import type { CreateMonitorInput, UpdateMonitorInput } from "./monitors.schemas.js";
import { normalizeMonitorUrl } from "./normalizeUrl.js";
import {
  DuplicateMonitorError,
  type MonitorChanges,
  type MonitorRecord,
  type MonitorRepository,
} from "./monitor.repository.js";

/** The Monitor object the API returns (docs/api/README.md §5.3). IDs are strings. */
export interface PublicMonitor {
  id: string;
  name: string;
  url: string;
  httpMethod: string;
  intervalSeconds: number;
  timeoutMs: number;
  expectedStatus: number | null;
  isActive: boolean;
  currentStatus: string;
  lastCheckedAt: string | null;
  nextCheckAt: string;
  latestCheck: {
    id: string;
    monitorId: string;
    checkedAt: string;
    isUp: boolean;
    httpStatus: number | null;
    responseTimeMs: number | null;
    durationMs: number;
    errorMessage: string | null;
  } | null;
  openIncidentId: string | null;
  createdAt: string;
  updatedAt: string;
}

export function toPublicMonitor(m: MonitorRecord): PublicMonitor {
  return {
    id: idToString(m.id),
    name: m.name,
    url: m.url,
    httpMethod: m.httpMethod,
    intervalSeconds: m.intervalSeconds,
    timeoutMs: m.timeoutMs,
    expectedStatus: m.expectedStatus,
    isActive: m.isActive,
    currentStatus: m.currentStatus,
    lastCheckedAt: m.lastCheckedAt?.toISOString() ?? null,
    nextCheckAt: m.nextCheckAt.toISOString(),
    latestCheck: m.latestCheck
      ? {
          id: idToString(m.latestCheck.id),
          monitorId: idToString(m.latestCheck.monitorId),
          checkedAt: m.latestCheck.checkedAt.toISOString(),
          isUp: m.latestCheck.isUp,
          httpStatus: m.latestCheck.httpStatus,
          responseTimeMs: m.latestCheck.responseTimeMs,
          durationMs: m.latestCheck.durationMs,
          errorMessage: m.latestCheck.errorMessage,
        }
      : null,
    openIncidentId: m.openIncidentId === null ? null : idToString(m.openIncidentId),
    createdAt: m.createdAt.toISOString(),
    updatedAt: m.updatedAt.toISOString(),
  };
}

export const MONITOR_NOT_FOUND = () => new ApiError(404, "NOT_FOUND", "Monitor not found");

export class MonitorsService {
  constructor(
    private readonly monitors: MonitorRepository,
    private readonly resolve: Resolver = systemResolver,
  ) {}

  list(userId: bigint): Promise<MonitorRecord[]> {
    return this.monitors.listForUser(userId);
  }

  async get(userId: bigint, id: bigint): Promise<MonitorRecord> {
    const monitor = await this.monitors.findForUser(userId, id);
    if (!monitor) throw MONITOR_NOT_FOUND();
    return monitor;
  }

  async create(userId: bigint, input: CreateMonitorInput): Promise<MonitorRecord> {
    // BR-02: never save a URL that points at a private or internal address (400 UNSAFE_URL).
    await assertSafeMonitorUrl(input.url, this.resolve);
    const urlNormalized = normalizeMonitorUrl(input.url);
    try {
      return await this.monitors.create(userId, { ...input, urlNormalized });
    } catch (error) {
      throw await this.toConflict(error, userId, urlNormalized);
    }
  }

  async update(userId: bigint, id: bigint, input: UpdateMonitorInput): Promise<MonitorRecord> {
    // Ownership first: someone else's monitor is a 404, even if the new URL would be unsafe.
    await this.get(userId, id);

    const changes: MonitorChanges = { ...input } as MonitorChanges;
    if (input.url !== undefined) {
      await assertSafeMonitorUrl(input.url, this.resolve);
      changes.urlNormalized = normalizeMonitorUrl(input.url);
    }
    try {
      const updated = await this.monitors.update(userId, id, changes);
      if (!updated) throw MONITOR_NOT_FOUND();
      return updated;
    } catch (error) {
      throw await this.toConflict(error, userId, changes.urlNormalized);
    }
  }

  async delete(userId: bigint, id: bigint): Promise<void> {
    if (!(await this.monitors.delete(userId, id))) throw MONITOR_NOT_FOUND();
  }

  /** 409 DUPLICATE_MONITOR_URL / DUPLICATE_MONITOR_NAME, worded like openapi.yaml MonitorConflict. */
  private async toConflict(error: unknown, userId: bigint, urlNormalized?: string): Promise<unknown> {
    if (!(error instanceof DuplicateMonitorError)) return error;
    if (error.field === "name") {
      return new ApiError(409, "DUPLICATE_MONITOR_NAME", "You already have a monitor with this name", [
        { field: "name", message: "already used" },
      ]);
    }
    const existing = urlNormalized ? await this.monitors.findByNormalizedUrl(userId, urlNormalized) : null;
    return new ApiError(409, "DUPLICATE_MONITOR_URL", "You already monitor this URL", [
      { field: "url", message: existing ? `already monitored by "${existing.name}"` : "already monitored" },
    ]);
  }
}
