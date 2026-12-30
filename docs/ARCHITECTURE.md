# TeamFlow: how it works

The design decisions behind each part, and why they were made. For an overview and how to run it, see the [README](../README.md).

- [Containers](#containers)
- [Development vs production](#development-vs-production)
- [API](#api)
- [Database](#database)
- [Roles and permissions](#roles-and-permissions)
- [Teams and reporting lines](#teams-and-reporting-lines)
- [Leave management](#leave-management)
- [Task ordering (drag and drop)](#task-ordering-drag-and-drop)
- [Activity log and events](#activity-log-and-events)
- [Notifications](#notifications)
- [Live updates](#live-updates)
- [Background jobs](#background-jobs)
- [File attachments](#file-attachments)
- [Frontend](#frontend)
- [Security headers, CORS and logging](#security-headers-cors-and-logging)
- [Code quality](#code-quality)

## Containers

| Service | Image | Purpose |
|---|---|---|
| postgres | postgres:16-alpine | Main database (data in the `postgres_data` volume) |
| redis | redis:7-alpine | Job queue, and live-update messages between processes (data in the `redis_data` volume) |
| migrate | `backend/Dockerfile` (target `migrate`) | One-off: applies Prisma migrations and seeds demo data if the DB is empty, then exits |
| backend | built from `backend/Dockerfile` | Express REST API (private, port 4000 internal only) |
| worker | same image as the backend, different command | Background jobs (no health check: it serves no HTTP; Docker restarts it if it crashes) |
| nginx | built from `frontend/Dockerfile` | Public entry point: serves the React build, proxies `/api` and `/socket.io` to the backend |


- **Startup order:** `depends_on` with `condition: service_healthy` makes the backend wait until Postgres and Redis pass their health checks, not just until their containers start.
- **Database setup with no manual steps:** a one-off `migrate` container runs `prisma migrate deploy` and the seed script, then exits. The backend starts only after it finishes successfully (`condition: service_completed_successfully`). Migrations therefore run exactly once, even with several backend containers, and the production backend image doesn't need the Prisma CLI.
- **Private services:** only Nginx publishes a port. Postgres, Redis and the backend are reachable only by other containers on the Compose network, by service name (e.g. `postgres:5432`).
- **Reverse proxy:** the browser talks only to Nginx. The website and API share one origin (`http://localhost`), so there are no CORS issues and the backend is never exposed directly.

## Development vs production

| | `make dev` | `make up` |
|---|---|---|
| Compose files | `docker-compose.yml` + `docker-compose.dev.yml` (overrides) | `docker-compose.yml` |
| Code | Bind-mounted from your computer; saving a file restarts the backend (`tsx watch`) / updates the browser (Vite HMR) | Baked into images at build time |
| Dockerfile target | `dev` stage | last stage (production) |
| Serves the app | Vite dev server :5173 (proxies `/api` and `/socket.io` to the backend) | Nginx :80 |
| Published ports | 5173, 4000 (API), 5432 (DB tools) | 80 only |

## API

- **Interactive documentation** at `/api/docs`, the raw OpenAPI 3.1 document at `/api/docs/openapi.json`. Request schemas are generated from the same zod schemas that validate requests, and a test compares the documented operations with Express's real route table **in both directions**, so a route can't be added, renamed or removed without its documentation.
- Base URL `/api/v1`. Errors always use one format: `{ "error": { "code": "INVALID_CREDENTIALS", "message": "...", "details": [...] } }`
- Every response carries an `X-Request-Id` header; the same ID is on the backend's log line for that request.

## Database

- **PostgreSQL 16** accessed through **Prisma 7** (ORM). Schema: [backend/prisma/schema.prisma](../backend/prisma/schema.prisma)
- 17 tables:
  - people and access: `users`, `refresh_tokens`, `teams`, `team_members`
  - work: `workspaces`, `projects`, `project_members`, `tasks` (with subtasks via `parent_task_id`), `labels`, `task_labels`, `comments`, `attachments`
  - leave: `leave_types`, `leave_requests`, `leave_balances`
  - history and messages: `activity_logs`, `notifications`
- Columns are snake_case in SQL (`@map`), camelCase in TypeScript
- Indexes on every foreign key (Postgres doesn't add them automatically) plus `tasks(project_id, status, position)` for the kanban query
- Migrations live in `backend/prisma/migrations` and are committed to git

## Roles and permissions

Two layers:

| Layer | Where | Values | Enforced by |
|---|---|---|---|
| Global role | `users.role` | ADMIN, MANAGER, MEMBER | `requireRole(...)` middleware → 403 |
| Project role | `project_members.project_role` | OWNER, MEMBER | `assertProjectPermission(...)` ([project.permissions.ts](../backend/src/modules/projects/project.permissions.ts)) |

| Project action | ADMIN | Project OWNER | Project MEMBER | Not a member |
|---|---|---|---|---|
| View project | ✅ | ✅ | ✅ | 404 |
| Edit / archive project, manage members | ✅ | ✅ | 403 | 404 |
| Create / edit / move tasks, comment, attach files | ✅ | ✅ | ✅ | 404 |
| Delete tasks | ✅ | ✅ | only tasks they created | 404 |
| Edit a comment | own only | own only | own only | 404 |
| Delete a comment or attachment | ✅ | ✅ | own only | 404 |

- **401 vs 403 vs 404:** 401 = we don't know who you are; 403 = we know you, and you may see this project but not do *this*; 404 = you're not a member, answered exactly like a project that doesn't exist, so project IDs can't be probed.
- **Workspaces:** created by ADMIN/MANAGER (global role). Visible to the owner, admins and members of any project inside; renamed and given new projects only by the owner or an admin.
- **Archived projects are read-only:** everything stays visible, but any change (settings, members, tasks, comments, attachments) returns `409 PROJECT_ARCHIVED` until an owner sets `"status": "ACTIVE"` again. We archive instead of deleting so history is kept.
- **Every project keeps at least one owner:** demoting or removing the last owner returns `409 LAST_OWNER`. Member changes run in a serializable transaction that **re-checks the actor's permission on every retry**, so two owners demoting each other at the same moment can't leave a project with no owner (covered by a concurrency test).
- **Task rules:** the assignee must be a project member (`400 INVALID_ASSIGNEE`); subtasks are one level deep and stay in their parent's project (`400 INVALID_PARENT`); labels must come from the project's workspace (`400 INVALID_LABEL`). A task in a project you can't see answers 404 exactly like a missing task.
- **Short transactions:** task writes check permissions and rules and make the change inside a serializable transaction, then read the full response *after* committing, so transactions stay small (fewer conflicts and retries).
- **Lists only contain what you may see:** the membership filter is part of the SQL query (`WHERE EXISTS member = me`), not applied afterwards in JavaScript.
- **Role changes:** admin only, never your own role. The change runs in a **serializable transaction with retry**, so two admins demoting each other at the same moment can never leave the system with zero admins (a "write skew" race; covered by a test that fires real concurrent transactions).

## Teams and reporting lines

- `team_members.user_id` is the primary key, so **one team per person**. That gives exactly one "reports to" each, and the org chart is a tree.
- `reports_to_user_id` is a **self-referencing foreign key** to another team member (it can be in another team: team leads report to managers in "Leadership"). If a manager leaves, their reports move to the top (`ON DELETE SET NULL`).
- The **org chart** is one `WITH RECURSIVE` query: it starts from people who report to nobody and walks down one level per round. The flat rows are then turned into a tree.
- **No reporting loops:** a database `CHECK` constraint forbids reporting to yourself. Longer loops (A → B → A) are refused by checking everyone below a person (another recursive query), inside a serializable transaction, so two admins can't create a loop at the same moment.
- Reading teams is open to everyone (company directory). Changing them is **admin only**.

## Leave management

- **Working days only:** Monday–Friday count, weekends don't (Fri → Mon = 2 days). A request stays within one calendar year, because balances are per year.
- **Balances:** created on first use, or for everyone by the yearly reset job, with the type's yearly allowance. `used` counts approved days. **Pending requests reserve their days**, so several requests filed at once can't overbook. Approval re-checks the balance.
- **No overlaps:** a new request can't overlap your pending or approved leave (rejected and cancelled requests don't count).
- **Who decides:** the requester's **direct manager** from the org chart, or an admin, and **never yourself**. Managers see their direct reports' requests only (not skip-level). Others get 404.
- **Cancel:** your pending requests, or approved leave that hasn't started yet (the days go back to the balance).
- **Leave meets tasks:** creating or re-assigning a task returns a non-blocking `ASSIGNEE_ON_LEAVE` warning when the assignee has approved leave between today and the due date. The task panel checks `GET /users/:id/availability` live, so the warning shows *before* saving. The dashboard lists **who is out this week**. Both show dates only, because the leave type can be private (sick leave).
- **On leave** is derived: the Team Board shows "On leave" when approved leave covers today, with no flag to forget to update.
- **Race-safe:** every write runs in a serializable transaction. Two applications or two approvals at once can't spend the same days twice. The balance row is created with `INSERT … ON CONFLICT DO NOTHING`, so a simultaneous first-time creation becomes a retryable conflict instead of a duplicate-key error (found by a concurrency test).
- **Database CHECK constraints:** `end_date >= start_date`, `days > 0`, `0 <= used <= total`.

## Task ordering (drag and drop)

Each card has a `position` (float). A column is sorted by `(position, id)`, served by the index on `(project_id, status, position)`.

- **Move = update one row:** a dropped card gets the midpoint of its new neighbours (1500 between 1000 and 2000). Renumbering every card below the drop point would mean many writes and more collisions between users.
- **"After card X", not "index 3":** the client sends the card it dropped below. If the board changed meanwhile, "index 3" would point somewhere else, but "after X" still means what the user saw.
- **Rebalancing:** after about 20 drops into the same gap, the gap gets smaller than 0.001. The column is then renumbered 1000, 2000, 3000… in one `UPDATE … FROM (SELECT ROW_NUMBER() OVER (ORDER BY position, id))` statement, and the move is retried. This is rare, so moves stay O(1) on average.
- **Concurrent drops into the same gap** run in a serializable transaction. The second one is retried, sees the first card, and takes a different spot, so cards never share a position (covered by a concurrency test).

## Activity log and events

- **Activity log:** one `activity_logs` row per meaningful change (project created/edited/archived, members added/changed/removed, tasks created/edited/moved/deleted, comments added/deleted, attachments added/deleted), with "from → to" details and **name snapshots**, so entries still read correctly after renames or deletions.
- **Written in the same transaction as the change:** if the change rolls back, or is retried after a serialization conflict, its entry does too. History can never miss or invent a change. A concurrency test proves a retried move is logged once.
- `project_id` and `task_id` are copied onto each row so feeds are one indexed query. `task_id` has **no foreign key**, so a deleted task's history stays readable.
- **Event bus** (`src/events/bus.ts`): after a commit, services publish events (`task.assigned`, `comment.added`, `leave.requested`, `leave.decided`, `project.changed`, `notifications.changed`). Subscribers (notifications, live updates) react without the services knowing about them. A failing subscriber is logged and never fails the request.

## Notifications

- Created by **event subscribers** after a change is saved (the services that cause them only publish events), or by the scheduled [background jobs](#background-jobs).
- **Who is notified:**
  - the **assignee** of a task
  - **@mentioned** project members in a comment (`@leo` = the first part of their email)
  - the **assignee** about comments on their task
  - the **manager** about a leave request
  - the **requester** about the decision
  - from the background jobs: **assignees** about overdue tasks and their daily digest, and **everyone** about new yearly leave balances
- Nobody is notified about their own action, and nobody gets two notifications for one event.
- **Frontend:** a bell in the sidebar with the unread count, updated **instantly** by live updates (no polling). Clicking a notification jumps to the task (`/projects/:id?task=…` opens its panel), to the leave page, or (for the daily digest) to the dashboard. Comments, with @mention chips, live in the task panel.

## Live updates

Changes appear for everyone at once, without a reload: a card moved, added, edited or deleted; a comment; a renamed project or a member change; a new notification.

- **One connection per tab**, opened after login with Socket.IO (it starts with long polling and upgrades to **WebSocket**; where WebSockets are blocked it stays on long polling), served on the same port as the API and proxied by Nginx (`/socket.io/`) or the Vite dev server.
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
| client → server | `project:join` `(projectId, ack)` | Join a board's room; `ack({ ok: true })` or `{ ok: false, error: 'NOT_FOUND' }` (`'BAD_REQUEST'` for an invalid id) |
| client → server | `project:leave` `(projectId)` | Leave it (board closed) |
| server → client | `project:changed` `{ projectId, taskId, kind, actorId }` | Something on that board changed: `task.created/updated/moved/deleted`, `comment.added/updated/deleted`, `attachment.added/deleted`, `project.updated`, `member.added/updated/removed` |
| server → client | `notifications:changed` | Your notifications changed (new one, or read in another tab) |

## Background jobs

A separate **worker** container (same image as the backend, command `node dist/src/worker.js`) runs scheduled jobs from a **BullMQ queue in Redis**. Slow or periodic work never slows down API requests, and a crashing job can't take the API down.

| Job | When (default, UTC) | What it does |
|---|---|---|
| `overdue-alerts` | daily 08:00 | Notifies each assignee about their tasks past the due date (not done, active projects) |
| `daily-digest` | weekdays 07:00 | One summary per person: overdue, due today, due in the next 7 days. One SQL query (`GROUP BY` with `COUNT(*) FILTER`) |
| `leave-balance-reset` | 1 January 00:05 | Creates everyone's leave balances for the new year (rows booked in advance are kept) and tells them |
| `attachment-cleanup` | daily 03:30 | Deletes stored files no attachment row points to (older than an hour) and abandoned uploads |

- **Idempotent (safe to run twice):** job systems deliver *at least once*: a retry after a crash, or a manual run on top of the scheduled one. Notifications carry a unique **dedupe key** (`task.overdue:<task>:<due date>`, `digest.daily:<user>:<date>`, …) and are inserted with `ON CONFLICT DO NOTHING`; balances use `skipDuplicates` too. Only notifications really created are announced.
- **Retries:** 3 attempts in total, waiting 10 s and then 20 s (exponential backoff). Old results are trimmed (last 50 completed, 100 failed).
- **Schedules are upserted** on worker start: restarts or several workers never duplicate them, and a changed cron in `.env` replaces the old one. Patterns are configurable (`OVERDUE_ALERTS_CRON`, …, `JOBS_TIMEZONE`).
- **People on leave** get no overdue alerts or digest; the alert waits for their first day back (its key is still unused).
- **Live from another process:** the worker publishes "notifications changed" into Redis with the Socket.IO emitter; the API's Redis adapter delivers it to the user's open tabs.
- **Least privilege:** the worker only receives the settings it uses (database, Redis, schedules, upload folder, log level). It never gets the token-signing secret.
- **Graceful shutdown:** the worker finishes its current job before exiting.
- **Admin page** (`/admin/jobs`, admins only): schedules in words ("Weekdays at 07:00") with the next run, a **Run now** button per job, and the latest runs with their results or errors.

## File attachments

- **Stored on a Docker volume** (`uploads`, shared by backend and worker), each file under a **random UUID**. The original name is only stored in the database and displayed; it's never used as a path, so `../../etc/passwd` tricks and name clashes are impossible.
- **Allowlist, checked by content:** png, jpg, gif, webp, pdf, zip, docx, xlsx, pptx, txt/log, csv, md. The extension must be allowed **and** the file's first bytes (its signature, e.g. `%PDF-`) must match it; for text files, the first 8 KB must be valid UTF-8 without NUL bytes. No SVG or HTML (they can contain scripts). The stored type comes from this check, never from the browser.
- **Limits:** 10 MB per file (enforced while the upload streams to disk with multer; Nginx allows 11 MB for the form around it), 20 files per task.
- **Permission before upload:** the permission check runs before the body is read, so no file is stored for someone who may not upload. Refused uploads leave nothing behind.
- **Safe downloads:** `Content-Disposition: attachment` (always "save as", never opened as a page), the detected `Content-Type`, `nosniff`, `Content-Security-Policy: default-src 'none'; sandbox`, `Cache-Control: private, no-store`. A file is only reachable through its own task.
- **Files never outlive their rows for long:** a file is moved into storage before its row is saved (and removed if saving fails); deleting an attachment or a task deletes its files right away; the nightly cleanup job catches anything left after a crash.
- **Frontend:** an **Attachments** section in the task panel (attach, download, delete), a 📎 count on cards, client-side checks before uploading. Downloads are fetched with the access token (a plain link can't send it) and handed to the browser as a temporary blob URL.

## Frontend

React 19 + TypeScript (Vite), Tailwind CSS v4, TanStack Query, React Router, dnd-kit, Recharts, lucide-react icons.

- **Look:** dark by default (near-black, neutral greys, one blue accent), with a light theme one click away. The choice is saved in `localStorage` and applied by a tiny script (`public/theme-init.js`) *before* React starts, so the page never flashes white. Colours are **theme tokens** (`bg-surface`, `text-muted`, …) backed by CSS variables, so the whole theme lives in one place (`src/index.css`). Chart colours are checked separately for each theme.
- **Layout:** a slim icon sidebar (Dashboard, Projects, Teams, Org chart, Leave, and Background jobs for admins; notifications, theme toggle, log out and your avatar at the bottom) and a page header with actions.

| Page | What it does |
|---|---|
| `/login` | Log in; afterwards returns you to the page you originally asked for |
| `/register` | Sign up; new accounts are always members |
| `/` | Dashboard: totals, tasks-by-status chart (with a table view), progress per project, overdue tasks, your open tasks, who is out this week, recent activity |
| `/projects` | Your projects (archived ones are marked). Managers and admins create new ones here, in a workspace they own or a new one |
| `/projects/:id` | Kanban board: search, "Me" and priority filters; drag cards within and between columns (mouse or keyboard); add tasks; click a title to edit a task (warns **before saving** if the assignee is on leave before the due date), with its attachments, comments and history; archived projects are read-only. **Members panel** (click the avatars): see who is in the project or leave it; project owners and admins also add people, change roles and remove them |
| `/teams` | Teams with their lead and size. Admins create new ones here |
| `/teams/:id` | Team Board: a card per member (designation, manager, status, workload); click a card to see their tasks. Admins get **Manage team**: rename it, add people with a job title and a manager, change both later, choose another lead, remove people, delete the team |
| `/org-chart` | The reporting tree, level by level |
| `/leave` | Balances per type (this or next year), request leave with a live working-day count, your requests (cancel when allowed), and an **Approvals** tab for managers |
| `/admin/jobs` | **Admins only:** background job schedules, Run now, latest runs |

- **Tokens:** the access token lives only in memory (not `localStorage`, which any injected script could read). On page load, the httpOnly refresh cookie gets a new one, so a reload keeps you logged in.
- **Automatic refresh:** a 401 from the API triggers one refresh and a retry. Parallel 401s share **one** refresh request ("single flight"). This matters because the backend rotates refresh tokens and treats a reused one as theft (React's StrictMode also runs startup effects twice in development).
- **Server data** is cached by TanStack Query under keys like `['tasks', projectId]`. 4xx errors are not retried.
- **Drag and drop is optimistic:** the card stays where you dropped it immediately. The app then sends `PATCH /tasks/:id/position { status, afterTaskId }` and refetches the real order. If the server refuses, it rolls back and shows the error.
- **Two people editing one task:** the task form keeps only the fields you touched ([useTaskEdits.ts](../frontend/src/features/board/useTaskEdits.ts)); all others follow the live task and are never sent, so saving can't undo a colleague's change. If both changed the same field, a notice shows the other value before you replace it. Limit: the server keeps no version number, so a change to the same field that hasn't reached your browser yet is still overwritten.
- The UI hides most actions the user can't perform, but **the backend enforces every permission**. Hiding a button is not security.
- **Tests:** pure board logic, the API client's refresh logic, and full flows (login, sign up, session restore, logout, creating a project, project members, creating and managing a team, dashboard, board, add task, 404, task panel, comments, attachments, teams, leave, notifications, background jobs) rendered against a fake backend. Live updates use a **fake socket** that the test drives like a server (connect, drop, send a message, refuse a token). Drag and drop was also checked in a real browser, since jsdom has no layout.

## Security headers, CORS and logging

- **Web app headers (Nginx):** [`nginx/security-headers.conf`](../nginx/security-headers.conf) adds a strict **Content-Security-Policy** (scripts only from our own origin, no inline scripts, no framing), `nosniff`, `Referrer-Policy`, `Permissions-Policy` and `Cross-Origin-Opener-Policy`. It's included in every location that serves the app, because Nginx drops inherited `add_header` lines in a location that sets its own. [`scripts/smoke-security-headers.sh`](../scripts/smoke-security-headers.sh) checks the most important ones in CI.
- **Helmet (API):** security headers (`X-Content-Type-Options: nosniff`, HSTS, CSP, `X-Frame-Options`), and hides `X-Powered-By`.
- **CORS:** allowlist from `CORS_ORIGINS` (empty by default: the frontend is same-origin through Nginx/Vite, so no other site may call the API from a browser).
- **Logging:** structured JSON logs (pino) with one line per request (except health checks): method, path (query strings are left out because they can contain personal data), status, duration and a request ID (from Nginx's `$request_id`, else a UUID). `Authorization`/cookie headers are redacted. Pretty-printed in development.

## Code quality

- **Linting:** [oxlint](https://oxc.rs) in both packages (it implements ESLint's rules). The backend also runs its **type-aware** checks, such as promises nobody awaits (`no-floating-promises`) or async functions passed where errors would be lost (`no-misused-promises`).
- **Formatting:** Prettier (`npm run format`, checked in CI).
- **Coverage gate:** CI fails below 95% statements/functions/lines or 85% branches on the backend.
