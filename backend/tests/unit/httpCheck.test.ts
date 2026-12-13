import { afterAll, beforeAll, describe, expect, it } from "vitest";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { isUpStatus, runHttpCheck } from "../../src/monitoring/httpCheck.js";
import { HostLookupError, type SafeTarget } from "../../src/monitoring/urlPolicy.js";

/**
 * runHttpCheck against a real local HTTP server (PULSE-92). The real URL safety rules block
 * 127.0.0.1, so most tests pass `resolveTarget` to skip them; the "blocked" tests use the real rules.
 */
let server: http.Server;
let base: string;
const sockets = new Set<import("node:net").Socket>();

const loopback = async (raw: string): Promise<SafeTarget> => {
  const url = new URL(raw);
  return { url, hostname: url.hostname, addresses: [{ address: "127.0.0.1", family: 4 }] };
};

beforeAll(async () => {
  server = http.createServer((req, res) => {
    const path = req.url ?? "/";
    if (path === "/hang") return; // never answers
    if (path.startsWith("/status/")) {
      res.writeHead(Number(path.slice("/status/".length)), path.endsWith("/301") ? { location: "http://10.0.0.1/" } : {});
      return res.end("body");
    }
    if (path === "/slow-body") {
      res.writeHead(200);
      res.write("start"); // headers sent; body never ends
      return;
    }
    res.writeHead(200);
    res.end("ok");
  });
  server.on("connection", (s) => {
    sockets.add(s);
    s.on("close", () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  for (const s of sockets) s.destroy();
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

const monitor = (path: string, extra: Partial<{ timeoutMs: number; expectedStatus: number | null; httpMethod: string }> = {}) => ({
  url: `${base}${path}`,
  httpMethod: extra.httpMethod ?? "GET",
  timeoutMs: extra.timeoutMs ?? 2000,
  expectedStatus: extra.expectedStatus ?? null,
});

describe("isUpStatus", () => {
  it("counts 2xx and 3xx as up when no status is expected", () => {
    expect([200, 204, 301, 399].map((s) => isUpStatus(s, null))).toEqual([true, true, true, true]);
    expect([199, 400, 404, 500].map((s) => isUpStatus(s, null))).toEqual([false, false, false, false]);
  });
  it("requires an exact match when a status is expected", () => {
    expect(isUpStatus(204, 204)).toBe(true);
    expect(isUpStatus(200, 204)).toBe(false);
  });
});

describe("runHttpCheck", () => {
  it("up: records the status and a response time no larger than the duration", async () => {
    const r = await runHttpCheck(monitor("/"), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "up", httpStatus: 200, errorMessage: null });
    expect(r.responseTimeMs).not.toBeNull();
    expect(r.responseTimeMs!).toBeLessThanOrEqual(r.durationMs);
    expect(r.checkedAt).toBeInstanceOf(Date);
  });

  it("HEAD requests work too", async () => {
    const r = await runHttpCheck(monitor("/", { httpMethod: "HEAD" }), { resolveTarget: loopback });
    expect(r.outcome).toBe("up");
  });

  it("down: a 500 is an http_error that keeps its status and response time", async () => {
    const r = await runHttpCheck(monitor("/status/500"), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "http_error", httpStatus: 500, errorMessage: "Unexpected HTTP status 500" });
    expect(r.responseTimeMs).not.toBeNull();
  });

  it("down: a status other than expectedStatus is an http_error", async () => {
    const r = await runHttpCheck(monitor("/", { expectedStatus: 204 }), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "http_error", httpStatus: 200, errorMessage: "Expected HTTP status 204, got 200" });
  });

  it("does not follow redirects: a 301 is recorded as the response (and is up)", async () => {
    const r = await runHttpCheck(monitor("/status/301"), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "up", httpStatus: 301 });
  });

  it("does not wait for the body: an endless body still finishes at the headers", async () => {
    const r = await runHttpCheck(monitor("/slow-body", { timeoutMs: 1000 }), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "up", httpStatus: 200 });
  });

  it("timeout: no response means null status and latency, never a fake latency", async () => {
    const r = await runHttpCheck(monitor("/hang", { timeoutMs: 1000 }), { resolveTarget: loopback });
    expect(r).toMatchObject({ outcome: "timeout", httpStatus: null, responseTimeMs: null, errorMessage: "Timed out after 1000 ms" });
    expect(r.durationMs).toBeGreaterThanOrEqual(950);
    expect(r.durationMs).toBeLessThan(2000);
  });

  it("timeout also covers a DNS lookup that never finishes", async () => {
    const r = await runHttpCheck(
      { url: "https://slow-dns.example.com/", httpMethod: "GET", timeoutMs: 1000, expectedStatus: null },
      { resolve: () => new Promise(() => {}) },
    );
    expect(r).toMatchObject({ outcome: "timeout", httpStatus: null, responseTimeMs: null });
  });

  it("connection_error: nothing listening on the port", async () => {
    const closed = http.createServer();
    await new Promise<void>((resolve) => closed.listen(0, "127.0.0.1", resolve));
    const port = (closed.address() as AddressInfo).port;
    await new Promise<void>((resolve) => closed.close(() => resolve()));

    const r = await runHttpCheck(
      { url: `http://127.0.0.1:${port}/`, httpMethod: "GET", timeoutMs: 2000, expectedStatus: null },
      { resolveTarget: loopback },
    );
    expect(r).toMatchObject({ outcome: "connection_error", httpStatus: null, responseTimeMs: null });
    expect(r.errorMessage).toMatch(/ECONNREFUSED/);
  });

  it("blocked: the URL safety rules run on every check (loopback is refused, no request is sent)", async () => {
    let hits = 0;
    server.once("request", () => hits++);
    const r = await runHttpCheck(monitor("/"));
    expect(r).toMatchObject({ outcome: "blocked", httpStatus: null, responseTimeMs: null });
    expect(r.errorMessage).toMatch(/^Blocked:/);
    expect(hits).toBe(0);
  });

  it("blocked: a host name that now resolves to a private address (DNS changed after saving)", async () => {
    const r = await runHttpCheck(
      { url: "https://api.example.com/health", httpMethod: "GET", timeoutMs: 2000, expectedStatus: null },
      { resolve: async () => [{ address: "10.1.2.3", family: 4 }] },
    );
    expect(r.outcome).toBe("blocked");
  });

  it("dns_error: the host name doesn't resolve", async () => {
    const r = await runHttpCheck(
      { url: "https://nope.example.com/", httpMethod: "GET", timeoutMs: 2000, expectedStatus: null },
      { resolve: async () => Promise.reject(new HostLookupError("nope.example.com")) },
    );
    expect(r).toMatchObject({ outcome: "dns_error", httpStatus: null, responseTimeMs: null });
  });

  it("keeps error messages within the 500-character column", async () => {
    const r = await runHttpCheck(
      { url: "https://x.example.com/", httpMethod: "GET", timeoutMs: 2000, expectedStatus: null },
      { resolveTarget: async () => Promise.reject(new Error("x".repeat(2000))) },
    );
    expect(r.outcome).toBe("connection_error");
    expect(r.errorMessage!.length).toBeLessThanOrEqual(500);
  });
});
