import type { Server as HttpServer } from 'node:http';
import { createAdapter } from '@socket.io/redis-adapter';
import { Redis } from 'ioredis';
import { Server } from 'socket.io';
import { sharedEnv } from '../config/shared-env';
import { prisma } from '../db/prisma';
import { type ProjectChangeKind, subscribe } from '../events/bus';
import { logger } from '../lib/logger';
import { verifyAccessToken } from '../modules/auth/tokens';
import { assertProjectPermission } from '../modules/projects/project.permissions';
import { projectRoom, userRoom } from './rooms';

// LIVE UPDATES with Socket.IO.
//
// HTTP is "ask and get an answer": the browser only learns about a change when
// it asks again. A WebSocket is a connection that STAYS OPEN, so the server can
// push a message the moment something happens. Socket.IO adds the useful parts
// on top of raw WebSockets: automatic reconnection, a fallback for networks
// that block WebSockets (long polling), named events, and ROOMS.
//
// ROOMS are named groups of connections; the server sends to a room and every
// connection in it receives the message:
//   user:<id>     every open tab of one person (joined automatically)
//   project:<id>  everyone looking at that project's board (joined on request,
//                 after the same permission check as GET /projects/:id)
//
// The messages carry IDS ONLY ("task 12 in project 3 was moved"), never task
// data. The browser re-fetches through the normal API, which checks
// permissions again, so a socket can never leak data the REST API would refuse.
//
// REDIS ADAPTER (when REDIS_URL is set): room messages go through Redis
// pub/sub, so they reach sockets connected to ANY process: the background
// worker's notifications (it emits into Redis, see worker.ts), and other API
// instances if we ever run several. Without Redis, rooms work within this
// process only (tests that don't need more, a single local server).

export interface ProjectChangedEvent {
  projectId: number;
  taskId: number | null;
  kind: ProjectChangeKind;
  actorId: number;
}

type JoinResult = { ok: true } | { ok: false; error: 'BAD_REQUEST' | 'NOT_FOUND' };

export interface ServerToClientEvents {
  'project:changed': (event: ProjectChangedEvent) => void;
  'notifications:changed': () => void;
}

export interface ClientToServerEvents {
  'project:join': (projectId: number, ack: (result: JoinResult) => void) => void;
  'project:leave': (projectId: number) => void;
}

interface SocketData {
  userId: number;
  tokenExpiresAt: number; // ms since epoch
}

// setTimeout can't wait longer than ~24.8 days (a 32-bit number of ms)
const MAX_TIMER_MS = 2 ** 31 - 1;

// The error a client sees in its "connect_error" handler: err.message + err.data.code
function connectionError(code: 'UNAUTHORIZED' | 'INVALID_ACCESS_TOKEN', message: string) {
  return Object.assign(new Error(message), { data: { code } });
}

// Who is connecting? Throws a connectionError to refuse.
async function checkHandshake(token: unknown): Promise<SocketData> {
  if (typeof token !== 'string') throw connectionError('UNAUTHORIZED', 'Missing access token');
  let payload;
  try {
    payload = verifyAccessToken(token);
  } catch {
    // The client reacts to this code by refreshing its token and reconnecting
    throw connectionError('INVALID_ACCESS_TOKEN', 'Invalid or expired access token');
  }
  const user = await prisma.user.findUnique({ where: { id: payload.sub }, select: { id: true } });
  if (!user) throw connectionError('UNAUTHORIZED', 'User no longer exists');
  return { userId: user.id, tokenExpiresAt: payload.exp * 1000 };
}

const isId = (value: unknown): value is number => Number.isInteger(value) && (value as number) > 0;

