import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../../src/generated/prisma/client.js";
import { HEARTBEAT_MS, RETENTION_EVERY_MS, startWorkerRuntime } from "../../src/worker/runtime.js";

// The worker runtime shared by `npm run worker` and the API's RUN_SCHEDULER_IN_API mode.
const prisma = {} as PrismaClient;
const env = { WORKER_CONCURRENCY: 2, WORKER_TICK_MS: 1000, CHECK_RETENTION_DAYS: 0 };

function fakeScheduler(stopResult = 0) {
  return {
    running: 0,
    start: vi.fn(),
    stop: vi.fn(async (_timeoutMs?: number) => stopResult),
    status: () => ({ running: 0, lastLoopAt: null, checksDone: 3, checksFailedToSave: 1 }),
  };
}

const log = () => ({ info: vi.fn(), error: vi.fn() });

describe("startWorkerRuntime", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("starts the scheduler and logs a heartbeat every minute until stopped", async () => {
    const scheduler = fakeScheduler();
    const logger = log();
    const runtime = startWorkerRuntime({ prisma, env, scheduler, log: logger });
    expect(scheduler.start).toHaveBeenCalledOnce();

    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS);
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/heartbeat: last loop never, running 0, checks saved 3, failed to save 1/));

    await runtime.stop(500);
    expect(scheduler.stop).toHaveBeenCalledWith(500);
    logger.info.mockClear();
    await vi.advanceTimersByTimeAsync(HEARTBEAT_MS * 3);
    expect(logger.info).not.toHaveBeenCalled();
  });

  it("stop() is safe to call twice and reports unfinished checks", async () => {
    const scheduler = fakeScheduler(2);
    const logger = log();
    const runtime = startWorkerRuntime({ prisma, env, scheduler, log: logger });
    const [a, b] = await Promise.all([runtime.stop(100), runtime.stop(100)]);
    expect(a).toBe(2);
    expect(b).toBe(2);
    expect(scheduler.stop).toHaveBeenCalledOnce();
    expect(logger.info).toHaveBeenCalledWith(expect.stringMatching(/2 check\(s\) unfinished/));
  });

  it("does not run retention when CHECK_RETENTION_DAYS is 0", async () => {
    const deleteOldChecks = vi.fn(async () => 0);
    const runtime = startWorkerRuntime({ prisma, env, scheduler: fakeScheduler(), deleteOldChecks, log: log() });
    await vi.advanceTimersByTimeAsync(RETENTION_EVERY_MS * 2);
    expect(deleteOldChecks).not.toHaveBeenCalled();
    await runtime.stop(0);
  });

  it("runs retention at startup and hourly, and stop() aborts it and waits for the running batch", async () => {
    let finish!: (n: number) => void;
    const signals: AbortSignal[] = [];
    const deleteOldChecks = vi.fn((_p: unknown, opts: { days: number; signal?: AbortSignal }) => {
      signals.push(opts.signal!);
      return new Promise<number>((resolve) => (finish = resolve));
    });
    const runtime = startWorkerRuntime({
      prisma,
      env: { ...env, CHECK_RETENTION_DAYS: 30 },
      scheduler: fakeScheduler(),
      deleteOldChecks,
      log: log(),
    });
    expect(deleteOldChecks).toHaveBeenCalledOnce();
    expect(deleteOldChecks.mock.calls[0]![1].days).toBe(30);

    // Still running an hour later: no second run on top of it.
    await vi.advanceTimersByTimeAsync(RETENTION_EVERY_MS);
    expect(deleteOldChecks).toHaveBeenCalledOnce();
    finish(0);
    await vi.advanceTimersByTimeAsync(RETENTION_EVERY_MS);
    expect(deleteOldChecks).toHaveBeenCalledTimes(2);

    let stopped = false;
    const stopping = runtime.stop(1000).then(() => (stopped = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(signals[1]!.aborted).toBe(true);
    expect(stopped).toBe(false); // waits for the batch in progress
    finish(5);
    await stopping;
    expect(stopped).toBe(true);
  });
});
