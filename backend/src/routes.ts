import { Router, type NextFunction, type Request, type Response } from 'express';
import multer from 'multer';
import fs from 'node:fs/promises';
import path from 'node:path';
import { preserveNotesTrash } from './notes-trash.js';
import { preserveNoteDeletions } from './notes-deletion.js';
import { ContentSchema } from './schema.js';
import { ensureChannels } from './migrate-content.js';
import { scriptureChannelChangeError, notesChannelChangeError } from './scripture-channel.js';
import { requireSession, readSession, userCan, grantsFor, type SessionUser } from './auth.js';
import { mayEditOnly } from './content-access.js';
import { atomicWriteJson, backupContent } from './atomic.js';
import { withContentLock } from './content-writer.js';
import { pruneOrphanTargets } from './stream-targets.js';
import { timerAfter } from '../../shared/timers.js';
import {
  CONTENT_FILE,
  DATA_DIR,
  MEDIA_DIR,
  MEDIA_KINDS,
  safeMediaPath,
  type MediaKind,
} from './paths.js';
import { makeImageThumb, makeVideoThumb } from './thumbs.js';
import { listMediaLibrary } from './media-library.js';
import { preparePresentationVideo, queueSourceVideo, sourceVideoStatus } from './media-video.js';

export const OPERATOR_MEDIA_LIMIT_BYTES = 512 * 1024 * 1024;

// The files each library can use, the same as in a station backup. Everything here
// is served from the station's own address, so a web page or SVG must not get in.
const MEDIA_FILES: Record<MediaKind, { test: RegExp; hint: string }> = {
  backgrounds: { test: /\.(png|jpe?g|webp|gif|mp4|webm|mov|m4v)$/i, hint: 'Choose a PNG, JPG, WebP or GIF image, or an MP4, WebM, MOV or M4V video.' },
  music: { test: /\.(mp3|wav|m4a|aac|ogg|flac|opus)$/i, hint: 'Choose an MP3, WAV, M4A, AAC, OGG, FLAC or Opus audio file.' },
  thumbnails: { test: /\.(png|jpe?g|webp|gif)$/i, hint: 'Choose a PNG, JPG, WebP or GIF image.' },
};

const upload = multer({
  // Checked before anything is written. The rest of the upload is read and
  // dropped, so the browser gets the message below instead of a lost connection.
  fileFilter: (req, file, cb) => {
    const allowed = MEDIA_FILES[req.params.kind as MediaKind].test.test(file.originalname);
    if (!allowed) (req as Request & { refusedFile?: boolean }).refusedFile = true;
    cb(null, allowed);
  },
  storage: multer.diskStorage({
    destination: (req, _file, cb) => {
      const kind = req.params.kind as MediaKind;
      if (!MEDIA_KINDS.includes(kind)) return cb(new Error('bad kind'), '');
      const dir = path.join(MEDIA_DIR, kind);
      void fs.mkdir(dir, { recursive: true }).then(() => cb(null, dir), error => cb(error, ''));
    },
    filename: (_req, file, cb) => {
      // Keep the original name but defuse traversal/odd chars.
      const safe = file.originalname.replace(/[^\w.\-]+/g, '_');
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: OPERATOR_MEDIA_LIMIT_BYTES },
});

export const router = Router();

// Express 4 does not catch a failed async handler, and an uncaught one would end
// the station process in the middle of a service.
const asyncRoute = (fn: (req: Request, res: Response) => Promise<unknown>) =>
  (req: Request, res: Response, next: NextFunction) => { void fn(req, res).catch(next); };

// Slides can hold images and video, so anyone who edits a channel may add those.
// The other libraries are shared by the whole station.
function requireUploadAuthor(req: Request, res: Response, next: NextFunction) {
  const user = (req as Request & { user: SessionUser }).user;
  const allowed = req.params.kind === 'backgrounds' ? isAuthor(user) : userCan(user, '*', 'author');
  if (!allowed) return res.status(403).json({ error: 'Your role can view media but not add it.' });
  next();
}
const isAuthor = (user: SessionUser) => grantsFor(user).some(grant => grant.role === 'author' || grant.role === 'owner');

router.get('/content', asyncRoute(async (_req, res) => {
  try {
    const raw = await fs.readFile(CONTENT_FILE, 'utf8');
    // Normalize legacy v1 files forward to the v2 channel shape on read. We parse
    // + re-serialize rather than streaming the raw bytes so a freshly-loaded
    // dashboard always sees channels[] without an on-disk migration write.
    const normalized = ensureChannels(JSON.parse(raw));
    res.json(normalized);
  } catch (err: unknown) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      const blank = ContentSchema.parse(
        ensureChannels({
          version: 2,
          updatedAt: new Date().toISOString(),
          settings: {},
          playlists: [],
          music: {},
        }),
      );
      await fs.mkdir(DATA_DIR, { recursive: true });
      await atomicWriteJson(CONTENT_FILE, blank);
      return res.json(blank);
    }
    res.status(500).json({ error: 'read failed' });
  }
}));

