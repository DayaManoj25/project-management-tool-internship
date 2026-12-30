# TeamFlow: Project Specification

**Status:** all three planned phases are built, tested and online. This document describes the project as it is now, including [what is not built](#12-not-built-yet).

| | |
|---|---|
| Live demo | [teamflow-hiob.onrender.com](https://teamflow-hiob.onrender.com) (free hosting: the first page can take about a minute) |
| Code | [github.com/DayaManoj25/project-management-tool-internship](https://github.com/DayaManoj25/project-management-tool-internship) |
| API documentation | [teamflow-hiob.onrender.com/api/docs](https://teamflow-hiob.onrender.com/api/docs) |
| Design decisions | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |

## 1. What it is

TeamFlow is a web application, built as an internship project, where a company manages its projects, tasks, teams and employee leave in one place.

Usually these live in separate tools, so work gets assigned to people who are away, managers can't see who is overloaded, and leave is tracked by hand. In TeamFlow the parts know about each other. Assigning a task to someone who will be on leave shows a warning, and the Team Board shows each person's status next to their workload.

## 2. Try it

Every demo account uses the password `Password123!`. All demo people and data are made up.

| Log in as | Role | Good for seeing |
|---|---|---|
| `leo@teamflow.example` | Member | Boards, tasks, comments, requesting leave |
| `hana@teamflow.example` | Member, leads the Engineering team | Approving the team's leave |
| `maya@teamflow.example` | Manager | Creating projects, managing project members |
| `admin@teamflow.example` | Admin | Creating teams, background jobs, everything else |

To see live updates, open the same board in two browsers with two accounts and move a card.

To run it on your own computer you only need Docker Desktop:

```bash
git clone https://github.com/DayaManoj25/project-management-tool-internship.git
cd project-management-tool-internship
docker compose up -d --build     # then open http://localhost
docker compose down              # stop it; the data is kept
```

The database and the demo data are created on the first start. For development with hot reload, and the `make` shortcuts, see the [README](README.md#quick-start).

## 3. Technology

| Layer | Choice |
|---|---|
| Frontend | React 19, TypeScript, Vite, Tailwind CSS 4, TanStack Query, React Router, dnd-kit (drag and drop), Recharts (chart) |
| Backend | Node.js 22, TypeScript, Express 5, Zod (input validation) |
| Database | PostgreSQL 16 with Prisma 7 and migrations |
| Background jobs | Redis 7 and BullMQ |
| Live updates | Socket.IO |
| Login | JWT access tokens, refresh tokens in an httpOnly cookie, bcrypt for passwords |
| Web server | Nginx as reverse proxy |
| Tests | Jest and Supertest (backend), Vitest and React Testing Library (frontend) |
| Code checks | oxlint and Prettier |
| Pipeline | GitHub Actions |
| Hosting | Docker Compose locally; Render (app) and Neon (PostgreSQL) online |

## 4. Roles

There are two kinds of role. The server checks them on every request.

**Company role**, one per person:

| | Admin | Manager | Member |
|---|---|---|---|
| Work in projects they belong to | ✅ | ✅ | ✅ |
| Request leave, see teams and the org chart | ✅ | ✅ | ✅ |
| Create workspaces, and projects in workspaces they own | ✅ | ✅ | ❌ |
| See and manage every project | ✅ | ❌ | ❌ |
| Create and change teams | ✅ | ❌ | ❌ |
| Change company roles, run background jobs | ✅ | ❌ | ❌ |

**Project role**, one per person per project:

| | Owner | Member |
|---|---|---|
| View the board; create, edit and move tasks; comment; attach files | ✅ | ✅ |
| Delete tasks | any | only their own |
| Delete comments and files | any | only their own |
| Manage members; edit or archive the project | ✅ | ❌ |

- **Leave approval doesn't depend on the role.** It belongs to the person someone reports to in the org chart, or to an admin. Nobody can approve their own leave.
- **A project you don't belong to answers "not found"**, exactly like one that doesn't exist.

## 5. Features

### Phase 1: accounts, projects and tasks

- **Accounts:** sign up, log in, log out, and stay logged in after a reload. New accounts are always members.
- **Projects:** managers and admins create projects inside a workspace. Archived projects are read-only.
- **Project members:** see who is in a project, add people, choose owners, remove people, or leave. A project always keeps at least one owner.
- **Kanban board:** four columns (To do, In progress, In review, Done). Drag cards within and between columns with the mouse or keyboard; the order is saved.
- **Tasks:** title, description, status, priority, assignee and due date. Cards also show labels and the number of subtasks, comments and files.
- **Finding tasks:** search, "only mine" and priority filters on the board.
- **Dashboard:** open, overdue and finished tasks, a tasks-by-status chart, progress per project, your own tasks, who is out this week, and recent activity.

### Phase 2: teams and leave

- **Teams:** admins create, rename and delete teams, add people with a job title and a manager, and choose the team lead. A person can be in one team.
- **Team Board:** one card per member with job title, manager, status and task counts. Clicking a card shows that person's tasks in projects you may see.
- **Org chart:** the whole reporting tree. Reporting loops are refused.
- **Leave requests:** choose a type and dates, and see the number of working days before sending. Weekends don't count.
- **Leave rules:** requests can't overlap, can't exceed the balance and can't cross into the next year. Waiting requests already reserve their days.
- **Approvals:** the direct manager or an admin approves or rejects, with an optional note. Members can cancel a waiting request, or approved leave that hasn't started.
- **Leave warning:** the task panel warns when the assignee is on approved leave before the due date. It shows only the dates, because the type of leave is private.

### Phase 3: live updates, notifications and history

- **Live updates:** task, comment, file and member changes appear on open boards without a reload. Notifications arrive the same way.
- **Editing together:** if a colleague changes the task you have open, the form shows it. If you both changed the same field, you are told before you replace their value.
- **Notifications:** task assigned, @mention, comment on your task, leave requested, approved or rejected, overdue tasks, daily summary, and new yearly leave balances.
- **History:** who changed what and when, per project and per task.
- **File attachments:** up to 10 MB per file and 20 files per task. Images, PDF, Office files, text, CSV, Markdown and ZIP are allowed, and the content must match the file type.
- **Background jobs:** four scheduled jobs. Admins can see their results and start them by hand.

| Job | Default schedule (UTC) | What it does |
|---|---|---|
| Overdue alerts | Daily, 08:00 | Notifies people about their overdue tasks |
| Daily digest | Weekdays, 07:00 | Sends each person one summary of what is overdue and due soon |
| Leave balance reset | 1 January, 00:05 | Creates everyone's leave balances for the new year |
| Attachment cleanup | Daily, 03:30 | Deletes stored files that no longer belong to a task |

### Screens

| Address | Screen |
|---|---|
| `/login`, `/register` | Log in, sign up |
| `/` | Dashboard |
| `/projects`, `/projects/:id` | Project list, kanban board |
| `/teams`, `/teams/:id` | Team list, Team Board |
| `/org-chart` | Org chart |
| `/leave` | Balances, requests and approvals |
| `/admin/jobs` | Background jobs (admins) |

The app has a dark and a light theme.

## 6. Architecture

```
Browser ──► Nginx ──┬── /            React app (static files)
                    ├── /api/        Express API ──► PostgreSQL
                    └── /socket.io/  live updates ──► Redis ◄── Worker (background jobs)
```

| Container | Job |
|---|---|
| `nginx` | The only public entry point. Serves the React app and forwards API and live-update traffic |
| `backend` | The API and Socket.IO. Runs as a non-root user |
| `worker` | Same image as the backend, different command. Runs the background jobs |
| `migrate` | Runs once at start: updates the database tables, adds demo data if empty, then exits |
| `postgres` | The database |
| `redis` | The job queue, and messages between the backend and the worker |

Database, Redis and uploaded files are kept in Docker volumes, so they survive a restart. Settings have defaults for local use and are explained in [.env.example](.env.example). No secrets are stored in the repository.

Decisions worth knowing before changing the code:

- **Live messages carry only ids.** The browser then fetches the data through the normal API, which checks permissions again.
- **Moving a card updates one row.** Each card has a decimal position, and a moved card gets a value between its two neighbours.
- **History is saved in the same transaction as the change,** so it can't miss or invent one.
- **Changes that could collide run in serializable transactions.** Two people can't take the same leave days or remove the last two owners at the same moment.
- **Jobs are safe to run twice.** A repeated run doesn't send the same notification again.

The reasons behind these are in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

## 7. Database

17 tables, defined in [backend/prisma/schema.prisma](backend/prisma/schema.prisma).

| Table | Holds |
|---|---|
| `users` | Name, email, password hash, company role |
| `refresh_tokens` | Login sessions (only a hash of each token) |
| `workspaces` | Groups of projects, each with an owner |
| `projects` | Name, description, active or archived |
| `project_members` | Who is in which project, as owner or member |
| `tasks` | Cards and subtasks (a subtask points to its parent task) |
| `labels`, `task_labels` | Labels of a workspace, and which tasks have them |
| `comments` | Comments on tasks |
| `attachments` | File name, type, size and uploader; the file itself is on disk |
| `teams` | Name and team lead |
| `team_members` | Job title and who the person reports to |
| `leave_types` | Name and days per year |
| `leave_requests` | Dates, working days, reason, status, who decided |
| `leave_balances` | Total and used days per person, type and year |
| `activity_logs` | The history |
| `notifications` | Messages for one person, read or unread |

## 8. API

A REST API under `/api/v1` with 64 operations. The [interactive documentation](https://teamflow-hiob.onrender.com/api/docs) lists every one and lets you try it. A test fails if a route is missing from it.

| Area | Paths |
|---|---|
| Login | `/auth/register`, `/auth/login`, `/auth/refresh`, `/auth/logout`, `/auth/me` |
| People | `/users`, `/users/:id`, `/users/:id/tasks`, `/users/:id/availability`, `/users/:id/role` |
| Workspaces | `/workspaces`, `/workspaces/:id` |
| Projects | `/projects`, `/projects/:id`, and below it `/members`, `/tasks`, `/labels`, `/activity` |
| Tasks | `/tasks/:id`, and below it `/position`, `/comments`, `/attachments`, `/activity` |
| Teams | `/teams`, `/teams/:id`, `/teams/:id/board`, `/teams/:id/members`, `/org-chart` |
| Leave | `/leave-types`, `/leave-balances`, `/leave-requests`, and `/leave-requests/:id` with `/approve`, `/reject`, `/cancel` |
| Other | `/dashboard`, `/activity`, `/notifications`, `/admin/jobs`, `/health` |

Errors always have the same form: `{ "error": { "code": "...", "message": "..." } }`, plus `details` for invalid input.

## 9. Security

- **Passwords** are stored as bcrypt hashes. A wrong email and a wrong password give the same answer.
- **Access tokens** last 15 minutes and are kept only in the browser's memory.
- **Refresh tokens** last 7 days and are replaced at every use. If an old one is used again, all of that person's sessions end. (On the public demo only that token is refused, because many visitors share the same logins.)
- **Request limits:** 10 login or sign-up attempts per address in 15 minutes, and 600 API requests per minute.
- **Input** is validated on the server for every request that sends data.
- **Files** are stored under random names and always downloaded, never opened as a page.
- **Browser protection:** strict security headers, and no other website may call the API.

## 10. Quality

- **Tests:** more than 300 for the backend, run against a real PostgreSQL and Redis, and more than 100 for the frontend.
- **Coverage:** the pipeline fails if the backend drops below 95% of statements or 85% of branches.
- **Pipeline:** every push to `main` and every pull request runs the code checks and tests. It then builds the Docker images, starts the whole system and checks that login, the dashboard and live updates work.
- **Going live:** a push to `main` goes online by itself, but only after all checks have passed.

## 11. Folder structure

```
backend/
  src/modules/     one folder per feature: auth, users, workspaces, projects, tasks,
                   attachments, teams, leave, dashboard, activity, notifications, admin
  src/events/      messages between features ("a task was assigned")
  src/realtime/    Socket.IO
  src/jobs/        background jobs
  src/middleware/  login check, role check, validation, error format
  prisma/          database schema, migrations, demo data
  test/            API tests
frontend/
  src/pages/       one file per screen
  src/features/    larger parts of screens: board, projects, teams, notifications...
  src/components/  shared pieces: layout, side panel, avatar
  src/lib/         API client, types, formatting
  src/auth/, src/realtime/, src/theme/
nginx/             reverse proxy settings and security headers
deploy/            putting it online
docs/              ARCHITECTURE.md, DEPLOY.md, screenshots
scripts/           checks run by the pipeline
.github/workflows/ the pipeline
```

To follow one feature from start to end, begin with leave: [`LeavePage.tsx`](frontend/src/pages/LeavePage.tsx) (screen), [`leave.routes.ts`](backend/src/modules/leave/leave.routes.ts) (API) and [`leave.service.ts`](backend/src/modules/leave/leave.service.ts) (rules).

## 12. Not built yet

**Works in the API, but has no screen:**

- Editing a project's name or description, and archiving or restoring it
- Creating subtasks and choosing a task's labels (the board shows their count and the labels)
- Editing a comment (adding and deleting work on screen)
- Changing someone's company role
- Renaming a workspace

**Not built at all:**

- Password reset, email verification and email notifications: the app sends no email
- Creating new labels or leave types (they come with the demo data)
- Setting yourself to "Busy", and uploading a profile photo (people are shown by their initials)
- A list view of tasks, as an alternative to the board
- Automatic browser tests; the main flows were checked in a real browser by hand and with scripts outside the repository

**Limits of the free live demo:**

- It sleeps when nobody visits, and scheduled jobs run only while it is awake.
- Uploaded files disappear when it restarts.
- The demo data starts fresh if it is more than 6 hours old when the app starts, so don't store anything real in it.

[docs/DEPLOY.md](docs/DEPLOY.md) also explains how to run it on your own server without these sleep and file limits.
