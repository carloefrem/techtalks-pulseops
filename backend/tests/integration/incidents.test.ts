import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createApp } from "../../src/app.js";
import { MemoryUserRepository } from "../support/memoryUserRepository.js";
import { MemoryIncidentRepository } from "../support/memoryIncidentRepository.js";

/**
 * R5 incident routes over real HTTP (PULSE-94, docs/api/README.md §5.5), using in-memory
 * stores so it runs with `npm test` on any computer. The SQL side (ownership, the resolve
 * conditions, the one-open-incident rule) is covered by incidents.db.test.ts (`npm run test:db`).
 */
const FRONTEND = "http://localhost:5173";
const SECRET = "integration-test-secret-at-least-32-chars";

let server: Server;
let baseUrl: string;
let users: MemoryUserRepository;
let incidents: MemoryIncidentRepository;

beforeAll(async () => {
  users = new MemoryUserRepository();
  incidents = new MemoryIncidentRepository();
  const app = createApp({
    frontendOrigin: FRONTEND,
    auth: { users, session: { jwtSecret: SECRET, secureCookies: false }, bcryptCost: 4 },
    incidents: { incidents },
    // These tests register many users; keep the login/register limit (PULSE-111) out of the way.
    authRateLimit: { windowMs: 60_000, max: 10_000 },
  });
  server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, () => resolve(s));
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

interface Session {
  cookie: string;
  userId: bigint;
}

let counter = 0;
async function signUp(): Promise<Session> {
  counter += 1;
  const res = await fetch(`${baseUrl}/api/auth/register`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ email: `inc${counter}@example.com`, password: "correct horse battery" }),
  });
  expect(res.status).toBe(201);
  const match = /pulseops_session=[^;]*/.exec(res.headers.get("set-cookie") ?? "");
  if (!match) throw new Error("No session cookie");
  const { user } = (await res.json()) as { user: { id: string } };
  return { cookie: match[0], userId: BigInt(user.id) };
}

function get(path: string, session?: Session) {
  return fetch(`${baseUrl}/api${path}`, { headers: session ? { cookie: session.cookie } : {} });
}

