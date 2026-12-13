import http from "node:http";
import https from "node:https";
import type { CheckOutcome } from "../incidents/severity.js";
import {
  HostLookupError,
  pinnedLookup,
  resolveSafeTarget,
  UnsafeUrlError,
  type Resolver,
  type SafeTarget,
} from "./urlPolicy.js";

/**
 * Performs ONE check of a monitor (R3, PULSE-92). Used by both the scheduled worker and the
 * manual check endpoint, so both follow the same result rules (PRD "Reliability" check).
 *
 * - The URL safety rules run again right before every request, and the request can only connect
 *   to the addresses that were just checked (`pinnedLookup`, PULSE-90). Redirects are never followed.
 * - `timeoutMs` bounds the WHOLE attempt: DNS, connect, TLS and waiting for the response headers.
 * - `responseTimeMs` and `httpStatus` are set only when an HTTP response arrived. Without one they
 *   are null and `errorMessage` says why; a missing response is never shown as a latency.
 * - `durationMs` is always recorded and is never smaller than `responseTimeMs`
 *   (database constraints check_results_response_iff_http and check_results_latency_le_duration).
 */
export interface CheckTarget {
  url: string;
  httpMethod: string;
  timeoutMs: number;
  /** null: any 2xx or 3xx counts as up (docs/api/README.md §6.4). */
  expectedStatus: number | null;
}

export interface HttpCheckResult {
  /** When the attempt STARTED (check_results.checked_at). */
  checkedAt: Date;
  outcome: CheckOutcome;
  httpStatus: number | null;
  durationMs: number;
  responseTimeMs: number | null;
  errorMessage: string | null;
}

export interface HttpCheckDeps {
  /** DNS resolver for the safety rules. Tests pass a fake one so they need no network. */
  resolve?: Resolver;
  /**
   * Replaces the safety check itself. ONLY for tests that point a check at a local test server,
   * which the real rules (correctly) block as loopback.
   */
  resolveTarget?: (url: string) => Promise<SafeTarget>;
  /** Clock, replaceable in tests. */
  now?: () => number;
}

const ERROR_MAX = 500; // check_results.error_message is VARCHAR(500)

/** The status rule: an explicit expected status must match exactly; otherwise 2xx/3xx is up. */
export function isUpStatus(status: number, expectedStatus: number | null): boolean {
  return expectedStatus === null ? status >= 200 && status < 400 : status === expectedStatus;
}

function truncate(message: string): string {
  return message.length > ERROR_MAX ? `${message.slice(0, ERROR_MAX - 1)}…` : message;
}

export async function runHttpCheck(monitor: CheckTarget, deps: HttpCheckDeps = {}): Promise<HttpCheckResult> {
  const now = deps.now ?? Date.now;
  const started = now();
  const checkedAt = new Date(started);
  const elapsed = () => Math.max(0, Math.round(now() - started));
  const failed = (outcome: Exclude<CheckOutcome, "up" | "http_error">, message: string): HttpCheckResult => ({
    checkedAt,
    outcome,
    httpStatus: null,
    durationMs: elapsed(),
    responseTimeMs: null,
    errorMessage: truncate(message),
  });

  const deadline = AbortSignal.timeout(monitor.timeoutMs);
  const timedOut = () => failed("timeout", `Timed out after ${monitor.timeoutMs} ms`);

  let target: SafeTarget;
  try {
    const resolving = deps.resolveTarget ? deps.resolveTarget(monitor.url) : resolveSafeTarget(monitor.url, deps.resolve);
    target = await raceDeadline(resolving, deadline);
  } catch (err) {
    if (deadline.aborted) return timedOut();
    if (err instanceof UnsafeUrlError) return failed("blocked", `Blocked: ${err.message}`);
    if (err instanceof HostLookupError) return failed("dns_error", err.message);
    return failed("connection_error", (err as Error).message || "Check failed before connecting");
  }

  try {
    const status = await sendRequest(target, monitor.httpMethod, deadline);
    const responseTimeMs = Math.min(status.responseTimeMs, elapsed());
    const durationMs = Math.max(elapsed(), responseTimeMs);
    const up = isUpStatus(status.code, monitor.expectedStatus);
    return {
      checkedAt,
      outcome: up ? "up" : "http_error",
      httpStatus: status.code,
      durationMs,
      responseTimeMs,
      errorMessage: up
        ? null
        : monitor.expectedStatus === null
          ? `Unexpected HTTP status ${status.code}`
          : `Expected HTTP status ${monitor.expectedStatus}, got ${status.code}`,
    };
  } catch (err) {
    if (deadline.aborted) return timedOut();
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOTFOUND" || code === "EAI_AGAIN") return failed("dns_error", (err as Error).message);
    return failed("connection_error", describeConnectionError(err as NodeJS.ErrnoException));
  }
}

function describeConnectionError(err: NodeJS.ErrnoException): string {
  const message = err.message || "Connection failed";
  return err.code && !message.includes(err.code) ? `${err.code}: ${message}` : message;
}

function raceDeadline<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
}

/**
 * Sends the request and resolves as soon as the response headers arrive (that is the response
 * time). The body is discarded without being read, so a huge or endless body can't hold the check.
 */
function sendRequest(target: SafeTarget, method: string, signal: AbortSignal): Promise<{ code: number; responseTimeMs: number }> {
  const sentAt = performance.now();
  const client = target.url.protocol === "https:" ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.request(
      target.url,
      {
        method,
        signal,
        lookup: pinnedLookup(target),
        headers: { "user-agent": "PulseOps-Checker/1.0", accept: "*/*", connection: "close" },
        agent: false,
      },
      (res) => {
        const responseTimeMs = Math.round(performance.now() - sentAt);
        resolve({ code: res.statusCode ?? 0, responseTimeMs });
        res.destroy();
      },
    );
    req.on("error", reject);
    req.end();
  });
}
