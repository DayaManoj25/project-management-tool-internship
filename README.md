# TeamFlow

[![CI](https://github.com/DayaManoj25/project-management-tool-internship/actions/workflows/ci.yml/badge.svg)](https://github.com/DayaManoj25/project-management-tool-internship/actions/workflows/ci.yml)

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

> Built as my internship project at **Dzine Technologies**.

### 🔗 Live demo: **[teamflow-hiob.onrender.com](https://teamflow-hiob.onrender.com)**

Log in as `maya@teamflow.example` (manager) or `leo@teamflow.example` (member), password `Password123!`. It runs on free hosting and sleeps when nobody visits, so **the first page can take about a minute**. Open it in two windows with two accounts to see changes appear live.

**Stack:** React 19 · TypeScript · Tailwind · Express 5 · PostgreSQL 16 · Prisma · Redis · BullMQ · Socket.IO · Docker Compose · Nginx · GitHub Actions

![Kanban board with live updates](docs/screenshots/board.png)

| | |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) **Dashboard:** open and overdue work, progress, who is out this week | ![Task panel](docs/screenshots/task-panel.png) **Task panel:** edit, attachments, comments with @mentions, history |
| ![Team Board](docs/screenshots/team-board.png) **Team Board:** who is who, who is on leave, everyone's workload | ![Leave](docs/screenshots/leave.png) **Leave:** balances, requests, manager approvals |
| ![Notifications](docs/screenshots/notifications.png) **Notifications:** pushed live, one click to the task | ![Background jobs](docs/screenshots/background-jobs.png) **Background jobs:** schedules, run now, results (admins) |

All names and data in the screenshots are made-up demo data.

## Problem statement

In many companies, tasks live in one tool, the team list in a spreadsheet, and leave requests in emails. No one sees the whole picture, which causes everyday problems:

- **Work is assigned to people who are away,** because the person assigning it can't see approved leave.
- **Managers can't see the workload:** who has too much, who is free, and what is overdue.
- **Leave is slow and error-prone** when requests, approvals and remaining days are tracked by hand.
- **Changes get lost:** people work from an outdated board, and nobody knows who changed what.

TeamFlow brings projects, tasks, teams and leave together in one place, so each part can use the others: assigning a task warns you if that person will be on leave, and the Team Board shows everyone's status and workload side by side.

## Features

- **Projects:** sign up, create projects, add people and choose who is an owner
- **Kanban boards:** drag and drop, subtasks, labels, priorities, comments with @mentions, file attachments
- **Live updates:** other people's changes and your notifications appear without a reload
- **Teams:** a Team Board with everyone's status and workload, and an org chart; admins create teams and decide who reports to whom
- **Leave:** balances, requests and approvals, with a warning when you assign work to someone who will be away
- **History:** who changed what and when, per project and per task
- **Background jobs:** overdue alerts, a daily digest, the yearly leave reset, cleanup of leftover files
- **Roles:** admin, manager and member, plus owner and member per project, checked on the server for every request

## Quick start

Requirements: Docker Desktop, and `make` (optional, for the shortcuts below).

| Command | What it does | Open |
|---|---|---|
| `make dev` | Development stack with **hot reload** (code is mounted, no rebuilds) | http://localhost:5173 |
| `make up` | Production-like stack (Nginx serves the built app) | http://localhost |
| `make down` | Stop everything (data is kept) | |
| `make logs` | Follow logs of all services | |
| `make ps` | Show services and health | |
| `make test` | Run backend tests (needs `make dev` running; uses a separate `teamflow_test` DB) | |
| `make test-coverage` | Tests + coverage report | |
| `make test-frontend` | Run frontend tests (Vitest + React Testing Library; needs `make dev` running) | |
| `make seed` | Wipe and re-create the demo data | |
| `make migrate name=xyz` | Create + apply a migration after editing `schema.prisma` (dev) | |
| `make db-shell` | SQL prompt inside Postgres (`\q` to exit) | |
| `make clean` | Stop everything **and delete all data** | |

No `make`? The same with plain Docker Compose:

```bash
docker compose up -d --build     # production-like stack on http://localhost
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build   # dev stack on http://localhost:5173
docker compose down --remove-orphans   # stop either stack (data is kept in volumes)
```

To put it online with HTTPS, follow [docs/DEPLOY.md](docs/DEPLOY.md).

No `.env` file is needed for a local demo; every variable has a default. To customize, `cp .env.example .env` and edit it.

### Demo accounts

All demo data is fictional. Every account uses the password **`Password123!`**

| Email | Role |
|---|---|
| admin@teamflow.example | Admin |
| maya@teamflow.example | Manager (Engineering) |
| omar@teamflow.example | Manager (Marketing) |
| leo@teamflow.example, priya@…, sam@…, hana@…, diego@…, zara@…, noah@…, ines@…, ravi@… | Members |

Installing `make` on Windows: `winget install ezwinports.make`, then restart your terminal.

## Architecture

```
Browser ──► Nginx :80 ──┬── /            → React build (static files)
                        ├── /api/        → backend:4000 (Express)
                        └── /socket.io/  → backend:4000 (Socket.IO live updates)
                                              │      ▲ live updates via Redis
                                     ┌────────┴──────┼──┐
                                     ▼               │  ▼
                                 postgres:5432    redis:6379 ◄── job queue (BullMQ)
                                     ▲  ▲                ▲
              migrate (one-off) ─────┘  └──── worker ────┘  background jobs (same image)
                                                 │
                         uploads volume ◄────────┴──── backend   task attachments
```

Only Nginx is reachable from outside. Migrations and demo data are applied by a one-off container before the backend starts, so there are no manual steps.

The full design notes are in **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)**. The short version:

