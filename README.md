# TeamFlow

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

> 🚧 Work in progress. Built step by step. See [PROJECT_SPEC.md](PROJECT_SPEC.md) for the full plan.

## Current status

- [x] Step 1: Repo skeleton + backend health endpoint
- [x] Step 2: Dockerize the backend
- [x] Step 3: Docker Compose with Postgres and Redis
- [x] Step 4: Frontend + Nginx reverse proxy
- [x] Step 5: Dev setup (hot reload), Makefile
- [x] Step 6: Prisma schema, migrations, seed data
- [x] Step 7: Authentication (JWT access + refresh tokens), first tests
- [ ] Step 8: Roles & permissions, security middleware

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
| `make seed` | Wipe and re-create the demo data | |
| `make migrate name=xyz` | Create + apply a migration after editing `schema.prisma` (dev) | |
| `make db-shell` | SQL prompt inside Postgres (`\q` to exit) | |
| `make clean` | Stop everything **and delete all data** | |

### Demo accounts

All demo data is fictional. Every account uses the password **`Password123!`**

| Email | Role |
|---|---|
| admin@teamflow.example | Admin |
| maya@teamflow.example | Manager (Engineering) |
| omar@teamflow.example | Manager (Marketing) |
| leo@teamflow.example, priya@…, sam@…, hana@…, diego@…, zara@…, noah@…, ines@…, ravi@… | Members |

Installing `make` on Windows: `winget install ezwinports.make`, then restart your terminal.

### Development vs production

| | `make dev` | `make up` |
|---|---|---|
| Compose files | `docker-compose.yml` + `docker-compose.dev.yml` (overrides) | `docker-compose.yml` |
| Code | Bind-mounted from your computer; saving a file restarts the backend (`tsx watch`) / updates the browser (Vite HMR) | Baked into images at build time |
| Dockerfile target | `dev` stage | last stage (production) |
| Serves the app | Vite dev server :5173 (proxies `/api` to the backend) | Nginx :80 |
| Published ports | 5173, 4000 (API), 5432 (DB tools) | 80 only |

On Windows, file-change events don't reach Linux containers through bind mounts, so dev mode uses **polling** (`CHOKIDAR_USEPOLLING`, `WATCH_POLLING`) for reliable hot reload.

### Without make

```bash
docker compose up -d --build     # production-like stack in the background
docker compose -f docker-compose.yml -f docker-compose.dev.yml up -d --build   # dev stack
docker compose ps                # all services should say "(healthy)"
docker compose logs -f backend   # follow backend logs
docker compose down              # stop (data is kept in volumes)
docker compose down -v           # stop AND delete all data
```

Then open **http://localhost**. The page shows the backend status, fetched through Nginx. The API is also at http://localhost/api/v1/health.

No `.env` file is needed for a local demo; every variable has a default. To customize, `cp .env.example .env` and edit it.

| Service | Image | Purpose |
|---|---|---|
| postgres | postgres:16-alpine | Main database (data in the `postgres_data` volume) |
| redis | redis:7-alpine | Job queue store for background jobs (data in the `redis_data` volume) |
| migrate | `backend/Dockerfile` (target `migrate`) | One-off: applies Prisma migrations and seeds demo data if the DB is empty, then exits |
| backend | built from `backend/Dockerfile` | Express REST API (private, port 4000 internal only) |
| nginx | built from `frontend/Dockerfile` | Public entry point: serves the React build, proxies `/api` and `/socket.io` to the backend |

Design notes:
- **Startup order:** `depends_on` with `condition: service_healthy` makes the backend wait until Postgres and Redis pass their health checks, not just until their containers start.
- **Database setup with no manual steps:** a one-off `migrate` container runs `prisma migrate deploy` and the seed script, then exits. The backend starts only after it finishes successfully (`condition: service_completed_successfully`). Migrations therefore run exactly once, even with several backend containers, and the production backend image doesn't need the Prisma CLI.
- **Private services:** only Nginx publishes a port. Postgres, Redis and the backend are reachable only by other containers on the Compose network, by service name (e.g. `postgres:5432`).
- **Reverse proxy:** the browser talks only to Nginx. The website and API share one origin (`http://localhost`), so there are no CORS issues and the backend is never exposed directly.

## Architecture

```
Browser ──► Nginx :80 ──┬── /            → React build (static files)
                        ├── /api/        → backend:4000 (Express)
                        └── /socket.io/  → backend:4000 (WebSockets)
                                              │
                                     ┌────────┴────────┐
                                     ▼                 ▼
                                 postgres:5432      redis:6379
                                     ▲
              migrate (one-off) ─────┘  migrations + seed, runs before backend
```

## API

Base URL: `/api/v1`. Errors always use one format:
`{ "error": { "code": "INVALID_CREDENTIALS", "message": "...", "details": [...] } }`

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/health` | | Liveness + database check (503 if DB down) |
| POST | `/auth/register` | | Create a MEMBER account → access token + refresh cookie |
| POST | `/auth/login` | | Log in → access token + refresh cookie (rate limited) |
| POST | `/auth/refresh` | cookie | New access token; rotates the refresh token |
| POST | `/auth/logout` | cookie | Revoke the refresh token, clear the cookie |
| GET | `/auth/me` | Bearer | Current user |

### Authentication design

- **Access token:** JWT (HS256), 15 minutes, sent as `Authorization: Bearer <token>`. Stateless: verified by signature, no DB lookup. The frontend keeps it in memory only.
- **Refresh token:** 32 random bytes in an `httpOnly`, `SameSite=Strict` cookie limited to `/api/v1/auth`, valid 7 days. Stored in the DB as a SHA-256 hash, so it can be revoked (logout).
- **Rotation + reuse detection:** every refresh replaces the refresh token. If an already-used token shows up again (likely stolen), all of that user's sessions are revoked.
- **Passwords:** bcrypt (cost 10). Login returns the same error, after the same bcrypt work, for unknown emails and wrong passwords (no account enumeration). Max 72 bytes (bcrypt limit).
- **Rate limiting:** 10 login/register attempts per IP per 15 minutes (`trust proxy` so the real client IP behind Nginx is used).

## Database

- **PostgreSQL 16** accessed through **Prisma 7** (ORM). Schema: [backend/prisma/schema.prisma](backend/prisma/schema.prisma)
- Phase 1 tables: `users`, `workspaces`, `projects`, `project_members`, `tasks` (with subtasks via `parent_task_id`), `labels`, `task_labels`, `comments`
- Columns are snake_case in SQL (`@map`), camelCase in TypeScript
- Indexes on every foreign key (Postgres doesn't add them automatically) plus `tasks(project_id, status, position)` for the kanban query
- Migrations live in `backend/prisma/migrations` and are committed to git

## Run only the backend with Docker

Requirements: Docker Desktop

```bash
docker build -t teamflow-backend ./backend
docker run --rm -p 4000:4000 teamflow-backend
```

Then open http://localhost:4000/api/v1/health.

The image uses a **multi-stage build**: stage 1 compiles TypeScript with dev tools; stage 2 copies only the compiled JavaScript and production dependencies, and runs as the non-root `node` user.

## Run the backend locally (without Docker)

Requirements: Node.js 22+

```bash
cd backend
npm install
npm run dev
```

Then open http://localhost:4000/api/v1/health. You should see `{"status":"ok", ...}`.

## Project structure

```
teamflow/
  backend/     Express + TypeScript REST API
  frontend/    React + TypeScript (Vite) app
  nginx/       Nginx reverse proxy config
  .github/     CI pipeline (coming soon)
```
