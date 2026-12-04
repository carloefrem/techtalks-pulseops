import { Router, type Request } from "express";
import { parseId } from "../../lib/ids.js";
import { validate } from "../../lib/validate.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import type { SessionConfig } from "../auth/session.js";
import type { IncidentRepository } from "./incident.repository.js";
import { AddNoteBody, ListIncidentsQuery } from "./incidents.schemas.js";
import {
  INCIDENT_NOT_FOUND,
  IncidentsService,
  toPublicIncident,
  toPublicIncidentWithNotes,
  toPublicNote,
} from "./incidents.service.js";

export interface IncidentDeps {
  incidents: IncidentRepository;
}

/** A malformed {id} behaves exactly like a missing one: 404 NOT_FOUND (docs/api/README.md §6.5). */
function incidentId(req: Request): bigint {
  const id = parseId(String(req.params.id));
  if (id === null) throw INCIDENT_NOT_FOUND();
  return id;
}

/**
 * R5: incidents (PULSE-94, docs/api/README.md §5.5). Mounted under /api.
 * Every route needs a session, and every query is scoped to the signed-in user (BR-01):
 * another user's incident returns 404, never 403, so its existence isn't revealed.
 */
export function createIncidentsRouter({ incidents }: IncidentDeps, session: SessionConfig): Router {
  const service = new IncidentsService(incidents);
  const router = Router();
  router.use("/incidents", requireAuth(session));

  router.get("/incidents", async (req, res) => {
    const input = validate(ListIncidentsQuery, req.query);
    const page = await service.list(res.locals.userId as bigint, input);
    res.status(200).json({ incidents: page.incidents.map(toPublicIncident), nextBefore: page.nextBefore });
  });

  router.get("/incidents/:id", async (req, res) => {
    const incident = await service.get(res.locals.userId as bigint, incidentId(req));
    res.status(200).json({ incident: toPublicIncidentWithNotes(incident) });
  });

  router.post("/incidents/:id/notes", async (req, res) => {
    const id = incidentId(req);
    const { body } = validate(AddNoteBody, req.body);
    const note = await service.addNote(res.locals.userId as bigint, id, body);
    res.status(201).json({ note: toPublicNote(note) });
  });

  // No request body: the action is the whole request.
  router.post("/incidents/:id/resolve", async (req, res) => {
    const incident = await service.resolve(res.locals.userId as bigint, incidentId(req));
    res.status(200).json({ incident: toPublicIncidentWithNotes(incident) });
  });

  return router;
}
