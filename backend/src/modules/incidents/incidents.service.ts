import { ApiError } from "../../lib/apiError.js";
import { idToString, parseId } from "../../lib/ids.js";
import type { IncidentRecord, IncidentRepository, IncidentWithNotes, NoteRecord } from "./incident.repository.js";
import { DEFAULT_PAGE_SIZE, type ListIncidentsInput } from "./incidents.schemas.js";

export const INCIDENT_NOT_FOUND = () => new ApiError(404, "NOT_FOUND", "Incident not found");
const MONITOR_NOT_FOUND = () => new ApiError(404, "NOT_FOUND", "Monitor not found");

/** Messages from the openapi.yaml examples for 409 on POST /incidents/{id}/resolve. */
const MONITOR_STILL_DOWN = () =>
  new ApiError(409, "MONITOR_STILL_DOWN", "The endpoint is still failing. Resolve the incident after it recovers.");
const INCIDENT_ALREADY_RESOLVED = () => new ApiError(409, "INCIDENT_ALREADY_RESOLVED", "This incident is already resolved");

/** IncidentSummary in openapi.yaml: IDs as strings, timestamps as ISO 8601, empty values as null. */
export function toPublicIncident(incident: IncidentRecord) {
  return {
    id: idToString(incident.id),
    monitorId: idToString(incident.monitorId),
    monitorName: incident.monitorName,
    monitorCurrentStatus: incident.monitorCurrentStatus,
    status: incident.status,
    severity: incident.severity,
    startedAt: incident.startedAt.toISOString(),
    resolvedAt: incident.resolvedAt ? incident.resolvedAt.toISOString() : null,
    cause: incident.cause,
    createdAt: incident.createdAt.toISOString(),
  };
}

export function toPublicNote(note: NoteRecord) {
  return { id: idToString(note.id), body: note.body, createdAt: note.createdAt.toISOString() };
}

/** Incident in openapi.yaml: the summary plus its notes, oldest first. */
export function toPublicIncidentWithNotes(incident: IncidentWithNotes) {
  return { ...toPublicIncident(incident), notes: incident.notes.map(toPublicNote) };
}

/**
 * R5 for the owner: list, read, add notes, resolve (PULSE-94, docs/api/README.md §5.5).
 * Opening incidents and recording recovery happen in the check pipeline instead
 * (src/incidents/incidentLifecycle.ts). Nothing here ever opens an incident, and only
 * resolve() closes one, at the user's request (BR-04).
 */
export class IncidentsService {
  constructor(private readonly incidents: IncidentRepository) {}

  async list(userId: bigint, input: ListIncidentsInput) {
    const limit = input.limit ?? DEFAULT_PAGE_SIZE;
    let monitorId: bigint | undefined;
    if (input.monitorId !== undefined) {
      // §6.5: a malformed monitorId behaves like a missing one, and so does another user's monitor (BR-01).
      const parsed = parseId(input.monitorId);
      if (parsed === null || !(await this.incidents.ownsMonitor(userId, parsed))) throw MONITOR_NOT_FOUND();
      monitorId = parsed;
    }

    // One extra row tells us whether another page exists, so the last page returns nextBefore: null.
    const rows = await this.incidents.list(userId, { status: input.status, monitorId, before: input.before, limit: limit + 1 });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    const nextBefore = rows.length > limit && last ? last.startedAt.toISOString() : null;
    return { incidents: page, nextBefore };
  }

  async get(userId: bigint, id: bigint): Promise<IncidentWithNotes> {
    const incident = await this.incidents.findById(userId, id);
    if (!incident) throw INCIDENT_NOT_FOUND();
    return incident;
  }

  async addNote(userId: bigint, id: bigint, body: string): Promise<NoteRecord> {
    // Notes are allowed on resolved incidents too (docs/api/README.md Q6).
    const note = await this.incidents.addNote(userId, id, body);
    if (!note) throw INCIDENT_NOT_FOUND();
    return note;
  }

  async resolve(userId: bigint, id: bigint): Promise<IncidentWithNotes> {
    const result = await this.incidents.resolve(userId, id);
    switch (result.kind) {
      case "resolved":
        return result.incident;
      case "not_found":
        throw INCIDENT_NOT_FOUND();
      case "already_resolved":
        throw INCIDENT_ALREADY_RESOLVED();
      case "still_down":
        throw MONITOR_STILL_DOWN();
    }
  }
}
