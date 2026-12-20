# TeamFlow: Containerized Project and Team Management Platform

## 1. Abstract

TeamFlow is a full-stack web application for companies to manage projects, tasks, teams, and employee leave in one place. Admins and managers organize work into workspaces and projects, assign tasks on a kanban board, and see their team's workload. Every team has a Team Board showing each member's name, role, reporting line, current status (Available, Busy, On leave), assigned work, and leave schedule. Members apply for leave, managers approve it, and approved leave shows up on the board and warns when tasks are assigned to someone who is away.

The entire system runs in Docker containers and starts with one command (`docker compose up`). The project is a rebuilt, properly architected version of an earlier internship prototype, and it is meant to demonstrate Docker, backend, and frontend skills to recruiters. Code quality, documentation, tests, and CI matter as much as features.

## 2. Goals

- Demonstrate real-world Docker use: multi-container setup, multi-stage builds, health checks, volumes, separate dev and prod configs
- Demonstrate clean backend design: REST API, auth, role-based access, migrations, background jobs, tests
- Demonstrate a polished frontend: kanban board, team board, org chart, dashboard
- Be deployable live and easy to run locally

## 3. Tech Stack

| Layer | Choice |
|---|---|
| Frontend | React 18 + TypeScript (Vite), Tailwind CSS, TanStack Query, React Router, dnd-kit (drag and drop), Recharts (charts) |
| Backend | Node.js + TypeScript with Express, Zod for validation |
| Database | PostgreSQL 16 with Prisma ORM and migrations |
| Cache and queue | Redis, BullMQ for background jobs |
| Real-time | Socket.IO |
| Auth | JWT access + refresh tokens (httpOnly cookie for refresh), bcrypt |
| Reverse proxy | Nginx |
| Testing | Jest + Supertest (backend), Vitest + React Testing Library (frontend) |
| CI/CD | GitHub Actions (lint, test, build Docker images) |
| Containerization | Docker, Docker Compose |

## 4. Features

### Phase 1: Core (must be finished first)

- **Auth and roles:** register, login, logout, refresh tokens. Global roles: Admin, Manager, Member.
- **Workspaces and projects:** create, edit, archive. Add members to projects.
- **Tasks:** title, description, assignee, priority, labels, due date, status, subtasks, comments.
- **Kanban board:** columns (Todo, In Progress, In Review, Done), drag and drop with persisted ordering, list view toggle, filters.
- **Basic dashboard:** tasks by status, overdue tasks, progress per project.

### Phase 2: Team Board and Leave Management

- **Teams:** each team has a lead and around 10 members.
- **Team Board view:** a card per member showing name, photo, designation, reports-to, current status, and task counts (assigned, in progress, done, overdue). Clicking a member opens their tasks and workload.
- **Reporting hierarchy:** reports_to relationship (member to team lead to manager), plus an org chart view built from it.
- **Leave management:**
  - Members apply for leave (type, dates, reason)
  - Their manager approves or rejects
  - Leave balance per member and leave type
  - Validation: no overlapping requests, exclude weekends, balance check
- **Integration with tasks:** warn when assigning a task to someone who is on leave before the due date. Show "who is out this week" on the dashboard.
- **Permissions:** managers see and approve only their own reports' requests; members see only their own leave and tasks.

### Phase 3: Real-time, Notifications, Polish

- **Live updates via Socket.IO:** task moves, comments, status changes, and leave approvals appear instantly for all viewers.
- **Notifications:** in-app (and optional email) for task assignment, mentions, leave request, approval, rejection.
- **Background jobs (BullMQ worker):** overdue task alerts, daily digest, leave balance reset.
- **Activity log / audit trail:** who changed what and when, per project and per task.
- **File attachments on tasks** (local volume storage, size and type limits).

## 5. Database Schema (starting point)

