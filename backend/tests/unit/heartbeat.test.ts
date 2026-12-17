import { afterEach, describe, expect, it, vi } from "vitest";
import { loadEnv } from "../../src/config/env.js";
import { failUrl, startHeartbeat, type Heartbeat } from "../../src/monitoring/heartbeat.js";

const URL_ = "https://hc-ping.com/abc-123";
const healthy = async () => ({ ok: true as const });
const quietLog = { warn: vi.fn() };

let heartbeat: Heartbeat | undefined;
afterEach(() => {
  heartbeat?.stop();
  heartbeat = undefined;
  vi.useRealTimers();
  quietLog.warn.mockReset();
});

function okFetch() {
  return vi.fn<typeof fetch>(async () => new Response(null, { status: 200 }));
}

describe("heartbeat (PULSE-117)", () => {
  it("pings right away, then once per interval", async () => {
    vi.useFakeTimers();
    const fetchFn = okFetch();
    heartbeat = startHeartbeat({ url: URL_, intervalMs: 300_000, probe: healthy, fetchFn, log: quietLog });

    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(URL_);

    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchFn).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("stops pinging after stop(), so the outside service notices the silence", async () => {
    vi.useFakeTimers();
    const fetchFn = okFetch();
    heartbeat = startHeartbeat({ url: URL_, intervalMs: 300_000, probe: healthy, fetchFn, log: quietLog });
    await vi.advanceTimersByTimeAsync(0);
    heartbeat.stop();
    await vi.advanceTimersByTimeAsync(900_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("does not say 'alive' when the database is down: it pings /fail instead", async () => {
    vi.useFakeTimers();
    const fetchFn = okFetch();
    heartbeat = startHeartbeat({
      url: URL_,
      intervalMs: 300_000,
      probe: async () => ({ ok: false, error: "connection refused" }),
      fetchFn,
      log: quietLog,
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(fetchFn.mock.calls[0]?.[0]).toBe(`${URL_}/fail`);
  });

  it("treats a probe that throws as unhealthy", async () => {
    vi.useFakeTimers();
    const fetchFn = okFetch();
    heartbeat = startHeartbeat({
      url: URL_,
      intervalMs: 300_000,
      probe: async () => {
        throw new Error("boom");
      },
      fetchFn,
      log: quietLog,
    });
    await vi.advanceTimersByTimeAsync(0); // let the first automatic ping finish
    expect(await heartbeat.beat()).toBe("fail");
    expect(fetchFn).toHaveBeenLastCalledWith(`${URL_}/fail`, expect.anything());
  });

  it("never throws when the ping service is down or slow, and never logs the secret URL", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn<typeof fetch>(async () => {
      throw new DOMException("timed out", "TimeoutError");
    });
    heartbeat = startHeartbeat({ url: URL_, intervalMs: 300_000, probe: healthy, fetchFn, log: quietLog });
    await vi.advanceTimersByTimeAsync(0);
    await expect(heartbeat.beat()).resolves.toBe("error");
    const logged = quietLog.warn.mock.calls.flat().join(" ");
    expect(logged).toContain("TimeoutError");
    expect(logged).not.toContain("abc-123");
  });

  it("gives every ping a time limit", async () => {
    vi.useFakeTimers();
    const fetchFn = okFetch();
    heartbeat = startHeartbeat({ url: URL_, intervalMs: 300_000, probe: healthy, fetchFn, log: quietLog });
    await vi.advanceTimersByTimeAsync(0);
    expect(fetchFn.mock.calls.at(-1)?.[1]?.signal).toBeInstanceOf(AbortSignal);
  });

  it("skips a ping while the previous one is still running, so slow pings never pile up", async () => {
    vi.useFakeTimers();
    const fetchFn = vi.fn<typeof fetch>(() => new Promise<Response>(() => {})); // never answers
    heartbeat = startHeartbeat({ url: URL_, intervalMs: 60_000, probe: healthy, fetchFn, log: quietLog });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    await expect(heartbeat.beat()).resolves.toBe("skipped");
  });

  it("builds the /fail address without doubling slashes", () => {
    expect(failUrl("https://hc-ping.com/abc/")).toBe("https://hc-ping.com/abc/fail");
    expect(failUrl("https://hc-ping.com/abc?x=1")).toBe("https://hc-ping.com/abc/fail?x=1");
  });
});

describe("heartbeat settings", () => {
  const valid = {
    FRONTEND_ORIGIN: "http://localhost:5173",
    DATABASE_URL: "postgresql://user:pass@localhost:5432/pulseops_dev",
    JWT_SECRET: "test-secret-that-is-at-least-32-characters-long",
  };

  it("is off by default, and an empty value also means off", () => {
    expect(loadEnv(valid).HEARTBEAT_URL).toBeUndefined();
    expect(loadEnv({ ...valid, HEARTBEAT_URL: "" }).HEARTBEAT_URL).toBeUndefined();
    expect(loadEnv(valid).HEARTBEAT_INTERVAL_SECONDS).toBe(300);
  });

  it("accepts only https ping URLs", () => {
    expect(loadEnv({ ...valid, HEARTBEAT_URL: URL_ }).HEARTBEAT_URL).toBe(URL_);
    expect(() => loadEnv({ ...valid, HEARTBEAT_URL: "http://hc-ping.com/abc" })).toThrow(/HEARTBEAT_URL/);
  });

  it("keeps the interval between 1 minute and 1 hour", () => {
    expect(() => loadEnv({ ...valid, HEARTBEAT_INTERVAL_SECONDS: "5" })).toThrow(/HEARTBEAT_INTERVAL_SECONDS/);
    expect(() => loadEnv({ ...valid, HEARTBEAT_INTERVAL_SECONDS: "7200" })).toThrow(/HEARTBEAT_INTERVAL_SECONDS/);
  });
});
