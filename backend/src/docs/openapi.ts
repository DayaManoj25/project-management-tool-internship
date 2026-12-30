import { z } from 'zod';
import { pageQuery } from '../modules/activity/activity.routes';
import { runBody } from '../modules/admin/jobs.routes';
import { loginSchema, registerSchema } from '../modules/auth/auth.schemas';
import { applyLeaveSchema, balancesQuerySchema, decisionSchema, listLeaveQuerySchema } from '../modules/leave/leave.schemas';
import { listQuery as notificationsQuery } from '../modules/notifications/notifications.routes';
import {
  addMemberSchema,
  createProjectSchema,
  listProjectsQuerySchema,
  updateMemberSchema,
  updateProjectSchema,
} from '../modules/projects/projects.schemas';
import {
  commentBodySchema,
  createTaskSchema,
  listTasksQuerySchema,
  moveTaskSchema,
  updateTaskSchema,
} from '../modules/tasks/tasks.schemas';
import { addTeamMemberSchema, createTeamSchema, updateTeamMemberSchema, updateTeamSchema } from '../modules/teams/teams.schemas';
import { availabilityQuerySchema, listUsersQuerySchema, updateRoleSchema } from '../modules/users/users.schemas';
import { workspaceBodySchema } from '../modules/workspaces/workspaces.schemas';

// THE API DOCUMENTATION (OpenAPI 3.1), served at /api/docs.
//
// Request bodies and query parameters are GENERATED from the same zod
// schemas the API validates with (z.toJSONSchema), so the docs can't drift
// from what the API really accepts. A test also checks that every
// documented route exists and every real route is documented.

type Method = 'get' | 'post' | 'patch' | 'delete';
type Auth = 'bearer' | 'refreshCookie' | 'none';

interface Operation {
  method: Method;
  path: string; // OpenAPI style: /projects/{id}
  tag: string;
  summary: string;
  description?: string;
  auth?: Auth; // default: bearer
  body?: z.ZodType;
  query?: z.ZodType;
  upload?: true; // multipart/form-data with one file in "file"
  responses: Record<number, string>;
}

const AUTH = { 401: 'Not logged in, or the access token expired' };
const NOT_FOUND = { 404: "Not found, or you can't see it (the API doesn't say which)" };
const VALIDATION = { 400: 'Invalid input (details per field in error.details)' };

