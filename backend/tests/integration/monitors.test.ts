import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import type { Resolver } from "../../src/monitoring/urlPolicy.js";
import { MemoryMonitorRepository } from "../support/memoryMonitorRepository.js";
import { MemoryUserRepository } from "../support/memoryUserRepository.js";

/**
 * R2 monitor CRUD over real HTTP (PULSE-89), with in-memory storage and a fake DNS resolver,
 * so it runs with `npm test` on any computer and never touches the network.
 * The Prisma/PostgreSQL side is covered by monitors.db.test.ts (`npm run test:db`).
 */
const FRONTEND = "http://localhost:5173";
const SECRET = "monitors-test-secret-at-least-32-characters";

// Fake DNS: public hosts resolve to a public address; "internal.example.org" to a private one.
const DNS: Record<string, string[]> = {
  "api.example.com": ["93.184.216.34"],
  "status.example.com": ["93.184.216.35"],
  "internal.example.org": ["10.0.0.5"],
  "mixed.example.org": ["93.184.216.36", "192.168.1.10"],
};
const fakeResolve: Resolver = async (hostname) => {
  const addresses = DNS[hostname];
  if (!addresses) throw new Error(`ENOTFOUND ${hostname}`);
  return addresses.map((address) => ({ address, family: 4 as const }));
};

let server: Server;
let baseUrl: string;
let alice: string;
let bob: string;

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

async function create(cookie: string, body: Record<string, unknown>) {
  const res = await api("POST", "/monitors", cookie, body);
  return { res, json: (await res.json()) as any };
}