function post(path: string, session: Session | undefined, body?: unknown) {
  return fetch(`${baseUrl}/api${path}`, {
    method: "POST",
    headers: {
      ...(body !== undefined ? { "content-type": "application/json" } : {}),
      ...(session ? { cookie: session.cookie } : {}),
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
}

async function errorCode(res: Response): Promise<string> {
  const body = (await res.json()) as { error: { code: string; details: unknown[] } };
  expect(Array.isArray(body.error.details)).toBe(true);
  return body.error.code;
}

let alice: Session;
let bob: Session;

beforeEach(async () => {
  incidents.reset();
  alice = await signUp();
  bob = await signUp();
});

describe("authentication", () => {
  it.each([
    ["GET", "/incidents"],
    ["GET", "/incidents/1"],
    ["POST", "/incidents/1/notes"],
    ["POST", "/incidents/1/resolve"],
  ])("%s %s without a session is 401 UNAUTHENTICATED", async (method, path) => {
    const res = method === "GET" ? await get(path) : await post(path, undefined, { body: "x" });
    expect(res.status).toBe(401);
    expect(await errorCode(res)).toBe("UNAUTHENTICATED");
  });
});

describe("GET /api/incidents", () => {
  it("lists only my incidents, newest first, in the contract shape and without notes", async () => {
    const api = incidents.addMonitor(alice.userId, "Payments API");
    const web = incidents.addMonitor(alice.userId, "Website", "up");
    const older = incidents.addIncident(api, { severity: "major", cause: "Unexpected HTTP status 503" });
    const newer = incidents.addIncident(web);
    incidents.addIncident(incidents.addMonitor(bob.userId, "Bob's API"));

    const res = await get("/incidents", alice);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.nextBefore).toBeNull();
    expect(body.incidents.map((i: { id: string }) => i.id)).toEqual([String(newer), String(older)]);
    expect(body.incidents[1]).toEqual({
      id: String(older),
      monitorId: String(api),
      monitorName: "Payments API",
      monitorCurrentStatus: "down",
      status: "open",
      severity: "major",
      startedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/),
      resolvedAt: null,
      cause: "Unexpected HTTP status 503",
      createdAt: expect.any(String),
    });
    expect(body.incidents[0]).not.toHaveProperty("notes");
  });

  it("filters by status and by monitorId", async () => {
    const a = incidents.addMonitor(alice.userId, "A");
    const b = incidents.addMonitor(alice.userId, "B");
    const open = incidents.addIncident(a);
    const resolved = incidents.addIncident(b, { status: "resolved", recoveredAt: new Date(), resolvedAt: new Date() });

    const ids = async (query: string) =>
      ((await (await get(`/incidents${query}`, alice)).json()).incidents as { id: string }[]).map((i) => i.id);
    expect(await ids("?status=open")).toEqual([String(open)]);
    expect(await ids("?status=resolved")).toEqual([String(resolved)]);
    expect(await ids(`?monitorId=${b}`)).toEqual([String(resolved)]);
    expect(await ids(`?monitorId=${a}&status=resolved`)).toEqual([]);
  });

  it("pages with limit and the nextBefore cursor, and the last page has nextBefore: null", async () => {
    const m = incidents.addMonitor(alice.userId, "M");
    const created = [1, 2, 3, 4, 5].map(() => incidents.addIncident(m)).reverse(); // newest first

    const first = await (await get("/incidents?limit=2", alice)).json();
    expect(first.incidents.map((i: { id: string }) => i.id)).toEqual(created.slice(0, 2).map(String));
    expect(first.nextBefore).toBe(first.incidents[1].startedAt);

    const second = await (await get(`/incidents?limit=2&before=${encodeURIComponent(first.nextBefore)}`, alice)).json();
    expect(second.incidents.map((i: { id: string }) => i.id)).toEqual(created.slice(2, 4).map(String));

    const last = await (await get(`/incidents?limit=2&before=${encodeURIComponent(second.nextBefore)}`, alice)).json();
    expect(last.incidents.map((i: { id: string }) => i.id)).toEqual([String(created[4])]);
    expect(last.nextBefore).toBeNull();
  });

  it("a full last page still returns nextBefore: null", async () => {
    const m = incidents.addMonitor(alice.userId, "M");
    incidents.addIncident(m);
    incidents.addIncident(m);
    const body = await (await get("/incidents?limit=2", alice)).json();
    expect(body.incidents).toHaveLength(2);
    expect(body.nextBefore).toBeNull();
  });

  it.each([
    ["status=closed", "status"],
    ["limit=0", "limit"],
    ["limit=501", "limit"],
    ["limit=ten", "limit"],
    ["before=yesterday", "before"],
    ["sort=asc", "(body)"],
  ])("?%s is 400 VALIDATION_ERROR on %s", async (query, field) => {
    const res = await get(`/incidents?${query}`, alice);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details[0].field).toBe(field);
  });

  it.each(["abc", "0", "-1", "99999999999999999999"])("a malformed monitorId (%s) is 404 NOT_FOUND", async (monitorId) => {
    const res = await get(`/incidents?monitorId=${monitorId}`, alice);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("NOT_FOUND");
  });

  it("another user's monitorId is 404 NOT_FOUND, like a missing one (BR-01)", async () => {
    const bobs = incidents.addMonitor(bob.userId, "Bob's");
    incidents.addIncident(bobs);
    for (const id of [bobs, 9999n]) {
      const res = await get(`/incidents?monitorId=${id}`, alice);
      expect(res.status).toBe(404);
      expect(await errorCode(res)).toBe("NOT_FOUND");
    }
  });
});

describe("GET /api/incidents/:id", () => {
  it("returns the incident with its notes, oldest first", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "Payments API"));
    await post(`/incidents/${id}/notes`, alice, { body: "first" });
    await post(`/incidents/${id}/notes`, alice, { body: "second" });

    const res = await get(`/incidents/${id}`, alice);
    expect(res.status).toBe(200);
    const { incident } = await res.json();
    expect(incident).toMatchObject({ id: String(id), monitorName: "Payments API", status: "open" });
    expect(incident.notes.map((n: { body: string }) => n.body)).toEqual(["first", "second"]);
    expect(incident.notes[0]).toEqual({ id: expect.stringMatching(/^\d+$/), body: "first", createdAt: expect.any(String) });
  });

  it("another user's incident, a missing one and a malformed id are all 404 NOT_FOUND", async () => {
    const bobs = incidents.addIncident(incidents.addMonitor(bob.userId, "Bob's"));
    for (const id of [String(bobs), "9999", "abc", "1.5", "0"]) {
      const res = await get(`/incidents/${id}`, alice);
      expect(res.status, id).toBe(404);
      expect(await errorCode(res)).toBe("NOT_FOUND");
    }
  });
});