export const operations: Operation[] = [
  // ---- System ----
  {
    method: 'get',
    path: '/health',
    tag: 'System',
    summary: 'Health check (API and database)',
    auth: 'none',
    responses: { 200: 'Up', 503: 'Database unreachable' },
  },

  // ---- Auth ----
  {
    method: 'post',
    path: '/auth/register',
    tag: 'Auth',
    summary: 'Create an account (role MEMBER)',
    auth: 'none',
    body: registerSchema,
    responses: {
      201: 'Created: user + access token; sets the refresh cookie',
      ...VALIDATION,
      409: 'Email already registered',
      429: 'Too many attempts',
    },
  },
  {
    method: 'post',
    path: '/auth/login',
    tag: 'Auth',
    summary: 'Log in',
    auth: 'none',
    body: loginSchema,
    responses: {
      200: 'User + access token (15 min); sets the httpOnly refresh cookie (7 days)',
      ...VALIDATION,
      401: 'Wrong email or password',
      429: 'Too many attempts (rate limit per IP)',
    },
  },
  {
    method: 'post',
    path: '/auth/refresh',
    tag: 'Auth',
    summary: 'New access token from the refresh cookie (the cookie is rotated)',
    auth: 'refreshCookie',
    responses: { 200: 'New access token', 401: 'No, expired or revoked refresh token (reuse of an old one revokes all sessions)' },
  },
  {
    method: 'post',
    path: '/auth/logout',
    tag: 'Auth',
    summary: 'Log out: revoke the refresh token and clear the cookie',
    auth: 'refreshCookie',
    responses: { 204: 'Logged out' },
  },
  { method: 'get', path: '/auth/me', tag: 'Auth', summary: 'The logged-in user', responses: { 200: 'User', ...AUTH } },

  // ---- Users ----
  {
    method: 'get',
    path: '/users',
    tag: 'Users',
    summary: 'User directory',
    query: listUsersQuerySchema,
    responses: { 200: 'Paginated users', ...AUTH },
  },
  { method: 'get', path: '/users/{id}', tag: 'Users', summary: 'One user', responses: { 200: 'User', ...AUTH, ...NOT_FOUND } },
  {
    method: 'get',
    path: '/users/{id}/tasks',
    tag: 'Users',
    summary: "A user's open tasks in projects you share",
    responses: { 200: 'Tasks', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'get',
    path: '/users/{id}/availability',
    tag: 'Users',
    summary: 'Approved leave between two dates (dates only, never the type)',
    query: availabilityQuerySchema,
    responses: { 200: 'Leave periods', ...VALIDATION, ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/users/{id}/role',
    tag: 'Users',
    summary: 'Change a global role (admins; never the last admin)',
    body: updateRoleSchema,
    responses: { 200: 'Updated user', ...VALIDATION, ...AUTH, 403: 'Not an admin', ...NOT_FOUND, 409: 'Would remove the last admin' },
  },

  // ---- Workspaces ----
  { method: 'get', path: '/workspaces', tag: 'Workspaces', summary: 'Workspaces you can see', responses: { 200: 'Workspaces', ...AUTH } },
  {
    method: 'post',
    path: '/workspaces',
    tag: 'Workspaces',
    summary: 'Create a workspace (admins and managers)',
    body: workspaceBodySchema,
    responses: { 201: 'Created', ...VALIDATION, ...AUTH, 403: 'Not allowed' },
  },
  {
    method: 'get',
    path: '/workspaces/{id}',
    tag: 'Workspaces',
    summary: 'One workspace',
    responses: { 200: 'Workspace', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/workspaces/{id}',
    tag: 'Workspaces',
    summary: 'Rename (owner or admin)',
    body: workspaceBodySchema,
    responses: { 200: 'Updated', ...VALIDATION, ...AUTH, 403: 'Not allowed', ...NOT_FOUND },
  },

  // ---- Projects ----
  {
    method: 'get',
    path: '/projects',
    tag: 'Projects',
    summary: 'Your projects (admins: all)',
    query: listProjectsQuerySchema,
    responses: { 200: 'Paginated projects with your role', ...AUTH },
  },
  {
    method: 'post',
    path: '/projects',
    tag: 'Projects',
    summary: 'Create a project (you become its OWNER)',
    body: createProjectSchema,
    responses: { 201: 'Created', ...VALIDATION, ...AUTH, 403: 'Not allowed in this workspace' },
  },
  {
    method: 'get',
    path: '/projects/{id}',
    tag: 'Projects',
    summary: 'Project with its members',
    responses: { 200: 'Project', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/projects/{id}',
    tag: 'Projects',
    summary: 'Edit, archive or un-archive (OWNER or admin)',
    body: updateProjectSchema,
    responses: { 200: 'Updated', ...VALIDATION, ...AUTH, 403: 'Not the owner', ...NOT_FOUND, 409: 'Archived (read-only)' },
  },
  {
    method: 'post',
    path: '/projects/{id}/members',
    tag: 'Projects',
    summary: 'Add a member (OWNER or admin)',
    body: addMemberSchema,
    responses: { 201: 'Member', ...VALIDATION, ...AUTH, 403: 'Not the owner', ...NOT_FOUND, 409: 'Already a member' },
  },
  {
    method: 'patch',
    path: '/projects/{id}/members/{userId}',
    tag: 'Projects',
    summary: "Change a member's role (never the last owner)",
    body: updateMemberSchema,
    responses: { 200: 'Member', ...VALIDATION, ...AUTH, 403: 'Not the owner', ...NOT_FOUND, 409: 'Last owner' },
  },
  {
    method: 'delete',
    path: '/projects/{id}/members/{userId}',
    tag: 'Projects',
    summary: 'Remove a member, or leave (their tasks become unassigned)',
    responses: { 204: 'Removed', ...AUTH, 403: 'Not allowed', ...NOT_FOUND, 409: 'Last owner' },
  },
  {
    method: 'get',
    path: '/projects/{id}/labels',
    tag: 'Projects',
    summary: 'Labels tasks in this project can use',
    responses: { 200: 'Labels', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'get',
    path: '/projects/{id}/activity',
    tag: 'Activity',
    summary: "A project's history, newest first",
    query: pageQuery,
    responses: { 200: 'Paginated entries', ...AUTH, ...NOT_FOUND },
  },

  // ---- Tasks ----
  {
    method: 'get',
    path: '/projects/{id}/tasks',
    tag: 'Tasks',
    summary: "The board's tasks (filters optional)",
    query: listTasksQuerySchema,
    responses: { 200: 'Tasks in board order', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'post',
    path: '/projects/{id}/tasks',
    tag: 'Tasks',
    summary: 'Create a task (or a subtask with parentTaskId)',
    body: createTaskSchema,
    responses: { 201: 'Task + warnings (e.g. ASSIGNEE_ON_LEAVE)', ...VALIDATION, ...AUTH, ...NOT_FOUND, 409: 'Archived project' },
  },
  { method: 'get', path: '/tasks/{id}', tag: 'Tasks', summary: 'Task with subtasks', responses: { 200: 'Task', ...AUTH, ...NOT_FOUND } },
  {
    method: 'patch',
    path: '/tasks/{id}',
    tag: 'Tasks',
    summary: 'Edit (only the fields sent)',
    body: updateTaskSchema,
    responses: { 200: 'Task + warnings', ...VALIDATION, ...AUTH, ...NOT_FOUND, 409: 'Archived project' },
  },
  {
    method: 'delete',
    path: '/tasks/{id}',
    tag: 'Tasks',
    summary: 'Delete with subtasks, comments and files (reporter, OWNER or admin)',
    responses: { 204: 'Deleted', ...AUTH, 403: 'Not allowed', ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/tasks/{id}/position',
    tag: 'Tasks',
    summary: 'Drag and drop: put the card right after afterTaskId (null = top)',
    body: moveTaskSchema,
    responses: { 200: 'Task', 400: 'Invalid move', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'get',
    path: '/tasks/{id}/activity',
    tag: 'Activity',
    summary: "A task's history",
    query: pageQuery,
    responses: { 200: 'Paginated entries', ...AUTH, ...NOT_FOUND },
  },

  // ---- Comments ----
  {
    method: 'get',
    path: '/tasks/{id}/comments',
    tag: 'Comments',
    summary: 'Comments, oldest first',
    responses: { 200: 'Comments', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'post',
    path: '/tasks/{id}/comments',
    tag: 'Comments',
    summary: 'Add a comment (@handle mentions notify project members)',
    body: commentBodySchema,
    responses: { 201: 'Comment', ...VALIDATION, ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/tasks/{id}/comments/{commentId}',
    tag: 'Comments',
    summary: 'Edit your own comment',
    body: commentBodySchema,
    responses: { 200: 'Comment', ...AUTH, 403: 'Not the author', ...NOT_FOUND },
  },
  {
    method: 'delete',
    path: '/tasks/{id}/comments/{commentId}',
    tag: 'Comments',
    summary: 'Delete (author, OWNER or admin)',
    responses: { 204: 'Deleted', ...AUTH, 403: 'Not allowed', ...NOT_FOUND },
  },

  // ---- Attachments ----
  {
    method: 'get',
    path: '/tasks/{taskId}/attachments',
    tag: 'Attachments',
    summary: "A task's files",
    responses: { 200: 'Attachments', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'post',
    path: '/tasks/{taskId}/attachments',
    tag: 'Attachments',
    summary: 'Upload one file (max 10 MB; allowed types checked by content; max 20 per task)',
    upload: true,
    responses: {
      201: 'Attachment',
      400: 'No file, or empty',
      ...AUTH,
      ...NOT_FOUND,
      409: 'Archived project or 20 files already',
      413: 'Over 10 MB',
      415: 'Type not allowed, or content does not match the name',
      507: 'The storage limit for all attachments is reached',
    },
  },
  {
    method: 'get',
    path: '/tasks/{taskId}/attachments/{attachmentId}',
    tag: 'Attachments',
    summary: 'Download (always as a file)',
    responses: { 200: 'The file', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'delete',
    path: '/tasks/{taskId}/attachments/{attachmentId}',
    tag: 'Attachments',
    summary: 'Delete (uploader, OWNER or admin)',
    responses: { 204: 'Deleted', ...AUTH, 403: 'Not allowed', ...NOT_FOUND },
  },

  // ---- Teams ----
  { method: 'get', path: '/teams', tag: 'Teams', summary: 'All teams with lead and size', responses: { 200: 'Teams', ...AUTH } },
  {
    method: 'post',
    path: '/teams',
    tag: 'Teams',
    summary: 'Create (admins)',
    body: createTeamSchema,
    responses: { 201: 'Team', ...VALIDATION, ...AUTH, 403: 'Not an admin' },
  },
  { method: 'get', path: '/teams/{id}', tag: 'Teams', summary: 'Team with members', responses: { 200: 'Team', ...AUTH, ...NOT_FOUND } },
  {
    method: 'get',
    path: '/teams/{id}/board',
    tag: 'Teams',
    summary: 'Team Board: each member with status (incl. derived ON_LEAVE) and workload',
    responses: { 200: 'Board', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'patch',
    path: '/teams/{id}',
    tag: 'Teams',
    summary: 'Edit (admins)',
    body: updateTeamSchema,
    responses: { 200: 'Team', ...VALIDATION, ...AUTH, 403: 'Not an admin', ...NOT_FOUND },
  },
  {
    method: 'delete',
    path: '/teams/{id}',
    tag: 'Teams',
    summary: 'Delete (admins)',
    responses: { 204: 'Deleted', ...AUTH, 403: 'Not an admin', ...NOT_FOUND },
  },
  {
    method: 'post',
    path: '/teams/{id}/members',
    tag: 'Teams',
    summary: 'Add a member with designation and manager (admins; no reporting loops)',
    body: addTeamMemberSchema,
    responses: { 201: 'Member', ...VALIDATION, ...AUTH, 403: 'Not an admin', ...NOT_FOUND, 409: 'Already in a team, or a reporting loop' },
  },
  {
    method: 'patch',
    path: '/teams/{id}/members/{userId}',
    tag: 'Teams',
    summary: 'Change designation or manager (admins)',
    body: updateTeamMemberSchema,
    responses: { 200: 'Member', ...VALIDATION, ...AUTH, 403: 'Not an admin', ...NOT_FOUND, 409: 'Reporting loop' },
  },
  {
    method: 'delete',
    path: '/teams/{id}/members/{userId}',
    tag: 'Teams',
    summary: 'Remove a member (admins)',
    responses: { 204: 'Removed', ...AUTH, 403: 'Not an admin', ...NOT_FOUND },
  },
  {
    method: 'get',
    path: '/org-chart',
    tag: 'Teams',
    summary: 'The reporting tree (recursive CTE)',
    responses: { 200: 'Nested tree', ...AUTH },
  },

  // ---- Leave ----
  { method: 'get', path: '/leave-types', tag: 'Leave', summary: 'Leave types and yearly allowances', responses: { 200: 'Types', ...AUTH } },
  {
    method: 'get',
    path: '/leave-requests',
    tag: 'Leave',
    summary: "Your requests (view=mine) or your reports' (view=team)",
    query: listLeaveQuerySchema,
    responses: { 200: 'Paginated requests', ...AUTH },
  },
  {
    method: 'post',
    path: '/leave-requests',
    tag: 'Leave',
    summary: 'Request leave (working days; no overlap; within balance)',
    body: applyLeaveSchema,
    responses: { 201: 'Request', ...VALIDATION, ...AUTH, 409: 'Overlaps, or not enough days' },
  },
  {
    method: 'get',
    path: '/leave-requests/{id}',
    tag: 'Leave',
    summary: 'One request (requester, their manager or an admin)',
    responses: { 200: 'Request', ...AUTH, ...NOT_FOUND },
  },
  {
    method: 'post',
    path: '/leave-requests/{id}/approve',
    tag: 'Leave',
    summary: 'Approve (direct manager or admin, never your own)',
    body: decisionSchema,
    responses: { 200: 'Request', ...AUTH, 403: 'Not their manager', ...NOT_FOUND, 409: 'Already decided' },
  },
  {
    method: 'post',
    path: '/leave-requests/{id}/reject',
    tag: 'Leave',
    summary: 'Reject with an optional note',
    body: decisionSchema,
    responses: { 200: 'Request', ...AUTH, 403: 'Not their manager', ...NOT_FOUND, 409: 'Already decided' },
  },
  {
    method: 'post',
    path: '/leave-requests/{id}/cancel',
    tag: 'Leave',
    summary: 'Cancel your pending request, or leave that has not started (days refunded)',
    responses: { 200: 'Request', ...AUTH, ...NOT_FOUND, 409: 'Already started or decided' },
  },
  {
    method: 'get',
    path: '/leave-balances',
    tag: 'Leave',
    summary: 'Total, used, pending and available days per type',
    query: balancesQuerySchema,
    responses: { 200: 'Balances', ...AUTH, ...NOT_FOUND },
  },

  // ---- Dashboard, activity, notifications ----
  {
    method: 'get',
    path: '/dashboard',
    tag: 'Dashboard',
    summary: 'Home page numbers, overdue tasks, who is out this week',
    responses: { 200: 'Dashboard', ...AUTH },
  },
  {
    method: 'get',
    path: '/activity',
    tag: 'Activity',
    summary: 'Recent changes in your projects (admins: all)',
    query: pageQuery,
    responses: { 200: 'Paginated entries', ...AUTH },
  },
  {
    method: 'get',
    path: '/notifications',
    tag: 'Notifications',
    summary: 'Your notifications with the unread count',
    query: notificationsQuery,
    responses: { 200: 'Paginated notifications', ...AUTH },
  },
  {
    method: 'post',
    path: '/notifications/read-all',
    tag: 'Notifications',
    summary: 'Mark all as read',
    responses: { 200: '{ updated }', ...AUTH },
  },
  {
    method: 'post',
    path: '/notifications/{id}/read',
    tag: 'Notifications',
    summary: 'Mark one of yours as read',
    responses: { 204: 'Done', ...AUTH, ...NOT_FOUND },
  },

  // ---- Admin ----
  {
    method: 'get',
    path: '/admin/jobs',
    tag: 'Admin',
    summary: 'Background job schedules, counts and latest runs (admins)',
    responses: { 200: 'Overview', ...AUTH, 403: 'Not an admin', 503: 'Redis not configured' },
  },
  {
    method: 'post',
    path: '/admin/jobs/{name}/run',
    tag: 'Admin',
    summary: 'Queue a job now: overdue-alerts, daily-digest, leave-balance-reset ({ year? }), attachment-cleanup',
    body: runBody,
    responses: { 202: 'Queued', ...VALIDATION, ...AUTH, 403: 'Not an admin', 404: 'Unknown job', 503: 'Redis not configured' },
  },
];

// zod -> JSON Schema (OpenAPI 3.1 uses JSON Schema 2020-12 directly).
// io: 'input' = what the CLIENT sends (before defaults and transforms).
function jsonSchema(schema: z.ZodType): Record<string, unknown> {
  const { $schema: _, ...rest } = z.toJSONSchema(schema, { io: 'input', unrepresentable: 'any' });
  return rest;
}

const SECURITY: Record<Auth, object[]> = { bearer: [{ bearerAuth: [] }], refreshCookie: [{ refreshCookie: [] }], none: [] };

function toOperation(op: Operation) {
  const pathParams = [...op.path.matchAll(/\{(\w+)\}/g)].map(([, name]) => ({
    name,
    in: 'path',
    required: true,
    schema: name === 'name' ? { type: 'string' } : { type: 'integer', minimum: 1 },
  }));
  const query = op.query ? jsonSchema(op.query) : null;
  const queryParams = Object.entries((query?.properties ?? {}) as Record<string, object>).map(([name, schema]) => ({
    name,
    in: 'query',
    required: ((query?.required as string[] | undefined) ?? []).includes(name) && !('default' in schema),
    schema,
  }));
  const responses = Object.fromEntries(
    Object.entries(op.responses).map(([status, description]) => [
      status,
      Number(status) >= 400
        ? { description, content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } }
        : { description },
    ]),
  );
  return {
    tags: [op.tag],
    summary: op.summary,
    ...(op.description && { description: op.description }),
    security: SECURITY[op.auth ?? 'bearer'],
    parameters: [...pathParams, ...queryParams],
    ...(op.body && { requestBody: { required: true, content: { 'application/json': { schema: jsonSchema(op.body) } } } }),
    ...(op.upload && {
      requestBody: {
        required: true,
        content: {
          'multipart/form-data': {
            schema: { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary' } } },
          },
        },
      },
    }),
    responses,
  };
}

export function buildOpenApiDocument() {
  const paths: Record<string, Record<string, unknown>> = {};
  for (const op of operations) (paths[op.path] ??= {})[op.method] = toOperation(op);
  return {
    openapi: '3.1.0',
    info: {
      title: 'TeamFlow API',
      version: '1.0.0',
      description:
        'Projects, kanban tasks, teams and leave management.\n\n' +
        '**Authentication:** POST /auth/login returns an access token (15 min); click **Authorize** and paste it. ' +
        'The refresh token travels only in an httpOnly cookie.\n\n' +
        '**Errors** always look like `{ "error": { "code", "message", "details?" } }`. A resource you are not allowed to see answers 404, like one that does not exist.\n\n' +
        '**Live updates** (Socket.IO at /socket.io/) and the background worker are described in the README.',
    },
    servers: [{ url: '/api/v1' }],
    tags: [...new Set(operations.map((o) => o.tag))].map((name) => ({ name })),
    components: {
      securitySchemes: {
        bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        refreshCookie: { type: 'apiKey', in: 'cookie', name: 'refresh_token' },
      },
      schemas: {
        Error: {
          type: 'object',
          required: ['error'],
          properties: {
            error: {
              type: 'object',
              required: ['code', 'message'],
              properties: { code: { type: 'string', examples: ['NOT_FOUND'] }, message: { type: 'string' }, details: {} },
            },
          },
        },
      },
    },
    paths,
  };
}
