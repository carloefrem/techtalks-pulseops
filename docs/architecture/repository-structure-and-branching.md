# PulseOps – Repository Structure and Branching Conventions

## 1. Repository Structure

PulseOps is a monorepo: frontend, backend and documentation live in one GitHub repository. This section describes the structure as it currently exists on `main`. For details, see [docs/backend/README.md](../backend/README.md) and [docs/frontend/README.md](../frontend/README.md).

```
techtalks-pulseops/
├── .github/                  # GitHub configuration (CI workflows)
├── backend/                  # Express REST API and monitoring logic
│   ├── src/
│   │   ├── app.ts
│   │   ├── server.ts
│   │   ├── config/
│   │   ├── routes/
│   │   ├── incidents/
│   │   ├── modules/<feature>/    # *.routes.ts, *.service.ts, *.schemas.ts
│   │   ├── monitoring/           # URL policy (urlPolicy.ts)
│   │   ├── middleware/
│   │   ├── db/
│   │   ├── lib/
│   │   └── worker/               # Planned (PULSE-92), not on main yet
│   ├── prisma/               # Database schema and migrations
│   ├── scripts/
│   ├── tests/
│   └── .env.example
│
├── frontend/                 # React application
│   ├── src/
│   │   ├── api/
│   │   ├── auth/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── config/
│   │   └── test/
│   └── .env.example
│
├── docker/                   # Docker support files
├── docs/                     # Project documentation
│   ├── api/
│   ├── architecture/
│   ├── backend/
│   ├── database/
│   ├── frontend/
│   ├── reviews/
│   └── workflow.md           # Team workflow: PRs, reviews, stacked PRs
│
├── docker-compose.yml        # Local development services
├── package.json              # Root scripts
├── package-lock.json
├── .gitignore
└── README.md
```

### Folder Responsibilities

| Folder | Responsibility |
|---|---|
| backend/ | Express API and monitoring logic (a background worker is planned) |
| frontend/ | React user interface |
| docs/ | Technical documentation |
| docker/, docker-compose.yml | Local development environment |
| .github/ | CI workflows and GitHub configuration |
| backend/prisma/ | Database schema and migrations |
| backend/tests/ | Backend automated tests |

### Environment Files

There is no root `.env.example`. Each app has its own: `backend/.env.example` and `frontend/.env.example`.

## 2. Branching Conventions

The team uses a main-based branching workflow. The full process (pull requests, approvals, stacked PRs, merging) is defined in [docs/workflow.md](../workflow.md), which is the single source of truth. This document does not repeat it.

### Branch Naming Format

`<type>/<JIRA-ID>-<short-description>`

### Branch Types

| Type | Purpose | Example |
|---|---|---|
| feature/ | New functionality | feature/PULSE-75-user-auth |
| fix/ | Bug fixes | fix/PULSE-76-login-error |
| docs/ | Documentation | docs/PULSE-48-repo-structure |
| test/ | Testing | test/PULSE-79-api-tests |
| chore/ | Maintenance | chore/PULSE-80-dependencies |

Every branch name includes its Jira ticket ID, and each Jira task has its own branch.

## 3. Benefits

- Keeps the repository organized.
- Separates frontend and backend responsibilities.
- Makes collaboration easier.
- Connects Git branches to Jira tasks.
- Reduces the risk of unreviewed changes.