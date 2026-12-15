import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import type { CheckHistoryRepository, CheckPageQuery, CheckRecord, RunManualCheck } from "../../src/modules/checks/check.repository.js";
import type { MonitorRecord } from "../../src/modules/monitors/monitor.repository.js";
import type { Resolver } from "../../src/monitoring/urlPolicy.js";
import { MemoryMonitorRepository } from "../support/memoryMonitorRepository.js";
import { MemoryUserRepository } from "../support/memoryUserRepository.js";

/**
 * R3 check routes over real HTTP (PULSE-92): history paging, the manual check, ownership and the
 * per-user rate limit. Storage and the check itself are in-memory fakes; the Prisma side and the
 * real check runner are covered by checks.db.test.ts (`npm run test:db`).
 */
const FRONTEND = "http://localhost:5173";
const SECRET = "checks-test-secret-at-least-32-characters";
const fakeResolve: Resolver = async () => [{ address: "93.184.216.34", family: 4 as const }];

class MemoryCheckHistory implements CheckHistoryRepository {
  rows: CheckRecord[] = [];
  private nextId = 1n;

  add(monitorId: bigint, checkedAt: Date, isUp = true): CheckRecord {
    const row: CheckRecord = {
      id: this.nextId++,
      monitorId,
      checkedAt,
      isUp,
      httpStatus: isUp ? 200 : null,
      responseTimeMs: isUp ? 30 : null,
      durationMs: isUp ? 35 : 10003,
      errorMessage: isUp ? null : "Timed out after 10000 ms",
    };
    this.rows.push(row);
    return row;
  }

  async listForMonitor(monitorId: bigint, { limit, before }: CheckPageQuery): Promise<CheckRecord[]> {
    return this.rows
      .filter((r) => r.monitorId === monitorId && (!before || r.checkedAt < before))
      .sort((a, b) => b.checkedAt.getTime() - a.checkedAt.getTime() || Number(b.id - a.id))
      .slice(0, limit);
  }
}

const history = new MemoryCheckHistory();
const ran: MonitorRecord[] = [];
const runCheck: RunManualCheck = async (monitor) => {
  ran.push(monitor);
  return history.add(monitor.id, new Date(), false);
};

let server: Server;
let baseUrl: string;
let alice: string;
let bob: string;
let carol: string;

