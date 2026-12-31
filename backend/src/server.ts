import express, { type NextFunction, type Request, type Response } from 'express';
import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Duplex } from 'node:stream';
import { router } from './routes.js';
import { userFromCookieHeader } from './auth.js';
import { identityRouter } from './identity-routes.js';
import { createWorkspaceSettingsRouter, workspaceSettings } from './workspace-settings.js';
import { createWorkspaceBrandRouter, WorkspaceBranding } from './workspace-brand.js';
import { createAccountSettingsRouter } from './account-settings.js';
import { createPeopleRouter } from './people-routes.js';
import { IdentitySync } from './identity-sync.js';
import { createMediaRouter } from './media-routes.js';
import { mediaHeaders } from './media-headers.js';
import { createMediaDeleteRouter } from './media-delete-routes.js';
import { initDb } from './db.js';
import { attachWebSocket } from './ws.js';
import { agentAuthorized, attachAgentSocket, createAgentRouter } from './agent-ws.js';
import { configuredHosts, createRequestGuard } from './request-guard.js';
import { startVpsBridge } from './vps-bridge.js';
import { startMediaStatusPoller } from './media-engine.js';
import { createProduction } from './production.js';
import { createWorkflows } from './workflows.js';
import { createTimers } from './timers.js';
import { createWorship } from './worship.js';
import { AuthoringAssist, createAuthoringRouter } from './authoring-assist.js';
import { createNotes } from './notes.js';
import { SharedListeningHub } from './shared-listening.js';
import { createPresentationDocuments } from './presentation-document-routes.js';
import { createDataTransferRouter } from './data-transfer-routes.js';
import { createDataClearRouter } from './data-clear-routes.js';
import { DATA_DIR, FRONTEND_DIST, INCOMING_DIR, MEDIA_DIR, MEDIA_KINDS } from './paths.js';
import { acquireStationLock } from './station-lock.js';
import { createTeamConfigRouter } from './team-config.js';
import { resolveStationWorkspace } from './workspace.js';
import { createRemoteStation, type RemoteStationSetup } from './remote/station.js';
import { ContentSchema, type Content } from './schema.js';
import { ensureChannels } from './migrate-content.js';
import { migrateNotesChannel } from './notes-channel-migration.js';
import { CONTENT_FILE } from './paths.js';
import { ConnectivityMonitor, createConnectivityRouter } from './connectivity.js';
import { DistributionAccess } from './distribution-access.js';
import { cloudListeningOptions, createStreamCounter } from './cloud-listening.js';

async function ensureDirs() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  for (const kind of MEDIA_KINDS) {
    await fs.mkdir(path.join(MEDIA_DIR, kind), { recursive: true });
  }
  await fs.mkdir(INCOMING_DIR, { recursive: true });
}

export interface LumenServerOptions {
  port?: number;
  host?: string;
  rendererUrl?: string;
  development?: boolean;
  connectivity?: ConstructorParameters<typeof ConnectivityMonitor>[0];
  /** Where phones with a link reach this station, for tests. */
  remote?: RemoteStationSetup['service'];
}

