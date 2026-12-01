# PulseOps – Repository Structure and Branching Conventions

## 1. Repository Structure

PulseOps is a monorepo: frontend, backend (including the monitoring worker) and documentation live in one GitHub repository. This section describes the structure as it currently exists on `main`. For details, see [docs/backend/README.md](../backend/README.md) and [docs/frontend/README.md](../frontend/README.md).

```
techtalks-pulseops/
├── backend/                  # Express REST API, monitoring logic and worker
│   ├── src/
│   │   ├── modules/<feature>/    # *.routes.ts, *.service.ts, *.schemas.ts
│   │   ├── monitoring/           # URL policy, HTTP check
│   │   ├── worker/               # Background worker (separate process)
│   │   ├── middleware/
│   │   ├── db/
│   │   └── lib/
│   ├── prisma/               # Database schema and migrations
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
├── docs/                     # Project documentation
│   ├── architecture/
│   ├── backend/
│   └── frontend/
│
├── .gitignore
└── README.md
```

### Folder Responsibilities

| Folder | Responsibility |
|---|---|
| backend/ | Express API, monitoring logic and the background worker |
| frontend/ | React user interface |
| docs/ | Technical documentation |
| backend/prisma/ | Database schema and migrations |
| backend/tests/ | Backend automated tests |

### Environment Files

There is no root `.env.example`. Each app has its own: `backend/.env.example` and `frontend/.env.example`.

## 2. Branching Conventions

The team uses a main-based branching workflow.

### Branch Naming Format

`<type>/<JIRA-ID>-<short-description>`

### Branch Types

| Type | Purpose | Example |
|---|---|---|
| feature/ | New functionality | feature/PULSE-75-user-auth |
| fix/ | Bug fixes | fix/PULSE-76-login-error |
| docs/ | Documentation | docs/PULSE-48-repo-structure |
| refactor/ | Code improvements | refactor/PULSE-78-cleanup |
| test/ | Testing | test/PULSE-79-api-tests |
| chore/ | Maintenance | chore/PULSE-80-dependencies |

### Development Workflow

1. Start from the latest main branch.
2. Create a branch for the assigned Jira task.
3. Implement the changes.
4. Test the changes.
5. Push the branch to GitHub.
6. Open a Pull Request targeting main.
7. Request a review from another developer.
8. Merge after approval and successful checks, using **Squash and merge**.

### Branching Rules

- `main` is protected: changes go through a Pull Request with 1 approval, and all conversations must be resolved before merging.
- Developers do not commit directly to main.
- Each Jira task has its own branch.
- Every branch name includes its Jira ticket ID.
- Pull Requests are merged with **Squash and merge**.
- Merged branches should be deleted.
- Developers should keep their branches synchronized with main.

## 3. Benefits

- Keeps the repository organized.
- Separates frontend and backend responsibilities.
- Makes collaboration easier.
- Connects Git branches to Jira tasks.
- Reduces the risk of unreviewed changes.