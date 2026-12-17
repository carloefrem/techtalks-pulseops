import { Router, type Request } from "express";
import { idToString, parseId } from "../../lib/ids.js";
import { validate } from "../../lib/validate.js";
import { requireAuth } from "../../middleware/requireAuth.js";
import { manualCheckRateLimiter, type RateLimitSettings } from "../../middleware/security.js";
import type { SessionConfig } from "../auth/session.js";
import type { MonitorRepository } from "../monitors/monitor.repository.js";
import { MONITOR_NOT_FOUND, toPublicMonitor } from "../monitors/monitors.service.js";
import type { CheckHistoryRepository, CheckRecord, RunManualCheck } from "./check.repository.js";
import { CheckHistoryQuery } from "./checks.schemas.js";

export interface CheckDeps {
  history: CheckHistoryRepository;
  runCheck: RunManualCheck;
  /** Overrides the manual check rate limit (6 per minute per user); tests use a small one. */
  manualCheckRateLimit?: RateLimitSettings;
}

/** The CheckResult object the API returns (openapi.yaml). IDs are strings. */
export function toPublicCheck(c: CheckRecord) {
  return {
    id: idToString(c.id),
    monitorId: idToString(c.monitorId),
    checkedAt: c.checkedAt.toISOString(),
    isUp: c.isUp,
    httpStatus: c.httpStatus,
    responseTimeMs: c.responseTimeMs,
    durationMs: c.durationMs,
    errorMessage: c.errorMessage,
  };
}

/** A malformed {id} behaves exactly like a missing one: 404 NOT_FOUND (docs/api/README.md §6.5). */
function monitorId(req: Request): bigint {
  const id = parseId(String(req.params.id));
  if (id === null) throw MONITOR_NOT_FOUND();
  return id;
}

/**
 * R3 check routes (PULSE-92, docs/api/README.md §5.4). Mounted under /api.
 * - GET  /monitors/:id/checks: history, newest first, paged with `limit` and `before`.
 * - POST /monitors/:id/checks: run a check now and wait for it. Rate limited per user.
 * Both need a session, and another user's monitor is a 404 (BR-01), never a 403.
 */
export function createChecksRouter(
  monitors: MonitorRepository,
  { history, runCheck, manualCheckRateLimit }: CheckDeps,
  session: SessionConfig,
): Router {
  const router = Router();
  router.use("/monitors/:id/checks", requireAuth(session));

  router.get("/monitors/:id/checks", async (req, res) => {
    const userId = res.locals.userId as bigint;
    const id = monitorId(req);
    const { limit, before } = validate(CheckHistoryQuery, req.query);
    if (!(await monitors.findForUser(userId, id))) throw MONITOR_NOT_FOUND();

    // One extra row tells us whether an older page exists. The cursor is a timestamp (the API
    // contract), so two checks with the exact same millisecond on a page boundary could hide
    // the second one; with one worker claim per slot that does not happen in practice.
    const rows = await history.listForMonitor(id, { limit: limit + 1, before });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    res.status(200).json({
      checks: page.map(toPublicCheck),
      nextBefore: rows.length > limit && last ? last.checkedAt.toISOString() : null,
    });
  });

  // The limiter runs after requireAuth, so it counts per signed-in user, not per IP.
  router.post("/monitors/:id/checks", manualCheckRateLimiter(manualCheckRateLimit), async (req, res) => {
    const userId = res.locals.userId as bigint;
    const id = monitorId(req);
    const monitor = await monitors.findForUser(userId, id);
    if (!monitor) throw MONITOR_NOT_FOUND();

    const check = await runCheck(monitor);
    // Re-read, so the response has the new status, latestCheck and openIncidentId.
    const updated = check ? await monitors.findForUser(userId, id) : null;
    if (!check || !updated) throw MONITOR_NOT_FOUND(); // deleted while the check ran
    res.status(201).json({ check: toPublicCheck(check), monitor: toPublicMonitor(updated) });
  });

  return router;
}
