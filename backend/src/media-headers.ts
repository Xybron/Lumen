import type { NextFunction, Request, Response } from 'express';
import { mediaFileKind } from './media-library.js';

// Types the static file server does not know; nosniff makes the right one matter.
const EXTRA_TYPES: Record<string, string> = { opus: 'audio/ogg', avif: 'image/avif' };

/** Uploaded files share the station's own address, so opening one directly must
 * never run as part of Lumen. Pictures, video and sound are inert; everything
 * else, and SVG (which can hold scripts), is sandboxed. An SVG still shows in
 * an <img>, where this policy does not apply. */
export function setMediaHeaders(res: Response, name: string) {
  res.set('X-Content-Type-Options', 'nosniff');
  if (!mediaFileKind(name) || /\.svg$/i.test(name)) res.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
  const type = EXTRA_TYPES[name.slice(name.lastIndexOf('.') + 1).toLowerCase()];
  if (type) res.set('Content-Type', type);
}

/** Mount on /media, before the static files. */
export function mediaHeaders(req: Request, res: Response, next: NextFunction) {
  // The exact root is Lumen's own Media page, not a stored file.
  if (req.path === '/') { next(); return; }
  let name = '';
  try { name = decodeURIComponent(req.path); } catch { /* Unreadable names get the strict policy. */ }
  setMediaHeaders(res, name);
  next();
}