beforeAll(async () => {
  const app = createApp({
    frontendOrigin: FRONTEND,
    auth: { users: new MemoryUserRepository(), session: { jwtSecret: SECRET, secureCookies: false }, bcryptCost: 4 },
    monitors: { monitors: new MemoryMonitorRepository(), resolve: fakeResolve },
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  alice = await signUp("alice@example.com");
  bob = await signUp("bob@example.com");
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("authentication", () => {
  it.each([
    ["GET", "/monitors"],
    ["POST", "/monitors"],
    ["GET", "/monitors/1"],
    ["PATCH", "/monitors/1"],
    ["DELETE", "/monitors/1"],
  ])("%s %s without a session → 401 UNAUTHENTICATED", async (method, path) => {
    const res = await api(method, path, undefined, method === "POST" || method === "PATCH" ? {} : undefined);
    expect(res.status).toBe(401);
    expect(((await res.json()) as any).error.code).toBe("UNAUTHENTICATED");
  });
});

describe("POST /api/monitors", () => {
  it("creates a monitor with the database defaults and the contract's shape", async () => {
    const { res, json } = await create(alice, { name: "  Payments API ", url: "https://api.example.com/health" });
    expect(res.status).toBe(201);
    expect(json.monitor).toEqual({
      id: expect.stringMatching(/^[1-9][0-9]*$/),
      name: "Payments API",
      url: "https://api.example.com/health",
      httpMethod: "GET",
      intervalSeconds: 300,
      timeoutMs: 10000,
      expectedStatus: null,
      isActive: true,
      currentStatus: "unknown",
      lastCheckedAt: null,
      nextCheckAt: expect.any(String),
      latestCheck: null,
      openIncidentId: null,
      createdAt: expect.any(String),
      updatedAt: expect.any(String),
    });
  });

  it("accepts the optional fields", async () => {
    const { res, json } = await create(alice, {
      name: "Status page",
      url: "https://status.example.com/",
      httpMethod: "HEAD",
      intervalSeconds: 60,
      timeoutMs: 5000,
      expectedStatus: 204,
    });
    expect(res.status).toBe(201);
    expect(json.monitor).toMatchObject({ httpMethod: "HEAD", intervalSeconds: 60, timeoutMs: 5000, expectedStatus: 204 });
  });

  it("rejects an equivalent URL for the same user → 409 DUPLICATE_MONITOR_URL, naming the existing monitor", async () => {
    const { res, json } = await create(alice, { name: "Copy", url: "HTTPS://API.example.com:443/health#top" });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe("DUPLICATE_MONITOR_URL");
    expect(json.error.details).toEqual([{ field: "url", message: 'already monitored by "Payments API"' }]);
  });

  it("rejects a name the same user already uses → 409 DUPLICATE_MONITOR_NAME", async () => {
    const { res, json } = await create(alice, { name: "Payments API", url: "https://api.example.com/other" });
    expect(res.status).toBe(409);
    expect(json.error.code).toBe("DUPLICATE_MONITOR_NAME");
  });

  it("lets a different user monitor the same URL", async () => {
    const { res } = await create(bob, { name: "Payments API", url: "https://api.example.com/health" });
    expect(res.status).toBe(201);
  });

  it.each([
    ["missing name", { url: "https://api.example.com/a" }, "name"],
    ["empty name", { name: "   ", url: "https://api.example.com/a" }, "name"],
    ["name over 100 characters", { name: "x".repeat(101), url: "https://api.example.com/a" }, "name"],
    ["missing url", { name: "No URL" }, "url"],
    ["interval under 60", { name: "Fast", url: "https://api.example.com/a", intervalSeconds: 10 }, "intervalSeconds"],
    ["timeout over 30000", { name: "Slow", url: "https://api.example.com/a", timeoutMs: 60000 }, "timeoutMs"],
    ["unsupported method", { name: "Post", url: "https://api.example.com/a", httpMethod: "POST" }, "httpMethod"],
    ["status out of range", { name: "Bad status", url: "https://api.example.com/a", expectedStatus: 700 }, "expectedStatus"],
    ["unknown field (strict)", { name: "Extra", url: "https://api.example.com/a", isActive: false }, "(body)"],
  ])("%s → 400 VALIDATION_ERROR", async (_label, body, field) => {
    const { res, json } = await create(alice, body);
    expect(res.status).toBe(400);
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.details.map((d: { field: string }) => d.field)).toContain(field);
  });

  it.each([
    ["not a URL", "not a url"],
    ["ftp scheme", "ftp://api.example.com/file"],
    ["credentials in the URL", "https://user:pass@api.example.com/"],
    ["localhost", "http://localhost:3001/api/health"],
    ["loopback IP", "http://127.0.0.1/"],
    ["cloud metadata address", "http://169.254.169.254/latest/meta-data"],
    ["host resolving to a private address", "https://internal.example.org/health"],
    ["host with one private address among public ones", "https://mixed.example.org/"],
    ["host that doesn't resolve", "https://no-such-host.example.net/"],
  ])("%s → 400 UNSAFE_URL", async (_label, url) => {
    const { res, json } = await create(alice, { name: `Unsafe ${url}`.slice(0, 100), url });
    expect(res.status).toBe(400);
    expect(json.error.code).toBe("UNSAFE_URL");
  });
});

describe("GET /api/monitors", () => {
  it("lists only the signed-in user's monitors, ordered by name", async () => {
    const res = await api("GET", "/monitors", alice);
    expect(res.status).toBe(200);
    const names = ((await res.json()) as any).monitors.map((m: { name: string }) => m.name);
    expect(names).toEqual(["Payments API", "Status page"]);

    const bobs = ((await (await api("GET", "/monitors", bob)).json()) as any).monitors;
    expect(bobs.map((m: { name: string }) => m.name)).toEqual(["Payments API"]);
  });
});

describe("GET/PATCH/DELETE /api/monitors/:id", () => {
  let id: string;
  let bobsId: string;

  beforeAll(async () => {
    id = (await create(alice, { name: "Orders", url: "https://api.example.com/orders" })).json.monitor.id;
    bobsId = (await create(bob, { name: "Bob's monitor", url: "https://status.example.com/bob" })).json.monitor.id;
  });

  it("returns one monitor", async () => {
    const res = await api("GET", `/monitors/${id}`, alice);
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).monitor).toMatchObject({ id, name: "Orders" });
  });

  it("treats another user's monitor as not found (404, never 403)", async () => {
    for (const [method, body] of [["GET"], ["PATCH", { name: "Taken over" }], ["DELETE"]] as const) {
      const res = await api(method, `/monitors/${bobsId}`, alice, body);
      expect(res.status, method).toBe(404);
      expect(((await res.json()) as any).error.code).toBe("NOT_FOUND");
    }
    // Bob's monitor is untouched.
    expect(((await (await api("GET", `/monitors/${bobsId}`, bob)).json()) as any).monitor.name).toBe("Bob's monitor");
  });

  it.each(["abc", "0", "-1", "1.5", "99999999999999999999"])("malformed id %s → 404 NOT_FOUND", async (bad) => {
    const res = await api("GET", `/monitors/${bad}`, alice);
    expect(res.status).toBe(404);
    expect(((await res.json()) as any).error.code).toBe("NOT_FOUND");
  });

  it("updates any subset of fields, including isActive", async () => {
    const res = await api("PATCH", `/monitors/${id}`, alice, { name: "Orders API", isActive: false, intervalSeconds: 120 });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).monitor).toMatchObject({ name: "Orders API", isActive: false, intervalSeconds: 120 });
  });

  it("changes the URL and keeps it as typed", async () => {
    const res = await api("PATCH", `/monitors/${id}`, alice, { url: "https://API.example.com/orders/v2" });
    expect(res.status).toBe(200);
    expect(((await res.json()) as any).monitor.url).toBe("https://API.example.com/orders/v2");
  });

  it("runs the duplicate-URL check on PATCH too", async () => {
    const res = await api("PATCH", `/monitors/${id}`, alice, { url: "https://api.example.com/health" });
    expect(res.status).toBe(409);
    expect(((await res.json()) as any).error.code).toBe("DUPLICATE_MONITOR_URL");
  });

  it("runs the URL safety check on PATCH too", async () => {
    const res = await api("PATCH", `/monitors/${id}`, alice, { url: "http://10.1.2.3/" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as any).error.code).toBe("UNSAFE_URL");
  });

  it("rejects an empty or unknown PATCH body → 400 VALIDATION_ERROR", async () => {
    for (const body of [{}, { owner: "bob" }]) {
      const res = await api("PATCH", `/monitors/${id}`, alice, body);
      expect(res.status).toBe(400);
      expect(((await res.json()) as any).error.code).toBe("VALIDATION_ERROR");
    }
  });

  it("deletes a monitor (204), after which it is not found", async () => {
    expect((await api("DELETE", `/monitors/${id}`, alice)).status).toBe(204);
    expect((await api("GET", `/monitors/${id}`, alice)).status).toBe(404);
    expect((await api("DELETE", `/monitors/${id}`, alice)).status).toBe(404);
  });
});
