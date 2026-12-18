# TechTalks — PulseOps

API uptime monitoring and incident tracking.

**Program:** TechTalks Internship 2026  
**Team:** Carlo, Gaelle, Mirla, Majd  
**Status:** MVP complete and deployed  
**Live site:** https://pulseops-web-bikv.onrender.com  
**API:** https://pulseops-api-rp1c.onrender.com (health check: [`/api/health`](https://pulseops-api-rp1c.onrender.com/api/health))

> The live site runs on Render's free plan. After about 15 minutes without visitors it goes to sleep, and the first page load can take up to a minute. See [Hosting](#6-hosting-on-render).

## Contents

1. [What PulseOps does](#1-what-pulseops-does)
2. [Feature tour](#2-feature-tour)
3. [Technology](#3-technology)
4. [Run it locally](#4-run-it-locally)
5. [Run the acceptance test](#5-run-the-acceptance-test)
6. [Hosting on Render](#6-hosting-on-render)
7. [Repository structure](#7-repository-structure)
8. [How we work](#8-how-we-work)
9. [Security](#9-security)
10. [Documentation](#10-documentation)

## 1. What PulseOps does

PulseOps lets developers watch their HTTP APIs. You add an endpoint, PulseOps checks it on a schedule, records the status and response time of every check, and opens an incident when the endpoint fails. You follow the incident, add notes while you investigate, and resolve it once the endpoint is back up.

- **Accounts:** register and log in. Every user sees only their own monitors and incidents.
- **Monitors:** create, view, edit, pause and delete. Each monitor has a URL, a check interval (1 minute to 24 hours, default 5 minutes), a timeout (1 to 30 seconds, default 10) and an optional expected status code.
- **Checks:** run automatically on each monitor's interval, or on demand with **Run check now**. A check is **up** when the endpoint answers with the expected status, or with any 2xx/3xx when none is set.
- **Incidents:** a failed check opens an incident, at most one open incident per monitor. Severity is **critical** when there was no response at all (timeout, connection or DNS error, blocked URL) and **major** when the server answered with the wrong status. A successful check records the recovery, but only the owner resolves the incident, and only once the monitor is up again.
- **Dashboard:** status of every monitor at a glance, refreshed every 30 seconds while the tab is open.

## 2. Feature tour

### Dashboard
Every monitor with its current status, last response time and any open incident. It refreshes itself every 30 seconds.

![Dashboard](docs/images/dashboard.png)

### Monitors
The list of your monitors, with paused ones marked. **Add monitor** opens a form for the name, URL, interval, timeout and expected status. Unsafe URLs (private or internal addresses) and duplicates are rejected.

![Monitors](docs/images/monitors.png)

![Add a monitor](docs/images/add-monitor.png)

### Checks
A monitor's page shows its status, its latest response time, a response-time chart and the paged check history. **Run check now** runs a check immediately, up to 6 times a minute.

![Monitor detail](docs/images/monitor-detail.png)

### Incidents
All incidents, open and resolved, newest first. An incident shows its monitor, severity, cause, start and resolve times, and the team's notes. **Resolve** is enabled only once the monitor is up again.

![Incidents](docs/images/incidents.png)

![Incident detail](docs/images/incident-detail.png)

## 3. Technology

| Area | Stack |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, React Router, Recharts, Lucide React |
| Backend | Node.js 24, Express 5, TypeScript, Zod, Prisma 7 |
| Database | PostgreSQL 18.7 |
| Tests | Vitest, React Testing Library, jsdom, backend integration tests against a real PostgreSQL |
| Hosting | Render (static site, web service and PostgreSQL) |
| CI | GitHub Actions |

Exact package versions are in the committed `package-lock.json` files.

## 4. Run it locally

### Requirements

| Software | Version |
|---|---|
| Node.js | 24.22.3 (npm 11.19.1) |
| PostgreSQL | 18.7, or Docker Desktop to run it in a container |
| Git | Any recent version |

Recommended: VS Code with ESLint, Prettier, Prisma and Tailwind CSS IntelliSense, and Bruno for trying the API by hand. Never install React, Express, Prisma or TypeScript globally.

### Setup

From the repository root (PowerShell; if it blocks npm scripts, use `npm.cmd`):

```powershell
Copy-Item backend\.env.example backend\.env   # first: setup's Prisma step needs this file to exist
npm run setup          # installs root, backend and frontend packages and generates Prisma Client
```

Then open `backend\.env`:
- put your database user and password in `DATABASE_URL` and `TEST_DATABASE_URL`;
- replace the `JWT_SECRET` placeholder with a random value of at least 32 characters (the API refuses to start with the placeholder). Generate one with:

  ```powershell
  node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"
  ```

**Database:** pick one option.
- **Docker:** `npm run db:up` starts PostgreSQL 18.7 with `pulseops_dev` and `pulseops_test`, user and password `postgres`/`postgres`. Stop it with `npm run db:down`. If a local PostgreSQL already uses port 5432, set `PULSEOPS_DB_PORT=5433` first and use that port in `.env`.
- **Local PostgreSQL 18.7:** create the databases `pulseops_dev` and `pulseops_test` in pgAdmin.

Then:

```powershell
npm run db:migrate     # applies migrations to pulseops_dev and pulseops_test
npm run dev            # API on http://localhost:3001 and site on http://localhost:5173
npm test               # backend and frontend tests
```

Open http://localhost:5173, register an account and add a monitor.

**Scheduled checks locally:** they don't run inside `npm run dev` by default. Start the checker in a second terminal with `npm --prefix backend run worker`, or set `RUN_SCHEDULER_IN_API=true` in `backend\.env`. **Run check now** works either way.

### Environment variables

All of them are in [`backend/.env.example`](backend/.env.example), with comments. The ones you'll touch:

| Variable | What it is |
|---|---|
| `DATABASE_URL` | Your local `pulseops_dev` database |
| `TEST_DATABASE_URL` | A separate database whose name ends in `_test`, used only by tests |
| `JWT_SECRET` | Signs login sessions, at least 32 random characters |
| `FRONTEND_ORIGIN` | The site allowed by CORS (`http://localhost:5173` locally) |
| `RUN_SCHEDULER_IN_API` | `true` runs scheduled checks inside the API process (as on Render) |
| `WORKER_CONCURRENCY`, `WORKER_TICK_MS` | How many checks run at once, and how often the checker looks for due monitors |
| `CHECK_RETENTION_DAYS` | Delete check history older than this many days; `0` keeps everything |
| `HEARTBEAT_URL` | Optional "still alive" ping to an outside service such as healthchecks.io |
| `TRUST_PROXY` | Number of proxies in front of the API: `0` locally, `3` on Render |

Never commit `.env` files or credentials.

More detail: [backend/README.md](backend/README.md) and [frontend/README.md](frontend/README.md).

## 5. Run the acceptance test

This is the PRD section 6 acceptance test. [docs/api/README.md §7](docs/api/README.md#7-user-journey--api-calls-pulse-62) maps each step to the API calls behind it.

### The test API

The test uses a small, separate service with endpoints we control: **[monitor-test-api](https://github.com/MajdMaroun/monitor-test-api)** ([PULSE-97](https://pulseops-internship.atlassian.net/browse/PULSE-97)), live at **https://pulseops-test-api.onrender.com**.

| Endpoint | Behaviour |
|---|---|
| `/healthy` | Always `200` |
| `/slow` | `200` after 3 s (change with `?delay=<ms>`, max 30 s) |
| `/flaky` | `200` while working, `503` while failing |
| `/flaky/state` | Read-only: shows whether `/flaky` is working or failing |

Switch `/flaky` with `POST /flaky/fail` and `POST /flaky/recover`. Both need the admin token, which the team shares privately (never in Git or Jira). The switch is instant, with no redeploy. The [monitor-test-api README](https://github.com/MajdMaroun/monitor-test-api#readme) has the curl and PowerShell commands.

**Before you start:** the test API is also on Render's free plan. Open `/healthy` a minute early so the first checks don't time out, and check `/flaky/state` before step 4, because a restart resets `/flaky` to working.

### Steps

Run it on the live site or locally:

1. **Register and log in** as User A.
2. **Add three monitors** with a 1-minute interval and the default 10 s timeout: `/healthy`, `/slow` and `/flaky`.
3. **Watch the checks:** the dashboard shows all three **up** with response times, and `/slow` shows a response time of about 3 s. Open a monitor and click **Run check now**; the new check appears in the history and the chart. (A `?delay` above the monitor's timeout shows as a timeout instead.)
4. **Make `/flaky` fail** with `POST /flaky/fail`. Within one interval the monitor turns **down** and exactly one incident opens, with severity **major** (HTTP 503) and its cause. Further failed checks continue the same incident.
5. **Investigate:** open the incident and add a note. Resolving now is refused, because the monitor is still down.
6. **Make `/flaky` recover** with `POST /flaky/recover`. The next check shows **up**. **Resolve** the incident; it moves to resolved with its resolve time.
7. **Check privacy:** register User B in a private window. User B sees no monitors or incidents, and opening User A's monitor or incident URL shows "not found".

On the live site, keep a tab open on the dashboard during the test so the free API doesn't fall asleep (see below).

## 6. Hosting on Render

PulseOps is deployed with the Render Blueprint in [`render.yaml`](render.yaml). The full guide, including redeploying and troubleshooting, is in **[docs/deployment.md](docs/deployment.md)**.

| Render service | Plan | What it runs |
|---|---|---|
| `pulseops-web` | Free static site | The React build. Forwards `/api/*` to the API so the login cookie stays first-party |
| `pulseops-api` | Free web service | The Express API. Applies database migrations on start and also runs the scheduled checks |
| `pulseops-db` | Free PostgreSQL | The database |
| `pulseops-worker` | Paid (optional) | A dedicated checker; commented out in `render.yaml` |

- **Deploys:** every merge to `main` redeploys the site and the API automatically.
- **Scheduled checks run inside the API** (`RUN_SCHEDULER_IN_API=true`), because Render background workers have no free plan. The free API sleeps after about 15 minutes without visitors, and checks pause while it sleeps. Opening the site wakes it, and it checks every overdue monitor right away. For checks around the clock, enable `pulseops-worker` (steps in docs/deployment.md).
- **Free database:** Render deletes free databases after a time limit; check it in the Render dashboard.
- **Known issue:** login rate limits are not per visitor for requests that come through the site's `/api` rewrite. See "Known issue: rate limit" in docs/deployment.md.

## 7. Repository structure

```text
techtalks-pulseops/
├── frontend/            # React app (Vite)
├── backend/             # Express API, check worker, Prisma schema and migrations
├── docs/                # API, backend, frontend, database, deployment and workflow docs
├── docker/              # Local PostgreSQL setup for Docker
├── .github/             # PR template and CI workflow
├── docker-compose.yml   # npm run db:up / db:down
├── render.yaml          # Render Blueprint
├── package.json         # Root scripts: setup, dev, db:*, test
└── README.md
```

## 8. How we work

The full rules are in **[docs/workflow.md](docs/workflow.md)**. In short:

1. Branch from the latest `main`: `<type>/PULSE-<id>-<short-name>` (types: `feature`, `fix`, `docs`, `test`, `chore`).
2. Commit as `type(scope): summary (PULSE-<id>)`.
3. Open a PR with the template, link the Jira ticket, and request the reviewer named in Jira.
4. The author merges with **Squash and merge**, deletes the branch, and moves the Jira ticket to Done.

### Merge rules

`main` is protected. A PR can merge only when:
- it has **1 approval** from someone other than the author (a new commit dismisses earlier approvals);
- all review conversations are resolved;
- **all three CI checks pass** and the branch is up to date with `main`.

### CI

Every pull request to `main`, and every push to `main`, runs [`.github/workflows/ci.yml`](.github/workflows/ci.yml) with Node 24.22.3. All three jobs are required:

| Job | What it runs |
|---|---|
| Backend (typecheck, test, build) | `npm ci`, `db:generate`, `typecheck`, `npm test`, `build` in `backend/` |
| Backend database tests (PostgreSQL 18.7) | A throwaway PostgreSQL 18.7, then `db:test:prepare`, `test:db` and `docs/database/verify.sql` |
| Frontend (lint, test, build) | `npm ci`, `lint`, `npm test`, `build` in `frontend/` |

**Reading a failure:** on the PR, click **Details** next to the red ✗, open the red step and scroll to the first error. Run the same command in that folder locally to reproduce it.

## 9. Security

- Passwords are hashed; sessions use an `HttpOnly`, `SameSite=Lax` cookie signed with `JWT_SECRET`.
- Every monitor and incident query is scoped to its owner; another user's IDs return `404`.
- Monitored URLs must be public HTTP(S) addresses. Private and internal networks are blocked, checked again on every request, redirects are not followed, and every check has a timeout.
- All API input is validated with Zod. JSON bodies over 100 kb are refused.
- Strict security headers (helmet), CORS for the site only, and rate limits on login, register and **Run check now**.
- No secrets in the repository: `.env` files are ignored, and Render generates `JWT_SECRET` in production.

Details: [backend/README.md](backend/README.md) "Security".

## 10. Documentation

| Document | What's in it |
|---|---|
| [REST API contract](docs/api/README.md) and [OpenAPI spec](docs/api/openapi.yaml) | Every endpoint, validation rule, error code and the incident rules |
| [Backend](docs/backend/README.md) and [backend/README.md](backend/README.md) | Structure, scripts, environment, check worker, security |
| [Frontend](docs/frontend/README.md) and [frontend/README.md](frontend/README.md) | Structure, pages, sign-in, configuration |
| [Database design](docs/database/README.md) | ERD, tables, indexes, `schema.sql`, `verify.sql` |
| [Deployment on Render](docs/deployment.md) | Live addresses, redeploying, scheduled checks, troubleshooting |
| [Repository workflow](docs/workflow.md) | Branching, review and merge rules |
| [Architecture notes](docs/architecture/repository-structure-and-branching.md) | Repository structure and branching decisions |

Outside the repository:
- **Jira** (tasks, sprints, acceptance criteria): https://pulseops-internship.atlassian.net/jira
- **PRD** (product requirements, Notion): https://www.notion.so/41a4cd9e492d80429fe9fca7d4197128
- **TDD** (system architecture, Notion): https://www.notion.so/41b4cd9e492d8039a742d90d649d93b9