// Content reads stay public (Live outputs mirror them); only writes are gated.
router.put('/content', requireSession, asyncRoute(async (req, res) => {
  const parsed = ContentSchema.safeParse(ensureChannels(req.body ?? {}));
  if (!parsed.success) {
    return res.status(422).json({ error: 'invalid content', issues: parsed.error.issues });
  }
  const next = { ...parsed.data, updatedAt: new Date().toISOString() };
  let stale = false;
  let denied: string | null = null;
  let scriptureError: string | null = null;
  const user = readSession(req)!, everyChannel = userCan(user, '*', 'author');
  if (!everyChannel && !isAuthor(user)) return res.status(403).json({ error: 'Your role can view channels but not change them.' });
  await withContentLock(async () => {
    // Current editors send the version they loaded. In particular, a queued
    // save from another window must not erase newly imported presentations.
    const expected = req.get('X-Lumen-Content-Version');
    {
      try {
        const current = ContentSchema.parse(ensureChannels(JSON.parse(await fs.readFile(CONTENT_FILE, 'utf8'))));
        if (expected && current.updatedAt !== expected) { stale = true; return; }
        scriptureError = preserveNoteDeletions(current, next) ?? preserveNotesTrash(current, next) ?? scriptureChannelChangeError(current.channels, next.channels) ?? notesChannelChangeError(current.channels, next.channels);
        if (scriptureError) return;
        for (const channel of [...current.channels, ...next.channels].filter(channel => channel.kind === 'timer')) {
          const before = current.channels.find(item => item.id === channel.id), after = next.channels.find(item => item.id === channel.id);
          if (JSON.stringify(before) === JSON.stringify(after)) continue;
          if (!userCan(user, channel.id, 'author') || (after?.timer && timerAfter(after.timer).enabled || after?.timer?.schedule?.takeOnStart) && !userCan(user, '*', 'author')) { denied = 'Editing this timer requires channel access. Automatic Program actions require Studio access.'; return; }
        }
        if (!everyChannel && !mayEditOnly(current, next, id => userCan(user, id, 'author'))) {
          denied = 'You can change the channels you edit. Other channels and shared station settings need access to all channels.'; return;
        }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        scriptureError = scriptureChannelChangeError([], next.channels) ?? notesChannelChangeError([], next.channels);
        if (scriptureError) return;
        if (!everyChannel) { denied = 'Setting up this station needs access to all channels.'; return; }
      }
    }
    await backupContent();
    await atomicWriteJson(CONTENT_FILE, next);
  });
  if (denied) return res.status(403).json({ error: denied });
  if (scriptureError) return res.status(409).json({ error: scriptureError });
  if (stale) return res.status(409).json({ error: 'Content changed on this station. Your view has been refreshed; please try the edit again.' });
  // Drop secret stream keys for any destination removed by this write.
  pruneOrphanTargets(next.destinations.map((d) => d.id));
  res.json(next);
}));

router.get('/media/:kind', async (req, res) => {
  const kind = req.params.kind as MediaKind;
  if (!MEDIA_KINDS.includes(kind)) return res.status(400).json({ error: 'bad kind' });
  try {
    res.json(await listMediaLibrary(kind));
  } catch {
    res.status(500).json({ error: 'media library unavailable' });
  }
});

// Open like GET /content: the Studio engine and output windows are not signed in,
// and they ask for this to play a MOV.
router.get('/media/backgrounds/:filename/preparation', asyncRoute(async (req, res) => {
  const source = safeMediaPath('backgrounds', String(req.params.filename));
  if (!source || !/\.mov$/i.test(source)) return res.status(400).json({ error: 'Choose a MOV video.' });
  const result = await sourceVideoStatus(source);
  res.json({ status: result.status, path: result.path ? `media/backgrounds/${path.basename(result.path)}` : undefined });
}));

router.post('/media/:kind', requireSession, (req, res, next) => {
  if (!MEDIA_KINDS.includes(req.params.kind as MediaKind)) return res.status(400).json({ error: 'Choose a supported media library.' });
  next();
}, requireUploadAuthor, (req, res, next) => {
  upload.single('file')(req, res, error => {
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ error: 'This file is larger than 512 MB. Choose a smaller file.' });
    if ((error as NodeJS.ErrnoException | undefined)?.code === 'ENOSPC') return res.status(507).json({ error: 'This station is low on storage. Free some space and try again.' });
    if (error) return res.status(400).json({ error: 'This file could not be uploaded. Try selecting it again.' });
    if ((req as Request & { refusedFile?: boolean }).refusedFile) return res.status(415).json({ error: MEDIA_FILES[req.params.kind as MediaKind].hint });
    next();
  });
}, asyncRoute(async (req, res) => {
  const kind = req.params.kind as MediaKind;
  const file = req.file;
  if (!file) return res.status(400).json({ error: 'Choose a file to upload.' });
  const fastVideo = req.query.source === 'video' && kind === 'backgrounds' && /\.(mp4|webm|mov|m4v)$/i.test(file.originalname);
  if (fastVideo) {
    if (/\.mov$/i.test(file.originalname)) queueSourceVideo(file.path);
    else void makeVideoThumb(file.path, file.filename);
    return res.json({ path: `media/${kind}/${file.filename}`, thumbnail: null, preparing: /\.mov$/i.test(file.originalname) });
  }
  let savedPath = file.path;
  try {
    if (kind === 'backgrounds') savedPath = await preparePresentationVideo(file.path, file.originalname);
  } catch (error) {
    console.warn('[media] MOV preparation failed:', (error as Error).message);
    if ((error as NodeJS.ErrnoException).code === 'ENOSPC' || /No space left on device/i.test((error as Error).message))
      return res.status(507).json({ error: 'This station is low on storage. Free some space and try again.' });
    return res.status(422).json({ error: 'This MOV video could not be prepared for playback. Export it as MP4 (H.264) and try again.' });
  }
  const filename = path.basename(savedPath), rel = `media/${kind}/${filename}`;
  let thumbnail: string | null = null;
  if (kind === 'backgrounds') {
    if (/\.(png|jpe?g|webp|gif)$/i.test(filename)) {
      thumbnail = await makeImageThumb(savedPath, filename);
    } else if (/\.(mp4|webm|mov|m4v)$/i.test(filename)) {
      thumbnail = await makeVideoThumb(savedPath, filename);
    }
  }
  res.json({ path: rel, thumbnail });
}));
