import type { PrismaClient } from "../generated/prisma/client.js";
import { completeCheck, type CompletedCheck, type OnCheckSaved } from "../monitoring/completeCheck.js";
import { runHttpCheck, type CheckTarget, type HttpCheckDeps, type HttpCheckResult } from "../monitoring/httpCheck.js";

/**
 * The scheduled check worker (R3, PULSE-92). Runs as its own process (src/worker/main.ts).
 *
 * Every tick it claims due monitors and checks them, never more than `concurrency` at once.
 * Claiming moves `next_check_at` forward by the monitor's interval in the same statement that
 * selects it (`FOR UPDATE SKIP LOCKED`), so two workers, or two ticks, never check the same
 * monitor for the same slot (docs/database/README.md §4 "Claiming scheduled work").
 */
export interface ClaimedMonitor extends CheckTarget {
  id: bigint;
}

export async function claimDueMonitors(prisma: Pick<PrismaClient, "$queryRaw">, limit: number): Promise<ClaimedMonitor[]> {
  if (limit <= 0) return [];
  const rows = await prisma.$queryRaw<
    { id: bigint; url: string; http_method: string; timeout_ms: number; expected_status: number | null }[]
  >`
    WITH due AS (
      SELECT id FROM monitors
      WHERE is_active AND next_check_at <= now()
      ORDER BY next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE monitors m
    SET next_check_at = now() + make_interval(secs => m.interval_seconds)
    FROM due WHERE m.id = due.id
    RETURNING m.id, m.url, m.http_method, m.timeout_ms, m.expected_status`;
  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    httpMethod: r.http_method,
    timeoutMs: r.timeout_ms,
    expectedStatus: r.expected_status,
  }));
}

export interface CheckRunnerDeps {
  prisma: PrismaClient;
  /** PULSE-94 passes `applyCheckToIncidents` here, so incidents change in the same transaction. */
  onCheckSaved?: OnCheckSaved;
  http?: HttpCheckDeps;
  /** Replaceable in tests. */
  check?: (monitor: CheckTarget, deps: HttpCheckDeps) => Promise<HttpCheckResult>;
}

/** Runs one check and saves it. Shared by the worker and the manual check endpoint. */
export async function checkMonitor(
  deps: CheckRunnerDeps,
  monitor: ClaimedMonitor,
  trigger: "scheduled" | "manual",
): Promise<CompletedCheck | null> {
  const result = await (deps.check ?? runHttpCheck)(monitor, deps.http ?? {});
  return completeCheck(deps.prisma, { monitorId: monitor.id, trigger, result, onCheckSaved: deps.onCheckSaved });
}

export interface SchedulerOptions extends CheckRunnerDeps {
  /** Most checks running at the same time. */
  concurrency: number;
  /** Time between looking for due monitors. */
  tickMs: number;
  log?: Pick<Console, "info" | "error">;
}

/**
 * Claims only as many monitors as there are free slots, so a claimed monitor is always checked
 * right away (its claim pushed `next_check_at` forward; it must not wait in a local queue).
 */
export class CheckScheduler {
  private readonly inFlight = new Set<Promise<void>>();
  private timer: NodeJS.Timeout | null = null;
  private currentTick: Promise<number> | null = null;
  private stopped = true;

  constructor(private readonly options: SchedulerOptions) {
    if (!Number.isInteger(options.concurrency) || options.concurrency < 1) throw new Error("concurrency must be at least 1");
  }

  get running(): number {
    return this.inFlight.size;
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.schedule(0);
  }

  /** Stops claiming new work and waits for the checks already running. */
  async stop(): Promise<void> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    // A tick may be mid-claim: let it finish, so the monitors it claimed are launched and awaited
    // below instead of being left claimed but never checked.
    await this.currentTick?.catch(() => 0);
    await this.idle();
  }

  /** One pass: claim what fits in the free slots and start those checks. Returns how many started. */
  async tick(): Promise<number> {
    if (this.currentTick) return 0;
    const run = (async () => {
      const free = this.options.concurrency - this.inFlight.size;
      const claimed = await claimDueMonitors(this.options.prisma, free);
      // Launch even if stop() was called meanwhile: these are already claimed, and stop() waits for them.
      for (const monitor of claimed) this.launch(monitor);
      return claimed.length;
    })();
    this.currentTick = run;
    try {
      return await run;
    } finally {
      this.currentTick = null;
    }
  }

  /** Resolves when every check started so far has finished (used by tests and shutdown). */
  async idle(): Promise<void> {
    while (this.inFlight.size > 0) await Promise.allSettled([...this.inFlight]);
  }

  private launch(monitor: ClaimedMonitor): void {
    const log = this.options.log ?? console;
    const task: Promise<void> = checkMonitor(this.options, monitor, "scheduled")
      .then(() => undefined)
      .catch((err: unknown) => log.error(`[worker] check of monitor ${monitor.id} failed to save: ${(err as Error).message}`))
      .finally(() => {
        this.inFlight.delete(task);
        // A slot just freed up: look for more due work now instead of waiting a full tick.
        if (!this.stopped) this.schedule(0);
      });
    this.inFlight.add(task);
  }

  private schedule(delay: number): void {
    if (this.stopped) return;
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.loop();
    }, delay);
  }

  private async loop(): Promise<void> {
    const log = this.options.log ?? console;
    let started = 0;
    try {
      started = await this.tick();
    } catch (err) {
      log.error(`[worker] claiming due monitors failed: ${(err as Error).message}`);
    }
    // Full slots, or a full batch (maybe more is due): check again soon. Otherwise wait a tick.
    const busy = started > 0 && this.inFlight.size < this.options.concurrency;
    this.schedule(busy ? 0 : this.options.tickMs);
  }
}
