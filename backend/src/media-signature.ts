import fs from 'node:fs/promises';

export type MediaSignature = 'png' | 'jpeg' | 'webp' | 'gif' | 'mp4' | 'webm' | 'wav' | 'ogg' | 'flac' | 'mp3';

/** The real type of a media file from its first bytes; a file name proves nothing. */
export function mediaSignature(bytes: Buffer): MediaSignature | null {
  const text = (start: number, end: number) => bytes.toString('latin1', start, end);
  if (text(0, 8) === '\x89PNG\r\n\x1a\n') return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (/^GIF8[79]a/.test(text(0, 6))) return 'gif';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return 'webp';
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return 'wav';
  // HEIC and AVIF pictures share the MP4 container but are not video.
  if (text(4, 8) === 'ftyp') return /^(?:hei[cxms]|hev[cxms]|mif1|msf1|avi[fs])$/.test(text(8, 12)) ? null : 'mp4';
  // Older QuickTime files have no ftyp box and start with one of these.
  if (/^(?:moov|mdat|wide|free|skip|pnot)$/.test(text(4, 8))) return 'mp4';
  if (text(0, 4) === '\x1a\x45\xdf\xa3') return 'webm';
  if (text(0, 4) === 'OggS') return 'ogg';
  if (text(0, 4) === 'fLaC') return 'flac';
  if (text(0, 3) === 'ID3' || bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0) return 'mp3'; // Also plain AAC streams.
  return null;
}

const SIGNATURES: Record<'image' | 'video' | 'audio', MediaSignature[]> = {
  image: ['png', 'jpeg', 'webp', 'gif'],
  video: ['mp4', 'webm'],
  audio: ['mp4', 'wav', 'ogg', 'flac', 'mp3'],
};

export async function fileHasSignature(file: string, kind: keyof typeof SIGNATURES): Promise<boolean> {
  const handle = await fs.open(file, 'r'), bytes = Buffer.alloc(16);
  try { await handle.read(bytes, 0, bytes.length, 0); } finally { await handle.close(); }
  const found = mediaSignature(bytes);
  return !!found && SIGNATURES[kind].includes(found);
}
