import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { INCOMING_DIR, MEDIA_DIR, safeIncomingPath, safeMediaPath } from './paths.js';
import { requireSession, requireAdmin, userCan, type SessionUser } from './auth.js';
import { thumbnailName, writeImageThumb, writeVideoThumb } from './thumbs.js';
import { addPending, countPending, getPending, incomingBytes, listPending, markDecided, sweepStaleIncoming, type StagingRow } from './media-staging.js';
import { fileHasSignature } from './media-signature.js';
import { setMediaHeaders } from './media-headers.js';
import {
  mediaEngineEnabled,
  getStatus,
  registerWhip,
} from './media-engine.js';
import { listTargets } from './stream-targets.js';
import type { RelayHandle } from './ws.js';

// Phone/contributor media flow for self-hosted stations. Uploads land in
// media/incoming/ (quarantined, never publicly served) as a media_staging row,
// with their thumbnail beside them; an operator approves (moves both into the
// real media folders) or rejects (deletes both). A `media-added` frame notifies
// operators in real time.

const IMG_RE = /\.(png|jpe?g|webp|gif)$/i;
const VID_RE = /\.(mp4|webm|mov|m4v)$/i;
const AUDIO_RE = /\.(m4a|mp3|wav|aac|ogg|flac)$/i;

const MB = 1024 * 1024, FILE_BYTES = 200 * MB;
/** Anyone who can reach the station may upload, so all of this is checked before a byte is stored. */
const CONTRIBUTE_LIMITS = { perMinute: 10, pending: 50, bytes: 2048 * MB, freeBytes: 2048 * MB };
class UnsupportedUpload extends Error {}

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => { void fs.mkdir(INCOMING_DIR, { recursive: true }).then(() => cb(null, INCOMING_DIR), error => cb(error, '')); },
    filename: (_req, file, cb) => {
      // Paths with ".." are refused later, which would leave the file undecidable.
      const safe = file.originalname.replace(/[^\w.\-]+/g, '_').replace(/\.{2,}/g, '.'), ext = path.extname(safe);
      cb(null, `${Date.now()}-${randomBytes(3).toString('hex')}-${safe.slice(0, safe.length - ext.length).slice(0, 100)}${ext}`);
    },
  }),
  fileFilter: (_req, file, cb) => {
    if ([IMG_RE, VID_RE, AUDIO_RE].some(type => type.test(file.originalname))) cb(null, true); else cb(new UnsupportedUpload());
  },
  limits: { fileSize: FILE_BYTES, files: 1, fields: 4, parts: 5, fieldSize: 1000, fieldNameSize: 40 },
});

const plainText = (value: string, length: number) => value.replace(/[\x00-\x1f\x7f]/g, '').slice(0, length);

async function moveFile(from: string, to: string) {
  await fs.mkdir(path.dirname(to), { recursive: true });
  try { await fs.rename(from, to); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error;
    await fs.copyFile(from, to); // The library may be on another disk.
    await fs.unlink(from).catch(() => {});
  }
}

/** Thumbnails made before they were quarantined are already in the public folder. */
function pendingThumbnail(row: StagingRow): { path: string | null; publicName?: string } {
  if (!row.thumbnail) return { path: null };
  const publicName = /^media[\\/]thumbnails[\\/]([^\\/]+)$/.exec(row.thumbnail)?.[1];
  return publicName ? { path: safeMediaPath('thumbnails', publicName), publicName } : { path: safeIncomingPath(row.thumbnail) };
}

function requireApprover(req: Request, res: Response, next: NextFunction) {
  const user = (req as Request & { user?: SessionUser }).user!;
  if (!userCan(user, '*', 'author')) return res.status(403).json({ error: 'Approving uploads requires author access to all channels.' });
  next();
}

