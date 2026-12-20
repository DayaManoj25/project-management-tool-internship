# TeamFlow

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

> 🚧 Work in progress. Built step by step. See [PROJECT_SPEC.md](PROJECT_SPEC.md) for the full plan.

## Current status

- [x] Step 1: Repo skeleton + backend health endpoint
- [x] Step 2: Dockerize the backend
- [x] Step 3: Docker Compose with Postgres and Redis
- [ ] Step 4: Frontend + Nginx reverse proxy

## Quick start (whole stack)

Requirements: Docker Desktop

```bash
docker compose up -d --build     # build and start everything in the background
docker compose ps                # all services should say "(healthy)"
docker compose logs -f backend   # follow backend logs
docker compose down              # stop (data is kept in volumes)
docker compose down -v           # stop AND delete all data
```

Then open http://localhost:4000/api/v1/health.

No `.env` file is needed for a local demo; every variable has a default. To customize, `cp .env.example .env` and edit it.

| Service | Image | Purpose |
|---|---|---|
| postgres | postgres:16-alpine | Main database (data in the `postgres_data` volume) |
| redis | redis:7-alpine | Job queue store for background jobs (data in the `redis_data` volume) |
| backend | built from `backend/Dockerfile` | Express REST API |

Design notes:
- **Startup order:** `depends_on` with `condition: service_healthy` makes the backend wait until Postgres and Redis pass their health checks, not just until their containers start.
- **Private database:** Postgres and Redis publish no ports, so only other containers on the Compose network can reach them (by service name, e.g. `postgres:5432`).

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
  frontend/    React app (coming soon)
  nginx/       Reverse proxy config (coming soon)
  .github/     CI pipeline (coming soon)
```