// forwardBusEvents: false lets a test act as an API instance that DIDN'T
// produce the event, so it can only learn about it through Redis.
export function attachRealtime(httpServer: HttpServer, { forwardBusEvents = true } = {}) {
  const io = new Server<ClientToServerEvents, ServerToClientEvents, Record<string, never>, SocketData>(httpServer, {
    serveClient: false, // the frontend bundles its own client library
    // Clients only ever send tiny messages ({ projectId }). The default limit
    // is 1 MB; a small one stops anyone from pushing big payloads at us.
    maxHttpBufferSize: 10_000,
  });

  // Two connections: a Redis connection that SUBSCRIBES can't send other commands
  const redis = sharedEnv.REDIS_URL ? { pub: new Redis(sharedEnv.REDIS_URL), sub: new Redis(sharedEnv.REDIS_URL) } : null;
  if (redis) io.adapter(createAdapter(redis.pub, redis.sub));
  // Resolves once this server really receives messages from Redis: the adapter
  // subscribes in the background, and Redis answers one connection's commands
  // in order, so when this extra subscription is confirmed, the adapter's are
  // too. (Nobody has to wait for it: a browser fetches fresh data whenever it
  // connects, so a message missed during start-up is harmless.)
  const ready: Promise<unknown> = redis ? redis.sub.subscribe('teamflow:ready') : Promise.resolve();
  ready.catch((err: unknown) => logger.error({ err }, 'Live updates: could not subscribe to Redis'));

  // AUTHENTICATION, once per connection (the "handshake"), like the
  // `authenticate` middleware does for every HTTP request.
  // The access token comes in the handshake's `auth` field, NOT in a cookie.
  // That also rules out "cross-site WebSocket hijacking": WebSockets ignore
  // CORS, so if we trusted cookies, any website could open a socket with the
  // visitor's cookies attached. A token it can't read gives it nothing.
  //
  // Socket.IO does not catch errors from an ASYNC middleware: a rejected
  // promise would leave the connection hanging. So the middleware itself is a
  // normal function, and EVERY outcome of the async check, including an
  // unexpected error like "database down", is handed to next().
  io.use((socket, next) => {
    checkHandshake(socket.handshake.auth?.token).then(
      (data) => {
        Object.assign(socket.data, data);
        next();
      },
      (err: Error & { data?: unknown }) => {
        if (err.data) return next(err); // a refusal we chose (bad token, deleted user)
        logger.error({ err }, 'Live updates: handshake check failed');
        next(new Error('Server error'));
      },
    );
  });

  io.on('connection', (socket) => {
    const { userId, tokenExpiresAt } = socket.data;
    void socket.join(userRoom(userId));

    // A REST request with an expired token is refused; an open socket would
    // otherwise keep listening forever. So the server hangs up when the token
    // expires, and the client reconnects with a fresh one. After logout, the
    // person keeps live updates at most until then, the same as an access token.
    const expiry = setTimeout(() => socket.disconnect(true), Math.min(Math.max(tokenExpiresAt - Date.now(), 0), MAX_TIMER_MS));
    socket.on('disconnect', () => clearTimeout(expiry));

    // "I opened project 3's board": allowed only if GET /projects/3 would be.
    // The role is read fresh from the database, like the HTTP middleware does.
    socket.on('project:join', async (projectId, ack) => {
      if (typeof ack !== 'function') return; // a client must ask for the result
      if (!isId(projectId)) return ack({ ok: false, error: 'BAD_REQUEST' });
      try {
        const user = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { id: true, role: true } });
        await assertProjectPermission(user, projectId, 'project:view');
        await socket.join(projectRoom(projectId));
        ack({ ok: true });
      } catch {
        // missing project, not a member, or deleted user: the same answer
        ack({ ok: false, error: 'NOT_FOUND' });
      }
    });

    socket.on('project:leave', (projectId) => {
      if (isId(projectId)) void socket.leave(projectRoom(projectId));
    });
  });

  // Turn domain events (from the event bus) into socket messages
  const unsubscribe = !forwardBusEvents
    ? []
    : [
        subscribe('project.changed', ({ actorId, projectId, taskId, kind, memberId }) => {
          io.to(projectRoom(projectId)).emit('project:changed', { projectId, taskId, kind, actorId });
          // A removed member gets this last message (their board then finds out it
          // has no access any more) and is taken out of the room.
          if (kind === 'member.removed' && memberId) {
            // HERE first, at once (`local`). With the Redis adapter the general
            // call below only PUBLISHES a request, even for our own sockets, so
            // the person could still hear the next change until it came back.
            io.local.in(userRoom(memberId)).socketsLeave(projectRoom(projectId));
            // ...and on every other API instance, through Redis
            if (redis) io.in(userRoom(memberId)).socketsLeave(projectRoom(projectId));
          }
        }),
        subscribe('notifications.changed', ({ userIds }) => {
          if (userIds.length) io.to(userIds.map(userRoom)).emit('notifications:changed');
        }),
      ];

  logger.info('Live updates (Socket.IO) ready');

  return {
    io,
    ready,
    // Disconnects every client and closes the HTTP server too. Needed for a
    // graceful shutdown: server.close() alone waits for open connections, and
    // a WebSocket stays open until someone closes it.
    close: () =>
      new Promise<void>((resolve) => {
        unsubscribe.forEach((stop) => stop());
        void io.close(() => resolve());
      }).then(async () => {
        if (redis) await Promise.all([redis.pub.quit(), redis.sub.quit()]);
      }),
  };
}
