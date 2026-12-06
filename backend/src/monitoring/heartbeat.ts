/**
 * "Still alive" heartbeat (PULSE-117, Incident Detectives: AWS S3 2017).
 *
 * In 2017 the AWS status page depended on the system that was down, so it kept saying
 * "all good". PulseOps has the same risk: if it stops, it just goes quiet and nobody notices.
 *
 * Fix: every few minutes PulseOps pings an outside service (for example healthchecks.io).
 * That service lives somewhere else, so when the pings stop it alerts the team.
 * We only ping when we are really healthy (the database answers). If the database is
 * down we ping the "/fail" address instead, so the alert comes at once instead of after the grace period.
 *
 * A heartbeat failure is logged and never crashes the app.
 */

export type HealthProbe = () => Promise<{ ok: true } | { ok: false; error: string }>;

export interface HeartbeatOptions {
  /** The outside service's ping address. Treated as a secret: never logged. */
  url: string;
  intervalMs: number;
  /** Decides whether we are healthy enough to say "still alive". */
  probe: HealthProbe;
  /** How long one ping may take. */
  timeoutMs?: number;
  fetchFn?: typeof fetch;
  log?: Pick<Console, "warn">;
}

/** alive/fail = what we reported; error = the ping did not get through; skipped = previous ping still running. */
export type BeatResult = "alive" | "fail" | "error" | "skipped";

export interface Heartbeat {
  /** Sends one heartbeat now. Resolves to what was sent; never throws. */
  beat(): Promise<BeatResult>;
  stop(): void;
}

export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 10_000;

export function failUrl(url: string): string {
  const target = new URL(url);
  target.pathname = `${target.pathname.replace(/\/+$/, "")}/fail`;
  return target.href;
}

export function startHeartbeat({
  url,
  intervalMs,
  probe,
  timeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS,
  fetchFn = fetch,
  log = console,
}: HeartbeatOptions): Heartbeat {
  let running = false;

  async function beat(): Promise<BeatResult> {
    if (running) return "skipped"; // the previous ping is still going: skip, don't pile up
    running = true;
    try {
      let health: Awaited<ReturnType<HealthProbe>>;
      try {
        health = await probe();
      } catch (error) {
        health = { ok: false, error: (error as Error).message };
      }
      const sent = health.ok ? "alive" : "fail";
      if (!health.ok) log.warn(`Heartbeat: unhealthy, reporting failure (${health.error})`);

      const response = await fetchFn(health.ok ? url : failUrl(url), {
        method: "POST",
        signal: AbortSignal.timeout(timeoutMs),
      });
      if (!response.ok) {
        log.warn(`Heartbeat: ping service answered HTTP ${response.status}`);
        return "error";
      }
      return sent;
    } catch (error) {
      log.warn(`Heartbeat: ping failed (${(error as Error).name})`);
      return "error";
    } finally {
      running = false;
    }
  }

  void beat(); // first ping right away, so a deploy shows up at once
  const timer = setInterval(() => void beat(), intervalMs);
  timer.unref(); // the heartbeat alone must not keep the process running

  return { beat, stop: () => clearInterval(timer) };
}
