import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import { z } from 'zod';
import { cleanRemoteName, REMOTE_AREAS, REMOTE_LIMITS, remoteAreasOf } from '../../../shared/remote-control.js';
import type { RemoteArea, RemoteKeep, RemoteLinkChange, RemoteLinkInput } from '../../../shared/remote-control.js';
import { requireSession, userCan, type SessionUser } from '../auth.js';
import { ProductionError } from '../production-store.js';
import { remoteAddress } from './codes.js';

const input = z.object({
  name: z.string().transform(name => cleanRemoteName(name)).refine(Boolean, 'Give this link a name.'),
  areas: z.union([z.literal('all'), z.array(z.enum(REMOTE_AREAS as [RemoteArea, ...RemoteArea[]])).transform(areas => remoteAreasOf(areas))]),
  who: z.enum(['link', 'people']),
  people: z.array(z.string()).max(REMOTE_LIMITS.people, `A link can have ${REMOTE_LIMITS.people} people.`).transform((typed, context) => {
    const addresses = typed.map(remoteAddress), wrong = addresses.findIndex(address => !address);
    if (wrong >= 0) context.addIssue({ code: 'custom', path: [wrong], message: 'Check the email addresses. One of them isn’t complete.' });
    return [...new Set(addresses as string[])];
  }),
  ask: z.boolean(), until: z.enum(['today', 'week', 'off']),
}).strict();
const phones = z.enum(['keep', 'remove']).optional();
const change = input.partial().extend({ on: z.boolean().optional(), phones, quiet: z.literal(false).optional() });
const replace = z.object({ phones }).strict(), answer = z.object({ allow: z.boolean() }).strict();

/** What the operator can do. Each is done, and saved, when it resolves. */
export interface Operator {
  view(): Promise<unknown>;
  create(input: RemoteLinkInput, userId: string): Promise<void>;
  change(id: string, change: RemoteLinkChange, userId: string): Promise<void>;
  replace(id: string, phones?: RemoteKeep): Promise<void>;
  delete(id: string): Promise<void>;
  removePhone(id: string, phone: string): Promise<void>;
  answer(request: string, allow: boolean): Promise<void>;
  check(): Promise<void>;
  newKey(): Promise<void>;
  setUpLocal(): Promise<void>;
  certificate(): Promise<Buffer | null>;
}

/** /remote-links, for signed-in people who may run the whole station. */
export function remoteLinkRoutes(operator: Operator): Router {
  const router = express.Router();
  const userOf = (req: object) => (req as { user?: SessionUser }).user!, part = (req: Request, name: string) => String(req.params[name]);
  const route = (run: (req: Request, user: SessionUser) => Promise<void>) => (req: Request, res: Response, next: NextFunction) => {
    void (async () => { await run(req, userOf(req)); res.json(await operator.view()); })().catch(next);
  };
  router.use('/remote-links', (_req, res, next) => { res.set('Cache-Control', 'private, no-store'); next(); }, requireSession, (req, res, next) => {
    if (userCan(userOf(req), '*', 'author')) next(); else res.status(403).json({ error: 'Only people who may change every channel can share the remote.' });
  });
  router.get('/remote-links', route(async () => {}));
  router.post('/remote-links', route((req, user) => operator.create(input.parse(req.body), user.id)));
  router.post('/remote-links/check', route(() => operator.check()));
  router.post('/remote-links/new-key', route(() => operator.newKey()));
  router.post('/remote-links/local', route(() => operator.setUpLocal()));
  router.get('/remote-links/local/certificate', (_req, res, next) => {
    void operator.certificate().then(certificate => {
      if (!certificate) throw new ProductionError(404, 'Set up this computer’s own address first.');
      res.set({ 'Content-Type': 'application/x-x509-ca-cert', 'Content-Disposition': 'attachment; filename="Lumen phone access.crt"' }).send(certificate);
    }).catch(next);
  });
  router.post('/remote-links/requests/:request', route(req => operator.answer(part(req, 'request'), answer.parse(req.body).allow)));
  router.patch('/remote-links/:id', route((req, user) => operator.change(part(req, 'id'), change.parse(req.body), user.id)));
  router.post('/remote-links/:id/replace', route(req => operator.replace(part(req, 'id'), replace.parse(req.body ?? {}).phones)));
  router.delete('/remote-links/:id', route(req => operator.delete(part(req, 'id'))));
  router.delete('/remote-links/:id/phones/:phone', route(req => operator.removePhone(part(req, 'id'), part(req, 'phone'))));
  router.use('/remote-links', (error: Error, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(error); return; }
    if (error instanceof ProductionError) { res.status(error.status).json({ error: error.message }); return; }
    // Our own words come with these two. The others are for whoever builds a page.
    if (error instanceof z.ZodError) { res.status(422).json({ error: error.issues.find(({ code }) => code === 'custom' || code === 'too_big')?.message ?? 'Check the settings of this link, then try again.' }); return; }
    console.error('[remote] The links:', error);
    res.status(500).json({ error: 'That didn’t work. Please try again.' });
  });
  return router;
}