export async function startLumenServer(options: LumenServerOptions = {}) {
  const PORT = options.port ?? Number(process.env.PORT ?? 3000), HOST = options.host ?? process.env.HOST ?? '127.0.0.1';
  if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) throw new Error('Choose a valid backend port.');
  const lease = await acquireStationLock(DATA_DIR);
  const cleanup: Array<() => unknown | Promise<unknown>> = []; let closing: Promise<void> | null = null;
  const close = () => closing ??= (async () => {
    let failure: unknown;
    try { for (const stop of cleanup.reverse()) try { await stop(); } catch (error) { failure ??= error; } }
    finally { await lease.release(); }
    if (failure) throw failure;
  })();
  try {
  // Refuse a tenant mismatch before opening any auth, content or live stores.
  // The station lease supplies the canonical directory and startup authority.
  const workspace = await resolveStationWorkspace(lease.canonical);
  await ensureDirs();
  await migrateNotesChannel(DATA_DIR);
  initDb(HOST); // identity/ops store (SQLite at DATA_DIR/lumen.db) + seed admin
  const app = express();
  app.disable('x-powered-by');
  // A listed host name means a reverse proxy: slow password guesses by the
  // visitor's address, or one guesser would hold up everyone behind the proxy.
  if (configuredHosts().length) app.set('trust proxy', 'loopback');
  const configuredRenderer = options.rendererUrl ?? process.env.LUMEN_RENDERER_URL;
  const localHost = ['0.0.0.0', '::'].includes(HOST) ? '127.0.0.1' : HOST.includes(':') ? `[${HOST}]` : HOST;
  const localOrigins = [`http://${localHost}:${PORT}`, `http://127.0.0.1:5173`, `http://localhost:5173`];
  if (configuredRenderer) {
    const origin = new URL(configuredRenderer);
    if (['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname)) localOrigins.push(origin.origin);
  }
  // First, before a body is read: other websites cannot reach the station.
  const guard = createRequestGuard({ host: HOST, hosts: configuredHosts(), origins: process.env.LUMEN_DISTRIBUTION === '1' ? localOrigins.slice(0, 1) : localOrigins });
  app.use(guard.middleware);
  // Only a signed-in editor saves large documents. Nothing here sends compressed
  // JSON, and refusing it removes a whole class of decompression faults.
  const smallJson = express.json({ limit: '256kb', inflate: false }), largeJson = express.json({ limit: '20mb', inflate: false });
  app.use((req, res, next) => (userFromCookieHeader(req.headers.cookie, false) ? largeJson : smallJson)(req, res, next));
  // Open windows, signed in or not, read these again when they hear of a change.
  let announce: (message: { t: string }) => void = () => {}, online = () => true;
  const peopleChanged = () => announce({ t: 'people-updated' }), workspaceChanged = () => announce({ t: 'workspace-updated' });
  const settings = workspaceSettings(lease.canonical, workspace);
  cleanup.push(settings.subscribe(workspaceChanged));
  const access = new DistributionAccess(lease.canonical, workspace);
  // The church's and the owner's details, on this computer and in their account.
  const identity = new IdentitySync({ directory: lease.canonical, settings, account: access, online: () => online(), peopleChanged, statusChanged: workspaceChanged });
  await identity.load();
  access.followIdentity(identity);
  await access.init();
  cleanup.push(() => access.close());
  cleanup.push(() => identity.close());
  app.use('/api', access.router);
  app.use('/api', identityRouter);
  app.use('/api', createWorkspaceSettingsRouter(lease.canonical, workspace, () => identity.status()));
  app.use('/api', createWorkspaceBrandRouter(new WorkspaceBranding(settings)));
  // Only the account's owner can sign in on an installed Lumen, so a change is always theirs.
  app.use('/api', createAccountSettingsRouter(() => { peopleChanged(); return identity.edited('displayName'); }));
  app.use('/api', createPeopleRouter(() => { peopleChanged(); return identity.edited('photo'); }));
  app.use('/api', access.middleware);
  const connectivity = new ConnectivityMonitor(options.connectivity);
  cleanup.push(() => connectivity.close());
  online = () => connectivity.snapshot().state !== 'offline';
  cleanup.push(connectivity.subscribe(state => { if (state === 'online') identity.wake(); }));
  app.use('/api', createConnectivityRouter(connectivity));
  app.use('/api', createTeamConfigRouter());
  app.get('/api/workspace', (_req, res) => res.set('Cache-Control', 'private, no-store').json(workspace));

  // The WS relay/handle is created up front so the media router can emit the
  // `media-added` signal through it. Adding routes after server creation is fine
  // — Express dispatches at request time.
  const server = http.createServer(app);
  cleanup.push(() => new Promise<void>(resolve => { if (!server.listening) { resolve(); return; } server.close(() => resolve()); server.closeAllConnections(); }));
  const relay = attachWebSocket(() => access.productionAllowed);
  announce = message => { relay.injectRemote(message); };
  cleanup.push(() => { for (const client of relay.wss.clients) client.terminate(); relay.wss.close(); });
  const sharedListening = new SharedListeningHub();
  cleanup.push(() => sharedListening.close());
  const cloudStreams = createStreamCounter();
  const cloudOptions = cloudListeningOptions(access, undefined, cloudStreams);
  const authoringRemote = access.managed ? access.authoring.bind(access) : undefined;
  const worship = await createWorship(relay, sharedListening, cloudOptions);
  cleanup.push(() => worship.close());
  const notes = createNotes({ cloudOptions, recapOptions:{remote:authoringRemote}, workspace, relay, listener: worship.listener, library: worship.library, shared: sharedListening, otherListeningActive: worship.hasActiveListening });
  worship.setExternalListeningGuard(notes.hasActive);
  // Pro time counts while any listening runs; Cloud streams also count toward fair use.
  access.setProTimeProbes({ listening: () => worship.hasActiveListening() || notes.hasActive(), cloudStreams: cloudStreams.count });
  cleanup.push(() => notes.close());
  const presentationDocuments = createPresentationDocuments();
  cleanup.push(() => presentationDocuments.close());
  const agentWss = attachAgentSocket(relay); // capture agents (header-token auth)
  cleanup.push(() => { for (const client of agentWss.clients) client.terminate(); agentWss.close(); });
  const production = await createProduction({
    backendUrl: `http://${localHost}:${PORT}`,
    configuredUrl: configuredRenderer,
    development: options.development ?? (process.argv[1]?.endsWith('.ts') ?? false),
  }, worship.sceneCueGates, { assertProduction: access.assertProduction, assertInternet: () => connectivity.assertInternet(),
    channels: async () => (await stationContent()).channels,
    clipsAI: { remote: authoringRemote, assertAI: () => access.assertFeature('ai-writing') }, clipsScripture: worship.library });
  cleanup.push(() => production.close());
  let remote: Awaited<ReturnType<typeof createRemoteStation>> | undefined;
  access.setStationGuards(() => {
    if (production.busy()) return 'Stop streaming and recording, then stop the Studio engine.';
    if (worship.hasActiveListening() || notes.hasActive() || sharedListening.snapshot().session) return 'Stop Scripture and Notes listening first.';
    if (relay.hasOutputs?.()) return 'Close the open projection or output windows first.';
    if (process.env.LUMEN_MEDIA_CTRL) return 'Disconnect the external media engine before releasing this station.';
    return null;
  }, async reason => {
    // Phones hear why, and links stop working. The windows here are signed out meanwhile.
    const told = remote?.released(reason);
    for (const wss of [relay.wss, production.wss, agentWss]) for (const client of wss.clients) client.terminate();
    await told;
  });
  const dataTransfer = createDataTransferRouter(worship.library, DATA_DIR, relay, production.transfer, notes.store);
  cleanup.push(() => dataTransfer.close());
  const dataClear = createDataClearRouter(worship.library, DATA_DIR, relay, production.transfer, worship.dataCleared, notes.store);
  cleanup.push(() => dataClear.close());
  let contentCache: { stamp: string; content: Content } | undefined;
  const contentStamp = async () => { const stat = await fs.stat(CONTENT_FILE, { bigint: true }); return `${stat.dev}:${stat.ino}:${stat.mtimeNs}:${stat.size}`; };
  /** What is in content.json. The same object while the file hasn't changed. */
  async function stationContent() {
    // Atomic content saves change the inode, while in-place edits change the
    // high-resolution mtime/size. A fresh stat still runs for every operation;
    // unchanged polls reuse the validated immutable object and its full digest.
    for (let attempt = 0; attempt < 2; attempt++) {
      const before = await contentStamp();
      if (contentCache?.stamp === before) return contentCache.content;
      const content = ContentSchema.parse(ensureChannels(JSON.parse(await fs.readFile(CONTENT_FILE, 'utf8'))));
      if (before !== await contentStamp()) continue;
      contentCache = { stamp: before, content }; return content;
    }
    throw new Error('Station content changed while loading. Try again.');
  }
  const program = { directory: DATA_DIR, content: stationContent, production: production.timerProduction, relay, prepareProgram: production.prepareTimerProgram, programReady: production.timerProgramReady };
  let workflows: Awaited<ReturnType<typeof createWorkflows>> | undefined;
  try {
    workflows = await createWorkflows({ ...program, videos: production.videos, onVideos: production.onVideos });
    cleanup.push(() => workflows!.close());
    app.use('/api', workflows.router);
  } catch (error) {
    // Like damaged timers below: the file stays as it is, and everything else opens.
    console.error('[workflows] Unable to open the saved workflows:', error);
    app.use('/api/workflows', (_req, res) => res.status(503).json({ error: 'The saved workflows could not be opened. Restart Lumen after restoring workflows.json from a working station backup.' }));
  }
  try {
    const timers = await createTimers({ ...program, startWorkflow: workflows?.startByTimer });
    cleanup.push(() => timers.close());
    app.use('/api', timers.router);
  } catch (error) {
    // A damaged timer journal must not prevent Notes, Studio or other channels
    // from opening. Keep the original file untouched for recovery.
    console.error('[timers] Unable to open timer storage:', error);
    app.use('/api/timers', (_req, res) => res.status(503).json({ error: 'Timer storage could not be opened. Restart Lumen after restoring timers.json from a working station backup.' }));
  }
  // Phones with a link. Whatever goes wrong in there ends one phone's connection, never the station.
  remote = await createRemoteStation({
    access, workspace, production, worship, relay, workflows, content: stationContent, service: options.remote,
    // What is known to be down needs no second look.
    online: async () => connectivity.snapshot().state !== 'offline' && (await connectivity.check()).state === 'online',
  });
  cleanup.push(() => remote!.close());
  cleanup.push(connectivity.subscribe(state => { if (state === 'online') remote!.nudge(); }));
  app.use('/api', remote.router);

  // Route WebSocket upgrades by path to the right server (both use noServer).
  server.on('upgrade', (req, socket, head) => {
    // An error on a socket nobody listens to, or a throw here, ends the process.
    socket.on('error', () => socket.destroy());
    void upgrade(req, socket, head).catch(error => { console.warn('[lumen] Refused a connection:', (error as Error).message); socket.destroy(); });
  });
  async function upgrade(req: http.IncomingMessage, socket: Duplex, head: Buffer) {
    // Destroy after answering: a half-closed socket would linger and block shutdown.
    const refuse = (status: number) => socket.end(`HTTP/1.1 ${status} ${http.STATUS_CODES[status]}\r\nConnection: close\r\n\r\n`, () => socket.destroy());
    const refused = guard.refusal(req, true);
    if (refused) { refuse(refused.status); return; }
    if (!access.admitted || access.releasing) { socket.destroy(); return; }
    const pathname = (req.url ?? '').split('?')[0];
    if ((pathname === '/worship/listening/stream' || pathname === '/notes/listening/stream') && !access.hasFeature('listen')) { socket.destroy(); return; }
    if (!access.productionAllowed && (pathname !== '/ws' || new URL(req.url || '/', 'http://localhost').searchParams.get('surface') === 'output' || !userFromCookieHeader(req.headers.cookie, false))) { socket.destroy(); return; }
    if(pathname==='/worship/listening/stream'){
      worship.cloudWss.handleUpgrade(req,socket,head,ws=>worship.cloudWss.emit('connection',ws,req));
    } else if(pathname==='/notes/listening/stream'&&notes.cloudWss){
      notes.cloudWss.handleUpgrade(req,socket,head,ws=>notes.cloudWss!.emit('connection',ws,req));
    } else if (pathname === '/ws') {
      relay.wss.handleUpgrade(req, socket, head, (ws) => relay.wss.emit('connection', ws, req));
    } else if (pathname === '/agent') {
      if (!await agentAuthorized(req)) { refuse(401); return; }
      if (socket.destroyed || closing) { socket.destroy(); return; }
      agentWss.handleUpgrade(req, socket, head, (ws) => agentWss.emit('connection', ws, req));
    } else if (pathname === '/studio/ws') {
      production.wss.handleUpgrade(req, socket, head, (ws) => production.wss.emit('connection', ws, req));
    } else if (pathname === '/studio/remote') {
      remote!.handleUpgrade(req, socket, head);
    } else {
      socket.destroy();
    }
  }

  cleanup.push(startVpsBridge(relay)); // no-op unless LUMEN_VPS_URL is configured
  cleanup.push(startMediaStatusPoller(relay)); // no-op unless LUMEN_MEDIA_CTRL is configured

  app.use('/api', production.router);
  app.use('/api', dataClear.router);
  app.use('/api', dataTransfer.router);
  app.use('/api', sharedListening.router);
  app.use('/api', worship.router);
  app.use('/api', createAuthoringRouter(new AuthoringAssist({remote:authoringRemote, assertAI: () => access.assertFeature('ai-writing'), spell: query => worship.library.spellSongQuery(query)})));
  app.use('/api', notes.router);
  app.use('/api', presentationDocuments.router);
  app.use('/api', createMediaDeleteRouter(production.media));
  app.use('/api', router);
  app.use('/api', createMediaRouter(relay));
  app.use('/api', createAgentRouter(relay));

  // Quarantine: never serve un-approved staging uploads via the public /media
  // mount (they're reachable only through authenticated /api/staging endpoints).
  app.use('/media/incoming', (_req, res) => res.status(404).end());

  app.use('/media', mediaHeaders);
  // Static media — served with long-lived cache; filenames are timestamped on upload.
  const serveMedia = express.static(MEDIA_DIR, { maxAge: '7d', fallthrough: false });
  app.use('/media', (req, res, next) => {
    // The exact root is the application library page. Asset paths still keep
    // strict 404s, and the earlier incoming mount remains quarantined.
    if (req.path === '/' && ['GET', 'HEAD'].includes(req.method)) { next(); return; }
    serveMedia(req, res, next);
  });

  // Serve built SPA in production.
  try {
    await fs.access(FRONTEND_DIST);
    app.use(express.static(FRONTEND_DIST));
    app.get('*', (_req, res) => res.sendFile(path.join(FRONTEND_DIST, 'index.html')));
  } catch {
    // dev mode — Vite handles the SPA on its own port
  }

  // Whatever a route did not answer itself. Never send a stack trace or a path.
  app.use((error: Error & { status?: number; statusCode?: number }, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) { next(error); return; }
    const status = error.status ?? error.statusCode ?? 500, known = status >= 400 && status < 500;
    // Signed-out requests have a small limit, so a large save after a session ends lands here.
    if (status === 413 && !userFromCookieHeader(req.headers.cookie, false)) { res.status(401).json({ error: 'Your session has ended. Sign in and try again.' }); return; }
    if (!known) console.error(`[lumen] ${req.method} ${req.path}:`, error);
    res.status(known ? status : 500).json({ error: status === 413 ? 'This is too large to save.' : status === 404 ? 'Not found.' : known ? 'This request could not be read.' : 'Something went wrong on the station. Please try again.' });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, () => { server.off('error', reject); resolve(); });
  });
    connectivity.start(); // Internet checks never delay local station startup.
    remote.start(); // Nor does connecting for phones.
    console.log(`[lumen] listening on http://${HOST}:${PORT}`);
    console.log(`[lumen] websocket on ws://${HOST}:${PORT}/ws`);
    console.log(`[lumen] data dir: ${DATA_DIR}`);
  return { server, close, workspace };
  } catch (error) { await close().catch(() => {}); throw error; }
}

async function main() {
  let startup: ReturnType<typeof startLumenServer>;
  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void startup.then(server => server.close()).catch(error => console.error('[studio] Shutdown:', error)).finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // One forgotten promise must not end a live service. A thrown exception still does.
  process.on('unhandledRejection', reason => console.error('[lumen] Unhandled rejection:', reason));
  startup = startLumenServer();
  await startup;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main().catch((err) => {
  console.error('[lumen] fatal:', err);
  process.exit(1);
});
