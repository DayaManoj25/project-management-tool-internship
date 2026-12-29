// Room names, shared by the API server (realtime.ts) and the background
// worker (worker.ts), which emits to the same rooms through Redis.
// Kept in their own file with no imports, so the worker doesn't load the
// Socket.IO server or the token code.
export const userRoom = (userId: number) => `user:${userId}`;
export const projectRoom = (projectId: number) => `project:${projectId}`;
