// Fields that are safe to send to the client. passwordHash is NEVER included.
// Shared by every query that returns users (auth and users modules), so a new
// endpoint can't accidentally leak the hash by forgetting a `select`.
export const publicUserFields = {
  id: true,
  name: true,
  email: true,
  role: true,
  avatarUrl: true,
  status: true,
  createdAt: true,
} as const;
