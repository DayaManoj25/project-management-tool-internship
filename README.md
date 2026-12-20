# TeamFlow

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

> 🚧 Work in progress. Built step by step. See [PROJECT_SPEC.md](PROJECT_SPEC.md) for the full plan.

## Current status

- [x] Step 1: Repo skeleton + backend health endpoint
- [x] Step 2: Dockerize the backend
- [ ] Step 3: Docker Compose with Postgres and Redis

## Run the backend with Docker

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