- users (id, name, email, password_hash, role, avatar_url, status, created_at)
- workspaces (id, name, owner_id)
- projects (id, workspace_id, name, description, status, created_at)
- project_members (project_id, user_id, project_role)
- tasks (id, project_id, parent_task_id, title, description, status, priority, position, assignee_id, reporter_id, due_date, created_at)
- labels, task_labels
- comments (id, task_id, user_id, body, created_at)
- attachments (id, task_id, filename, path, size, uploaded_by)
- teams (id, name, lead_id)
- team_members (user_id, team_id, designation, reports_to_user_id)
- leave_types (id, name, yearly_allowance)
- leave_requests (id, user_id, leave_type_id, start_date, end_date, reason, status, approved_by, created_at)
- leave_balances (user_id, leave_type_id, year, used, total)
- notifications (id, user_id, type, payload, read, created_at)
- activity_logs (id, actor_id, entity_type, entity_id, action, metadata, created_at)

Notes: reports_to_user_id is a self-referencing foreign key; fetch the hierarchy with a PostgreSQL recursive CTE. Add indexes on foreign keys and on tasks(project_id, status, position).

## 6. API Outline (REST, prefix /api/v1)

- /auth: register, login, refresh, logout, me
- /users, /teams, /teams/:id/members, /teams/:id/board, /org-chart
- /workspaces, /projects, /projects/:id/tasks, /tasks/:id, /tasks/:id/comments, /tasks/:id/attachments
- /leave-types, /leave-requests, /leave-requests/:id/approve, /leave-requests/:id/reject, /leave-balances
- /notifications, /dashboard/summary, /activity
- /health (used by Docker health checks)

Provide OpenAPI/Swagger docs at /api/docs.

## 7. Docker Requirements

docker-compose.yml (production-like) must run:

- **nginx:** serves the built frontend, proxies /api and /socket.io to the backend
- **frontend:** multi-stage build (node build stage, nginx serve stage)
- **backend:** multi-stage build, runs as a non-root user
- **worker:** same image as backend, different command, runs BullMQ jobs
- **postgres:** persistent named volume, health check
- **redis:** health check

Also required:

- docker-compose.dev.yml with hot reload and mounted source code
- .env.example with every variable documented; no secrets committed
- depends_on with health-check conditions
- Automatic migrations and seed script on first start
- .dockerignore for every service
- A Makefile with shortcuts: make up, make down, make logs, make test, make seed

## 8. Quality Requirements

- TypeScript strict mode, ESLint, and Prettier
- Input validation on every endpoint; consistent error format
- Rate limiting on auth routes, helmet, CORS configured
- Backend unit and integration tests for auth, permissions, task ordering, and leave logic (target 70%+ coverage on core modules)
- Frontend tests for key components
- GitHub Actions: on every push run lint, tests, and Docker image builds
- Seed data with fake names, teams, tasks, and leave records for demos (no real company data)

## 9. Folder Structure

```
teamflow/
  backend/
    src/ (modules: auth, users, teams, projects, tasks, leave, notifications, activity)
    prisma/ (schema.prisma, migrations, seed.ts)
    test/
    Dockerfile
  frontend/
    src/ (pages, components, hooks, api, store)
    Dockerfile
  nginx/
    nginx.conf
  .github/workflows/ci.yml
  docker-compose.yml
  docker-compose.dev.yml
  .env.example
  Makefile
  README.md
  PROJECT_SPEC.md
```

## 10. Build approach

- Work one phase at a time. Finish Phase 1 completely (working, tested, running in Docker) before starting Phase 2.
- Start with the repo skeleton and Docker Compose so `docker compose up` works from day one.
- Short plan before each step; small conventional commits.
- Tests for each feature before moving on.
- Non-obvious design decisions explained in comments or the README.
- No real company data, names, or branding.
- Keep the code simple and readable; avoid over-engineering.

## 11. Definition of Done

- `docker compose up` brings up the whole system with seeded demo data and no manual steps
- All three roles can log in and see appropriate screens
- Kanban board, Team Board, leave approval flow, and org chart all work
- Real-time updates work across two browser windows
- CI pipeline is green
- README includes: architecture diagram, feature list, screenshots or GIFs, setup steps, tech choices and why, and a live demo link
- Deployed to a free host (Render, Railway, or a small VPS)
