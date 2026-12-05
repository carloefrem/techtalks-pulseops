import { Router, type Request } from "express";
import { parseId } from "../../lib/ids.js";
import { validate } from "../../lib/validate.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import type { Resolver } from "../../monitoring/urlPolicy.js";
import type { SessionConfig } from "../auth/session.js";
import type { MonitorRepository } from "./monitor.repository.js";
import { CreateMonitorBody, UpdateMonitorBody } from "./monitors.schemas.js";
import { MONITOR_NOT_FOUND, MonitorsService, toPublicMonitor } from "./monitors.service.js";

export interface MonitorDeps {
  monitors: MonitorRepository;
  /** DNS resolver for the URL safety check. Tests pass a fake one so they need no network. */
  resolve?: Resolver;
}

/** A malformed {id} behaves exactly like a missing one: 404 NOT_FOUND (docs/api/README.md §6.5). */
function monitorId(req: Request): bigint {
  const id = parseId(String(req.params.id));
  if (id === null) throw MONITOR_NOT_FOUND();
  return id;
}

/**
 * R2: monitor CRUD (PULSE-89, docs/api/README.md §5.3). Mounted under /api.
 * Every route needs a session, and every query is scoped to the signed-in user (BR-01):
 * another user's monitor returns 404, never 403, so its existence isn't revealed.
 */
export function createMonitorsRouter({ monitors, resolve }: MonitorDeps, session: SessionConfig): Router {
  const service = new MonitorsService(monitors, resolve);
  const router = Router();
  router.use("/monitors", requireAuth(session));

  router.get("/monitors", async (_req, res) => {
    const list = await service.list(res.locals.userId as bigint);
    res.status(200).json({ monitors: list.map(toPublicMonitor) });
  });

  router.post("/monitors", async (req, res) => {
    const input = validate(CreateMonitorBody, req.body);
    const monitor = await service.create(res.locals.userId as bigint, input);
    res.status(201).json({ monitor: toPublicMonitor(monitor) });
  });

  router.get("/monitors/:id", async (req, res) => {
    const monitor = await service.get(res.locals.userId as bigint, monitorId(req));
    res.status(200).json({ monitor: toPublicMonitor(monitor) });
  });

  router.patch("/monitors/:id", async (req, res) => {
    const id = monitorId(req);
    const input = validate(UpdateMonitorBody, req.body);
    const monitor = await service.update(res.locals.userId as bigint, id, input);
    res.status(200).json({ monitor: toPublicMonitor(monitor) });
  });

  router.delete("/monitors/:id", async (req, res) => {
    await service.delete(res.locals.userId as bigint, monitorId(req));
    res.status(204).end();
  });

  return router;
}
