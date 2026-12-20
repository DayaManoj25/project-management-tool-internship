# TeamFlow

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

> 🚧 Work in progress. Built step by step. See [PROJECT_SPEC.md](PROJECT_SPEC.md) for the full plan.

## Current status

- [x] Step 1: Repo skeleton + backend health endpoint
- [ ] Step 2: Dockerize the backend
- [ ] Step 3: Docker Compose with Postgres and Redis

## Run the backend locally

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
