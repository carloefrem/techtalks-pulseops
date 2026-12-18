# PulseOps backend

Express 5 + TypeScript REST API with Prisma 7 and PostgreSQL 18.7. The full design is in [`docs/backend/README.md`](../docs/backend/README.md) (PR #2), and the database design is in `docs/database/` (PR #1).

If PowerShell blocks npm scripts, use `npm.cmd` instead of `npm`.

## First-time setup (clean checkout)

1. In pgAdmin, create two databases on your PostgreSQL 18.7: `pulseops_dev` and `pulseops_test`.
2. From `backend/`:
   ```powershell
   Copy-Item .env.example .env   # then put YOUR user/password in DATABASE_URL and TEST_DATABASE_URL, and set JWT_SECRET (see below)
   npm ci
   npm run db:generate           # required: generates Prisma Client (npm ci does not)
   npm run db:deploy             # creates the tables in pulseops_dev
   npm run db:check              # expect: db ok: database=pulseops_dev postgres=18.7 ...
   npm run dev                   # http://localhost:3001
   ```
3. Open `http://localhost:3001/api/health`. You should see `{"status":"ok"}`.

## Tests

```powershell
npm test                    # all tests; database tests run only if TEST_DATABASE_URL is set in .env
npm run db:test:prepare     # one time / after new migrations: migrates pulseops_test
npm run test:db             # database tests (uses TEST_DATABASE_URL only)
```

**Safety guard:** database tests and `db:test:prepare` refuse to run unless `TEST_DATABASE_URL`:
- is a local database whose name ends in `_test`
- is not the same database as `DATABASE_URL`
- is not used with `NODE_ENV=production`

After connecting, the tests also check that the server really is serving that `_test` database. Your dev data can't be touched by tests.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start with auto-restart on save |
| `npm run build` / `npm start` | Compile `src/` to `dist/` / run `dist/server.js` |
| `npm run worker` / `npm run start:worker` | Start the check worker (from source / from `dist/`). It runs as its own process next to the API |
| `npm run typecheck` | Type errors in `src/`, `scripts/` and `tests/` |
| `npm test` | All tests (database tests are skipped when `TEST_DATABASE_URL` is not set) |
| `npm run test:db` | Database tests: connectivity, the auth user store, monitors, the check worker, incidents and UTC timestamps (needs `TEST_DATABASE_URL`) |
| `npm run db:generate` | Generate Prisma Client into `src/generated/` (not committed) |
| `npm run db:deploy` | Apply committed migrations to `DATABASE_URL` |
| `npm run db:migrate` | Create a new migration in development (read the generated SQL before committing) |
| `npm run db:check` | Connectivity check: prints `db ok ...` or exits with code 1 |
| `npm run db:test:prepare` | Guard + apply migrations to `TEST_DATABASE_URL` |
| `npm run db:studio` | Browse your local data |

## Time zone

The API pins every database connection to UTC (`-c TimeZone=UTC` in `src/db/prisma.ts`, PULSE-127), whatever the server's `TimeZone` setting is. A local PostgreSQL installed on a Windows laptop set to Beirut needs no extra setup. All `TIMESTAMPTZ` values are returned as UTC ISO 8601 strings, such as `2026-12-13T10:00:00.000Z`.

Why: `@prisma/adapter-pg` 7.10.1 assumes a UTC session. In any other session, timestamps set by the database (`DEFAULT now()`) come back shifted by the server's offset, and dates written by the API are stored shifted the other way.

## Environment variables

| Variable | Required | Notes |
|---|---|---|
| `NODE_ENV` | no | default `development` |
| `PORT` | no | default `3001` |
| `FRONTEND_ORIGIN` | yes | the only origin allowed by CORS |
| `DATABASE_URL` | yes | your `pulseops_dev` database (every connection runs in UTC, see below) |
| `TEST_DATABASE_URL` | tests only | your `pulseops_test` database |
| `TRUST_PROXY` | no | default `0`. Number of reverse proxies in front of the API, so rate limits see real client IPs. On Render it is `3` (measured, see [docs/deployment.md](../docs/deployment.md) "Known issue: rate limit") |
| `JWT_SECRET` | yes | signs login sessions; at least 32 random characters. Generate one with `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
| `HEARTBEAT_URL` | no | empty = off. `https` ping URL from an outside service (e.g. healthchecks.io). Secret: never logged |
| `HEARTBEAT_INTERVAL_SECONDS` | no | default `300` (5 min), allowed 60–3600 |
| `RUN_SCHEDULER_IN_API` | no | default `false`. `true` runs the check worker inside the API process (free hosting without a background worker). Only `true`/`false` accepted. The `WORKER_*` and `CHECK_RETENTION_DAYS` settings below then apply to the API too |
| `WORKER_CONCURRENCY` | no | worker only, default `10`. Most checks running at once (1–100) |
| `WORKER_TICK_MS` | no | worker only, default `5000`. How often an idle worker looks for due monitors |
| `WORKER_SHUTDOWN_TIMEOUT_MS` | no | worker only, default `20000`. How long a stopping worker waits for running checks |
| `CHECK_RETENTION_DAYS` | no | worker only, default `0` (keep all history). Check results older than this are deleted hourly in batches |

Never commit `.env`. It is already in `.gitignore`.

## Heartbeat: knowing when PulseOps itself is down (PULSE-117)

Lesson from the AWS S3 outage (2017): the status page depended on the system that was down, so it kept saying "all good". PulseOps watches other people's APIs, but if PulseOps stops, it just goes quiet.

- When `HEARTBEAT_URL` is set, the server sends a "still alive" ping to that URL right away and then every `HEARTBEAT_INTERVAL_SECONDS`.
- It only says "alive" if the database answers. If the database is down, it pings `<HEARTBEAT_URL>/fail`, so the alert comes at once.
- The outside service runs somewhere else. When the pings stop (crash, bad deploy, host down), it emails the team.
- A failed ping is logged (without the URL) and never crashes the server. Each ping times out after 10 s, and a slow ping is never stacked on top of another.
- **Setup:** create a check on healthchecks.io (free), with the period matching the interval (5 min) and a grace time of about 5 min, add the team's emails, and put its ping URL in `HEARTBEAT_URL` in the host's environment settings.
- **Free hosting caveat:** a free Render web service sleeps after about 15 minutes without visitors, and the pings stop then too, which looks like an outage. Turn the heartbeat on where the process runs all the time (the worker from PULSE-92, which can call the same `startHeartbeat`), or accept that alert while on the free plan.

## Check worker (PULSE-92, PULSE-120)

`npm run worker` starts the scheduled checker as a separate process. With `RUN_SCHEDULER_IN_API=true`, the API starts the same runtime (`src/worker/runtime.ts`: scheduler, heartbeat log, retention, graceful stop) in its own process instead; production uses this because Render background workers need a paid plan (docs/deployment.md). Each tick it **claims** active monitors that are due (`next_check_at` has passed) and not already claimed. One `UPDATE … FROM (SELECT … FOR UPDATE SKIP LOCKED) RETURNING` sets a **lease**, `claimed_until`, of the monitor's timeout plus 60 s. Two workers, or two ticks, can't check the same monitor at once. It claims only as many monitors as it has free slots (`WORKER_CONCURRENCY`), so a claimed monitor is checked right away.

Each check (`src/monitoring/httpCheck.ts`) runs the URL safety rules again and connects only to the addresses it just checked. It doesn't follow redirects, and `timeout_ms` bounds the whole attempt. With no HTTP response, `http_status` and `response_time_ms` stay `null` and `error_message` says why. `duration_ms` is always saved.

The result is saved by `src/monitoring/completeCheck.ts` in one transaction (docs/database/README.md §4):
1. Lock the monitor and insert the `check_results` row.
2. For a scheduled check, release the lease and set `next_check_at` one interval after the check started. This only happens if the lease is still this worker's.
3. Update `current_status` and `last_checked_at`, but only if the result is newer than the last applied one.
4. For an applied result, call the `onCheckSaved` hook with the same transaction. PULSE-94 passes `applyCheckToIncidents` there, so a check and its incident change commit together. The manual check endpoint uses the same `checkMonitor()`.

**Reliability (PULSE-120)**
- **Graceful shutdown:** on `SIGTERM`/`SIGINT` (Render sends `SIGTERM` on every deploy), the worker stops claiming. It waits up to `WORKER_SHUTDOWN_TIMEOUT_MS` for running checks, closes the database pool and exits `0`. Inside the API, the HTTP server finishes its open requests at the same time, and the pool closes after both.
- **Crash recovery:** if a worker dies mid-check, nothing releases its lease. When `claimed_until` passes, the next tick claims the monitor again, so it never stops being checked. A slow worker whose lease already ran out can't release the new worker's lease.
- **Retention:** with `CHECK_RETENTION_DAYS` above 0, the worker deletes older check results at startup and then hourly, 1000 rows per statement with a short pause between batches. An incident whose first check is deleted keeps its row (`first_check_id` becomes `null`). The default `0` keeps everything, because retention is still a team decision (BR-05).
- **Heartbeat:** every minute the worker logs `[worker] heartbeat: last loop …, running …, checks saved …`. A missing line or an old "last loop" in the host's logs means the worker has stalled.

### Check routes

- `GET /api/monitors/:id/checks?limit=50&before=<ISO time>`: the monitor's history, newest first. `limit` is 1–500 (default 50). `nextBefore` in the response is the `before` for the next page, or `null` on the last page.
- `POST /api/monitors/:id/checks`: runs a check now with the worker's own `checkMonitor()`, waits for it (at most `timeout_ms`) and returns `201` with `{ check, monitor }`. It works on a paused monitor too and doesn't move `next_check_at`. Limited to 6 per minute per user (`manualCheckRateLimiter`, PULSE-111).
- Both need a session; another user's monitor is `404`. Code: `src/modules/checks/`.

## Security (PULSE-111)

- **Headers:** `helmet` with a strict CSP (`default-src 'none'`), since the API serves only JSON. No `X-Powered-By`.
- **CORS:** only `FRONTEND_ORIGIN` gets `Access-Control-*` headers (with credentials). Any other origin gets none.
- **Body size:** JSON bodies over 100 kb get `413 PAYLOAD_TOO_LARGE`.
- **Rate limits:** `POST /api/auth/login` and `/register` share 10 requests per 15 minutes per client IP, then `429 RATE_LIMITED` with `Retry-After`. `POST /api/monitors/:id/checks` allows 6 per minute per signed-in user (`manualCheckRateLimiter()`, mounted after `requireAuth`, which provides the `res.locals.userId` it keys on).
- **Behind a proxy:** set `TRUST_PROXY` to the number of proxies in front of the API (`3` on Render, measured), or every client shares the proxy's IP and one budget. With `TRUST_PROXY=0` (local), a spoofed `X-Forwarded-For` is ignored.
- **Known limitations (MVP):** the counters live in memory, so they reset when the server restarts and aren't shared if several API instances run (a Redis store would fix both). Successful logins count toward the limit too, which is fine at 10 per 15 minutes.

## Database and migrations

- The first migration (`prisma/migrations/20261122000000_init`) is `docs/database/schema.sql` from PR #1, copied verbatim. The only difference since then is one comment on `incidents.severity` in `schema.sql` (updated in PULSE-112; the column and its CHECK constraint are unchanged). Merged migrations are never edited, so the migration keeps the old comment. It's hand-written because Prisma can't express the CHECK constraints, partial indexes and the `ON DELETE SET NULL (first_check_id)` foreign key.
- `prisma/schema.prisma` describes the same tables for Prisma Client. On a freshly migrated database,
  `npx prisma migrate diff --from-config-datasource --to-schema prisma/schema.prisma --script` prints `This is an empty migration.` (no drift).
- Prisma and `@prisma/client` are pinned to **7.10.1**. Upgrades get their own PR.
- IDs come back from Prisma as JavaScript `bigint`. Convert them to strings in API responses.

## Endpoints

| Method | Path | Response |
|---|---|---|
| GET | `/api/health` | `200 {"status":"ok"}`. Does not touch the database |
| POST | `/api/auth/register` | `201 {"user":{...}}` and sets the session cookie. `409 EMAIL_TAKEN`, `400 VALIDATION_ERROR` |
| POST | `/api/auth/login` | `200 {"user":{...}}` and sets the session cookie. `401 INVALID_CREDENTIALS` |
| POST | `/api/auth/logout` | `204`, clears the session cookie |
| GET | `/api/auth/me` | `200 {"user":{...}}`, or `401 UNAUTHENTICATED` without a valid session |
| GET | `/api/monitors` | `200 {"monitors":[...]}`: the signed-in user's monitors, ordered by name |
| POST | `/api/monitors` | `201 {"monitor":{...}}`. `400 VALIDATION_ERROR` / `UNSAFE_URL`, `409 DUPLICATE_MONITOR_URL` / `DUPLICATE_MONITOR_NAME` |
| GET | `/api/monitors/{id}` | `200 {"monitor":{...}}`, or `404 NOT_FOUND` (missing, malformed ID, or another user's) |
| PATCH | `/api/monitors/{id}` | `200 {"monitor":{...}}`: any subset of the create fields plus `isActive`. Same `400`/`404`/`409` rules |
| DELETE | `/api/monitors/{id}` | `204`. Its checks, incidents and notes are deleted too |
| GET | `/api/incidents` | `200 {"incidents":[...],"nextBefore":...}`, newest first. Filters: `status`, `monitorId`, `limit`, `before` |
| GET | `/api/incidents/{id}` | `200 {"incident":{...,"notes":[...]}}`, notes oldest first |
| POST | `/api/incidents/{id}/notes` | `201 {"note":{...}}`. `400 VALIDATION_ERROR` for an empty or over-2000-character note |
| POST | `/api/incidents/{id}/resolve` | `200 {"incident":{...}}`. `409 MONITOR_STILL_DOWN`, `409 INCIDENT_ALREADY_RESOLVED` |

**Monitors (PULSE-89):** every monitor route needs a session and only sees the signed-in user's monitors (BR-01). The URL is saved as typed. A normalized copy (`url_normalized`, docs/api/README.md §6.3) is unique per user in the database, so two equivalent URLs can't both be saved, even by concurrent requests. Each create, and each edit that changes the URL, runs the URL safety check (`src/monitoring/urlPolicy.ts`, PULSE-90) first.

**Incidents (PULSE-94):** every incident route needs a session. Another user's incident (or monitor, in `?monitorId=`) and a malformed ID all return `404 NOT_FOUND` (BR-01, contract §6.5).

**Sessions (PULSE-87):** a signed JWT (HS256, 7 days) in the `pulseops_session` cookie: `HttpOnly`, `SameSite=Lax`, `Path=/api`, and `Secure` in production. The frontend never reads it; it only sends requests with `credentials: "include"`. Protected routes use `requireAuth`, which puts the user's ID in `res.locals.userId`.
`JWT_SECRET` must be a real random value: the `.env.example` placeholder is rejected at startup.

**Known limitation (MVP):** the session is stateless, so logout only clears the cookie. A token that was copied before logout stays valid until it expires (7 days), and changing `JWT_SECRET` is the only way to revoke every session at once. A later option is a per-user `token_version` column checked by `requireAuth`, bumped on logout or password change.

Unknown routes return `404 {"error":{"code":"ROUTE_NOT_FOUND",...}}` (`NOT_FOUND` is kept for a missing or not-owned resource), and malformed JSON returns `400 INVALID_JSON`.

**Incidents (PULSE-94):** checks open incidents and record recovery; only the owner resolves them (BR-04).
The check worker and the manual check (PULSE-92) call `applyCheckToIncidents(tx, check)` from `src/incidents/incidentLifecycle.ts` right after saving each check, in the same transaction:

- A failed check opens an incident if none is open (severity from `severityForOutcome()`), or continues the open one. The partial unique index keeps it to one open incident per monitor, even when checks race.
- A successful check sets `recovered_at` on the open incident. It never resolves it.
- `POST /incidents/{id}/resolve` succeeds only when the monitor is `up` **and** a successful check has been recorded since the failure (`recovered_at`). This is what the database's `incidents_resolve_needs_recovery` constraint requires. Until the worker runs, no incident can be resolved.
