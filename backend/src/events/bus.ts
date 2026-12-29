import { logger } from '../lib/logger';

// A tiny in-process EVENT BUS.
//
// Services PUBLISH what happened ("task assigned") AFTER their transaction has
// committed; other parts of the app SUBSCRIBE (notifications in Step 18, live
// updates in Step 19). The task service doesn't need to know who listens:
// adding a new reaction to an event means adding a subscriber, not editing
// every service. This is the "observer" / publish-subscribe pattern.
//
// Delivery: publish() runs every subscriber and WAITS for them, so the HTTP
// response is sent after notifications exist (simple, and deterministic in
// tests). A failing subscriber is logged but never fails the request: the
// change itself is already saved.
//
// (The activity log does NOT use the bus: it is written inside the same
// transaction as the change, so history can never disagree with the data.)

export interface DomainEvents {
  'task.assigned': { actorId: number; assigneeId: number; task: { id: number; title: string; projectId: number } };
  'comment.added': {
    actorId: number;
    comment: { id: number; body: string };
    task: { id: number; title: string; projectId: number; assigneeId: number | null; reporterId: number };
  };
  'leave.requested': {
    actorId: number; // the requester
    managerId: number | null;
    request: { id: number; leaveType: string; startDate: Date; endDate: Date; days: number };
  };
  'leave.decided': {
    actorId: number; // who decided
    userId: number; // the requester
    request: { id: number; leaveType: string; startDate: Date; endDate: Date; status: 'APPROVED' | 'REJECTED'; note: string | null };
  };
  // Something on a project's board changed (a task, a comment, the project
  // itself or its members). Live updates (Step 19) tell everyone looking at
  // that board to refresh it. It carries ids only, never content: each
  // browser re-fetches through the normal API, which checks permissions.
  'project.changed': {
    actorId: number;
    projectId: number;
    taskId: number | null;
    kind: ProjectChangeKind;
    memberId?: number; // member.* kinds: whose membership changed
  };
  // These users' notification lists changed (new ones, or marked as read)
  'notifications.changed': { userIds: number[] };
}

export type ProjectChangeKind =
  | 'task.created'
  | 'task.updated'
  | 'task.moved'
  | 'task.deleted'
  | 'comment.added'
  | 'comment.updated'
  | 'comment.deleted'
  | 'attachment.added'
  | 'attachment.deleted'
  | 'project.updated'
  | 'member.added'
  | 'member.updated'
  | 'member.removed';

type EventName = keyof DomainEvents;
type Handler<K extends EventName> = (payload: DomainEvents[K]) => Promise<void> | void;

const handlers: { [K in EventName]?: Handler<K>[] } = {};

export function subscribe<K extends EventName>(name: K, handler: Handler<K>): () => void {
  const list = (handlers[name] ??= []) as Handler<K>[];
  list.push(handler);
  return () => list.splice(list.indexOf(handler), 1); // unsubscribe (used by tests)
}

export async function publish<K extends EventName>(name: K, payload: DomainEvents[K]): Promise<void> {
  const list = (handlers[name] ?? []) as Handler<K>[];
  // `async (handler) => ...` turns a subscriber that THROWS right away (not
  // just one returning a rejected promise) into a rejection too. Without it, a
  // synchronous throw escaped before allSettled could catch it -> HTTP 500
  // (found by the "subscriber crashes" test).
  const results = await Promise.allSettled(list.map(async (handler) => handler(payload)));
  for (const result of results) {
    if (result.status === 'rejected') logger.error({ err: result.reason, event: name }, 'Event subscriber failed');
  }
}
