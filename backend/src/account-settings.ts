import { Router, type NextFunction, type Request, type Response } from 'express';
import { grantsFor, parseCookie, readSession, resetPassword, SESSION_COOKIE } from './auth.js';
import { getDb } from './db.js';
import { verifyPasswordAsync } from './pw.js';
import { limitedPasswordCheck, SignInBusyError } from './login-limits.js';
import { distribution } from '../../shared/distribution.js';
import { internetFetch } from './internet-fetch.js';
import { publicUser } from './people.js';

function fields(body: unknown, allowed: string[]): body is Record<string, unknown> {
  return !!body && typeof body === 'object' && !Array.isArray(body)
    && Object.keys(body).every(key => allowed.includes(key));
}

// This account is verified by the station's local database. Neither editing a
// profile nor changing its password requires a cloud login or internet access.
export async function changeAccountPassword(req: Request, res: Response) {
  const user = readSession(req);
  if (!user) return res.status(401).json({ error: 'Sign in to change your password.' });
  // The older route accepts its password field only with current-password
  // verification; it must not remain a bypass around the Settings flow.
  const legacy = req.path === '/auth/password';
  if (!fields(req.body, legacy ? ['currentPassword', 'newPassword', 'password'] : ['currentPassword', 'newPassword'])) {
    return res.status(400).json({ error: 'Provide your current password and a new password.' });
  }
  if (req.body.newPassword !== undefined && req.body.password !== undefined) {
    return res.status(400).json({ error: 'Provide one new password.' });
  }
  const current = req.body.currentPassword, next = req.body.newPassword ?? (legacy ? req.body.password : undefined);
  if (typeof current !== 'string' || !current || current.length > 1024 || typeof next !== 'string' || next.length < 8 || next.length > 1024) {
    return res.status(400).json({ error: 'Enter your current password and a new password of 8–1024 characters.' });
  }
  const credentials = getDb().prepare('SELECT pw_hash, pw_salt FROM users WHERE id = ?').get(user.id) as { pw_hash: string; pw_salt: string };
  try {
    if (!await limitedPasswordCheck(user.username, req.ip ?? '', () => verifyPasswordAsync(current, { hash: credentials.pw_hash, salt: credentials.pw_salt })))
      return res.status(400).json({ error: 'Your current password is incorrect.' });
  } catch (error) {
    if (!(error instanceof SignInBusyError)) throw error;
    return res.status(429).set('Retry-After', '5').json({ error: error.message });
  }
  if (current === next) return res.status(400).json({ error: 'Choose a different new password.' });
  if (process.env.LUMEN_DISTRIBUTION === '1') {
    if (next.length > 256) return res.status(400).json({ error: 'Use a password of 8–256 characters.' });
    try {
      const headers = { apikey: distribution.publishableKey, 'Content-Type': 'application/json' };
      const signed = await internetFetch(`${distribution.url}/auth/v1/token?grant_type=password`, { method: 'POST', headers, body: JSON.stringify({ email: user.username, password: current }), signal: AbortSignal.timeout(6000) });
      const auth = await signed.json() as { access_token?: string; user?: { email?: string } };
      if (!signed.ok || !auth.access_token || auth.user?.email !== user.username) return res.status(400).json({ error: 'Your online password could not be verified. Sign in online again and retry.' });
      const updated = await internetFetch(`${distribution.url}/auth/v1/user`, { method: 'PUT', headers: { ...headers, Authorization: `Bearer ${auth.access_token}` }, body: JSON.stringify({ password: next }), signal: AbortSignal.timeout(6000) });
      if (!updated.ok) return res.status(400).json({ error: 'Could not update your online password. Choose a different password and try again.' });
    } catch { return res.status(503).json({ error: 'Connect to the internet to change your account password. Your current local password still works.' }); }
  }
  await resetPassword(user.id, next, parseCookie(req.headers.cookie, SESSION_COOKIE));
  return res.json({ ok: true });
}

/** `changed` hears of a new name before the answer goes out. */
export function createAccountSettingsRouter(changed: () => unknown = () => {}) {
  const router = Router();
  const rename = async (req: Request, res: Response) => {
    const user = readSession(req);
    if (!user) return res.status(401).json({ error: 'Sign in to edit your profile.' });
    if (!fields(req.body, ['displayName']) || typeof req.body.displayName !== 'string') {
      return res.status(400).json({ error: 'Only your display name can be changed here.' });
    }
    const displayName = req.body.displayName.trim();
    if (!displayName || displayName.length > 60 || /[\u0000-\u001f\u007f]/u.test(displayName)) {
      return res.status(400).json({ error: 'Use a display name of 1–60 characters without line breaks.' });
    }
    getDb().prepare('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, user.id);
    const updated = { ...user, displayName };
    await changed();
    return res.json({ user: publicUser(updated), grants: grantsFor(updated) });
  };
  router.patch('/settings/account', (req: Request, res: Response, next: NextFunction) => { void rename(req, res).catch(next); });
  router.post('/settings/account/password', (req: Request, res: Response, next: NextFunction) => { void changeAccountPassword(req, res).catch(next); });
  return router;
}
