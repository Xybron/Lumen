import path from 'node:path';
import fs from 'node:fs/promises';
import sharp from './safe-sharp.js';
import { MEDIA_DIR } from './paths.js';
import { runClipMedia, VIDEO_INPUT_GUARD } from './clip-media.js';
import { fileHasSignature } from './media-signature.js';

// Above the largest phone photos (108 megapixels), but a small file that
// unpacks to a gigantic picture is refused before it uses the memory.
const MAX_IMAGE_PIXELS = 120_000_000;

export const thumbnailName = (basename: string) => basename.replace(/\.[^.]+$/, '') + '.jpg';

/** Best effort, like every thumbnail here: false means "no thumbnail", never an error. */
export async function writeImageThumb(srcAbs: string, out: string): Promise<boolean> {
  try {
    if (!await fileHasSignature(srcAbs, 'image')) return false;
    await fs.mkdir(path.dirname(out), { recursive: true });
    await sharp(srcAbs, { limitInputPixels: MAX_IMAGE_PIXELS }).resize({ width: 320 }).timeout({ seconds: 20 }).jpeg({ quality: 78 }).toFile(out);
    return true;
  } catch {
    return false;
  }
}

/** One frame about a second in, or the first frame of a shorter video. */
export async function writeVideoThumb(srcAbs: string, out: string): Promise<boolean> {
  try {
    await fs.mkdir(path.dirname(out), { recursive: true });
    for (const at of ['1', '0']) {
      await runClipMedia(['-hide_banner', '-nostdin', '-y', '-threads', '1', ...VIDEO_INPUT_GUARD, '-ss', at, '-i', srcAbs,
        '-map', '0:v:0', '-an', '-sn', '-dn', '-frames:v', '1', '-vf', 'scale=320:-2', '-c:v', 'mjpeg', '-q:v', '3', '-update', '1', '-f', 'image2', out], 30_000).result.catch(() => {}); // Seeking past the end of a short video fails.
      if (await fs.stat(out).then(stat => stat.size > 0, () => false)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function makeImageThumb(srcAbs: string, basename: string): Promise<string | null> {
  const name = thumbnailName(basename);
  return await writeImageThumb(srcAbs, path.join(MEDIA_DIR, 'thumbnails', name)) ? `media/thumbnails/${name}` : null;
}

export async function makeVideoThumb(srcAbs: string, basename: string, mediaDir = MEDIA_DIR): Promise<string | null> {
  const name = thumbnailName(basename);
  return await writeVideoThumb(srcAbs, path.join(mediaDir, 'thumbnails', name)) ? `${path.basename(mediaDir)}/thumbnails/${name}` : null;
}
