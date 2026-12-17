import type { PrismaClient } from "../generated/prisma/client.js";
import { completeCheck, type CompletedCheck, type OnCheckSaved } from "../monitoring/completeCheck.js";
import { runHttpCheck, type CheckTarget, type HttpCheckDeps, type HttpCheckResult } from "../monitoring/httpCheck.js";

/**
 * The scheduled check worker (R3, PULSE-92; reliability PULSE-120). Runs as its own process
 * (src/worker/main.ts).
 *
 * Every tick it claims due monitors and checks them, never more than `concurrency` at once.
 * A claim is a LEASE (`claimed_until`), taken with `FOR UPDATE SKIP LOCKED`, so two workers or two
 * ticks never check the same monitor at once (docs/database/README.md §4 "Claiming scheduled work").
 * Saving the scheduled check moves `next_check_at` forward and clears the lease. If the worker
 * crashes first, the lease runs out and the monitor is claimed again, so it never stops being checked.
 */
export interface ClaimedMonitor extends CheckTarget {
  id: bigint;
  /** The lease this claim holds. Null for a manual check, which takes no lease. */
  claimedUntil: Date | null;
}

/** Extra lease time beyond the monitor's own timeout, for DNS, saving the result and a busy database. */
export const CLAIM_LEASE_MARGIN_SECONDS = 60;

export async function claimDueMonitors(prisma: Pick<PrismaClient, "$queryRaw">, limit: number): Promise<ClaimedMonitor[]> {
  if (limit <= 0) return [];
  // date_trunc to milliseconds: the lease is later compared with a JavaScript Date, which has no microseconds.
  const rows = await prisma.$queryRaw<
    {
      id: bigint;
      url: string;
      http_method: string;
      timeout_ms: number;
      expected_status: number | null;
      claimed_until: Date;
    }[]
  >`
    WITH due AS (
      SELECT id FROM monitors
      WHERE is_active AND next_check_at <= now()
        AND (claimed_until IS NULL OR claimed_until <= now())
      ORDER BY next_check_at
      LIMIT ${limit}
      FOR UPDATE SKIP LOCKED
    )
    UPDATE monitors m
    SET claimed_until = date_trunc('milliseconds',
          now() + make_interval(secs => m.timeout_ms / 1000.0 + ${CLAIM_LEASE_MARGIN_SECONDS}))
    FROM due WHERE m.id = due.id
    RETURNING m.id, m.url, m.http_method, m.timeout_ms, m.expected_status, m.claimed_until`;
  return rows.map((r) => ({
    id: r.id,
    url: r.url,
    httpMethod: r.http_method,
    timeoutMs: r.timeout_ms,
    expectedStatus: r.expected_status,
    claimedUntil: r.claimed_until,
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
  return completeCheck(deps.prisma, {
    monitorId: monitor.id,
    trigger,
    result,
    onCheckSaved: deps.onCheckSaved,
    lease: trigger === "scheduled" ? monitor.claimedUntil : null,
  });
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
  private stats = { lastLoopAt: null as Date | null, checksDone: 0, checksFailedToSave: 0 };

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

  /** For the heartbeat log: when the loop last ran and how much work it has done. */
  status(): { running: number; lastLoopAt: Date | null; checksDone: number; checksFailedToSave: number } {
    return { running: this.inFlight.size, ...this.stats };
  }

  /**
   * Stops claiming new work and waits for the checks already running, for at most `timeoutMs`.
   * Returns how many were still running when it gave up (0 = all finished). Their leases run out,
   * so another worker checks those monitors again (PULSE-120).
   */
  async stop(timeoutMs = Number.POSITIVE_INFINITY): Promise<number> {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    let timer: NodeJS.Timeout | undefined;
    const gaveUp = new Promise<"timeout">((resolve) => {
      if (Number.isFinite(timeoutMs)) timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    // A tick may be mid-claim: let it finish, so the monitors it claimed are launched and awaited
    // instead of being left claimed until their lease runs out.
    const drained = (async () => {
      await this.currentTick?.catch(() => 0);
      await this.idle();
    })();
    await Promise.race([drained, gaveUp]);
    clearTimeout(timer);
    return this.inFlight.size;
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
      .then(() => {
        this.stats.checksDone += 1;
      })
      .catch((err: unknown) => {
        this.stats.checksFailedToSave += 1;
        log.error(`[worker] check of monitor ${monitor.id} failed to save: ${(err as Error).message}`);
      })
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
    this.stats.lastLoopAt = new Date();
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
