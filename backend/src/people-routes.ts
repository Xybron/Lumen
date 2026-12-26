import express, { Router, type NextFunction, type Request, type Response } from 'express';
import { grantsFor, listUsers, requireSession, type SessionUser } from './auth.js';
import { avatarOf, normalizePhoto, PhotoError, photoOf, publicUser, setPhoto } from './people.js';

const TYPES = ['image/png', 'image/jpeg', 'image/webp'];
const userOf = (req: Request) => (req as Request & { user: SessionUser }).user;

/** Everyone's picture, and changing your own. `changed` hears of a new photo before the answer goes out. */
export function createPeopleRouter(changed: () => unknown = () => {}): Router {
  const router = Router();
  const asyncRoute = (run: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { void run(req, res).catch(next); };
  const answer = async (req: Request, res: Response) => { const user = userOf(req); await changed(); return res.json({ user: publicUser(user), grants: grantsFor(user) }); };

  router.get('/people', requireSession, (_req, res) => {
    res.set('Cache-Control', 'private, no-store').json({ people: listUsers().map(user => ({ id: user.id, displayName: user.displayName, avatar: avatarOf(user) })) });
  });
  router.get('/people/:id/photo/:version', requireSession, (req, res) => {
    const photo = photoOf(String(req.params.id));
    if (!photo) return res.status(404).end();
    // An address belongs to one photo, so a browser may keep it for good.
    res.set('Cache-Control', req.params.version === photo.version ? 'private, max-age=31536000, immutable' : 'private, no-store');
    return res.type('webp').send(photo.image);
  });
  router.put('/settings/account/photo', requireSession, express.raw({ type: TYPES, limit: '10mb', inflate: false }), asyncRoute(async (req, res) => {
    if (!Buffer.isBuffer(req.body) || !req.body.length) return res.status(415).json({ error: 'Choose a PNG, JPG or WebP photo.' });
    try { setPhoto(userOf(req).id, await normalizePhoto(req.body)); }
    catch (error) { if (error instanceof PhotoError) return res.status(400).json({ error: error.message }); throw error; }
    return answer(req, res);
  }));
  router.delete('/settings/account/photo', requireSession, asyncRoute(async (req, res) => { setPhoto(userOf(req).id, null); return answer(req, res); }));
  return router;
}