- **[Live updates](docs/ARCHITECTURE.md#live-updates):** Socket.IO messages carry only ids; browsers re-fetch through the normal API, which checks permissions again. A socket can't leak what the API would refuse.
- **[Background jobs](docs/ARCHITECTURE.md#background-jobs):** a separate worker runs BullMQ jobs from Redis. Every job is safe to run twice.
- **[File attachments](docs/ARCHITECTURE.md#file-attachments):** a file's content must match its extension, so a renamed file is refused; files are stored under random names and always downloaded, never opened as a page.
- **[Roles and permissions](docs/ARCHITECTURE.md#roles-and-permissions):** a project you can't see answers 404, exactly like one that doesn't exist.
- **[Teams](docs/ARCHITECTURE.md#teams-and-reporting-lines):** the org chart is one recursive SQL query, and reporting loops are refused.
- **[Leave](docs/ARCHITECTURE.md#leave-management):** pending requests reserve their days, so two requests at once can't overbook a balance.
- **[Task ordering](docs/ARCHITECTURE.md#task-ordering-drag-and-drop):** moving a card updates one row, and two people dropping into the same gap can't collide.
- **[Activity log](docs/ARCHITECTURE.md#activity-log-and-events):** history is written in the same transaction as the change, so it can't miss or invent one.
- **[Notifications](docs/ARCHITECTURE.md#notifications):** created from events after a change is saved (never about your own actions), or by scheduled jobs.
- **[Frontend](docs/ARCHITECTURE.md#frontend):** optimistic drag and drop, access tokens kept in memory only, dark and light themes.

## API

Interactive documentation: **`/api/docs`** (http://localhost:5173/api/docs in development, http://localhost/api/docs with `make up`), generated from the same rules the server validates with.

### Authentication

- **Access token:** JWT (HS256), 15 minutes, sent as `Authorization: Bearer <token>`. Its signature proves *who* the user is; their *role* is then read fresh from the database (one primary-key lookup), so a demotion applies immediately instead of when the token expires. The frontend keeps it in memory only.
- **Refresh token:** 32 random bytes in an `httpOnly`, `SameSite=Strict` cookie limited to `/api/v1/auth`, valid 7 days. Stored in the DB as a SHA-256 hash, so it can be revoked (logout).
- **Rotation + reuse detection:** every refresh replaces the refresh token. If an already-used token shows up again (likely stolen), all of that user's sessions are revoked.
- **Passwords:** bcrypt (cost 10). Login returns the same error, after the same bcrypt work, for unknown emails and wrong passwords (no account enumeration). Max 72 bytes (bcrypt limit).
- **Rate limiting:** 10 login/register attempts per IP per 15 minutes (`trust proxy` so the real client IP behind Nginx is used).

## Tests and CI

The backend has 300+ tests against a real PostgreSQL and Redis, including races between concurrent requests. The frontend has 70+ tests of logic and full user flows. CI fails if backend coverage drops below 95% of statements or 85% of branches.

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and on every pull request:

| Job | What it checks |
|---|---|
| **Backend** | `npm ci`, Prisma client generation, typecheck, type-aware lint, format check, all API tests against real Postgres 16 and Redis 7 service containers with a minimum coverage |
| **Frontend** | `npm ci`, lint (oxlint), format check, Vitest tests, production build (includes `tsc -b`) |
| **Docker** | Builds the production images, starts the whole stack with Compose, waits for the API through Nginx, then smoke-tests it: the SPA is served, deep links work, a demo user can log in and load the dashboard, and live updates work through Nginx (WebSocket upgrade, real token accepted, fake token refused: [`scripts/smoke-live-updates.sh`](scripts/smoke-live-updates.sh)), and that every page carries the security headers |

The Docker job only runs when the other two pass. Superseded runs are cancelled, and the workflow token is read-only.

More in [Code quality](docs/ARCHITECTURE.md#code-quality) and [security headers, CORS and logging](docs/ARCHITECTURE.md#security-headers-cors-and-logging).

## Project structure

```
teamflow/
  backend/     Express + TypeScript REST API, src/modules (features), src/events, src/realtime, src/jobs
  frontend/    React + TypeScript (Vite) app: src/lib (API client), src/auth, src/pages, src/features, src/realtime
  nginx/       Nginx reverse proxy config and security headers
  deploy/      Putting it online: HTTPS server setup, one-container version for Render
  scripts/     Smoke tests (live updates, security headers)
  docs/        ARCHITECTURE.md (design notes) and screenshots
  .github/     CI pipeline (GitHub Actions)
```