export function createMediaRouter(relay: RelayHandle, overrides: Partial<typeof CONTRIBUTE_LIMITS> = {}): Router {
  const router = Router(), limits = { ...CONTRIBUTE_LIMITS, ...overrides };
  // Express does not see a rejected promise, and an unhandled one stops the station.
  const wrap = (fn: (req: Request, res: Response) => Promise<unknown>) => (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };
  const hits = new Map<string, number[]>(), deciding = new Set<string>();
  let receiving = 0, reserved = 0;
  void sweepStaleIncoming().catch(error => console.warn('[media] Unfinished uploads could not be cleaned up:', (error as Error).message));

  function rateLimited(ip: string): boolean {
    const now = Date.now();
    for (const [key, times] of hits) if (now - times[times.length - 1] >= 60_000) hits.delete(key);
    const recent = (hits.get(ip) ?? []).filter(time => now - time < 60_000);
    if (recent.length >= limits.perMinute) return true;
    hits.set(ip, [...recent, now]);
    return false;
  }

  // ── Contribute (UNAUTHENTICATED — phones have no login) ──
  router.post('/contribute', (req, res, next) => {
    // The installed app has no page that uses this, so it only adds exposure there.
    if (process.env.LUMEN_DISTRIBUTION === '1') return res.status(404).json({ error: 'Not found.' });
    if (rateLimited(req.ip ?? 'unknown')) return res.status(429).json({ error: 'Too many uploads. Wait a minute and try again.' });
    const declared = Number(req.headers['content-length'] ?? FILE_BYTES);
    if (declared > FILE_BYTES + MB) return res.status(413).json({ error: 'This file is larger than 200 MB. Choose a smaller file.' });
    // Reserve first, then check: uploads that arrive together must not each
    // count the same free place or the same free space.
    receiving++; reserved += declared;
    res.once('close', () => { receiving--; reserved -= declared; });
    void (async () => {
      if (countPending() + receiving > limits.pending) return res.status(429).json({ error: 'Many uploads are already waiting for the operator. Try again after they are reviewed.' });
      const disk = await fs.statfs(MEDIA_DIR);
      if (await incomingBytes() + reserved > limits.bytes || disk.bavail * disk.bsize - reserved < limits.freeBytes)
        return res.status(507).json({ error: 'This station has no room for more uploads right now. Ask the operator to review the waiting files.' });
      next();
    })().catch(next);
  }, (req, res, next) => {
    upload.single('file')(req, res, error => {
      if (!error) return next();
      if (error instanceof UnsupportedUpload) return res.status(415).json({ error: 'This file type is not supported. Send a picture, video or audio file.' });
      if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'This file is larger than 200 MB. Choose a smaller file.' });
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') return res.status(507).json({ error: 'This station is low on storage. Tell the operator and try again later.' });
      res.status(400).json({ error: 'This file could not be uploaded. Try selecting it again.' });
    });
  }, wrap(async (req, res) => {
    const file = req.file, targetKind: unknown = req.body?.targetKind;
    const contributor = typeof req.body?.contributor === 'string' ? plainText(req.body.contributor, 80) : null;
    if (!file) return res.status(400).json({ error: 'Choose a file to send.' });
    const thumbName = `${file.filename}.thumb.jpg`, thumbPath = path.join(INCOMING_DIR, thumbName);
    try {
      const type = targetKind === 'backgrounds' ? (IMG_RE.test(file.filename) ? 'image' : VID_RE.test(file.filename) ? 'video' : null)
        : targetKind === 'music' && AUDIO_RE.test(file.filename) ? 'audio' : null;
      if (!type || !await fileHasSignature(file.path, type)) {
        await fs.unlink(file.path).catch(() => {});
        return res.status(415).json({ error: 'This file type is not supported here. Choose a picture or video, or an audio file for music.' });
      }
      const thumbnail = type === 'image' ? await writeImageThumb(file.path, thumbPath) : type === 'video' ? await writeVideoThumb(file.path, thumbPath) : false;
      const id = `stg_${randomBytes(5).toString('hex')}`;
      addPending({
        id,
        filename: file.filename,
        origName: plainText(file.originalname, 160),
        mime: file.mimetype ? plainText(file.mimetype, 80) : null,
        size: file.size ?? null,
        targetKind: targetKind as string,
        contributor,
        thumbnail: thumbnail ? thumbName : null,
      });
      // Notify operators (global frame; not cached — the authoritative list is
      // GET /api/staging, fetched on the signal).
      relay.injectRemote({ t: 'media-added', kind: targetKind as string, pendingId: id, contributor: contributor ?? undefined });
      res.json({ id, status: 'pending' });
    } catch (error) {
      // Without a staging row nobody could ever decide on these files.
      await Promise.allSettled([fs.unlink(file.path), fs.unlink(thumbPath)]);
      throw error;
    }
  }));

  // ── Operator: list pending ──
  router.get('/staging', requireSession, (_req, res) => {
    res.json({
      pending: listPending().map((r) => ({
        id: r.id,
        origName: r.orig_name,
        mime: r.mime,
        size: r.size,
        targetKind: r.target_kind,
        contributor: r.contributor,
        // previews are served through these authenticated endpoints, not /media
        thumbnail: r.thumbnail ? `/api/staging/${r.id}/thumbnail` : null,
        createdAt: r.created_at,
        rawUrl: `/api/staging/${r.id}/raw`,
      })),
    });
  });

  // ── Operator: authenticated preview of a pending file or its thumbnail ──
  router.get('/staging/:id/:part(raw|thumbnail)', requireSession, (req, res) => {
    const row = getPending(String(req.params.id));
    if (!row || row.status !== 'pending') return res.status(404).json({ error: 'This upload is no longer waiting.' });
    const abs = req.params.part === 'raw' ? safeIncomingPath(row.filename) : pendingThumbnail(row).path;
    if (!abs) return res.status(404).json({ error: 'This preview is not available.' });
    setMediaHeaders(res, abs);
    res.set('Cache-Control', 'private, no-store').sendFile(abs, error => { if (error && !res.headersSent) res.status(404).json({ error: 'This preview is not available.' }); });
  });

  /** One decision at a time per upload, so a double click cannot approve and reject it. */
  const decide = (fn: (row: StagingRow, user: SessionUser, res: Response) => Promise<unknown>) => wrap(async (req, res) => {
    const id = String(req.params.id), row = getPending(id);
    if (!row) return res.status(404).json({ error: 'This upload is no longer waiting.' });
    if (row.status !== 'pending' || deciding.has(id)) return res.status(409).json({ error: 'This upload was already decided.' });
    deciding.add(id);
    try { return await fn(row, (req as Request & { user?: SessionUser }).user!, res); }
    finally { deciding.delete(id); }
  });

  // ── Operator: approve → move into the real media kind ──
  router.post('/staging/:id/approve', requireSession, requireApprover, decide(async (row, user, res) => {
    const src = safeIncomingPath(row.filename);
    if (!src) return res.status(400).json({ error: 'This upload has an unusable file name. Reject it and ask for it again.' });
    try { await moveFile(src, path.join(MEDIA_DIR, row.target_kind, row.filename)); }
    catch (error) {
      console.warn('[media] An approved upload could not be moved:', (error as Error).message);
      return res.status(500).json({ error: 'This upload could not be added to the library. Try again, or reject it.' });
    }
    // The file is in the library now; a missing thumbnail must not undo that.
    const pending = pendingThumbnail(row), name = pending.publicName ?? thumbnailName(row.filename);
    const thumbnail = !!pending.path && (!!pending.publicName || await moveFile(pending.path, path.join(MEDIA_DIR, 'thumbnails', name)).then(() => true, () => false));
    markDecided(row.id, 'approved', user.id);
    res.json({ path: `media/${row.target_kind}/${row.filename}`, thumbnail: thumbnail ? `media/thumbnails/${name}` : null });
  }));

  // ── Operator: reject → delete the incoming file and its thumbnail ──
  router.post('/staging/:id/reject', requireSession, requireApprover, decide(async (row, user, res) => {
    for (const abs of [safeIncomingPath(row.filename), pendingThumbnail(row).path]) if (abs) await fs.unlink(abs).catch(() => {});
    markDecided(row.id, 'rejected', user.id);
    res.json({ ok: true });
  }));

  // ── Stream egress control (Phase 4) — proxies the media sidecar, gated ──
  router.get('/media/stream/status', requireSession, wrap(async (_req, res) => {
    if (!mediaEngineEnabled()) return res.json({ enabled: false, egress: [], ingest: [] });
    const s = await getStatus();
    res.json({ enabled: false, egress: [], ingest: s?.ingest ?? [] });
  }));

  // Non-secret list of configured RTMP targets (stream keys never returned).
  router.get('/media/stream/targets', requireSession, (_req, res) => {
    res.json({ targets: listTargets() });
  });

  // Retired sidecar egress used a channel page, not Studio's composed Program,
  // and shipped with simulated Live status. Preserve old credentials, but never
  // let an older controller start that path or report a fictitious broadcast.
  for (const action of ['target', 'start', 'stop']) router.post(`/media/stream/:destinationId/${action}`, requireAdmin, (_req, res) => {
    res.status(410).json({ error: 'Use Go Live in Studio or the channel top bar. Legacy sidecar streaming has been retired.' });
  });

  // WHIP ingest URL for a phone/browser camera to POST its SDP to.
  router.get('/media/ingest/whip-url', requireSession, wrap(async (req, res) => {
    if (!mediaEngineEnabled()) return res.status(503).json({ error: 'media engine offline' });
    const sourceId = String(req.query.sourceId ?? '');
    if (!sourceId) return res.status(400).json({ error: 'sourceId required' });
    const result = await registerWhip(sourceId);
    if (!result) return res.status(502).json({ error: 'sidecar unavailable' });
    res.json(result);
  }));

  return router;
}