describe("POST /api/incidents/:id/notes", () => {
  it("adds a trimmed note and returns 201 with it", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M"));
    const res = await post(`/incidents/${id}/notes`, alice, { body: "  Upstream DB restarted at 09:04.  " });
    expect(res.status).toBe(201);
    const { note } = await res.json();
    expect(note).toEqual({ id: expect.stringMatching(/^\d+$/), body: "Upstream DB restarted at 09:04.", createdAt: expect.any(String) });
  });

  it("keeps HTML as plain text (the frontend renders it as text)", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M"));
    const res = await post(`/incidents/${id}/notes`, alice, { body: "<img src=x onerror=alert(1)>" });
    expect((await res.json()).note.body).toBe("<img src=x onerror=alert(1)>");
  });

  it("allows notes on a resolved incident (README Q6)", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M", "up"), {
      status: "resolved",
      recoveredAt: new Date(),
      resolvedAt: new Date(),
    });
    expect((await post(`/incidents/${id}/notes`, alice, { body: "post-mortem done" })).status).toBe(201);
  });

  it.each([
    [{ body: "" }, "body"],
    [{ body: "   " }, "body"],
    [{ body: "x".repeat(2001) }, "body"],
    [{}, "body"],
    [{ body: 42 }, "body"],
    [{ body: "ok", extra: true }, "(body)"],
  ])("rejects %j with 400 VALIDATION_ERROR", async (payload, field) => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M"));
    const res = await post(`/incidents/${id}/notes`, alice, payload);
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error.code).toBe("VALIDATION_ERROR");
    expect(body.error.details[0].field).toBe(field);
  });

  it("accepts exactly 2000 characters", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M"));
    expect((await post(`/incidents/${id}/notes`, alice, { body: "x".repeat(2000) })).status).toBe(201);
  });

  it("can't add a note to another user's incident (404, nothing saved)", async () => {
    const bobs = incidents.addIncident(incidents.addMonitor(bob.userId, "Bob's"));
    const res = await post(`/incidents/${bobs}/notes`, alice, { body: "sneaky" });
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("NOT_FOUND");
    const { incident } = await (await get(`/incidents/${bobs}`, bob)).json();
    expect(incident.notes).toEqual([]);
  });
});

describe("POST /api/incidents/:id/resolve (BR-04)", () => {
  it("is 409 MONITOR_STILL_DOWN while the monitor is down", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M", "down"));
    const res = await post(`/incidents/${id}/resolve`, alice);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("MONITOR_STILL_DOWN");
    expect((await (await get(`/incidents/${id}`, alice)).json()).incident.status).toBe("open");
  });

  it("is 409 MONITOR_STILL_DOWN when the monitor is up but no recovery was recorded yet", async () => {
    const id = incidents.addIncident(incidents.addMonitor(alice.userId, "M", "up"));
    const res = await post(`/incidents/${id}/resolve`, alice);
    expect(res.status).toBe(409);
    expect(await errorCode(res)).toBe("MONITOR_STILL_DOWN");
  });

  it("resolves after recovery: 200 with status resolved and resolvedAt set", async () => {
    const monitor = incidents.addMonitor(alice.userId, "M", "down");
    const id = incidents.addIncident(monitor);
    incidents.setMonitorStatus(monitor, "up");
    incidents.markRecovered(id);

    const res = await post(`/incidents/${id}/resolve`, alice);
    expect(res.status).toBe(200);
    const { incident } = await res.json();
    expect(incident).toMatchObject({ id: String(id), status: "resolved", monitorCurrentStatus: "up", notes: [] });
    expect(incident.resolvedAt).toEqual(expect.any(String));
  });

  it("is 409 INCIDENT_ALREADY_RESOLVED the second time", async () => {
    const monitor = incidents.addMonitor(alice.userId, "M", "up");
    const id = incidents.addIncident(monitor);
    incidents.markRecovered(id);
    expect((await post(`/incidents/${id}/resolve`, alice)).status).toBe(200);

    const again = await post(`/incidents/${id}/resolve`, alice);
    expect(again.status).toBe(409);
    expect(await errorCode(again)).toBe("INCIDENT_ALREADY_RESOLVED");
  });

  it("can't resolve another user's incident (404) and leaves it open", async () => {
    const monitor = incidents.addMonitor(bob.userId, "Bob's", "up");
    const id = incidents.addIncident(monitor);
    incidents.markRecovered(id);

    const res = await post(`/incidents/${id}/resolve`, alice);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("NOT_FOUND");
    expect((await (await get(`/incidents/${id}`, bob)).json()).incident.status).toBe("open");
  });

  it("a malformed id is 404 NOT_FOUND", async () => {
    const res = await post("/incidents/not-a-number/resolve", alice);
    expect(res.status).toBe(404);
    expect(await errorCode(res)).toBe("NOT_FOUND");
  });
});
