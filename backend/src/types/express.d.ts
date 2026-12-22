import type { AuthUser } from '../middleware/authenticate';

// "Declaration merging": we ADD a `user` property to Express' Request type,
// so TypeScript knows about req.user after the authenticate middleware runs.
declare global {
  namespace Express {
    interface Request {
      user?: AuthUser;
    }
  }
}

export {};