async function api(method: string, path: string, cookie?: string, body?: unknown) {
  return fetch(`${baseUrl}/api${path}`, {
    method,
    headers: { ...(body !== undefined ? { "content-type": "application/json" } : {}), ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function signUp(email: string): Promise<string> {
  const res = await api("POST", "/auth/register", undefined, { email, password: "correct-horse-battery" });
  expect(res.status).toBe(201);
  const match = /pulseops_session=[^;]*/.exec(res.headers.get("set-cookie") ?? "");
  if (!match) throw new Error("no session cookie");
  return match[0];
}

async function newMonitor(cookie: string, name: string): Promise<string> {
  const res = await api("POST", "/monitors", cookie, { name, url: `https://${name}.example.com/` });
  expect(res.status).toBe(201);
  return ((await res.json()) as { monitor: { id: string } }).monitor.id;
}

beforeAll(async () => {
  const app = createApp({
    frontendOrigin: FRONTEND,
    auth: { users: new MemoryUserRepository(), session: { jwtSecret: SECRET, secureCookies: false }, bcryptCost: 4 },
    monitors: { monitors: new MemoryMonitorRepository(), resolve: fakeResolve },
    checks: { history, runCheck, manualCheckRateLimit: { windowMs: 60_000, max: 3 } },
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  alice = await signUp("alice@example.com");
  bob = await signUp("bob@example.com");
  carol = await signUp("carol@example.com");
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("authentication and ownership", () => {
  it.each(["GET", "POST"])("%s /monitors/:id/checks without a session is 401", async (method) => {
    const res = await api(method, "/monitors/1/checks");
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).error.code).toBe("UNAUTHENTICATED");
  });

  it.each(["GET", "POST"])("%s on another user's monitor is 404, and runs no check", async (method) => {
    const id = await newMonitor(alice, `owned-by-alice-${method.toLowerCase()}`);
    const before = ran.length;
    const res = await api(method, `/monitors/${id}/checks`, bob);
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe("NOT_FOUND");
    expect(ran.length).toBe(before);
  });

  it.each(["abc", "0", "-1", "99999999999999999999"])("a malformed id (%s) is 404", async (id) => {
    expect((await api("GET", `/monitors/${id}/checks`, alice)).status).toBe(404);
  });
});

describe("GET /monitors/:id/checks", () => {
  it("returns an empty page for a monitor with no checks", async () => {
    const id = await newMonitor(alice, "no-checks");
    const res = await api("GET", `/monitors/${id}/checks`, alice);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ checks: [], nextBefore: null });
  });

  it("pages newest first with limit and the nextBefore cursor", async () => {
    const id = await newMonitor(alice, "paged");
    const t0 = Date.parse("2026-12-01T09:00:00.000Z");
    for (let i = 0; i < 5; i++) history.add(BigInt(id), new Date(t0 + i * 60_000), i !== 2);

    const first = (await (await api("GET", `/monitors/${id}/checks?limit=2`, alice)).json()) as any;
    expect(first.checks.map((c: any) => c.checkedAt)).toEqual(["2026-12-01T09:04:00.000Z", "2026-12-01T09:03:00.000Z"]);
    expect(first.nextBefore).toBe("2026-12-01T09:03:00.000Z");
    expect(first.checks[0]).toEqual({
      id: expect.any(String),
      monitorId: id,
      checkedAt: "2026-12-01T09:04:00.000Z",
      isUp: true,
      httpStatus: 200,
      responseTimeMs: 30,
      durationMs: 35,
      errorMessage: null,
    });

    const second = (await (await api("GET", `/monitors/${id}/checks?limit=2&before=${first.nextBefore}`, alice)).json()) as any;
    expect(second.checks.map((c: any) => c.checkedAt)).toEqual(["2026-12-01T09:02:00.000Z", "2026-12-01T09:01:00.000Z"]);
    expect(second.checks[0]).toMatchObject({ isUp: false, httpStatus: null, responseTimeMs: null, durationMs: 10003 });

    const last = (await (await api("GET", `/monitors/${id}/checks?limit=2&before=${second.nextBefore}`, alice)).json()) as any;
    expect(last.checks.map((c: any) => c.checkedAt)).toEqual(["2026-12-01T09:00:00.000Z"]);
    expect(last.nextBefore).toBeNull();
  });

  it("returns nextBefore null when the page is exactly the rest", async () => {
    const id = await newMonitor(alice, "exact");
    history.add(BigInt(id), new Date("2026-12-01T10:00:00.000Z"));
    history.add(BigInt(id), new Date("2026-12-01T10:01:00.000Z"));
    const page = (await (await api("GET", `/monitors/${id}/checks?limit=2`, alice)).json()) as any;
    expect(page.checks).toHaveLength(2);
    expect(page.nextBefore).toBeNull();
  });

  it("defaults to 50 per page", async () => {
    const id = await newMonitor(alice, "many");
    for (let i = 0; i < 51; i++) history.add(BigInt(id), new Date(Date.parse("2026-11-01T00:00:00.000Z") + i * 1000));
    const page = (await (await api("GET", `/monitors/${id}/checks`, alice)).json()) as any;
    expect(page.checks).toHaveLength(50);
    expect(page.nextBefore).not.toBeNull();
  });

  it.each([
    ["limit=0", "limit"],
    ["limit=501", "limit"],
    ["limit=2.5", "limit"],
    ["limit=abc", "limit"],
    ["before=yesterday", "before"],
  ])("rejects %s with 400 VALIDATION_ERROR", async (query, field) => {
    const id = await newMonitor(alice, `bad-${query.replace(/[^a-z0-9]/g, "")}`);
    const res = await api("GET", `/monitors/${id}/checks?${query}`, alice);
    expect(res.status).toBe(400);
    const json = (await res.json()) as any;
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.details[0].field).toBe(field);
  });
});

describe("POST /monitors/:id/checks", () => {
  it("runs the check and returns 201 with the check and the monitor", async () => {
    const id = await newMonitor(carol, "manual");
    const res = await api("POST", `/monitors/${id}/checks`, carol);
    expect(res.status).toBe(201);
    const json = (await res.json()) as any;
    expect(json.check).toMatchObject({ monitorId: id, isUp: false, httpStatus: null, responseTimeMs: null });
    expect(json.monitor).toMatchObject({ id, name: "manual" });
    expect(ran.at(-1)?.id).toBe(BigInt(id));

    const history = (await (await api("GET", `/monitors/${id}/checks`, carol)).json()) as any;
    expect(history.checks[0].id).toBe(json.check.id);
  });

  it("also checks a paused monitor", async () => {
    const id = await newMonitor(carol, "paused");
    expect((await api("PATCH", `/monitors/${id}`, carol, { isActive: false })).status).toBe(200);
    expect((await api("POST", `/monitors/${id}/checks`, carol)).status).toBe(201);
  });

  it("limits manual checks per user with 429 and Retry-After, without affecting other users", async () => {
    const id = await newMonitor(carol, "limited");
    // carol already used 2 of her 3 in the tests above.
    expect((await api("POST", `/monitors/${id}/checks`, carol)).status).toBe(201);
    const before = ran.length;
    const limited = await api("POST", `/monitors/${id}/checks`, carol);
    expect(limited.status).toBe(429);
    expect(limited.headers.get("retry-after")).toMatch(/^\d+$/);
    expect(((await limited.json()) as any).error.code).toBe("RATE_LIMITED");
    expect(ran.length).toBe(before);

    // History reads are not limited, and another user still has their own budget.
    expect((await api("GET", `/monitors/${id}/checks`, carol)).status).toBe(200);
    const bobs = await newMonitor(bob, "bobs");
    expect((await api("POST", `/monitors/${bobs}/checks`, bob)).status).toBe(201);
  });
});
