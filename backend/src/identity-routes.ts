import { Router, type NextFunction, type Request, type Response } from 'express';
import { changeAccountPassword } from './account-settings.js';
import { limitedPasswordCheck, SignInBusyError } from './login-limits.js';
import { hashPasswordAsync } from './pw.js';
import { publicUser } from './people.js';
import {
  signIn,
  logout,
  readSession,
  grantsFor,
  parseCookie,
  insertUser,
  setGrant,
  listUsers,
  resetPassword,
  requireAdmin,
  SESSION_COOKIE,
  SESSION_TTL_MS,
} from './auth.js';

// Identity endpoints. Mounted under /api alongside the content router.
export const identityRouter = Router();
const asyncRoute = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
identityRouter.use('/users', (_req, res, next) => {
  if (process.env.LUMEN_DISTRIBUTION === '1') return res.status(403).json({ error: 'This workspace uses one account. Remote devices pair without another account.' });
  next();
});

identityRouter.post('/auth/login', asyncRoute(async (req, res) => {
  const { username, password } = (req.body ?? {}) as { username?: unknown; password?: unknown };
  if (typeof username !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'bad request' });
  }
  let result: Awaited<ReturnType<typeof signIn>>;
  try { result = await limitedPasswordCheck(username, req.ip ?? '', () => signIn(username, password)); }
  catch (error) {
    if (!(error instanceof SignInBusyError)) throw error;
    return res.status(429).set('Retry-After', '5').json({ error: error.message });
  }
  if (!result) return res.status(401).json({ error: 'invalid credentials' });
  res.cookie(SESSION_COOKIE, result.sessionId, {
    httpOnly: true,
    sameSite: 'strict',
    // The station itself speaks plain HTTP; a page on HTTPS came through a proxy.
    secure: !!req.headers.origin?.startsWith('https://'),
    maxAge: SESSION_TTL_MS,
    path: '/',
  });
  res.json({ user: publicUser(result.user), grants: grantsFor(result.user) });
}));

identityRouter.post('/auth/logout', (req, res) => {
  const sid = parseCookie(req.headers.cookie, SESSION_COOKIE);
  if (sid) logout(sid);
  res.clearCookie(SESSION_COOKIE, { path: '/' });
  res.json({ ok: true });
});

identityRouter.get('/auth/me', (req, res) => {
  const user = readSession(req);
  if (!user) return res.status(401).json({ error: 'unauthenticated' });
  res.json({ user: publicUser(user), grants: grantsFor(user) });
});

// ── User management (admin only) ─────────────────────────────────────────────
identityRouter.get('/users', requireAdmin, (_req, res) => {
  res.json({ users: listUsers() });
});

identityRouter.post('/users', requireAdmin, asyncRoute(async (req, res) => {
  const { username, displayName, password, isAdmin } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof username !== 'string' || typeof password !== 'string' || username.length < 2 || password.length < 4) {
    return res.status(400).json({ error: 'username (≥2) and password (≥4) required' });
  }
  const user = insertUser(
    username,
    typeof displayName === 'string' && displayName ? displayName : username,
    await hashPasswordAsync(password),
    isAdmin === true,
  );
  if (!user) return res.status(409).json({ error: 'username taken' });
  res.json({ user });
}));

// Change your own password (any signed-in user).
identityRouter.post('/auth/password', asyncRoute(changeAccountPassword));

// Admin: reset any user's password. Whoever was signed in with the old one is
// signed out; an administrator resetting their own stays signed in here.
identityRouter.post('/users/:id/password', requireAdmin, asyncRoute(async (req, res) => {
  const { password } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof password !== 'string' || password.length < 4) {
    return res.status(400).json({ error: 'password (≥4) required' });
  }
  if (!await resetPassword(String(req.params.id), password, parseCookie(req.headers.cookie, SESSION_COOKIE))) return res.status(404).json({ error: 'user not found' });
  res.json({ ok: true });
}));

identityRouter.post('/users/:id/grants', requireAdmin, (req, res) => {
  const { channelId, role } = (req.body ?? {}) as Record<string, unknown>;
  if (typeof channelId !== 'string' || (role !== 'owner' && role !== 'author' && role !== 'viewer')) {
    return res.status(400).json({ error: 'channelId and role (owner|author|viewer) required' });
  }
  setGrant(String(req.params.id), channelId, role);
  res.json({ ok: true });
});
