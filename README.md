# TeamFlow

[![CI](https://github.com/DayaManoj25/project-management-tool-internship/actions/workflows/ci.yml/badge.svg)](https://github.com/DayaManoj25/project-management-tool-internship/actions/workflows/ci.yml)

A containerized project and team management platform: projects, kanban tasks, team boards, and leave management.

**Stack:** React 19 · TypeScript · Tailwind · Express 5 · PostgreSQL 16 · Prisma · Redis · BullMQ · Socket.IO · Docker Compose · Nginx · GitHub Actions

![Kanban board with live updates](docs/screenshots/board.png)

| | |
|---|---|
| ![Dashboard](docs/screenshots/dashboard.png) **Dashboard:** open and overdue work, progress, who is out this week | ![Task panel](docs/screenshots/task-panel.png) **Task panel:** edit, attachments, comments with @mentions, history |
| ![Team Board](docs/screenshots/team-board.png) **Team Board:** who is who, who is on leave, everyone's workload | ![Leave](docs/screenshots/leave.png) **Leave:** balances, requests, manager approvals |
| ![Notifications](docs/screenshots/notifications.png) **Notifications:** pushed live, one click to the task | ![Background jobs](docs/screenshots/background-jobs.png) **Background jobs:** schedules, run now, results (admins) |

All names and data in the screenshots are made-up demo data. Built step by step; see [PROJECT_SPEC.md](PROJECT_SPEC.md) for the full plan.

## Current status

- [x] Step 1: Repo skeleton + backend health endpoint
- [x] Step 2: Dockerize the backend
- [x] Step 3: Docker Compose with Postgres and Redis
- [x] Step 4: Frontend + Nginx reverse proxy
- [x] Step 5: Dev setup (hot reload), Makefile
- [x] Step 6: Prisma schema, migrations, seed data
- [x] Step 7: Authentication (JWT access + refresh tokens), first tests
- [x] Step 8: Roles & permissions, security middleware (Helmet, CORS, request logging)
- [x] Step 9a: Workspaces, projects and project members API
- [x] Step 9b: Tasks, subtasks and comments API
- [x] Step 10: Task ordering (drag and drop)
- [x] Step 11: Frontend: login, projects list and kanban board with drag and drop
- [x] Step 12: Dashboard (Recharts) and CI pipeline (GitHub Actions)

**Phase 1 complete.** Phase 2 (Team Board and leave management):

- [x] Step 13: Teams, reporting lines and org chart API
- [x] Step 14: Team Board and org chart pages, plus a dark redesign of the whole UI
- [x] Step 15: Leave management API
- [x] Step 16: Leave pages, "assignee on leave" warning, who is out this week

**Phase 2 complete.** Phase 3 (real-time, notifications, polish):

- [x] Step 17: Activity log (audit trail) and internal event bus
- [x] Step 18: Notifications (and comments in the task panel)
- [x] Step 19: Live updates (Socket.IO)
- [x] Step 20: Background worker (BullMQ)
- [x] Step 21: File attachments
- [x] Step 22: Polish (API docs, linting and formatting, security headers, coverage gate, screenshots)

**Phase 3 complete.**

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

## API

**Interactive documentation: `/api/docs`** (http://localhost:5173/api/docs in development, http://localhost/api/docs with `make up`). The raw OpenAPI 3.1 document is at `/api/docs/openapi.json`. Request schemas are generated from the same zod schemas that validate requests, and a test compares the documented operations with Express's real route table **in both directions**, so a route can't be added, renamed or removed without its documentation.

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
| GET | `/users?search=&role=&page=&pageSize=` | Bearer | Company directory: search by name/email, filter by role, paginated (max 100 per page) |
| GET | `/users/:id` | Bearer | One user |
| GET | `/users/:id/tasks` | Bearer | A person's tasks, **only in projects the viewer is a member of** (admins: all) |
| GET | `/users/:id/availability?from=&to=` | Bearer | Approved leave **dates only** in a window (default: next 30 days), never the type or reason |
| PATCH | `/users/:id/role` | Bearer, **ADMIN** | Change a user's global role (not your own) |
| GET | `/workspaces` | Bearer | Workspaces you own or have a project in (admins: all) |
| POST | `/workspaces` | Bearer, **ADMIN/MANAGER** | Create a workspace; you become its owner |
| GET | `/workspaces/:id` | Bearer | One workspace (404 if you can't see it) |
| PATCH | `/workspaces/:id` | Bearer, owner/admin | Rename |
| GET | `/projects?workspaceId=&status=&search=&page=&pageSize=` | Bearer | Projects you're a member of (admins: all), with `myRole` and member/task counts |
| POST | `/projects` | Bearer, workspace owner/admin | Create a project; you become its OWNER |
| GET | `/projects/:id` | Bearer, member | Project with its members (owners first) |
| PATCH | `/projects/:id` | Bearer, project OWNER | Edit name/description; `"status": "ARCHIVED"` archives, `"ACTIVE"` un-archives |
| POST | `/projects/:id/members` | Bearer, project OWNER | Add a member `{ userId, projectRole }` |
| PATCH | `/projects/:id/members/:userId` | Bearer, project OWNER | Change a member's project role |
| DELETE | `/projects/:id/members/:userId` | Bearer, OWNER (or yourself = leave) | Remove a member (their tasks there become unassigned) |
| GET | `/projects/:id/tasks?status=&priority=&assigneeId=&labelId=&search=` | Bearer, member | The board: top-level tasks by column and position, with assignee, labels, subtask/comment counts |
| POST | `/projects/:id/tasks` | Bearer, member | Create a task (`parentTaskId` = subtask); you become the reporter. The response has `warnings` (e.g. `ASSIGNEE_ON_LEAVE`) |
| GET | `/projects/:id/labels` | Bearer, member | Labels of the project's workspace |
| GET | `/tasks/:id` | Bearer, member | Full task with reporter, parent and subtasks |
| PATCH | `/tasks/:id` | Bearer, member | Edit; `null` clears assignee/description/due date; `labelIds` replaces labels; a new status moves it to the bottom of that column |
| GET | `/teams` | Bearer | Teams with their lead and member count |
| POST | `/teams` | Bearer, **ADMIN** | Create a team `{ name, leadId, leadDesignation? }`; the lead joins it |
| GET | `/teams/:id` | Bearer | Team with members, designations and who each reports to |
| GET | `/teams/:id/board` | Bearer | Team Board: each member with status, manager and task counts (assigned, in progress, done, overdue) |
| PATCH / DELETE | `/teams/:id` | Bearer, **ADMIN** | Rename / change lead (must be a member) / delete |
| POST | `/teams/:id/members` | Bearer, **ADMIN** | Add `{ userId, designation, reportsToUserId? }` (one team per person) |
| PATCH / DELETE | `/teams/:id/members/:userId` | Bearer, **ADMIN** | Change designation or manager (no loops) / remove (not the lead) |
| GET | `/org-chart` | Bearer | The whole reporting tree (recursive CTE) |
| GET | `/activity?page=&pageSize=` | Bearer | Recent changes in your projects (admins: all), newest first |
| GET | `/projects/:id/activity` | Bearer, member | A project's history |
| GET | `/tasks/:id/activity` | Bearer, member | A task's history (kept after the task is deleted, in the project feed) |
| GET | `/notifications?unreadOnly=&page=` | Bearer | Your notifications, newest first, with `unreadCount` |
| POST | `/notifications/:id/read` / `read-all` | Bearer | Mark one (yours only) or all as read |
| GET | `/tasks/:id/attachments` | Bearer, member | A task's files (name, type, size, uploader) |
| POST | `/tasks/:id/attachments` | Bearer, member | Upload one file (`multipart/form-data`, field `file`): max 10 MB, allowed types only, checked by content; max 20 per task |
| GET | `/tasks/:id/attachments/:attachmentId` | Bearer, member | Download (always as a file, never shown inline) |
| DELETE | `/tasks/:id/attachments/:attachmentId` | Bearer, uploader / OWNER / admin | Delete the file and its record |
| GET | `/admin/jobs` | Bearer, **admin** | Background job schedules (next run), counts and the latest runs with their results |
| POST | `/admin/jobs/:name/run` | Bearer, **admin** | Queue a job now (`overdue-alerts`, `daily-digest`, `leave-balance-reset` `{ year? }`, `attachment-cleanup`); answers 202 |
| GET | `/leave-types` | Bearer | Leave types and their yearly allowance (working days) |
| POST | `/leave-requests` | Bearer | Apply `{ leaveTypeId, startDate, endDate, reason? }` (dates `YYYY-MM-DD`) |
| GET | `/leave-requests?view=mine\|team&status=&page=` | Bearer | `mine` = your requests; `team` = your direct reports' (admins: everyone else) |
| GET | `/leave-requests/:id` | Bearer | One request (requester, their manager or an admin; else 404) |
| POST | `/leave-requests/:id/approve` / `reject` | Bearer, direct manager or admin | Decide `{ note? }` (never your own request) |
| POST | `/leave-requests/:id/cancel` | Bearer, requester | Cancel a pending request, or approved leave that hasn't started (days are refunded) |
| GET | `/leave-balances?userId=&year=` | Bearer | Total, used, pending and available per leave type (yours, or a direct report's) |
| GET | `/dashboard` | Bearer | Home page numbers for your active projects: tasks by status, totals (open, done, overdue, assigned to you), progress per project, the 10 most overdue tasks, and **who is out this week** (dates only) |
| PATCH | `/tasks/:id/position` | Bearer, member | Drag and drop: `{ "status"?: "DONE", "afterTaskId": 12 }` puts the card right after card 12 (`null` = top) |
| DELETE | `/tasks/:id` | Bearer, reporter / OWNER / admin | Delete (with subtasks and comments) |
| GET, POST | `/tasks/:id/comments` | Bearer, member | List (oldest first) / add a comment |
| PATCH | `/tasks/:id/comments/:commentId` | Bearer, **author only** | Edit your comment |
| DELETE | `/tasks/:id/comments/:commentId` | Bearer, author / OWNER / admin | Delete a comment |

Every response carries an `X-Request-Id` header; the same ID is on the backend's log line for that request.

### Authentication design

- **Access token:** JWT (HS256), 15 minutes, sent as `Authorization: Bearer <token>`. Its signature proves *who* the user is; their *role* is then read fresh from the database (one primary-key lookup), so a demotion applies immediately instead of when the token expires. The frontend keeps it in memory only.
- **Refresh token:** 32 random bytes in an `httpOnly`, `SameSite=Strict` cookie limited to `/api/v1/auth`, valid 7 days. Stored in the DB as a SHA-256 hash, so it can be revoked (logout).
- **Rotation + reuse detection:** every refresh replaces the refresh token. If an already-used token shows up again (likely stolen), all of that user's sessions are revoked.
- **Passwords:** bcrypt (cost 10). Login returns the same error, after the same bcrypt work, for unknown emails and wrong passwords (no account enumeration). Max 72 bytes (bcrypt limit).
- **Rate limiting:** 10 login/register attempts per IP per 15 minutes (`trust proxy` so the real client IP behind Nginx is used).

### Roles & permissions

Two layers:

| Layer | Where | Values | Enforced by |
|---|---|---|---|
| Global role | `users.role` | ADMIN, MANAGER, MEMBER | `requireRole(...)` middleware → 403 |
| Project role | `project_members.project_role` | OWNER, MEMBER | `assertProjectPermission(...)` ([project.permissions.ts](backend/src/modules/projects/project.permissions.ts)) |

| Project action | ADMIN | Project OWNER | Project MEMBER | Not a member |
|---|---|---|---|---|
| View project | ✅ | ✅ | ✅ | 404 |
| Edit / archive project, manage members | ✅ | ✅ | 403 | 404 |
| Create / edit / move tasks, comment | ✅ | ✅ | ✅ | 404 |
| Delete tasks | ✅ | ✅ | only tasks they created | 404 |
| Edit a comment | own only | own only | own only | 404 |
| Delete a comment | ✅ | ✅ | own only | 404 |

- **401 vs 403 vs 404:** 401 = we don't know who you are; 403 = we know you, and you may see this project but not do *this*; 404 = you're not a member, answered exactly like a project that doesn't exist, so project IDs can't be probed.
- **Workspaces:** created by ADMIN/MANAGER (global role). Visible to the owner, admins and members of any project inside; renamed and given new projects only by the owner or an admin.
- **Archived projects are read-only:** everything stays visible, but any change (settings, members, later tasks) returns `409 PROJECT_ARCHIVED` until an owner sets `"status": "ACTIVE"` again. We archive instead of deleting so history is kept.
- **Every project keeps at least one owner:** demoting or removing the last owner returns `409 LAST_OWNER`. Member changes run in a serializable transaction that **re-checks the actor's permission on every retry**, so two owners demoting each other at the same moment can't leave a project with no owner (covered by a concurrency test).
- **Task rules:** the assignee must be a project member (`400 INVALID_ASSIGNEE`); subtasks are one level deep and stay in their parent's project (`400 INVALID_PARENT`); labels must come from the project's workspace (`400 INVALID_LABEL`). A task in a project you can't see answers 404 exactly like a missing task.
- **Short transactions:** writes check permissions and rules and make the change inside a serializable transaction, then read the full response *after* committing, so transactions stay small (fewer conflicts and retries).
- **Lists only contain what you may see:** the membership filter is part of the SQL query (`WHERE EXISTS member = me`), not applied afterwards in JavaScript.
- **Role changes:** admin only, never your own role. The change runs in a **serializable transaction with retry**, so two admins demoting each other at the same moment can never leave the system with zero admins (a "write skew" race; covered by a test that fires real concurrent transactions).

### Teams and reporting lines

- `team_members.user_id` is the primary key, so **one team per person**. That gives exactly one "reports to" each, and the org chart is a tree.
- `reports_to_user_id` is a **self-referencing foreign key** to another team member (it can be in another team: team leads report to managers in "Leadership"). If a manager leaves, their reports move to the top (`ON DELETE SET NULL`).
- The **org chart** is one `WITH RECURSIVE` query: it starts from people who report to nobody and walks down one level per round. The flat rows are then turned into a tree.
- **No reporting loops:** a database `CHECK` constraint forbids reporting to yourself. Longer loops (A → B → A) are refused by checking everyone below a person (another recursive query), inside a serializable transaction, so two admins can't create a loop at the same moment.
- Reading teams is open to everyone (company directory). Changing them is **admin only**.

### Activity log and events

- **Activity log:** one `activity_logs` row per meaningful change (project created/edited/archived, members added/changed/removed, tasks created/edited/moved/deleted, comments added/deleted), with "from → to" details and **name snapshots**, so entries still read correctly after renames or deletions.
- **Written in the same transaction as the change:** if the change rolls back, or is retried after a serialization conflict, its entry does too. History can never miss or invent a change. A concurrency test proves a retried move is logged once.
- `project_id` and `task_id` are copied onto each row so feeds are one indexed query. `task_id` has **no foreign key**, so a deleted task's history stays readable.
- **Event bus** (`src/events/bus.ts`): after a commit, services publish events (`task.assigned`, `comment.added`, `leave.requested`, `leave.decided`). Subscribers (notifications, live updates) react without the services knowing about them. A failing subscriber is logged and never fails the request.

### Notifications

- Created by **event subscribers** after a change is saved. The services that cause them only publish events.
- **Who is notified:**
  - the **assignee** of a task
  - **@mentioned** project members in a comment (`@leo` = the first part of their email)
  - the **assignee** about comments on their task
  - the **manager** about a leave request
  - the **requester** about the decision
- Nobody is notified about their own action, and nobody gets two notifications for one event.
- **Frontend:** a bell in the sidebar with the unread count, updated **instantly** by live updates (no polling). Clicking a notification jumps to the task (`/projects/:id?task=…` opens its panel) or to the leave page. Comments, with @mention chips, live in the task panel.

### Live updates (Socket.IO)

Changes appear for everyone at once, without a reload: a card moved, added, edited or deleted; a comment; a renamed project or a member change; a new notification.

- **One connection per tab**, opened after login over **WebSocket** (Socket.IO falls back to long polling where WebSockets are blocked), served on the same port as the API and proxied by Nginx (`/socket.io/`) or the Vite dev server.
- **Authentication in the handshake:** the client sends its access token in Socket.IO's `auth` field, never a cookie. WebSockets ignore CORS, so cookie-based socket auth would let any website connect as the visitor ("cross-site WebSocket hijacking"). Missing, forged, expired tokens and deleted users are refused.
- **Token expiry:** the server **hangs up when the token expires** (15 min), just like a REST call would be refused; the client refreshes its token and reconnects. It gives up after two refused attempts instead of looping.
- **Rooms:**
  - `user:<id>`: all tabs of one person, joined automatically
  - `project:<id>`: everyone viewing a board, joined with `project:join` after the **same permission check** as `GET /projects/:id`
  - A removed member is taken out of the project's room immediately: on this server directly, on other instances through Redis.
- **IDs only, never data:** messages say *what* changed (`{ projectId, taskId, kind, actorId }`); each browser re-fetches through the normal API, which checks permissions again. A socket can never leak what the REST API would refuse, and the cache can never drift from the server.
- **Wired to the event bus:** services publish `project.changed` / `notifications.changed` after commit; the realtime module turns them into room messages. Services don't know Socket.IO exists.
- **Reconnects:** rooms are forgotten on reconnect, so the board joins again and re-fetches once to catch up on anything missed while offline. A **Live / Reconnecting…** indicator (dot + text) sits in the board header.
- **No flicker during your own drag:** while one of your card moves is still saving, incoming changes don't re-fetch the cards (the move re-fetches them when it finishes, including the other change).
- **Graceful shutdown** closes all sockets first; otherwise the open WebSockets would keep the server alive until Docker force-kills it.
- **Across processes (Redis adapter):** with `REDIS_URL` set, room messages go through Redis pub/sub. The background worker pushes notifications to browsers this way (with the Socket.IO **Redis emitter**), and several API instances would work too.

| Direction | Message | Meaning |
|---|---|---|
| client → server | `project:join` `(projectId, ack)` | Join a board's room; `ack({ ok: true })` or `{ ok: false, error: 'NOT_FOUND' }` |
| client → server | `project:leave` `(projectId)` | Leave it (board closed) |
| server → client | `project:changed` `{ projectId, taskId, kind, actorId }` | Something on that board changed: `task.created/updated/moved/deleted`, `comment.added/updated/deleted`, `attachment.added/deleted`, `project.updated`, `member.added/updated/removed` |
| server → client | `notifications:changed` | Your notifications changed (new one, or read in another tab) |

### Background jobs (BullMQ worker)

A separate **worker** container (same image as the backend, command `node dist/src/worker.js`) runs scheduled jobs from a **BullMQ queue in Redis**. Slow or periodic work never slows down API requests, and a crashing job can't take the API down.

| Job | When (default, UTC) | What it does |
|---|---|---|
| `overdue-alerts` | daily 08:00 | Notifies each assignee about their tasks past the due date (not done, active projects) |
| `daily-digest` | weekdays 07:00 | One summary per person: overdue, due today, due in the next 7 days. One SQL query (`GROUP BY` with `COUNT(*) FILTER`) |
| `leave-balance-reset` | 1 January 00:05 | Creates everyone's leave balances for the new year (rows booked in advance are kept) and tells them |
| `attachment-cleanup` | daily 03:30 | Deletes stored files no attachment row points to (older than an hour) and abandoned uploads |

- **Idempotent (safe to run twice):** job systems deliver *at least once*: a retry after a crash, or a manual run on top of the scheduled one. Notifications carry a unique **dedupe key** (`task.overdue:<task>:<due date>`, `digest.daily:<user>:<date>`, …) and are inserted with `ON CONFLICT DO NOTHING`; balances use `skipDuplicates` too. Only notifications really created are announced.
- **Retries:** 3 attempts with exponential backoff (10 s, 20 s, 40 s). Old results are trimmed (last 50 completed, 100 failed).
- **Schedules are upserted** on worker start: restarts or several workers never duplicate them, and a changed cron in `.env` replaces the old one. Patterns are configurable (`OVERDUE_ALERTS_CRON`, …, `JOBS_TIMEZONE`).
- **People on leave** get no overdue alerts or digest; the alert waits for their first day back (its key is still unused).
- **Live from another process:** the worker publishes "notifications changed" into Redis with the Socket.IO emitter; the API's Redis adapter delivers it to the user's open tabs.
- **Least privilege:** the worker only receives the settings it uses (database, Redis, schedules). It never gets the token-signing secret.
- **Graceful shutdown:** the worker finishes its current job before exiting.
- **Admin page** (`/admin/jobs`, admins only): schedules in words ("Weekdays at 07:00") with the next run, a **Run now** button per job, and the latest runs with their results or errors.

### File attachments

- **Stored on a Docker volume** (`uploads`, shared by backend and worker), each file under a **random UUID**. The original name is only stored in the database and displayed; it's never used as a path, so `../../etc/passwd` tricks and name clashes are impossible.
- **Allowlist, checked by content:** png, jpg, gif, webp, pdf, zip, docx, xlsx, pptx, txt/log, csv, md. The extension must be allowed **and** the file's first bytes (its signature, e.g. `%PDF-`) must match it; text files must be valid UTF-8 without NUL bytes. No SVG or HTML (they can contain scripts). The stored type comes from this check, never from the browser.
- **Limits:** 10 MB per file (enforced while the upload streams to disk with multer; Nginx allows 11 MB for the form around it), 20 files per task.
- **Permission before upload:** the permission check runs before the body is read, so no file is stored for someone who may not upload. Refused uploads leave nothing behind.
- **Safe downloads:** `Content-Disposition: attachment` (always "save as", never opened as a page), the detected `Content-Type`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store`. A file is only reachable through its own task.
- **Files never outlive their rows for long:** a file is moved into storage before its row is saved (and removed if saving fails); deleting an attachment or a task deletes its files right away; the nightly cleanup job catches anything left after a crash.
- **Frontend:** an **Attachments** section in the task panel (attach, download, delete), a 📎 count on cards, client-side checks before uploading. Downloads are fetched with the access token (a plain link can't send it) and handed to the browser as a temporary blob URL.

### Leave management

- **Working days only:** Monday–Friday count, weekends don't (Fri → Mon = 2 days). A request stays within one calendar year, because balances are per year.
- **Balances:** created on first use with the type's yearly allowance. `used` counts approved days. **Pending requests reserve their days**, so several requests filed at once can't overbook. Approval re-checks the balance.
- **No overlaps:** a new request can't overlap your pending or approved leave (rejected and cancelled requests don't count).
- **Who decides:** the requester's **direct manager** from the org chart, or an admin, and **never yourself**. Managers see their direct reports' requests only (not skip-level). Others get 404.
- **Cancel:** your pending requests, or approved leave that hasn't started yet (the days go back to the balance).
- **Leave meets tasks:** creating or re-assigning a task returns a non-blocking `ASSIGNEE_ON_LEAVE` warning when the assignee has approved leave between today and the due date. The task panel checks `GET /users/:id/availability` live, so the warning shows *before* saving. The dashboard lists **who is out this week**. Both show dates only, because the leave type can be private (sick leave).
- **On leave** is derived: the Team Board shows "On leave" when approved leave covers today, with no flag to forget to update.
- **Race-safe:** every write runs in a serializable transaction. Two applications or two approvals at once can't spend the same days twice. The balance row is created with `INSERT … ON CONFLICT DO NOTHING`, so a simultaneous first-time creation becomes a retryable conflict instead of a duplicate-key error (found by a concurrency test).
- **Database CHECK constraints:** `end_date >= start_date`, `days > 0`, `0 <= used <= total`.

### Task ordering (drag and drop)

Each card has a `position` (float). A column is sorted by `(position, id)`, served by the index on `(project_id, status, position)`.

- **Move = update one row:** a dropped card gets the midpoint of its new neighbours (1500 between 1000 and 2000). Renumbering every card below the drop point would mean many writes and more collisions between users.
- **"After card X", not "index 3":** the client sends the card it dropped below. If the board changed meanwhile, "index 3" would point somewhere else, but "after X" still means what the user saw.
- **Rebalancing:** after about 20 drops into the same gap, the gap gets smaller than 0.001. The column is then renumbered 1000, 2000, 3000… in one `UPDATE … FROM (SELECT ROW_NUMBER() OVER (ORDER BY position, id))` statement, and the move is retried. This is rare, so moves stay O(1) on average.
- **Concurrent drops into the same gap** run in a serializable transaction. The second one is retried, sees the first card, and takes a different spot, so cards never share a position (covered by a concurrency test).

### Frontend

React 19 + TypeScript (Vite), Tailwind CSS v4, TanStack Query, React Router, dnd-kit, Recharts, lucide-react icons.

- **Look:** dark by default (near-black, neutral greys, one blue accent), with a light theme one click away. The choice is saved in `localStorage` and applied by a tiny script in `index.html` *before* React starts, so the page never flashes white. Colours are **theme tokens** (`bg-surface`, `text-muted`, …) backed by CSS variables, so the whole theme lives in one place (`src/index.css`). Chart colours are checked separately for each theme.
- **Layout:** a slim icon sidebar (Dashboard, Projects, Teams, Org chart; theme toggle, log out and your avatar at the bottom) and a page header with actions.

| Page | What it does |
|---|---|
| `/login` | Log in; afterwards returns you to the page you originally asked for |
| `/` | Dashboard: totals, tasks-by-status chart (with a table view), progress per project, overdue tasks |
| `/projects` | Your projects (archived ones are marked) |
| `/projects/:id` | Kanban board: search, "Me" and priority filters; drag cards within and between columns (mouse or keyboard); add tasks; click a title to edit a task (warns **before saving** if the assignee is on leave before the due date), with its attachments, comments and history; archived projects are read-only |
| `/teams` | Teams with their lead and size |
| `/teams/:id` | Team Board: a card per member (designation, manager, status, workload); click a card to see their tasks |
| `/org-chart` | The reporting tree, level by level |
| `/leave` | Balances per type (this or next year), request leave with a live working-day count, your requests (cancel when allowed), and an **Approvals** tab for managers |
| `/admin/jobs` | **Admins only:** background job schedules, Run now, latest runs |

- **Tokens:** the access token lives only in memory (not `localStorage`, which any injected script could read). On page load, the httpOnly refresh cookie gets a new one, so a reload keeps you logged in.
- **Automatic refresh:** a 401 from the API triggers one refresh and a retry. Parallel 401s share **one** refresh request ("single flight"). This matters because the backend rotates refresh tokens and treats a reused one as theft (React's StrictMode also runs startup effects twice in development).
- **Server data** is cached by TanStack Query under keys like `['tasks', projectId]`. 4xx errors are not retried.
- **Drag and drop is optimistic:** the card stays where you dropped it immediately. The app then sends `PATCH /tasks/:id/position { status, afterTaskId }` and refetches the real order. If the server refuses, it rolls back and shows the error.
- The UI hides actions the user can't perform, but **the backend enforces every permission**. Hiding a button is not security.
- **Windows note:** `npm test` starts Vitest through `scripts/vitest.mjs`, which always uses the same spelling of the drive letter (`C:\` rather than `c:\`). Otherwise Vitest can load itself twice and every test fails with "failed to find the current suite".
- **Tests:** pure board logic, the API client's refresh logic, and full flows (login, session restore, logout, board, add task, 404) rendered against a fake backend. Live updates use a **fake socket** that the test drives like a server (connect, drop, send a message, refuse a token). Drag and drop was also checked in a real browser, since jsdom has no layout.

### Continuous integration

[`.github/workflows/ci.yml`](.github/workflows/ci.yml) runs on every push to `main` and on every pull request:

| Job | What it checks |
|---|---|
| **Backend** | `npm ci`, Prisma client generation, typecheck, type-aware lint, format check, all API tests against real Postgres 16 and Redis 7 service containers with a minimum coverage |
| **Frontend** | `npm ci`, lint (oxlint), format check, Vitest tests, production build (includes `tsc -b`) |
| **Docker** | Builds the production images, starts the whole stack with Compose, waits for the API through Nginx, then smoke-tests it: the SPA is served, deep links work, a demo user can log in and load the dashboard, and live updates work through Nginx (WebSocket upgrade, real token accepted, fake token refused: [`scripts/smoke-live-updates.sh`](scripts/smoke-live-updates.sh)), and that every page carries the security headers |

The Docker job only runs when the other two pass. Superseded runs are cancelled, and the workflow token is read-only.

### Code quality

- **Linting:** [oxlint](https://oxc.rs) in both packages (it implements ESLint's rules). The backend also runs its **type-aware** checks, such as promises nobody awaits (`no-floating-promises`) or async functions passed where errors would be lost (`no-misused-promises`). Why not ESLint itself: typescript-eslint needs TypeScript's JavaScript API, which TypeScript 7 (the native compiler used here) doesn't offer.
- **Formatting:** Prettier (`npm run format`, checked in CI). The one-off formatting commit is listed in `.git-blame-ignore-revs`.
- **Coverage gate:** CI fails below 95% statements/functions/lines or 85% branches on the backend.

### Security middleware

- **Web app headers (Nginx):** [`nginx/security-headers.conf`](nginx/security-headers.conf) adds a strict **Content-Security-Policy** (scripts only from our own origin, no inline scripts, no framing), `nosniff`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`. It's included in every location that serves the app, because Nginx drops inherited `add_header` lines in a location that sets its own. [`scripts/smoke-security-headers.sh`](scripts/smoke-security-headers.sh) checks them in CI.
- **Helmet (API):** security headers (`X-Content-Type-Options: nosniff`, HSTS, CSP, `X-Frame-Options`), and hides `X-Powered-By`.
- **CORS:** allowlist from `CORS_ORIGINS` (empty by default: the frontend is same-origin through Nginx/Vite, so no other site may call the API from a browser).
- **Logging:** structured JSON logs (pino) with one line per request: method, path (query strings are left out because they can contain personal data), status, duration and a request ID (from Nginx's `$request_id`, else a UUID). `Authorization`/cookie headers are redacted. Pretty-printed in development.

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
  backend/     Express + TypeScript REST API, src/events (event bus), src/realtime (Socket.IO)
  frontend/    React + TypeScript (Vite) app: src/lib (API client), src/auth, src/pages, src/features, src/realtime
  nginx/       Nginx reverse proxy config and security headers
  scripts/     Smoke tests (live updates, security headers)
  docs/        README screenshots
  .github/     CI pipeline (GitHub Actions)
```
