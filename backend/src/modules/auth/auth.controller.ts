import type { CookieOptions, Request, Response } from 'express';
import { env } from '../../config/env';
import * as authService from './auth.service';

// The CONTROLLER layer translates HTTP <-> service calls: read the request,
// call the service, shape the response, set cookies. No business logic here.

const REFRESH_COOKIE = 'refresh_token';

const refreshCookieOptions: CookieOptions = {
  httpOnly: true, // JavaScript in the browser CANNOT read it (protects against XSS)
  secure: env.COOKIE_SECURE, // only sent over HTTPS (enabled in real deployments)
  sameSite: 'strict', // never sent with requests started by OTHER sites (blocks CSRF)
  path: '/api/v1/auth', // only sent to auth endpoints, not with every API call
  maxAge: env.REFRESH_TOKEN_TTL_DAYS * 24 * 60 * 60 * 1000,
};

function setRefreshCookie(res: Response, token: string) {
  res.cookie(REFRESH_COOKIE, token, refreshCookieOptions);
}

export async function register(req: Request, res: Response) {
  const { user, accessToken, refreshToken } = await authService.register(req.body);
  setRefreshCookie(res, refreshToken);
  res.status(201).json({ user, accessToken }); // 201 Created
}

export async function login(req: Request, res: Response) {
  const { user, accessToken, refreshToken } = await authService.login(req.body);
  setRefreshCookie(res, refreshToken);
  res.json({ user, accessToken });
}

export async function refresh(req: Request, res: Response) {
  try {
    const { accessToken, refreshToken } = await authService.refresh(req.cookies?.[REFRESH_COOKIE]);
    setRefreshCookie(res, refreshToken);
    res.json({ accessToken });
  } catch (err) {
    // Refresh failed: remove the useless cookie so the browser stops sending it
    res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions, maxAge: undefined });
    throw err;
  }
}

export async function logout(req: Request, res: Response) {
  await authService.logout(req.cookies?.[REFRESH_COOKIE]);
  res.clearCookie(REFRESH_COOKIE, { ...refreshCookieOptions, maxAge: undefined });
  res.status(204).end(); // 204 No Content: success, nothing to return
}

export async function me(req: Request, res: Response) {
  const user = await authService.getCurrentUser(req.user!.id);
  res.json({ user });
}
